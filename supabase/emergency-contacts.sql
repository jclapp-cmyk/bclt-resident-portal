-- ══════════════════════════════════════════════════════════════════
-- Emergency contacts
--
-- My Profile → Emergency Contacts kept its entries only in the browser's
-- memory: nothing was ever stored, so they vanished on reload and staff
-- never saw them. This adds the table.
--
-- Who can do what (these are other people's names and phone numbers, so
-- access is kept tight):
--   • a resident reads and edits the contacts on their own record only;
--   • admins read and edit all of them;
--   • maintenance staff can read them (to reach someone in an emergency)
--     but not change them;
--   • nobody signed out can see anything.
--
-- Run in the Supabase SQL editor. Safe to run twice.
-- ══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS emergency_contacts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resident_id  uuid NOT NULL REFERENCES residents(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  relationship text CHECK (relationship IS NULL OR char_length(relationship) <= 60),
  phone        text NOT NULL CHECK (char_length(phone) BETWEEN 1 AND 40),
  email        text CHECK (email IS NULL OR char_length(email) <= 200),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS emergency_contacts_resident_idx ON emergency_contacts (resident_id);

ALTER TABLE emergency_contacts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON emergency_contacts FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON emergency_contacts TO authenticated;

DROP POLICY IF EXISTS "ec_staff_select"    ON emergency_contacts;
DROP POLICY IF EXISTS "ec_admin_insert"    ON emergency_contacts;
DROP POLICY IF EXISTS "ec_admin_update"    ON emergency_contacts;
DROP POLICY IF EXISTS "ec_admin_delete"    ON emergency_contacts;
DROP POLICY IF EXISTS "ec_resident_select" ON emergency_contacts;
DROP POLICY IF EXISTS "ec_resident_insert" ON emergency_contacts;
DROP POLICY IF EXISTS "ec_resident_update" ON emergency_contacts;
DROP POLICY IF EXISTS "ec_resident_delete" ON emergency_contacts;

-- Staff
CREATE POLICY "ec_staff_select" ON emergency_contacts FOR SELECT TO authenticated
  USING (public.current_user_role() IN ('admin', 'maintenance'));
CREATE POLICY "ec_admin_insert" ON emergency_contacts FOR INSERT TO authenticated
  WITH CHECK (public.current_user_role() = 'admin');
CREATE POLICY "ec_admin_update" ON emergency_contacts FOR UPDATE TO authenticated
  USING (public.current_user_role() = 'admin') WITH CHECK (public.current_user_role() = 'admin');
CREATE POLICY "ec_admin_delete" ON emergency_contacts FOR DELETE TO authenticated
  USING (public.current_user_role() = 'admin');

-- Residents: their own record only. WITH CHECK stops a row being created
-- for, or moved to, someone else's record.
CREATE POLICY "ec_resident_select" ON emergency_contacts FOR SELECT TO authenticated
  USING (resident_id = public.current_user_resident_id());
CREATE POLICY "ec_resident_insert" ON emergency_contacts FOR INSERT TO authenticated
  WITH CHECK (resident_id = public.current_user_resident_id());
CREATE POLICY "ec_resident_update" ON emergency_contacts FOR UPDATE TO authenticated
  USING (resident_id = public.current_user_resident_id())
  WITH CHECK (resident_id = public.current_user_resident_id());
CREATE POLICY "ec_resident_delete" ON emergency_contacts FOR DELETE TO authenticated
  USING (resident_id = public.current_user_resident_id());
