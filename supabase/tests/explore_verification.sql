-- Run ONLY against an isolated, disposable explore_verification_test database:
-- createdb -h <host> -p <port> explore_verification_test
-- psql -h <host> -p <port> -d explore_verification_test -v ON_ERROR_STOP=1 \
--   -f supabase/tests/explore_verification.sql
-- Stubs auth, storage and the admin/notification tables the verification
-- migrations rely on, loads the three migrations twice, then walks every
-- pathway: standard and professional applications, second-officer approval,
-- direct grants, revocation and appeal, invitations, expiry, storage access
-- and the guard on explore_profiles.verified.
\set ON_ERROR_STOP on
do $$ begin if current_database() <> 'explore_verification_test' then raise exception 'This fixture requires the disposable explore_verification_test database.'; end if; end $$;

drop schema if exists public cascade;
drop schema if exists auth cascade;
drop schema if exists storage cascade;
create schema public;
create schema auth;
create schema storage;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role service_role; exception when duplicate_object then null; end $$;
grant usage on schema public, auth, storage to authenticated, service_role;
-- Like a real Supabase project: new functions and tables are granted to the API
-- roles by default, so the migrations must revoke what anon may not use.
grant usage on schema public to anon;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
create extension if not exists pgcrypto;

-- auth -----------------------------------------------------------------------
create table auth.users(
  id uuid primary key, email text, created_at timestamptz not null default now(),
  email_confirmed_at timestamptz, phone_confirmed_at timestamptz,
  raw_user_meta_data jsonb not null default '{}'
);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

-- storage --------------------------------------------------------------------
create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
create function storage.foldername(name text) returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1:greatest(array_length(string_to_array(name, '/'), 1) - 1, 0)]
$$;
alter table storage.objects enable row level security;
grant select, insert, delete on storage.objects to authenticated;

-- public stubs ---------------------------------------------------------------
create table public.explore_profiles(
  user_id uuid primary key references auth.users on delete cascade,
  display_name text not null default '', username text, avatar_url text,
  verified boolean not null default false, deactivated_at timestamptz
);
grant select, update on public.explore_profiles to authenticated;

create table public.explore_posts(id uuid primary key default gen_random_uuid(), user_id uuid, actor_type text default 'profile',
  author_name text, author_avatar_url text, body text);
create table public.explore_post_comments(id uuid primary key default gen_random_uuid(), user_id uuid, actor_type text default 'profile',
  author_name text, author_avatar_url text);
grant select, insert, update on public.explore_posts, public.explore_post_comments to authenticated;

create table public.admin_roles(id uuid primary key default gen_random_uuid(), role_key text unique not null, name text not null,
  description text not null default '', rank smallint not null default 10, is_system boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.admin_permissions(permission_key text primary key, name text not null, description text not null default '',
  permission_group text not null default 'platform', created_at timestamptz not null default now());
create table public.admin_role_permissions(role_id uuid references public.admin_roles on delete cascade,
  permission_key text references public.admin_permissions on delete cascade, primary key (role_id, permission_key));
create table public.admin_assignments(id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users on delete cascade,
  role_id uuid not null references public.admin_roles, sector_scopes text[] not null default array['all'],
  status text not null default 'active', expires_at timestamptz);
create table public.admin_cases(id uuid primary key default gen_random_uuid());
create table public.admin_approvals(id uuid primary key default gen_random_uuid(), case_id uuid references public.admin_cases,
  action_type text not null, requested_by uuid references auth.users on delete set null, reviewed_by uuid references auth.users on delete set null,
  status text not null default 'pending', request_note text not null default '', review_note text not null default '',
  payload jsonb not null default '{}', created_at timestamptz not null default now(), reviewed_at timestamptz);
create table public.admin_audit_logs(id uuid primary key default gen_random_uuid(), actor_user_id uuid, action_key text not null,
  sector text, resource_type text, resource_id uuid, reason text not null default '', before_state jsonb, after_state jsonb,
  metadata jsonb not null default '{}', created_at timestamptz not null default now());
create table public.admin_feature_flags(flag_key text primary key, name text not null, description text not null default '',
  sector text not null default 'platform', enabled boolean not null default false, configuration jsonb not null default '{}',
  updated_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.platform_notifications(id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users on delete cascade,
  sector text, notification_type text, title text, body text, priority text, status text, category text, workspace text,
  action_target text, action_data jsonb, channels text[], presentation text, dedupe_key text, created_at timestamptz default now());
create unique index platform_notifications_user_dedupe_idx on public.platform_notifications(user_id, dedupe_key) where dedupe_key is not null;
create table public.platform_account_controls(user_id uuid primary key, status text, reason text, restricted_sectors text[] not null default array['all'],
  expires_at timestamptz, updated_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.admin_staff_profiles(user_id uuid primary key references auth.users on delete cascade, staff_number text not null);
create function public.admin_assignment_is_active(assignment public.admin_assignments) returns boolean language sql stable as $$
  select assignment.status = 'active' and (assignment.expires_at is null or assignment.expires_at > now())
$$;

create function public.account_deletion_in_progress() returns boolean language sql stable as $$
  select coalesce(current_setting('kunthai.account_deletion', true), '') = 'on'
$$;
create function public.admin_has_permission(requested_permission text, requested_sector text default null, user_uuid uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admin_assignments a join public.admin_role_permissions rp on rp.role_id = a.role_id
    where a.user_id = user_uuid and a.status = 'active' and rp.permission_key = requested_permission
      and (requested_sector is null or 'all' = any(a.sector_scopes) or requested_sector = any(a.sector_scopes)))
$$;
create function public.admin_log_action(action_key text, sector_key text default null, resource_kind text default null,
  resource_uuid uuid default null, case_uuid uuid default null, action_reason text default '', previous_state jsonb default null,
  next_state jsonb default null, action_metadata jsonb default '{}') returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  insert into public.admin_audit_logs(actor_user_id, action_key, sector, resource_type, resource_id, reason, before_state, after_state, metadata)
  values (auth.uid(), action_key, sector_key, resource_kind, resource_uuid, coalesce(action_reason, ''), previous_state, next_state, coalesce(action_metadata, '{}'))
  returning id into v;
  return v;
end $$;
create function public.admin_like_pattern(p_search text) returns text language sql immutable as $$
  select case when length(btrim(coalesce(p_search, ''))) = 0 then null else
    '%' || replace(replace(replace(lower(btrim(p_search)), '\', '\\'), '%', '\%'), '_', '\_') || '%' end
$$;
create function public.kunthai_public_user_id_from_uuid(input_user_id uuid) returns text language sql stable as $$
  select 'KTU-' || upper(left(replace(input_user_id::text, '-', ''), 4))
$$;

insert into public.admin_roles(role_key, name) values
  ('super_admin', 'Super'), ('chief_admin', 'Chief'), ('explore_manager', 'Explore Manager'),
  ('operations_lead', 'Ops'), ('auditor', 'Auditor'), ('analyst', 'Analyst'), ('support_officer', 'Support');

-- People: A applicant, B and D officers, C chief, M explore manager, S support
-- admin, E minor, F/G direct-grant subjects, H/I/J invitation and info cases,
-- K already marked verified before the migration.
insert into auth.users(id, email, raw_user_meta_data) values
  ('a0000000-0000-0000-0000-00000000000a', 'a@x.test', '{"first_name":"Ama"}'),
  ('b0000000-0000-0000-0000-00000000000b', 'b@x.test', '{}'),
  ('c0000000-0000-0000-0000-00000000000c', 'c@x.test', '{}'),
  ('d0000000-0000-0000-0000-00000000000d', 'd@x.test', '{}'),
  ('e0000000-0000-0000-0000-00000000000e', 'e@x.test', '{}'),
  ('f0000000-0000-0000-0000-00000000000f', 'f@x.test', '{}'),
  ('99999999-0000-0000-0000-000000000001', 'g@x.test', '{}'),
  ('99999999-0000-0000-0000-000000000002', 'h@x.test', '{}'),
  ('99999999-0000-0000-0000-000000000003', 'i@x.test', '{}'),
  ('99999999-0000-0000-0000-000000000004', 'j@x.test', '{}'),
  ('99999999-0000-0000-0000-000000000005', 'k@x.test', '{}'),
  ('99999999-0000-0000-0000-000000000006', 'm@x.test', '{}'),
  ('99999999-0000-0000-0000-000000000007', 's@x.test', '{}');
insert into public.explore_profiles(user_id, display_name, username, verified)
select id, initcap(split_part(email, '@', 1)) || ' Person', split_part(email, '@', 1), email = 'k@x.test' from auth.users;

\i supabase/migrations/20261221130000_explore_verification_foundation.sql
\i supabase/migrations/20261221130100_explore_verification_applicant.sql
\i supabase/migrations/20261221130200_explore_verification_officers.sql
\i supabase/migrations/20261221130300_explore_verification_centre.sql
\i supabase/migrations/20261221130400_explore_verification_direct.sql
\i supabase/migrations/20261221130500_explore_verification_invitations.sql
\i supabase/migrations/20261221130600_explore_verification_lifecycle.sql
\i supabase/migrations/20261221130700_explore_verification_external_invitations.sql
\i supabase/migrations/20261221130000_explore_verification_foundation.sql
\i supabase/migrations/20261221130100_explore_verification_applicant.sql
\i supabase/migrations/20261221130200_explore_verification_officers.sql
\i supabase/migrations/20261221130300_explore_verification_centre.sql
\i supabase/migrations/20261221130400_explore_verification_direct.sql
\i supabase/migrations/20261221130500_explore_verification_invitations.sql
\i supabase/migrations/20261221130600_explore_verification_lifecycle.sql
\i supabase/migrations/20261221130700_explore_verification_external_invitations.sql

insert into public.admin_assignments(user_id, role_id)
select v.uid::uuid, r.id from (values
  ('b0000000-0000-0000-0000-00000000000b', 'explore_verification_officer'),
  ('d0000000-0000-0000-0000-00000000000d', 'explore_verification_officer'),
  ('c0000000-0000-0000-0000-00000000000c', 'chief_admin'),
  ('99999999-0000-0000-0000-000000000006', 'explore_manager'),
  ('99999999-0000-0000-0000-000000000007', 'support_officer')
) v(uid, role_key) join public.admin_roles r on r.role_key = v.role_key;

create function pg_temp.as_user(p uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub', coalesce(p::text, ''), false) $$;
create function pg_temp.expect_error(p_sql text, p_fragment text) returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
    if position(lower(p_fragment) in lower(sqlerrm)) = 0 then raise exception 'expected "%" got "%"', p_fragment, sqlerrm; end if;
    return;
  end;
  raise exception 'expected error "%" but statement succeeded', p_fragment;
end $$;
create function pg_temp.upload(p_user uuid, p_app uuid, p_file text) returns text language plpgsql as $$
declare v_path text := p_user::text || '/' || p_app::text || '/' || p_file;
begin
  insert into storage.objects(bucket_id, name, owner) values ('explore-verification-evidence', v_path, p_user);
  return v_path;
end $$;
create table pg_temp.ids(k text primary key, v uuid);
grant all on pg_temp.ids to authenticated;

-- 0. Legacy profile K became a legacy standard credential -----------------------
do $$ begin
  if not exists (select 1 from public.explore_verification_credentials
    where user_id = '99999999-0000-0000-0000-000000000005' and source = 'legacy' and status = 'active' and review_due_at is not null) then
    raise exception 'legacy verified profile should become a legacy credential';
  end if;
  if (select count(*) from public.explore_verification_credentials) <> 1 then raise exception 'migration ran twice: duplicate legacy credential'; end if;
end $$;

set role authenticated;

-- 1. Closed until an officer opens applications ----------------------------------
select pg_temp.as_user('a0000000-0000-0000-0000-00000000000a');
select pg_temp.expect_error($$select public.explore_verification_save_draft(null, 'standard')$$, 'not open yet');
select pg_temp.expect_error($$select * from public.explore_verification_applications$$, 'permission denied');
select pg_temp.expect_error($$update public.explore_profiles set verified = true where user_id = auth.uid()$$, 'Only KunThai verification');

select pg_temp.as_user('99999999-0000-0000-0000-000000000007');
select pg_temp.expect_error($$select public.admin_explore_verification_update_settings(true, '{}')$$, 'Not authorized');
select pg_temp.expect_error($$update public.explore_profiles set verified = true where user_id = auth.uid()$$, 'Only KunThai verification');

select pg_temp.as_user('c0000000-0000-0000-0000-00000000000c');
select pg_temp.expect_error($$select public.admin_explore_verification_update_settings(true, '{"positionChars": 0}')$$, 'between 1 and 3650');
select public.admin_explore_verification_update_settings(true, '{}');

-- 2. Standard application by A ---------------------------------------------------
select pg_temp.as_user('a0000000-0000-0000-0000-00000000000a');
insert into pg_temp.ids select 'appA', (public.explore_verification_save_draft(null, 'standard', null,
  '{"legalName":"Ama Kamara","countryIso":"sl","idDocumentType":"national_id"}') ->> 'id')::uuid;
select pg_temp.expect_error($$select public.explore_verification_save_draft(null, 'standard')$$, 'already have an open');
select pg_temp.expect_error($$select public.explore_verification_submit((select v from pg_temp.ids where k = 'appA'))$$, 'date of birth');
select public.explore_verification_save_draft((select v from pg_temp.ids where k = 'appA'), 'standard', null, '{"dateOfBirth":"1990-05-01"}');
select pg_temp.expect_error($$select public.explore_verification_submit((select v from pg_temp.ids where k = 'appA'))$$, 'photo of your identity document');
-- Uploads: only into one's own open application folder.
select pg_temp.expect_error($$insert into storage.objects(bucket_id, name) values ('explore-verification-evidence',
  'b0000000-0000-0000-0000-00000000000b/' || (select v from pg_temp.ids where k = 'appA') || '/x.jpg')$$, 'row-level security');
select public.explore_verification_register_evidence((select v from pg_temp.ids where k = 'appA'), 'id_front',
  pg_temp.upload(auth.uid(), (select v from pg_temp.ids where k = 'appA'), 'id_front.jpg'), 'image/jpeg', 200000, 'abc123');
select pg_temp.expect_error($$select public.explore_verification_register_evidence((select v from pg_temp.ids where k = 'appA'), 'selfie',
  'a0000000-0000-0000-0000-00000000000a/other/selfie.jpg', 'image/jpeg', 100)$$, 'not in your application folder');
select pg_temp.expect_error($$select public.explore_verification_register_evidence((select v from pg_temp.ids where k = 'appA'), 'selfie',
  pg_temp.upload(auth.uid(), (select v from pg_temp.ids where k = 'appA'), 'selfie.pdf'), 'application/pdf', 100)$$, 'selfie must be a photo');
select public.explore_verification_register_evidence((select v from pg_temp.ids where k = 'appA'), 'selfie',
  pg_temp.upload(auth.uid(), (select v from pg_temp.ids where k = 'appA'), 'selfie.jpg'), 'image/jpeg', 150000);
select pg_temp.expect_error($$select public.explore_verification_register_evidence((select v from pg_temp.ids where k = 'appA'), 'staff_id',
  pg_temp.upload(auth.uid(), (select v from pg_temp.ids where k = 'appA'), 'staff.jpg'), 'image/jpeg', 100)$$, 'only needs an identity document');
select public.explore_verification_submit((select v from pg_temp.ids where k = 'appA'));
select pg_temp.expect_error($$select public.explore_verification_submit((select v from pg_temp.ids where k = 'appA'))$$, 'already been sent');

-- Storage reads: owner yes, another user no.
select pg_temp.as_user('f0000000-0000-0000-0000-00000000000f');
do $$ begin
  if exists (select 1 from storage.objects where name like 'a0000000-0000-0000-0000-00000000000a/%') then
    raise exception 'another user must not see A''s evidence';
  end if;
end $$;

-- 3. Officer review ---------------------------------------------------------------
select pg_temp.as_user('99999999-0000-0000-0000-000000000007');
select pg_temp.expect_error($$select public.admin_explore_verification_list()$$, 'Not authorized');

select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
do $$ begin
  if (select count(*) from public.admin_explore_verification_list()) <> 1 then raise exception 'officer list should show A''s application'; end if;
  if (select count(*) from public.admin_explore_verification_list('ama')) <> 1 then raise exception 'search by name'; end if;
  if (select count(*) from storage.objects where name like 'a0000000-0000-0000-0000-00000000000a/%' and name like '%id_front%') <> 1 then
    raise exception 'officer with identity permission must read identity evidence';
  end if;
end $$;
select public.admin_explore_verification_assign((select v from pg_temp.ids where k = 'appA'));
select pg_temp.expect_error($$select public.admin_explore_verification_decide((select v from pg_temp.ids where k = 'appA'), 'approve',
  '{"identity_document_reviewed":true}')$$, 'Complete every checklist item');
select public.admin_explore_verification_decide((select v from pg_temp.ids where k = 'appA'), 'approve',
  '{"identity_document_reviewed":true,"identity_information_confirmed":true,"selfie_compared":true,"account_ownership_confirmed":true,"security_checks_completed":true}',
  '[]', 'Identity confirmed.');

-- Explore manager has no identity-document permission.
select pg_temp.as_user('99999999-0000-0000-0000-000000000006');
do $$ begin
  if exists (select 1 from storage.objects where name like 'a0000000-0000-0000-0000-00000000000a/%id_front%') then
    raise exception 'explore manager must not open identity documents';
  end if;
end $$;

reset role;
do $$ begin
  if not (select verified from public.explore_profiles where user_id = 'a0000000-0000-0000-0000-00000000000a') then
    raise exception 'approval should mirror explore_profiles.verified';
  end if;
  if (select assurance_level from public.explore_verification_credentials
      where user_id = 'a0000000-0000-0000-0000-00000000000a' and kind = 'standard' and status = 'active') <> 'A2' then
    raise exception 'document-verified standard should be A2';
  end if;
  if not exists (select 1 from public.platform_notifications where user_id = 'a0000000-0000-0000-0000-00000000000a'
                 and notification_type = 'verification_approved' and presentation = 'floating') then
    raise exception 'approval notice missing';
  end if;
  if not exists (select 1 from public.explore_verification_evidence where application_id = (select v from pg_temp.ids where k = 'appA')
                 and evidence_class = 'identity' and purge_after > now() + interval '89 days') then
    raise exception 'identity evidence should be scheduled for deletion after 90 days';
  end if;
  if not exists (select 1 from public.admin_audit_logs where action_key = 'explore_verification.approved') then
    raise exception 'approval must be audited';
  end if;
end $$;
set role authenticated;

select pg_temp.as_user('f0000000-0000-0000-0000-00000000000f');
do $$ begin
  if (select badge_category from public.explore_public_identities(array['a0000000-0000-0000-0000-00000000000a'::uuid])) <> 'standard' then
    raise exception 'public identity should show a standard badge';
  end if;
  if (select public.explore_verification_badge_card('a0000000-0000-0000-0000-00000000000a') ->> 'assuranceLevel') <> 'A2' then
    raise exception 'badge card assurance';
  end if;
end $$;
select pg_temp.expect_error($$update public.explore_public_verification set standard_active = false$$, 'permission denied');

-- 4. Professional (Government) application reusing A's identity --------------------
select pg_temp.as_user('a0000000-0000-0000-0000-00000000000a');
insert into pg_temp.ids select 'proA', (public.explore_verification_save_draft(null, 'professional', 'government', jsonb_build_object(
  'reuseCredentialId', (select c ->> 'id' from jsonb_array_elements(public.explore_verification_my_overview() -> 'credentials') c
    where c ->> 'kind' = 'standard' and c ->> 'status' = 'active'),
  'profession', 'Tax administrator', 'officialPosition', 'Commissioner General',
  'displayPosition', 'Commissioner General of Revenue', 'officialInstitution', 'National Revenue Authority',
  'displayInstitution', 'NRA', 'institutionCountryIso', 'SL')) ->> 'id')::uuid;
select public.explore_verification_register_evidence((select v from pg_temp.ids where k = 'proA'), 'appointment_letter',
  pg_temp.upload(auth.uid(), (select v from pg_temp.ids where k = 'proA'), 'letter.pdf'), 'application/pdf', 300000);
select pg_temp.expect_error($$select public.explore_verification_submit((select v from pg_temp.ids where k = 'proA'), true)$$, 'at most 3 words and 20 characters');
select public.explore_verification_save_draft((select v from pg_temp.ids where k = 'proA'), 'professional', null, '{"displayPosition":"Commissioner General"}');
select pg_temp.expect_error($$select public.explore_verification_submit((select v from pg_temp.ids where k = 'proA'), false)$$, 'show your approved position');
select public.explore_verification_submit((select v from pg_temp.ids where k = 'proA'), true);

select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
select pg_temp.expect_error($$select public.admin_explore_verification_decide((select v from pg_temp.ids where k = 'proA'), 'approve',
  '{"identity_assurance_satisfied":true,"institution_confirmed":true,"affiliation_confirmed":true,"profession_confirmed":true,"position_confirmed":true,"sector_confirmed":true,"documents_reviewed":true,"display_position_approved":true,"display_institution_approved":true,"licence_confirmed_or_not_applicable":true,"display_consent_obtained":true}',
  '[{"method":"other","detail":"looked at the letter"}]')$$, 'Documents alone are not enough');
insert into pg_temp.ids select 'apr1', (public.admin_explore_verification_decide((select v from pg_temp.ids where k = 'proA'), 'approve',
  '{"identity_assurance_satisfied":true,"institution_confirmed":true,"affiliation_confirmed":true,"profession_confirmed":true,"position_confirmed":true,"sector_confirmed":true,"documents_reviewed":true,"display_position_approved":true,"display_institution_approved":true,"licence_confirmed_or_not_applicable":true,"display_consent_obtained":true}',
  '[{"method":"official_website","detail":"Listed on nra.gov.sl leadership page"}]', 'Position confirmed.') ->> 'approvalId')::uuid;
select pg_temp.expect_error($$select public.admin_explore_verification_review_approval((select v from pg_temp.ids where k = 'apr1'), true, '')$$, 'different officer');
select pg_temp.as_user('a0000000-0000-0000-0000-00000000000a');
select pg_temp.expect_error($$select public.admin_explore_verification_review_approval((select v from pg_temp.ids where k = 'apr1'), true, '')$$, 'Not authorized');
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d');
select public.admin_explore_verification_review_approval((select v from pg_temp.ids where k = 'apr1'), true, 'Agree.');

select pg_temp.as_user('f0000000-0000-0000-0000-00000000000f');
do $$
declare r record;
begin
  select * into r from public.explore_public_identities(array['a0000000-0000-0000-0000-00000000000a'::uuid]);
  if r.badge_category <> 'government' or r.display_position <> 'Commissioner General' or r.display_institution <> 'NRA' then
    raise exception 'professional header expected, got % / % / %', r.badge_category, r.display_position, r.display_institution;
  end if;
end $$;

-- Hidden professional identity falls back to the standard badge.
select pg_temp.as_user('a0000000-0000-0000-0000-00000000000a');
select public.explore_verification_set_professional_visibility(
  (select (a ->> 'id')::uuid from jsonb_array_elements(public.explore_verification_my_overview() -> 'affiliations') a limit 1), false);
do $$ begin
  if (select badge_category from public.explore_public_identities(array['a0000000-0000-0000-0000-00000000000a'::uuid])) <> 'standard' then
    raise exception 'hidden professional should show the standard badge';
  end if;
end $$;
select public.explore_verification_set_professional_visibility(
  (select (a ->> 'id')::uuid from jsonb_array_elements(public.explore_verification_my_overview() -> 'affiliations') a limit 1), true);

-- Expiry: the daily job restores the username (standard badge stays).
reset role;
update public.explore_verification_credentials set expires_at = now() - interval '1 minute'
where user_id = 'a0000000-0000-0000-0000-00000000000a' and kind = 'professional';
update public.explore_public_verification set professional_expires_at = now() - interval '1 minute'
where user_id = 'a0000000-0000-0000-0000-00000000000a';
do $$ declare r record; begin
  -- Even before the job runs, the read applies expiry.
  perform pg_temp.as_user('f0000000-0000-0000-0000-00000000000f');
  select * into r from public.explore_public_identities(array['a0000000-0000-0000-0000-00000000000a'::uuid]);
  if r.badge_category <> 'standard' then raise exception 'expired professional must not show before the job runs'; end if;
end $$;
select public.explore_verification_daily_tick();
do $$ begin
  if (select status from public.explore_verification_credentials
      where user_id = 'a0000000-0000-0000-0000-00000000000a' and kind = 'professional') <> 'expired' then
    raise exception 'professional credential should expire';
  end if;
  if not exists (select 1 from public.platform_notifications where notification_type = 'verification_expired') then
    raise exception 'expiry notice missing';
  end if;
end $$;
set role authenticated;

-- 5. Direct grants -----------------------------------------------------------------
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
select pg_temp.expect_error($$select public.admin_explore_verification_grant_direct('f0000000-0000-0000-0000-00000000000f', 'content_creator', '',
  '{"notes":"Large audience, confirmed on two platforms."}', '{}')$$, 'Not authorized');
select pg_temp.as_user('99999999-0000-0000-0000-000000000006');
select pg_temp.expect_error($$select public.admin_explore_verification_grant_direct('99999999-0000-0000-0000-000000000006', 'content_creator', '',
  '{"notes":"Large audience, confirmed on two platforms."}',
  '{"authenticity_confirmed":true,"ownership_established":true,"evidence_recorded":true,"reason_recorded":true,"impersonation_reviewed":true,"adult_confirmed":true,"security_checks_completed":true}')$$,
  'own account');
select pg_temp.expect_error($$select public.admin_explore_verification_grant_direct('f0000000-0000-0000-0000-00000000000f', 'content_creator', '',
  '{}', '{"authenticity_confirmed":true,"ownership_established":true,"evidence_recorded":true,"reason_recorded":true,"impersonation_reviewed":true,"adult_confirmed":true,"security_checks_completed":true}')$$,
  'Record the evidence');
select public.admin_explore_verification_grant_direct('f0000000-0000-0000-0000-00000000000f', 'content_creator', '',
  '{"notes":"Large audience, confirmed on two platforms.","links":["https://example.com/f"]}',
  '{"authenticity_confirmed":true,"ownership_established":true,"evidence_recorded":true,"reason_recorded":true,"impersonation_reviewed":true,"adult_confirmed":true,"security_checks_completed":true}');
select pg_temp.expect_error($$select public.admin_explore_verification_grant_direct('f0000000-0000-0000-0000-00000000000f', 'content_creator', '',
  '{"notes":"Large audience, confirmed on two platforms."}',
  '{"authenticity_confirmed":true,"ownership_established":true,"evidence_recorded":true,"reason_recorded":true,"impersonation_reviewed":true,"adult_confirmed":true,"security_checks_completed":true}')$$,
  'already has standard verification');
select pg_temp.expect_error($$select public.admin_explore_verification_grant_direct('a0000000-0000-0000-0000-00000000000a', 'content_creator', '',
  '{"notes":"Large audience, confirmed on two platforms."}',
  '{"authenticity_confirmed":true,"ownership_established":true,"evidence_recorded":true,"reason_recorded":true,"impersonation_reviewed":true,"adult_confirmed":true,"security_checks_completed":true}')$$,
  'already has standard verification');
-- Public figure: needs a second officer.
insert into pg_temp.ids select 'apr2', (public.admin_explore_verification_grant_direct('99999999-0000-0000-0000-000000000001', 'public_figure', '',
  '{"notes":"National broadcaster, confirmed by station."}',
  '{"authenticity_confirmed":true,"ownership_established":true,"evidence_recorded":true,"reason_recorded":true,"impersonation_reviewed":true,"adult_confirmed":true,"security_checks_completed":true}') ->> 'approvalId')::uuid;
select pg_temp.as_user('c0000000-0000-0000-0000-00000000000c');
select public.admin_explore_verification_review_approval((select v from pg_temp.ids where k = 'apr2'), true, 'Confirmed.');
reset role;
do $$ begin
  if not exists (select 1 from public.explore_verification_credentials where user_id = 'f0000000-0000-0000-0000-00000000000f'
                 and source = 'admin_direct' and assurance_level = 'A1' and status = 'active') then
    raise exception 'direct grant should create an A1 standard credential';
  end if;
  if exists (select 1 from public.explore_verification_applications where user_id = 'f0000000-0000-0000-0000-00000000000f') then
    raise exception 'direct grant must not create an application';
  end if;
  if not exists (select 1 from public.platform_notifications where user_id = 'f0000000-0000-0000-0000-00000000000f'
                 and notification_type = 'verification_direct_granted' and presentation = 'floating') then
    raise exception 'congratulation card missing';
  end if;
  if not (select verified from public.explore_profiles where user_id = '99999999-0000-0000-0000-000000000001') then
    raise exception 'second-approved direct grant should be live';
  end if;
end $$;
set role authenticated;

-- 6. Revocation needs two officers; appeal decided by a third -----------------------
reset role;
insert into pg_temp.ids select 'credF', id from public.explore_verification_credentials
where user_id = 'f0000000-0000-0000-0000-00000000000f' and status = 'active';
set role authenticated;
select pg_temp.as_user('c0000000-0000-0000-0000-00000000000c');
insert into pg_temp.ids select 'apr3', (public.admin_explore_verification_set_credential_status(
  (select v from pg_temp.ids where k = 'credF'), 'revoke', 'Account was handed to someone else.') ->> 'approvalId')::uuid;
select pg_temp.expect_error($$select public.admin_explore_verification_review_approval((select v from pg_temp.ids where k = 'apr3'), true, '')$$, 'different officer');
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d');
select pg_temp.expect_error($$select public.admin_explore_verification_review_approval((select v from pg_temp.ids where k = 'apr3'), true, '')$$, 'Not authorized');
select pg_temp.as_user('99999999-0000-0000-0000-000000000006');
select public.admin_explore_verification_review_approval((select v from pg_temp.ids where k = 'apr3'), true, 'Agreed.');
reset role;
do $$ begin
  if (select verified from public.explore_profiles where user_id = 'f0000000-0000-0000-0000-00000000000f') then
    raise exception 'revoked badge must clear the profile mirror';
  end if;
end $$;
set role authenticated;
select pg_temp.as_user('f0000000-0000-0000-0000-00000000000f');
select public.explore_verification_open_appeal(null, (select v from pg_temp.ids where k = 'credF'), 'I still run this account myself.');
select pg_temp.expect_error($$select public.explore_verification_open_appeal(null, (select v from pg_temp.ids where k = 'credF'), 'Again please, it is mine.')$$, 'already open');
reset role;
insert into pg_temp.ids select 'appealF', id from public.explore_verification_appeals limit 1;
set role authenticated;
-- M approved the revocation, so M may not decide the appeal.
select pg_temp.as_user('99999999-0000-0000-0000-000000000006');
select pg_temp.expect_error($$select public.admin_explore_verification_decide_appeal(
  (select v from pg_temp.ids where k = 'appealF'), true, 'Looks fine.')$$, 'different officer');
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
select public.admin_explore_verification_decide_appeal((select v from pg_temp.ids where k = 'appealF'), true, 'Ownership re-confirmed.');
reset role;
do $$ begin
  if not (select verified from public.explore_profiles where user_id = 'f0000000-0000-0000-0000-00000000000f') then
    raise exception 'upheld appeal should restore the badge';
  end if;
end $$;
set role authenticated;

-- 7. Invitations ---------------------------------------------------------------------
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
do $$ declare r jsonb; begin
  r := public.admin_explore_verification_create_invitations(array[
    'a0000000-0000-0000-0000-00000000000a', 'b0000000-0000-0000-0000-00000000000b',
    'e0000000-0000-0000-0000-00000000000e', 'f0000000-0000-0000-0000-00000000000f',
    '99999999-0000-0000-0000-000000000003']::uuid[], 'standard', null, 'Visit https://evil.example to claim!', 14);
  if jsonb_array_length(r -> 'created') <> 2 or jsonb_array_length(r -> 'skipped') <> 3 then
    raise exception 'expected 2 created (E, I) and 3 skipped (A, B, F): %', r;
  end if;
end $$;
reset role;
do $$ begin
  if exists (select 1 from public.explore_verification_invitations where message like '%http%') then
    raise exception 'links must be stripped from invitation messages';
  end if;
end $$;
set role authenticated;
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
select pg_temp.expect_error($$select public.admin_explore_verification_create_invitations(array['99999999-0000-0000-0000-000000000002']::uuid[], 'professional', 'business', '', 5)$$, 'validity');
select public.admin_explore_verification_create_invitations(array['99999999-0000-0000-0000-000000000002']::uuid[], 'professional', 'business', '', 7);

-- Wrong person cannot answer; decline, then cooldown blocks a new invitation.
select pg_temp.as_user('f0000000-0000-0000-0000-00000000000f');
reset role;
insert into pg_temp.ids select 'invH', id from public.explore_verification_invitations where recipient_user_id = '99999999-0000-0000-0000-000000000002';
insert into pg_temp.ids select 'invE', id from public.explore_verification_invitations where recipient_user_id = 'e0000000-0000-0000-0000-00000000000e';
insert into pg_temp.ids select 'invI', id from public.explore_verification_invitations where recipient_user_id = '99999999-0000-0000-0000-000000000003';
set role authenticated;
select pg_temp.as_user('f0000000-0000-0000-0000-00000000000f');
select pg_temp.expect_error($$select public.explore_verification_respond_invitation((select v from pg_temp.ids where k = 'invH'), 'accept')$$, 'not found');
select pg_temp.as_user('99999999-0000-0000-0000-000000000002');
select public.explore_verification_respond_invitation((select v from pg_temp.ids where k = 'invH'), 'decline');
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
do $$ begin
  if (public.admin_explore_verification_create_invitations(array['99999999-0000-0000-0000-000000000002']::uuid[], 'professional', 'business', '', 7)
      -> 'skipped' -> 0 ->> 'reason') <> 'recently_declined' then
    raise exception 'cooldown should skip a recent decline';
  end if;
end $$;
-- Cancelled invitation cannot be accepted.
select public.admin_explore_verification_manage_invitation((select v from pg_temp.ids where k = 'invI'), 'cancel', null, 'Sent by mistake');
select pg_temp.as_user('99999999-0000-0000-0000-000000000003');
select pg_temp.expect_error($$select public.explore_verification_respond_invitation((select v from pg_temp.ids where k = 'invI'), 'accept')$$, 'no longer open');

-- 8. E accepts an invitation (works while applications are closed) but is a minor ----
select pg_temp.as_user('c0000000-0000-0000-0000-00000000000c');
select public.admin_explore_verification_update_settings(false, '{}');
select pg_temp.as_user('e0000000-0000-0000-0000-00000000000e');
insert into pg_temp.ids select 'appE', ((public.explore_verification_respond_invitation((select v from pg_temp.ids where k = 'invE'), 'accept'))
  -> 'application' ->> 'id')::uuid;
select public.explore_verification_save_draft((select v from pg_temp.ids where k = 'appE'), 'standard', null, jsonb_build_object(
  'legalName', 'Esi Young', 'countryIso', 'SL', 'idDocumentType', 'passport',
  'dateOfBirth', to_char(current_date - interval '15 years', 'YYYY-MM-DD')));
select public.explore_verification_register_evidence((select v from pg_temp.ids where k = 'appE'), 'id_front',
  pg_temp.upload(auth.uid(), (select v from pg_temp.ids where k = 'appE'), 'id.jpg'), 'image/jpeg', 1000);
select public.explore_verification_register_evidence((select v from pg_temp.ids where k = 'appE'), 'selfie',
  pg_temp.upload(auth.uid(), (select v from pg_temp.ids where k = 'appE'), 'me.jpg'), 'image/jpeg', 1000);
select pg_temp.expect_error($$select public.explore_verification_submit((select v from pg_temp.ids where k = 'appE'))$$, 'at least 18');
reset role;
do $$ begin
  if (select source from public.explore_verification_applications where id = (select v from pg_temp.ids where k = 'appE')) <> 'admin_invitation' then
    raise exception 'invited application should record its source';
  end if;
end $$;
set role authenticated;

-- 9. Information request and resubmission (J) ------------------------------------------
select pg_temp.as_user('c0000000-0000-0000-0000-00000000000c');
select public.admin_explore_verification_update_settings(true, '{}');
select pg_temp.as_user('99999999-0000-0000-0000-000000000004');
insert into pg_temp.ids select 'appJ', (public.explore_verification_save_draft(null, 'standard', null,
  '{"legalName":"Jo Bangura","countryIso":"SL","idDocumentType":"passport","dateOfBirth":"1985-01-02"}') ->> 'id')::uuid;
select public.explore_verification_register_evidence((select v from pg_temp.ids where k = 'appJ'), 'id_front',
  pg_temp.upload(auth.uid(), (select v from pg_temp.ids where k = 'appJ'), 'id.jpg'), 'image/jpeg', 1000);
select public.explore_verification_register_evidence((select v from pg_temp.ids where k = 'appJ'), 'selfie',
  pg_temp.upload(auth.uid(), (select v from pg_temp.ids where k = 'appJ'), 'me.jpg'), 'image/jpeg', 1000);
select public.explore_verification_submit((select v from pg_temp.ids where k = 'appJ'));
select pg_temp.expect_error($$insert into storage.objects(bucket_id, name) values ('explore-verification-evidence',
  auth.uid() || '/' || (select v from pg_temp.ids where k = 'appJ') || '/late.jpg')$$, 'row-level security');
select pg_temp.as_user('d0000000-0000-0000-0000-00000000000d');
select public.admin_explore_verification_decide((select v from pg_temp.ids where k = 'appJ'), 'request_info', '{}', '[]',
  'The document photo is blurred; add a clearer one.', '', '["id_front"]');
select pg_temp.as_user('99999999-0000-0000-0000-000000000004');
select public.explore_verification_register_evidence((select v from pg_temp.ids where k = 'appJ'), 'id_back',
  pg_temp.upload(auth.uid(), (select v from pg_temp.ids where k = 'appJ'), 'id2.jpg'), 'image/jpeg', 1000);
select public.explore_verification_submit((select v from pg_temp.ids where k = 'appJ'));
reset role;
do $$ begin
  if (select status from public.explore_verification_applications where id = (select v from pg_temp.ids where k = 'appJ')) <> 'resubmitted' then
    raise exception 'information request should lead to a resubmission';
  end if;
end $$;

-- 10. History is append-only; stats add up --------------------------------------------
select pg_temp.expect_error($$update public.explore_verification_history set event = 'x'$$, 'cannot be changed');
select pg_temp.expect_error($$delete from public.explore_verification_reviews$$, 'cannot be changed');
set role authenticated;
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
do $$ declare s jsonb := public.admin_explore_verification_stats(); begin
  if (s -> 'credentials' ->> 'directlyVerified')::int <> 2 then raise exception 'stats: direct %', s; end if;
  if (s -> 'applications' ->> 'approved')::int <> 2 then raise exception 'stats: approved %', s; end if;
end $$;
reset role;

-- 11. Deleting accounts straight from auth.users (the Supabase dashboard) still works:
-- an applicant's records go with them; an officer's past reviews stay, unsigned.
delete from auth.users where id = '99999999-0000-0000-0000-000000000004';
delete from auth.users where id = 'd0000000-0000-0000-0000-00000000000d';
do $$ begin
  if exists (select 1 from public.explore_verification_history where user_id = '99999999-0000-0000-0000-000000000004') then
    raise exception 'deleted applicant history should go';
  end if;
  if not exists (select 1 from public.explore_verification_reviews where reviewer_id is null and decision = 'second_approved') then
    raise exception 'a deleted officer''s review should stay with the name cleared';
  end if;
  if not (select verified from public.explore_profiles where user_id = 'a0000000-0000-0000-0000-00000000000a') then
    raise exception 'other people''s badges are unaffected';
  end if;
end $$;

-- 12. Officer centre reads --------------------------------------------------------------
insert into auth.users(id, email) values ('e1000000-0000-0000-0000-0000000000e1', 'e1@x.test');
insert into public.admin_staff_profiles values ('e1000000-0000-0000-0000-0000000000e1', 'KTS-00042');
insert into public.admin_assignments(user_id, role_id)
select 'e1000000-0000-0000-0000-0000000000e1', id from public.admin_roles where role_key = 'explore_verification_officer';
set role authenticated;
select pg_temp.as_user('99999999-0000-0000-0000-000000000007');
select pg_temp.expect_error($$select public.admin_explore_verification_appeals('all')$$, 'Not authorized');
select pg_temp.expect_error($$select public.admin_explore_verification_settings()$$, 'Not authorized');
select pg_temp.as_user('c0000000-0000-0000-0000-00000000000c');
do $$ declare a jsonb := public.admin_explore_verification_appeals('all'); s jsonb := public.admin_explore_verification_settings();
  o jsonb := public.admin_explore_verification_officers(); u jsonb;
begin
  if jsonb_array_length(a) <> 1 or a -> 0 ->> 'status' <> 'upheld' or (a -> 0 ->> 'canDecide')::boolean then raise exception 'appeals list: %', a; end if;
  if a -> 0 ->> 'credentialKind' is null or a -> 0 ->> 'decidedBy' = '' then raise exception 'appeals detail: %', a; end if;
  if jsonb_array_length(public.admin_explore_verification_appeals()) <> 0 then raise exception 'no open appeals expected'; end if;
  if not (s ->> 'canEdit')::boolean or s ->> 'enabled' is null then raise exception 'settings: %', s; end if;
  if not (o -> 0 ->> 'isMe')::boolean then raise exception 'officers list puts me first: %', o; end if;
  if o::text like '%@x.test%' then raise exception 'officer list must not show email addresses'; end if;
  if o::text not like '%KTS-00042%' then raise exception 'staff number fallback: %', o; end if;
  if o::text like '%99999999-0000-0000-0000-000000000007%' then raise exception 'support staff cannot review: %', o; end if;
  u := public.admin_explore_verification_user('f0000000-0000-0000-0000-00000000000f');
  if jsonb_array_length(u -> 'credentials') = 0 or u -> 'account' ->> 'publicUserId' is null then raise exception 'user summary: %', u; end if;
end $$;
select pg_temp.expect_error($$select public.admin_explore_verification_user('00000000-0000-0000-0000-000000000000')$$, 'not found');
-- A revocation request shows who it is about, and only another officer may review it.
select public.admin_explore_verification_set_credential_status(
  (select v from pg_temp.ids where k = 'credF'), 'revoke', 'Second look at account ownership.');
do $$ declare p jsonb := public.admin_explore_verification_pending_approvals(); begin
  if jsonb_array_length(p) <> 1 or p -> 0 ->> 'action' <> 'revoke' or p -> 0 ->> 'subjectUserId' <> 'f0000000-0000-0000-0000-00000000000f'
     or (p -> 0 ->> 'canReview')::boolean then raise exception 'pending approvals (requester): %', p; end if;
  if (public.admin_explore_verification_user('f0000000-0000-0000-0000-00000000000f') -> 'credentials' -> 0 ->> 'awaitingSecondApproval') <> 'true'
    then raise exception 'credential should show the pending revocation'; end if;
end $$;
select pg_temp.as_user('99999999-0000-0000-0000-000000000006');
do $$ begin
  if not (public.admin_explore_verification_pending_approvals() -> 0 ->> 'canReview')::boolean then raise exception 'another officer can review'; end if;
end $$;
reset role;

-- 13. Direct verification screens ---------------------------------------------------------
insert into auth.users(id, email) values
  ('a1000000-0000-0000-0000-0000000000a1', 'z@x.test'),
  ('a2000000-0000-0000-0000-0000000000a2', 'y@x.test');
insert into public.explore_profiles(user_id, display_name, username) values
  ('a1000000-0000-0000-0000-0000000000a1', 'Zainab Turay', 'zainab'),
  ('a2000000-0000-0000-0000-0000000000a2', 'Yusuf Bah', 'yusufbah');
set role authenticated;
select pg_temp.as_user('99999999-0000-0000-0000-000000000007');
select pg_temp.expect_error($$select public.admin_explore_verification_search_accounts('zainab')$$, 'Not authorized');
select pg_temp.as_user('c0000000-0000-0000-0000-00000000000c');
do $$ declare r jsonb; begin
  if public.admin_explore_verification_search_accounts('z') <> '[]'::jsonb then raise exception 'one letter should not search'; end if;
  r := public.admin_explore_verification_search_accounts('@zain');
  if jsonb_array_length(r) <> 1 or r -> 0 ->> 'username' <> 'zainab' or r -> 0 ->> 'standardStatus' is not null then raise exception 'name search: %', r; end if;
  r := public.admin_explore_verification_search_accounts('ktu-f000-0000-000f');
  if jsonb_array_length(r) <> 1 or r -> 0 ->> 'userId' <> 'f0000000-0000-0000-0000-00000000000f' or r -> 0 ->> 'standardStatus' <> 'active'
    then raise exception 'KunThai ID search: %', r; end if;
  if r::text like '%@x.test%' then raise exception 'search must not show email addresses'; end if;
end $$;
select public.admin_explore_verification_grant_direct('a1000000-0000-0000-0000-0000000000a1', 'authentic_account', '',
  '{"links":["https://example.org/zainab"],"notes":"","internalNote":"Checked with her label."}',
  '{"authenticity_confirmed":true,"ownership_established":true,"evidence_recorded":true,"reason_recorded":true,"impersonation_reviewed":true,"adult_confirmed":true,"security_checks_completed":true}');
select public.admin_explore_verification_grant_direct('a2000000-0000-0000-0000-0000000000a2', 'public_figure', 'Member of parliament for the area.',
  '{"links":["https://example.org/yusuf"],"notes":""}',
  '{"authenticity_confirmed":true,"ownership_established":true,"evidence_recorded":true,"reason_recorded":true,"impersonation_reviewed":true,"adult_confirmed":true,"security_checks_completed":true}');
do $$ declare d jsonb := public.admin_explore_verification_direct_decisions(); p jsonb; r jsonb; begin
  if d -> 0 ->> 'userId' <> 'a2000000-0000-0000-0000-0000000000a2' or d -> 0 ->> 'status' <> 'pending_second_approval'
     or d -> 1 ->> 'status' <> 'granted' or d -> 1 ->> 'credentialStatus' <> 'active' or d -> 1 ->> 'decidedBy' = '' then raise exception 'direct list: %', d; end if;
  select jsonb_agg(item) into p from jsonb_array_elements(public.admin_explore_verification_pending_approvals()) item where item ->> 'action' = 'direct_grant';
  if p -> 0 ->> 'directReasonCode' <> 'public_figure' or p -> 0 -> 'directEvidence' -> 'links' ->> 0 <> 'https://example.org/yusuf' then raise exception 'direct approval detail: %', p; end if;
  r := public.admin_explore_verification_search_accounts('yusuf');
  if not (r -> 0 ->> 'pendingDirect')::boolean then raise exception 'search shows the pending direct grant: %', r; end if;
end $$;
reset role;
do $$ begin
  if not exists (select 1 from public.platform_notifications where user_id = 'a1000000-0000-0000-0000-0000000000a1'
      and notification_type = 'verification_direct_granted' and presentation = 'floating' and (action_data ->> 'celebrate')::boolean
      and body like 'Hello Zainab,%') then
    raise exception 'direct grant should leave one celebration notification';
  end if;
  if exists (select 1 from public.platform_notifications where user_id = 'a2000000-0000-0000-0000-0000000000a2') then
    raise exception 'nothing is sent before the second approval';
  end if;
end $$;

-- 14. Invitation list and analytics ---------------------------------------------------------
set role authenticated;
select pg_temp.as_user('99999999-0000-0000-0000-000000000007');
select pg_temp.expect_error($$select public.admin_explore_verification_invitations()$$, 'Not authorized');
select pg_temp.expect_error($$select public.admin_explore_verification_invitation_analytics()$$, 'Not authorized');
select pg_temp.as_user('c0000000-0000-0000-0000-00000000000c');
select public.admin_explore_verification_create_invitations(array['a1000000-0000-0000-0000-0000000000a1']::uuid[], 'professional', null, 'Your work deserves it.', 7);
reset role;
-- One open invitation runs out without being answered.
update public.explore_verification_invitations set expires_at = now() - interval '1 minute'
where recipient_user_id = 'a1000000-0000-0000-0000-0000000000a1';
set role authenticated;
select pg_temp.as_user('c0000000-0000-0000-0000-00000000000c');
do $$ declare r jsonb; a jsonb; begin
  r := public.admin_explore_verification_invitations('declined');
  if (r ->> 'total')::int < 1 or r -> 'rows' -> 0 ->> 'username' = '' or r -> 'rows' -> 0 ->> 'createdBy' = '' then raise exception 'declined list: %', r; end if;
  r := public.admin_explore_verification_invitations('expired', null, 'zainab');
  if (r ->> 'total')::int <> 1 or r -> 'rows' -> 0 ->> 'status' <> 'expired' or r -> 'rows' -> 0 ->> 'kind' <> 'professional' then raise exception 'expired list: %', r; end if;
  if (public.admin_explore_verification_invitations('open', null, 'zainab') ->> 'total')::int <> 0 then raise exception 'expired is not open'; end if;
  r := public.admin_explore_verification_invitations('cancelled', 'standard');
  if (r ->> 'total')::int < 1 then raise exception 'cancelled list: %', r; end if;
  if r::text like '%@x.test%' or r::text like '%token%' then raise exception 'invitation list must not show emails or tokens'; end if;
  a := public.admin_explore_verification_invitation_analytics(30);
  if (a -> 'funnel' ->> 'sent')::int < 4 or (a -> 'funnel' ->> 'declined')::int < 1 or (a -> 'funnel' ->> 'cancelled')::int < 1
     or (a -> 'funnel' ->> 'expired')::int < 1 or (a -> 'funnel' ->> 'accepted')::int < 1
     or not (a -> 'byCategory' ? 'standard') or not (a -> 'byCategory' ? 'any')
  then raise exception 'analytics: %', a; end if;
end $$;
reset role;

-- 15. Lifecycle: re-confirmation queue and evidence retention ------------------------------
insert into pg_temp.ids select 'legacyK', id from public.explore_verification_credentials
  where user_id = '99999999-0000-0000-0000-000000000005' and source = 'legacy';
set role authenticated;
select pg_temp.as_user('99999999-0000-0000-0000-000000000007');
select pg_temp.expect_error($$select public.admin_explore_verification_reviews_due()$$, 'Not authorized');
select pg_temp.expect_error($$select public.admin_explore_verification_retention()$$, 'Not authorized');
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
do $$ declare r jsonb; begin
  r := public.admin_explore_verification_reviews_due('legacy');
  if (r -> 'counts' ->> 'legacy')::int < 1 or r -> 'rows' -> 0 ->> 'userId' <> '99999999-0000-0000-0000-000000000005'
     or r -> 'rows' -> 0 ->> 'reason' <> 'legacy' or (r -> 'rows' -> 0 ->> 'overdue')::boolean then raise exception 'legacy queue: %', r; end if;
  if r::text like '%@x.test%' then raise exception 'queue must not show emails'; end if;
end $$;
select pg_temp.expect_error($$select public.admin_explore_verification_reconfirm(
  (select v from pg_temp.ids where k = 'legacyK'), 'ok')$$, 'in a sentence');
select public.admin_explore_verification_reconfirm(
  (select v from pg_temp.ids where k = 'legacyK'),
  'Checked the account with the owner by phone.');
select pg_temp.expect_error($$select public.admin_explore_verification_reconfirm(
  (select v from pg_temp.ids where k = 'legacyK'),
  'Checked again with the owner by phone.')$$, 'not waiting');
do $$ declare r jsonb; begin
  r := public.admin_explore_verification_reviews_due('legacy');
  if r::text like '%99999999-0000-0000-0000-000000000005%' then raise exception 're-confirmed badge left the queue: %', r; end if;
  r := public.admin_explore_verification_retention();
  if r ->> 'scheduleReady' <> 'false' or (r ->> 'scheduled')::int < 1 then raise exception 'retention: %', r; end if;
  if (public.admin_explore_verification_stats() -> 'credentials' ->> 'legacyToReconfirm')::int <> 0 then
    raise exception 'a re-confirmed legacy badge no longer counts as waiting';
  end if;
end $$;
-- Officers can't call the service-role purge helpers.
select pg_temp.expect_error($$select public.explore_verification_evidence_due_for_purge(10)$$, 'permission denied');
reset role;
do $$ begin
  if not exists (select 1 from public.explore_verification_history where user_id = '99999999-0000-0000-0000-000000000005' and event = 'credential_reconfirmed') then
    raise exception 're-confirmation goes in the user history';
  end if;
  if exists (select 1 from public.explore_verification_credentials where user_id = '99999999-0000-0000-0000-000000000005'
             and (review_due_at is not null or status_reason <> 'Re-confirmed by an officer.')) then
    raise exception 're-confirmation clears the due date';
  end if;
  if not exists (select 1 from public.admin_audit_logs where action_key = 'explore_verification.reconfirm') then
    raise exception 're-confirmation is audited';
  end if;
end $$;
-- With nothing to send, the cron call is a quiet no-op even without Vault or pg_net.
select public.explore_verification_request_purge();

-- 16. Invitations by email --------------------------------------------------------------------
-- token 'tok_' || 40 x 'a' ; its SHA-256 is what the Edge Function would store.
insert into pg_temp.ids values ('dummy', gen_random_uuid());
create temp table tokens(k text primary key, token text, hash text);
insert into tokens values
  ('t1', 'tok_' || repeat('a', 40), encode(sha256(convert_to('tok_' || repeat('a', 40), 'UTF8')), 'hex')),
  ('t2', 'tok_' || repeat('b', 40), encode(sha256(convert_to('tok_' || repeat('b', 40), 'UTF8')), 'hex')),
  ('t3', 'tok_' || repeat('c', 40), encode(sha256(convert_to('tok_' || repeat('c', 40), 'UTF8')), 'hex'));
grant select on tokens to authenticated;
set role authenticated;
select pg_temp.as_user('99999999-0000-0000-0000-000000000007');
select pg_temp.expect_error($$select public.admin_explore_verification_create_external_invitation('Mariama Sesay', 'mariama@new.test', 'standard', null, '', 14, (select hash from tokens where k = 't1'))$$, 'Not authorized');
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
select pg_temp.expect_error($$select public.admin_explore_verification_create_external_invitation('Mariama Sesay', 'not-an-email', 'standard', null, '', 14, (select hash from tokens where k = 't1'))$$, 'valid email');
select pg_temp.expect_error($$select public.admin_explore_verification_create_external_invitation('Kay', 'k@x.test', 'standard', null, '', 14, (select hash from tokens where k = 't1'))$$, 'already belongs');
select pg_temp.expect_error($$select public.admin_explore_verification_create_external_invitation('Mariama Sesay', 'mariama@new.test', 'standard', null, '', 14, 'abc')$$, 'could not be made');
do $$ declare r jsonb; begin
  r := public.admin_explore_verification_create_external_invitation(' Mariama  Sesay ', 'Mariama@New.test', 'professional', 'ngo',
    'Thank you for your work. See https://evil.example now', 14, (select hash from tokens where k = 't1'));
  if r ->> 'email' <> 'mariama@new.test' or r ->> 'name' <> 'Mariama Sesay' or r ->> 'message' like '%http%' or r ->> 'suggestedSector' <> 'ngo'
  then raise exception 'external payload: %', r; end if;
  insert into pg_temp.ids values ('ext1', (r ->> 'invitationId')::uuid);
end $$;
select pg_temp.expect_error($$select public.admin_explore_verification_create_external_invitation('Mariama S', 'mariama@new.test', 'professional', null, '', 14, (select hash from tokens where k = 't2'))$$, 'already has an open');
select public.admin_explore_verification_external_sent((select v from pg_temp.ids where k = 'ext1'));
select pg_temp.expect_error($$select public.admin_explore_verification_external_relink((select v from pg_temp.ids where k = 'ext1'), (select hash from tokens where k = 't2'))$$, 'once a day');
do $$ declare r jsonb; begin
  r := public.admin_explore_verification_invitations('open', null, 'mariama');
  if (r ->> 'total')::int <> 1 or not (r -> 'rows' -> 0 ->> 'byEmail')::boolean or r -> 'rows' -> 0 ->> 'email' <> 'ma*****@new.test'
     or not (r -> 'rows' -> 0 ->> 'emailSent')::boolean or (r -> 'rows' -> 0 ->> 'claimed')::boolean or r -> 'rows' -> 0 ->> 'displayName' <> 'Mariama Sesay'
  then raise exception 'external list: %', r; end if;
  if r::text like '%mariama@new.test%' or r::text like '%token%' then raise exception 'list must mask the email and hide the token'; end if;
  if (public.admin_explore_verification_invitation_analytics(30) -> 'byEmail' ->> 'sent')::int <> 1 then raise exception 'email analytics'; end if;
end $$;
reset role;
-- Make the link resendable, then rotate it: the old link stops working.
update public.explore_verification_invitations set last_sent_at = now() - interval '2 days' where id = (select v from pg_temp.ids where k = 'ext1');
set role authenticated;
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
select public.admin_explore_verification_external_relink((select v from pg_temp.ids where k = 'ext1'), (select hash from tokens where k = 't2'));
select public.admin_explore_verification_external_sent((select v from pg_temp.ids where k = 'ext1'));
reset role;
insert into auth.users(id, email, raw_user_meta_data) values
  ('c1000000-0000-0000-0000-0000000000c1', 'mariama@new.test', '{}'),
  ('c2000000-0000-0000-0000-0000000000c2', 'someone@else.test', '{}');
update auth.users set email_confirmed_at = now() where id = 'c2000000-0000-0000-0000-0000000000c2';
set role authenticated;
select pg_temp.as_user('c2000000-0000-0000-0000-0000000000c2');
select pg_temp.expect_error($$select public.explore_verification_claim_invitation((select token from tokens where k = 't1'))$$, 'not valid');
select pg_temp.expect_error($$select public.explore_verification_claim_invitation((select token from tokens where k = 't2'))$$, 'ma*****@new.test');
select pg_temp.as_user('c1000000-0000-0000-0000-0000000000c1');
select pg_temp.expect_error($$select public.explore_verification_claim_invitation((select token from tokens where k = 't2'))$$, 'Confirm your email');
reset role;
update auth.users set email_confirmed_at = now() where id = 'c1000000-0000-0000-0000-0000000000c1';
set role authenticated;
select pg_temp.as_user('c1000000-0000-0000-0000-0000000000c1');
do $$ declare r jsonb; o jsonb; begin
  r := public.explore_verification_claim_invitation((select token from tokens where k = 't2'));
  if r ->> 'status' <> 'active' or r ->> 'kind' <> 'professional' then raise exception 'claim: %', r; end if;
  r := public.explore_verification_claim_invitation((select token from tokens where k = 't2'));
  if not (r ->> 'alreadyClaimed')::boolean then raise exception 'claiming twice is harmless: %', r; end if;
  o := public.explore_verification_my_overview();
  if not exists (select 1 from jsonb_array_elements(o -> 'invitations') i where i ->> 'id' = (select v::text from pg_temp.ids where k = 'ext1'))
  then raise exception 'claimed invitation shows in Account Verification: %', o -> 'invitations'; end if;
  r := public.explore_verification_respond_invitation((select v from pg_temp.ids where k = 'ext1'), 'accept');
  if r ->> 'status' <> 'accepted' then raise exception 'accept after claim: %', r; end if;
end $$;
select pg_temp.as_user('c2000000-0000-0000-0000-0000000000c2');
select pg_temp.expect_error($$select public.explore_verification_claim_invitation((select token from tokens where k = 't2'))$$, 'already been used');
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
do $$ declare r jsonb; begin
  r := public.admin_explore_verification_invitations('accepted', null, 'mariama');
  if not (r -> 'rows' -> 0 ->> 'claimed')::boolean or r -> 'rows' -> 0 ->> 'sendCount' <> '2' then raise exception 'claimed row: %', r; end if;
end $$;
reset role;
do $$ begin
  if exists (select 1 from public.explore_verification_invitations where token_hash = sha256(convert_to((select token from tokens where k = 't2'), 'UTF8'))
             and external_email = '') then raise exception 'unexpected'; end if;
  if exists (select 1 from public.admin_audit_logs where metadata::text like '%mariama@new.test%') then
    raise exception 'the audit log keeps only a masked email';
  end if;
end $$;

-- 16b. By invitation: 5,000 followers, or an officer ------------------------------------
reset role;
create table public.explore_follows(id uuid primary key default gen_random_uuid(), follower_id uuid not null, following_id uuid not null,
  created_at timestamptz default now(), unique (follower_id, following_id));
grant select, insert, delete on public.explore_follows to authenticated;
\i supabase/migrations/20261223090000_explore_verification_by_invitation.sql
\i supabase/migrations/20261223090000_explore_verification_by_invitation.sql
insert into auth.users(id, email) select ('d1000000-0000-0000-0000-00000000000' || n)::uuid, 'fan' || n || '@x.test' from generate_series(1, 8) n;
insert into auth.users(id, email) values ('d2000000-0000-0000-0000-000000000001', 'star@x.test'), ('d2000000-0000-0000-0000-000000000002', 'early@x.test');
set role authenticated;
select pg_temp.as_user('d2000000-0000-0000-0000-000000000001');
select pg_temp.expect_error($$select public.explore_verification_save_draft(null, 'standard')$$, 'by invitation');
insert into public.explore_follows(follower_id, following_id)
select ('d1000000-0000-0000-0000-00000000000' || n)::uuid, 'd2000000-0000-0000-0000-000000000001' from generate_series(1, 5) n;
do $$ begin
  if public.explore_verification_check_invitation() then raise exception 'below the mark'; end if;
  if jsonb_array_length(public.explore_verification_my_overview() -> 'invitations') <> 0 then raise exception 'invited too early'; end if;
end $$;
-- The mark itself is 5,000; the rest runs with a mark of 6.
reset role;
insert into public.explore_follows(follower_id, following_id)
select gen_random_uuid(), 'd2000000-0000-0000-0000-000000000002' from generate_series(1, 4999);
do $$ begin
  if exists (select 1 from public.explore_verification_invitations where recipient_user_id = 'd2000000-0000-0000-0000-000000000002') then
    raise exception '4,999 followers is not 5,000'; end if;
  insert into public.explore_follows(follower_id, following_id) values (gen_random_uuid(), 'd2000000-0000-0000-0000-000000000002');
  if (select count(*) from public.explore_verification_invitations where recipient_user_id = 'd2000000-0000-0000-0000-000000000002' and created_by is null) <> 1 then
    raise exception 'invited at 5,000 followers'; end if;
end $$;
update public.admin_feature_flags set configuration = configuration || '{"inviteAtFollowers": 6}' where flag_key = 'explore_verification';
set role authenticated;
insert into public.explore_follows(follower_id, following_id) values ('d1000000-0000-0000-0000-000000000006', 'd2000000-0000-0000-0000-000000000001');
insert into public.explore_follows(follower_id, following_id) values ('d1000000-0000-0000-0000-000000000007', 'd2000000-0000-0000-0000-000000000001');
do $$ declare o jsonb := public.explore_verification_my_overview(); r jsonb; begin
  if jsonb_array_length(o -> 'invitations') <> 1 or o -> 'invitations' -> 0 ->> 'kind' <> 'standard' or o -> 'invitations' -> 0 ->> 'status' <> 'active' then
    raise exception 'one general invitation at the 6th follower: %', o -> 'invitations'; end if;
  if public.explore_verification_check_invitation() then raise exception 'invited twice'; end if;
  r := public.explore_verification_respond_invitation((o -> 'invitations' -> 0 ->> 'id')::uuid, 'decline');
  if public.explore_verification_check_invitation() then raise exception 'a declined invitation came straight back'; end if;
end $$;
-- An officer adds the professional one to someone's general one: both stand.
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
do $$ declare r jsonb; begin
  r := public.admin_explore_verification_create_invitations(array['d2000000-0000-0000-0000-000000000002']::uuid[], 'standard');
  if r -> 'skipped' -> 0 ->> 'reason' <> 'already_invited' then raise exception 'the automatic one already stands: %', r; end if;
  r := public.admin_explore_verification_create_invitations(array['d2000000-0000-0000-0000-000000000002']::uuid[], 'professional');
  if jsonb_array_length(r -> 'created') <> 1 then raise exception 'both kinds: %', r; end if;
end $$;
reset role;
-- Declined long ago: offered again, without a second notification.
update public.explore_verification_invitations set declined_at = now() - interval '40 days' where recipient_user_id = 'd2000000-0000-0000-0000-000000000001';
set role authenticated;
select pg_temp.as_user('d2000000-0000-0000-0000-000000000001');
do $$ declare o jsonb; r jsonb; begin
  if not public.explore_verification_check_invitation() then raise exception 'offered again after the pause'; end if;
  o := public.explore_verification_my_overview();
  r := public.explore_verification_respond_invitation((select (i ->> 'id')::uuid from jsonb_array_elements(o -> 'invitations') i where i ->> 'status' = 'active'), 'accept');
  if r -> 'application' ->> 'status' <> 'draft' then raise exception 'accepting starts the application: %', r; end if;
  if public.explore_verification_check_invitation() then raise exception 'an open application needs no invitation'; end if;
end $$;
select pg_temp.as_user('d2000000-0000-0000-0000-000000000002');
do $$ begin
  if (select count(*) from jsonb_array_elements(public.explore_verification_my_overview() -> 'invitations') i where i ->> 'status' = 'active') <> 2 then
    raise exception 'general and professional invitations stand together'; end if;
end $$;
reset role;
do $$ begin
  if (select count(*) from public.platform_notifications where user_id = 'd2000000-0000-0000-0000-000000000001') <> 1 then
    raise exception 'the automatic invitation is announced once'; end if;
end $$;
-- A verified account is left alone, and a failing check never blocks a follow.
insert into public.explore_follows(follower_id, following_id)
select ('d1000000-0000-0000-0000-00000000000' || n)::uuid, u.id from generate_series(1, 7) n,
  (select user_id as id from public.explore_verification_credentials where kind = 'standard' and status = 'active' and assurance_level in ('A2', 'A3') limit 1) u;
do $$ begin
  if exists (select 1 from public.explore_verification_invitations i join public.explore_verification_credentials c on c.user_id = i.recipient_user_id
    where i.created_by is null and i.kind = 'standard' and i.status = 'active' and c.kind = 'standard' and c.status = 'active' and c.assurance_level in ('A2', 'A3')) then
    raise exception 'a verified account was invited'; end if;
end $$;
insert into public.explore_follows(follower_id, following_id) select ('d1000000-0000-0000-0000-00000000000' || n)::uuid, gen_random_uuid() from generate_series(1, 7) n;

-- 16c. The short video ---------------------------------------------------------------------
\i supabase/migrations/20261223150000_explore_verification_selfie_video.sql
\i supabase/migrations/20261223150000_explore_verification_selfie_video.sql
insert into auth.users(id) values ('e2000000-0000-0000-0000-000000000001'), ('e2000000-0000-0000-0000-000000000002') on conflict do nothing;
insert into public.explore_verification_applications(user_id, kind, source, sector, legal_name, date_of_birth, country_iso, id_document_type,
  profession, official_position, official_institution, display_position, display_institution, institution_country_iso)
values ('e2000000-0000-0000-0000-000000000001', 'professional', 'admin_invitation', 'ngo', 'Vee One', '1980-01-01', 'SL', 'passport',
  'Aid worker', 'Director', 'Care House', 'Director', 'Care House', 'SL'),
  ('e2000000-0000-0000-0000-000000000002', 'standard', 'admin_invitation', null, 'Vee Two', '1980-01-01', 'SL', 'passport', '', '', '', '', '', '');
insert into pg_temp.ids select case kind when 'standard' then 'vidS' else 'vidP' end, id from public.explore_verification_applications
  where user_id::text like 'e2000000%';
select pg_temp.as_user('c0000000-0000-0000-0000-00000000000c');
select public.admin_explore_verification_update_settings(true, '{}');
set role authenticated;
select pg_temp.as_user('e2000000-0000-0000-0000-000000000001');
select public.explore_verification_register_evidence((select v from pg_temp.ids where k = 'vidP'), kind,
  pg_temp.upload(auth.uid(), (select v from pg_temp.ids where k = 'vidP'), kind || '.jpg'), 'image/jpeg', 1000)
from unnest(array['id_front', 'selfie', 'staff_id']) kind;
select pg_temp.expect_error($$select public.explore_verification_submit((select v from pg_temp.ids where k = 'vidP'), true)$$, 'Record the short video');
select pg_temp.expect_error($$select public.explore_verification_register_evidence((select v from pg_temp.ids where k = 'vidP'), 'selfie_video',
  'x', 'video/mp4', 1000)$$, 'Unknown document type');
-- No instruction asked for yet; then one instruction serves one video.
select pg_temp.expect_error($$select public.explore_verification_register_video((select v from pg_temp.ids where k = 'vidP'),
  pg_temp.upload(auth.uid(), (select v from pg_temp.ids where k = 'vidP'), 'early.mp4'), 'video/mp4', 1000)$$, 'instruction has expired');
do $$ declare c jsonb := public.explore_verification_video_challenge((select v from pg_temp.ids where k = 'vidP')); begin
  if c ->> 'turn' not in ('left', 'right') or c ->> 'digits' !~ '^[1-9]{3}$' then raise exception 'bad instruction %', c; end if;
end $$;
select pg_temp.expect_error($$select public.explore_verification_register_video((select v from pg_temp.ids where k = 'vidP'),
  pg_temp.upload(auth.uid(), (select v from pg_temp.ids where k = 'vidP'), 'v.pdf'), 'application/pdf', 1000)$$, 'Record the video in KunThai');
select pg_temp.expect_error($$select public.explore_verification_register_video((select v from pg_temp.ids where k = 'vidP'),
  'e2000000-0000-0000-0000-000000000002/other/v.mp4', 'video/mp4', 1000)$$, 'not in your application folder');
select public.explore_verification_register_video((select v from pg_temp.ids where k = 'vidP'),
  pg_temp.upload(auth.uid(), (select v from pg_temp.ids where k = 'vidP'), 'v1.mp4'), 'video/mp4', 900000);
select pg_temp.expect_error($$select public.explore_verification_register_video((select v from pg_temp.ids where k = 'vidP'),
  pg_temp.upload(auth.uid(), (select v from pg_temp.ids where k = 'vidP'), 'v2.mp4'), 'video/mp4', 1000)$$, 'instruction has expired');
select public.explore_verification_video_challenge((select v from pg_temp.ids where k = 'vidP'));
select public.explore_verification_register_video((select v from pg_temp.ids where k = 'vidP'),
  pg_temp.upload(auth.uid(), (select v from pg_temp.ids where k = 'vidP'), 'v3.webm'), 'video/webm', 900000);
select public.explore_verification_submit((select v from pg_temp.ids where k = 'vidP'), true);
select pg_temp.expect_error($$select public.explore_verification_video_challenge((select v from pg_temp.ids where k = 'vidP'))$$, 'no longer be added');
-- The officer sees one video and what it should show.
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
do $$ declare d jsonb := public.admin_explore_verification_get((select v from pg_temp.ids where k = 'vidP')); begin
  if (select count(*) from jsonb_array_elements(d -> 'evidence') e where e ->> 'kind' = 'selfie_video' and e ->> 'evidenceClass' = 'identity' and e ->> 'storagePath' like '%v3.webm') <> 1
    or (select count(*) from jsonb_array_elements(d -> 'evidence') e where e ->> 'kind' = 'selfie_video') <> 1 then
    raise exception 'one video expected: %', d -> 'evidence'; end if;
  if length(d -> 'application' -> 'video_challenge' -> 'used' ->> 'digits') <> 3 then raise exception 'the officer needs the instruction'; end if;
end $$;
-- Standard: never asked for, until an officer does.
select pg_temp.as_user('e2000000-0000-0000-0000-000000000002');
select pg_temp.expect_error($$select public.explore_verification_video_challenge((select v from pg_temp.ids where k = 'vidS'))$$, 'does not need a video');
select pg_temp.expect_error($$select public.explore_verification_video_challenge((select v from pg_temp.ids where k = 'vidP'))$$, 'not found');
select public.explore_verification_register_evidence((select v from pg_temp.ids where k = 'vidS'), kind,
  pg_temp.upload(auth.uid(), (select v from pg_temp.ids where k = 'vidS'), kind || '.jpg'), 'image/jpeg', 1000)
from unnest(array['id_front', 'selfie']) kind;
select public.explore_verification_submit((select v from pg_temp.ids where k = 'vidS'));
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
select public.admin_explore_verification_decide((select v from pg_temp.ids where k = 'vidS'), 'request_info', '{}', '[]',
  'Please record a short video.', '', '["selfie_video"]');
select pg_temp.as_user('e2000000-0000-0000-0000-000000000002');
select pg_temp.expect_error($$select public.explore_verification_submit((select v from pg_temp.ids where k = 'vidS'))$$, 'Record the short video');
select public.explore_verification_video_challenge((select v from pg_temp.ids where k = 'vidS'));
reset role;
-- An expired instruction, then too many of them.
update public.explore_verification_applications set video_challenge = jsonb_set(video_challenge, '{next,expiresAt}', to_jsonb(now() - interval '1 minute'))
  where id = (select v from pg_temp.ids where k = 'vidS');
set role authenticated;
select pg_temp.expect_error($$select public.explore_verification_register_video((select v from pg_temp.ids where k = 'vidS'),
  pg_temp.upload(auth.uid(), (select v from pg_temp.ids where k = 'vidS'), 'late.mp4'), 'video/mp4', 1000)$$, 'instruction has expired');
select public.explore_verification_video_challenge((select v from pg_temp.ids where k = 'vidS'));
select public.explore_verification_register_video((select v from pg_temp.ids where k = 'vidS'),
  pg_temp.upload(auth.uid(), (select v from pg_temp.ids where k = 'vidS'), 'ok.mp4'), 'video/mp4', 1000);
do $$ begin
  for i in 1..10 loop perform public.explore_verification_video_challenge((select v from pg_temp.ids where k = 'vidS')); end loop;
end $$;
select pg_temp.expect_error($$select public.explore_verification_video_challenge((select v from pg_temp.ids where k = 'vidS'))$$, 'Too many tries');
select public.explore_verification_submit((select v from pg_temp.ids where k = 'vidS'));
-- Asked again: the video from before no longer counts.
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
select public.admin_explore_verification_decide((select v from pg_temp.ids where k = 'vidS'), 'request_info', '{}', '[]',
  'We could not hear the numbers.', '', '["selfie_video"]');
select pg_temp.as_user('e2000000-0000-0000-0000-000000000002');
select pg_temp.expect_error($$select public.explore_verification_submit((select v from pg_temp.ids where k = 'vidS'))$$, 'Record the short video');
reset role;

-- 16d. Name changes on verified accounts (2026-12-23) -----------------------------------------
\i supabase/migrations/20261223170000_explore_verified_name_changes.sql
\i supabase/migrations/20261223170000_explore_verified_name_changes.sql
insert into auth.users(id, email, raw_user_meta_data) values
  ('e3000000-0000-0000-0000-000000000001', 'n1@x.test', '{"display_name":"Aminata Fatu Kamara","city":"Freetown"}'),
  ('e3000000-0000-0000-0000-000000000002', 'n2@x.test', '{}'), ('e3000000-0000-0000-0000-000000000003', 'n3@x.test', '{}'),
  ('e3000000-0000-0000-0000-000000000004', 'n4@x.test', '{}');
insert into public.explore_profiles(user_id, display_name, username, avatar_url) values
  ('e3000000-0000-0000-0000-000000000001', 'Aminata Fatu Kamara', 'n1', 'old.jpg'),
  ('e3000000-0000-0000-0000-000000000002', 'Amina Sesay', 'n2', ''), ('e3000000-0000-0000-0000-000000000003', 'Amira Conteh', 'n3', ''),
  ('e3000000-0000-0000-0000-000000000004', 'Plain Person', 'n4', '');
insert into public.explore_verification_credentials(user_id, kind, source, assurance_level) values
  ('e3000000-0000-0000-0000-000000000001', 'standard', 'legacy', 'A1'), ('e3000000-0000-0000-0000-000000000002', 'standard', 'legacy', 'A1');
set session_replication_role = replica;
insert into public.explore_verification_applications(user_id, kind, status, legal_name, decided_at, reference)
values ('e3000000-0000-0000-0000-000000000001', 'standard', 'approved', 'Aminata Fatu Kamara-Bah', now(), 'VER-NAMETEST');
set session_replication_role = origin;
do $$
declare
  t record;
  v jsonb;
begin
  for t in select * from (values
    ('Aminata Kamara', 'AMINATA  kamará', true, 'same'), ('Aminata Kamara', 'Kamara Aminata', true, 'word_order'),
    ('Aminata Fatu Kamara', 'Aminata Bah', true, 'matches_id'), ('Mary Ann Cole', 'Mary Cole', true, 'short_form'),
    ('Mary Cole', 'Mary J. Cole', true, 'initial'), ('Mary Koroma', 'Mary Korroma', true, 'spelling'),
    ('Mohamed Jalloh', 'Mohammed Jalloh', true, 'spelling'), ('Mary Koromma Cole', 'Mary Korompa Cole', true, 'spelling'),
    ('Musa Cole', 'Muse Cole', false, 'different_name'), ('Mary Koroma', 'Mary Karuma', false, 'different_name'),
    ('Mary Kamara', 'Mary Samara', false, 'different_name'), ('Amina Cole', 'Amira Cole', false, 'different_name'),
    ('Mary Cole', 'Mary', false, 'different_name'), ('Mary Cole', 'Mary Cole Foundation', false, 'different_name'),
    ('Mary Cole', 'Mary Cole Support', false, 'reserved_word'), ('Mary Bangs', 'Mary Bank', false, 'reserved_word'),
    ('Mary Cole', 'Mary Cole ✓', false, 'different_name'), ('Mary Cole', 'Mаry Cole', false, 'different_name'),
    ('Mary Cole', 'Amina Sesay', false, 'other_verified'), ('Mary Cole', '', false, 'different_name'),
    ('আমিনা খাতুন', 'আমিনা বেগম', false, 'different_name'), ('محمد علي', 'مُحَمَّد علي', true, 'same')
  ) x(a, b, instant, reason) loop
    v := public.explore_name_verdict('e3000000-0000-0000-0000-000000000001', t.a, t.b);
    if (v ->> 'instant')::boolean <> t.instant or v ->> 'reason' <> t.reason then
      raise exception 'name rule: "%" to "%" gave %', t.a, t.b, v;
    end if;
  end loop;
end $$;
set role authenticated;
select pg_temp.as_user('e3000000-0000-0000-0000-000000000004');
update public.explore_profiles set display_name = 'Someone Else' where user_id = auth.uid();
select pg_temp.as_user('e3000000-0000-0000-0000-000000000001');
insert into public.explore_posts(user_id, author_name, author_avatar_url) values (auth.uid(), 'President Office', 'fake.jpg');
insert into public.explore_posts(user_id, actor_type, author_name) values (auth.uid(), 'space', 'My Space');
insert into public.explore_post_comments(user_id, author_name) values (auth.uid(), 'President Office');
update public.explore_profiles set avatar_url = 'photo2.jpg' where user_id = auth.uid();
update public.explore_profiles set display_name = 'Aminata Kamara' where user_id = auth.uid();
do $$ begin
  if (select public.explore_name_change_check('Bank Support')) ->> 'instant' <> 'false' then raise exception 'the app must be told first'; end if;
  if (select count(*) from public.explore_posts where author_name in ('Aminata Fatu Kamara', 'My Space')) <> 2 then raise exception 'post name copy'; end if;
end $$;
-- An older app: name and photo in one save. Both wait; asking twice makes one request.
insert into public.explore_profiles(user_id, display_name, avatar_url) values (auth.uid(), 'Bank Support', 'bank.jpg')
on conflict (user_id) do update set display_name = excluded.display_name, avatar_url = excluded.avatar_url;
update public.explore_profiles set display_name = 'Bank Support', avatar_url = 'bank.jpg' where user_id = auth.uid();
do $$ begin
  if (select display_name || '|' || avatar_url from public.explore_profiles where user_id = auth.uid()) <> 'Aminata Kamara|photo2.jpg' then raise exception 'old name and photo must stay'; end if;
  if (select public.explore_my_name_change()) ->> 'status' <> 'pending' or not ((select public.explore_my_name_change()) ->> 'withPhoto')::boolean then raise exception 'pending change'; end if;
end $$;
select pg_temp.expect_error($$select public.explore_name_change_reason('because')$$, 'at least 10');
select public.explore_name_change_reason('I now run the bank''s support page.');
select pg_temp.expect_error($$select * from public.explore_name_changes$$, 'permission denied');
select pg_temp.expect_error($$select public.explore_name_apply(auth.uid(), 'Bank Support', null)$$, 'permission denied');
select pg_temp.expect_error($$select public.admin_explore_verification_name_changes()$$, 'Not authorized');
reset role;
-- Deleting and creating the profile again is not a way round, nor is the sign-in account.
delete from public.explore_profiles where user_id = 'e3000000-0000-0000-0000-000000000002';
select pg_temp.as_user(null);
insert into public.explore_profiles(user_id, display_name) values ('e3000000-0000-0000-0000-000000000002', 'Police Office');
do $$ begin
  if (select display_name from public.explore_profiles where user_id = 'e3000000-0000-0000-0000-000000000002') <> 'Amina Sesay' then raise exception 'recreated profile kept a new name'; end if;
  if (select count(*) from public.explore_name_changes where status = 'pending') <> 2 then raise exception 'pending requests'; end if;
  if (select count(*) from public.platform_notifications where notification_type = 'name_change_pending') <> 2 then raise exception 'the person must be told why, once'; end if;
end $$;
set role authenticated;
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
do $$
declare r jsonb := public.admin_explore_verification_name_changes('pending');
begin
  if jsonb_array_length(r -> 'rows') <> 2 or r -> 'counts' ->> 'instant' <> '1' then raise exception 'officer list %', r -> 'counts'; end if;
  if r -> 'rows' -> 0 ->> 'legalName' <> 'Aminata Fatu Kamara-Bah' or r -> 'rows' -> 0 ->> 'newAvatarUrl' <> 'bank.jpg' or r -> 'rows' -> 0 ->> 'userReason' not like 'I now run%' then raise exception 'officer row %', r -> 'rows' -> 0; end if;
end $$;
insert into pg_temp.ids select 'nc1', (public.admin_explore_verification_name_changes('pending') -> 'rows' -> 0 ->> 'id')::uuid;
select pg_temp.expect_error($$select public.admin_explore_verification_decide_name((select v from pg_temp.ids where k = 'nc1'), 'decline', '')$$, 'Give a reason');
select public.admin_explore_verification_decide_name((select v from pg_temp.ids where k = 'nc1'), 'decline', 'This is not the name on your ID.');
select pg_temp.as_user('e3000000-0000-0000-0000-000000000001');
-- Declined: not asked again, and the photo on its own is instant.
update public.explore_profiles set display_name = 'Bank Support', avatar_url = 'photo3.jpg' where user_id = auth.uid();
do $$ begin
  if (select display_name || '|' || avatar_url from public.explore_profiles where user_id = auth.uid()) <> 'Aminata Kamara|photo3.jpg' then raise exception 'declined name'; end if;
  if (select public.explore_my_name_change()) ->> 'status' <> 'declined' then raise exception 'declined answer'; end if;
end $$;
-- A real new name, approved: profile, posts, comments and sign-in account follow.
update public.explore_profiles set display_name = 'Hawa Conteh', avatar_url = 'hawa.jpg' where user_id = auth.uid();
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
insert into pg_temp.ids select 'nc2', (c ->> 'id')::uuid from jsonb_array_elements(public.admin_explore_verification_name_changes('pending') -> 'rows') c where c ->> 'newName' = 'Hawa Conteh';
select public.admin_explore_verification_decide_name((select v from pg_temp.ids where k = 'nc2'), 'approve');
select pg_temp.expect_error($$select public.admin_explore_verification_decide_name((select v from pg_temp.ids where k = 'nc2'), 'approve')$$, 'already been answered');
reset role;
do $$ begin
  if (select display_name || '|' || avatar_url from public.explore_profiles where user_id = 'e3000000-0000-0000-0000-000000000001') <> 'Hawa Conteh|hawa.jpg' then raise exception 'approved name'; end if;
  if (select count(*) from public.explore_posts where author_name = 'Hawa Conteh') <> 1 or (select count(*) from public.explore_posts where author_name = 'My Space') <> 1
    or (select author_name from public.explore_post_comments) <> 'Hawa Conteh' then raise exception 'posts follow the approved name'; end if;
  if (select raw_user_meta_data ->> 'display_name' || (raw_user_meta_data ->> 'city') from auth.users where email = 'n1@x.test') <> 'Hawa ContehFreetown' then raise exception 'sign-in account'; end if;
end $$;
-- One letter at a time never drifts away from the approved name; an instant change can be undone.
set role authenticated;
select pg_temp.as_user('e3000000-0000-0000-0000-000000000001');
update public.explore_profiles set display_name = 'Hawa Contah' where user_id = auth.uid();
update public.explore_profiles set display_name = 'Hawa Contaz' where user_id = auth.uid();
do $$ begin
  if (select display_name from public.explore_profiles where user_id = auth.uid()) <> 'Hawa Contah' then raise exception 'drift'; end if;
end $$;
select public.explore_cancel_name_change();
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
insert into pg_temp.ids select 'nc3', (c ->> 'id')::uuid from jsonb_array_elements(public.admin_explore_verification_name_changes('instant') -> 'rows') c where c ->> 'newName' = 'Hawa Contah';
select public.admin_explore_verification_decide_name((select v from pg_temp.ids where k = 'nc3'), 'undo', 'Please keep the approved spelling.');
reset role;
do $$ begin
  if (select display_name from public.explore_profiles where user_id = 'e3000000-0000-0000-0000-000000000001') <> 'Hawa Conteh' then raise exception 'undo'; end if;
end $$;
delete from auth.users where id = 'e3000000-0000-0000-0000-000000000002';

-- 16e. Team limits and protected verified accounts (2026-12-23) ---------------------------------
create function public.admin_authority_level(requested_sector text default null, user_uuid uuid default auth.uid()) returns smallint
language sql stable security definer set search_path = public as $$ select 4::smallint $$;
create function public.admin_has_role(role_keys text[], user_uuid uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admin_assignments a join public.admin_roles r on r.id = a.role_id
    where a.user_id = user_uuid and a.status = 'active' and r.role_key = any(role_keys)) $$;
create or replace function public.is_kunthai_admin() returns boolean language sql stable security definer set search_path = public as
  $$ select exists (select 1 from public.admin_assignments where user_id = auth.uid() and status = 'active') $$;
\i supabase/migrations/20261223180000_admin_verified_account_protection.sql
\i supabase/migrations/20261223180000_admin_verified_account_protection.sql
insert into public.admin_permissions(permission_key, name) values ('users.view', 'v'), ('users.manage', 'm') on conflict do nothing;
insert into public.admin_roles(role_key, name) values ('transport_manager', 'T'), ('marketplace_manager', 'M');
insert into public.admin_role_permissions select r.id, p from public.admin_roles r, unnest(array['users.view', 'users.manage']) p
where r.role_key in ('transport_manager', 'marketplace_manager', 'chief_admin', 'super_admin') on conflict do nothing;
insert into auth.users(id, email) values ('e4000000-0000-0000-0000-000000000001', 't1@x.test'), ('e4000000-0000-0000-0000-000000000002', 't2@x.test'),
  ('e4000000-0000-0000-0000-000000000003', 'm1@x.test'), ('e4000000-0000-0000-0000-000000000004', 'c2@x.test');
insert into public.admin_assignments(user_id, role_id, sector_scopes)
select v.u::uuid, r.id, v.s from (values ('e4000000-0000-0000-0000-000000000001', 'transport_manager', array['transport']),
  ('e4000000-0000-0000-0000-000000000002', 'transport_manager', array['transport']),
  ('e4000000-0000-0000-0000-000000000003', 'marketplace_manager', array['marketplace']),
  ('e4000000-0000-0000-0000-000000000004', 'super_admin', array['all'])) v(u, k, s) join public.admin_roles r on r.role_key = v.k;
set role authenticated;
-- An ordinary account: each team only its own section.
select pg_temp.as_user('e4000000-0000-0000-0000-000000000001');
select pg_temp.expect_error($$select public.admin_set_user_status('e3000000-0000-0000-0000-000000000004', 'suspended', 'bad driver')$$, 'Only a Chief or Super Admin');
select pg_temp.expect_error($$select public.admin_set_user_status('e3000000-0000-0000-0000-000000000004', 'restricted', 'bad driver')$$, 'Only a Chief or Super Admin');
select pg_temp.expect_error($$select public.admin_set_user_status('e3000000-0000-0000-0000-000000000004', 'restricted', 'bad driver', array['marketplace'])$$, 'your own section');
select public.admin_set_user_status('e3000000-0000-0000-0000-000000000004', 'restricted', 'bad driver', array['transport'], now() + interval '9 days');
select pg_temp.as_user('e4000000-0000-0000-0000-000000000003');
select pg_temp.expect_error($$select public.admin_set_user_status('e3000000-0000-0000-0000-000000000004', 'warned', 'careful')$$, 'Another team');
select public.admin_set_user_status('e3000000-0000-0000-0000-000000000004', 'restricted', 'bad shop', array['marketplace'], now() + interval '2 days');
reset role;
do $$ begin
  if (select restricted_sectors @> array['marketplace', 'transport'] and expires_at > now() + interval '8 days' from public.platform_account_controls
    where user_id = 'e3000000-0000-0000-0000-000000000004') is not true then raise exception 'the other team''s restriction must stay'; end if;
end $$;
set role authenticated;
select public.admin_set_user_status('e3000000-0000-0000-0000-000000000004', 'active', 'fixed');
do $$ begin
  if public.admin_account_protection('e3000000-0000-0000-0000-000000000004') ->> 'verified' <> 'false' then raise exception 'not verified'; end if;
end $$;
reset role;
do $$ begin
  if (select status || restricted_sectors::text from public.platform_account_controls where user_id = 'e3000000-0000-0000-0000-000000000004') <> 'restricted{transport}' then raise exception 'a team lifts only its own'; end if;
end $$;
set role authenticated;
select pg_temp.as_user('c0000000-0000-0000-0000-00000000000c');
select public.admin_set_user_status('e3000000-0000-0000-0000-000000000004', 'suspended', 'serious');
select pg_temp.as_user('e4000000-0000-0000-0000-000000000001');
select pg_temp.expect_error($$select public.admin_set_user_status('e3000000-0000-0000-0000-000000000004', 'active', 'fixed')$$, 'A Chief or Super Admin set');
-- Undo: only the latest change, and only by somebody who may set the earlier status.
reset role;
create temp table logs as select id, before_state ->> 'status' b, after_state ->> 'status' a, row_number() over (order by created_at, ctid) n
  from public.admin_audit_logs where action_key = 'user.status_changed' and resource_id = 'e3000000-0000-0000-0000-000000000004';
grant select on logs to authenticated;
set role authenticated;
select pg_temp.expect_error($$select public.admin_undo_audit_action((select id from pg_temp.logs order by n limit 1))$$, 'changed again');
select pg_temp.as_user('c0000000-0000-0000-0000-00000000000c');
select public.admin_undo_audit_action((select id from pg_temp.logs where a = 'suspended'), 'mistake');
reset role;
do $$ begin
  if (select status || restricted_sectors::text from public.platform_account_controls where user_id = 'e3000000-0000-0000-0000-000000000004') <> 'restricted{transport}' then raise exception 'undo brings the earlier status back'; end if;
end $$;
set role authenticated;
select pg_temp.as_user('e4000000-0000-0000-0000-000000000001');
-- A verified account: two admins.
select pg_temp.expect_error($$select public.admin_set_user_status('e3000000-0000-0000-0000-000000000001', 'restricted', 'bad driver', array['transport'])$$, 'This account is verified');
select pg_temp.expect_error($$select public.admin_request_verified_action('e3000000-0000-0000-0000-000000000001', 'restricted', 'A complaint about a ride', array['transport'], null, true)$$, 'Only a Chief');
insert into pg_temp.ids select 'va1', (public.admin_request_verified_action('e3000000-0000-0000-0000-000000000001', 'restricted', 'A complaint about a ride', array['transport']) ->> 'approvalId')::uuid;
select pg_temp.expect_error($$select public.admin_review_verified_action((select v from pg_temp.ids where k = 'va1'), true)$$, 'different admin');
select pg_temp.as_user('e4000000-0000-0000-0000-000000000003');
select pg_temp.expect_error($$select public.admin_review_verified_action((select v from pg_temp.ids where k = 'va1'), true)$$, 'your own section');
select pg_temp.as_user('e4000000-0000-0000-0000-000000000002');
do $$ begin
  if not (public.admin_account_protection('e3000000-0000-0000-0000-000000000001') -> 'pending' ->> 'canReview')::boolean then raise exception 'a colleague may answer'; end if;
end $$;
select public.admin_review_verified_action((select v from pg_temp.ids where k = 'va1'), true, 'I agree');
select pg_temp.expect_error($$select public.admin_verified_accounts()$$, 'Not authorized');
-- Emergency lock, then declined: the transport restriction from before comes back.
select pg_temp.as_user('c0000000-0000-0000-0000-00000000000c');
insert into pg_temp.ids select 'va2', (public.admin_request_verified_action('e3000000-0000-0000-0000-000000000001', 'suspended', 'It looks hacked to me', array['all'], null, true) ->> 'approvalId')::uuid;
do $$ declare r jsonb := public.admin_verified_accounts('', 'attention'); begin
  if r -> 'rows' -> 0 ->> 'accountStatus' <> 'suspended' or not (r -> 'rows' -> 0 -> 'pendingAction' ->> 'locked')::boolean then raise exception 'list %', r; end if;
  if (public.admin_verified_accounts('hawa') ->> 'total')::int <> 1 or (public.admin_verified_accounts('nobody') ->> 'total')::int <> 0 then raise exception 'search'; end if;
end $$;
select pg_temp.as_user('e4000000-0000-0000-0000-000000000004');
select pg_temp.expect_error($$select public.admin_review_verified_action((select v from pg_temp.ids where k = 'va2'), false)$$, 'Give a reason');
select public.admin_review_verified_action((select v from pg_temp.ids where k = 'va2'), false, 'The owner confirmed it was them.');
select public.admin_set_user_status('e3000000-0000-0000-0000-000000000001', 'warned', 'A warning needs one admin.');
reset role;
insert into pg_temp.ids select 'undo', id from public.admin_audit_logs where action_key = 'user.status_changed'
  and resource_id = 'e3000000-0000-0000-0000-000000000001' and after_state ->> 'status' = 'warned';
set role authenticated;
select pg_temp.expect_error($$select public.admin_undo_audit_action((select v from pg_temp.ids where k = 'undo'))$$, 'This account is verified');
reset role;
do $$ begin
  if not exists (select 1 from public.admin_audit_logs where action_key = 'user.status_changed' and before_state ->> 'status' = 'suspended'
    and after_state ->> 'status' = 'restricted' and after_state ->> 'restricted_sectors' = '["transport"]') then raise exception 'status before the lock must come back'; end if;
  if (select count(*) from public.admin_audit_logs where action_key = 'verified_account.opened') <> 1 then raise exception 'opening is recorded'; end if;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute')
    and p.proname in ('admin_set_user_status', 'admin_request_verified_action', 'admin_review_verified_action', 'admin_account_protection', 'admin_verified_accounts')) then raise exception 'anon'; end if;
  if has_function_privilege('authenticated', 'public.admin_write_user_status(uuid, text, text, text[], timestamptz)', 'execute') then raise exception 'internal'; end if;
end $$;

-- 16f. Questions per sector, the flag and the picture (2026-12-24) ------------------------------
reset role;
create table pg_temp.before_f as select * from public.explore_public_verification;
\i supabase/migrations/20261224090000_explore_verification_sectors.sql
\i supabase/migrations/20261224090000_explore_verification_sectors.sql
do $$ begin
  if exists (select 1 from pg_temp.before_f b join public.explore_public_verification n using (user_id)
    where (b.display_position, b.display_institution, b.sector, b.show_professional) is distinct from (n.display_position, n.display_institution, n.sector, n.show_professional)) then
    raise exception 'badges already given must not change'; end if;
  if not public.explore_verification_high_office('Deputy Minister') or not public.explore_verification_high_office(' Vice President')
    or not public.explore_verification_high_office('Ministre de la Santé') or not public.explore_verification_high_office('МИНИСТР') or not public.explore_verification_high_office('Ministerin') or not public.explore_verification_high_office('وزير الصحة')
    or public.explore_verification_high_office('Ministerial driver') or public.explore_verification_high_office('Director') then raise exception 'high office'; end if;
end $$;
update public.admin_feature_flags set configuration = configuration || '{"videoForProfessional": false}' where flag_key = 'explore_verification';
insert into auth.users(id) values ('e7000000-0000-0000-0000-000000000001'), ('e7000000-0000-0000-0000-000000000002') on conflict do nothing;
insert into public.explore_verification_applications(user_id, kind, source, sector, legal_name, date_of_birth, country_iso, id_document_type)
values ('e7000000-0000-0000-0000-000000000001', 'professional', 'admin_invitation', 'government', 'Chief Minister', '1970-01-01', 'SL', 'passport'),
  ('e7000000-0000-0000-0000-000000000002', 'professional', 'admin_invitation', 'business', 'Shop Owner', '1980-01-01', 'SL', 'passport');
insert into pg_temp.ids select 'sec-' || sector, id from public.explore_verification_applications where user_id::text like 'e7000000%';
create function pg_temp.emblem(p_app text, p_file text) returns text language plpgsql as $$
declare v_path text := auth.uid()::text || '/' || (select v from pg_temp.ids where k = p_app)::text || '/' || p_file;
begin
  insert into storage.objects(bucket_id, name, owner) values ('explore-verification-emblems', v_path, auth.uid());
  return v_path;
end $$;
set role authenticated;

-- Government: no profession, an official page in place of a document, no picture.
select pg_temp.as_user('e7000000-0000-0000-0000-000000000001');
select public.explore_verification_register_evidence((select v from pg_temp.ids where k = 'sec-government'), kind,
  pg_temp.upload(auth.uid(), (select v from pg_temp.ids where k = 'sec-government'), kind || '.jpg'), 'image/jpeg', 1000) from unnest(array['id_front', 'selfie']) kind;
do $$ declare a jsonb := public.explore_verification_save_draft((select v from pg_temp.ids where k = 'sec-government'), 'professional', 'government', jsonb_build_object(
  'officialPosition', 'Director', 'displayPosition', 'Director', 'officialInstitution', 'Government of Sierra Leone',
  'displayInstitution', 'Government of Sierra Leone', 'institutionCountryIso', 'SL', 'institutionalWebsite', 'https://statehouse.gov.sl',
  'sectorDetails', jsonb_build_object('level', 'national', 'department', '', 'isAdmin', 'true', 'city', repeat('x', 300)))); begin
  if a -> 'sector_details' <> jsonb_build_object('level', 'national', 'city', repeat('x', 120)) then raise exception 'known answers only: %', a -> 'sector_details'; end if;
end $$;
select pg_temp.expect_error($$select public.explore_verification_submit((select v from pg_temp.ids where k = 'sec-government'), true)$$, 'at least one document');
select public.explore_verification_save_draft((select v from pg_temp.ids where k = 'sec-government'), 'professional', null, '{"officialPosition":"Chief Minister","displayPosition":"Chief Minister"}');
select pg_temp.expect_error($$select public.explore_verification_register_emblem((select v from pg_temp.ids where k = 'sec-government'),
  pg_temp.emblem('sec-government', 'g.png'), 'image/png', 1000)$$, 'Business, Private and NGO only');
select public.explore_verification_submit((select v from pg_temp.ids where k = 'sec-government'), true);

-- Business: one small picture at a time, never in place of a document.
select pg_temp.as_user('e7000000-0000-0000-0000-000000000002');
select public.explore_verification_save_draft((select v from pg_temp.ids where k = 'sec-business'), 'professional', 'business', jsonb_build_object(
  'officialPosition', 'Founder', 'displayPosition', 'Founder', 'officialInstitution', 'Kaft Limited', 'displayInstitution', 'Kaft Limited',
  'institutionCountryIso', 'SL', 'sectorDetails', jsonb_build_object('businessType', 'Technology', 'registrationNumber', 'C.F. 12/2020')));
select public.explore_verification_register_evidence((select v from pg_temp.ids where k = 'sec-business'), kind,
  pg_temp.upload(auth.uid(), (select v from pg_temp.ids where k = 'sec-business'), kind || '.jpg'), 'image/jpeg', 1000) from unnest(array['id_front', 'selfie']) kind;
select pg_temp.expect_error($$select public.explore_verification_register_evidence((select v from pg_temp.ids where k = 'sec-business'), 'emblem', 'x', 'image/png', 1000)$$, 'Unknown document type');
select pg_temp.expect_error($$select public.explore_verification_register_emblem((select v from pg_temp.ids where k = 'sec-business'),
  pg_temp.emblem('sec-business', 'big.png'), 'image/png', 400000)$$, 'small square picture');
select pg_temp.expect_error($$select public.explore_verification_register_emblem((select v from pg_temp.ids where k = 'sec-business'),
  'e7000000-0000-0000-0000-000000000001/x/y.png', 'image/png', 1000)$$, 'not in your application folder');
select pg_temp.expect_error($$insert into storage.objects(bucket_id, name) values ('explore-verification-emblems',
  'e7000000-0000-0000-0000-000000000001/' || (select v from pg_temp.ids where k = 'sec-government') || '/x.png')$$, 'row-level security');
select public.explore_verification_register_emblem((select v from pg_temp.ids where k = 'sec-business'), pg_temp.emblem('sec-business', 'one.png'), 'image/png', 1000);
select public.explore_verification_register_emblem((select v from pg_temp.ids where k = 'sec-business'), pg_temp.emblem('sec-business', 'two.webp'), 'image/webp', 1000);
select pg_temp.expect_error($$select public.explore_verification_submit((select v from pg_temp.ids where k = 'sec-business'), true)$$, 'at least one document');
select public.explore_verification_register_evidence((select v from pg_temp.ids where k = 'sec-business'), 'business_registration',
  pg_temp.upload(auth.uid(), (select v from pg_temp.ids where k = 'sec-business'), 'reg.pdf'), 'application/pdf', 1000);
select public.explore_verification_submit((select v from pg_temp.ids where k = 'sec-business'), true);
-- Sent: the picture can no longer be changed.
select pg_temp.expect_error($$select pg_temp.emblem('sec-business', 'late.png')$$, 'row-level security');
do $$ begin
  delete from storage.objects where bucket_id = 'explore-verification-emblems' and name like '%two.webp';
  if not exists (select 1 from storage.objects where name like '%two.webp') then raise exception 'a sent picture must stay'; end if;
end $$;

-- Officers approve; everyone sees the flag or the picture, each on its own sector.
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
do $$ declare e jsonb := public.admin_explore_verification_get((select v from pg_temp.ids where k = 'sec-business')) -> 'evidence'; begin
  if (select count(*) from jsonb_array_elements(e) x where x ->> 'kind' = 'emblem' and x ->> 'storagePath' like '%two.webp') <> 1
    or (select count(*) from jsonb_array_elements(e) x where x ->> 'kind' = 'emblem') <> 1 then raise exception 'one picture for the officer: %', e; end if;
end $$;
select public.admin_explore_verification_decide((select v from pg_temp.ids where k = 'sec-business'), 'approve', '{"identity_assurance_satisfied":true,"institution_confirmed":true,"affiliation_confirmed":true,"profession_confirmed":true,"position_confirmed":true,"sector_confirmed":true,"documents_reviewed":true,"display_position_approved":true,"display_institution_approved":true,"licence_confirmed_or_not_applicable":true,"display_consent_obtained":true}', '[{"method":"business_registry","detail":"Found in the registry"}]');
insert into pg_temp.ids select 'secApr', (public.admin_explore_verification_decide((select v from pg_temp.ids where k = 'sec-government'), 'approve', '{"identity_assurance_satisfied":true,"institution_confirmed":true,"affiliation_confirmed":true,"profession_confirmed":true,"position_confirmed":true,"sector_confirmed":true,"documents_reviewed":true,"display_position_approved":true,"display_institution_approved":true,"licence_confirmed_or_not_applicable":true,"display_consent_obtained":true}',
  '[{"method":"official_website","detail":"State House page"}]') ->> 'approvalId')::uuid;
select pg_temp.as_user('c0000000-0000-0000-0000-00000000000c');
select public.admin_explore_verification_review_approval((select v from pg_temp.ids where k = 'secApr'), true, 'Agree.');
select pg_temp.as_user('f0000000-0000-0000-0000-00000000000f');
do $$ declare g record; b record; begin
  select * into g from public.explore_public_identities(array['e7000000-0000-0000-0000-000000000001'::uuid]);
  select * into b from public.explore_public_identities(array['e7000000-0000-0000-0000-000000000002'::uuid]);
  if g.display_position <> 'Chief Minister' or g.display_institution <> 'Government of Sierra Leone' or g.country_iso <> 'SL' or g.emblem_path <> '' then raise exception 'government %', g; end if;
  if b.badge_category <> 'business' or b.emblem_path not like '%two.webp' then raise exception 'business %', b; end if;
  if public.explore_verification_badge_card('e7000000-0000-0000-0000-000000000002') ->> 'emblemPath' not like '%two.webp' then raise exception 'card'; end if;
end $$;
select pg_temp.expect_error($$select public.admin_explore_verification_remove_emblem((select v from pg_temp.ids where k = 'sec-business'), 'Not their logo')$$, 'Not authorized');

-- An officer takes the picture away; the badge stays.
select pg_temp.as_user('b0000000-0000-0000-0000-00000000000b');
select pg_temp.expect_error($$select public.admin_explore_verification_remove_emblem((select v from pg_temp.ids where k = 'sec-business'), 'no')$$, 'Give a reason');
select public.admin_explore_verification_remove_emblem((select v from pg_temp.ids where k = 'sec-business'), 'Not their logo');
select pg_temp.expect_error($$select public.admin_explore_verification_remove_emblem((select v from pg_temp.ids where k = 'sec-business'), 'Not their logo')$$, 'no picture');
do $$ declare b record; begin
  select * into b from public.explore_public_identities(array['e7000000-0000-0000-0000-000000000002'::uuid]);
  if b.badge_category <> 'business' or b.emblem_path <> '' then raise exception 'picture gone, badge kept: %', b; end if;
end $$;
reset role;
do $$ begin
  if not exists (select 1 from public.explore_verification_evidence_due_for_purge() where storage_bucket = 'explore-verification-emblems' and storage_path like '%two.webp') then
    raise exception 'removed pictures are deleted by the daily job'; end if;
end $$;
update public.admin_feature_flags set configuration = configuration - 'videoForProfessional' where flag_key = 'explore_verification';

-- 17. Security sweep (Phase 10) -------------------------------------------------------------
do $$
declare
  user_facing text[] := array[
    'explore_name_change_check', 'explore_my_name_change', 'explore_name_change_reason', 'explore_cancel_name_change',
    'explore_verification_badge_card', 'explore_verification_can_read_evidence', 'explore_verification_can_upload',
    'explore_verification_check_invitation', 'explore_verification_claim_invitation', 'explore_verification_my_overview', 'explore_verification_open_appeal',
    'explore_verification_public_settings', 'explore_verification_register_emblem', 'explore_verification_register_evidence', 'explore_verification_remove_credential',
    'explore_verification_remove_evidence', 'explore_verification_respond_correction', 'explore_verification_respond_invitation',
    'explore_verification_save_draft', 'explore_verification_set_primary_affiliation', 'explore_verification_set_professional_visibility',
    'explore_verification_register_video', 'explore_verification_submit', 'explore_verification_video_challenge', 'explore_verification_withdraw'];
  bad text;
begin
  select string_agg(c.relname, ', ') into bad from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'explore_verification%' and not c.relrowsecurity;
  if bad is not null then raise exception 'tables without row level security: %', bad; end if;

  select string_agg(c.relname, ', ') into bad from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'explore_verification%'
    and (has_table_privilege('anon', c.oid, 'select') or has_table_privilege('anon', c.oid, 'insert')
      or has_table_privilege('anon', c.oid, 'update') or has_table_privilege('anon', c.oid, 'delete'));
  if bad is not null then raise exception 'anon can reach tables: %', bad; end if;

  select string_agg(p.oid::regprocedure::text, ', ') into bad from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and (p.proname like '%explore_verification%' or p.proname like 'explore_%name%') and p.prosecdef
    and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%');
  if bad is not null then raise exception 'security definer functions without a fixed search_path: %', bad; end if;

  select string_agg(p.oid::regprocedure::text, ', ') into bad from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and (p.proname like '%explore_verification%' or p.proname like 'explore_%name%') and p.prosecdef and has_function_privilege('anon', p.oid, 'execute');
  if bad is not null then raise exception 'anon can run privileged functions: %', bad; end if;

  -- Internal helpers (logging, notifications, purge, payloads) stay server-side.
  select string_agg(p.proname, ', ') into bad from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and (p.proname like 'explore_verification%' or p.proname like 'explore_%name%') and p.prosecdef
    and has_function_privilege('authenticated', p.oid, 'execute') and not p.proname = any(user_facing);
  if bad is not null then raise exception 'signed-in users can run internal functions: %', bad; end if;

  -- Every admin function checks an officer permission first.
  select string_agg(p.proname, ', ') into bad from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname like 'admin_explore_verification%'
    and p.prosrc not like '%explore_verification_require(%';
  if bad is not null then raise exception 'admin functions without a permission check: %', bad; end if;

  if exists (select 1 from storage.buckets where id = 'explore-verification-evidence' and public) then
    raise exception 'the evidence bucket must be private';
  end if;
end $$;

select 'explore_verification: all assertions passed' as result;
