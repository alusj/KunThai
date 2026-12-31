-- Pre-launch security hardening (audit of 2026-12-31).
--
-- 1. Blocked posts stay blocked: the app can no longer un-block a post that
--    KunThai removed, and an admin's "remove" now sticks on text, photo and
--    video posts (the trigger used to overwrite or refuse it).
-- 2. Signed-in people no longer read posts KunThai removed (blocked), except
--    their own and admins.
-- 3. Sellers can read their UrMall boosts but no longer write them directly;
--    boosts are created and paid for only through the promotion functions.
-- 4. Internal helper functions that were callable by anyone are closed.
-- 5. Looking an account up by KunThai ID no longer returns the phone number,
--    the e-mail address or the street address.
-- 6. The signup check is throttled like the account finder, so it can't be
--    used to list which phone numbers and e-mails have accounts.
-- 7. Native Facebook sign-in only joins an existing account by e-mail when
--    that account's e-mail is confirmed (stops pre-account takeover).
-- 8. A shared rate-limit counter for the server (Vercel API, edge functions).

-- 1. Moderation status ---------------------------------------------------------

create or replace function public.normalize_explore_swip_video_post()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
declare
  has_video boolean;
  is_advert boolean;
  requested_moderation_status text;
  -- The app writes as anon/authenticated. Admin functions (security definer),
  -- the service role and the server write as other roles.
  privileged boolean := current_user not in ('anon', 'authenticated');
  was_blocked boolean := tg_op = 'UPDATE' and lower(coalesce(old.moderation_status, '')) = 'blocked';
begin
  has_video := nullif(btrim(coalesce(new.video_url, '')), '') is not null;
  is_advert := new.post_type = 'advert'
    or new.category = 'advert'
    or coalesce(new.media_meta, '{}'::jsonb) ? 'advert';
  requested_moderation_status := lower(btrim(coalesce(new.moderation_status, '')));

  if has_video then
    if privileged and requested_moderation_status = 'blocked' then
      new.moderation_status := 'blocked';
    elsif was_blocked and not privileged then
      -- Only KunThai can restore a removed video.
      new.moderation_status := 'blocked';
    elsif requested_moderation_status = 'blocked' then
      raise exception 'This video cannot be published because it violates KunThai safety rules';
    elsif requested_moderation_status = 'approved' then
      new.moderation_status := 'approved';
    elsif tg_op = 'UPDATE'
      and new.video_url is not distinct from old.video_url
      and requested_moderation_status = 'legacy'
    then
      new.moderation_status := 'legacy';
    else
      new.moderation_status := 'pending';
    end if;

    if is_advert then
      new.feed_scope := case when new.feed_scope = 'connections' then 'connections' else 'feed' end;
      new.post_type := 'advert';
      new.category := 'advert';
    else
      new.feed_scope := 'swip';
      new.post_type := 'video';
      new.category := 'swip';
    end if;

    new.video_trim_start := greatest(0, coalesce(new.video_trim_start, 0));
    new.video_trim_end := least(
      new.video_trim_start + 15,
      greatest(new.video_trim_start + 0.5, coalesce(new.video_trim_end, new.video_trim_start + 15))
    );
  else
    if (privileged and requested_moderation_status = 'blocked') or (was_blocked and not privileged) then
      new.moderation_status := 'blocked';
    elsif was_blocked and privileged and requested_moderation_status not in ('', 'blocked') then
      -- An admin restoring a removed text or photo post.
      new.moderation_status := 'not_required';
    elsif was_blocked then
      new.moderation_status := 'blocked';
    else
      new.moderation_status := 'not_required';
    end if;
    new.video_trim_start := null;
    new.video_trim_end := null;

    if new.feed_scope = 'swip' then
      new.feed_scope := 'feed';
      new.post_type := 'post';
      new.category := 'urfeed';
    end if;
  end if;

  return new;
end;
$function$;

-- 2. Removed posts are not readable by other people -------------------------

drop policy if exists "removed posts are hidden from other people" on public.explore_posts;
create policy "removed posts are hidden from other people"
on public.explore_posts
as restrictive
for select
to anon, authenticated
using (
  coalesce(moderation_status, '') <> 'blocked'
  or user_id = (select auth.uid())
  or (select public.is_kunthai_admin())
);

-- 3. UrMall boosts: read only for sellers -----------------------------------

drop policy if exists "business owners manage promotions" on public.marketplace_promotions;
drop policy if exists "business owners manage marketplace promotions" on public.marketplace_promotions;
drop policy if exists "business owners read promotions" on public.marketplace_promotions;
create policy "business owners read promotions" on public.marketplace_promotions
  for select to authenticated
  using (exists (select 1 from public.marketplace_businesses b where b.id = business_id and b.user_id = (select auth.uid())));
revoke insert, update, delete on public.marketplace_promotions from anon, authenticated;

-- 4. Internal helpers ---------------------------------------------------------

do $$
begin
  if to_regprocedure('public.urmall_service_job_notify(public.service_job_requests, uuid, text)') is not null then
    revoke all on function public.urmall_service_job_notify(public.service_job_requests, uuid, text) from public, anon, authenticated;
  end if;
  if to_regprocedure('public.add_table_to_supabase_realtime(text)') is not null then
    revoke all on function public.add_table_to_supabase_realtime(text) from public, anon, authenticated;
  end if;
end;
$$;

-- 5. Account lookup by KunThai ID: no phone, e-mail or street address -------

create or replace function public.lookup_kunthai_account_by_public_id(input_public_id text)
returns table (
  user_id uuid,
  public_id text,
  full_name text,
  username text,
  phone text,
  city text,
  avatar_url text,
  source text
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  requested_id text := upper(regexp_replace(coalesce(input_public_id, ''), '[^A-Za-z0-9]', '', 'g'));
  matched_user_id uuid;
begin
  if auth.uid() is null or requested_id = '' then
    return;
  end if;

  if left(requested_id, 3) <> 'KTU' and length(requested_id) >= 4 then
    requested_id := 'KTU' || requested_id;
  end if;

  select identity.user_id
  into matched_user_id
  from public.kunthai_account_identities identity
  where upper(regexp_replace(identity.public_user_id, '[^A-Za-z0-9]', '', 'g')) = requested_id
  limit 1;

  if matched_user_id is null then
    return;
  end if;

  return query
  select
    users.id as user_id,
    public.kunthai_public_user_id_from_uuid(users.id) as public_id,
    coalesce(
      nullif(profiles.display_name, ''),
      nullif(users.raw_user_meta_data->>'display_name', ''),
      nullif(users.raw_user_meta_data->>'full_name', ''),
      nullif(users.raw_user_meta_data->>'name', ''),
      'KunThai account'
    ) as full_name,
    coalesce(
      nullif(profiles.username, ''),
      nullif(users.raw_user_meta_data->>'username', ''),
      nullif(users.raw_user_meta_data->>'preferred_username', ''),
      'user'
    ) as username,
    null::text as phone,
    coalesce(nullif(users.raw_user_meta_data->>'city', ''), '') as city,
    coalesce(
      nullif(profiles.avatar_url, ''),
      nullif(users.raw_user_meta_data->>'avatar_url', ''),
      nullif(users.raw_user_meta_data->>'picture', '')
    ) as avatar_url,
    'kunthai_account'::text as source
  from auth.users users
  left join public.explore_profiles profiles on profiles.user_id = users.id
  where users.id = matched_user_id
  limit 1;
end;
$$;

revoke all on function public.lookup_kunthai_account_by_public_id(text) from public, anon;
grant execute on function public.lookup_kunthai_account_by_public_id(text) to authenticated;

-- 6. Signup check throttled ---------------------------------------------------

create or replace function public.preflight_kunthai_signup(
  input_email text,
  input_phone text,
  input_country text
)
returns table (
  allowed boolean,
  conflict_code text
)
language plpgsql
security definer
set search_path = public, auth, pg_catalog
as $$
declare
  requested_email text := public.normalize_kunthai_email(input_email);
  requested_phone text := public.normalize_kunthai_phone(input_phone, input_country);
  current_user_id uuid := auth.uid();
  request_fingerprint_value text := public.kunthai_request_fingerprint();
  requested_phone_hash text := public.kunthai_hash_identity(requested_phone);
  requested_email_hash text := public.kunthai_hash_identity(requested_email);
  fingerprint_attempts integer := 0;
  identity_attempts integer := 0;
  phone_taken boolean := false;
  email_taken boolean := false;
begin
  if requested_email is null and requested_phone is null then
    return query select false, 'invalid_identity'::text;
    return;
  end if;

  if input_phone is not null and requested_phone is null then
    return query select false, 'invalid_identity'::text;
    return;
  end if;

  select count(*) into fingerprint_attempts
  from public.kunthai_account_recovery_throttle attempts
  where attempts.request_kind = 'preflight'
    and attempts.request_fingerprint = request_fingerprint_value
    and attempts.attempted_at >= now() - interval '15 minutes';

  select count(*) into identity_attempts
  from public.kunthai_account_recovery_throttle attempts
  where attempts.request_kind = 'preflight'
    and attempts.attempted_at >= now() - interval '15 minutes'
    and (
      (requested_phone_hash is not null and attempts.phone_hash = requested_phone_hash)
      or (requested_email_hash is not null and attempts.email_hash = requested_email_hash)
    );

  if fingerprint_attempts >= 20 or identity_attempts >= 8 then
    return query select false, 'rate_limited'::text;
    return;
  end if;

  insert into public.kunthai_account_recovery_throttle (
    request_kind, request_fingerprint, phone_hash, email_hash, actor_user_id
  ) values (
    'preflight', request_fingerprint_value, requested_phone_hash, requested_email_hash, current_user_id
  );

  if requested_phone is not null then
    select exists (
      select 1
      from public.kunthai_account_identities identity_record
      where identity_record.normalized_phone = requested_phone
        and (current_user_id is null or identity_record.user_id <> current_user_id)
    ) into phone_taken;
  end if;

  if phone_taken then
    return query select false, 'phone_exists'::text;
    return;
  end if;

  if requested_email is not null then
    select exists (
      select 1
      from public.kunthai_account_identities identity_record
      where identity_record.normalized_email = requested_email
        and (current_user_id is null or identity_record.user_id <> current_user_id)
    ) into email_taken;
  end if;

  if email_taken then
    return query select false, 'identity_unavailable'::text;
    return;
  end if;

  return query select true, null::text;
end;
$$;

revoke all on function public.preflight_kunthai_signup(text, text, text) from public;
grant execute on function public.preflight_kunthai_signup(text, text, text) to anon, authenticated;

-- 7. Native Facebook sign-in: confirmed e-mails only --------------------------

create or replace function public.kunthai_facebook_signin_lookup(p_facebook_id text, p_email text)
returns table (user_id uuid, email text, matched_by text)
language sql
stable
security definer
set search_path = ''
as $$
  (
    select u.id, u.email::text, 'facebook'::text
    from auth.identities i
    join auth.users u on u.id = i.user_id
    where i.provider = 'facebook'
      and i.provider_id = p_facebook_id
      and u.deleted_at is null
    limit 1
  )
  union all
  (
    select u.id, u.email::text, 'email'::text
    from auth.users u
    where coalesce(p_email, '') <> ''
      and lower(u.email) = lower(p_email)
      and u.deleted_at is null
      -- An unconfirmed e-mail may have been typed by someone else.
      and u.email_confirmed_at is not null
      and not exists (
        select 1 from auth.identities i
        where i.provider = 'facebook' and i.provider_id = p_facebook_id
      )
    limit 1
  );
$$;

revoke all on function public.kunthai_facebook_signin_lookup(text, text) from public, anon, authenticated;
grant execute on function public.kunthai_facebook_signin_lookup(text, text) to service_role;

-- 8. Shared rate-limit counter -------------------------------------------------

create table if not exists public.kunthai_rate_limit_hits (
  bucket text not null,
  subject text not null,
  hit_at timestamptz not null default now()
);

create index if not exists kunthai_rate_limit_hits_lookup_idx
  on public.kunthai_rate_limit_hits (bucket, subject, hit_at desc);

alter table public.kunthai_rate_limit_hits enable row level security;
revoke all on table public.kunthai_rate_limit_hits from public, anon, authenticated;
grant select, insert, delete on table public.kunthai_rate_limit_hits to service_role;

-- Records one hit and answers whether it is within the limit. Atomic per
-- (bucket, subject) thanks to the advisory lock, so parallel requests can't
-- all slip through. Only the server (service role) may call it.
create or replace function public.kunthai_rate_limit_hit(
  p_bucket text,
  p_subject text,
  p_window_seconds integer,
  p_max integer
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_bucket text := left(coalesce(p_bucket, ''), 64);
  v_subject text := left(coalesce(p_subject, ''), 128);
  v_count integer;
begin
  if v_bucket = '' or v_subject = '' or coalesce(p_max, 0) <= 0 then
    return true;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_bucket || ':' || v_subject, 0));

  select count(*) into v_count
  from public.kunthai_rate_limit_hits
  where bucket = v_bucket
    and subject = v_subject
    and hit_at >= now() - make_interval(secs => greatest(1, p_window_seconds));

  if v_count >= p_max then
    return false;
  end if;

  insert into public.kunthai_rate_limit_hits (bucket, subject) values (v_bucket, v_subject);

  -- Light clean-up on roughly one call in 500.
  if random() < 0.002 then
    delete from public.kunthai_rate_limit_hits where hit_at < now() - interval '2 days';
  end if;

  return true;
end;
$$;

revoke all on function public.kunthai_rate_limit_hit(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.kunthai_rate_limit_hit(text, text, integer, integer) to service_role;
