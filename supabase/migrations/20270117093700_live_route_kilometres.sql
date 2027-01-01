-- Live routing by distance (2027-01-01).
--
-- Live routes know the traffic and cost KunThai money for each request, so
-- each person has a distance balance: the first 100 km are free, once per
-- person, and more can be added with Visibility Credits (1 credit = 20 km).
-- Distance is used only while the person moves on a live route that really
-- knows the traffic, and it never expires.
--
-- Two switches, both OFF when this file is applied (live_route_settings):
--   enabled   live routing is there for everyone
--   buying    more distance can be bought with credits
-- `testers` have live routing while it is off for everyone else.
--
-- The app calls, as the signed-in person:
--   live_route_status()                     what to show
--   live_route_turn_on()                    first time: gives the free distance
--   live_route_buy(meters, request id)      takes the credits, adds the distance
--   live_route_progress(session, meters)    distance moved so far on a route
-- The route server calls, with the service role:
--   live_route_admit(person, session)       may this request reach Mapbox?
--   live_route_answered(session, traffic)   did the answer know the traffic?
--
-- A session is one live route. It keeps how far and when, never where.
-- Nothing is deleted from existing tables. Safe to run again.

create table if not exists public.live_route_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  buying boolean not null default false,
  testers uuid[] not null default '{}',
  free_meters integer not null default 100000 check (free_meters >= 0),
  meters_per_credit integer not null default 20000 check (meters_per_credit > 0),
  updated_at timestamptz not null default now()
);
insert into public.live_route_settings (id) values (true) on conflict (id) do nothing;

create table if not exists public.live_route_wallets (
  user_id uuid primary key references auth.users (id) on delete cascade,
  meters_left bigint not null default 0 check (meters_left >= 0),
  free_meters bigint not null default 0,
  bought_meters bigint not null default 0,
  used_meters bigint not null default 0,
  turned_on_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Who has had the free distance, as one-way hashes of their email and phone
-- (the hashes used for welcome credits). It stays after an account is deleted,
-- so a new account of the same person does not get it again.
create table if not exists public.live_route_free_claims (
  identity_hash text primary key,
  claimed_at timestamptz not null default now()
);

create table if not exists public.live_route_sessions (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  moved_meters integer not null default 0,
  charged_meters integer not null default 0,
  requests integer not null default 0,
  -- null until an answer came; false where there is no live traffic.
  traffic boolean,
  started_at timestamptz not null default now(),
  last_at timestamptz not null default now()
);
create index if not exists live_route_sessions_user_started_idx on public.live_route_sessions (user_id, started_at desc);

create table if not exists public.live_route_purchases (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  meters integer not null check (meters > 0),
  credits integer not null check (credits > 0),
  created_at timestamptz not null default now()
);
create index if not exists live_route_purchases_user_idx on public.live_route_purchases (user_id, created_at desc);

-- Only the functions below read or write these.
alter table public.live_route_settings enable row level security;
alter table public.live_route_wallets enable row level security;
alter table public.live_route_free_claims enable row level security;
alter table public.live_route_sessions enable row level security;
alter table public.live_route_purchases enable row level security;
revoke all on table public.live_route_settings, public.live_route_wallets, public.live_route_free_claims,
  public.live_route_sessions, public.live_route_purchases from public, anon, authenticated;
grant select, insert, update, delete on table public.live_route_settings, public.live_route_wallets, public.live_route_free_claims,
  public.live_route_sessions, public.live_route_purchases to service_role;

-- Live routing is for signed-in people: a guest has no lasting identity the
-- free distance could be counted against.
create or replace function public.live_route_is_open(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth, pg_temp
as $function$
  select exists (
    select 1
    from public.live_route_settings setting, auth.users person
    where person.id = p_user
      and person.is_anonymous is not true
      and (setting.enabled or p_user = any (setting.testers))
  );
$function$;
revoke all on function public.live_route_is_open(uuid) from public, anon, authenticated;

-- { available: false }, or
-- { available, buying, on, meters_left, free_meters, credits, meters_per_credit }
-- `on` is true once the person has turned live routing on; `free_meters` is
-- what turning it on for the first time gives this person (0 if already had).
create or replace function public.live_route_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth, pg_temp
as $function$
declare
  v_user uuid := auth.uid();
  v_setting public.live_route_settings;
  v_wallet public.live_route_wallets;
  v_free bigint := 0;
begin
  if v_user is null or not public.live_route_is_open(v_user) then
    return jsonb_build_object('available', false);
  end if;
  select * into v_setting from public.live_route_settings;
  select * into v_wallet from public.live_route_wallets where user_id = v_user;
  if v_wallet.user_id is null and not exists (
    select 1
    from auth.users person,
      lateral public.kunthai_credit_identity_hashes(person.email, person.phone, person.raw_user_meta_data) mine
      join public.live_route_free_claims claim on claim.identity_hash = mine.identity_hash
    where person.id = v_user
  ) then
    v_free := v_setting.free_meters;
  end if;
  return jsonb_build_object(
    'available', true,
    'buying', v_setting.buying,
    'on', v_wallet.user_id is not null,
    'meters_left', coalesce(v_wallet.meters_left, 0),
    'free_meters', v_free,
    'meters_per_credit', v_setting.meters_per_credit,
    'credits', coalesce((select balance from public.visibility_credit_wallets where user_id = v_user), 0)
  );
end;
$function$;
revoke all on function public.live_route_status() from public, anon;
grant execute on function public.live_route_status() to authenticated;

-- The first time gives the free distance, unless this person (by email or
-- phone) had it on an earlier account. Every later call changes nothing.
create or replace function public.live_route_turn_on()
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $function$
declare
  v_user uuid := auth.uid();
  v_free bigint;
  v_hashes text[];
  v_new integer := 0;
begin
  if v_user is null or not public.live_route_is_open(v_user) then
    return jsonb_build_object('available', false);
  end if;
  insert into public.live_route_wallets (user_id) values (v_user) on conflict (user_id) do nothing;
  if found then
    select free_meters into v_free from public.live_route_settings;
    select array_agg(mine.identity_hash) into v_hashes
    from auth.users person,
      lateral public.kunthai_credit_identity_hashes(person.email, person.phone, person.raw_user_meta_data) mine
    where person.id = v_user;
    -- All of this person's hashes must be new. Claiming and checking is one
    -- step, so two accounts turning it on at the same moment get it once.
    insert into public.live_route_free_claims (identity_hash)
    select unnest(coalesce(v_hashes, '{}')) on conflict (identity_hash) do nothing;
    get diagnostics v_new = row_count;
    if v_new = coalesce(cardinality(v_hashes), 0) then
      update public.live_route_wallets
      set meters_left = meters_left + v_free, free_meters = v_free, updated_at = now()
      where user_id = v_user;
    end if;
  end if;
  return public.live_route_status();
end;
$function$;
revoke all on function public.live_route_turn_on() from public, anon;
grant execute on function public.live_route_turn_on() to authenticated;

-- Takes the credits and adds the distance, both or neither. `p_request` is
-- made by the app for one tap on the button: sending it again (a lost answer,
-- a second tap) never takes credits twice.
create or replace function public.live_route_buy(p_meters integer, p_request uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $function$
declare
  v_user uuid := auth.uid();
  v_setting public.live_route_settings;
  v_credits integer;
begin
  if v_user is null or p_request is null or not public.live_route_is_open(v_user) then
    return jsonb_build_object('available', false);
  end if;
  select * into v_setting from public.live_route_settings;
  if not v_setting.buying then
    raise exception 'Adding distance is not open yet.' using errcode = 'P0001';
  end if;
  if p_meters is null or p_meters not in (100000, 200000, 400000) or p_meters % v_setting.meters_per_credit <> 0 then
    raise exception 'Choose one of the distances shown.' using errcode = 'P0001';
  end if;
  v_credits := p_meters / v_setting.meters_per_credit;

  -- One purchase at a time for a person.
  perform 1 from public.live_route_wallets where user_id = v_user for update;
  if not found then
    raise exception 'Turn on live routing first.' using errcode = 'P0001';
  end if;
  insert into public.live_route_purchases (id, user_id, meters, credits)
  values (p_request, v_user, p_meters, v_credits)
  on conflict (id) do nothing;
  if found then
    -- Refuses, and undoes the line above, when there are not enough credits.
    perform public.spend_visibility_credits(v_credits, 'urride', 'live_route', p_request, jsonb_build_object('meters', p_meters));
    update public.live_route_wallets
    set meters_left = meters_left + p_meters, bought_meters = bought_meters + p_meters, updated_at = now()
    where user_id = v_user;
  end if;
  return public.live_route_status();
end;
$function$;
revoke all on function public.live_route_buy(integer, uuid) from public, anon;
grant execute on function public.live_route_buy(integer, uuid) to authenticated;

-- How far the person has moved on this live route so far. It is a running
-- total, so a repeated or late call never counts a stretch twice.
create or replace function public.live_route_progress(p_session uuid, p_meters integer)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $function$
declare
  v_user uuid := auth.uid();
  v_session public.live_route_sessions;
  v_left bigint;
  v_moved integer;
  v_charge bigint := 0;
begin
  if v_user is null then
    return jsonb_build_object('available', false);
  end if;
  select meters_left into v_left from public.live_route_wallets where user_id = v_user for update;
  if not found then
    return jsonb_build_object('available', false);
  end if;
  select * into v_session from public.live_route_sessions where id = p_session and user_id = v_user for update;
  if found then
    -- A broken GPS reading cannot take more than a fast car could drive.
    v_moved := greatest(v_session.moved_meters, least(
      greatest(0, coalesce(p_meters, 0)),
      (extract(epoch from now() - v_session.started_at) * 70)::bigint + 200
    ))::integer;
    if v_session.traffic then
      v_charge := least(v_left, greatest(0, v_moved - v_session.charged_meters));
    end if;
    update public.live_route_sessions
    set moved_meters = v_moved, charged_meters = charged_meters + v_charge, last_at = now()
    where id = p_session;
    if v_charge > 0 then
      update public.live_route_wallets
      set meters_left = meters_left - v_charge, used_meters = used_meters + v_charge, updated_at = now()
      where user_id = v_user
      returning meters_left into v_left;
    end if;
  end if;
  return jsonb_build_object('available', true, 'meters_left', v_left);
end;
$function$;
revoke all on function public.live_route_progress(uuid, integer) from public, anon;
grant execute on function public.live_route_progress(uuid, integer) to authenticated;

-- May this person's route request go to Mapbox? About one request for each
-- kilometre moved, plus the few a route needs to get going, so what a person's
-- distance costs KunThai has a ceiling. { ok } or { ok: false, reason }:
--   off          not there, not turned on, or someone else's route
--   no_distance  the balance is used up
--   wait         too soon: keep the route already shown
--   resting      looked at many routes today without driving any
create or replace function public.live_route_admit(p_user uuid, p_session uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_left bigint;
  v_session public.live_route_sessions;
  v_unused integer;
begin
  if p_user is null or p_session is null or not public.live_route_is_open(p_user) then
    return jsonb_build_object('ok', false, 'reason', 'off');
  end if;
  select meters_left into v_left from public.live_route_wallets where user_id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'off');
  end if;
  if v_left <= 0 then
    return jsonb_build_object('ok', false, 'reason', 'no_distance');
  end if;

  select * into v_session from public.live_route_sessions where id = p_session for update;
  if not found then
    select count(*) into v_unused
    from public.live_route_sessions
    where user_id = p_user and started_at > now() - interval '1 day' and moved_meters < 500;
    if v_unused >= 15 then
      return jsonb_build_object('ok', false, 'reason', 'resting');
    end if;
    delete from public.live_route_sessions where user_id = p_user and started_at < now() - interval '90 days';
    insert into public.live_route_sessions (id, user_id) values (p_session, p_user)
    on conflict (id) do nothing
    returning * into v_session;
  end if;
  if v_session.user_id is distinct from p_user or v_session.started_at < now() - interval '1 day' then
    return jsonb_build_object('ok', false, 'reason', 'off');
  end if;
  if v_session.requests >= 3 + v_session.moved_meters / 1000 then
    return jsonb_build_object('ok', false, 'reason', 'wait');
  end if;
  update public.live_route_sessions set requests = requests + 1, last_at = now() where id = p_session;
  return jsonb_build_object('ok', true);
end;
$function$;
revoke all on function public.live_route_admit(uuid, uuid) from public, anon, authenticated;
grant execute on function public.live_route_admit(uuid, uuid) to service_role;

-- Distance counts only on routes whose answer really knew the traffic.
create or replace function public.live_route_answered(p_session uuid, p_traffic boolean)
returns void
language sql
security definer
set search_path = public, pg_temp
as $function$
  update public.live_route_sessions
  set traffic = coalesce(traffic, false) or coalesce(p_traffic, false)
  where id = p_session;
$function$;
revoke all on function public.live_route_answered(uuid, boolean) from public, anon, authenticated;
grant execute on function public.live_route_answered(uuid, boolean) to service_role;
