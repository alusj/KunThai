-- Explore verification, direct standard verification (officer screens).
--
-- Additive only: account search for officers, the list of direct decisions,
-- and direct-grant details in the pending-approvals list (same name, same
-- permission, more fields). No tables, no data changes.
-- Requires 20261221130000-130300.

-- Finds accounts by name, username or KunThai ID (KTU-XXXX-XXXX-XXXX, which
-- is built from the account id: its first 8 and last 4 hexadecimal digits).
create or replace function public.admin_explore_verification_search_accounts(p_query text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_query text := btrim(coalesce(p_query, ''));
  v_pattern text := public.admin_like_pattern(v_query);
  v_id text := lower(regexp_replace(v_query, '[^A-Za-z0-9]', '', 'g'));
  v_prefix text;
  v_suffix text;
begin
  perform public.explore_verification_require('explore_verification.view');
  if char_length(v_query) < 2 then
    return '[]'::jsonb;
  end if;
  if v_id ~ '^ktu[0-9a-f]{12}$' then
    v_prefix := substr(v_id, 4, 8);
    v_suffix := right(v_id, 4);
  end if;

  return coalesce((
    select jsonb_agg(row_data order by exact desc, display_name)
    from (
      select
        lower(coalesce(profile.username, '')) = lower(ltrim(v_query, '@')) or v_prefix is not null as exact,
        coalesce(profile.display_name, '') as display_name,
        jsonb_build_object(
          'userId', users.id,
          'publicUserId', public.kunthai_public_user_id_from_uuid(users.id),
          'displayName', coalesce(profile.display_name, ''),
          'username', coalesce(profile.username, ''),
          'avatarUrl', coalesce(profile.avatar_url, ''),
          'createdAt', users.created_at,
          'deactivated', profile.deactivated_at is not null,
          'isMe', users.id = auth.uid(),
          'standardStatus', (
            select credential.status from public.explore_verification_credentials credential
            where credential.user_id = users.id and credential.kind = 'standard' and credential.status in ('active', 'suspended')
            limit 1),
          'standardSource', (
            select credential.source from public.explore_verification_credentials credential
            where credential.user_id = users.id and credential.kind = 'standard' and credential.status in ('active', 'suspended')
            limit 1),
          'professionalStatus', (
            select credential.status from public.explore_verification_credentials credential
            where credential.user_id = users.id and credential.kind = 'professional' and credential.status in ('active', 'suspended')
            limit 1),
          'professionalSector', (
            select credential.sector from public.explore_verification_credentials credential
            where credential.user_id = users.id and credential.kind = 'professional' and credential.status in ('active', 'suspended')
            limit 1),
          'pendingDirect', exists (
            select 1 from public.explore_verification_direct_decisions decision
            where decision.user_id = users.id and decision.status = 'pending_second_approval'),
          'openApplication', (
            select application.reference from public.explore_verification_applications application
            where application.user_id = users.id
              and application.status in ('submitted', 'under_review', 'info_requested', 'resubmitted')
            order by application.created_at desc limit 1),
          'restricted', exists (
            select 1 from public.platform_account_controls control
            where control.user_id = users.id and (control.expires_at is null or control.expires_at > now()))
        ) as row_data
      from auth.users users
      left join public.explore_profiles profile on profile.user_id = users.id
      where (v_prefix is not null
          and replace(users.id::text, '-', '') like v_prefix || '%'
          and right(replace(users.id::text, '-', ''), 4) = v_suffix)
        or (v_prefix is null and (
          lower(coalesce(profile.display_name, '')) like v_pattern
          or lower(coalesce(profile.username, '')) like public.admin_like_pattern(ltrim(v_query, '@'))))
      order by 1 desc, 2
      limit 20
    ) found
  ), '[]'::jsonb);
end;
$$;

-- Direct decisions, newest first.
create or replace function public.admin_explore_verification_direct_decisions(p_limit integer default 50)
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
      'id', decision.id,
      'userId', decision.user_id,
      'displayName', coalesce(profile.display_name, ''),
      'username', coalesce(profile.username, ''),
      'publicUserId', public.kunthai_public_user_id_from_uuid(decision.user_id),
      'reasonCode', decision.reason_code,
      'reasonText', decision.reason_text,
      'evidence', decision.evidence,
      'status', decision.status,
      'createdAt', decision.created_at,
      'decidedAt', decision.decided_at,
      'decidedBy', case when decision.decided_by is null then '' else public.explore_verification_staff_name(decision.decided_by) end,
      'secondReviewer', case when decision.second_reviewer is null then '' else public.explore_verification_staff_name(decision.second_reviewer) end,
      'credentialId', decision.credential_id,
      'credentialStatus', credential.status
    ) order by decision.created_at desc)
    from (
      select * from public.explore_verification_direct_decisions
      order by created_at desc
      limit least(greatest(coalesce(p_limit, 50), 1), 200)
    ) decision
    left join public.explore_profiles profile on profile.user_id = decision.user_id
    left join public.explore_verification_credentials credential on credential.id = decision.credential_id
  ), '[]'::jsonb);
end;
$$;

-- Pending second-officer approvals, now with direct-grant details.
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
      'directReasonCode', decision.reason_code,
      'directReasonText', decision.reason_text,
      'directEvidence', decision.evidence,
      'canReview', approval.requested_by <> auth.uid() and subject.user_id is distinct from auth.uid()
    ) order by approval.created_at)
    from public.admin_approvals approval
    left join public.explore_verification_applications application
      on application.id = nullif(approval.payload ->> 'applicationId', '')::uuid
    left join public.explore_verification_credentials credential
      on credential.id = nullif(approval.payload ->> 'credentialId', '')::uuid
    left join public.explore_verification_direct_decisions decision
      on decision.id = nullif(approval.payload ->> 'decisionId', '')::uuid
    left join lateral (
      select coalesce(application.user_id, credential.user_id, nullif(approval.payload ->> 'userId', '')::uuid) as user_id
    ) subject on true
    left join public.explore_profiles profile on profile.user_id = subject.user_id
    where approval.status = 'pending' and approval.action_type like 'explore_verification:%'
  ), '[]'::jsonb);
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.admin_explore_verification_search_accounts(text)',
    'public.admin_explore_verification_direct_decisions(integer)',
    'public.admin_explore_verification_pending_approvals()'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end;
$$;
