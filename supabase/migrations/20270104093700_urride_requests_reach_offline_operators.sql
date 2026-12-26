-- UrRide: a booking reaches every operator of that service and vehicle, also
-- when KunThai is closed on their phone or their vehicle is switched Offline.
--
-- Until now an open booking went only to operators whose app had shared a
-- position in the last two minutes, whenever at least one such operator
-- existed; everyone with a closed app was skipped. Now:
--   * everyone who offers the service (ride / delivery) with that vehicle in
--     that country gets the request at once, at most 30 people at a time:
--     operators online now first, then by their last known distance;
--   * an open booking waits five minutes for an answer instead of about ninety
--     seconds, so somebody can hear the phone, open KunThai and accept;
--   * accepting switches the vehicle online by itself (a pickup for later is
--     accepted without going online);
--   * passengers can see and book an Offline company vehicle like a solo one.
-- Still left out: suspended or blocked people, the passenger's own vehicles,
-- operators on a trip right now (unless the pickup is later), and vehicles
-- their company archived, took back or has no plan for.

-- How long an open booking stays open for an answer.
create or replace function public.transport_broadcast_open_for()
returns interval
language sql
immutable
as $function$ select interval '5 minutes' $function$;

revoke all on function public.transport_broadcast_open_for() from public, anon, authenticated;

-- A company vehicle this operator could go online with right now: going
-- Offline hides it (is_visible_to_passengers), which says nothing about
-- whether the company still lets them drive it.
create or replace function public.transport_company_fleet_takes_requests(p_company_fleet_id uuid, p_operator_id uuid)
returns boolean
language sql
stable security definer
set search_path to 'public'
as $function$
  select exists (
    select 1
    from public.transport_company_fleets vehicle
    join public.transport_operators operator on operator.id = p_operator_id
    join public.transport_company_members member
      on member.company_id = vehicle.company_id
     and member.user_id = operator.user_id
     and member.status = 'active'
     and member.service_status = 'active'
    join public.transport_operator_company_access access
      on access.user_id = operator.user_id
     and access.unlocked_at is not null
    where vehicle.id = p_company_fleet_id
      and vehicle.archived_at is null
      and not coalesce(vehicle.plan_suspended, false)
      and lower(coalesce(vehicle.service_category::text, '')) <> 'rental'
      and public.transport_operator_holds_company_fleet(vehicle.id, operator.id)
  );
$function$;

revoke all on function public.transport_company_fleet_takes_requests(uuid, uuid) from public, anon;
grant execute on function public.transport_company_fleet_takes_requests(uuid, uuid) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.transport_open_booking_eligible_fleets(p_uid uuid, p_trip_type text, p_fleet_type text, p_country text, p_scheduled_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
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
    -- A vehicle without an account behind it can neither hear nor accept.
    and operator.user_id is not null
    -- A company vehicle that is Offline still gets requests while the company
    -- lets this operator drive it.
    and (
      fleet.company_id is null
      or coalesce(fleet.is_visible_to_passengers, false)
      or public.transport_company_fleet_takes_requests(fleet.company_fleet_id, operator.id)
    )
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

CREATE OR REPLACE FUNCTION public.transport_broadcast_candidates(p_uid uuid, p_trip_type text, p_fleet_type text, p_country text, p_lat double precision, p_lng double precision, p_radius_km numeric, p_exclude_group uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 30, p_scheduled_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(fleet_id uuid, operator_id uuid, distance_km double precision)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
declare
  v_blocked uuid[] := '{}';
  v_pickup_at timestamptz := p_scheduled_at;
begin
  if v_pickup_at is null and p_exclude_group is not null then
    select template.scheduled_at
      into v_pickup_at
    from public.transport_broadcast_bookings booking
    join public.transport_trips template on template.id = booking.template_trip_id
    where booking.open_booking_id = p_exclude_group;
  end if;

  if to_regclass('public.explore_user_blocks') is not null then
    execute $q$
      select coalesce(array_agg(distinct case when blocker_id = $1 then blocked_id else blocker_id end), '{}'::uuid[])
      from public.explore_user_blocks
      where blocker_id = $1 or blocked_id = $1
    $q$ into v_blocked using p_uid;
  end if;

  -- One vehicle per operator: the one they are online with, else the one they
  -- used last. Online with KunThai open first, then the nearest last known
  -- position; people without any position come last.
  return query
  select picked.fleet_id, picked.operator_id, picked.distance_km
  from (
    select distinct on (eligible.operator_id)
      eligible.fleet_id,
      eligible.operator_id,
      coalesce(
        eligible.is_active
          and location.status::text in ('online', 'busy')
          and location.last_seen_at > now() - interval '10 minutes',
        false
      ) as live,
      case when location.lat between -90 and 90 and location.lng between -180 and 180
        then public.transport_open_booking_distance_km(p_lat, p_lng, location.lat, location.lng)
      end as distance_km
    from public.transport_open_booking_eligible_fleets(p_uid, p_trip_type, p_fleet_type, p_country, v_pickup_at) eligible
    left join public.transport_operator_locations location on location.operator_id = eligible.operator_user_id
    where not (eligible.operator_user_id = any (v_blocked))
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
    order by eligible.operator_id, eligible.is_active desc, eligible.last_active_at desc nulls last, eligible.fleet_id
  ) picked
  where picked.distance_km is null or picked.distance_km <= p_radius_km
  order by picked.live desc, picked.distance_km nulls last, picked.fleet_id
  limit greatest(1, least(coalesce(p_limit, 30), 30));
end;
$function$;

CREATE OR REPLACE FUNCTION public.transport_broadcast_send_wave(p_open_booking_id uuid, p_limit integer DEFAULT 30)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_booking public.transport_broadcast_bookings%rowtype;
  v_count integer := 0;
begin
  select * into v_booking from public.transport_broadcast_bookings where open_booking_id = p_open_booking_id;
  if not found or v_booking.template_trip_id is null or coalesce(p_limit, 0) < 1 then
    return 0;
  end if;

  with inserted as (
    insert into public.transport_trips (
      passenger_id, passenger_name, fleet_id, trip_type, trip_mode, title,
      pickup_label, pickup_latitude, pickup_longitude,
      destination_label, destination_latitude, destination_longitude,
      contact_phone, package_description, trip_note, country, country_iso,
      booking_method, estimated_distance_km, fare_amount, fare_currency,
      scheduled_at, status, open_booking_id, broadcast_expires_at
    )
    select
      template.passenger_id, template.passenger_name, candidate.fleet_id, template.trip_type, template.trip_mode, template.title,
      template.pickup_label, template.pickup_latitude, template.pickup_longitude,
      template.destination_label, template.destination_latitude, template.destination_longitude,
      template.contact_phone, template.package_description, template.trip_note, template.country, template.country_iso,
      template.booking_method, template.estimated_distance_km, template.fare_amount, template.fare_currency,
      template.scheduled_at, 'requested', p_open_booking_id, greatest(v_booking.wave_expires_at, v_booking.created_at + public.transport_broadcast_open_for()) + interval '15 seconds'
    from public.transport_trips template
    cross join public.transport_broadcast_candidates(
      v_booking.passenger_id, v_booking.trip_type, v_booking.fleet_type, v_booking.country_iso,
      v_booking.pickup_lat, v_booking.pickup_lng, v_booking.radius_km, p_open_booking_id, p_limit
    ) candidate
    where template.id = v_booking.template_trip_id
    returning 1
  )
  select count(*) into v_count from inserted;

  return v_count;
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_transport_broadcast_booking(p_trip_type text, p_fleet_type text, p_pickup_label text, p_pickup_lat double precision, p_pickup_lng double precision, p_destination_label text, p_destination_lat double precision DEFAULT NULL::double precision, p_destination_lng double precision DEFAULT NULL::double precision, p_offer_amount numeric DEFAULT NULL::numeric, p_currency text DEFAULT NULL::text, p_country_iso text DEFAULT NULL::text, p_country_name text DEFAULT NULL::text, p_passenger_name text DEFAULT NULL::text, p_contact_phone text DEFAULT NULL::text, p_package_description text DEFAULT NULL::text, p_trip_note text DEFAULT NULL::text, p_passenger_count integer DEFAULT 1, p_estimated_distance_km numeric DEFAULT NULL::numeric, p_scheduled_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_trip_type text := lower(trim(coalesce(p_trip_type, '')));
  v_fleet_type text := lower(trim(coalesce(p_fleet_type, '')));
  v_country text := upper(trim(coalesce(p_country_iso, '')));
  v_currency text := upper(trim(coalesce(p_currency, '')));
  v_group uuid := gen_random_uuid();
  v_radii numeric[] := public.transport_broadcast_radii();
  v_wave integer := 1;
  v_radius numeric;
  v_ends timestamptz := now() + public.transport_broadcast_open_for();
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

  -- Everyone within reach is asked at once (30 people a round); a later round
  -- is for whoever did not fit or has become free since.
  v_radius := v_radii[array_length(v_radii, 1)];
  select count(*) into v_found
  from public.transport_broadcast_candidates(v_uid, v_trip_type, v_fleet_type, v_country, p_pickup_lat, p_pickup_lng, v_radius, null, 1, p_scheduled_at);

  if v_found = 0 then
    -- Nobody within 30 km: nothing is created. The app then falls back to
    -- create_transport_open_booking, which asks the whole country.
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
    'searching', v_wave, array_length(v_radii, 1), v_radius, now(), now() + interval '45 seconds'
  );

  -- The first request doubles as the template for later waves.
  with nearest as (
    select candidate.fleet_id
    from public.transport_broadcast_candidates(v_uid, v_trip_type, v_fleet_type, v_country, p_pickup_lat, p_pickup_lng, v_radius, null, 1, p_scheduled_at) candidate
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
    p_scheduled_at, 'requested', v_group, v_ends + interval '15 seconds'
  from nearest
  returning id into v_template;

  update public.transport_broadcast_bookings
     set template_trip_id = v_template
   where open_booking_id = v_group;

  -- Everyone else (the template's operator is excluded), within the cap of 30.
  v_sent := 1 + public.transport_broadcast_send_wave(v_group, 29);

  update public.transport_broadcast_bookings
     set notified_count = v_sent
   where open_booking_id = v_group;

  return jsonb_build_object(
    'open_booking_id', v_group,
    'notified_count', v_sent,
    'radius_km', v_radius,
    'reach', 'broadcast',
    'mode', 'broadcast',
    'wave', v_wave,
    'max_wave', array_length(v_radii, 1),
    'wave_expires_at', now() + interval '45 seconds',
    'ends_at', v_ends,
    'trip_ids', (
      select coalesce(jsonb_agg(trip.id order by trip.created_at, trip.id), '[]'::jsonb)
      from public.transport_trips trip
      where trip.open_booking_id = v_group
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.transport_broadcast_advance(p_open_booking_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_booking public.transport_broadcast_bookings%rowtype;
  v_radii numeric[] := public.transport_broadcast_radii();
  v_winner uuid;
  v_pending integer;
  v_sent integer := 0;
  v_next integer;
  v_ends timestamptz;
begin
  perform public.transport_open_booking_lock(p_open_booking_id);

  select * into v_booking
  from public.transport_broadcast_bookings
  where open_booking_id = p_open_booking_id
  for update;
  if not found then
    return;
  end if;

  select trip.id into v_winner
  from public.transport_trips trip
  where trip.open_booking_id = p_open_booking_id
    and trip.status in ('accepted', 'arrived', 'start_requested', 'in_progress', 'paused', 'completed')
  order by trip.updated_at
  limit 1;

  if v_booking.status = 'searching' and v_winner is not null then
    update public.transport_broadcast_bookings
       set status = 'accepted', accepted_trip_id = v_winner, ended_at = now(), updated_at = now()
     where open_booking_id = p_open_booking_id;
    v_booking.status := 'accepted';
  end if;

  -- Settled bookings: tidy any request a concurrent writer left open.
  if v_booking.status <> 'searching' then
    update public.transport_trips trip
       set status = case v_booking.status when 'accepted' then 'taken' when 'cancelled' then 'withdrawn' else 'expired' end,
           ended_by = 'system',
           updated_at = now()
     where trip.id in (
       select open_request.id
       from public.transport_trips open_request
       where open_request.open_booking_id = p_open_booking_id
         and open_request.status in ('requested', 'waiting_operator', 'pending_confirmation')
       for update skip locked
     );
    return;
  end if;

  select count(*) into v_pending
  from public.transport_trips trip
  where trip.open_booking_id = p_open_booking_id
    and trip.status in ('requested', 'waiting_operator', 'pending_confirmation');

  -- The current wave is still running.
  if now() < v_booking.wave_expires_at - interval '1 second' and v_pending > 0 then
    return;
  end if;

  -- Last round over: the booking expires.
  if v_booking.wave >= v_booking.max_wave then
    update public.transport_broadcast_bookings
       set status = 'expired', ended_at = now(), updated_at = now()
     where open_booking_id = p_open_booking_id;
    update public.transport_trips trip
       set status = 'expired', ended_by = 'system', updated_at = now()
     where trip.id in (
       select open_request.id
       from public.transport_trips open_request
       where open_request.open_booking_id = p_open_booking_id
         and open_request.status in ('requested', 'waiting_operator', 'pending_confirmation')
       for update skip locked
     );
    return;
  end if;

  -- Next round, to whoever has not been asked yet. The last one lasts until
  -- the booking's own end.
  v_ends := v_booking.created_at + public.transport_broadcast_open_for();
  v_next := v_booking.wave + 1;
  update public.transport_broadcast_bookings
     set wave = v_next,
         radius_km = v_radii[array_length(v_radii, 1)],
         wave_started_at = now(),
         wave_expires_at = case when v_next >= v_booking.max_wave
           then greatest(v_ends, now() + interval '45 seconds')
           else now() + interval '45 seconds' end,
         updated_at = now()
   where open_booking_id = p_open_booking_id
   returning * into v_booking;
  v_sent := public.transport_broadcast_send_wave(p_open_booking_id);

  -- Nobody new and nobody left to answer: nothing to wait for.
  if v_sent = 0 and v_pending = 0 then
    update public.transport_broadcast_bookings
       set status = 'expired', ended_at = now(), updated_at = now()
     where open_booking_id = p_open_booking_id;
    return;
  end if;

  update public.transport_broadcast_bookings
     set notified_count = notified_count + v_sent
   where open_booking_id = p_open_booking_id;

  -- Everyone asked before keeps their request until the booking ends.
  update public.transport_trips trip
     set broadcast_expires_at = greatest(v_booking.wave_expires_at, v_ends) + interval '15 seconds'
   where trip.id in (
     select open_request.id
     from public.transport_trips open_request
     where open_request.open_booking_id = p_open_booking_id
       and open_request.status in ('requested', 'waiting_operator', 'pending_confirmation')
     for update skip locked
   );
end;
$function$;

CREATE OR REPLACE FUNCTION public.transport_broadcast_snapshot(p_open_booking_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_booking public.transport_broadcast_bookings%rowtype;
  v_has_booking boolean;
  v_winner public.transport_trips%rowtype;
  v_pending integer;
  v_sent integer;
  v_status text;
  v_accepted jsonb := null;
  v_radii numeric[] := public.transport_broadcast_radii();
  v_distance double precision;
begin
  select * into v_booking from public.transport_broadcast_bookings where open_booking_id = p_open_booking_id;
  v_has_booking := found;

  select count(*) filter (where trip.status in ('requested', 'waiting_operator', 'pending_confirmation')),
         count(*)
    into v_pending, v_sent
  from public.transport_trips trip
  where trip.open_booking_id = p_open_booking_id;

  select * into v_winner
  from public.transport_trips trip
  where trip.open_booking_id = p_open_booking_id
    and trip.status in ('accepted', 'arrived', 'start_requested', 'in_progress', 'paused', 'completed')
  order by trip.updated_at
  limit 1;

  if v_winner.id is not null then
    v_status := 'accepted';
    select
      public.transport_open_booking_distance_km(v_winner.pickup_latitude, v_winner.pickup_longitude, location.lat, location.lng)
      into v_distance
    from public.transport_fleets fleet
    join public.transport_operators operator on operator.id = fleet.operator_id
    join public.transport_operator_locations location on location.operator_id = operator.user_id
    where fleet.id = v_winner.fleet_id
      and location.last_seen_at > now() - interval '10 minutes'
      and v_winner.pickup_latitude is not null
      and v_winner.pickup_longitude is not null;

    select jsonb_build_object(
      'trip_id', v_winner.id,
      'status', v_winner.status,
      'fleet_id', v_winner.fleet_id,
      'operator_name', nullif(btrim(coalesce(operator.full_name, '')), ''),
      'fleet_name', nullif(btrim(coalesce(to_jsonb(fleet) ->> 'fleet_name', '')), ''),
      'fleet_type', lower(coalesce(fleet.fleet_type::text, '')),
      'vehicle', nullif(btrim(concat_ws(' ', to_jsonb(fleet) ->> 'color', to_jsonb(fleet) ->> 'make', to_jsonb(fleet) ->> 'model')), ''),
      'plate_number', nullif(btrim(coalesce(to_jsonb(fleet) ->> 'plate_number', '')), ''),
      'distance_km', case when v_distance is null then null else round(v_distance::numeric, 1) end,
      'eta_minutes', case when v_distance is null then null else greatest(1, ceil(
        v_distance / (case lower(coalesce(fleet.fleet_type::text, ''))
          when 'motorcycle' then 25 when 'tricycle' then 18 when 'car' then 22 else 20 end) * 60 + 2
      ))::integer end,
      'fare_amount', v_winner.fare_amount,
      'fare_currency', v_winner.fare_currency
    )
      into v_accepted
    from public.transport_fleets fleet
    left join public.transport_operators operator on operator.id = fleet.operator_id
    where fleet.id = v_winner.fleet_id;
  elsif v_has_booking then
    v_status := v_booking.status;
    -- Settled as accepted, but the winning trip has since been cancelled.
    if v_status = 'accepted' then v_status := 'cancelled'; end if;
  elsif v_pending > 0 then
    v_status := 'searching';
  elsif exists (
    select 1 from public.transport_trips trip
    where trip.open_booking_id = p_open_booking_id
      and (trip.status = 'withdrawn' or (trip.status = 'cancelled' and trip.ended_by = 'passenger'))
  ) then
    v_status := 'cancelled';
  else
    v_status := 'expired';
  end if;

  return jsonb_build_object(
    'open_booking_id', p_open_booking_id,
    'mode', case when v_has_booking then 'broadcast' else 'legacy' end,
    'status', v_status,
    'wave', case when v_has_booking then v_booking.wave end,
    'max_wave', case when v_has_booking then v_booking.max_wave end,
    'radius_km', case when v_has_booking then v_booking.radius_km end,
    'max_radius_km', v_radii[array_length(v_radii, 1)],
    'notified_count', case when v_has_booking then greatest(v_booking.notified_count, v_sent) else v_sent end,
    'pending_count', v_pending,
    'created_at', case when v_has_booking then v_booking.created_at end,
    'wave_started_at', case when v_has_booking then v_booking.wave_started_at end,
    'wave_expires_at', case when v_has_booking then v_booking.wave_expires_at end,
    'ends_at', case when v_has_booking
      then greatest(v_booking.wave_expires_at, v_booking.created_at + public.transport_broadcast_open_for()) end,
    'seconds_left', case when v_has_booking and v_status = 'searching'
      then greatest(0, ceil(extract(epoch from (v_booking.wave_expires_at - now()))))::integer end,
    'server_now', now(),
    'accepted', v_accepted,
    'message', case v_status
      when 'expired' then 'No operator accepted your request. Try again or raise your fare.'
      when 'cancelled' then 'This request was cancelled.'
      else null end
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_transport_open_booking(p_trip_type text, p_fleet_type text, p_pickup_label text, p_pickup_lat double precision, p_pickup_lng double precision, p_destination_label text, p_destination_lat double precision DEFAULT NULL::double precision, p_destination_lng double precision DEFAULT NULL::double precision, p_offer_amount numeric DEFAULT NULL::numeric, p_currency text DEFAULT NULL::text, p_country_iso text DEFAULT NULL::text, p_country_name text DEFAULT NULL::text, p_passenger_name text DEFAULT NULL::text, p_contact_phone text DEFAULT NULL::text, p_package_description text DEFAULT NULL::text, p_trip_note text DEFAULT NULL::text, p_passenger_count integer DEFAULT 1, p_estimated_distance_km numeric DEFAULT NULL::numeric, p_scheduled_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_trip_type text := lower(trim(coalesce(p_trip_type, '')));
  v_fleet_type text := lower(trim(coalesce(p_fleet_type, '')));
  v_country text := upper(trim(coalesce(p_country_iso, '')));
  v_currency text := upper(trim(coalesce(p_currency, '')));
  v_group uuid := gen_random_uuid();
  v_radius numeric;
  v_used_radius numeric := null;
  v_reach text := null;
  v_fleet_ids uuid[] := '{}';
  v_trip_ids uuid[] := '{}';
  v_name text;
  v_title text;
  v_passengers integer := greatest(1, coalesce(p_passenger_count, 1));
  v_max_passengers integer;
begin
  if v_uid is null then
    raise exception 'Sign in to book transport.';
  end if;
  if v_trip_type not in ('ride', 'delivery') then
    raise exception 'Choose ride or delivery.';
  end if;
  -- Delivery vans are car fleets.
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

  -- Seats per vehicle: motorbike 1, tricycle 3, taxi 4.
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

  -- Abuse guard: at most five open bookings per passenger every ten minutes.
  if (
    select count(distinct trip.open_booking_id)
    from public.transport_trips trip
    where trip.passenger_id = v_uid
      and trip.open_booking_id is not null
      and trip.created_at > now() - interval '10 minutes'
  ) >= 5 then
    raise exception 'Too many open bookings. Please wait a few minutes and try again.';
  end if;

  -- Everyone of that vehicle and service within 30 km, online or not
  -- (transport_broadcast_candidates); when there is nobody, the whole country.
  foreach v_radius in array array[30, 25000]::numeric[] loop
    select coalesce(array_agg(candidate.fleet_id), '{}'::uuid[])
      into v_fleet_ids
    from public.transport_broadcast_candidates(v_uid, v_trip_type, v_fleet_type, v_country, p_pickup_lat, p_pickup_lng, v_radius, null, 30, p_scheduled_at) candidate;

    if coalesce(array_length(v_fleet_ids, 1), 0) > 0 then
      v_reach := case when v_radius <= 30 then 'nearby' else 'all' end;
      v_used_radius := case when v_radius <= 30 then v_radius end;
      exit;
    end if;
  end loop;

  if coalesce(array_length(v_fleet_ids, 1), 0) = 0 then
    return jsonb_build_object('open_booking_id', null, 'notified_count', 0, 'radius_km', null, 'reach', null, 'trip_ids', '[]'::jsonb);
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

  with inserted as (
    insert into public.transport_trips (
      passenger_id, passenger_name, fleet_id, trip_type, trip_mode, title,
      pickup_label, pickup_latitude, pickup_longitude,
      destination_label, destination_latitude, destination_longitude,
      contact_phone, package_description, trip_note, country, country_iso,
      booking_method, estimated_distance_km, fare_amount, fare_currency,
      scheduled_at, status, open_booking_id
    )
    select
      v_uid, coalesce(v_name, 'Passenger'), target.fleet_id, v_trip_type, v_trip_type, v_title,
      trim(p_pickup_label), p_pickup_lat, p_pickup_lng,
      trim(p_destination_label), p_destination_lat, p_destination_lng,
      nullif(trim(coalesce(p_contact_phone, '')), ''),
      case when v_trip_type = 'delivery' then nullif(trim(coalesce(p_package_description, '')), '') else null end,
      nullif(trim(coalesce(p_trip_note, '')), ''),
      coalesce(nullif(trim(coalesce(p_country_name, '')), ''), v_country), v_country,
      'distance', p_estimated_distance_km, round(p_offer_amount, 2), v_currency,
      p_scheduled_at, 'requested', v_group
    from unnest(v_fleet_ids) as target(fleet_id)
    returning id
  )
  select coalesce(array_agg(inserted.id), '{}'::uuid[]) into v_trip_ids from inserted;

  return jsonb_build_object(
    'open_booking_id', v_group,
    'notified_count', coalesce(array_length(v_trip_ids, 1), 0),
    'radius_km', v_used_radius,
    'reach', v_reach,
    'trip_ids', to_jsonb(v_trip_ids)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.transport_guard_operator_trip_context()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_operator uuid; v_active text; v_user uuid; v_company_fleet uuid; v_wake boolean := false;
begin
  if new.status not in ('accepted', 'arrived', 'start_requested', 'in_progress', 'paused') then return new; end if;
  if tg_op = 'UPDATE' then
    if old.status in ('accepted', 'arrived', 'start_requested', 'in_progress', 'paused') then
      if new.fleet_id is distinct from old.fleet_id then raise exception 'An ongoing trip cannot be moved to another fleet.'; end if;
      return new;
    end if;
  end if;
  select fleet.operator_id, fleet.active_status, fleet.company_fleet_id into v_operator, v_active, v_company_fleet from public.transport_fleets fleet where fleet.id = new.fleet_id;
  select user_id into v_user from public.transport_operators where id = v_operator for update;
  -- Re-read after the operator lock, in case availability changed while waiting.
  select active_status into v_active from public.transport_fleets where id = new.fleet_id;
  if v_active is distinct from 'active' then
    -- Requests also reach an operator who is Offline. Their own yes puts the
    -- vehicle online; a pickup for later is taken without going online now.
    if new.status <> 'accepted' or auth.uid() is null or auth.uid() is distinct from v_user then
      raise exception 'Make this assigned fleet active before accepting a new trip.';
    end if;
    if v_company_fleet is not null and not public.transport_company_fleet_takes_requests(v_company_fleet, v_operator) then
      raise exception 'This vehicle is no longer assigned to you. Ask the company to assign it again.';
    end if;
    v_wake := not public.transport_pickup_is_later(new.scheduled_at);
  end if;
  if not public.transport_pickup_is_later(new.scheduled_at)
    and exists (select 1 from public.transport_trips trip join public.transport_fleets fleet on fleet.id = trip.fleet_id
      where fleet.operator_id = v_operator and fleet.id <> new.fleet_id and trip.id <> new.id
        and trip.status in ('accepted', 'arrived', 'start_requested', 'in_progress', 'paused')
        and public.transport_trip_working_now(trip.status::text, trip.scheduled_at, trip.operator_on_way_at)) then
    raise exception 'Complete your ongoing trip before accepting work for another company or solo fleet.';
  end if;
  if v_wake then
    -- The vehicle's own rules still decide (suspension, plan, one online).
    update public.transport_fleets
       set active_status = 'active', is_visible_to_passengers = true, pause_reason = '',
           last_active_at = now(), updated_at = now()
     where id = new.fleet_id and operator_id = v_operator;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_public_transport_company_affiliations(operator_ids uuid[])
 RETURNS TABLE(operator_id uuid, transport_fleet_id uuid, company_fleet_id uuid, fleet_code text, company_id uuid, company_name text, company_code text, company_type text, company_city text, company_listed boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
    fleet.operator_id,
    fleet.transport_fleet_id,
    fleet.id as company_fleet_id,
    fleet.fleet_code,
    company.id as company_id,
    company.company_name,
    company.company_code,
    company.company_type,
    company.city as company_city,
    (coalesce(fleet.is_visible_to_passengers, false) and fleet.archived_at is null)
      or public.transport_company_fleet_takes_requests(fleet.id, fleet.operator_id) as company_listed
  from public.transport_company_fleets fleet
  join public.transport_companies company on company.id = fleet.company_id
  join public.transport_company_members member
    on member.company_id = fleet.company_id
   and member.operator_id = fleet.operator_id
  where fleet.operator_id = any(operator_ids)
    and fleet.transport_fleet_id is not null
    and member.status = 'active'
    and member.service_status = 'active';
$function$;

CREATE OR REPLACE FUNCTION public.get_public_transport_fleet_contacts(fleet_ids uuid[])
 RETURNS TABLE(fleet_id uuid, operator_id uuid, operator_name text, operator_phone text, operator_code text, operator_city text, operator_verification_status text, fleet_verification_status text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
  select
    fleet.id,
    operator.id,
    operator.full_name,
    -- The phone number only while they are online, as before.
    case when fleet.is_visible_to_passengers then coalesce(
      nullif(btrim(operator.phone), ''),
      nullif(btrim(account.raw_user_meta_data->>'phone_number'), ''),
      nullif(btrim(account.phone), '')
    ) end,
    coalesce(
      nullif(btrim(operator.display_code), ''),
      case when nullif(btrim(operator.operator_code::text), '') is not null then 'KT-' || btrim(operator.operator_code::text) end
    ),
    nullif(btrim(coalesce(operator.city, '')), ''),
    operator.verification_status::text,
    coalesce(company_fleet.verification_status::text, fleet.verification_status::text)
  from public.transport_fleets fleet
  join public.transport_operators operator on operator.id = fleet.operator_id
  left join public.transport_company_fleets company_fleet on company_fleet.id = fleet.company_fleet_id
  left join auth.users account on account.id = operator.user_id
  where auth.uid() is not null
    and fleet.id = any(coalesce(fleet_ids, '{}'::uuid[]))
    and (
      fleet.is_visible_to_passengers = true
      or fleet.company_fleet_id is null
      or public.transport_company_fleet_takes_requests(fleet.company_fleet_id, operator.id)
    );
$function$;

CREATE OR REPLACE FUNCTION public.search_urride_operators(p_query text, p_country_iso text, p_fleet_types text[] DEFAULT '{}'::text[], p_scope text DEFAULT 'all'::text, p_limit integer DEFAULT 30)
 RETURNS TABLE(fleet_id uuid, match_rank integer, operator_name text, operator_code text, operator_verification_status text, fleet_verification_status text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with input as (
    select
      lower(btrim(coalesce(p_query, ''))) as q,
      upper(regexp_replace(coalesce(p_query, ''), '[^a-zA-Z0-9]', '', 'g')) as compact,
      upper(btrim(coalesce(p_country_iso, ''))) as iso,
      coalesce(nullif(lower(btrim(coalesce(p_scope, ''))), ''), 'all') as scope,
      coalesce(p_fleet_types, '{}'::text[]) as fleet_types,
      least(greatest(coalesce(p_limit, 30), 1), 50) as lim
  ),
  candidates as (
    select
      fleet.id,
      fleet.active_status,
      coalesce(fleet.last_active_at, fleet.updated_at) as seen_at,
      fleet.fleet_type::text as fleet_type,
      lower(coalesce(fleet.fleet_name, '')) as fleet_name,
      upper(regexp_replace(coalesce(fleet.plate_number, ''), '[^a-zA-Z0-9]', '', 'g')) as plate,
      operator.full_name as operator_name,
      lower(coalesce(operator.full_name, '')) as operator_name_lower,
      coalesce(
        nullif(btrim(operator.display_code), ''),
        case when nullif(btrim(operator.operator_code::text), '') is not null then 'KT-' || btrim(operator.operator_code::text) end
      ) as operator_code,
      operator.verification_status::text as operator_verification_status,
      coalesce(company_fleet.verification_status::text, fleet.verification_status::text) as fleet_verification_status,
      lower(coalesce(company.company_name, '')) as company_name,
      upper(regexp_replace(coalesce(company.company_code, ''), '[^a-zA-Z0-9]', '', 'g')) as company_code,
      lower(concat_ws(' ',
        fleet.current_location_name, fleet.last_known_location_name, fleet.home_base_location,
        fleet.operating_area, fleet.service_area, fleet.district, fleet.region
      )) as places
    from public.transport_fleets fleet
    join public.transport_operators operator on operator.id = fleet.operator_id
    left join public.transport_company_fleets company_fleet on company_fleet.id = fleet.company_fleet_id
    left join public.transport_companies company on company.id = fleet.company_id
    cross join input
    where auth.uid() is not null
      and input.iso <> ''
      and (char_length(input.q) >= 2 or cardinality(input.fleet_types) > 0)
      and upper(coalesce(fleet.country_iso, '')) = input.iso
      and (
        fleet.company_fleet_id is null
        or fleet.is_visible_to_passengers = true
        or public.transport_company_fleet_takes_requests(fleet.company_fleet_id, fleet.operator_id)
      )
      and not public.kunthai_enforcement_blocks('transport_operator', fleet.operator_id, 'discovery')
      and (fleet.company_id is null or not public.kunthai_enforcement_blocks('transport_company', fleet.company_id, 'discovery'))
  ),
  scored as (
    select
      candidate.*,
      upper(regexp_replace(coalesce(candidate.operator_code, ''), '[^a-zA-Z0-9]', '', 'g')) as code,
      input.q,
      input.compact,
      input.scope,
      input.fleet_types
    from candidates candidate
    cross join input
  ),
  ranked as (
    select
      scored.*,
      least(
        -- Plates and IDs: exact, then starting with, then containing.
        case when scope in ('all', 'plate') and char_length(compact) >= 2 and plate = compact then 0 end,
        case when scope in ('all', 'code') and char_length(compact) >= 2
          and (code = compact or (compact ~ '^[0-9]+$' and code = 'KT' || compact)) then 0 end,
        case when scope in ('all', 'plate') and char_length(compact) >= 3 and plate like compact || '%' then 1 end,
        case when scope in ('all', 'code') and char_length(compact) >= 3
          and (code like compact || '%' or (compact ~ '^[0-9]+$' and code like 'KT' || compact || '%')) then 1 end,
        case when scope in ('all', 'code') and char_length(compact) >= 3 and company_code <> '' and company_code = compact then 1 end,
        -- Names: the name or one of its words starting with the text.
        case when scope in ('all', 'car') and char_length(q) >= 2
          and (position(' ' || q in ' ' || operator_name_lower) > 0 or position(' ' || q in ' ' || fleet_name) > 0) then 2 end,
        case when scope in ('all', 'plate') and char_length(compact) >= 3 and position(compact in plate) > 0 then 3 end,
        case when scope in ('all', 'code') and char_length(compact) >= 3 and position(compact in code) > 0 then 3 end,
        case when scope in ('all', 'car') and char_length(q) >= 3
          and (position(q in operator_name_lower) > 0 or position(q in fleet_name) > 0) then 3 end,
        case when scope = 'all' and char_length(q) >= 3 and position(q in company_name) > 0 then 4 end,
        case when scope in ('all', 'category') and fleet_type = any(fleet_types) then 5 end,
        case when scope in ('all', 'location') and char_length(q) >= 3 and position(q in places) > 0 then 6 end
      ) as match_rank
    from scored
  )
  select
    ranked.id,
    ranked.match_rank,
    ranked.operator_name,
    ranked.operator_code,
    ranked.operator_verification_status,
    ranked.fleet_verification_status
  from ranked
  where ranked.match_rank is not null
  order by ranked.match_rank, (ranked.active_status = 'active') desc, ranked.seen_at desc nulls last, ranked.id
  limit (select lim from input);
$function$;

drop policy if exists "passengers can read offline company fleets" on public.transport_fleets;
create policy "passengers can read offline company fleets"
on public.transport_fleets for select to authenticated
using (
  company_fleet_id is not null
  and public.transport_company_fleet_takes_requests(company_fleet_id, operator_id)
);
