-- Explore verification: pre-flight check (Phase 11).
--
-- READ-ONLY. Run in the Supabase SQL editor BEFORE the eight migrations.
-- It changes nothing: it only reports. Every row should say "ok" except
-- rows marked "info". Fix any "MISSING" before running the migrations.

with
needed_extension(name) as (values ('pg_cron'), ('pg_net'), ('supabase_vault')),
needed_table(name) as (values
  ('public.explore_profiles'), ('public.platform_notifications'), ('public.platform_account_controls'),
  ('public.admin_feature_flags'), ('public.admin_roles'), ('public.admin_permissions'),
  ('public.admin_role_permissions'), ('public.admin_assignments'), ('public.admin_approvals'),
  ('public.admin_staff_profiles'), ('storage.buckets'), ('storage.objects')),
needed_function(name) as (values
  ('admin_log_action'), ('admin_has_permission'), ('admin_like_pattern'), ('admin_assignment_is_active'),
  ('kunthai_public_user_id_from_uuid'), ('account_deletion_in_progress')),
needed_column(tbl, col) as (values
  ('explore_profiles', 'user_id'), ('explore_profiles', 'display_name'), ('explore_profiles', 'username'),
  ('explore_profiles', 'avatar_url'), ('explore_profiles', 'verified'), ('explore_profiles', 'deactivated_at'),
  ('platform_notifications', 'category'), ('platform_notifications', 'workspace'), ('platform_notifications', 'action_data'),
  ('platform_notifications', 'channels'), ('platform_notifications', 'presentation'), ('platform_notifications', 'dedupe_key'),
  ('platform_notifications', 'displayed_at'), ('admin_approvals', 'action_type'), ('admin_approvals', 'payload'),
  ('admin_staff_profiles', 'staff_number'), ('platform_account_controls', 'expires_at')),
checks as (
select 'extension ' || name as check_name,
  case when exists (select 1 from pg_extension where extname = name) then 'ok' else 'MISSING' end as result,
  'Enable it under Database > Extensions.' as detail
from needed_extension
union all
select 'table ' || name, case when to_regclass(name) is not null then 'ok' else 'MISSING' end, ''
from needed_table
union all
select 'function public.' || name,
  case when exists (select 1 from pg_proc where proname = name and pronamespace = 'public'::regnamespace) then 'ok' else 'MISSING' end, ''
from needed_function
union all
select 'column ' || tbl || '.' || col,
  case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = tbl and column_name = col)
    then 'ok' else 'MISSING' end, ''
from needed_column
union all
select 'install state',
  'info',
  case when to_regclass('public.explore_verification_credentials') is null
    then 'Fresh install: no verification tables yet.'
    else 'Already installed (in part or fully). Every migration is safe to run again.' end
union all
select 'profiles with the old verified mark',
  'info',
  case when to_regclass('public.explore_profiles') is null then 'Skipped: no explore_profiles table.'
  else (xpath('/row/c/text()', query_to_xml('select count(*) as c from public.explore_profiles where verified', false, true, '')))[1]::text
    || ' profiles have the old verified mark. Those without a new badge get a legacy badge to re-confirm within 30 days (nothing is removed).' end
union all
select 'native push delivery',
  'info',
  case when to_regclass('public.push_outbox') is not null
    then 'Push outbox found: verification notices will also be pushed to phones.'
    else 'No push outbox: verification notices arrive in the app only (push needs the native push migrations).' end
union all
select 'email sending (Resend)',
  'info',
  'Check under Edge Functions > Secrets that RESEND_API_KEY exists (the account emails already use it).'
)
select check_name, result, detail from checks
order by case result when 'MISSING' then 0 when 'info' then 1 else 2 end, check_name;
