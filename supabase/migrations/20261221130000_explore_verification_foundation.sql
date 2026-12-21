-- KunThai Explore verification, part 1 of 3: foundation (2026-12-21).
--
-- Standard and professional (Government / Private / Business / NGO)
-- verification for Explore accounts, separate from UrMall and UrRide.
-- This file: tables, permissions and the Explore verification officer role,
-- settings, the private evidence bucket, the public projection Explore
-- screens read, the history log, and the guard on explore_profiles.verified.
-- Part 2 (…130100) holds the applicant functions, part 3 (…130200) the
-- officer functions and the daily job.
--
-- Rules carried by the design (owner decisions, 21 Dec 2026):
--   * Every table is written only through SECURITY DEFINER functions; app
--     users get no direct table access except reading the public projection.
--   * explore_profiles.verified becomes a mirror kept in sync here; nobody
--     (not even an admin) can set it by hand any more.
--   * Minimum age 18, server-checked. Raw identity evidence is scheduled for
--     deletion 90 days after the final decision.
--   * Profiles already marked verified become "legacy" standard credentials
--     for an officer to re-confirm within 30 days.
--
-- Safe to run more than once.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

create table if not exists public.explore_verification_applications (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique
    default ('VER-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('standard', 'professional')),
  sector text check (sector in ('government', 'private', 'business', 'ngo')),
  source text not null default 'user_application' check (source in ('user_application', 'admin_invitation')),
  invitation_id uuid,
  status text not null default 'draft' check (status in (
    'draft', 'submitted', 'under_review', 'info_requested', 'resubmitted',
    'approved', 'rejected', 'withdrawn'
  )),
  -- Identity snapshot: what was verified, frozen at submission.
  legal_name text not null default '',
  date_of_birth date,
  country_iso text not null default '',
  id_document_type text not null default '',
  id_document_country text not null default '',
  reuse_credential_id uuid,
  -- Professional claim.
  profession text not null default '',
  official_position text not null default '',
  display_position text not null default '',
  official_institution text not null default '',
  display_institution text not null default '',
  institution_country_iso text not null default '',
  institutional_email text not null default '',
  institutional_website text not null default '',
  explanation text not null default '',
  public_display_consent_at timestamptz,
  -- Officer display correction, kept beside the original.
  suggested_display_position text,
  suggested_display_institution text,
  correction_status text not null default 'none' check (correction_status in ('none', 'proposed', 'accepted', 'declined')),
  -- Review state.
  assigned_to uuid references auth.users(id) on delete set null,
  assigned_at timestamptz,
  review_round integer not null default 0,
  info_request jsonb not null default '{}'::jsonb,
  info_requested_at timestamptz,
  pending_approval_id uuid,
  submitted_at timestamptz,
  resubmitted_at timestamptz,
  decided_at timestamptz,
  decided_by uuid references auth.users(id) on delete set null,
  decision_reason text not null default '',
  withdrawn_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint explore_verification_applications_sector_kind check (
    (kind = 'standard' and sector is null) or kind = 'professional'
  )
);

create unique index if not exists explore_verification_applications_open_standard_idx
  on public.explore_verification_applications (user_id)
  where kind = 'standard' and status in ('draft', 'submitted', 'under_review', 'info_requested', 'resubmitted');
create unique index if not exists explore_verification_applications_open_professional_idx
  on public.explore_verification_applications (user_id, lower(official_institution))
  where kind = 'professional' and status in ('draft', 'submitted', 'under_review', 'info_requested', 'resubmitted');
create index if not exists explore_verification_applications_queue_idx
  on public.explore_verification_applications (status, submitted_at);
create index if not exists explore_verification_applications_user_idx
  on public.explore_verification_applications (user_id, created_at desc);
create index if not exists explore_verification_applications_assigned_idx
  on public.explore_verification_applications (assigned_to) where assigned_to is not null;

create table if not exists public.explore_verification_evidence (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.explore_verification_applications(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in (
    'id_front', 'id_back', 'selfie',
    'staff_id', 'appointment_letter', 'employment_confirmation', 'business_registration',
    'ownership_proof', 'director_appointment', 'ngo_registration', 'professional_licence', 'other'
  )),
  evidence_class text not null check (evidence_class in ('identity', 'professional')),
  storage_bucket text not null default 'explore-verification-evidence',
  storage_path text not null unique,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes > 0),
  sha256 text not null default '',
  status text not null default 'active' check (status in ('active', 'removed', 'purged')),
  purge_after timestamptz,
  purged_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists explore_verification_evidence_app_idx
  on public.explore_verification_evidence (application_id) where status = 'active';
create index if not exists explore_verification_evidence_purge_idx
  on public.explore_verification_evidence (purge_after) where status = 'active' and purge_after is not null;

create table if not exists public.explore_verification_reviews (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.explore_verification_applications(id) on delete cascade,
  reviewer_id uuid references auth.users(id) on delete set null,
  decision text not null check (decision in (
    'assign', 'approve', 'reject', 'request_info', 'suggest_correction',
    'approval_requested', 'second_approved', 'second_rejected', 'appeal_upheld', 'appeal_dismissed'
  )),
  checklist jsonb not null default '{}'::jsonb,
  confirmation_sources jsonb not null default '[]'::jsonb,
  user_reason text not null default '',
  internal_note text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists explore_verification_reviews_app_idx
  on public.explore_verification_reviews (application_id, created_at);

create table if not exists public.explore_professional_affiliations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  sector text not null check (sector in ('government', 'private', 'business', 'ngo')),
  profession text not null default '',
  official_position text not null,
  display_position text not null,
  official_institution text not null,
  display_institution text not null,
  country_iso text not null default '',
  institutional_email text not null default '',
  institutional_website text not null default '',
  application_id uuid references public.explore_verification_applications(id) on delete set null,
  credential_id uuid,
  is_primary boolean not null default false,
  show_on_posts boolean not null default true,
  public_consent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists explore_professional_affiliations_primary_idx
  on public.explore_professional_affiliations (user_id) where is_primary;

create table if not exists public.explore_verification_direct_decisions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  decided_by uuid references auth.users(id) on delete set null,
  reason_code text not null check (reason_code in (
    'public_figure', 'content_creator', 'authentic_account', 'impersonation_protection', 'other'
  )),
  reason_text text not null default '',
  evidence jsonb not null default '{}'::jsonb,
  checklist jsonb not null default '{}'::jsonb,
  status text not null default 'granted' check (status in ('pending_second_approval', 'granted', 'rejected', 'cancelled')),
  approval_id uuid,
  second_reviewer uuid references auth.users(id) on delete set null,
  credential_id uuid,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists explore_verification_direct_user_idx
  on public.explore_verification_direct_decisions (user_id, created_at desc);

create table if not exists public.explore_verification_credentials (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('standard', 'professional')),
  sector text check (sector in ('government', 'private', 'business', 'ngo')),
  status text not null default 'active' check (status in ('active', 'suspended', 'revoked', 'expired', 'removed')),
  source text not null check (source in ('user_application', 'admin_invitation', 'admin_direct', 'legacy')),
  assurance_level text not null check (assurance_level in ('A1', 'A2', 'A3')),
  application_id uuid references public.explore_verification_applications(id) on delete set null,
  direct_decision_id uuid references public.explore_verification_direct_decisions(id) on delete set null,
  affiliation_id uuid references public.explore_professional_affiliations(id) on delete set null,
  granted_at timestamptz not null default now(),
  granted_by uuid references auth.users(id) on delete set null,
  expires_at timestamptz,
  last_reviewed_at timestamptz not null default now(),
  review_due_at timestamptz,
  status_reason text not null default '',
  status_changed_at timestamptz,
  status_changed_by uuid references auth.users(id) on delete set null,
  pending_approval_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint explore_verification_credentials_sector_kind check (
    (kind = 'standard' and sector is null) or (kind = 'professional' and sector is not null)
  ),
  constraint explore_verification_credentials_direct_standard check (
    source <> 'admin_direct' or (kind = 'standard' and assurance_level = 'A1')
  )
);
create unique index if not exists explore_verification_credentials_one_standard_idx
  on public.explore_verification_credentials (user_id)
  where kind = 'standard' and status in ('active', 'suspended');
create unique index if not exists explore_verification_credentials_one_per_affiliation_idx
  on public.explore_verification_credentials (affiliation_id)
  where affiliation_id is not null and status in ('active', 'suspended');
create index if not exists explore_verification_credentials_user_idx
  on public.explore_verification_credentials (user_id, status);
create index if not exists explore_verification_credentials_expiry_idx
  on public.explore_verification_credentials (expires_at) where status = 'active' and expires_at is not null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'explore_professional_affiliations_credential_fk') then
    alter table public.explore_professional_affiliations
      add constraint explore_professional_affiliations_credential_fk
      foreign key (credential_id) references public.explore_verification_credentials(id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'explore_verification_direct_credential_fk') then
    alter table public.explore_verification_direct_decisions
      add constraint explore_verification_direct_credential_fk
      foreign key (credential_id) references public.explore_verification_credentials(id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'explore_verification_applications_reuse_fk') then
    alter table public.explore_verification_applications
      add constraint explore_verification_applications_reuse_fk
      foreign key (reuse_credential_id) references public.explore_verification_credentials(id) on delete set null;
  end if;
end $$;

create table if not exists public.explore_verification_invitations (
  id uuid primary key default gen_random_uuid(),
  recipient_user_id uuid references auth.users(id) on delete cascade,
  external_name text not null default '',
  external_email text not null default '',
  token_hash bytea unique,
  token_used_at timestamptz,
  kind text not null check (kind in ('standard', 'professional')),
  suggested_sector text check (suggested_sector in ('government', 'private', 'business', 'ngo')),
  message text not null default '',
  status text not null default 'active' check (status in ('active', 'accepted', 'declined', 'expired', 'cancelled')),
  expires_at timestamptz not null,
  batch_id uuid,
  created_by uuid references auth.users(id) on delete set null,
  application_id uuid references public.explore_verification_applications(id) on delete set null,
  send_count integer not null default 1,
  last_sent_at timestamptz not null default now(),
  accepted_at timestamptz,
  declined_at timestamptz,
  cancelled_at timestamptz,
  cancelled_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint explore_verification_invitations_recipient check (
    recipient_user_id is not null or (external_email <> '' and token_hash is not null)
  )
);
create unique index if not exists explore_verification_invitations_live_idx
  on public.explore_verification_invitations (recipient_user_id, kind)
  where status = 'active' and recipient_user_id is not null;
create index if not exists explore_verification_invitations_status_idx
  on public.explore_verification_invitations (status, expires_at);
create index if not exists explore_verification_invitations_batch_idx
  on public.explore_verification_invitations (batch_id) where batch_id is not null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'explore_verification_applications_invitation_fk') then
    alter table public.explore_verification_applications
      add constraint explore_verification_applications_invitation_fk
      foreign key (invitation_id) references public.explore_verification_invitations(id) on delete set null;
  end if;
end $$;

create table if not exists public.explore_verification_invitation_events (
  id uuid primary key default gen_random_uuid(),
  invitation_id uuid not null references public.explore_verification_invitations(id) on delete cascade,
  event text not null check (event in (
    'created', 'sent', 'resent', 'presented', 'viewed', 'accepted', 'declined', 'later',
    'application_started', 'application_submitted', 'verification_approved', 'verification_rejected',
    'expired', 'cancelled', 'extended'
  )),
  actor_user_id uuid references auth.users(id) on delete set null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists explore_verification_invitation_events_idx
  on public.explore_verification_invitation_events (invitation_id, created_at);

create table if not exists public.explore_verification_appeals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  application_id uuid references public.explore_verification_applications(id) on delete cascade,
  credential_id uuid references public.explore_verification_credentials(id) on delete cascade,
  reason text not null,
  status text not null default 'open' check (status in ('open', 'upheld', 'dismissed', 'withdrawn')),
  original_decider uuid references auth.users(id) on delete set null,
  decided_by uuid references auth.users(id) on delete set null,
  decision_reason text not null default '',
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  constraint explore_verification_appeals_target check (application_id is not null or credential_id is not null)
);
create unique index if not exists explore_verification_appeals_open_idx
  on public.explore_verification_appeals (coalesce(application_id, credential_id)) where status = 'open';

-- Timeline for the applicant and officers (user actions stay out of the
-- admin audit log, which alerts every Chief Admin on each row).
create table if not exists public.explore_verification_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  actor_kind text not null check (actor_kind in ('user', 'officer', 'system')),
  event text not null,
  application_id uuid references public.explore_verification_applications(id) on delete set null,
  credential_id uuid references public.explore_verification_credentials(id) on delete set null,
  invitation_id uuid references public.explore_verification_invitations(id) on delete set null,
  appeal_id uuid references public.explore_verification_appeals(id) on delete set null,
  visible_to_user boolean not null default true,
  public_note text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists explore_verification_history_user_idx
  on public.explore_verification_history (user_id, created_at desc);

-- What Explore screens read: one row per user, public facts only.
create table if not exists public.explore_public_verification (
  user_id uuid primary key references auth.users(id) on delete cascade,
  standard_active boolean not null default false,
  standard_assurance text,
  professional_active boolean not null default false,
  sector text,
  show_professional boolean not null default false,
  profession text not null default '',
  official_position text not null default '',
  display_position text not null default '',
  official_institution text not null default '',
  display_institution text not null default '',
  country_iso text not null default '',
  professional_assurance text,
  professional_expires_at timestamptz,
  verified_since timestamptz,
  last_reviewed_at timestamptz,
  updated_at timestamptz not null default now()
);

-- Append-only tables. Two changes are still allowed, so deleting an account
-- (in the app or from the Supabase dashboard) is never blocked:
--   * deleting rows whose owner record is already gone (the cascade from a
--     deleted account or application);
--   * blanking a reference to a deleted account or record (ON DELETE SET NULL),
--     with every other column unchanged.
create or replace function public.explore_verification_prevent_mutation()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  k text;
begin
  if public.account_deletion_in_progress() then
    return coalesce(new, old);
  end if;

  if tg_op = 'DELETE' then
    if tg_table_name = 'explore_verification_reviews' then
      if not exists (select 1 from public.explore_verification_applications where id = (to_jsonb(old) ->> 'application_id')::uuid) then
        return old;
      end if;
    elsif tg_table_name = 'explore_verification_invitation_events' then
      if not exists (select 1 from public.explore_verification_invitations where id = (to_jsonb(old) ->> 'invitation_id')::uuid) then
        return old;
      end if;
    elsif tg_table_name = 'explore_verification_history' then
      if not exists (select 1 from auth.users where id = (to_jsonb(old) ->> 'user_id')::uuid) then
        return old;
      end if;
    end if;
  else
    -- Only nulling is allowed: every column either keeps its value or becomes null.
    for k in select jsonb_object_keys(to_jsonb(old)) loop
      if (to_jsonb(new) -> k) is distinct from (to_jsonb(old) -> k)
         and jsonb_typeof(to_jsonb(new) -> k) is distinct from 'null' then
        raise exception 'Verification history cannot be changed';
      end if;
    end loop;
    return new;
  end if;

  raise exception 'Verification history cannot be changed';
end;
$$;

drop trigger if exists explore_verification_reviews_immutable on public.explore_verification_reviews;
create trigger explore_verification_reviews_immutable
before update or delete on public.explore_verification_reviews
for each row execute function public.explore_verification_prevent_mutation();

drop trigger if exists explore_verification_history_immutable on public.explore_verification_history;
create trigger explore_verification_history_immutable
before update or delete on public.explore_verification_history
for each row execute function public.explore_verification_prevent_mutation();

drop trigger if exists explore_verification_invitation_events_immutable on public.explore_verification_invitation_events;
create trigger explore_verification_invitation_events_immutable
before update or delete on public.explore_verification_invitation_events
for each row execute function public.explore_verification_prevent_mutation();

-- ---------------------------------------------------------------------------
-- 2. Row Level Security: no direct access except the public projection.
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array[
    'explore_verification_applications', 'explore_verification_evidence', 'explore_verification_reviews',
    'explore_professional_affiliations', 'explore_verification_direct_decisions',
    'explore_verification_credentials', 'explore_verification_invitations',
    'explore_verification_invitation_events', 'explore_verification_appeals',
    'explore_verification_history', 'explore_public_verification'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

grant select on public.explore_public_verification to authenticated;
drop policy if exists "Signed-in users read public verification" on public.explore_public_verification;
create policy "Signed-in users read public verification"
on public.explore_public_verification for select to authenticated
using (true);

-- ---------------------------------------------------------------------------
-- 3. Permissions and the Explore verification officer role
-- ---------------------------------------------------------------------------

insert into public.admin_roles (role_key, name, description, rank)
values ('explore_verification_officer', 'Verification Officer (Explore)',
        'Reviews Explore account verification: identity and professional evidence, decisions and invitations.', 40)
on conflict (role_key) do update
set name = excluded.name, description = excluded.description, updated_at = now();

insert into public.admin_permissions (permission_key, name, permission_group)
values
  ('explore_verification.view', 'View Explore verification applications and credentials', 'explore_verification'),
  ('explore_verification.review_identity', 'Open identity documents and selfies', 'explore_verification'),
  ('explore_verification.review_professional', 'Open professional evidence', 'explore_verification'),
  ('explore_verification.decide', 'Approve, reject or request information on Explore verification', 'explore_verification'),
  ('explore_verification.direct_grant', 'Grant direct standard verification', 'explore_verification'),
  ('explore_verification.invite', 'Create and manage verification invitations', 'explore_verification'),
  ('explore_verification.invite_external', 'Invite people outside KunThai to verification', 'explore_verification'),
  ('explore_verification.suspend', 'Suspend or reinstate Explore verification', 'explore_verification'),
  ('explore_verification.revoke', 'Revoke Explore verification', 'explore_verification'),
  ('explore_verification.settings', 'Change Explore verification settings', 'explore_verification')
on conflict (permission_key) do update
set name = excluded.name, permission_group = excluded.permission_group;

with grants(role_key, permission_key) as (
  select role_key, permission_key
  from (values ('super_admin'), ('chief_admin')) as roles(role_key)
  cross join (values
    ('explore_verification.view'), ('explore_verification.review_identity'),
    ('explore_verification.review_professional'), ('explore_verification.decide'),
    ('explore_verification.direct_grant'), ('explore_verification.invite'),
    ('explore_verification.invite_external'), ('explore_verification.suspend'),
    ('explore_verification.revoke'), ('explore_verification.settings')
  ) as permissions(permission_key)
  union all
  select 'explore_verification_officer', permission_key from (values
    ('explore_verification.view'), ('explore_verification.review_identity'),
    ('explore_verification.review_professional'), ('explore_verification.decide'),
    ('explore_verification.invite'), ('explore_verification.suspend')
  ) as permissions(permission_key)
  union all
  select 'explore_manager', permission_key from (values
    ('explore_verification.view'), ('explore_verification.review_professional'),
    ('explore_verification.decide'), ('explore_verification.direct_grant'),
    ('explore_verification.invite'), ('explore_verification.suspend'),
    ('explore_verification.revoke'), ('explore_verification.settings')
  ) as permissions(permission_key)
  union all
  select role_key, 'explore_verification.view'
  from (values ('operations_lead'), ('auditor'), ('analyst')) as roles(role_key)
)
insert into public.admin_role_permissions (role_id, permission_key)
select role.id, grants.permission_key
from grants
join public.admin_roles role on role.role_key = grants.role_key
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 4. Settings (one admin_feature_flags row; tuned values are never overwritten)
-- ---------------------------------------------------------------------------

insert into public.admin_feature_flags (flag_key, name, description, sector, enabled, configuration)
values (
  'explore_verification',
  'Explore verification',
  'Standard and professional verification for Explore accounts. Enabled = applications open to users.',
  'explore',
  false,
  '{}'::jsonb
)
on conflict (flag_key) do nothing;

create or replace function public.explore_verification_config()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'positionWords', 3,
    'positionChars', 20,
    'institutionWords', 3,
    'institutionChars', 18,
    'professionalValidityMonths', 12,
    'renewalReminderDays', jsonb_build_array(30, 7, 1),
    'invitationValidityDays', jsonb_build_array(7, 14, 30, 60),
    'invitationDefaultDays', 14,
    'invitationBatchMax', 200,
    'invitationCooldownDays', 30,
    'minimumAge', 18,
    'identityEvidenceRetentionDays', 90,
    'professionalEvidenceRetentionDays', 90,
    'legacyReconfirmDays', 30
  ) || coalesce(
    (select flag.configuration from public.admin_feature_flags flag where flag.flag_key = 'explore_verification'),
    '{}'::jsonb
  );
$$;

create or replace function public.explore_verification_enabled()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select flag.enabled from public.admin_feature_flags flag where flag.flag_key = 'explore_verification'), false);
$$;

-- What the app may read: display limits and whether applications are open.
create or replace function public.explore_verification_public_settings()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'enabled', public.explore_verification_enabled(),
    'positionWords', (cfg ->> 'positionWords')::int,
    'positionChars', (cfg ->> 'positionChars')::int,
    'institutionWords', (cfg ->> 'institutionWords')::int,
    'institutionChars', (cfg ->> 'institutionChars')::int,
    'minimumAge', (cfg ->> 'minimumAge')::int,
    'professionalValidityMonths', (cfg ->> 'professionalValidityMonths')::int
  )
  from (select public.explore_verification_config() as cfg) settings;
$$;

-- ---------------------------------------------------------------------------
-- 5. Shared helpers
-- ---------------------------------------------------------------------------

create or replace function public.explore_verification_word_count(p_text text)
returns integer
language sql
immutable
as $$
  select coalesce(array_length(regexp_split_to_array(btrim(coalesce(p_text, '')), '\s+'), 1), 0)
    * (case when btrim(coalesce(p_text, '')) = '' then 0 else 1 end);
$$;

-- Raises when a public display text breaks the configured limits.
create or replace function public.explore_verification_check_display(p_position text, p_institution text)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  cfg jsonb := public.explore_verification_config();
  v_position text := btrim(coalesce(p_position, ''));
  v_institution text := btrim(coalesce(p_institution, ''));
begin
  if v_position = '' or v_institution = '' then
    raise exception 'Enter the short position and institution to show on posts.';
  end if;
  if public.explore_verification_word_count(v_position) > (cfg ->> 'positionWords')::int
     or char_length(v_position) > (cfg ->> 'positionChars')::int then
    raise exception 'The short position can have at most % words and % characters.',
      cfg ->> 'positionWords', cfg ->> 'positionChars';
  end if;
  if public.explore_verification_word_count(v_institution) > (cfg ->> 'institutionWords')::int
     or char_length(v_institution) > (cfg ->> 'institutionChars')::int then
    raise exception 'The short institution name can have at most % words and % characters.',
      cfg ->> 'institutionWords', cfg ->> 'institutionChars';
  end if;
end;
$$;

create or replace function public.explore_verification_log(
  p_user uuid,
  p_actor_kind text,
  p_event text,
  p_application uuid default null,
  p_credential uuid default null,
  p_invitation uuid default null,
  p_appeal uuid default null,
  p_public_note text default '',
  p_visible boolean default true,
  p_metadata jsonb default '{}'::jsonb
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.explore_verification_history (
    user_id, actor_user_id, actor_kind, event, application_id, credential_id,
    invitation_id, appeal_id, visible_to_user, public_note, metadata
  ) values (
    p_user, auth.uid(), p_actor_kind, p_event, p_application, p_credential,
    p_invitation, p_appeal, p_visible, coalesce(p_public_note, ''), coalesce(p_metadata, '{}'::jsonb)
  );
$$;

-- One notice per event; never carries document details.
create or replace function public.explore_verification_notify(
  p_user uuid,
  p_type text,
  p_title text,
  p_body text,
  p_key text,
  p_data jsonb default '{}'::jsonb,
  p_presentation text default 'inbox'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_user is null then return; end if;
  insert into public.platform_notifications (
    user_id, sector, notification_type, title, body, priority, status,
    category, workspace, action_target, action_data, channels, presentation, dedupe_key
  ) values (
    p_user, 'explore', p_type, p_title, p_body, 'high', 'unread',
    'account', 'explore', 'explore:verification', coalesce(p_data, '{}'::jsonb),
    array['in_app', 'push']::text[], coalesce(p_presentation, 'inbox'), p_key
  )
  on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
end;
$$;

-- Rebuilds one user's public projection and the explore_profiles.verified
-- mirror from their credentials. Call after every credential change.
create or replace function public.explore_verification_refresh_public(p_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_standard public.explore_verification_credentials%rowtype;
  v_affiliation public.explore_professional_affiliations%rowtype;
  v_credential public.explore_verification_credentials%rowtype;
  v_verified boolean;
begin
  if p_user is null then return; end if;

  select * into v_standard
  from public.explore_verification_credentials credential
  where credential.user_id = p_user and credential.kind = 'standard' and credential.status = 'active'
  order by credential.granted_at desc
  limit 1;

  -- Keep the primary affiliation pointed at an active, unexpired one.
  select affiliation.* into v_affiliation
  from public.explore_professional_affiliations affiliation
  join public.explore_verification_credentials credential on credential.id = affiliation.credential_id
  where affiliation.user_id = p_user and affiliation.is_primary
    and credential.status = 'active' and (credential.expires_at is null or credential.expires_at > now())
  limit 1;

  if v_affiliation.id is null then
    update public.explore_professional_affiliations set is_primary = false, updated_at = now()
    where user_id = p_user and is_primary;

    select affiliation.* into v_affiliation
    from public.explore_professional_affiliations affiliation
    join public.explore_verification_credentials credential on credential.id = affiliation.credential_id
    where affiliation.user_id = p_user
      and credential.status = 'active' and (credential.expires_at is null or credential.expires_at > now())
    order by credential.granted_at desc
    limit 1;

    if v_affiliation.id is not null then
      update public.explore_professional_affiliations set is_primary = true, updated_at = now()
      where id = v_affiliation.id;
    end if;
  end if;

  if v_affiliation.id is not null then
    select * into v_credential from public.explore_verification_credentials where id = v_affiliation.credential_id;
  end if;

  insert into public.explore_public_verification as projection (
    user_id, standard_active, standard_assurance, professional_active, sector, show_professional,
    profession, official_position, display_position, official_institution, display_institution,
    country_iso, professional_assurance, professional_expires_at, verified_since, last_reviewed_at, updated_at
  ) values (
    p_user,
    v_standard.id is not null,
    v_standard.assurance_level,
    v_affiliation.id is not null,
    v_affiliation.sector,
    coalesce(v_affiliation.show_on_posts and v_affiliation.public_consent_at is not null, false),
    coalesce(v_affiliation.profession, ''),
    coalesce(v_affiliation.official_position, ''),
    coalesce(v_affiliation.display_position, ''),
    coalesce(v_affiliation.official_institution, ''),
    coalesce(v_affiliation.display_institution, ''),
    coalesce(v_affiliation.country_iso, ''),
    v_credential.assurance_level,
    v_credential.expires_at,
    least(v_standard.granted_at, v_credential.granted_at),
    greatest(v_standard.last_reviewed_at, v_credential.last_reviewed_at),
    now()
  )
  on conflict (user_id) do update set
    standard_active = excluded.standard_active,
    standard_assurance = excluded.standard_assurance,
    professional_active = excluded.professional_active,
    sector = excluded.sector,
    show_professional = excluded.show_professional,
    profession = excluded.profession,
    official_position = excluded.official_position,
    display_position = excluded.display_position,
    official_institution = excluded.official_institution,
    display_institution = excluded.display_institution,
    country_iso = excluded.country_iso,
    professional_assurance = excluded.professional_assurance,
    professional_expires_at = excluded.professional_expires_at,
    verified_since = excluded.verified_since,
    last_reviewed_at = excluded.last_reviewed_at,
    updated_at = now();

  -- A hidden professional identity shows no badge unless a standard one is active.
  v_verified := v_standard.id is not null
    or (v_affiliation.id is not null and v_affiliation.show_on_posts and v_affiliation.public_consent_at is not null);

  perform set_config('kunthai.verification_sync', 'on', true);
  update public.explore_profiles set verified = v_verified
  where user_id = p_user and verified is distinct from v_verified;
  perform set_config('kunthai.verification_sync', '', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. explore_profiles.verified: only the verification system may change it
-- ---------------------------------------------------------------------------

create or replace function public.explore_profiles_guard_admin_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Service role (no signed-in user) and the verification sync may write it.
  if auth.uid() is null or coalesce(current_setting('kunthai.verification_sync', true), '') = 'on' then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if coalesce(new.verified, false) then
      raise exception 'Only KunThai verification can verify a profile.' using errcode = '42501';
    end if;
    return new;
  end if;

  if new.verified is distinct from old.verified then
    raise exception 'Only KunThai verification can verify a profile.' using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists explore_profiles_guard_admin_columns on public.explore_profiles;
create trigger explore_profiles_guard_admin_columns
before insert or update on public.explore_profiles
for each row execute function public.explore_profiles_guard_admin_columns();

-- ---------------------------------------------------------------------------
-- 7. Public reads
-- ---------------------------------------------------------------------------

-- The badge and header facts for up to 100 users at once (one call per page
-- of posts, comments or people). Expiry is applied here, at read time.
create or replace function public.explore_public_identities(p_user_ids uuid[])
returns table (
  user_id uuid,
  badge_category text,
  standard_active boolean,
  professional_active boolean,
  show_professional boolean,
  display_position text,
  display_institution text,
  assurance_level text,
  public_user_id text
)
language sql
stable
security definer
set search_path = public
as $$
  with live as (
    select projection.*,
      projection.professional_active
        and (projection.professional_expires_at is null or projection.professional_expires_at > now()) as professional_live
    from public.explore_public_verification projection
    where projection.user_id = any(coalesce(p_user_ids[1:100], '{}'::uuid[]))
  )
  select
    live.user_id,
    case
      when live.professional_live and live.show_professional then live.sector
      when live.standard_active then 'standard'
      else null
    end,
    live.standard_active,
    live.professional_live,
    live.professional_live and live.show_professional,
    case when live.professional_live and live.show_professional then live.display_position else '' end,
    case when live.professional_live and live.show_professional then live.display_institution else '' end,
    case when live.professional_live and live.show_professional then live.professional_assurance else live.standard_assurance end,
    public.kunthai_public_user_id_from_uuid(live.user_id)
  from live
  where auth.uid() is not null
    and (live.standard_active or live.professional_live);
$$;

-- The badge card: public facts for one user.
create or replace function public.explore_verification_badge_card(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v public.explore_public_verification%rowtype;
  v_professional boolean;
begin
  if auth.uid() is null then
    raise exception 'Sign in to view verification details.';
  end if;
  select * into v from public.explore_public_verification where user_id = p_user_id;
  if v.user_id is null then
    return jsonb_build_object('verified', false);
  end if;
  v_professional := v.professional_active and v.show_professional
    and (v.professional_expires_at is null or v.professional_expires_at > now());
  if not v_professional and not v.standard_active then
    return jsonb_build_object('verified', false);
  end if;
  return jsonb_build_object(
    'verified', true,
    'category', case when v_professional then v.sector else 'standard' end,
    'publicUserId', public.kunthai_public_user_id_from_uuid(p_user_id),
    'assuranceLevel', case when v_professional then v.professional_assurance else v.standard_assurance end,
    'profession', case when v_professional then v.profession else '' end,
    'officialPosition', case when v_professional then v.official_position else '' end,
    'officialInstitution', case when v_professional then v.official_institution else '' end,
    'countryIso', case when v_professional then v.country_iso else '' end,
    'verifiedSince', v.verified_since,
    'lastReviewedAt', v.last_reviewed_at,
    'status', 'active'
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Private evidence bucket
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'explore-verification-evidence',
  'explore-verification-evidence',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- The application the path names belongs to the uploader and is still editable.
create or replace function public.explore_verification_can_upload(p_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.explore_verification_applications application
    where application.user_id = auth.uid()
      and application.id::text = (storage.foldername(p_name))[2]
      and (storage.foldername(p_name))[1] = auth.uid()::text
      and application.status in ('draft', 'info_requested')
  );
$$;

create or replace function public.explore_verification_can_read_evidence(p_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select (storage.foldername(p_name))[1] = auth.uid()::text
    or exists (
      select 1
      from public.explore_verification_evidence evidence
      where evidence.storage_path = p_name
        and evidence.status = 'active'
        and public.admin_has_permission(
          case when evidence.evidence_class = 'identity'
            then 'explore_verification.review_identity'
            else 'explore_verification.review_professional' end,
          'explore'
        )
    );
$$;

drop policy if exists "Applicants upload own verification evidence" on storage.objects;
create policy "Applicants upload own verification evidence"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'explore-verification-evidence'
  and public.explore_verification_can_upload(name)
);

drop policy if exists "Applicants and officers read verification evidence" on storage.objects;
create policy "Applicants and officers read verification evidence"
on storage.objects for select to authenticated
using (
  bucket_id = 'explore-verification-evidence'
  and public.explore_verification_can_read_evidence(name)
);

drop policy if exists "Applicants remove own draft evidence" on storage.objects;
create policy "Applicants remove own draft evidence"
on storage.objects for delete to authenticated
using (
  bucket_id = 'explore-verification-evidence'
  and public.explore_verification_can_upload(name)
);

-- ---------------------------------------------------------------------------
-- 9. Profiles already marked verified: legacy standard credentials, to be
--    re-confirmed by an officer within the configured number of days.
-- ---------------------------------------------------------------------------

do $$
declare
  v_profile record;
  v_days integer := (public.explore_verification_config() ->> 'legacyReconfirmDays')::int;
begin
  for v_profile in
    select profile.user_id
    from public.explore_profiles profile
    where profile.verified
      and not exists (
        select 1 from public.explore_verification_credentials credential
        where credential.user_id = profile.user_id
      )
  loop
    insert into public.explore_verification_credentials (
      user_id, kind, status, source, assurance_level, review_due_at, status_reason
    ) values (
      v_profile.user_id, 'standard', 'active', 'legacy', 'A1',
      now() + make_interval(days => v_days), 'Carried over from the earlier verified mark.'
    );
    perform public.explore_verification_refresh_public(v_profile.user_id);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 10. Grants
-- ---------------------------------------------------------------------------

revoke all on function public.explore_verification_prevent_mutation() from public, anon, authenticated;
revoke all on function public.explore_verification_config() from public, anon, authenticated;
revoke all on function public.explore_verification_enabled() from public, anon, authenticated;
revoke all on function public.explore_verification_check_display(text, text) from public, anon, authenticated;
revoke all on function public.explore_verification_log(uuid, text, text, uuid, uuid, uuid, uuid, text, boolean, jsonb) from public, anon, authenticated;
revoke all on function public.explore_verification_notify(uuid, text, text, text, text, jsonb, text) from public, anon, authenticated;
revoke all on function public.explore_verification_refresh_public(uuid) from public, anon, authenticated;
revoke all on function public.explore_verification_can_upload(text) from public, anon;
revoke all on function public.explore_verification_can_read_evidence(text) from public, anon;
grant execute on function public.explore_verification_can_upload(text) to authenticated;
grant execute on function public.explore_verification_can_read_evidence(text) to authenticated;

revoke all on function public.explore_verification_public_settings() from public, anon;
revoke all on function public.explore_public_identities(uuid[]) from public, anon;
revoke all on function public.explore_verification_badge_card(uuid) from public, anon;
grant execute on function public.explore_verification_public_settings() to authenticated;
grant execute on function public.explore_public_identities(uuid[]) to authenticated;
grant execute on function public.explore_verification_badge_card(uuid) to authenticated;
grant execute on function public.explore_verification_word_count(text) to authenticated;
