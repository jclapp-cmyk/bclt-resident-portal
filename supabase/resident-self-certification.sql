-- ══════════════════════════════════════════════════════════════════
-- OPTIONAL — let residents fill in their own income certification
--
-- Today only admins can create a certification or write household,
-- income and asset entries, so the resident wizard is rejected by the
-- database. Run this file ONLY if residents should complete it
-- themselves. Safe to run twice.
--
-- A resident can then:
--   • start a certification for their own household
--   • add / edit household, income and asset entries on it
--   • submit it for review
-- A resident can never approve or reject one, edit it after approval or
-- rejection, or see anyone else's.
-- ══════════════════════════════════════════════════════════════════

-- Is this certification the caller's own, and still open for editing?
CREATE OR REPLACE FUNCTION public.resident_owns_cert(cert_id uuid, must_be_open boolean) RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.income_certifications c
    WHERE c.id = cert_id
      AND c.resident_id = public.current_user_resident_id()
      AND (NOT must_be_open OR c.status NOT IN ('approved', 'rejected'))
  )
$$ LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public;

-- ── income_certifications ──
DROP POLICY IF EXISTS "income_certs_self_insert" ON income_certifications;
DROP POLICY IF EXISTS "income_certs_self_update" ON income_certifications;

CREATE POLICY "income_certs_self_insert" ON income_certifications FOR INSERT
  WITH CHECK (public.current_user_role() = 'resident'
              AND resident_id = public.current_user_resident_id()
              AND status IN ('draft', 'in_progress'));

CREATE POLICY "income_certs_self_update" ON income_certifications FOR UPDATE
  USING (public.current_user_role() = 'resident'
         AND resident_id = public.current_user_resident_id()
         AND status NOT IN ('approved', 'rejected'))
  WITH CHECK (public.current_user_role() = 'resident'
              AND resident_id = public.current_user_resident_id()
              AND status NOT IN ('approved', 'rejected')
              AND admin_signature IS NULL);

-- ── household, income and asset entries ──
DROP POLICY IF EXISTS "tic_members_self_select" ON tic_household_members;
DROP POLICY IF EXISTS "tic_members_self_insert" ON tic_household_members;
DROP POLICY IF EXISTS "tic_members_self_update" ON tic_household_members;
DROP POLICY IF EXISTS "tic_members_self_delete" ON tic_household_members;
CREATE POLICY "tic_members_self_select" ON tic_household_members FOR SELECT
  USING (public.resident_owns_cert(certification_id, false));
CREATE POLICY "tic_members_self_insert" ON tic_household_members FOR INSERT
  WITH CHECK (public.resident_owns_cert(certification_id, true));
CREATE POLICY "tic_members_self_update" ON tic_household_members FOR UPDATE
  USING (public.resident_owns_cert(certification_id, true))
  WITH CHECK (public.resident_owns_cert(certification_id, true));
CREATE POLICY "tic_members_self_delete" ON tic_household_members FOR DELETE
  USING (public.resident_owns_cert(certification_id, true));

DROP POLICY IF EXISTS "tic_income_self_select" ON tic_income_entries;
DROP POLICY IF EXISTS "tic_income_self_insert" ON tic_income_entries;
DROP POLICY IF EXISTS "tic_income_self_update" ON tic_income_entries;
DROP POLICY IF EXISTS "tic_income_self_delete" ON tic_income_entries;
CREATE POLICY "tic_income_self_select" ON tic_income_entries FOR SELECT
  USING (public.resident_owns_cert(certification_id, false));
CREATE POLICY "tic_income_self_insert" ON tic_income_entries FOR INSERT
  WITH CHECK (public.resident_owns_cert(certification_id, true));
CREATE POLICY "tic_income_self_update" ON tic_income_entries FOR UPDATE
  USING (public.resident_owns_cert(certification_id, true))
  WITH CHECK (public.resident_owns_cert(certification_id, true));
CREATE POLICY "tic_income_self_delete" ON tic_income_entries FOR DELETE
  USING (public.resident_owns_cert(certification_id, true));

DROP POLICY IF EXISTS "tic_assets_self_select" ON tic_asset_entries;
DROP POLICY IF EXISTS "tic_assets_self_insert" ON tic_asset_entries;
DROP POLICY IF EXISTS "tic_assets_self_update" ON tic_asset_entries;
DROP POLICY IF EXISTS "tic_assets_self_delete" ON tic_asset_entries;
CREATE POLICY "tic_assets_self_select" ON tic_asset_entries FOR SELECT
  USING (public.resident_owns_cert(certification_id, false));
CREATE POLICY "tic_assets_self_insert" ON tic_asset_entries FOR INSERT
  WITH CHECK (public.resident_owns_cert(certification_id, true));
CREATE POLICY "tic_assets_self_update" ON tic_asset_entries FOR UPDATE
  USING (public.resident_owns_cert(certification_id, true))
  WITH CHECK (public.resident_owns_cert(certification_id, true));
CREATE POLICY "tic_assets_self_delete" ON tic_asset_entries FOR DELETE
  USING (public.resident_owns_cert(certification_id, true));
