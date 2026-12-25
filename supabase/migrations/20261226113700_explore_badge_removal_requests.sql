-- Explore Verification: a badge is taken off by request (2026-12-24).
--
-- - Whether a badge shows is not the account owner's switch. They ask for it to
--   be removed (why, in their own words), and an officer answers. The badge
--   stays until then.
-- - Removing a badge oneself and hiding it are switched off here, so older app
--   versions follow the same rule. Someone who had hidden it can still show it.
-- - One officer is enough: the owner asked for it. Revoking a badge the owner
--   wants to keep still needs two (explore_verification_execute_revoke).
--
-- Additive and safe to run again.

create table if not exists public.explore_badge_removal_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  credential_id uuid not null references public.explore_verification_credentials(id) on delete cascade,
  reason text not null check (reason in ('role_changed', 'wrong_details', 'privacy', 'closed', 'not_needed', 'other')),
  -- In the person's own words. Only officers read it.
  details text not null check (char_length(details) between 10 and 500),
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'cancelled')),
  decided_by uuid references auth.users(id) on delete set null,
  decision_note text not null default '',
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create unique index if not exists explore_badge_removals_one_pending_idx
  on public.explore_badge_removal_requests (credential_id) where status = 'pending';
create index if not exists explore_badge_removals_user_idx on public.explore_badge_removal_requests (user_id, created_at desc);
create index if not exists explore_badge_removals_status_idx on public.explore_badge_removal_requests (status, created_at desc);

alter table public.explore_badge_removal_requests enable row level security;
revoke all on public.explore_badge_removal_requests from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. The account owner
-- ---------------------------------------------------------------------------

-- Every badge they hold, the one people see first, each with its latest
-- request: waiting, or declined in the last 30 days.
create or replace function public.explore_my_badge_removals()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'credentialId', c.id, 'kind', c.kind,
    'category', case when c.kind = 'professional' then coalesce(affiliation.sector, 'business') else 'standard' end,
    'request', request.value
  ) order by c.kind = 'professional' desc, coalesce(affiliation.is_primary, false) desc, c.granted_at desc), '[]'::jsonb)
  from public.explore_verification_credentials c
  left join public.explore_professional_affiliations affiliation on affiliation.id = c.affiliation_id
  left join lateral (
    select jsonb_build_object('id', r.id, 'status', r.status, 'reason', r.reason, 'note', r.decision_note,
      'createdAt', r.created_at, 'decidedAt', r.decided_at) as value
    from public.explore_badge_removal_requests r
    where r.credential_id = c.id
      and (r.status = 'pending' or (r.status = 'declined' and r.decided_at > now() - interval '30 days'))
    order by r.created_at desc limit 1
  ) request on true
  where c.user_id = auth.uid() and c.status = 'active' and (c.expires_at is null or c.expires_at > now());
$$;

create or replace function public.explore_request_badge_removal(p_credential_id uuid, p_reason text, p_details text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := public.explore_verification_current_user();
  v_details text := left(btrim(regexp_replace(coalesce(p_details, ''), '\s+', ' ', 'g')), 500);
  v_id uuid;
begin
  if p_reason is null or p_reason not in ('role_changed', 'wrong_details', 'privacy', 'closed', 'not_needed', 'other') then
    raise exception 'Choose a reason.';
  end if;
  if char_length(v_details) < 10 then
    raise exception 'Write at least 10 characters.';
  end if;
  -- Locked, so an officer's own decision on this badge is never half seen.
  perform 1 from public.explore_verification_credentials
  where id = p_credential_id and user_id = v_user and status = 'active' for update;
  if not found then
    raise exception 'Only an active badge can be removed.';
  end if;
  if (select count(*) from public.explore_badge_removal_requests
      where user_id = v_user and created_at > now() - interval '1 day') >= 5 then
    raise exception 'Too many requests today. Try again tomorrow.';
  end if;
  insert into public.explore_badge_removal_requests (user_id, credential_id, reason, details)
  values (v_user, p_credential_id, p_reason, v_details)
  on conflict (credential_id) where status = 'pending'
  do update set reason = excluded.reason, details = excluded.details
  returning id into v_id;
  perform public.explore_verification_log(v_user, 'user', 'badge_removal_requested', null, p_credential_id, null, null, '', true,
    jsonb_build_object('requestId', v_id, 'reason', p_reason));
  return public.explore_my_badge_removals();
end;
$$;

create or replace function public.explore_cancel_badge_removal(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := public.explore_verification_current_user();
begin
  update public.explore_badge_removal_requests set status = 'cancelled', decided_at = now()
  where id = p_request_id and user_id = v_user and status = 'pending';
  if not found then
    raise exception 'This request has already been answered.';
  end if;
  return public.explore_my_badge_removals();
end;
$$;

-- Older app versions still have a button for this.
create or replace function public.explore_verification_remove_credential(p_credential_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.explore_verification_current_user();
  raise exception 'KunThai now removes badges by request. Update the app, open your profile and tap your badge.';
end;
$$;

create or replace function public.explore_verification_set_professional_visibility(p_affiliation_id uuid, p_show boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := public.explore_verification_current_user();
begin
  if not coalesce(p_show, false) then
    raise exception 'A badge can no longer be hidden. Open your profile, tap your badge and ask for it to be removed.';
  end if;
  update public.explore_professional_affiliations set
    show_on_posts = true, public_consent_at = coalesce(public_consent_at, now()), updated_at = now()
  where id = p_affiliation_id and user_id = v_user;
  if not found then
    raise exception 'This affiliation was not found.';
  end if;
  perform public.explore_verification_refresh_public(v_user);
  perform public.explore_verification_log(v_user, 'user', 'professional_identity_shown',
    null, null, null, null, '', true, jsonb_build_object('affiliationId', p_affiliation_id));
  return public.explore_verification_my_overview();
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Officers
-- ---------------------------------------------------------------------------

-- A request about a badge that has ended some other way (revoked, expired)
-- has nothing left to answer, so it no longer waits.
create or replace function public.admin_explore_badge_removals(p_filter text default 'pending', p_limit integer default 100)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me uuid := public.explore_verification_require('explore_verification.view');
  v_decide boolean := public.admin_has_permission('explore_verification.decide', 'explore');
begin
  return jsonb_build_object(
    'counts', (select jsonb_build_object(
        'pending', count(*) filter (where r.status = 'pending' and c.status in ('active', 'suspended')),
        'decided', count(*) filter (where r.status in ('approved', 'declined')))
      from public.explore_badge_removal_requests r
      join public.explore_verification_credentials c on c.id = r.credential_id),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'userId', r.user_id, 'publicUserId', public.kunthai_public_user_id_from_uuid(r.user_id),
        'username', coalesce(profile.username, ''), 'displayName', coalesce(profile.display_name, ''),
        'avatarUrl', coalesce(profile.avatar_url, ''),
        'category', case when r.kind = 'professional' then coalesce(affiliation.sector, 'business') else 'standard' end,
        'position', coalesce(affiliation.official_position, ''), 'institution', coalesce(affiliation.official_institution, ''),
        'verifiedSince', r.granted_at,
        'reason', r.reason, 'details', r.details, 'status', r.status, 'note', r.decision_note,
        'decidedBy', case when r.decided_by is null then '' else public.explore_verification_staff_name(r.decided_by) end,
        'createdAt', r.created_at, 'decidedAt', r.decided_at,
        'canDecide', v_decide and r.user_id <> v_me and r.status = 'pending'
      ) order by r.sort_at)
      from (
        select request.*, c.kind, c.granted_at, c.affiliation_id,
          case when request.status = 'pending' then extract(epoch from request.created_at)
            else -extract(epoch from coalesce(request.decided_at, request.created_at)) end as sort_at
        from public.explore_badge_removal_requests request
        join public.explore_verification_credentials c on c.id = request.credential_id
        where case p_filter
          when 'pending' then request.status = 'pending' and c.status in ('active', 'suspended')
          when 'decided' then request.status in ('approved', 'declined')
          else true end
        order by sort_at limit least(greatest(coalesce(p_limit, 100), 1), 200)
      ) r
      left join public.explore_professional_affiliations affiliation on affiliation.id = r.affiliation_id
      left join public.explore_profiles profile on profile.user_id = r.user_id
    ), '[]'::jsonb));
end;
$$;

-- p_action: approve (the badge comes off) | decline (it stays, with a reason).
create or replace function public.admin_explore_decide_badge_removal(p_request_id uuid, p_action text, p_note text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := public.explore_verification_require('explore_verification.decide');
  v_note text := left(btrim(coalesce(p_note, '')), 500);
  v_credential uuid;
  r public.explore_badge_removal_requests%rowtype;
  c public.explore_verification_credentials%rowtype;
begin
  if p_action is null or p_action not in ('approve', 'decline') then raise exception 'Unknown action.'; end if;
  -- The badge first, then the request: the same order as asking for it.
  select credential_id into v_credential from public.explore_badge_removal_requests where id = p_request_id;
  if v_credential is null then raise exception 'This request was not found.'; end if;
  select * into c from public.explore_verification_credentials where id = v_credential for update;
  select * into r from public.explore_badge_removal_requests where id = p_request_id for update;
  if r.user_id = v_me then raise exception 'Nobody can decide about their own account.'; end if;
  if r.status <> 'pending' then raise exception 'This request has already been answered.'; end if;
  if c.status not in ('active', 'suspended') then raise exception 'This badge is no longer active.'; end if;
  if p_action = 'decline' and char_length(v_note) < 5 then
    raise exception 'Give a reason. The person sees it.';
  end if;

  update public.explore_badge_removal_requests
  set status = case p_action when 'approve' then 'approved' else 'declined' end,
    decided_by = v_me, decision_note = v_note, decided_at = now()
  where id = r.id;

  if p_action = 'approve' then
    update public.explore_verification_credentials set
      status = 'removed', status_reason = 'Removed at the account owner''s request.', status_changed_at = now(),
      status_changed_by = v_me, pending_approval_id = null, updated_at = now()
    where id = c.id;
    if c.affiliation_id is not null then
      update public.explore_professional_affiliations set is_primary = false, updated_at = now() where id = c.affiliation_id;
    end if;
    perform public.explore_verification_refresh_public(c.user_id);
    perform public.explore_verification_log(c.user_id, 'officer', 'credential_removed', null, c.id, null, null, v_note);
    perform public.explore_verification_notify(c.user_id, 'badge_removal_approved', 'Your badge was removed',
      btrim('You asked for this. Your posts and followers stay. ' || v_note), 'badge-removal-approved:' || r.id,
      jsonb_build_object('credentialId', c.id));
  else
    perform public.explore_verification_log(c.user_id, 'officer', 'badge_removal_declined', null, c.id, null, null, v_note);
    perform public.explore_verification_notify(c.user_id, 'badge_removal_declined', 'Your badge was not removed',
      v_note, 'badge-removal-declined:' || r.id, jsonb_build_object('credentialId', c.id));
  end if;

  perform public.admin_log_action('explore_verification.badge_removal_' || (case p_action when 'approve' then 'approved' else 'declined' end),
    'explore', 'explore_verification_credential', c.id, null, coalesce(nullif(v_note, ''), 'Requested by the account owner.'),
    jsonb_build_object('status', c.status),
    jsonb_build_object('status', case p_action when 'approve' then 'removed' else c.status end),
    jsonb_build_object('requestId', r.id, 'userId', r.user_id, 'reason', r.reason));
  return jsonb_build_object('status', case p_action when 'approve' then 'approved' else 'declined' end);
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'explore_my_badge_removals()', 'explore_request_badge_removal(uuid, text, text)', 'explore_cancel_badge_removal(uuid)',
    'explore_verification_remove_credential(uuid)', 'explore_verification_set_professional_visibility(uuid, boolean)',
    'admin_explore_badge_removals(text, integer)', 'admin_explore_decide_badge_removal(uuid, text, text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated', fn);
  end loop;
end;
$$;
