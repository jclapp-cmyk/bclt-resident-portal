-- ══════════════════════════════════════════════════════════════════
-- Let a resident save their own phone, email, SMS consent and preferred
-- contact method
--
-- Only admins may UPDATE the residents table, so a resident's "Save
-- Changes" and the SMS-consent tick box on My Profile changed nothing
-- (the database silently updated zero rows). A blanket resident UPDATE
-- rule would also let them edit rent-related columns, so this adds a
-- narrow function instead: it changes only these four fields (phone, email, SMS consent, preferred
-- contact method), and only
-- on the caller's own record (admins may use it for any resident).
--
-- Run in the Supabase SQL editor. Safe to run twice.
-- ══════════════════════════════════════════════════════════════════

ALTER TABLE residents ADD COLUMN IF NOT EXISTS sms_consent boolean DEFAULT false;

-- Earlier version of this file created a 4-argument function; replace it.
DROP FUNCTION IF EXISTS public.update_resident_contact(uuid, text, text, boolean);

CREATE OR REPLACE FUNCTION public.update_resident_contact(
  p_resident_id uuid,
  p_phone text DEFAULT NULL,
  p_email text DEFAULT NULL,
  p_sms_consent boolean DEFAULT NULL,
  p_preferred_channel text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not signed in';
  END IF;
  IF p_resident_id IS NULL THEN
    RAISE EXCEPTION 'No resident record is linked to this login';
  END IF;
  IF NOT (public.current_user_role() = 'admin'
          OR p_resident_id = public.current_user_resident_id()) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  IF p_preferred_channel IS NOT NULL
     AND p_preferred_channel NOT IN ('email', 'sms', 'both', 'phone') THEN
    RAISE EXCEPTION 'Unknown contact method';
  END IF;

  -- NULL means "leave unchanged".
  UPDATE residents SET
    phone             = coalesce(p_phone, phone),
    email             = coalesce(nullif(trim(p_email), ''), email),
    sms_consent       = coalesce(p_sms_consent, sms_consent),
    preferred_channel = coalesce(p_preferred_channel, preferred_channel)
  WHERE id = p_resident_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Resident not found';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.update_resident_contact(uuid, text, text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_resident_contact(uuid, text, text, boolean, text) TO authenticated;
