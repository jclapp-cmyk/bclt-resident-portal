-- ══════════════════════════════════════════════════════
-- GO-LIVE — start rent tracking at January 2027.
-- Run once in the Supabase SQL editor.
--
-- Sets rent_tracked_from to 2027-01 for every active resident that
-- has none, so HomeBase stops billing months before go-live. It does
-- not touch payments, leases or starting balances. Anything a
-- resident truly owes on December 31 belongs in their starting
-- balance (resident page > Payments > Starting Balance).
--
-- Returns one count. No names or amounts.
--
-- To undo:  UPDATE residents SET rent_tracked_from = NULL
--           WHERE rent_tracked_from = '2027-01';
-- ══════════════════════════════════════════════════════

WITH changed AS (
  UPDATE residents
  SET rent_tracked_from = '2027-01'
  WHERE status = 'active' AND rent_tracked_from IS NULL
  RETURNING 1
)
SELECT 'Residents now tracked from 2027-01' AS verdict, count(*) AS n FROM changed;
