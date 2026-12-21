-- Explore verification, invitations by email (Phase 9).
--
-- Additive only. Requires 20261221130000-130600.
-- An officer invites someone who has no KunThai account yet, by name and
-- email. The explore-verification-invite-email Edge Function makes a random
-- link, stores only its SHA-256 hash here (through the officer's own
-- permissions), and sends the email with the existing Resend set-up. The raw
-- link is never stored. The invitation can only be claimed by a signed-in
-- account whose confirmed email is the invited address, so a forwarded link
-- is useless to anyone else.

-- "ja****@example.org", for lists and the audit log.
create or replace function public.explore_verification_mask_email(p_email text)
returns text
language sql
immutable
as $$
  select case
    when position('@' in coalesce(p_email, '')) < 2 then ''
    else left(split_part(p_email, '@', 1), case when char_length(split_part(p_email, '@', 1)) <= 2 then 1 else 2 end)
      || repeat('*', greatest(3, char_length(split_part(p_email, '@', 1)) - 2)) || '@' || split_part(p_email, '@', 2)
  end;
$$;

create or replace function public.explore_verification_clean_text(p_text text)
returns text
language sql
immutable
as $$
  select btrim(regexp_replace(regexp_replace(regexp_replace(coalesce(p_text, ''),
    '(https?://|www\.)\S+', '', 'gi'), '[[:cntrl:]]', ' ', 'g'), '\s{2,}', ' ', 'g'));
$$;

-- What the Edge Function needs to write the email.
create or replace function public.explore_verification_external_payload(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'invitationId', invitation.id,
    'name', invitation.external_name,
    'email', invitation.external_email,
    'kind', invitation.kind,
    'suggestedSector', invitation.suggested_sector,
    'message', invitation.message,
    'expiresAt', invitation.expires_at
  )
  from public.explore_verification_invitations invitation
  where invitation.id = p_id;
$$;

create or replace function public.admin_explore_verification_create_external_invitation(
  p_name text,
  p_email text,
  p_kind text,
  p_suggested_sector text,
  p_message text,
  p_valid_days integer,
  p_token_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_actor uuid := public.explore_verification_require('explore_verification.invite');
  cfg jsonb := public.explore_verification_config();
  v_name text := left(public.explore_verification_clean_text(p_name), 80);
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_sector text := nullif(btrim(coalesce(p_suggested_sector, '')), '');
  v_message text := public.explore_verification_clean_text(p_message);
  v_days integer := coalesce(p_valid_days, (cfg ->> 'invitationDefaultDays')::int);
  v_id uuid;
begin
  if p_kind not in ('standard', 'professional') then
    raise exception 'Choose standard or professional verification.';
  end if;
  if p_kind = 'standard' then v_sector := null; end if;
  if v_sector is not null and v_sector not in ('government', 'private', 'business', 'ngo') then
    raise exception 'Choose Government, Private, Business, NGO or let the recipient choose.';
  end if;
  if char_length(v_name) < 2 then
    raise exception 'Enter the person''s name.';
  end if;
  if char_length(v_email) > 254 or v_email !~ '^[a-z0-9._%+''-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$' then
    raise exception 'Enter a valid email address.';
  end if;
  if not (cfg -> 'invitationValidityDays') @> to_jsonb(v_days) then
    raise exception 'Choose a validity of % days.', cfg -> 'invitationValidityDays';
  end if;
  if char_length(v_message) > 500 then
    raise exception 'Keep the message under 500 characters.';
  end if;
  if coalesce(p_token_hash, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'The invitation link could not be made. Try again.';
  end if;
  if exists (select 1 from auth.users where lower(email) = v_email) then
    raise exception 'This email already belongs to a KunThai account. Invite them in the app instead.';
  end if;
  if exists (select 1 from public.explore_verification_invitations
             where lower(external_email) = v_email and kind = p_kind and status = 'active' and expires_at > now()) then
    raise exception 'This email already has an open invitation.';
  end if;
  if exists (select 1 from public.explore_verification_invitations
             where lower(external_email) = v_email and status = 'declined'
               and declined_at > now() - make_interval(days => (cfg ->> 'invitationCooldownDays')::int)) then
    raise exception 'This person declined an invitation recently.';
  end if;
  if (select count(*) from public.explore_verification_invitations
      where created_by = v_actor and external_email <> '' and created_at > now() - interval '1 day') >= 50 then
    raise exception 'You can send at most 50 email invitations a day.';
  end if;

  insert into public.explore_verification_invitations (
    external_name, external_email, token_hash, kind, suggested_sector, message, expires_at, created_by, send_count
  ) values (
    v_name, v_email, decode(p_token_hash, 'hex'), p_kind, v_sector, v_message,
    now() + make_interval(days => v_days), v_actor, 0
  ) returning id into v_id;

  insert into public.explore_verification_invitation_events (invitation_id, event, actor_user_id, metadata)
  values (v_id, 'created', v_actor, jsonb_build_object('channel', 'email'));
  perform public.admin_log_action('explore_verification.invitation_email_created', 'explore', 'explore_verification_invitation',
    v_id, null, '', null, null,
    jsonb_build_object('kind', p_kind, 'suggestedSector', v_sector, 'validDays', v_days,
      'email', public.explore_verification_mask_email(v_email)));
  return public.explore_verification_external_payload(v_id);
end;
$$;

-- A new link for an email invitation (the old one stops working). Once a day.
create or replace function public.admin_explore_verification_external_relink(p_invitation_id uuid, p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := public.explore_verification_require('explore_verification.invite');
  v public.explore_verification_invitations%rowtype;
begin
  if coalesce(p_token_hash, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'The invitation link could not be made. Try again.';
  end if;
  select * into v from public.explore_verification_invitations where id = p_invitation_id for update;
  if v.id is null or v.external_email = '' then
    raise exception 'This invitation was not found.';
  end if;
  if v.status <> 'active' or v.recipient_user_id is not null then
    raise exception 'Only an open, unclaimed invitation can be sent again.';
  end if;
  if v.expires_at <= now() then
    raise exception 'This invitation has expired; extend it first.';
  end if;
  if v.send_count > 0 and v.last_sent_at > now() - interval '24 hours' then
    raise exception 'An invitation can be resent once a day.';
  end if;
  update public.explore_verification_invitations set token_hash = decode(p_token_hash, 'hex'), updated_at = now()
  where id = v.id;
  return public.explore_verification_external_payload(v.id);
end;
$$;

-- The Edge Function reports that Resend accepted the email.
create or replace function public.admin_explore_verification_external_sent(p_invitation_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := public.explore_verification_require('explore_verification.invite');
  v public.explore_verification_invitations%rowtype;
begin
  select * into v from public.explore_verification_invitations where id = p_invitation_id for update;
  if v.id is null or v.external_email = '' then
    raise exception 'This invitation was not found.';
  end if;
  update public.explore_verification_invitations
  set send_count = send_count + 1, last_sent_at = now(), updated_at = now() where id = v.id;
  insert into public.explore_verification_invitation_events (invitation_id, event, actor_user_id, metadata)
  values (v.id, case when v.send_count = 0 then 'sent' else 'resent' end, v_actor, jsonb_build_object('channel', 'email'));
end;
$$;

-- The invited person, signed in, opens the link from the email.
create or replace function public.explore_verification_claim_invitation(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_user uuid := public.explore_verification_current_user();
  v_email text;
  v_confirmed timestamptz;
  v public.explore_verification_invitations%rowtype;
begin
  if coalesce(p_token, '') !~ '^[A-Za-z0-9_-]{32,128}$' then
    raise exception 'This invitation link is not valid.';
  end if;
  select * into v from public.explore_verification_invitations
  where token_hash = sha256(convert_to(p_token, 'UTF8')) for update;
  if v.id is null then
    raise exception 'This invitation link is not valid. It may have been replaced by a newer email.';
  end if;
  if v.recipient_user_id = v_user then
    return jsonb_build_object('invitationId', v.id, 'status', v.status, 'alreadyClaimed', true);
  end if;
  if v.recipient_user_id is not null or v.token_used_at is not null then
    raise exception 'This invitation has already been used.';
  end if;
  if v.status <> 'active' then
    raise exception 'This invitation is no longer open.';
  end if;
  if v.expires_at <= now() then
    update public.explore_verification_invitations set status = 'expired', updated_at = now() where id = v.id;
    insert into public.explore_verification_invitation_events (invitation_id, event) values (v.id, 'expired');
    return jsonb_build_object('invitationId', v.id, 'status', 'expired');
  end if;

  select lower(email), email_confirmed_at into v_email, v_confirmed from auth.users where id = v_user;
  if v_email is distinct from lower(v.external_email) then
    raise exception 'This invitation was sent to %. Sign in with the account that uses that email, or add and confirm it on your account.',
      public.explore_verification_mask_email(v.external_email);
  end if;
  if v_confirmed is null then
    raise exception 'Confirm your email address first, then open the link again.';
  end if;
  if exists (select 1 from public.explore_verification_invitations
             where recipient_user_id = v_user and kind = v.kind and status = 'active' and expires_at > now()) then
    raise exception 'You already have an open invitation of this kind in Account Verification.';
  end if;

  update public.explore_verification_invitations
  set recipient_user_id = v_user, token_used_at = now(), updated_at = now()
  where id = v.id;
  insert into public.explore_verification_invitation_events (invitation_id, event, actor_user_id, metadata)
  values (v.id, 'viewed', v_user, jsonb_build_object('channel', 'email'));
  perform public.explore_verification_log(v_user, 'user', 'invitation_received', null, null, v.id);
  return jsonb_build_object('invitationId', v.id, 'status', 'active', 'kind', v.kind);
end;
$$;

-- ---------------------------------------------------------------------------
-- The invitation list and analytics, now with email invitations.
-- ---------------------------------------------------------------------------

create or replace function public.admin_explore_verification_invitations(
  p_status text default 'open',
  p_kind text default null,
  p_search text default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_pattern text := public.admin_like_pattern(p_search);
  v_status text := coalesce(nullif(p_status, ''), 'open');
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_result jsonb;
begin
  perform public.explore_verification_require('explore_verification.view');

  with filtered as (
    select invitation.*,
      public.explore_verification_invitation_status(invitation.status, invitation.expires_at) as shown_status,
      profile.display_name, profile.username
    from public.explore_verification_invitations invitation
    left join public.explore_profiles profile on profile.user_id = invitation.recipient_user_id
    where (p_kind is null or invitation.kind = p_kind)
      and (v_status = 'all'
        or (v_status = 'open' and invitation.status = 'active' and invitation.expires_at > now())
        or (v_status <> 'open' and public.explore_verification_invitation_status(invitation.status, invitation.expires_at) = v_status))
      and (v_pattern is null
        or lower(coalesce(profile.display_name, '')) like v_pattern
        or lower(coalesce(profile.username, '')) like v_pattern
        or lower(invitation.external_name) like v_pattern
        or lower(invitation.external_email) like v_pattern
        or (invitation.recipient_user_id is not null
            and lower(public.kunthai_public_user_id_from_uuid(invitation.recipient_user_id)) like v_pattern))
  ),
  page as (
    select * from filtered order by created_at desc limit v_limit offset greatest(coalesce(p_offset, 0), 0)
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', page.id,
        'userId', page.recipient_user_id,
        'displayName', coalesce(page.display_name, page.external_name, ''),
        'username', coalesce(page.username, ''),
        'publicUserId', case when page.recipient_user_id is null then '' else public.kunthai_public_user_id_from_uuid(page.recipient_user_id) end,
        'byEmail', page.external_email <> '',
        'externalName', page.external_name,
        'email', public.explore_verification_mask_email(page.external_email),
        'emailSent', page.external_email = '' or page.send_count > 0,
        'claimed', page.recipient_user_id is not null,
        'kind', page.kind,
        'suggestedSector', page.suggested_sector,
        'message', page.message,
        'status', page.shown_status,
        'expiresAt', page.expires_at,
        'createdAt', page.created_at,
        'createdBy', case when page.created_by is null then '' else public.explore_verification_staff_name(page.created_by) end,
        'sendCount', page.send_count,
        'lastSentAt', page.last_sent_at,
        'batchId', page.batch_id,
        'acceptedAt', page.accepted_at,
        'declinedAt', page.declined_at,
        'applicationId', page.application_id,
        'applicationReference', application.reference,
        'applicationStatus', application.status,
        'presentedAt', (select min(event.created_at) from public.explore_verification_invitation_events event
          where event.invitation_id = page.id and event.event = 'presented'),
        'viewedAt', (select min(event.created_at) from public.explore_verification_invitation_events event
          where event.invitation_id = page.id and event.event = 'viewed'),
        'laterCount', (select count(*) from public.explore_verification_invitation_events event
          where event.invitation_id = page.id and event.event = 'later')
      ) order by page.created_at desc)
      from page
      left join public.explore_verification_applications application on application.id = page.application_id
    ), '[]'::jsonb)
  ) into v_result;
  return v_result;
end;
$$;

create or replace function public.admin_explore_verification_invitation_analytics(p_days integer default 90)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_since timestamptz := now() - make_interval(days => least(greatest(coalesce(p_days, 90), 1), 3650));
begin
  perform public.explore_verification_require('explore_verification.view');
  return (
    with scoped as (
      select invitation.id, invitation.kind, invitation.suggested_sector, invitation.batch_id, invitation.created_at,
        public.explore_verification_invitation_status(invitation.status, invitation.expires_at) as shown_status,
        invitation.application_id, invitation.external_email <> '' as by_email,
        invitation.recipient_user_id is not null as claimed
      from public.explore_verification_invitations invitation
      where invitation.created_at >= v_since
    ),
    reached as (
      select scoped.*,
        exists (select 1 from public.explore_verification_invitation_events event where event.invitation_id = scoped.id and event.event = 'presented') as was_presented,
        exists (select 1 from public.explore_verification_invitation_events event where event.invitation_id = scoped.id and event.event = 'viewed') as was_viewed,
        exists (select 1 from public.explore_verification_invitation_events event where event.invitation_id = scoped.id and event.event = 'later') as was_later,
        exists (select 1 from public.explore_verification_invitation_events event where event.invitation_id = scoped.id and event.event = 'application_submitted') as was_submitted,
        exists (select 1 from public.explore_verification_invitation_events event where event.invitation_id = scoped.id and event.event = 'verification_approved') as was_approved,
        exists (select 1 from public.explore_verification_invitation_events event where event.invitation_id = scoped.id and event.event = 'verification_rejected') as was_rejected
      from scoped
    ),
    groups as (
      select case when kind = 'standard' then 'standard' else coalesce(suggested_sector, 'any') end as category, *
      from reached
    )
    select jsonb_build_object(
      'days', p_days,
      'funnel', jsonb_build_object(
        'sent', count(*),
        'presented', count(*) filter (where was_presented),
        'viewed', count(*) filter (where was_viewed or was_presented),
        'later', count(*) filter (where was_later),
        'accepted', count(*) filter (where shown_status = 'accepted'),
        'declined', count(*) filter (where shown_status = 'declined'),
        'expired', count(*) filter (where shown_status = 'expired'),
        'cancelled', count(*) filter (where shown_status = 'cancelled'),
        'open', count(*) filter (where shown_status = 'active'),
        'submitted', count(*) filter (where was_submitted),
        'approved', count(*) filter (where was_approved),
        'rejected', count(*) filter (where was_rejected)
      ),
      'byEmail', jsonb_build_object(
        'sent', count(*) filter (where by_email),
        'claimed', count(*) filter (where by_email and claimed),
        'accepted', count(*) filter (where by_email and shown_status = 'accepted'),
        'approved', count(*) filter (where by_email and was_approved)
      ),
      'byCategory', coalesce((
        select jsonb_object_agg(category, jsonb_build_object(
          'sent', sent, 'accepted', accepted, 'submitted', submitted, 'approved', approved))
        from (
          select category, count(*) as sent,
            count(*) filter (where shown_status = 'accepted') as accepted,
            count(*) filter (where was_submitted) as submitted,
            count(*) filter (where was_approved) as approved
          from groups group by category
        ) per_category
      ), '{}'::jsonb),
      'batches', coalesce((
        select jsonb_agg(batch order by (batch ->> 'createdAt') desc)
        from (
          select jsonb_build_object(
            'batchId', batch_id,
            'createdAt', min(created_at),
            'kind', min(kind),
            'suggestedSector', min(suggested_sector),
            'sent', count(*),
            'accepted', count(*) filter (where shown_status = 'accepted'),
            'approved', count(*) filter (where was_approved)
          ) as batch
          from reached where batch_id is not null
          group by batch_id
          order by min(created_at) desc
          limit 10
        ) recent
      ), '[]'::jsonb)
    )
    from groups
  );
end;
$$;

revoke all on function public.explore_verification_mask_email(text) from public, anon, authenticated;
revoke all on function public.explore_verification_clean_text(text) from public, anon, authenticated;
revoke all on function public.explore_verification_external_payload(uuid) from public, anon, authenticated;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.admin_explore_verification_create_external_invitation(text, text, text, text, text, integer, text)',
    'public.admin_explore_verification_external_relink(uuid, text)',
    'public.admin_explore_verification_external_sent(uuid)',
    'public.explore_verification_claim_invitation(text)'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end;
$$;
