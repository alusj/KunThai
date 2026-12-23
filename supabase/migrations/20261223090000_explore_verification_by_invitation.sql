-- Explore Verification is by invitation (2026-12-23).
--
-- - Someone who reaches 5,000 followers is invited automatically to standard
--   verification: when that follow arrives, or when they open their own
--   profile (accounts already there).
-- - Officers invite anyone, to standard, professional or both, as before.
-- - An application can only start from an invitation.
--
-- Additive and safe to run again. Two settings on the 'explore_verification'
-- flag (admin_feature_flags.configuration) change it without a migration:
-- inviteAtFollowers (5000) and inviteOnly (true).

-- ---------------------------------------------------------------------------
-- 1. Automatic invitation
-- ---------------------------------------------------------------------------

-- Invites p_user to standard verification if they have reached the follower mark
-- and nothing stands in the way. Returns the new invitation, or null.
create or replace function public.explore_verification_auto_invite(p_user uuid, p_notify boolean default true)
returns uuid
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  cfg jsonb := public.explore_verification_config();
  v_mark integer := greatest(coalesce((cfg ->> 'inviteAtFollowers')::int, 5000), 1);
  v_cooldown timestamptz := now() - make_interval(days => (cfg ->> 'invitationCooldownDays')::int);
  v_expires timestamptz := now() + interval '60 days';
  v_id uuid;
begin
  if p_user is null then return null; end if;

  if not exists (select 1 from auth.users where id = p_user)
    -- Already verified, paused or taken away by KunThai. A badge from before
    -- this system (A1) may still be confirmed.
    or exists (select 1 from public.explore_verification_credentials
      where user_id = p_user and kind = 'standard'
        and (status in ('suspended', 'revoked')
          or (status = 'active' and assurance_level in ('A2', 'A3'))
          or (status = 'removed' and status_changed_at > v_cooldown)))
    or exists (select 1 from public.explore_verification_applications
      where user_id = p_user and kind = 'standard'
        and (status in ('draft', 'submitted', 'under_review', 'info_requested', 'resubmitted')
          or (status in ('rejected', 'withdrawn') and updated_at > v_cooldown)))
    or exists (select 1 from public.explore_verification_invitations
      where recipient_user_id = p_user and kind = 'standard'
        and ((status = 'active' and expires_at > now())
          or (status = 'declined' and declined_at > v_cooldown)
          or (status = 'cancelled' and cancelled_at > v_cooldown))) then
    return null;
  end if;

  -- Counted last: most follows of a verified or invited account end above.
  -- Stops at the mark, so a very popular account costs no more.
  if (select count(*) from (
        select 1 from public.explore_follows
        where following_id = p_user and follower_id <> p_user
        limit v_mark
      ) followers) < v_mark then
    return null;
  end if;

  -- An expired, still-active row would block the unique index.
  update public.explore_verification_invitations set status = 'expired', updated_at = now()
  where recipient_user_id = p_user and kind = 'standard' and status = 'active' and expires_at <= now();

  -- created_by stays empty: no officer sent this one.
  insert into public.explore_verification_invitations (recipient_user_id, kind, expires_at)
  values (p_user, 'standard', v_expires)
  on conflict do nothing
  returning id into v_id;
  if v_id is null then return null; end if;

  insert into public.explore_verification_invitation_events (invitation_id, event, metadata)
  values (v_id, 'created', jsonb_build_object('automatic', true)), (v_id, 'sent', jsonb_build_object('automatic', true));
  perform public.explore_verification_log(p_user, 'system', 'invitation_received', null, null, v_id);

  -- Told once, the first time; after that it only shows on their profile.
  if p_notify then
    perform public.explore_verification_notify(
      p_user, 'verification_invitation', 'Verification invitation',
      'KunThai has invited you to apply for verification.',
      'verification-auto-invite',
      jsonb_build_object('invitationId', v_id, 'kind', 'standard', 'expiresAt', v_expires, 'automatic', true,
        'firstName', public.explore_verification_first_name(p_user))
    );
  end if;
  return v_id;
end;
$$;

-- The app calls this when someone opens their own profile.
create or replace function public.explore_verification_check_invitation()
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  return public.explore_verification_auto_invite(public.explore_verification_current_user(), false) is not null;
end;
$$;

create or replace function public.explore_verification_on_follow()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    perform public.explore_verification_auto_invite(new.following_id);
  exception when others then
    -- An invitation is never a reason for a follow to fail.
    raise warning 'verification invitation not checked: %', sqlerrm;
  end;
  return null;
end;
$$;

drop trigger if exists explore_verification_on_follow on public.explore_follows;
create trigger explore_verification_on_follow
after insert on public.explore_follows
for each row execute function public.explore_verification_on_follow();

-- ---------------------------------------------------------------------------
-- 2. Applications start from an invitation
-- ---------------------------------------------------------------------------
create or replace function public.explore_verification_require_invitation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.source = 'user_application'
    and coalesce((public.explore_verification_config() ->> 'inviteOnly')::boolean, true) then
    raise exception 'Verification is by invitation. Your invitation appears at the top of your profile.';
  end if;
  return new;
end;
$$;

drop trigger if exists explore_verification_require_invitation on public.explore_verification_applications;
create trigger explore_verification_require_invitation
before insert on public.explore_verification_applications
for each row execute function public.explore_verification_require_invitation();

-- ---------------------------------------------------------------------------
-- 3. Access
-- ---------------------------------------------------------------------------
revoke all on function public.explore_verification_auto_invite(uuid, boolean) from public, anon, authenticated;
revoke all on function public.explore_verification_on_follow() from public, anon, authenticated;
revoke all on function public.explore_verification_require_invitation() from public, anon, authenticated;
revoke all on function public.explore_verification_check_invitation() from public, anon;
grant execute on function public.explore_verification_check_invitation() to authenticated;
