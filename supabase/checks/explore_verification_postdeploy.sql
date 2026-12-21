-- Explore verification: post-deploy check (Phase 11).
--
-- READ-ONLY. Run in the Supabase SQL editor AFTER the eight migrations.
-- It changes nothing. Every row should say "ok"; "info" rows are for you to
-- read; anything "PROBLEM" needs fixing before the app goes live.

with
migration(step, marker) as (values
  ('1 foundation', 'explore_verification_can_read_evidence'),
  ('2 applicant', 'explore_verification_open_appeal'),
  ('3 officers', 'explore_verification_daily_tick'),
  ('4 centre', 'admin_explore_verification_officers'),
  ('5 direct', 'admin_explore_verification_search_accounts'),
  ('6 invitations', 'admin_explore_verification_invitation_analytics'),
  ('7 lifecycle', 'admin_explore_verification_reviews_due'),
  ('8 email invitations', 'admin_explore_verification_create_external_invitation')),
verification_table as (
  select c.oid, c.relname from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'explore_verification%'),
verification_function as (
  select p.oid, p.proname, p.prosecdef, p.proconfig from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname like '%explore_verification%'),
checks(check_name, result, detail) as (
  select 'migration ' || step,
    case when exists (select 1 from pg_proc where proname = marker and pronamespace = 'public'::regnamespace) then 'ok' else 'PROBLEM' end,
    case when exists (select 1 from pg_proc where proname = marker and pronamespace = 'public'::regnamespace) then '' else 'Not applied: run this migration.' end
  from migration
  union all
  select 'tables', case when count(*) >= 9 then 'ok' else 'PROBLEM' end, count(*) || ' verification tables'
  from verification_table
  union all
  select 'row level security',
    case when bool_and(c.relrowsecurity) then 'ok' else 'PROBLEM' end,
    coalesce(string_agg(t.relname, ', ') filter (where not c.relrowsecurity), 'on for every table')
  from verification_table t join pg_class c on c.oid = t.oid
  union all
  select 'no anonymous table access',
    case when count(*) = 0 then 'ok' else 'PROBLEM' end,
    coalesce(string_agg(relname, ', '), '')
  from verification_table where has_table_privilege('anon', oid, 'select') or has_table_privilege('anon', oid, 'insert')
  union all
  select 'no anonymous privileged functions',
    case when count(*) = 0 then 'ok' else 'PROBLEM' end,
    coalesce(string_agg(proname, ', '), '')
  from verification_function where prosecdef and has_function_privilege('anon', oid, 'execute')
  union all
  select 'fixed search_path on privileged functions',
    case when count(*) = 0 then 'ok' else 'PROBLEM' end,
    coalesce(string_agg(proname, ', '), '')
  from verification_function
  where prosecdef and not exists (select 1 from unnest(coalesce(proconfig, '{}')) c where c like 'search_path=%')
  union all
  select 'evidence bucket private',
    case (select public from storage.buckets where id = 'explore-verification-evidence')
      when false then 'ok' when true then 'PROBLEM' else 'PROBLEM' end,
    case (select public from storage.buckets where id = 'explore-verification-evidence')
      when true then 'The bucket is public: make it private.' when false then '' else 'Bucket missing: re-run migration 1.' end
  union all
  select 'officer role',
    case when exists (select 1 from public.admin_roles where role_key = 'explore_verification_officer') then 'ok' else 'PROBLEM' end,
    'Give it to reviewers on the admin Team page.'
  union all
  select 'settings row',
    case when exists (select 1 from public.admin_feature_flags where flag_key = 'explore_verification') then 'ok' else 'PROBLEM' end, ''
  union all
  select 'applications',
    'info',
    case when coalesce((select enabled from public.admin_feature_flags where flag_key = 'explore_verification'), false)
      then 'OPEN: people can apply.' else 'Closed (the default). Open them in Admin > Explore verification > Settings when officers are ready.' end
  union all
  select 'daily job (expiry, reminders)',
    case when to_regclass('cron.job') is null then 'PROBLEM'
      when (xpath('/row/c/text()', query_to_xml('select count(*) as c from cron.job where jobname = ''kunthai-explore-verification-daily''', false, true, '')))[1]::text::int = 1 then 'ok' else 'PROBLEM' end,
    case when to_regclass('cron.job') is null then 'pg_cron is not enabled.' else '' end
  union all
  select 'nightly document deletion job',
    case when to_regclass('cron.job') is null then 'PROBLEM'
      when (xpath('/row/c/text()', query_to_xml('select count(*) as c from cron.job where jobname = ''kunthai-explore-verification-purge''', false, true, '')))[1]::text::int = 1 then 'ok' else 'PROBLEM' end,
    case when to_regclass('cron.job') is null then 'pg_cron is not enabled.' else '' end
  union all
  select 'document deletion secret',
    'info',
    case when to_regclass('vault.secrets') is not null
          and (xpath('/row/c/text()', query_to_xml('select count(*) as c from vault.secrets where name = ''kunthai_explore_purge_secret''', false, true, '')))[1]::text::int > 0
      then 'Set: files past their retention date are deleted nightly.'
      else 'Not set yet: nothing is deleted until you follow "Turning on automatic document deletion".' end
  union all
  select 'legacy badges to re-confirm',
    'info',
    (select count(*) from public.explore_verification_credentials where source = 'legacy' and review_due_at is not null)::text
      || ' carried over from the old verified mark (Reviews due tab).'
)
select check_name, result, detail from checks
order by case result when 'PROBLEM' then 0 when 'info' then 2 else 1 end, check_name;
