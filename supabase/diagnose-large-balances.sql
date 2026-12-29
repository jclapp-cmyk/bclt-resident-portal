-- ══════════════════════════════════════════════════════
-- DIAGNOSTIC — why do some residents show a large rent balance?
-- Run in the Supabase SQL editor. Read-only; changes nothing.
--
-- Returns COUNTS AND VERDICT STRINGS ONLY. No names, no rent
-- amounts, no dates, no slugs. Output is safe to share.
--
-- A resident's balance is: starting_balance + every ledger month's
-- (rent due - payments). The ledger has a month for every month
-- from the lease start, or from rent_tracked_from when that is set.
-- "Large" here means owing more than two months' rent.
-- ══════════════════════════════════════════════════════

WITH per_resident AS (
  SELECT
    r.id,
    r.rent_tracked_from AS tracked,
    COALESCE(r.starting_balance, 0) AS sb,
    (SELECT count(*) FROM leases l WHERE l.resident_id = r.id AND l.status = 'active') AS active_leases,
    COALESCE(led.rent, 0) AS rent,
    COALESCE(led.months, 0) AS months,
    COALESCE(led.owed, 0) AS owed
  FROM residents r
  LEFT JOIN (
    SELECT
      rl.resident_uuid,
      max(rl.rent_due) AS rent,
      count(*) AS months,
      sum(rl.rent_due - rl.tenant_paid - rl.hap_received) AS owed
    FROM rent_ledger rl
    JOIN residents rr ON rr.id = rl.resident_uuid
    WHERE rr.rent_tracked_from IS NULL OR rl.month >= rr.rent_tracked_from
    GROUP BY rl.resident_uuid
  ) led ON led.resident_uuid = r.id
  WHERE r.status = 'active'
),
flagged AS (
  SELECT *, (rent > 0 AND sb + owed > 2 * rent) AS large FROM per_resident
)
SELECT 1 AS ord, 'Active residents' AS verdict, count(*) AS n FROM flagged
UNION ALL SELECT 2, 'Active residents with no ledger rows at all (no active lease, unit or property)', count(*) FROM flagged WHERE months = 0
UNION ALL SELECT 3, 'Residents owing more than 2 months rent', count(*) FROM flagged WHERE large
UNION ALL SELECT 4, '  ...of those: no rent_tracked_from, so billed for every month since lease start', count(*) FROM flagged WHERE large AND tracked IS NULL
UNION ALL SELECT 5, '  ...of those: rent_tracked_from is set but earlier than 2027-01', count(*) FROM flagged WHERE large AND tracked < '2027-01'
UNION ALL SELECT 6, '  ...of those: more than one active lease (each month billed more than once)', count(*) FROM flagged WHERE large AND active_leases > 1
UNION ALL SELECT 7, '  ...of those: starting balance alone is more than 2 months rent', count(*) FROM flagged WHERE large AND sb > 2 * rent
UNION ALL SELECT 8, '  ...of those: none of the above', count(*) FROM flagged WHERE large AND tracked >= '2027-01' AND active_leases <= 1 AND sb <= 2 * rent
UNION ALL SELECT 9, 'All active residents: no rent_tracked_from', count(*) FROM flagged WHERE tracked IS NULL
UNION ALL SELECT 10, 'All active residents: rent_tracked_from earlier than 2027-01', count(*) FROM flagged WHERE tracked < '2027-01'
UNION ALL SELECT 11, 'All active residents: rent_tracked_from is 2027-01 or later', count(*) FROM flagged WHERE tracked >= '2027-01'
UNION ALL SELECT 12, 'All active residents: more than one active lease', count(*) FROM flagged WHERE active_leases > 1
UNION ALL SELECT 13, 'All active residents: starting balance above zero', count(*) FROM flagged WHERE sb > 0
UNION ALL SELECT 14, 'Residents billed for more than 12 months', count(*) FROM flagged WHERE months > 12
UNION ALL SELECT 15, 'Rent payments recorded (all time)', count(*) FROM rent_payments
UNION ALL SELECT 16, 'Distinct months that have a recorded payment', count(DISTINCT month) FROM rent_payments
UNION ALL SELECT 17, 'Rent payments recorded for a month before 2027-01', count(*) FROM rent_payments WHERE month < '2027-01'
ORDER BY ord;
