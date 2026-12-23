-- ══════════════════════════════════════════════════════════════════
-- Inspections rework (move-in, annual, and the two RV forms)
--
-- One record per inspection now carries everything: who it is for, the
-- form that was filled in, the answers, photos and the sign-off. Before,
-- the schedule entry and the filled-in checklist were two unrelated rows.
--
-- Access rules after this file:
--   • Staff (admin, maintenance) read and write all inspections, as before.
--   • A resident reads only inspections recorded against THEIR OWN resident
--     record. Before, the rule was "same unit", so a new resident could
--     read the previous household's inspections of that unit.
--   • Inspection photos: staff read all; a resident reads only the photos
--     of their own inspections. Before, any signed-in user could read any
--     inspection photo.
--   • Nothing changes for signed-out visitors (no access).
--
-- Run in the Supabase SQL editor. Safe to run twice. Nothing is deleted.
-- ══════════════════════════════════════════════════════════════════

ALTER TABLE unit_inspections
  ADD COLUMN IF NOT EXISTS type         text,
  ADD COLUMN IF NOT EXISTS resident_id  uuid REFERENCES residents(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS responses    jsonb,
  ADD COLUMN IF NOT EXISTS signoff      jsonb,
  ADD COLUMN IF NOT EXISTS time_window  text,
  ADD COLUMN IF NOT EXISTS started_at   timestamptz,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS notified_at  timestamptz;

CREATE INDEX IF NOT EXISTS unit_inspections_resident_idx ON unit_inspections (resident_id);
CREATE INDEX IF NOT EXISTS unit_inspections_unit_idx     ON unit_inspections (unit_id);

-- Label existing records with their kind, where the old category makes it clear.
UPDATE unit_inspections SET type = CASE
    WHEN category ~* 'move[ -]?in'  THEN 'move_in'
    WHEN category ~* 'quarterly'    THEN 'rv_quarterly'
    WHEN category ~* '\mrv\M'       THEN 'rv_annual'
    WHEN category ~* 'annual'       THEN 'annual'
  END
WHERE type IS NULL;

-- Attach existing records to a resident so current residents keep seeing
-- their history. Only where it is unambiguous: exactly one active resident
-- in the unit, who had already moved in by the inspection date. Anything
-- else stays staff-only.
UPDATE unit_inspections ui
SET resident_id = r.id
FROM residents r
WHERE ui.resident_id IS NULL
  AND ui.unit_id IS NOT NULL
  AND r.unit_id = ui.unit_id
  AND COALESCE(r.status, 'active') = 'active'
  AND (r.move_in_date IS NULL OR r.move_in_date <= ui.inspection_date)
  AND (SELECT count(*) FROM residents r2
       WHERE r2.unit_id = ui.unit_id AND COALESCE(r2.status, 'active') = 'active') = 1;

-- Residents: own inspections only.
DROP POLICY IF EXISTS "unit_insp_self_select" ON unit_inspections;
CREATE POLICY "unit_insp_self_select" ON unit_inspections FOR SELECT TO authenticated
  USING (resident_id IS NOT NULL AND resident_id = public.current_user_resident_id());

-- Staff updates must also leave the row staff-writable (adds the missing check).
DROP POLICY IF EXISTS "unit_insp_admin_staff_update" ON unit_inspections;
CREATE POLICY "unit_insp_admin_staff_update" ON unit_inspections FOR UPDATE TO authenticated
  USING (public.current_user_role() IN ('admin', 'maintenance'))
  WITH CHECK (public.current_user_role() IN ('admin', 'maintenance'));

-- Inspection photos. Files are stored as <inspection code>/<item>/<file>.
DROP POLICY IF EXISTS "inspection_attachments_select"          ON storage.objects;
DROP POLICY IF EXISTS "inspection_attachments_staff_select"    ON storage.objects;
DROP POLICY IF EXISTS "inspection_attachments_resident_select" ON storage.objects;
CREATE POLICY "inspection_attachments_staff_select" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'inspection-attachments' AND public.current_user_role() IN ('admin', 'maintenance'));
CREATE POLICY "inspection_attachments_resident_select" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'inspection-attachments' AND EXISTS (
    SELECT 1 FROM public.unit_inspections ui
    WHERE ui.code = split_part(storage.objects.name, '/', 1)
      AND ui.resident_id IS NOT NULL
      AND ui.resident_id = public.current_user_resident_id()));
