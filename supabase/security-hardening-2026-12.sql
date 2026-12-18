-- ══════════════════════════════════════════════════════════════════
-- SECURITY HARDENING — December 2026
-- Run the whole file in the Supabase SQL editor. Safe to run twice.
--
-- Deploy the matching app code FIRST (or at the same time): section 2
-- narrows which message threads a resident can read, and the updated
-- app sends messages in the shape these rules expect.
--
-- Already applied by hand on 2026-12-18 and repeated here so the repo
-- matches production: rent_ledger, tenant_deposits, email_templates.
-- ══════════════════════════════════════════════════════════════════


-- ── 0. Already applied: rent ledger, deposits, email templates ──

ALTER VIEW rent_ledger SET (security_invoker = true);
REVOKE ALL ON rent_ledger FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON rent_ledger FROM authenticated;

DROP POLICY IF EXISTS "Allow all tenant_deposits" ON tenant_deposits;
DROP POLICY IF EXISTS "deposits_admin_all" ON tenant_deposits;
DROP POLICY IF EXISTS "deposits_self_select" ON tenant_deposits;
CREATE POLICY "deposits_admin_all" ON tenant_deposits FOR ALL
  USING (public.current_user_role() = 'admin') WITH CHECK (public.current_user_role() = 'admin');
CREATE POLICY "deposits_self_select" ON tenant_deposits FOR SELECT
  USING (resident_id = public.current_user_resident_id());

DROP POLICY IF EXISTS "Allow all email_templates" ON email_templates;
DROP POLICY IF EXISTS "email_templates_admin_all" ON email_templates;
CREATE POLICY "email_templates_admin_all" ON email_templates FOR ALL
  USING (public.current_user_role() = 'admin') WITH CHECK (public.current_user_role() = 'admin');


-- ── 1. Sign-in: a profile can only be claimed by the owner of its email ──
-- The old function linked a profile to whoever called it with that profile's
-- email as an argument. It now ignores the argument and uses the email on the
-- caller's own verified sign-in, so nobody can claim another person's profile.

CREATE OR REPLACE FUNCTION public.link_profile_on_login(user_email text)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  caller_id uuid := auth.uid();
  caller_email text;
  prof record;
  result json;
BEGIN
  IF caller_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO prof FROM user_profiles WHERE id = caller_id;

  IF NOT FOUND THEN
    -- Only a confirmed address counts; user_email is deliberately not used.
    SELECT lower(au.email) INTO caller_email
    FROM auth.users au
    WHERE au.id = caller_id AND au.email_confirmed_at IS NOT NULL;

    IF caller_email IS NULL THEN
      RETURN NULL;
    END IF;

    SELECT * INTO prof FROM user_profiles WHERE lower(email) = caller_email;
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;

    UPDATE user_profiles SET id = caller_id WHERE lower(email) = caller_email;
    prof.id := caller_id;
  END IF;

  SELECT json_build_object(
    'role', prof.role,
    'email', prof.email,
    'display_name', coalesce(prof.display_name, split_part(prof.email, '@', 1)),
    'resident_id', prof.resident_id,
    'resident_slug', r.slug,
    'resident_name', r.name,
    'unit_number', u.number,
    'property_slug', p.slug,
    'property_name', p.name
  ) INTO result
  FROM (SELECT 1) dummy
  LEFT JOIN residents r ON r.id = prof.resident_id
  LEFT JOIN units u ON u.id = r.unit_id
  LEFT JOIN properties p ON p.id = r.property_id;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.link_profile_on_login(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.link_profile_on_login(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.link_profile_on_login(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.link_profile_on_login(uuid, text) TO authenticated;


-- ── 2. Messages: residents see and write only their own threads ──
-- Was: any signed-in user could read, change and delete every thread.
-- A resident now sees a thread only if it lists them (or lists "all").
-- A message sent to several residents is visible to those residents only.

CREATE OR REPLACE FUNCTION public.current_user_resident_slug() RETURNS TEXT AS $$
  SELECT r.slug FROM public.residents r
  JOIN public.user_profiles up ON up.resident_id = r.id
  WHERE up.id = auth.uid()
$$ LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public;

CREATE OR REPLACE FUNCTION public.resident_can_see_thread(p jsonb, thread_type text) RETURNS BOOLEAN AS $$
  SELECT coalesce(
    p @> to_jsonb(public.current_user_resident_slug())
    OR p @> '"all"'::jsonb
    OR (thread_type = 'broadcast' AND (p IS NULL OR jsonb_typeof(p) <> 'array' OR jsonb_array_length(p) = 0)),
    false)
$$ LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public;

DROP POLICY IF EXISTS "authenticated_threads" ON message_threads;
DROP POLICY IF EXISTS "threads_staff_select" ON message_threads;
DROP POLICY IF EXISTS "threads_staff_insert" ON message_threads;
DROP POLICY IF EXISTS "threads_staff_update" ON message_threads;
DROP POLICY IF EXISTS "threads_admin_delete" ON message_threads;
DROP POLICY IF EXISTS "threads_resident_select" ON message_threads;
DROP POLICY IF EXISTS "threads_resident_insert" ON message_threads;
DROP POLICY IF EXISTS "threads_resident_update" ON message_threads;

CREATE POLICY "threads_staff_select" ON message_threads FOR SELECT
  USING (public.current_user_role() IN ('admin', 'maintenance'));
CREATE POLICY "threads_staff_insert" ON message_threads FOR INSERT
  WITH CHECK (public.current_user_role() IN ('admin', 'maintenance'));
CREATE POLICY "threads_staff_update" ON message_threads FOR UPDATE
  USING (public.current_user_role() IN ('admin', 'maintenance'))
  WITH CHECK (public.current_user_role() IN ('admin', 'maintenance'));
CREATE POLICY "threads_admin_delete" ON message_threads FOR DELETE
  USING (public.current_user_role() = 'admin');

CREATE POLICY "threads_resident_select" ON message_threads FOR SELECT
  USING (public.current_user_role() = 'resident'
         AND public.resident_can_see_thread(participants::jsonb, type));
-- A resident starts a thread between themselves and the office only.
CREATE POLICY "threads_resident_insert" ON message_threads FOR INSERT
  WITH CHECK (public.current_user_role() = 'resident'
              AND type = 'direct'
              AND participants::jsonb = jsonb_build_array(public.current_user_resident_slug()));
-- Replying updates the thread's preview line.
CREATE POLICY "threads_resident_update" ON message_threads FOR UPDATE
  USING (public.current_user_role() = 'resident'
         AND participants::jsonb @> to_jsonb(public.current_user_resident_slug()))
  WITH CHECK (public.current_user_role() = 'resident'
              AND participants::jsonb @> to_jsonb(public.current_user_resident_slug()));

DROP POLICY IF EXISTS "authenticated_messages" ON messages;
DROP POLICY IF EXISTS "messages_staff_select" ON messages;
DROP POLICY IF EXISTS "messages_staff_insert" ON messages;
DROP POLICY IF EXISTS "messages_staff_update" ON messages;
DROP POLICY IF EXISTS "messages_admin_delete" ON messages;
DROP POLICY IF EXISTS "messages_resident_select" ON messages;
DROP POLICY IF EXISTS "messages_resident_insert" ON messages;

CREATE POLICY "messages_staff_select" ON messages FOR SELECT
  USING (public.current_user_role() IN ('admin', 'maintenance'));
CREATE POLICY "messages_staff_insert" ON messages FOR INSERT
  WITH CHECK (public.current_user_role() IN ('admin', 'maintenance'));
CREATE POLICY "messages_staff_update" ON messages FOR UPDATE
  USING (public.current_user_role() IN ('admin', 'maintenance'))
  WITH CHECK (public.current_user_role() IN ('admin', 'maintenance'));
CREATE POLICY "messages_admin_delete" ON messages FOR DELETE
  USING (public.current_user_role() = 'admin');

CREATE POLICY "messages_resident_select" ON messages FOR SELECT
  USING (public.current_user_role() = 'resident'
         AND EXISTS (SELECT 1 FROM message_threads t
                     WHERE t.id = thread_id
                       AND public.resident_can_see_thread(t.participants::jsonb, t.type)));
-- A resident writes only as themselves, only in a thread that lists them.
CREATE POLICY "messages_resident_insert" ON messages FOR INSERT
  WITH CHECK (public.current_user_role() = 'resident'
              AND sender = public.current_user_resident_slug()
              AND EXISTS (SELECT 1 FROM message_threads t
                          WHERE t.id = thread_id
                            AND t.participants::jsonb @> to_jsonb(public.current_user_resident_slug())));


-- ── 3. Staff-only writes on shared staff data ──

-- inspection_checklists: an "allow all" rule sat beside the two real ones.
DROP POLICY IF EXISTS "Allow all for authenticated" ON inspection_checklists;

-- audit_log: remove the rule that let any signed-in user write any row.
-- (audit_insert_own stays; the audit trigger is unaffected.)
DROP POLICY IF EXISTS "Authenticated insert audit_log" ON audit_log;

-- inspection_templates: everyone signed in may read; staff write.
DROP POLICY IF EXISTS "templates_authed_write" ON inspection_templates;
DROP POLICY IF EXISTS "templates_authed_update" ON inspection_templates;
DROP POLICY IF EXISTS "templates_authed_delete" ON inspection_templates;
DROP POLICY IF EXISTS "insp_templates_staff_insert" ON inspection_templates;
DROP POLICY IF EXISTS "insp_templates_staff_update" ON inspection_templates;
DROP POLICY IF EXISTS "insp_templates_staff_delete" ON inspection_templates;
CREATE POLICY "insp_templates_staff_insert" ON inspection_templates FOR INSERT
  WITH CHECK (public.current_user_role() IN ('admin', 'maintenance'));
CREATE POLICY "insp_templates_staff_update" ON inspection_templates FOR UPDATE
  USING (public.current_user_role() IN ('admin', 'maintenance'));
CREATE POLICY "insp_templates_staff_delete" ON inspection_templates FOR DELETE
  USING (public.current_user_role() IN ('admin', 'maintenance'));

-- property_documents: everyone signed in may read; staff write.
DROP POLICY IF EXISTS "property_docs_authed_write" ON property_documents;
DROP POLICY IF EXISTS "property_docs_authed_update" ON property_documents;
DROP POLICY IF EXISTS "property_docs_authed_delete" ON property_documents;
DROP POLICY IF EXISTS "property_docs_staff_insert" ON property_documents;
DROP POLICY IF EXISTS "property_docs_staff_update" ON property_documents;
DROP POLICY IF EXISTS "property_docs_staff_delete" ON property_documents;
CREATE POLICY "property_docs_staff_insert" ON property_documents FOR INSERT
  WITH CHECK (public.current_user_role() IN ('admin', 'maintenance'));
CREATE POLICY "property_docs_staff_update" ON property_documents FOR UPDATE
  USING (public.current_user_role() IN ('admin', 'maintenance'));
CREATE POLICY "property_docs_staff_delete" ON property_documents FOR DELETE
  USING (public.current_user_role() IN ('admin', 'maintenance'));


-- ── 4. Storage buckets ──
-- Public buckets still serve a file to anyone holding its link (emails rely on
-- that). These rules stop strangers LISTING the files, and stop one resident
-- deleting another's.

DROP POLICY IF EXISTS "msg_attach_public_read" ON storage.objects;
DROP POLICY IF EXISTS "msg_attach_authed_read" ON storage.objects;
CREATE POLICY "msg_attach_authed_read" ON storage.objects FOR SELECT
  USING (bucket_id = 'message-attachments' AND auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS "maint_photos_public_read" ON storage.objects;
DROP POLICY IF EXISTS "maint_photos_authed_read" ON storage.objects;
CREATE POLICY "maint_photos_authed_read" ON storage.objects FOR SELECT
  USING (bucket_id = 'maintenance-photos' AND auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS "msg_attach_authed_delete" ON storage.objects;
DROP POLICY IF EXISTS "msg_attach_staff_delete" ON storage.objects;
CREATE POLICY "msg_attach_staff_delete" ON storage.objects FOR DELETE
  USING (bucket_id = 'message-attachments' AND public.current_user_role() IN ('admin', 'maintenance'));

DROP POLICY IF EXISTS "maint_photos_authed_delete" ON storage.objects;
DROP POLICY IF EXISTS "maint_photos_staff_delete" ON storage.objects;
CREATE POLICY "maint_photos_staff_delete" ON storage.objects FOR DELETE
  USING (bucket_id = 'maintenance-photos' AND public.current_user_role() IN ('admin', 'maintenance'));

DROP POLICY IF EXISTS "prop_doc_authed_upload" ON storage.objects;
DROP POLICY IF EXISTS "prop_doc_authed_delete" ON storage.objects;
DROP POLICY IF EXISTS "prop_doc_staff_upload" ON storage.objects;
DROP POLICY IF EXISTS "prop_doc_staff_delete" ON storage.objects;
CREATE POLICY "prop_doc_staff_upload" ON storage.objects FOR INSERT
  WITH CHECK (bucket_id = 'property-documents' AND public.current_user_role() IN ('admin', 'maintenance'));
CREATE POLICY "prop_doc_staff_delete" ON storage.objects FOR DELETE
  USING (bucket_id = 'property-documents' AND public.current_user_role() IN ('admin', 'maintenance'));

DROP POLICY IF EXISTS "inspection_attachments_insert" ON storage.objects;
DROP POLICY IF EXISTS "inspection_attachments_delete" ON storage.objects;
DROP POLICY IF EXISTS "inspection_attachments_staff_insert" ON storage.objects;
DROP POLICY IF EXISTS "inspection_attachments_staff_delete" ON storage.objects;
CREATE POLICY "inspection_attachments_staff_insert" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'inspection-attachments' AND public.current_user_role() IN ('admin', 'maintenance'));
CREATE POLICY "inspection_attachments_staff_delete" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'inspection-attachments' AND public.current_user_role() IN ('admin', 'maintenance'));


-- ── 5. Online payments: one row per Stripe checkout ──
-- Skipped with a notice (instead of failing the whole file) if a payment was
-- already recorded twice. Find such rows with:
--   select stripe_session_id, count(*) from rent_payments
--   where stripe_session_id is not null group by 1 having count(*) > 1;

DO $$
BEGIN
  CREATE UNIQUE INDEX IF NOT EXISTS rent_payments_stripe_session_unique
    ON rent_payments (stripe_session_id) WHERE stripe_session_id IS NOT NULL;
EXCEPTION WHEN unique_violation THEN
  RAISE NOTICE 'Duplicate Stripe payments exist; unique index not created.';
END $$;
