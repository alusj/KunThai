-- Explore verification, officer centre reads.
--
-- Additive only: new read functions for the admin Verification Centre, and a
-- richer pending-approvals list (same name, same permission, more fields).
-- No tables, no data changes. Requires 20261221130000-130200.

-- Settings as officers see them: the merged configuration plus the switch.
create or replace function public.admin_explore_verification_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.explore_verification_require('explore_verification.view');
  return public.explore_verification_config() || jsonb_build_object(
    'enabled', public.explore_verification_enabled(),
    'canEdit', public.admin_has_permission('explore_verification.settings', 'explore')
  );
end;
$$;

-- A display name for staff in officer screens; never an email address.
create or replace function public.explore_verification_staff_name(p_user uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    nullif(btrim((select profile.display_name from public.explore_profiles profile where profile.user_id = p_user)), ''),
    (select staff.staff_number from public.admin_staff_profiles staff where staff.user_id = p_user),
    'Officer'
  );
$$;

-- Officers an application can be assigned to.
create or replace function public.admin_explore_verification_officers()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.explore_verification_require('explore_verification.view');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'userId', officer.user_id,
      'name', public.explore_verification_staff_name(officer.user_id),
      'isMe', officer.user_id = auth.uid()
    ) order by officer.user_id = auth.uid() desc, public.explore_verification_staff_name(officer.user_id))
    from (
      select distinct assignment.user_id
      from public.admin_assignments assignment
      where public.admin_assignment_is_active(assignment)
    ) officer
    where public.admin_has_permission('explore_verification.decide', 'explore', officer.user_id)
  ), '[]'::jsonb);
end;
$$;

-- Appeals, newest first. p_status: open | upheld | dismissed | all.
create or replace function public.admin_explore_verification_appeals(p_status text default 'open')
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.explore_verification_require('explore_verification.view');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', appeal.id,
      'status', appeal.status,
      'reason', appeal.reason,
      'decisionReason', appeal.decision_reason,
      'createdAt', appeal.created_at,
      'decidedAt', appeal.decided_at,
      'userId', appeal.user_id,
      'displayName', coalesce(profile.display_name, ''),
      'username', coalesce(profile.username, ''),
      'publicUserId', public.kunthai_public_user_id_from_uuid(appeal.user_id),
      'applicationId', appeal.application_id,
      'reference', application.reference,
      'applicationKind', application.kind,
      'applicationSector', application.sector,
      'applicationDecision', application.decision_reason,
      'credentialId', appeal.credential_id,
      'credentialKind', credential.kind,
      'credentialSector', credential.sector,
      'credentialStatus', credential.status,
      'credentialStatusReason', credential.status_reason,
      'originalDecider', case when appeal.original_decider is null then '' else public.explore_verification_staff_name(appeal.original_decider) end,
      'decidedBy', case when appeal.decided_by is null then '' else public.explore_verification_staff_name(appeal.decided_by) end,
      'canDecide', appeal.status = 'open'
        and appeal.user_id <> auth.uid()
        and appeal.original_decider is distinct from auth.uid()
        and public.admin_has_permission('explore_verification.decide', 'explore')
    ) order by appeal.created_at desc)
    from public.explore_verification_appeals appeal
    left join public.explore_profiles profile on profile.user_id = appeal.user_id
    left join public.explore_verification_applications application on application.id = appeal.application_id
    left join public.explore_verification_credentials credential on credential.id = appeal.credential_id
    where coalesce(p_status, 'open') = 'all' or appeal.status = coalesce(p_status, 'open')
  ), '[]'::jsonb);
end;
$$;

-- Everything verification holds about one account (no evidence files).
create or replace function public.admin_explore_verification_user(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.explore_verification_require('explore_verification.view');
  if not exists (select 1 from auth.users where id = p_user_id) then
    raise exception 'This account was not found.';
  end if;
  return jsonb_build_object(
    'account', (
      select jsonb_build_object(
        'userId', p_user_id,
        'publicUserId', public.kunthai_public_user_id_from_uuid(p_user_id),
        'displayName', coalesce(profile.display_name, ''),
        'username', coalesce(profile.username, ''),
        'avatarUrl', coalesce(profile.avatar_url, ''),
        'deactivated', profile.deactivated_at is not null
      )
      from (select 1) one
      left join public.explore_profiles profile on profile.user_id = p_user_id
    ),
    'credentials', coalesce((
      select jsonb_agg(to_jsonb(credential) || jsonb_build_object(
        'awaitingSecondApproval', credential.pending_approval_id is not null and exists (
          select 1 from public.admin_approvals approval
          where approval.id = credential.pending_approval_id and approval.status = 'pending'))
        order by credential.granted_at desc)
      from public.explore_verification_credentials credential where credential.user_id = p_user_id
    ), '[]'::jsonb),
    'affiliations', coalesce((
      select jsonb_agg(to_jsonb(affiliation) order by affiliation.created_at desc)
      from public.explore_professional_affiliations affiliation where affiliation.user_id = p_user_id
    ), '[]'::jsonb),
    'applications', coalesce((
      select jsonb_agg(jsonb_build_object('id', application.id, 'reference', application.reference,
        'kind', application.kind, 'sector', application.sector, 'status', application.status,
        'submittedAt', application.submitted_at, 'decidedAt', application.decided_at,
        'decisionReason', application.decision_reason) order by application.created_at desc)
      from public.explore_verification_applications application
      where application.user_id = p_user_id and application.status <> 'draft'
    ), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(to_jsonb(history) order by history.created_at desc)
      from (select * from public.explore_verification_history where user_id = p_user_id order by created_at desc limit 200) history
    ), '[]'::jsonb)
  );
end;
$$;

-- Pending second-officer approvals with what they are about.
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
    select jsonb_agg(to_jsonb(approval) || jsonb_build_object(
      'action', substr(approval.action_type, length('explore_verification:') + 1),
      'requestedByName', public.explore_verification_staff_name(approval.requested_by),
      'subjectUserId', subject.user_id,
      'displayName', coalesce(profile.display_name, ''),
      'username', coalesce(profile.username, ''),
      'publicUserId', case when subject.user_id is null then '' else public.kunthai_public_user_id_from_uuid(subject.user_id) end,
      'reference', application.reference,
      'kind', coalesce(application.kind, credential.kind, 'standard'),
      'sector', coalesce(application.sector, credential.sector),
      'officialPosition', application.official_position,
      'officialInstitution', application.official_institution,
      'canReview', approval.requested_by <> auth.uid() and subject.user_id is distinct from auth.uid()
    ) order by approval.created_at)
    from public.admin_approvals approval
    left join public.explore_verification_applications application
      on application.id = nullif(approval.payload ->> 'applicationId', '')::uuid
    left join public.explore_verification_credentials credential
      on credential.id = nullif(approval.payload ->> 'credentialId', '')::uuid
    left join lateral (
      select coalesce(application.user_id, credential.user_id, nullif(approval.payload ->> 'userId', '')::uuid) as user_id
    ) subject on true
    left join public.explore_profiles profile on profile.user_id = subject.user_id
    where approval.status = 'pending' and approval.action_type like 'explore_verification:%'
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.explore_verification_staff_name(uuid) from public, anon, authenticated;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.admin_explore_verification_settings()',
    'public.admin_explore_verification_officers()',
    'public.admin_explore_verification_appeals(text)',
    'public.admin_explore_verification_user(uuid)',
    'public.admin_explore_verification_pending_approvals()'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end;
$$;
