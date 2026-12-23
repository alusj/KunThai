-- Admin: team limits and protected verified accounts (2026-12-23).
--
-- - An Explore, UrMall or UrRide admin can restrict an account only in their
--   own section, and only lift their own section's restriction. Suspending,
--   banning or restricting the WHOLE account is for a Chief or Super Admin.
-- - On an account with a verified badge every such action needs a second
--   admin. In an emergency (a hacked account) a Chief or Super Admin can lock
--   it for 24 hours while the second admin looks.
-- - The Undo button follows the same rules.
-- - Opening a verified account in the admin panel is recorded.
-- - A list of verified accounts for the verification team.
--
-- Shop, driver and company enforcement and the UrMall and UrRide verification
-- systems are not touched. Safe to run again.

create or replace function public.admin_is_chief(p_user uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.admin_has_role(array['super_admin', 'chief_admin'], p_user)
    and public.admin_has_permission('users.manage', null, p_user);
$$;

create or replace function public.admin_account_has_badge(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.explore_verification_credentials
    where user_id = p_user and status in ('active', 'suspended') and (expires_at is null or expires_at > now())
  );
$$;

-- Raises unless the caller may do this. Returns the sectors to store: other
-- teams' restrictions are kept, and lifted only by those teams or a Chief.
create or replace function public.admin_check_user_status(p_user uuid, p_status text, p_sectors text[])
returns text[]
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_wanted text[] := coalesce(nullif(p_sectors, '{}'::text[]), array['all']);
  v_kept text[] := '{}';
  c record;
begin
  if not public.admin_has_permission('users.manage') then raise exception 'Not authorized'; end if;
  if p_status not in ('active', 'warned', 'restricted', 'suspended', 'banned') then raise exception 'Invalid account status'; end if;
  if p_user = auth.uid() then raise exception 'You cannot change your own account status'; end if;
  if p_status = 'suspended' and public.admin_authority_level() < 3 then raise exception 'This action requires authority level 3'; end if;
  if p_status = 'banned' and not public.admin_has_role(array['super_admin']) then
    raise exception 'Only a Super Admin can permanently ban an account';
  end if;
  if public.admin_has_role(array['super_admin', 'chief_admin'], p_user) and not public.admin_has_role(array['super_admin']) then
    raise exception 'Only a Super Admin can restrict a Chief or Super Admin account';
  end if;
  if exists (select 1 from unnest(v_wanted) s where s not in ('all', 'explore', 'marketplace', 'transport')) then
    raise exception 'Unknown section';
  end if;
  if public.admin_is_chief() then return v_wanted; end if;

  select * into c from public.platform_account_controls
  where user_id = p_user and status <> 'active' and (expires_at is null or expires_at > now());
  if p_status in ('suspended', 'banned') or (p_status = 'restricted' and 'all' = any (v_wanted)) then
    raise exception 'Only a Chief or Super Admin can act on the whole account. You can restrict your own section.';
  end if;
  if c.status in ('suspended', 'banned') or (c.status = 'restricted' and 'all' = any (c.restricted_sectors)) then
    raise exception 'A Chief or Super Admin set this account''s status. Ask them to change it.';
  end if;
  if p_status = 'restricted' and exists (select 1 from unnest(v_wanted) s where not public.admin_has_permission('users.manage', s)) then
    raise exception 'You can only restrict your own section.';
  end if;
  if c.status = 'restricted' then
    select coalesce(array_agg(s), '{}') into v_kept from unnest(c.restricted_sectors) s
    where not public.admin_has_permission('users.manage', s);
    if p_status = 'warned' and cardinality(v_kept) > 0 then
      raise exception 'Another team has restricted this account. Its restriction stays.';
    end if;
  end if;
  if p_status = 'restricted' then
    return (select array_agg(distinct s) from unnest(v_wanted || v_kept) s);
  end if;
  return case when p_status = 'active' and cardinality(v_kept) > 0 then v_kept else array['all'] end;
end;
$$;

-- The change itself, the notice to the person and the audit entry.
create or replace function public.admin_write_user_status(p_user uuid, p_status text, p_reason text, p_sectors text[], p_expires_at timestamptz)
returns public.platform_account_controls
language plpgsql
security definer
set search_path = public
as $$
declare
  previous_control public.platform_account_controls;
  updated_control public.platform_account_controls;
  -- A team lifting its own restriction while another team's stays.
  v_partial boolean := p_status = 'active' and not 'all' = any (p_sectors);
  v_status text := case when v_partial then 'restricted' else p_status end;
  v_reason text := btrim(p_reason);
  v_expires timestamptz := p_expires_at;
begin
  select * into previous_control from public.platform_account_controls where user_id = p_user for update;
  if v_partial then
    v_reason := previous_control.reason;
    v_expires := previous_control.expires_at;
  elsif v_status = 'restricted' and previous_control.status = 'restricted'
    and (previous_control.expires_at is null or previous_control.expires_at > now())
    and previous_control.restricted_sectors <@ p_sectors and not p_sectors <@ previous_control.restricted_sectors then
    -- One end date per account: a section added later never ends an earlier one sooner.
    v_expires := case when p_expires_at is null or previous_control.expires_at is null then null
      else greatest(p_expires_at, previous_control.expires_at) end;
  end if;

  insert into public.platform_account_controls(user_id, status, reason, restricted_sectors, expires_at, updated_by)
  values (p_user, v_status, v_reason, p_sectors, v_expires, auth.uid())
  on conflict (user_id) do update
  set status = excluded.status, reason = excluded.reason, restricted_sectors = excluded.restricted_sectors,
      expires_at = excluded.expires_at, updated_by = auth.uid(), updated_at = now()
  returning * into updated_control;

  insert into public.platform_notifications(user_id, sector, notification_type, title, body, priority)
  values (p_user, 'platform', 'account_status',
    case p_status
      when 'active' then 'Your KunThai account access was restored'
      when 'warned' then 'Important account notice'
      when 'restricted' then 'Your KunThai access was restricted'
      when 'suspended' then 'Your KunThai account was suspended'
      else 'Your KunThai account access ended' end,
    btrim(p_reason),
    case when p_status in ('suspended', 'banned') then 'urgent' when p_status in ('warned', 'restricted') then 'high' else 'normal' end);

  perform public.admin_log_action('user.status_changed', 'platform', 'user', p_user, null, p_reason,
    to_jsonb(previous_control), to_jsonb(updated_control));
  return updated_control;
end;
$$;

create or replace function public.admin_set_user_status(
  target_user_id uuid,
  next_status text,
  action_reason text,
  target_sectors text[] default array['all']::text[],
  status_expires_at timestamptz default null
)
returns public.platform_account_controls
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_sectors text[] := public.admin_check_user_status(target_user_id, next_status, target_sectors);
begin
  if btrim(coalesce(action_reason, '')) = '' then raise exception 'An action reason is required'; end if;
  if next_status in ('restricted', 'suspended', 'banned') and public.admin_account_has_badge(target_user_id) then
    raise exception 'This account is verified. A second admin must agree before it is restricted. Ask for it on the person''s page under Users.';
  end if;
  return public.admin_write_user_status(target_user_id, next_status, action_reason, v_sectors, status_expires_at);
end;
$$;

-- The "Undo" button follows the same rules (only the check in the middle is new).
create or replace function public.admin_undo_audit_action(
  target_audit_log_uuid uuid,
  undo_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  target_log public.admin_audit_logs;
  restored_case public.admin_cases;
  current_control public.platform_account_controls;
  restored_control public.platform_account_controls;
  restored_sectors text[] := array['all']::text[];
  v_next text;
  normalized_reason text := nullif(btrim(coalesce(undo_reason, '')), '');
begin
  if not public.is_kunthai_admin() then
    raise exception 'Not authorized';
  end if;

  select * into target_log
  from public.admin_audit_logs
  where id = target_audit_log_uuid;

  if target_log.id is null then
    raise exception 'Audit record not found';
  end if;

  if exists (
    select 1
    from public.admin_audit_logs undo_log
    where undo_log.action_key in ('case.action_undone', 'user.status_change_undone')
      and undo_log.metadata ->> 'undoneAuditLogId' = target_log.id::text
  ) then
    raise exception 'This action has already been undone';
  end if;

  if target_log.action_key in ('case.claimed', 'case.status_changed', 'case.decision_applied') then
    restored_case := public.admin_undo_case_action(target_log.case_id, target_log.id, undo_reason);
    return jsonb_build_object(
      'status', 'undone',
      'message', 'Case action undone.',
      'caseId', restored_case.id,
      'notificationId', null
    );
  end if;

  if target_log.action_key = 'user.status_changed' then
    if target_log.actor_user_id is distinct from auth.uid()
       and not public.admin_has_role(array['super_admin', 'chief_admin']) then
      raise exception 'Only the admin who performed this action, a Chief Admin, or a Super Admin can undo it';
    end if;

    if not public.admin_has_permission('users.manage') then
      raise exception 'Not authorized';
    end if;

    if target_log.resource_id is null then
      raise exception 'This account action is missing its user target';
    end if;

    select * into current_control
    from public.platform_account_controls
    where user_id = target_log.resource_id
    for update;

    -- Only the latest change can be undone, by somebody who may set the earlier
    -- status, and never as a way round the second admin.
    if current_control.status is distinct from target_log.after_state ->> 'status'
      or to_jsonb(current_control.restricted_sectors) is distinct from target_log.after_state -> 'restricted_sectors'
      or current_control.expires_at is distinct from (target_log.after_state ->> 'expires_at')::timestamptz then
      raise exception 'This account was changed again after this action. Change it from the account page.';
    end if;
    v_next := coalesce(nullif(target_log.before_state ->> 'status', ''), 'active');
    perform public.admin_check_user_status(target_log.resource_id, v_next,
      case when v_next = 'restricted' and jsonb_typeof(target_log.before_state -> 'restricted_sectors') = 'array'
        then array(select jsonb_array_elements_text(target_log.before_state -> 'restricted_sectors')) else array['all'] end);
    if v_next in ('restricted', 'suspended', 'banned') and public.admin_account_has_badge(target_log.resource_id) then
      raise exception 'This account is verified. A second admin must agree before it is restricted.';
    end if;

    if target_log.before_state is null or target_log.before_state = 'null'::jsonb then
      delete from public.platform_account_controls
      where user_id = target_log.resource_id;
    else
      select coalesce(array_agg(sector_value), array['all']::text[])
      into restored_sectors
      from jsonb_array_elements_text(coalesce(target_log.before_state -> 'restricted_sectors', '["all"]'::jsonb)) as restored_sector(sector_value);

      insert into public.platform_account_controls(user_id, status, reason, restricted_sectors, expires_at, updated_by)
      values (
        target_log.resource_id,
        coalesce(nullif(target_log.before_state ->> 'status', ''), 'active'),
        coalesce(target_log.before_state ->> 'reason', ''),
        restored_sectors,
        nullif(target_log.before_state ->> 'expires_at', '')::timestamptz,
        auth.uid()
      )
      on conflict (user_id) do update
      set status = excluded.status,
          reason = excluded.reason,
          restricted_sectors = excluded.restricted_sectors,
          expires_at = excluded.expires_at,
          updated_by = auth.uid(),
          updated_at = timezone('utc', now())
      returning * into restored_control;
    end if;

    insert into public.platform_notifications(user_id, sector, notification_type, title, body, priority)
    values (
      target_log.resource_id,
      'platform',
      'account_status',
      case when restored_control.status is null or restored_control.status = 'active'
        then 'Your KunThai account access was restored'
        else 'Your KunThai account access was updated'
      end,
      coalesce(normalized_reason, 'An administrative account action was undone.'),
      'normal'
    );

    perform public.admin_log_action(
      'user.status_change_undone',
      'platform',
      'user',
      target_log.resource_id,
      null,
      coalesce(normalized_reason, 'Account status change undone'),
      to_jsonb(current_control),
      to_jsonb(restored_control),
      jsonb_build_object('undoneAuditLogId', target_log.id, 'undoneActionKey', target_log.action_key)
    );

    if to_regclass('public.admin_activity_notifications') is not null then
      update public.admin_activity_notifications notification
      set metadata = coalesce(notification.metadata, '{}'::jsonb) || jsonb_build_object(
            'undoStatus', 'undone',
            'undoAppliedAt', timezone('utc', now()),
            'undoRequestedBy', auth.uid(),
            'undoReason', coalesce(normalized_reason, '')
          ),
          action_status = 'undone',
          action_note = coalesce(normalized_reason, 'Account status change undone')
      where notification.audit_log_id = target_log.id;
    end if;

    return jsonb_build_object(
      'status', 'undone',
      'message', 'Account access restored to the previous state.',
      'userId', target_log.resource_id
    );
  end if;

  if to_regclass('public.admin_activity_notifications') is not null then
    update public.admin_activity_notifications notification
    set metadata = coalesce(notification.metadata, '{}'::jsonb) || jsonb_build_object(
          'undoStatus', 'undo_requested',
          'undoRequestedAt', timezone('utc', now()),
          'undoRequestedBy', auth.uid(),
          'undoReason', coalesce(normalized_reason, '')
        ),
        action_status = 'undo_requested',
        action_note = coalesce(normalized_reason, 'Undo requested')
    where notification.audit_log_id = target_log.id;
  end if;

  perform public.admin_log_action(
    'admin_action.undo_requested',
    coalesce(target_log.sector, 'platform'),
    coalesce(target_log.resource_type, 'admin_action'),
    target_log.resource_id,
    target_log.case_id,
    coalesce(normalized_reason, 'Undo requested'),
    to_jsonb(target_log),
    null,
    jsonb_build_object('requestedUndoAuditLogId', target_log.id)
  );

  return jsonb_build_object(
    'status', 'undo_requested',
    'message', 'Undo request recorded for Chief/Super Admin review.'
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Verified accounts: two admins
-- ---------------------------------------------------------------------------

create or replace function public.admin_request_verified_action(
  p_user uuid, p_status text, p_reason text, p_sectors text[] default array['all'], p_expires_at timestamptz default null,
  p_lock_now boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text := left(btrim(coalesce(p_reason, '')), 1000);
  v_previous jsonb;
  v_id uuid;
begin
  perform public.admin_check_user_status(p_user, p_status, p_sectors);
  if p_status not in ('restricted', 'suspended', 'banned') then raise exception 'This action does not need a second admin.'; end if;
  if not public.admin_account_has_badge(p_user) then raise exception 'This account is not verified.'; end if;
  if char_length(v_reason) < 10 then raise exception 'Explain why, in at least 10 characters.'; end if;
  if p_lock_now and not public.admin_is_chief() then
    raise exception 'Only a Chief or Super Admin can lock a verified account at once.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('verified_account:' || p_user::text, 0));
  if exists (select 1 from public.admin_approvals where action_type = 'verified_account:status' and status = 'pending'
    and payload ->> 'userId' = p_user::text) then
    raise exception 'A request for this account is already waiting for a second admin.';
  end if;

  if p_lock_now then
    select to_jsonb(control) into v_previous from public.platform_account_controls control where user_id = p_user;
    perform public.admin_write_user_status(p_user, 'suspended',
      'We locked this account for up to 24 hours to keep it safe while we look into something unusual.', array['all'], now() + interval '24 hours');
  end if;
  insert into public.admin_approvals (case_id, action_type, requested_by, status, request_note, payload)
  values (null, 'verified_account:status', auth.uid(), 'pending', v_reason, jsonb_build_object(
    'userId', p_user, 'status', p_status, 'sectors', to_jsonb(coalesce(nullif(p_sectors, '{}'::text[]), array['all'])),
    'expiresAt', p_expires_at, 'locked', p_lock_now, 'before', v_previous))
  returning id into v_id;
  perform public.admin_log_action('verified_account.requested', 'platform', 'user', p_user, null, v_reason, null,
    jsonb_build_object('status', p_status, 'sectors', p_sectors, 'locked', p_lock_now), jsonb_build_object('approvalId', v_id));
  return jsonb_build_object('approvalId', v_id, 'locked', p_lock_now);
end;
$$;

create or replace function public.admin_review_verified_action(p_approval_id uuid, p_approve boolean, p_note text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  a public.admin_approvals%rowtype;
  v_note text := left(btrim(coalesce(p_note, '')), 1000);
  v_user uuid;
  v_sectors text[];
begin
  select * into a from public.admin_approvals where id = p_approval_id and action_type = 'verified_account:status' for update;
  if a.id is null then raise exception 'This request was not found.'; end if;
  if a.status <> 'pending' then raise exception 'This request has already been answered.'; end if;
  v_user := (a.payload ->> 'userId')::uuid;
  v_sectors := array(select jsonb_array_elements_text(a.payload -> 'sectors'));

  if a.requested_by = auth.uid() then
    -- The person who asked may only take the request back.
    if p_approve then raise exception 'A different admin must agree.'; end if;
  elsif not p_approve and char_length(v_note) < 5 then
    raise exception 'Give a reason for declining.';
  end if;
  -- The second admin needs the same rights as the first.
  v_sectors := public.admin_check_user_status(v_user, a.payload ->> 'status', v_sectors);

  if p_approve then
    perform public.admin_write_user_status(v_user, a.payload ->> 'status', a.request_note, v_sectors, (a.payload ->> 'expiresAt')::timestamptz);
  elsif (a.payload ->> 'locked')::boolean and exists (
    select 1 from public.platform_account_controls where user_id = v_user and status = 'suspended'
      and updated_by = a.requested_by and expires_at = a.created_at + interval '24 hours') then
    -- The emergency lock ends and the earlier status comes back.
    perform public.admin_write_user_status(v_user, coalesce(a.payload -> 'before' ->> 'status', 'active'),
      coalesce(nullif(a.payload -> 'before' ->> 'reason', ''), 'We checked your account and everything is in order.'),
      case when jsonb_typeof(a.payload -> 'before' -> 'restricted_sectors') = 'array'
        then array(select jsonb_array_elements_text(a.payload -> 'before' -> 'restricted_sectors')) else array['all'] end,
      (a.payload -> 'before' ->> 'expires_at')::timestamptz);
  end if;

  update public.admin_approvals set status = case when p_approve then 'approved' when requested_by = auth.uid() then 'cancelled' else 'rejected' end,
    reviewed_by = auth.uid(), review_note = v_note, reviewed_at = now() where id = a.id returning * into a;
  perform public.admin_log_action('verified_account.' || a.status, 'platform', 'user', v_user, null, v_note, null, a.payload,
    jsonb_build_object('approvalId', a.id));
  return jsonb_build_object('status', a.status);
end;
$$;

create or replace function public.admin_verified_action_json(a public.admin_approvals)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('id', a.id, 'status', a.payload ->> 'status', 'sectors', a.payload -> 'sectors',
    'expiresAt', a.payload ->> 'expiresAt', 'locked', (a.payload ->> 'locked')::boolean, 'reason', a.request_note,
    'requestedBy', public.explore_verification_staff_name(a.requested_by), 'createdAt', a.created_at, 'mine', a.requested_by = auth.uid(),
    'canReview', a.requested_by <> auth.uid() and (a.payload ->> 'userId')::uuid <> auth.uid() and public.admin_has_permission('users.manage')
      and (public.admin_is_chief() or (a.payload ->> 'status' = 'restricted' and not exists (
        select 1 from jsonb_array_elements_text(a.payload -> 'sectors') s
        where s = 'all' or not public.admin_has_permission('users.manage', s)))));
$$;

-- What the signed-in admin may do with this account. Opening a verified one is
-- recorded (once every ten minutes per admin).
create or replace function public.admin_account_protection(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_verified boolean := public.admin_account_has_badge(p_user);
begin
  if not public.admin_has_permission('users.view') and not public.admin_has_permission('explore_verification.view', 'explore') then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if v_verified and not exists (select 1 from public.admin_audit_logs where actor_user_id = auth.uid()
    and action_key = 'verified_account.opened' and resource_id = p_user and created_at > now() - interval '10 minutes') then
    perform public.admin_log_action('verified_account.opened', 'platform', 'user', p_user);
  end if;
  return jsonb_build_object(
    'verified', v_verified,
    'wholeAccount', public.admin_is_chief(),
    'sectors', (select coalesce(jsonb_agg(s), '[]'::jsonb) from unnest(array['explore', 'marketplace', 'transport']) s
      where public.admin_has_permission('users.manage', s)),
    'pending', (select public.admin_verified_action_json(approval) from public.admin_approvals approval
      where approval.action_type = 'verified_account:status' and approval.status = 'pending' and approval.payload ->> 'userId' = p_user::text limit 1));
end;
$$;

create or replace function public.admin_verified_accounts(
  p_search text default '', p_filter text default 'all', p_limit integer default 50, p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_pattern text := public.admin_like_pattern(p_search);
begin
  perform public.explore_verification_require('explore_verification.view');
  return (
    with badges as (
      select credential.user_id,
        jsonb_agg(jsonb_build_object('id', credential.id, 'kind', credential.kind, 'sector', credential.sector, 'status', credential.status,
          'source', credential.source, 'expiresAt', credential.expires_at) order by credential.kind desc) as list,
        array_agg(coalesce(credential.sector, 'standard')) as categories,
        bool_or(credential.status = 'suspended') as paused,
        bool_or(credential.expires_at < now() + interval '30 days') as expiring,
        min(credential.granted_at) as since
      from public.explore_verification_credentials credential
      where credential.status in ('active', 'suspended') and (credential.expires_at is null or credential.expires_at > now())
      group by credential.user_id
    ), accounts as (
      select badges.*, coalesce(profile.display_name, '') as display_name, coalesce(profile.username, '') as username,
        coalesce(profile.avatar_url, '') as avatar_url, profile.deactivated_at,
        public.kunthai_public_user_id_from_uuid(badges.user_id) as public_id,
        case when control.expires_at is null or control.expires_at > now() then coalesce(control.status, 'active') else 'active' end as account_status,
        change.new_name as pending_name,
        (select public.admin_verified_action_json(approval) from public.admin_approvals approval
          where approval.action_type = 'verified_account:status' and approval.status = 'pending'
            and approval.payload ->> 'userId' = badges.user_id::text limit 1) as pending_action
      from badges
      left join public.explore_profiles profile on profile.user_id = badges.user_id
      left join public.platform_account_controls control on control.user_id = badges.user_id
      left join public.explore_name_changes change on change.user_id = badges.user_id and change.status = 'pending'
    ), flagged as (
      select *, (pending_name is not null or pending_action is not null) as attention from accounts
      where v_pattern is null or lower(display_name) like v_pattern or lower(username) like v_pattern or lower(public_id) like v_pattern
    ), page as (
      select * from flagged where case p_filter
        when 'all' then true when 'attention' then attention when 'expiring' then expiring when 'paused' then paused
        when 'limited' then account_status in ('restricted', 'suspended', 'banned')
        else p_filter = any (categories) end
    )
    select jsonb_build_object(
      'counts', (select jsonb_build_object('all', count(*), 'attention', count(*) filter (where attention), 'expiring', count(*) filter (where expiring),
        'paused', count(*) filter (where paused), 'limited', count(*) filter (where account_status in ('restricted', 'suspended', 'banned'))) from flagged),
      'total', (select count(*) from page),
      'rows', coalesce((select jsonb_agg(jsonb_build_object('userId', user_id, 'publicUserId', public_id, 'displayName', display_name,
          'username', username, 'avatarUrl', avatar_url, 'deactivated', deactivated_at is not null, 'badges', list, 'since', since,
          'accountStatus', account_status, 'pendingName', coalesce(pending_name, ''), 'pendingAction', pending_action) order by attention desc, since desc, user_id)
        from (select * from page order by attention desc, since desc, user_id
          limit least(greatest(coalesce(p_limit, 50), 1), 100) offset greatest(coalesce(p_offset, 0), 0)) shown), '[]'::jsonb))
  );
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'admin_is_chief(uuid)', 'admin_account_has_badge(uuid)', 'admin_check_user_status(uuid, text, text[])',
    'admin_write_user_status(uuid, text, text, text[], timestamptz)', 'admin_verified_action_json(public.admin_approvals)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', fn);
  end loop;
  foreach fn in array array[
    'admin_set_user_status(uuid, text, text, text[], timestamptz)', 'admin_undo_audit_action(uuid, text)',
    'admin_request_verified_action(uuid, text, text, text[], timestamptz, boolean)',
    'admin_review_verified_action(uuid, boolean, text)', 'admin_account_protection(uuid)',
    'admin_verified_accounts(text, text, integer, integer)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated', fn);
  end loop;
end;
$$;
