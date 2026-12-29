-- ══════════════════════════════════════════════════════
-- GO-LIVE ACCESS CHECK — run in the Supabase SQL editor.
-- Read-only. Returns table and rule names only: no resident data.
-- Every row it returns is something to look at; no rows in a section is good.
-- ══════════════════════════════════════════════════════

-- 1. Tables with row-level security switched OFF (anyone signed in could read them).
SELECT '1 RLS off' AS finding, c.relname AS table_name, NULL AS rule, NULL AS applies_to, NULL AS command
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity

UNION ALL
-- 2. Rules that let every caller through (USING true / WITH CHECK true),
--    except on the reference tables that are meant to be public.
SELECT '2 open rule', tablename, policyname, array_to_string(roles, ','), cmd
FROM pg_policies
WHERE schemaname = 'public'
  AND (COALESCE(qual, 'true') = 'true' AND COALESCE(with_check, 'true') = 'true')
  AND NOT (cmd = 'SELECT' AND tablename IN ('properties', 'units', 'ami_reference', 'ami_rent_limits'))

UNION ALL
-- 3. Tables with RLS on but no rules at all (nobody but the server can use them;
--    fine if intended, a broken screen if not).
SELECT '3 no rules', c.relname, NULL, NULL, NULL
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
  AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname)

UNION ALL
-- 4. Views that skip the caller's own access rules.
SELECT '4 view bypasses rules', c.relname, NULL, NULL, NULL
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'v'
  AND NOT COALESCE((SELECT option_value::boolean FROM pg_options_to_table(c.reloptions) WHERE option_name = 'security_invoker'), false)

UNION ALL
-- 5. File storage buckets that are public (anyone with a link can open files).
SELECT '5 public bucket', name, NULL, NULL, NULL FROM storage.buckets WHERE public

UNION ALL
-- 6. File storage rules that let every caller through.
SELECT '6 open storage rule', tablename, policyname, array_to_string(roles, ','), cmd
FROM pg_policies
WHERE schemaname = 'storage' AND COALESCE(qual, 'true') = 'true' AND COALESCE(with_check, 'true') = 'true'

ORDER BY 1, 2, 3;
