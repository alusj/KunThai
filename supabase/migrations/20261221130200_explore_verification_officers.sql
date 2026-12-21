-- KunThai Explore verification, part 3 of 3: officers and the daily job
-- (2026-12-21). Every function checks an explore_verification.* permission
-- through admin_has_permission (sector scope, console lock and staff
-- restrictions included), refuses self-review, writes the immutable admin
-- audit log and the applicant's history. Second-officer approval is required
-- for Government approvals, public-figure direct grants and every revocation.
-- Run after parts 1 and 2.
--
-- Safe to run more than once.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.explore_verification_require(p_permission text)
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not public.admin_has_permission(p_permission, 'explore') then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  return auth.uid();
end;
$$;

-- The checklist items every approval path must tick.
create or replace function public.explore_verification_checklist_keys(p_path text)
returns text[]
language sql
immutable
as $$
  select case p_path
    when 'standard' then array[
      'identity_document_reviewed', 'identity_information_confirmed', 'selfie_compared',
      'account_ownership_confirmed', 'security_checks_completed'
    ]
    when 'direct' then array[
      'authenticity_confirmed', 'ownership_established', 'evidence_recorded', 'reason_recorded',
      'impersonation_reviewed', 'adult_confirmed', 'security_checks_completed'
    ]
    when 'professional' then array[
      'identity_assurance_satisfied', 'institution_confirmed', 'affiliation_confirmed',
      'profession_confirmed', 'position_confirmed', 'sector_confirmed', 'documents_reviewed',
      'display_position_approved', 'display_institution_approved',
      'licence_confirmed_or_not_applicable', 'display_consent_obtained'
    ]
    else array[]::text[]
  end;
$$;

create or replace function public.explore_verification_require_checklist(p_path text, p_checklist jsonb)
returns void
language plpgsql
immutable
as $$
declare
  k text;
  missing text[] := array[]::text[];
begin
  foreach k in array public.explore_verification_checklist_keys(p_path) loop
    if coalesce(p_checklist ->> k, 'false') <> 'true' then
      missing := missing || k;
    end if;
  end loop;
  if cardinality(missing) > 0 then
    raise exception 'Complete every checklist item first: %', array_to_string(missing, ', ');
  end if;
end;
$$;

-- Professional approvals need at least one independent confirmation source.
create or replace function public.explore_verification_require_sources(p_sources jsonb)
returns void
language plpgsql
immutable
as $$
declare
  item jsonb;
  independent integer := 0;
begin
  if jsonb_typeof(coalesce(p_sources, 'null'::jsonb)) <> 'array' then
    raise exception 'Record how the institution and position were confirmed.';
  end if;
  for item in select * from jsonb_array_elements(p_sources) loop
    if (item ->> 'method') not in (
      'institutional_email', 'official_directory', 'official_website', 'institution_confirmation',
      'licence_registry', 'business_registry', 'other'
    ) or char_length(btrim(coalesce(item ->> 'detail', ''))) < 5 then
      raise exception 'Each confirmation source needs a method and a short description.';
    end if;
    if item ->> 'method' <> 'other' then
      independent := independent + 1;
    end if;
  end loop;
  if independent = 0 then
    raise exception 'Documents alone are not enough: record at least one independent confirmation.';
  end if;
end;
$$;

create or replace function public.explore_verification_lock_user(p_user uuid)
returns void
language sql
security definer
set search_path = public
as $$
  select pg_advisory_xact_lock(hashtextextended('explore_verification:' || p_user::text, 0));
$$;

create or replace function public.explore_verification_first_name(p_user uuid)
returns text
language sql
stable
security definer
set search_path = public, auth
as $$
  select coalesce(
    nullif(split_part(btrim(coalesce(
      (select profile.display_name from public.explore_profiles profile where profile.user_id = p_user),
      (select users.raw_user_meta_data ->> 'first_name' from auth.users users where users.id = p_user),
      ''
    )), ' ', 1), ''),
    'there'
  );
$$;

-- ---------------------------------------------------------------------------
-- Executors (internal; called after every check has passed)
-- ---------------------------------------------------------------------------

create or replace function public.explore_verification_execute_approval(
  p_application_id uuid,
  p_checklist jsonb,
  p_sources jsonb,
  p_user_reason text,
  p_internal_note text,
  p_second_reviewer uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.explore_verification_applications%rowtype;
  cfg jsonb := public.explore_verification_config();
  v_actor uuid := auth.uid();
  v_assurance text := 'A2';
  v_affiliation uuid;
  v_credential uuid;
  v_expires timestamptz;
  v_superseded uuid;
begin
  select * into v from public.explore_verification_applications where id = p_application_id for update;
  perform public.explore_verification_lock_user(v.user_id);
  if v.status not in ('submitted', 'under_review', 'resubmitted') then
    raise exception 'This application is no longer waiting for a decision.';
  end if;

  if v.kind = 'standard' then
    -- A document-verified badge replaces an account-authenticity or legacy one.
    update public.explore_verification_credentials set
      status = 'removed', status_reason = 'Replaced by identity-document verification.',
      status_changed_at = now(), status_changed_by = v_actor, updated_at = now()
    where user_id = v.user_id and kind = 'standard' and status in ('active', 'suspended')
    returning id into v_superseded;

    insert into public.explore_verification_credentials (
      user_id, kind, status, source, assurance_level, application_id, granted_by
    ) values (
      v.user_id, 'standard', 'active', v.source, 'A2', v.id, v_actor
    ) returning id into v_credential;
  else
    if v.reuse_credential_id is not null then
      select assurance_level into v_assurance from public.explore_verification_credentials where id = v.reuse_credential_id;
      v_assurance := coalesce(v_assurance, 'A2');
    end if;
    v_expires := now() + make_interval(months => (cfg ->> 'professionalValidityMonths')::int);

    insert into public.explore_professional_affiliations (
      user_id, sector, profession, official_position, display_position, official_institution,
      display_institution, country_iso, institutional_email, institutional_website,
      application_id, show_on_posts, public_consent_at
    ) values (
      v.user_id, v.sector, v.profession, v.official_position, v.display_position, v.official_institution,
      v.display_institution, coalesce(nullif(v.institution_country_iso, ''), v.country_iso),
      v.institutional_email, v.institutional_website, v.id, true, v.public_display_consent_at
    ) returning id into v_affiliation;

    insert into public.explore_verification_credentials (
      user_id, kind, sector, status, source, assurance_level, application_id, affiliation_id,
      granted_by, expires_at
    ) values (
      v.user_id, 'professional', v.sector, 'active', v.source, v_assurance, v.id, v_affiliation,
      v_actor, v_expires
    ) returning id into v_credential;

    update public.explore_professional_affiliations set credential_id = v_credential where id = v_affiliation;
  end if;

  update public.explore_verification_applications set
    status = 'approved', decided_at = now(), decided_by = v_actor,
    decision_reason = coalesce(nullif(btrim(p_user_reason), ''), 'Approved.'),
    pending_approval_id = null, updated_at = now()
  where id = v.id;

  -- Identity evidence is kept for the retention period; professional evidence
  -- for the credential's life plus the retention period.
  update public.explore_verification_evidence set purge_after = case
      when evidence_class = 'identity'
        then now() + make_interval(days => (cfg ->> 'identityEvidenceRetentionDays')::int)
      else coalesce(v_expires, now()) + make_interval(days => (cfg ->> 'professionalEvidenceRetentionDays')::int)
    end
  where application_id = v.id and status = 'active';

  insert into public.explore_verification_reviews (
    application_id, reviewer_id, decision, checklist, confirmation_sources, user_reason, internal_note
  ) values (
    v.id, v_actor, case when p_second_reviewer is null then 'approve' else 'second_approved' end,
    coalesce(p_checklist, '{}'::jsonb), coalesce(p_sources, '[]'::jsonb),
    coalesce(p_user_reason, ''), coalesce(p_internal_note, '')
  );

  perform public.explore_verification_refresh_public(v.user_id);
  perform public.explore_verification_log(v.user_id, 'officer', 'application_approved', v.id, v_credential, v.invitation_id);
  perform public.explore_verification_notify(
    v.user_id, 'verification_approved',
    case when v.kind = 'standard' then 'You''re verified' else 'Professional verification approved' end,
    case when v.kind = 'standard'
      then 'Hello ' || public.explore_verification_first_name(v.user_id) || ', your verification badge is now active.'
      else 'Your verified position and institution now show on your posts. You can hide them in Professional Identity.'
    end,
    'verification-approved:' || v_credential,
    jsonb_build_object('applicationId', v.id, 'credentialId', v_credential, 'kind', v.kind, 'sector', v.sector),
    'floating'
  );
  if v.invitation_id is not null then
    insert into public.explore_verification_invitation_events (invitation_id, event, actor_user_id)
    values (v.invitation_id, 'verification_approved', v_actor);
  end if;
  perform public.admin_log_action(
    'explore_verification.approved', 'explore', 'explore_verification_application', v.id, null,
    coalesce(p_user_reason, ''), jsonb_build_object('status', v.status),
    jsonb_build_object('status', 'approved', 'credentialId', v_credential, 'kind', v.kind, 'sector', v.sector,
      'superseded', v_superseded),
    jsonb_build_object('reference', v.reference, 'source', v.source, 'secondReviewer', p_second_reviewer)
  );
  return v_credential;
end;
$$;

create or replace function public.explore_verification_execute_direct_grant(p_decision_id uuid, p_second_reviewer uuid default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  d public.explore_verification_direct_decisions%rowtype;
  v_credential uuid;
begin
  select * into d from public.explore_verification_direct_decisions where id = p_decision_id for update;
  perform public.explore_verification_lock_user(d.user_id);
  if d.status not in ('granted', 'pending_second_approval') or d.credential_id is not null then
    raise exception 'This decision has already been completed.';
  end if;
  if exists (select 1 from public.explore_verification_credentials
             where user_id = d.user_id and status in ('active', 'suspended')) then
    raise exception 'This account already has an active or suspended badge.';
  end if;

  insert into public.explore_verification_credentials (
    user_id, kind, status, source, assurance_level, direct_decision_id, granted_by
  ) values (
    d.user_id, 'standard', 'active', 'admin_direct', 'A1', d.id, d.decided_by
  ) returning id into v_credential;

  update public.explore_verification_direct_decisions set
    status = 'granted', credential_id = v_credential, decided_at = now(),
    second_reviewer = p_second_reviewer
  where id = d.id;

  perform public.explore_verification_refresh_public(d.user_id);
  perform public.explore_verification_log(d.user_id, 'officer', 'direct_verification_granted', null, v_credential);
  perform public.explore_verification_notify(
    d.user_id, 'verification_direct_granted', 'Congratulations! You''re officially verified',
    'Hello ' || public.explore_verification_first_name(d.user_id)
      || ', KunThai has independently confirmed the authenticity of your account. Your official verification badge is now active.',
    'verification-direct:' || v_credential,
    jsonb_build_object('credentialId', v_credential, 'kind', 'standard', 'celebrate', true),
    'floating'
  );
  perform public.admin_log_action(
    'explore_verification.direct_granted', 'explore', 'explore_verification_credential', v_credential, null,
    d.reason_code || case when d.reason_text <> '' then ': ' || d.reason_text else '' end,
    null, jsonb_build_object('credentialId', v_credential, 'userId', d.user_id),
    jsonb_build_object('decisionId', d.id, 'secondReviewer', p_second_reviewer)
  );
  return v_credential;
end;
$$;

create or replace function public.explore_verification_execute_revoke(p_credential_id uuid, p_reason text, p_second_reviewer uuid default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.explore_verification_credentials%rowtype;
begin
  select * into c from public.explore_verification_credentials where id = p_credential_id for update;
  if c.status not in ('active', 'suspended') then
    raise exception 'This badge is no longer active.';
  end if;
  update public.explore_verification_credentials set
    status = 'revoked', status_reason = p_reason, status_changed_at = now(),
    status_changed_by = auth.uid(), pending_approval_id = null, updated_at = now()
  where id = c.id;
  if c.affiliation_id is not null then
    update public.explore_professional_affiliations set is_primary = false, updated_at = now() where id = c.affiliation_id;
  end if;
  perform public.explore_verification_refresh_public(c.user_id);
  perform public.explore_verification_log(c.user_id, 'officer', 'credential_revoked', null, c.id, null, null, p_reason);
  perform public.explore_verification_notify(
    c.user_id, 'verification_revoked', 'Verification removed', p_reason || ' You can appeal this decision.',
    'verification-revoked:' || c.id, jsonb_build_object('credentialId', c.id)
  );
  perform public.admin_log_action(
    'explore_verification.revoked', 'explore', 'explore_verification_credential', c.id, null, p_reason,
    jsonb_build_object('status', c.status), jsonb_build_object('status', 'revoked'),
    jsonb_build_object('userId', c.user_id, 'secondReviewer', p_second_reviewer)
  );
end;
$$;

-- Opens a second-officer approval (admin_approvals without a case).
create or replace function public.explore_verification_request_approval(p_action text, p_payload jsonb, p_note text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  insert into public.admin_approvals (case_id, action_type, requested_by, status, request_note, payload)
  values (null, 'explore_verification:' || p_action, auth.uid(), 'pending', coalesce(p_note, ''), coalesce(p_payload, '{}'::jsonb))
  returning id into v_id;
  perform public.admin_log_action(
    'explore_verification.approval_requested', 'explore', 'admin_approval', v_id, null, coalesce(p_note, ''),
    null, jsonb_build_object('action', p_action), coalesce(p_payload, '{}'::jsonb)
  );
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Officer reads
-- ---------------------------------------------------------------------------

create or replace function public.admin_explore_verification_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.explore_verification_require('explore_verification.view');
  return jsonb_build_object(
    'applications', (
      select jsonb_build_object(
        'total', count(*) filter (where status <> 'draft'),
        'pending', count(*) filter (where status in ('submitted', 'resubmitted')),
        'underReview', count(*) filter (where status = 'under_review'),
        'infoRequested', count(*) filter (where status = 'info_requested'),
        'approved', count(*) filter (where status = 'approved'),
        'rejected', count(*) filter (where status = 'rejected'),
        'withdrawn', count(*) filter (where status = 'withdrawn'),
        'awaitingSecondApproval', count(*) filter (where pending_approval_id is not null and status not in ('approved', 'rejected', 'withdrawn')),
        'bySector', jsonb_build_object(
          'standard', count(*) filter (where kind = 'standard' and status <> 'draft'),
          'government', count(*) filter (where sector = 'government' and status <> 'draft'),
          'private', count(*) filter (where sector = 'private' and status <> 'draft'),
          'business', count(*) filter (where sector = 'business' and status <> 'draft'),
          'ngo', count(*) filter (where sector = 'ngo' and status <> 'draft')
        )
      ) from public.explore_verification_applications
    ),
    'credentials', (
      select jsonb_build_object(
        'active', count(*) filter (where status = 'active'),
        'directlyVerified', count(*) filter (where source = 'admin_direct' and status = 'active'),
        'legacyToReconfirm', count(*) filter (where source = 'legacy' and status = 'active'),
        'suspended', count(*) filter (where status = 'suspended'),
        'revoked', count(*) filter (where status = 'revoked'),
        'expired', count(*) filter (where status = 'expired'),
        'renewalsDue30Days', count(*) filter (where status = 'active' and expires_at <= now() + interval '30 days'),
        'bySector', jsonb_build_object(
          'standard', count(*) filter (where kind = 'standard' and status = 'active'),
          'government', count(*) filter (where sector = 'government' and status = 'active'),
          'private', count(*) filter (where sector = 'private' and status = 'active'),
          'business', count(*) filter (where sector = 'business' and status = 'active'),
          'ngo', count(*) filter (where sector = 'ngo' and status = 'active')
        )
      ) from public.explore_verification_credentials
    ),
    'invitations', (
      select jsonb_build_object(
        'sent', count(*),
        'active', count(*) filter (where status = 'active' and expires_at > now()),
        'accepted', count(*) filter (where status = 'accepted'),
        'declined', count(*) filter (where status = 'declined'),
        'expired', count(*) filter (where status = 'expired' or (status = 'active' and expires_at <= now())),
        'cancelled', count(*) filter (where status = 'cancelled'),
        'convertedToApplication', count(*) filter (where application_id is not null),
        'convertedToVerified', count(*) filter (where exists (
          select 1 from public.explore_verification_applications application
          where application.id = invitation.application_id and application.status = 'approved'))
      ) from public.explore_verification_invitations invitation
    ),
    'openAppeals', (select count(*) from public.explore_verification_appeals where status = 'open')
  );
end;
$$;

create or replace function public.admin_explore_verification_list(
  p_search text default null,
  p_kinds text[] default '{}',
  p_sectors text[] default '{}',
  p_statuses text[] default '{}',
  p_sources text[] default '{}',
  p_country text default null,
  p_assigned uuid default null,
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_sort text default 'oldest',
  p_limit integer default 25,
  p_offset integer default 0
)
returns table (
  id uuid,
  reference text,
  user_id uuid,
  display_name text,
  username text,
  public_user_id text,
  kind text,
  sector text,
  status text,
  source text,
  country_iso text,
  official_position text,
  official_institution text,
  display_position text,
  display_institution text,
  assigned_to uuid,
  review_round integer,
  submitted_at timestamptz,
  updated_at timestamptz,
  awaiting_second_approval boolean,
  total_count bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_pattern text := public.admin_like_pattern(p_search);
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 200);
begin
  perform public.explore_verification_require('explore_verification.view');
  return query
  select application.id, application.reference, application.user_id,
    coalesce(profile.display_name, ''), coalesce(profile.username, ''),
    public.kunthai_public_user_id_from_uuid(application.user_id),
    application.kind, application.sector, application.status, application.source,
    coalesce(nullif(application.institution_country_iso, ''), application.country_iso),
    application.official_position, application.official_institution,
    application.display_position, application.display_institution,
    application.assigned_to, application.review_round, application.submitted_at, application.updated_at,
    application.pending_approval_id is not null and exists (
      select 1 from public.admin_approvals approval where approval.id = application.pending_approval_id and approval.status = 'pending'),
    count(*) over ()
  from public.explore_verification_applications application
  left join public.explore_profiles profile on profile.user_id = application.user_id
  where application.status <> 'draft'
    and (cardinality(coalesce(p_kinds, '{}')) = 0 or application.kind = any(p_kinds))
    and (cardinality(coalesce(p_sectors, '{}')) = 0 or application.sector = any(p_sectors))
    and (cardinality(coalesce(p_statuses, '{}')) = 0 or application.status = any(p_statuses))
    and (cardinality(coalesce(p_sources, '{}')) = 0 or application.source = any(p_sources))
    and (p_country is null or upper(p_country) in (application.country_iso, application.institution_country_iso))
    and (p_assigned is null or application.assigned_to = p_assigned)
    and (p_from is null or application.submitted_at >= p_from)
    and (p_to is null or application.submitted_at < p_to)
    and (v_pattern is null
      or lower(application.reference) like v_pattern
      or lower(application.legal_name) like v_pattern
      or lower(coalesce(profile.display_name, '')) like v_pattern
      or lower(coalesce(profile.username, '')) like v_pattern
      or lower(public.kunthai_public_user_id_from_uuid(application.user_id)) like v_pattern
      or lower(application.official_institution) like v_pattern
      or lower(application.display_institution) like v_pattern
      or lower(application.official_position) like v_pattern)
  order by
    case when p_sort = 'newest' then application.submitted_at end desc nulls last,
    case when p_sort <> 'newest' then application.submitted_at end asc nulls last,
    application.id
  limit v_limit offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

create or replace function public.admin_explore_verification_get(p_application_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v public.explore_verification_applications%rowtype;
  v_identity boolean;
  v_professional boolean;
begin
  perform public.explore_verification_require('explore_verification.view');
  select * into v from public.explore_verification_applications where id = p_application_id and status <> 'draft';
  if v.id is null then
    raise exception 'This application was not found.';
  end if;
  v_identity := public.admin_has_permission('explore_verification.review_identity', 'explore');
  v_professional := public.admin_has_permission('explore_verification.review_professional', 'explore');

  return jsonb_build_object(
    'application', to_jsonb(v),
    'account', (
      select jsonb_build_object(
        'userId', users.id,
        'publicUserId', public.kunthai_public_user_id_from_uuid(users.id),
        'displayName', coalesce(profile.display_name, ''),
        'username', coalesce(profile.username, ''),
        'avatarUrl', coalesce(profile.avatar_url, ''),
        'createdAt', users.created_at,
        'emailConfirmed', users.email_confirmed_at is not null,
        'phoneConfirmed', users.phone_confirmed_at is not null,
        'accountCountry', coalesce(users.raw_user_meta_data ->> 'country', ''),
        'deactivated', profile.deactivated_at is not null
      )
      from auth.users users
      left join public.explore_profiles profile on profile.user_id = users.id
      where users.id = v.user_id
    ),
    'evidence', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', evidence.id, 'kind', evidence.kind, 'evidenceClass', evidence.evidence_class,
        'mimeType', evidence.mime_type, 'sizeBytes', evidence.size_bytes, 'sha256', evidence.sha256,
        'createdAt', evidence.created_at, 'status', evidence.status,
        'canOpen', case when evidence.evidence_class = 'identity' then v_identity else v_professional end,
        'storagePath', case
          when evidence.status = 'active'
           and (case when evidence.evidence_class = 'identity' then v_identity else v_professional end)
          then evidence.storage_path else null end
      ) order by evidence.created_at)
      from public.explore_verification_evidence evidence
      where evidence.application_id = v.id and evidence.status <> 'removed'
    ), '[]'::jsonb),
    'reviews', coalesce((
      select jsonb_agg(to_jsonb(review) order by review.created_at)
      from public.explore_verification_reviews review where review.application_id = v.id
    ), '[]'::jsonb),
    'pendingApproval', (
      select to_jsonb(approval) from public.admin_approvals approval
      where approval.id = v.pending_approval_id and approval.status = 'pending'
    ),
    'reusedCredential', (
      select to_jsonb(credential) from public.explore_verification_credentials credential where credential.id = v.reuse_credential_id
    ),
    'otherApplications', coalesce((
      select jsonb_agg(jsonb_build_object('id', other.id, 'reference', other.reference, 'kind', other.kind,
        'sector', other.sector, 'status', other.status, 'submittedAt', other.submitted_at,
        'decidedAt', other.decided_at, 'decisionReason', other.decision_reason) order by other.created_at desc)
      from public.explore_verification_applications other
      where other.user_id = v.user_id and other.id <> v.id and other.status <> 'draft'
    ), '[]'::jsonb),
    'credentials', coalesce((
      select jsonb_agg(to_jsonb(credential) order by credential.granted_at desc)
      from public.explore_verification_credentials credential where credential.user_id = v.user_id
    ), '[]'::jsonb),
    'affiliations', coalesce((
      select jsonb_agg(to_jsonb(affiliation) order by affiliation.created_at desc)
      from public.explore_professional_affiliations affiliation where affiliation.user_id = v.user_id
    ), '[]'::jsonb),
    'invitations', coalesce((
      select jsonb_agg(to_jsonb(invitation) - 'token_hash' order by invitation.created_at desc)
      from public.explore_verification_invitations invitation where invitation.recipient_user_id = v.user_id
    ), '[]'::jsonb),
    'directDecisions', coalesce((
      select jsonb_agg(to_jsonb(decision) order by decision.created_at desc)
      from public.explore_verification_direct_decisions decision where decision.user_id = v.user_id
    ), '[]'::jsonb),
    'appeals', coalesce((
      select jsonb_agg(to_jsonb(appeal) order by appeal.created_at desc)
      from public.explore_verification_appeals appeal where appeal.user_id = v.user_id
    ), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(to_jsonb(history) order by history.created_at desc)
      from (select * from public.explore_verification_history where user_id = v.user_id order by created_at desc limit 200) history
    ), '[]'::jsonb),
    'restrictions', coalesce((
      select jsonb_agg(jsonb_build_object('status', control.status, 'reason', control.reason, 'expiresAt', control.expires_at))
      from public.platform_account_controls control where control.user_id = v.user_id
    ), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Officer actions on applications
-- ---------------------------------------------------------------------------

create or replace function public.admin_explore_verification_assign(p_application_id uuid, p_assignee uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := public.explore_verification_require('explore_verification.decide');
  v_assignee uuid := coalesce(p_assignee, v_actor);
  v public.explore_verification_applications%rowtype;
begin
  select * into v from public.explore_verification_applications where id = p_application_id for update;
  if v.id is null or v.status not in ('submitted', 'under_review', 'info_requested', 'resubmitted') then
    raise exception 'This application is not open for review.';
  end if;
  if v.user_id = v_assignee then
    raise exception 'Nobody can review their own application.';
  end if;
  if not public.admin_has_permission('explore_verification.decide', 'explore', v_assignee) then
    raise exception 'That officer cannot review Explore verification.';
  end if;
  update public.explore_verification_applications set
    assigned_to = v_assignee, assigned_at = now(),
    status = case when status in ('submitted', 'resubmitted') then 'under_review' else status end,
    updated_at = now()
  where id = v.id;
  insert into public.explore_verification_reviews (application_id, reviewer_id, decision, internal_note)
  values (v.id, v_actor, 'assign', 'Assigned to ' || v_assignee::text);
  perform public.admin_log_action('explore_verification.assigned', 'explore', 'explore_verification_application', v.id, null, '',
    jsonb_build_object('assignedTo', v.assigned_to), jsonb_build_object('assignedTo', v_assignee), '{}'::jsonb);
  return public.admin_explore_verification_get(v.id);
end;
$$;

-- p_decision: approve | reject | request_info | suggest_correction
create or replace function public.admin_explore_verification_decide(
  p_application_id uuid,
  p_decision text,
  p_checklist jsonb default '{}'::jsonb,
  p_sources jsonb default '[]'::jsonb,
  p_user_reason text default '',
  p_internal_note text default '',
  p_info_items jsonb default '[]'::jsonb,
  p_display_position text default null,
  p_display_institution text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := public.explore_verification_require('explore_verification.decide');
  v public.explore_verification_applications%rowtype;
  cfg jsonb := public.explore_verification_config();
  v_reason text := left(btrim(coalesce(p_user_reason, '')), 1000);
  v_note text := left(btrim(coalesce(p_internal_note, '')), 4000);
  v_approval uuid;
  v_credential uuid;
begin
  select * into v from public.explore_verification_applications where id = p_application_id for update;
  if v.id is null or v.status not in ('submitted', 'under_review', 'resubmitted') then
    raise exception 'This application is not waiting for a decision.';
  end if;
  if v.user_id = v_actor then
    raise exception 'Nobody can review their own application.';
  end if;
  if v.pending_approval_id is not null and exists (
    select 1 from public.admin_approvals where id = v.pending_approval_id and status = 'pending'
  ) then
    raise exception 'This application is waiting for a second officer.';
  end if;

  if p_decision = 'request_info' then
    if jsonb_typeof(coalesce(p_info_items, 'null'::jsonb)) <> 'array' or jsonb_array_length(p_info_items) = 0 then
      raise exception 'Choose what the applicant needs to provide.';
    end if;
    if char_length(v_reason) < 5 then
      raise exception 'Tell the applicant what is missing.';
    end if;
    update public.explore_verification_applications set
      status = 'info_requested', info_request = jsonb_build_object('items', p_info_items, 'note', v_reason),
      info_requested_at = now(), review_round = review_round + 1, updated_at = now()
    where id = v.id;
    insert into public.explore_verification_reviews (application_id, reviewer_id, decision, user_reason, internal_note)
    values (v.id, v_actor, 'request_info', v_reason, v_note);
    perform public.explore_verification_log(v.user_id, 'officer', 'information_requested', v.id, null, null, null, v_reason);
    perform public.explore_verification_notify(v.user_id, 'verification_information_requested', 'More information needed',
      v_reason, 'verification-info:' || v.id || ':' || (v.review_round + 1), jsonb_build_object('applicationId', v.id));
    perform public.admin_log_action('explore_verification.information_requested', 'explore', 'explore_verification_application',
      v.id, null, v_reason, jsonb_build_object('status', v.status), jsonb_build_object('status', 'info_requested'),
      jsonb_build_object('items', p_info_items));

  elsif p_decision = 'suggest_correction' then
    if v.kind <> 'professional' then
      raise exception 'Display corrections apply to professional applications only.';
    end if;
    perform public.explore_verification_check_display(
      coalesce(p_display_position, v.display_position), coalesce(p_display_institution, v.display_institution));
    update public.explore_verification_applications set
      suggested_display_position = btrim(coalesce(p_display_position, v.display_position)),
      suggested_display_institution = btrim(coalesce(p_display_institution, v.display_institution)),
      correction_status = 'proposed', updated_at = now()
    where id = v.id;
    insert into public.explore_verification_reviews (application_id, reviewer_id, decision, user_reason, internal_note)
    values (v.id, v_actor, 'suggest_correction', v_reason, v_note);
    perform public.explore_verification_log(v.user_id, 'officer', 'display_correction_proposed', v.id, null, null, null, v_reason);
    perform public.explore_verification_notify(v.user_id, 'verification_display_correction', 'Check your verified title',
      'A verification officer suggested a shorter or more accurate title for your posts. Review it in Account Verification.',
      'verification-correction:' || v.id || ':' || v.review_round, jsonb_build_object('applicationId', v.id));

  elsif p_decision = 'reject' then
    if char_length(v_reason) < 5 then
      raise exception 'Give the applicant a reason.';
    end if;
    update public.explore_verification_applications set
      status = 'rejected', decided_at = now(), decided_by = v_actor, decision_reason = v_reason, updated_at = now()
    where id = v.id;
    update public.explore_verification_evidence
    set purge_after = now() + make_interval(days => (cfg ->> 'identityEvidenceRetentionDays')::int)
    where application_id = v.id and status = 'active';
    insert into public.explore_verification_reviews (application_id, reviewer_id, decision, checklist, user_reason, internal_note)
    values (v.id, v_actor, 'reject', coalesce(p_checklist, '{}'::jsonb), v_reason, v_note);
    perform public.explore_verification_log(v.user_id, 'officer', 'application_rejected', v.id, null, v.invitation_id, null, v_reason);
    perform public.explore_verification_notify(v.user_id, 'verification_rejected', 'Verification not approved',
      v_reason || ' You can appeal or apply again.', 'verification-rejected:' || v.id, jsonb_build_object('applicationId', v.id));
    if v.invitation_id is not null then
      insert into public.explore_verification_invitation_events (invitation_id, event, actor_user_id)
      values (v.invitation_id, 'verification_rejected', v_actor);
    end if;
    perform public.admin_log_action('explore_verification.rejected', 'explore', 'explore_verification_application', v.id, null,
      v_reason, jsonb_build_object('status', v.status), jsonb_build_object('status', 'rejected'), jsonb_build_object('reference', v.reference));

  elsif p_decision = 'approve' then
    if v.kind = 'standard' then
      perform public.explore_verification_require_checklist('standard', p_checklist);
    else
      perform public.explore_verification_require_checklist('professional', p_checklist);
      perform public.explore_verification_require_sources(p_sources);
      perform public.explore_verification_check_display(v.display_position, v.display_institution);
      if v.public_display_consent_at is null then
        raise exception 'The applicant has not agreed to show these credentials publicly.';
      end if;
      if v.correction_status = 'proposed' then
        raise exception 'Wait for the applicant to answer the display correction.';
      end if;
    end if;

    if v.kind = 'professional' and v.sector = 'government' then
      v_approval := public.explore_verification_request_approval('approve_application',
        jsonb_build_object('applicationId', v.id, 'checklist', p_checklist, 'sources', p_sources,
          'userReason', v_reason, 'internalNote', v_note), v_note);
      update public.explore_verification_applications set pending_approval_id = v_approval, updated_at = now() where id = v.id;
      insert into public.explore_verification_reviews (application_id, reviewer_id, decision, checklist, confirmation_sources, user_reason, internal_note)
      values (v.id, v_actor, 'approval_requested', coalesce(p_checklist, '{}'::jsonb), coalesce(p_sources, '[]'::jsonb), v_reason, v_note);
      return jsonb_build_object('status', 'pending_second_approval', 'approvalId', v_approval);
    end if;

    v_credential := public.explore_verification_execute_approval(v.id, p_checklist, p_sources, v_reason, v_note);
    return jsonb_build_object('status', 'approved', 'credentialId', v_credential);
  else
    raise exception 'Unknown decision.';
  end if;

  return jsonb_build_object('status', (select status from public.explore_verification_applications where id = v.id));
end;
$$;

-- ---------------------------------------------------------------------------
-- Direct standard verification
-- ---------------------------------------------------------------------------

create or replace function public.admin_explore_verification_grant_direct(
  p_user_id uuid,
  p_reason_code text,
  p_reason_text text,
  p_evidence jsonb,
  p_checklist jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_actor uuid := public.explore_verification_require('explore_verification.direct_grant');
  v_reason text := left(btrim(coalesce(p_reason_text, '')), 1000);
  v_links integer := 0;
  v_notes text := '';
  v_decision uuid;
  v_approval uuid;
  v_credential uuid;
begin
  if p_user_id is null or not exists (select 1 from auth.users where id = p_user_id) then
    raise exception 'Choose an existing KunThai account.';
  end if;
  if p_user_id = v_actor then
    raise exception 'Nobody can verify their own account.';
  end if;
  if p_reason_code not in ('public_figure', 'content_creator', 'authentic_account', 'impersonation_protection', 'other') then
    raise exception 'Choose the reason for verification.';
  end if;
  if p_reason_code = 'other' and char_length(v_reason) < 10 then
    raise exception 'Explain the reason in a sentence.';
  end if;
  if jsonb_typeof(coalesce(p_evidence -> 'links', '[]'::jsonb)) = 'array' then
    v_links := jsonb_array_length(coalesce(p_evidence -> 'links', '[]'::jsonb));
  end if;
  v_notes := btrim(coalesce(p_evidence ->> 'notes', ''));
  if v_links = 0 and char_length(v_notes) < 20 then
    raise exception 'Record the evidence: at least one link or a short description.';
  end if;
  perform public.explore_verification_require_checklist('direct', p_checklist);

  perform public.explore_verification_lock_user(p_user_id);
  if exists (select 1 from public.explore_verification_credentials
             where user_id = p_user_id and kind = 'standard' and status in ('active', 'suspended')) then
    raise exception 'This account already has standard verification.';
  end if;
  if exists (select 1 from public.explore_verification_credentials
             where user_id = p_user_id and kind = 'professional' and status in ('active', 'suspended')) then
    raise exception 'This account has a professional badge; direct verification would not change it.';
  end if;
  if exists (select 1 from public.explore_verification_direct_decisions
             where user_id = p_user_id and status = 'pending_second_approval') then
    raise exception 'A direct verification for this account is already waiting for a second officer.';
  end if;

  insert into public.explore_verification_direct_decisions (
    user_id, decided_by, reason_code, reason_text, evidence, checklist, status
  ) values (
    p_user_id, v_actor, p_reason_code, v_reason, coalesce(p_evidence, '{}'::jsonb), coalesce(p_checklist, '{}'::jsonb),
    case when p_reason_code = 'public_figure' then 'pending_second_approval' else 'granted' end
  ) returning id into v_decision;

  if p_reason_code = 'public_figure' then
    v_approval := public.explore_verification_request_approval('direct_grant',
      jsonb_build_object('decisionId', v_decision, 'userId', p_user_id), v_reason);
    update public.explore_verification_direct_decisions set approval_id = v_approval where id = v_decision;
    return jsonb_build_object('status', 'pending_second_approval', 'decisionId', v_decision, 'approvalId', v_approval);
  end if;

  v_credential := public.explore_verification_execute_direct_grant(v_decision);
  return jsonb_build_object('status', 'granted', 'decisionId', v_decision, 'credentialId', v_credential);
end;
$$;

-- ---------------------------------------------------------------------------
-- Credential status: suspend, reinstate, revoke, request reverification
-- ---------------------------------------------------------------------------

create or replace function public.admin_explore_verification_set_credential_status(
  p_credential_id uuid,
  p_action text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid;
  v_reason text := left(btrim(coalesce(p_reason, '')), 1000);
  c public.explore_verification_credentials%rowtype;
  v_approval uuid;
begin
  v_actor := public.explore_verification_require(case p_action
    when 'suspend' then 'explore_verification.suspend'
    when 'reinstate' then 'explore_verification.suspend'
    when 'revoke' then 'explore_verification.revoke'
    when 'request_reverification' then 'explore_verification.decide'
    else 'explore_verification.settings' end);
  if p_action not in ('suspend', 'reinstate', 'revoke', 'request_reverification') then
    raise exception 'Unknown action.';
  end if;
  if char_length(v_reason) < 5 then
    raise exception 'Give a reason.';
  end if;

  select * into c from public.explore_verification_credentials where id = p_credential_id for update;
  if c.id is null then
    raise exception 'This badge was not found.';
  end if;
  if c.user_id = v_actor then
    raise exception 'Nobody can change their own verification.';
  end if;

  if p_action = 'suspend' then
    if c.status <> 'active' then raise exception 'Only an active badge can be suspended.'; end if;
    update public.explore_verification_credentials set status = 'suspended', status_reason = v_reason,
      status_changed_at = now(), status_changed_by = v_actor, updated_at = now() where id = c.id;
    perform public.explore_verification_notify(c.user_id, 'verification_suspended', 'Verification paused',
      v_reason || ' You can appeal this decision.', 'verification-suspended:' || c.id || ':' || extract(epoch from now())::bigint,
      jsonb_build_object('credentialId', c.id));
  elsif p_action = 'reinstate' then
    if c.status <> 'suspended' then raise exception 'Only a suspended badge can be reinstated.'; end if;
    update public.explore_verification_credentials set
      status = case when expires_at is not null and expires_at <= now() then 'expired' else 'active' end,
      status_reason = v_reason, status_changed_at = now(), status_changed_by = v_actor, updated_at = now()
    where id = c.id;
    perform public.explore_verification_notify(c.user_id, 'verification_reinstated', 'Verification restored', v_reason,
      'verification-reinstated:' || c.id || ':' || extract(epoch from now())::bigint, jsonb_build_object('credentialId', c.id));
  elsif p_action = 'revoke' then
    if c.status not in ('active', 'suspended') then raise exception 'This badge is no longer active.'; end if;
    if c.pending_approval_id is not null and exists (
      select 1 from public.admin_approvals where id = c.pending_approval_id and status = 'pending') then
      raise exception 'A revocation is already waiting for a second officer.';
    end if;
    v_approval := public.explore_verification_request_approval('revoke',
      jsonb_build_object('credentialId', c.id, 'reason', v_reason), v_reason);
    update public.explore_verification_credentials set pending_approval_id = v_approval, updated_at = now() where id = c.id;
    return jsonb_build_object('status', 'pending_second_approval', 'approvalId', v_approval);
  else
    update public.explore_verification_credentials set review_due_at = now() + interval '14 days', updated_at = now()
    where id = c.id;
    perform public.explore_verification_notify(c.user_id, 'verification_reverification', 'Please confirm your verification',
      v_reason, 'verification-reverify:' || c.id || ':' || extract(epoch from now())::bigint, jsonb_build_object('credentialId', c.id));
  end if;

  perform public.explore_verification_refresh_public(c.user_id);
  perform public.explore_verification_log(c.user_id, 'officer', 'credential_' || p_action, null, c.id, null, null, v_reason);
  perform public.admin_log_action('explore_verification.' || p_action, 'explore', 'explore_verification_credential', c.id, null,
    v_reason, jsonb_build_object('status', c.status),
    jsonb_build_object('status', (select status from public.explore_verification_credentials where id = c.id)), '{}'::jsonb);
  return jsonb_build_object('status', (select status from public.explore_verification_credentials where id = c.id));
end;
$$;

-- ---------------------------------------------------------------------------
-- Second-officer approvals
-- ---------------------------------------------------------------------------

create or replace function public.admin_explore_verification_review_approval(p_approval_id uuid, p_approve boolean, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  a public.admin_approvals%rowtype;
  v_actor uuid;
  v_action text;
  v_note text := left(btrim(coalesce(p_note, '')), 1000);
  v_subject uuid;
  v_result jsonb;
begin
  select * into a from public.admin_approvals where id = p_approval_id for update;
  if a.id is null or a.action_type not like 'explore_verification:%' then
    raise exception 'This approval was not found.';
  end if;
  if a.status <> 'pending' then
    raise exception 'This approval has already been answered.';
  end if;
  v_action := substr(a.action_type, length('explore_verification:') + 1);
  v_actor := public.explore_verification_require(case v_action
    when 'approve_application' then 'explore_verification.decide'
    when 'direct_grant' then 'explore_verification.direct_grant'
    when 'revoke' then 'explore_verification.revoke'
    else 'explore_verification.settings' end);
  if a.requested_by = v_actor then
    raise exception 'A different officer must give the second approval.';
  end if;
  if not coalesce(p_approve, false) and char_length(v_note) < 5 then
    raise exception 'Give a reason for declining.';
  end if;

  v_subject := case v_action
    when 'approve_application' then (select user_id from public.explore_verification_applications where id = (a.payload ->> 'applicationId')::uuid)
    when 'direct_grant' then (a.payload ->> 'userId')::uuid
    when 'revoke' then (select user_id from public.explore_verification_credentials where id = (a.payload ->> 'credentialId')::uuid)
  end;
  if v_subject = v_actor then
    raise exception 'Nobody can approve a decision about their own account.';
  end if;

  update public.admin_approvals set
    status = case when p_approve then 'approved' else 'rejected' end,
    reviewed_by = v_actor, review_note = v_note, reviewed_at = now()
  where id = a.id;

  if p_approve then
    if v_action = 'approve_application' then
      v_result := jsonb_build_object('credentialId', public.explore_verification_execute_approval(
        (a.payload ->> 'applicationId')::uuid, a.payload -> 'checklist', a.payload -> 'sources',
        a.payload ->> 'userReason', a.payload ->> 'internalNote', v_actor));
    elsif v_action = 'direct_grant' then
      v_result := jsonb_build_object('credentialId', public.explore_verification_execute_direct_grant(
        (a.payload ->> 'decisionId')::uuid, v_actor));
    elsif v_action = 'revoke' then
      perform public.explore_verification_execute_revoke((a.payload ->> 'credentialId')::uuid, a.payload ->> 'reason', v_actor);
      v_result := jsonb_build_object('credentialId', a.payload ->> 'credentialId');
    end if;
  else
    if v_action = 'approve_application' then
      update public.explore_verification_applications set pending_approval_id = null, updated_at = now()
      where id = (a.payload ->> 'applicationId')::uuid;
      insert into public.explore_verification_reviews (application_id, reviewer_id, decision, internal_note)
      values ((a.payload ->> 'applicationId')::uuid, v_actor, 'second_rejected', v_note);
    elsif v_action = 'direct_grant' then
      update public.explore_verification_direct_decisions set status = 'rejected', decided_at = now(), second_reviewer = v_actor
      where id = (a.payload ->> 'decisionId')::uuid;
    elsif v_action = 'revoke' then
      update public.explore_verification_credentials set pending_approval_id = null, updated_at = now()
      where id = (a.payload ->> 'credentialId')::uuid;
    end if;
    v_result := '{}'::jsonb;
  end if;

  perform public.admin_log_action(
    'explore_verification.second_' || case when p_approve then 'approved' else 'declined' end,
    'explore', 'admin_approval', a.id, null, v_note, jsonb_build_object('status', 'pending'),
    jsonb_build_object('status', case when p_approve then 'approved' else 'rejected' end), jsonb_build_object('action', v_action));
  return jsonb_build_object('status', case when p_approve then 'approved' else 'rejected' end) || v_result;
end;
$$;

create or replace function public.admin_explore_verification_pending_approvals()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.explore_verification_require('explore_verification.view');
  return coalesce((
    select jsonb_agg(to_jsonb(approval) order by approval.created_at)
    from public.admin_approvals approval
    where approval.status = 'pending' and approval.action_type like 'explore_verification:%'
  ), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- Invitations (officer side)
-- ---------------------------------------------------------------------------

create or replace function public.admin_explore_verification_create_invitations(
  p_user_ids uuid[],
  p_kind text,
  p_suggested_sector text default null,
  p_message text default '',
  p_valid_days integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_actor uuid := public.explore_verification_require('explore_verification.invite');
  cfg jsonb := public.explore_verification_config();
  v_days integer := coalesce(p_valid_days, (cfg ->> 'invitationDefaultDays')::int);
  v_sector text := nullif(btrim(coalesce(p_suggested_sector, '')), '');
  v_message text := btrim(regexp_replace(
    regexp_replace(coalesce(p_message, ''), '(https?://|www\.)\S+', '', 'gi'), '[[:cntrl:]]', ' ', 'g'));
  v_batch uuid := gen_random_uuid();
  v_user uuid;
  v_id uuid;
  v_expires timestamptz;
  v_created jsonb := '[]'::jsonb;
  v_skipped jsonb := '[]'::jsonb;
  v_skip text;
begin
  if p_kind not in ('standard', 'professional') then
    raise exception 'Choose standard or professional verification.';
  end if;
  if p_kind = 'standard' then v_sector := null; end if;
  if v_sector is not null and v_sector not in ('government', 'private', 'business', 'ngo') then
    raise exception 'Choose Government, Private, Business, NGO or let the recipient choose.';
  end if;
  if not (cfg -> 'invitationValidityDays') @> to_jsonb(v_days) then
    raise exception 'Choose a validity of % days.', cfg -> 'invitationValidityDays';
  end if;
  if char_length(v_message) > 500 then
    raise exception 'Keep the message under 500 characters.';
  end if;
  if coalesce(cardinality(p_user_ids), 0) = 0 then
    raise exception 'Choose at least one recipient.';
  end if;
  if cardinality(p_user_ids) > (cfg ->> 'invitationBatchMax')::int then
    raise exception 'Invite at most % people at a time.', cfg ->> 'invitationBatchMax';
  end if;
  v_expires := now() + make_interval(days => v_days);

  foreach v_user in array coalesce((select array_agg(distinct u) from unnest(p_user_ids) u where u is not null), '{}'::uuid[]) loop
    v_skip := case
      when v_user = v_actor then 'self'
      when not exists (select 1 from auth.users where id = v_user) then 'not_found'
      when p_kind = 'standard' and exists (select 1 from public.explore_verification_credentials
        where user_id = v_user and kind = 'standard' and status in ('active', 'suspended')) then 'already_verified'
      when p_kind = 'professional' and exists (select 1 from public.explore_verification_credentials
        where user_id = v_user and kind = 'professional' and status in ('active', 'suspended')
          and (v_sector is null or sector = v_sector)) then 'already_verified'
      when exists (select 1 from public.explore_verification_invitations
        where recipient_user_id = v_user and kind = p_kind and status = 'active' and expires_at > now()) then 'already_invited'
      when exists (select 1 from public.explore_verification_invitations
        where recipient_user_id = v_user and kind = p_kind and status = 'declined'
          and declined_at > now() - make_interval(days => (cfg ->> 'invitationCooldownDays')::int)) then 'recently_declined'
      when exists (select 1 from public.explore_verification_applications
        where user_id = v_user and kind = p_kind
          and status in ('submitted', 'under_review', 'info_requested', 'resubmitted')) then 'application_open'
      else null
    end;
    if v_skip is not null then
      v_skipped := v_skipped || jsonb_build_object('userId', v_user, 'reason', v_skip);
      continue;
    end if;

    -- An expired, still-active row would block the unique index.
    update public.explore_verification_invitations set status = 'expired', updated_at = now()
    where recipient_user_id = v_user and kind = p_kind and status = 'active' and expires_at <= now();

    insert into public.explore_verification_invitations (
      recipient_user_id, kind, suggested_sector, message, expires_at, batch_id, created_by
    ) values (
      v_user, p_kind, v_sector, v_message, v_expires, v_batch, v_actor
    ) returning id into v_id;

    insert into public.explore_verification_invitation_events (invitation_id, event, actor_user_id)
    values (v_id, 'created', v_actor), (v_id, 'sent', v_actor);
    perform public.explore_verification_log(v_user, 'officer', 'invitation_received', null, null, v_id);
    perform public.explore_verification_notify(
      v_user, 'verification_invitation',
      case when p_kind = 'standard' then 'Verification invitation' else 'Professional verification invitation' end,
      'KunThai has invited you to apply for ' || case when p_kind = 'standard' then 'verification.' else 'professional verification.' end,
      'verification-invite:' || v_id || ':1',
      jsonb_build_object('invitationId', v_id, 'kind', p_kind, 'suggestedSector', v_sector, 'expiresAt', v_expires,
        'firstName', public.explore_verification_first_name(v_user)),
      'floating'
    );
    v_created := v_created || jsonb_build_object('userId', v_user, 'invitationId', v_id);
  end loop;

  perform public.admin_log_action('explore_verification.invitations_sent', 'explore', 'explore_verification_invitation_batch',
    v_batch, null, '', null,
    jsonb_build_object('created', jsonb_array_length(v_created), 'skipped', jsonb_array_length(v_skipped)),
    jsonb_build_object('kind', p_kind, 'suggestedSector', v_sector, 'validDays', v_days));
  return jsonb_build_object('batchId', v_batch, 'created', v_created, 'skipped', v_skipped);
end;
$$;

-- p_action: cancel | extend | resend
create or replace function public.admin_explore_verification_manage_invitation(
  p_invitation_id uuid,
  p_action text,
  p_days integer default null,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := public.explore_verification_require('explore_verification.invite');
  cfg jsonb := public.explore_verification_config();
  v public.explore_verification_invitations%rowtype;
begin
  select * into v from public.explore_verification_invitations where id = p_invitation_id for update;
  if v.id is null then
    raise exception 'This invitation was not found.';
  end if;
  if v.status <> 'active' then
    raise exception 'Only an open invitation can be changed.';
  end if;

  if p_action = 'cancel' then
    update public.explore_verification_invitations set status = 'cancelled', cancelled_at = now(),
      cancelled_by = v_actor, updated_at = now() where id = v.id;
    insert into public.explore_verification_invitation_events (invitation_id, event, actor_user_id, metadata)
    values (v.id, 'cancelled', v_actor, jsonb_build_object('reason', left(coalesce(p_reason, ''), 500)));
  elsif p_action = 'extend' then
    if not (cfg -> 'invitationValidityDays') @> to_jsonb(coalesce(p_days, 0)) then
      raise exception 'Choose a validity of % days.', cfg -> 'invitationValidityDays';
    end if;
    update public.explore_verification_invitations
    set expires_at = greatest(expires_at, now()) + make_interval(days => p_days), updated_at = now()
    where id = v.id;
    insert into public.explore_verification_invitation_events (invitation_id, event, actor_user_id, metadata)
    values (v.id, 'extended', v_actor, jsonb_build_object('days', p_days));
  elsif p_action = 'resend' then
    if v.expires_at <= now() then
      raise exception 'This invitation has expired; extend it first.';
    end if;
    if v.last_sent_at > now() - interval '24 hours' then
      raise exception 'An invitation can be resent once a day.';
    end if;
    if v.recipient_user_id is null then
      raise exception 'External invitations are not available yet.';
    end if;
    update public.explore_verification_invitations
    set send_count = send_count + 1, last_sent_at = now(), updated_at = now() where id = v.id;
    insert into public.explore_verification_invitation_events (invitation_id, event, actor_user_id)
    values (v.id, 'resent', v_actor);
    perform public.explore_verification_notify(
      v.recipient_user_id, 'verification_invitation',
      case when v.kind = 'standard' then 'Verification invitation' else 'Professional verification invitation' end,
      'Reminder: KunThai has invited you to apply for verification.',
      'verification-invite:' || v.id || ':' || (v.send_count + 1),
      jsonb_build_object('invitationId', v.id, 'kind', v.kind, 'suggestedSector', v.suggested_sector, 'expiresAt', v.expires_at,
        'firstName', public.explore_verification_first_name(v.recipient_user_id)),
      'floating'
    );
  else
    raise exception 'Unknown action.';
  end if;

  perform public.admin_log_action('explore_verification.invitation_' || p_action, 'explore', 'explore_verification_invitation',
    v.id, null, coalesce(p_reason, ''), null, null, jsonb_build_object('days', p_days));
  return to_jsonb((select invitation from public.explore_verification_invitations invitation where invitation.id = v.id)) - 'token_hash';
end;
$$;

-- ---------------------------------------------------------------------------
-- Appeals
-- ---------------------------------------------------------------------------

create or replace function public.admin_explore_verification_decide_appeal(p_appeal_id uuid, p_uphold boolean, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := public.explore_verification_require('explore_verification.decide');
  v public.explore_verification_appeals%rowtype;
  v_reason text := left(btrim(coalesce(p_reason, '')), 1000);
begin
  select * into v from public.explore_verification_appeals where id = p_appeal_id for update;
  if v.id is null or v.status <> 'open' then
    raise exception 'This appeal is not open.';
  end if;
  if v.user_id = v_actor then
    raise exception 'Nobody can decide their own appeal.';
  end if;
  if v.original_decider = v_actor then
    raise exception 'A different officer from the original decision must decide the appeal.';
  end if;
  if char_length(v_reason) < 5 then
    raise exception 'Give a reason.';
  end if;

  update public.explore_verification_appeals set
    status = case when p_uphold then 'upheld' else 'dismissed' end,
    decided_by = v_actor, decision_reason = v_reason, decided_at = now()
  where id = v.id;

  if p_uphold then
    if v.application_id is not null then
      -- The rejected application goes back for a fresh review.
      update public.explore_verification_applications set
        status = 'under_review', assigned_to = v_actor, assigned_at = now(),
        decided_at = null, decided_by = null, decision_reason = '', updated_at = now()
      where id = v.application_id and status = 'rejected';
      update public.explore_verification_evidence set purge_after = null
      where application_id = v.application_id and status = 'active';
      insert into public.explore_verification_reviews (application_id, reviewer_id, decision, user_reason)
      values (v.application_id, v_actor, 'appeal_upheld', v_reason);
    else
      update public.explore_verification_credentials set
        status = case when expires_at is not null and expires_at <= now() then 'expired' else 'active' end,
        status_reason = 'Restored on appeal.', status_changed_at = now(), status_changed_by = v_actor, updated_at = now()
      where id = v.credential_id and status in ('suspended', 'revoked');
      perform public.explore_verification_refresh_public(v.user_id);
    end if;
  elsif v.application_id is not null then
    insert into public.explore_verification_reviews (application_id, reviewer_id, decision, user_reason)
    values (v.application_id, v_actor, 'appeal_dismissed', v_reason);
  end if;

  perform public.explore_verification_log(v.user_id, 'officer', case when p_uphold then 'appeal_upheld' else 'appeal_dismissed' end,
    v.application_id, v.credential_id, null, v.id, v_reason);
  perform public.explore_verification_notify(v.user_id, 'verification_appeal_decided',
    case when p_uphold then 'Appeal accepted' else 'Appeal not accepted' end, v_reason,
    'verification-appeal-decided:' || v.id, jsonb_build_object('appealId', v.id));
  perform public.admin_log_action('explore_verification.appeal_' || case when p_uphold then 'upheld' else 'dismissed' end,
    'explore', 'explore_verification_appeal', v.id, null, v_reason, null, null, '{}'::jsonb);
  return jsonb_build_object('status', case when p_uphold then 'upheld' else 'dismissed' end);
end;
$$;

-- ---------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------

create or replace function public.admin_explore_verification_update_settings(p_enabled boolean, p_changes jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := public.explore_verification_require('explore_verification.settings');
  v_before jsonb;
  v_after jsonb;
  k text;
  allowed text[] := array[
    'positionWords', 'positionChars', 'institutionWords', 'institutionChars', 'professionalValidityMonths',
    'invitationDefaultDays', 'invitationBatchMax', 'invitationCooldownDays',
    'identityEvidenceRetentionDays', 'professionalEvidenceRetentionDays', 'legacyReconfirmDays'
  ];
begin
  for k in select jsonb_object_keys(coalesce(p_changes, '{}'::jsonb)) loop
    if not k = any(allowed) then
      raise exception 'Unknown setting: %', k;
    end if;
    if jsonb_typeof(p_changes -> k) <> 'number' or (p_changes ->> k)::numeric <> floor((p_changes ->> k)::numeric)
       or (p_changes ->> k)::int < 1 or (p_changes ->> k)::int > 3650 then
      raise exception 'Setting % must be a whole number between 1 and 3650.', k;
    end if;
  end loop;
  if (p_changes ? 'invitationDefaultDays')
     and not ((public.explore_verification_config() -> 'invitationValidityDays') @> (p_changes -> 'invitationDefaultDays')) then
    raise exception 'The default invitation validity must be one of the offered options.';
  end if;

  select configuration into v_before from public.admin_feature_flags where flag_key = 'explore_verification' for update;
  update public.admin_feature_flags set
    configuration = coalesce(configuration, '{}'::jsonb) || coalesce(p_changes, '{}'::jsonb),
    enabled = coalesce(p_enabled, enabled),
    updated_by = v_actor, updated_at = now()
  where flag_key = 'explore_verification'
  returning configuration into v_after;

  perform public.admin_log_action('explore_verification.settings_changed', 'explore', 'admin_feature_flag', null, null, '',
    v_before, v_after, jsonb_build_object('enabled', p_enabled));
  return public.explore_verification_config() || jsonb_build_object('enabled', public.explore_verification_enabled());
end;
$$;

-- ---------------------------------------------------------------------------
-- Daily job: expiry, renewal reminders, invitation expiry
-- ---------------------------------------------------------------------------

create or replace function public.explore_verification_daily_tick()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  cfg jsonb := public.explore_verification_config();
  r record;
  v_days integer;
  v_expired integer := 0;
  v_reminded integer := 0;
  v_invites integer := 0;
begin
  for r in
    update public.explore_verification_credentials set
      status = 'expired', status_reason = 'Renewal is due.', status_changed_at = now(), updated_at = now()
    where status = 'active' and expires_at is not null and expires_at <= now()
    returning id, user_id
  loop
    v_expired := v_expired + 1;
    perform public.explore_verification_refresh_public(r.user_id);
    perform public.explore_verification_log(r.user_id, 'system', 'credential_expired', null, r.id);
    perform public.explore_verification_notify(r.user_id, 'verification_expired', 'Professional verification expired',
      'Your position and institution no longer show on posts. Renew in Account Verification.',
      'verification-expired:' || r.id, jsonb_build_object('credentialId', r.id));
  end loop;

  -- One reminder per window: the smallest window the expiry date falls in.
  for r in
    select credential.id, credential.user_id, credential.expires_at
    from public.explore_verification_credentials credential
    where credential.status = 'active' and credential.expires_at is not null
      and credential.expires_at <= now() + make_interval(days => (
        select max(value::int) from jsonb_array_elements_text(cfg -> 'renewalReminderDays')))
  loop
    select min(value::int) into v_days
    from jsonb_array_elements_text(cfg -> 'renewalReminderDays')
    where r.expires_at <= now() + make_interval(days => value::int);
    if v_days is not null then
      perform public.explore_verification_notify(r.user_id, 'verification_renewal_due', 'Renew your professional verification',
        'Your professional verification expires on ' || to_char(r.expires_at, 'DD Mon YYYY') || '. Renew it to keep your title on posts.',
        'verification-renewal:' || r.id || ':' || v_days, jsonb_build_object('credentialId', r.id, 'daysLeft', v_days));
      v_reminded := v_reminded + 1;
    end if;
  end loop;

  for r in
    update public.explore_verification_invitations set status = 'expired', updated_at = now()
    where status = 'active' and expires_at <= now()
    returning id
  loop
    insert into public.explore_verification_invitation_events (invitation_id, event) values (r.id, 'expired');
    v_invites := v_invites + 1;
  end loop;

  for r in
    select invitation.id, invitation.recipient_user_id, invitation.expires_at
    from public.explore_verification_invitations invitation
    where invitation.status = 'active' and invitation.recipient_user_id is not null
      and invitation.expires_at <= now() + interval '3 days'
  loop
    perform public.explore_verification_notify(r.recipient_user_id, 'verification_invitation_expiring',
      'Your verification invitation expires soon',
      'Accept it before ' || to_char(r.expires_at, 'DD Mon YYYY') || ' to apply.',
      'verification-invite-expiring:' || r.id, jsonb_build_object('invitationId', r.id));
  end loop;

  return jsonb_build_object('expired', v_expired, 'reminders', v_reminded, 'invitationsExpired', v_invites);
end;
$$;

-- Evidence past its retention date, for the storage clean-up job (service role).
create or replace function public.explore_verification_evidence_due_for_purge(p_limit integer default 200)
returns table (id uuid, storage_bucket text, storage_path text)
language sql
stable
security definer
set search_path = public
as $$
  select evidence.id, evidence.storage_bucket, evidence.storage_path
  from public.explore_verification_evidence evidence
  where evidence.status in ('active', 'removed') and evidence.purge_after is not null and evidence.purge_after <= now()
  order by evidence.purge_after
  limit least(greatest(coalesce(p_limit, 200), 1), 1000);
$$;

create or replace function public.explore_verification_mark_evidence_purged(p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  update public.explore_verification_evidence set status = 'purged', purged_at = now()
  where id = any(coalesce(p_ids, '{}'::uuid[])) and status in ('active', 'removed');
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      execute $cron$select cron.unschedule(jobid) from cron.job where jobname = 'kunthai-explore-verification-daily'$cron$;
      execute $cron$select cron.schedule('kunthai-explore-verification-daily', '43 5 * * *', 'select public.explore_verification_daily_tick()')$cron$;
    exception when others then
      raise notice 'explore verification daily job not scheduled: %', sqlerrm;
    end;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.explore_verification_require(text)',
    'public.explore_verification_lock_user(uuid)',
    'public.explore_verification_first_name(uuid)',
    'public.explore_verification_execute_approval(uuid, jsonb, jsonb, text, text, uuid)',
    'public.explore_verification_execute_direct_grant(uuid, uuid)',
    'public.explore_verification_execute_revoke(uuid, text, uuid)',
    'public.explore_verification_request_approval(text, jsonb, text)',
    'public.explore_verification_daily_tick()',
    'public.explore_verification_evidence_due_for_purge(integer)',
    'public.explore_verification_mark_evidence_purged(uuid[])'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
  end loop;

  foreach fn in array array[
    'public.explore_verification_checklist_keys(text)',
    'public.admin_explore_verification_stats()',
    'public.admin_explore_verification_list(text, text[], text[], text[], text[], text, uuid, timestamptz, timestamptz, text, integer, integer)',
    'public.admin_explore_verification_get(uuid)',
    'public.admin_explore_verification_assign(uuid, uuid)',
    'public.admin_explore_verification_decide(uuid, text, jsonb, jsonb, text, text, jsonb, text, text)',
    'public.admin_explore_verification_grant_direct(uuid, text, text, jsonb, jsonb)',
    'public.admin_explore_verification_set_credential_status(uuid, text, text)',
    'public.admin_explore_verification_review_approval(uuid, boolean, text)',
    'public.admin_explore_verification_pending_approvals()',
    'public.admin_explore_verification_create_invitations(uuid[], text, text, text, integer)',
    'public.admin_explore_verification_manage_invitation(uuid, text, integer, text)',
    'public.admin_explore_verification_decide_appeal(uuid, boolean, text)',
    'public.admin_explore_verification_update_settings(boolean, jsonb)'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end $$;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.explore_verification_evidence_due_for_purge(integer) to service_role;
    grant execute on function public.explore_verification_mark_evidence_purged(uuid[]) to service_role;
  end if;
end $$;
