-- Import page setup. Run once in the Supabase SQL editor before importing.
-- Adds one optional column. Existing residents are not changed.
--
-- rent_tracked_from (YYYY-MM): the first month HomeBase expects rent for a
-- resident. Imported tenants keep their real lease start, but their payments
-- before this month were never recorded here, so without it every earlier month
-- would show as unpaid. Anything owed by then goes in starting_balance.
ALTER TABLE residents ADD COLUMN IF NOT EXISTS rent_tracked_from TEXT
  CHECK (rent_tracked_from ~ '^\d{4}-(0[1-9]|1[0-2])$');

NOTIFY pgrst, 'reload schema';
