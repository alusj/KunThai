-- Contacts on KunThai (Explore > Connections > Import contacts).
--
-- The phone reads its own address book and sends the numbers and emails in it,
-- never the names. This answers which of them belong to a KunThai account, and
-- which number or email matched, so the app can show the contact as the person
-- saved it beside the account.
--
--   * signed-in, registered users only (guests are refused);
--   * up to 500 numbers and 500 emails a call (the app sends batches);
--   * nothing sent here is written anywhere;
--   * numbers arrive in full international form ("+23276123456") and emails in
--     lower case, exactly as kunthai_account_identities keeps them;
--   * deactivated accounts, and anyone who blocked or is blocked by the
--     caller, are left out;
--   * only public profile fields come back, plus whether the caller is
--     already connected.
--
-- match_contacts_to_kunthai_accounts stays: UrRide deliveries look up the one
-- number being typed with it.
--
-- Safe to run more than once.

create or replace function public.find_contacts_on_kunthai(
  p_phones text[],
  p_emails text[] default null
)
returns table (
  matched_phone text,
  matched_email text,
  user_id uuid,
  public_user_id text,
  display_name text,
  username text,
  avatar_url text,
  verified boolean,
  connected boolean
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null or public.kunthai_user_is_guest(v_me) then
    raise exception 'Sign in to import contacts.';
  end if;

  if coalesce(cardinality(p_phones), 0) > 500 or coalesce(cardinality(p_emails), 0) > 500 then
    raise exception 'Check up to 500 contacts at a time.';
  end if;

  return query
  select
    case when identity.normalized_phone = any (p_phones) then identity.normalized_phone end,
    case when identity.normalized_email = any (p_emails) then identity.normalized_email end,
    identity.user_id,
    coalesce(identity.public_user_id, ''),
    coalesce(nullif(btrim(prof.display_name), ''), nullif(btrim(identity.display_name), ''), ''),
    coalesce(prof.username, ''),
    coalesce(prof.avatar_url, ''),
    coalesce(prof.verified, false),
    (
      exists (
        select 1 from public.explore_follows follow
        where follow.follower_id = v_me and follow.following_id = identity.user_id
      )
      or exists (
        select 1 from public.explore_identity_connections connection
        where connection.connector_user_id = v_me
          and connection.target_type = 'profile'
          and connection.target_profile_user_id = identity.user_id
      )
    )
  from public.kunthai_account_identities identity
  left join public.explore_profiles prof on prof.user_id = identity.user_id
  where (identity.normalized_phone = any (p_phones) or identity.normalized_email = any (p_emails))
    and identity.user_id <> v_me
    and prof.deactivated_at is null
    and not public.kunthai_user_is_guest(identity.user_id)
    and not public.explore_has_blocked(v_me, identity.user_id)
    and not public.explore_has_blocked(identity.user_id, v_me);
end;
$$;

revoke all on function public.find_contacts_on_kunthai(text[], text[]) from public, anon;
grant execute on function public.find_contacts_on_kunthai(text[], text[]) to authenticated;
