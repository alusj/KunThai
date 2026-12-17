-- UrRide trips booked for later: reminders, the horn, "I'm on my way", and a
-- narrower busy rule (2026-12-09). Apply after
-- 20261112110500_no_self_booking_or_order.sql and
-- 20261015150000_urride_broadcast_bookings.sql.
--
-- 1. Busy means "working on a trip right now"
--    An operator is busy (no new "now" bookings) only while a trip is:
--      * arrived, start_requested, in_progress or paused; or
--      * accepted and booked for now, or the operator tapped "I'm on my way",
--        or the pickup is 20 minutes away or less (when the horn sounds).
--    Accepting a trip for later no longer makes the operator busy: until then
--    they keep getting bookings. A busy operator still gets bookings for
--    later (pickup more than 30 minutes away), including from passengers who
--    see them as "Busy" on the map.
--    transport_open_booking_eligible_fleets() and
--    transport_broadcast_candidates() take the pickup time as a new last
--    argument (default null = now). Callers that pass nothing keep working:
--    send_wave reads the time from the booking's first request, and
--    create_transport_open_booking() (the fallback) treats it as now.
--    create_transport_broadcast_booking() is the 20261015150000 version with
--    the pickup time passed to its two candidate lookups; nothing else in it
--    changed. The two guards for operators with more than one vehicle use the
--    same rule: accepting a trip on another vehicle
--    (transport_guard_operator_trip_context) and switching to it
--    (transport_guard_operator_work_context).
--
-- 2. "I'm on my way"
--    transport_trips.operator_on_way_at, set by
--    mark_transport_trip_on_the_way(trip) for an accepted trip, from 3 hours
--    before pickup. The passenger is told at once ("Your operator is on the
--    way") and the remaining reminders stop.
--
-- 3. Reminders (transport_trip_reminders_tick, every minute by pg_cron)
--    For a trip booked for later that is accepted, or a direct booking still
--    waiting for the operator's answer, while nobody tapped "I'm on my way":
--      * 24 hours before (only when it was booked/accepted more than a day
--        ahead), 60, 45 and 30 minutes before: an operator alert with the
--        normal sound;
--      * 20 minutes before: the alert with the UrRide horn; for a company
--        vehicle Fleet HQ is told too;
--      * 10 minutes before: the passenger is told the operator has not
--        confirmed (or answered), so they can find another operator.
--    Only the step that is due is sent (a late run never sends a burst of
--    old ones), each step once per trip (transport_trip_reminders), and none
--    within 10 minutes of the booking or acceptance.
--    The horn: the push is queued first under the alert's own dedupe key with
--    kind 'urride_request' (send-native-push plays kt_horn for it), so the
--    usual alert push (normal sound) finds it already queued and adds nothing.
--
-- Texts are English, like every server alert; the app shows them in the
-- user's language (src/i18n/tripReminders.js holds the same strings).
-- Adds a column, a table, functions and a cron job; no existing row changes.
-- Re-runnable.

begin;

alter table public.transport_trips
  add column if not exists operator_on_way_at timestamptz;

create index if not exists transport_trips_scheduled_at_idx
  on public.transport_trips (scheduled_at)
  where scheduled_at is not null;

create table if not exists public.transport_trip_reminders (
  trip_id uuid not null references public.transport_trips(id) on delete cascade,
  step text not null check (step in ('day', 'm60', 'm45', 'm30', 'm20', 'late')),
  sent_at timestamptz not null default now(),
  primary key (trip_id, step)
);

alter table public.transport_trip_reminders enable row level security;
revoke all on table public.transport_trip_reminders from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Busy rule

-- One trip: is the operator working on it right now?
create or replace function public.transport_trip_working_now(
  p_status text,
  p_scheduled_at timestamptz,
  p_on_way_at timestamptz
)
returns boolean
language sql
stable
set search_path = public
as $$
  select coalesce(p_status, '') in ('arrived', 'start_requested', 'in_progress', 'paused')
    or (
      coalesce(p_status, '') = 'accepted'
      and (
        p_scheduled_at is null
        or p_on_way_at is not null
        or p_scheduled_at <= now() + interval '20 minutes'
      )
    );
$$;

-- A pickup far enough away that an operator on a trip can still take it.
create or replace function public.transport_pickup_is_later(p_scheduled_at timestamptz)
returns boolean
language sql
stable
set search_path = public
as $$
  select p_scheduled_at is not null and p_scheduled_at > now() + interval '30 minutes';
$$;

create or replace function public.transport_operator_working_now(p_operator_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.transport_trips trip
    join public.transport_fleets fleet on fleet.id = trip.fleet_id
    where fleet.operator_id = p_operator_id
      and trip.status::text in ('accepted', 'arrived', 'start_requested', 'in_progress', 'paused')
      and public.transport_trip_working_now(trip.status::text, trip.scheduled_at, trip.operator_on_way_at)
  );
$$;

revoke all on function public.transport_trip_working_now(text, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.transport_pickup_is_later(timestamptz) from public, anon, authenticated;
revoke all on function public.transport_operator_working_now(uuid) from public, anon, authenticated;

-- The 20260905140000 guard, with the same rule for an operator's other
-- vehicles (their own, or a company's): accepting a trip there used to be
-- blocked by any accepted trip, even one booked for Friday. Now only by a trip
-- being worked right now, and never for a pickup later on. The other checks
-- are unchanged.
create or replace function public.transport_guard_operator_trip_context()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare v_operator uuid; v_active text;
begin
  if new.status not in ('accepted', 'arrived', 'start_requested', 'in_progress', 'paused') then return new; end if;
  if tg_op = 'UPDATE' then
    if old.status in ('accepted', 'arrived', 'start_requested', 'in_progress', 'paused') then
      if new.fleet_id is distinct from old.fleet_id then raise exception 'An ongoing trip cannot be moved to another fleet.'; end if;
      return new;
    end if;
  end if;
  select fleet.operator_id, fleet.active_status into v_operator, v_active from public.transport_fleets fleet where fleet.id = new.fleet_id;
  perform 1 from public.transport_operators where id = v_operator for update;
  -- Re-read after the operator lock, in case availability changed while waiting.
  select active_status into v_active from public.transport_fleets where id = new.fleet_id;
  if v_active is distinct from 'active' then raise exception 'Make this assigned fleet active before accepting a new trip.'; end if;
  if not public.transport_pickup_is_later(new.scheduled_at)
    and exists (select 1 from public.transport_trips trip join public.transport_fleets fleet on fleet.id = trip.fleet_id
      where fleet.operator_id = v_operator and fleet.id <> new.fleet_id and trip.id <> new.id
        and trip.status in ('accepted', 'arrived', 'start_requested', 'in_progress', 'paused')
        and public.transport_trip_working_now(trip.status::text, trip.scheduled_at, trip.operator_on_way_at)) then
    raise exception 'Complete your ongoing trip before accepting work for another company or solo fleet.';
  end if;
  return new;
end;
$$;

revoke all on function public.transport_guard_operator_trip_context() from public, anon, authenticated;

-- Switching to another vehicle (the live version of this guard), with the
-- same rule: only a trip being worked right now stops it, not one booked for
-- later. The other checks are unchanged.
create or replace function public.transport_guard_operator_work_context()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare v_user uuid;
begin
  if new.operator_id is null or (new.active_status <> 'active' and not coalesce(new.is_visible_to_passengers, false)) then return new; end if;
  select user_id into v_user from public.transport_operators where id = new.operator_id for update;
  if new.company_id is not null and not exists (
    select 1 from public.transport_company_members member where member.company_id = new.company_id and member.user_id = v_user
      and member.status = 'active' and member.service_status = 'active'
  ) then raise exception 'Your company membership is not active. Contact the company administrator.'; end if;
  if new.company_id is not null and not exists (
    select 1 from public.transport_operator_company_access where user_id = v_user and unlocked_at is not null
  ) then raise exception 'Accept the company invitation and complete company access before going active.'; end if;
  if exists (
    select 1 from public.transport_trips trip join public.transport_fleets fleet on fleet.id = trip.fleet_id
    where fleet.operator_id = new.operator_id and fleet.id <> new.id
      and trip.status in ('accepted', 'arrived', 'start_requested', 'in_progress', 'paused')
      and public.transport_trip_working_now(trip.status::text, trip.scheduled_at, trip.operator_on_way_at)
  ) then raise exception 'Complete your ongoing trip before making another company or solo fleet active.'; end if;
  update public.transport_fleets set active_status = 'offline', is_visible_to_passengers = false, updated_at = now()
  where operator_id = new.operator_id and id <> new.id and (active_status = 'active' or is_visible_to_passengers);
  return new;
end;
$$;

revoke all on function public.transport_guard_operator_work_context() from public, anon, authenticated;

-- The 20261112110500 version with the busy rule above and the pickup time.
drop function if exists public.transport_open_booking_eligible_fleets(uuid, text, text, text);

create or replace function public.transport_open_booking_eligible_fleets(
  p_uid uuid,
  p_trip_type text,
  p_fleet_type text,
  p_country text,
  p_scheduled_at timestamptz default null
)
 RETURNS TABLE(fleet_id uuid, operator_id uuid, operator_user_id uuid, is_active boolean, last_active_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
    fleet.id,
    operator.id,
    operator.user_id,
    lower(coalesce(fleet.active_status::text, '')) = 'active',
    fleet.last_active_at
  from public.transport_fleets fleet
  join public.transport_operators operator on operator.id = fleet.operator_id
  -- Enum columns are compared as text so '' never has to be cast to the enum.
  where lower(coalesce(fleet.fleet_type::text, '')) = p_fleet_type
    and (fleet.company_id is null or coalesce(fleet.is_visible_to_passengers, false))
    and upper(coalesce(fleet.country_iso::text, '')) = p_country
    -- The operator's trip controls decide (Accept rides / Accept deliveries
    -- on the dashboard), not the category chosen at registration.
    and (
      case when p_trip_type = 'ride'
        then coalesce(fleet.accepts_ride, lower(coalesce(fleet.service_category::text, 'transport')) in ('transport', 'both', 'ride only', 'ride and delivery'))
        else coalesce(fleet.accepts_delivery, lower(coalesce(fleet.service_category::text, '')) in ('delivery', 'both', 'delivery only', 'ride and delivery'))
      end
    )
    and operator.user_id is distinct from p_uid
    -- Nobody books themselves: a company owner's own fleets are left out too.
    and not exists (
      select 1 from public.transport_companies own_company
      where own_company.id = fleet.company_id
        and own_company.owner_user_id = p_uid
    )
    -- Admin enforcement: suspended or trip-restricted operators/companies.
    and not public.kunthai_enforcement_blocks('transport_operator', operator.id, 'trips')
    and (fleet.company_id is null or not public.kunthai_enforcement_blocks('transport_company', fleet.company_id, 'trips'))
    -- An operator working on a trip right now cannot take a "now" booking;
    -- a booking for later still reaches them. A trip accepted for later does
    -- not count until they leave for it (or 20 minutes before its pickup).
    and (
      public.transport_pickup_is_later(p_scheduled_at)
      or not public.transport_operator_working_now(operator.id)
    );
$function$;

revoke all on function public.transport_open_booking_eligible_fleets(uuid, text, text, text, timestamptz) from public, anon, authenticated;

-- The 20261015150000 version, plus the pickup time. Without one, a wave of
-- an existing booking reads it from the booking's first request.
drop function if exists public.transport_broadcast_candidates(uuid, text, text, text, double precision, double precision, numeric, uuid, integer);

create or replace function public.transport_broadcast_candidates(
  p_uid uuid,
  p_trip_type text,
  p_fleet_type text,
  p_country text,
  p_lat double precision,
  p_lng double precision,
  p_radius_km numeric,
  p_exclude_group uuid default null,
  p_limit integer default 30,
  p_scheduled_at timestamptz default null
)
returns table (fleet_id uuid, operator_id uuid, distance_km double precision)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_blocked uuid[] := '{}';
  v_pickup_at timestamptz := p_scheduled_at;
  v_later boolean;
begin
  if v_pickup_at is null and p_exclude_group is not null then
    select template.scheduled_at
      into v_pickup_at
    from public.transport_broadcast_bookings booking
    join public.transport_trips template on template.id = booking.template_trip_id
    where booking.open_booking_id = p_exclude_group;
  end if;
  v_later := public.transport_pickup_is_later(v_pickup_at);

  if to_regclass('public.explore_user_blocks') is not null then
    execute $q$
      select coalesce(array_agg(distinct case when blocker_id = $1 then blocked_id else blocker_id end), '{}'::uuid[])
      from public.explore_user_blocks
      where blocker_id = $1 or blocked_id = $1
    $q$ into v_blocked using p_uid;
  end if;

  return query
  select picked.fleet_id, picked.operator_id, picked.distance_km
  from (
    select distinct on (eligible.operator_id)
      eligible.fleet_id,
      eligible.operator_id,
      public.transport_open_booking_distance_km(p_lat, p_lng, location.lat, location.lng) as distance_km
    from public.transport_open_booking_eligible_fleets(p_uid, p_trip_type, p_fleet_type, p_country, v_pickup_at) eligible
    join public.transport_operator_locations location on location.operator_id = eligible.operator_user_id
    where eligible.is_active
      -- Online and free; or, for a pickup later on, on a trip (the app marks
      -- them 'busy' and not available while they work).
      and (
        (location.status::text = 'online' and coalesce((to_jsonb(location) ->> 'available')::boolean, true))
        or (v_later and location.status::text = 'busy')
      )
      and location.last_seen_at > now() - interval '2 minutes'
      and location.lat between -90 and 90
      and location.lng between -180 and 180
      and not (eligible.operator_user_id = any (v_blocked))
      and (
        p_exclude_group is null
        or not exists (
          select 1
          from public.transport_trips sent
          join public.transport_fleets sent_fleet on sent_fleet.id = sent.fleet_id
          where sent.open_booking_id = p_exclude_group
            and sent_fleet.operator_id = eligible.operator_id
        )
      )
    order by eligible.operator_id, distance_km
  ) picked
  where picked.distance_km <= p_radius_km
  order by picked.distance_km, picked.fleet_id
  limit greatest(1, least(coalesce(p_limit, 30), 30));
end;
$$;

revoke all on function public.transport_broadcast_candidates(uuid, text, text, text, double precision, double precision, numeric, uuid, integer, timestamptz) from public, anon, authenticated;

-- The 20261015150000 version; only its two candidate lookups now pass
-- p_scheduled_at.
create or replace function public.create_transport_broadcast_booking(
  p_trip_type text,
  p_fleet_type text,
  p_pickup_label text,
  p_pickup_lat double precision,
  p_pickup_lng double precision,
  p_destination_label text,
  p_destination_lat double precision default null,
  p_destination_lng double precision default null,
  p_offer_amount numeric default null,
  p_currency text default null,
  p_country_iso text default null,
  p_country_name text default null,
  p_passenger_name text default null,
  p_contact_phone text default null,
  p_package_description text default null,
  p_trip_note text default null,
  p_passenger_count integer default 1,
  p_estimated_distance_km numeric default null,
  p_scheduled_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_trip_type text := lower(trim(coalesce(p_trip_type, '')));
  v_fleet_type text := lower(trim(coalesce(p_fleet_type, '')));
  v_country text := upper(trim(coalesce(p_country_iso, '')));
  v_currency text := upper(trim(coalesce(p_currency, '')));
  v_group uuid := gen_random_uuid();
  v_radii numeric[] := public.transport_broadcast_radii();
  v_wave integer := 0;
  v_found integer := 0;
  v_name text;
  v_title text;
  v_passengers integer := greatest(1, coalesce(p_passenger_count, 1));
  v_max_passengers integer;
  v_template uuid;
  v_sent integer;
begin
  if v_uid is null then
    raise exception 'Sign in to book transport.';
  end if;
  if v_trip_type not in ('ride', 'delivery') then
    raise exception 'Choose ride or delivery.';
  end if;
  if v_fleet_type in ('van', 'taxi') then v_fleet_type := 'car'; end if;
  if v_fleet_type in ('bike', 'motorbike') then v_fleet_type := 'motorcycle'; end if;
  if v_fleet_type not in ('motorcycle', 'tricycle', 'car') then
    raise exception 'Choose a vehicle type.';
  end if;
  if nullif(trim(coalesce(p_pickup_label, '')), '') is null or p_pickup_lat is null or p_pickup_lng is null then
    raise exception 'Set your pickup point on the map so nearby operators can be found.';
  end if;
  if abs(p_pickup_lat) > 90 or abs(p_pickup_lng) > 180 then
    raise exception 'The pickup point is not valid.';
  end if;
  if nullif(trim(coalesce(p_destination_label, '')), '') is null then
    raise exception 'Add a drop-off point before sending.';
  end if;
  if p_offer_amount is null or p_offer_amount <= 0 then
    raise exception 'Add the fare you are offering.';
  end if;
  if length(v_currency) <> 3 then
    raise exception 'The fare currency is missing.';
  end if;
  if length(v_country) <> 2 then
    raise exception 'Choose your country in Settings before booking.';
  end if;
  if v_trip_type = 'delivery' and nullif(trim(coalesce(p_package_description, '')), '') is null then
    raise exception 'Describe the package before sending.';
  end if;

  if v_trip_type = 'ride' then
    v_max_passengers := case v_fleet_type when 'motorcycle' then 1 when 'tricycle' then 3 else 4 end;
    if v_passengers > v_max_passengers then
      raise exception 'Too many passengers for this vehicle.';
    end if;
  else
    v_passengers := 1;
  end if;

  if p_scheduled_at is not null
    and (p_scheduled_at < now() - interval '5 minutes' or p_scheduled_at > now() + interval '30 days') then
    raise exception 'Choose a pickup time within the next 30 days.';
  end if;

  -- Same abuse guard as open bookings: five per passenger every ten minutes.
  if (
    select count(distinct trip.open_booking_id)
    from public.transport_trips trip
    where trip.passenger_id = v_uid
      and trip.open_booking_id is not null
      and trip.created_at > now() - interval '10 minutes'
  ) >= 5 then
    raise exception 'Too many open bookings. Please wait a few minutes and try again.';
  end if;

  -- First ring that reaches anyone available.
  -- (A FOR loop variable would not outlive the loop, hence WHILE.)
  while v_wave < array_length(v_radii, 1) loop
    v_wave := v_wave + 1;
    select count(*) into v_found
    from public.transport_broadcast_candidates(v_uid, v_trip_type, v_fleet_type, v_country, p_pickup_lat, p_pickup_lng, v_radii[v_wave], null, 30, p_scheduled_at);
    exit when v_found > 0;
  end loop;

  if v_found = 0 then
    -- Nobody available within 30 km: nothing is created. The app then falls
    -- back to create_transport_open_booking (wider reach tiers).
    return jsonb_build_object(
      'open_booking_id', null, 'notified_count', 0, 'radius_km', null,
      'reach', 'none', 'mode', 'broadcast', 'trip_ids', '[]'::jsonb
    );
  end if;

  select coalesce(
    nullif(trim(coalesce(p_passenger_name, '')), ''),
    nullif(trim(coalesce(account.raw_user_meta_data ->> 'display_name', '')), ''),
    nullif(trim(coalesce(account.raw_user_meta_data ->> 'full_name', '')), ''),
    'Passenger'
  )
    into v_name
  from auth.users account
  where account.id = v_uid;

  v_title := case
    when v_trip_type = 'delivery' then 'Open delivery request'
    when v_passengers > 1 then 'Open ride request - ' || v_passengers || ' passengers'
    else 'Open ride request'
  end;

  perform public.transport_open_booking_lock(v_group);

  -- The booking row exists before any request, so the triggers know this is
  -- a broadcast booking from the first insert.
  insert into public.transport_broadcast_bookings (
    open_booking_id, passenger_id, trip_type, fleet_type, country_iso, pickup_lat, pickup_lng,
    status, wave, max_wave, radius_km, wave_started_at, wave_expires_at
  ) values (
    v_group, v_uid, v_trip_type, v_fleet_type, v_country, p_pickup_lat, p_pickup_lng,
    'searching', v_wave, array_length(v_radii, 1), v_radii[v_wave], now(), now() + interval '45 seconds'
  );

  -- The first request doubles as the template for later waves.
  with nearest as (
    select candidate.fleet_id
    from public.transport_broadcast_candidates(v_uid, v_trip_type, v_fleet_type, v_country, p_pickup_lat, p_pickup_lng, v_radii[v_wave], null, 30, p_scheduled_at) candidate
    order by candidate.distance_km
    limit 1
  )
  insert into public.transport_trips (
    passenger_id, passenger_name, fleet_id, trip_type, trip_mode, title,
    pickup_label, pickup_latitude, pickup_longitude,
    destination_label, destination_latitude, destination_longitude,
    contact_phone, package_description, trip_note, country, country_iso,
    booking_method, estimated_distance_km, fare_amount, fare_currency,
    scheduled_at, status, open_booking_id, broadcast_expires_at
  )
  select
    v_uid, coalesce(v_name, 'Passenger'), nearest.fleet_id, v_trip_type, v_trip_type, v_title,
    trim(p_pickup_label), p_pickup_lat, p_pickup_lng,
    trim(p_destination_label), p_destination_lat, p_destination_lng,
    nullif(trim(coalesce(p_contact_phone, '')), ''),
    case when v_trip_type = 'delivery' then nullif(trim(coalesce(p_package_description, '')), '') else null end,
    nullif(trim(coalesce(p_trip_note, '')), ''),
    coalesce(nullif(trim(coalesce(p_country_name, '')), ''), v_country), v_country,
    'distance', p_estimated_distance_km, round(p_offer_amount, 2), v_currency,
    p_scheduled_at, 'requested', v_group, now() + interval '60 seconds'
  from nearest
  returning id into v_template;

  update public.transport_broadcast_bookings
     set template_trip_id = v_template
   where open_booking_id = v_group;

  -- Everyone else in the ring (the template's operator is excluded), within
  -- the wave cap of 30.
  v_sent := 1 + public.transport_broadcast_send_wave(v_group, 29);

  update public.transport_broadcast_bookings
     set notified_count = v_sent
   where open_booking_id = v_group;

  return jsonb_build_object(
    'open_booking_id', v_group,
    'notified_count', v_sent,
    'radius_km', v_radii[v_wave],
    'reach', 'broadcast',
    'mode', 'broadcast',
    'wave', v_wave,
    'max_wave', array_length(v_radii, 1),
    'wave_expires_at', now() + interval '45 seconds',
    'trip_ids', (
      select coalesce(jsonb_agg(trip.id order by trip.created_at, trip.id), '[]'::jsonb)
      from public.transport_trips trip
      where trip.open_booking_id = v_group
    )
  );
end;
$$;

revoke all on function public.create_transport_broadcast_booking(
  text, text, text, double precision, double precision, text, double precision, double precision,
  numeric, text, text, text, text, text, text, text, integer, numeric, timestamptz
) from public, anon;
grant execute on function public.create_transport_broadcast_booking(
  text, text, text, double precision, double precision, text, double precision, double precision,
  numeric, text, text, text, text, text, text, text, integer, numeric, timestamptz
) to authenticated;

-- ---------------------------------------------------------------------------
-- "I'm on my way"

create or replace function public.mark_transport_trip_on_the_way(p_trip_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_trip public.transport_trips%rowtype;
begin
  if v_uid is null then
    raise exception 'Sign in to update this trip.';
  end if;

  select trip.*
    into v_trip
  from public.transport_trips trip
  join public.transport_fleets fleet on fleet.id = trip.fleet_id
  join public.transport_operators operator on operator.id = fleet.operator_id
  where trip.id = p_trip_id
    and operator.user_id = v_uid
  for update of trip;
  if not found then
    raise exception 'This trip was not found.';
  end if;
  if v_trip.status::text <> 'accepted' then
    raise exception 'This trip is no longer waiting for you.';
  end if;
  if v_trip.operator_on_way_at is not null then
    return jsonb_build_object('ok', true, 'trip', to_jsonb(v_trip));
  end if;
  if v_trip.scheduled_at is not null and v_trip.scheduled_at > now() + interval '3 hours' then
    raise exception 'You can tap this from 3 hours before pickup.';
  end if;

  update public.transport_trips
     set operator_on_way_at = now(),
         updated_at = now()
   where id = v_trip.id
   returning * into v_trip;

  if v_trip.passenger_id is not null then
    insert into public.transport_passenger_notifications (
      passenger_id, trip_id, fleet_id, notification_type, title, body
    ) values (
      v_trip.passenger_id,
      v_trip.id,
      v_trip.fleet_id,
      'operator_on_way',
      'Your operator is on the way',
      'Pickup from ' || coalesce(nullif(btrim(v_trip.pickup_label), ''), 'pickup') ||
        ' to ' || coalesce(nullif(btrim(v_trip.destination_label), ''), 'destination') || '.'
    );
  end if;

  return jsonb_build_object('ok', true, 'trip', to_jsonb(v_trip));
end;
$$;

revoke all on function public.mark_transport_trip_on_the_way(uuid) from public, anon;
grant execute on function public.mark_transport_trip_on_the_way(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Reminders

create or replace function public.transport_trip_reminders_tick()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_trip record;
  v_minutes numeric;
  v_waiting boolean;
  v_since timestamptz;
  v_step text;
  v_claimed uuid;
  v_title text;
  v_body text;
  v_alert uuid;
  v_sent integer := 0;
begin
  for v_trip in
    select
      trip.id,
      trip.status::text as status,
      trip.scheduled_at,
      trip.created_at,
      trip.operator_accepted_at,
      trip.passenger_id,
      trip.fleet_id,
      coalesce(nullif(btrim(trip.pickup_label), ''), 'pickup') as pickup,
      coalesce(nullif(btrim(trip.destination_label), ''), 'destination') as destination,
      fleet.operator_id,
      fleet.company_id,
      fleet.company_fleet_id,
      operator.user_id as operator_user_id,
      nullif(btrim(operator.full_name), '') as operator_name
    from public.transport_trips trip
    join public.transport_fleets fleet on fleet.id = trip.fleet_id
    left join public.transport_operators operator on operator.id = fleet.operator_id
    where trip.scheduled_at is not null
      and trip.scheduled_at > now()
      and trip.scheduled_at <= now() + interval '24 hours'
      and trip.operator_on_way_at is null
      and (
        trip.status::text = 'accepted'
        -- A direct booking still waiting for this operator's answer. Open
        -- (broadcast) requests expire within minutes and are left alone.
        or (
          trip.status::text in ('requested', 'waiting_operator', 'pending_confirmation')
          and trip.open_booking_id is null
        )
      )
  loop
    begin
      v_claimed := null;
      v_minutes := extract(epoch from (v_trip.scheduled_at - now())) / 60.0;
      v_waiting := v_trip.status <> 'accepted';
      v_since := case
        when v_waiting then v_trip.created_at
        else coalesce(v_trip.operator_accepted_at, v_trip.created_at)
      end;
      v_step := case
        when v_minutes <= 10 then 'late'
        when v_minutes <= 20 then 'm20'
        when v_minutes <= 30 then 'm30'
        when v_minutes <= 45 then 'm45'
        when v_minutes <= 60 then 'm60'
        -- The day before: only for a trip booked (or accepted) more than a
        -- day ahead, and only in the first hour of that window.
        when v_minutes > 1380 and v_since < v_trip.scheduled_at - interval '24 hours' then 'day'
        else null
      end;
      -- Nothing within 10 minutes of booking or accepting: they just saw it.
      if v_step is null or v_since > now() - interval '10 minutes' then
        continue;
      end if;

      insert into public.transport_trip_reminders (trip_id, step)
      values (v_trip.id, v_step)
      on conflict do nothing
      returning trip_id into v_claimed;
      if v_claimed is null then
        continue;
      end if;

      if v_step = 'late' then
        if v_trip.passenger_id is not null then
          insert into public.transport_passenger_notifications (
            passenger_id, trip_id, fleet_id, notification_type, title, body
          ) values (
            v_trip.passenger_id,
            v_trip.id,
            v_trip.fleet_id,
            case when v_waiting then 'operator_not_answered' else 'operator_not_confirmed' end,
            case when v_waiting then 'The operator hasn''t answered yet' else 'Your operator hasn''t confirmed yet' end,
            'Pickup in 10 minutes, from ' || v_trip.pickup || ' to ' || v_trip.destination ||
              '. Open the trip to find another operator if you need to.'
          );
        end if;
      elsif v_trip.operator_id is not null then
        v_title := case
          when v_waiting then case v_step
            when 'day' then 'Answer this booking: pickup tomorrow'
            when 'm60' then 'Answer this booking: pickup in 1 hour'
            when 'm45' then 'Answer this booking: pickup in 45 minutes'
            when 'm30' then 'Answer this booking: pickup in 30 minutes'
            else 'Answer this booking: pickup in 20 minutes'
          end
          else case v_step
            when 'day' then 'Trip tomorrow'
            when 'm60' then 'Pickup in 1 hour'
            when 'm45' then 'Pickup in 45 minutes'
            when 'm30' then 'Pickup in 30 minutes'
            else 'Time to go: pickup in 20 minutes'
          end
        end;
        v_body := case
          when v_waiting then 'From ' || v_trip.pickup || ' to ' || v_trip.destination || '. Accept or decline it.'
          else 'From ' || v_trip.pickup || ' to ' || v_trip.destination || '. Tap I''m on my way when you leave.'
        end;
        v_alert := gen_random_uuid();

        -- 20 minutes: the horn. Queued first under the alert's own key; the
        -- alert's usual push (push_queue_urride_operator_alert) then adds
        -- nothing.
        if v_step = 'm20'
          and v_trip.operator_user_id is not null
          and public.push_transport_recipient_allows(v_trip.operator_user_id) then
          insert into public.push_outbox (user_id, title, body, route, kind, dedupe_key)
          values (
            v_trip.operator_user_id,
            coalesce(nullif(public.push_short_text(v_title, 100), ''), 'UrRide'),
            public.push_short_text(v_body, 180),
            public.push_urride_trip_route(v_trip.id::text, v_trip.operator_user_id, v_trip.operator_id),
            'urride_request',
            'urride_operator_alert:' || v_alert::text
          )
          on conflict (dedupe_key) do nothing;
        end if;

        insert into public.transport_operator_alerts (
          id, operator_id, fleet_id, alert_type, title, body, action_label, action_target
        ) values (
          v_alert, v_trip.operator_id, v_trip.fleet_id, 'system', v_title, v_body, 'Open trip', v_trip.id::text
        );

        -- A company vehicle: Fleet HQ hears about it at 20 minutes too.
        if v_step = 'm20' and v_trip.company_id is not null and v_trip.company_fleet_id is not null then
          insert into public.transport_company_activities (
            company_id, actor_user_id, activity_type, title, body, metadata
          ) values (
            v_trip.company_id,
            null,
            'trip_not_confirmed',
            case when v_waiting then 'Booking not answered: pickup in 20 minutes' else 'Driver hasn''t confirmed a pickup' end,
            case
              when v_waiting then coalesce(v_trip.operator_name, 'The driver') ||
                ' hasn''t answered this booking. Pickup in 20 minutes, from ' || v_trip.pickup || ' to ' || v_trip.destination || '.'
              else coalesce(v_trip.operator_name, 'The driver') ||
                ' hasn''t said they''re on the way. Pickup in 20 minutes, from ' || v_trip.pickup || ' to ' || v_trip.destination || '.'
            end,
            jsonb_build_object(
              'tripId', v_trip.id,
              'fleetId', v_trip.fleet_id,
              'operatorName', v_trip.operator_name,
              'scheduledAt', v_trip.scheduled_at,
              'status', v_trip.status
            )
          );
        end if;
      end if;

      v_sent := v_sent + 1;
    exception when others then
      raise warning 'transport_trip_reminders_tick skipped trip %: %', v_trip.id, sqlerrm;
    end;
  end loop;

  -- Reminder records are only needed until the pickup has passed.
  if random() < 0.02 then
    delete from public.transport_trip_reminders where sent_at < now() - interval '3 days';
  end if;

  return v_sent;
end;
$$;

revoke all on function public.transport_trip_reminders_tick() from public, anon, authenticated;

commit;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      execute $cron$select cron.unschedule(jobid) from cron.job where jobname = 'urride-trip-reminders'$cron$;
      execute $cron$select cron.schedule('urride-trip-reminders', '* * * * *', 'select public.transport_trip_reminders_tick()')$cron$;
    exception when others then
      raise notice 'trip reminders not scheduled: %', sqlerrm;
    end;
  end if;
end;
$$;
