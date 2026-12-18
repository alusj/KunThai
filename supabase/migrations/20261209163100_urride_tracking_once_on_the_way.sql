-- UrRide: a passenger (and anyone with a parcel's tracking link) sees the
-- operator's position only once the operator is working on the trip
-- (2026-12-09). Apply after 20261209150700_urride_scheduled_trip_reminders.sql,
-- which adds transport_trip_working_now() and operator_on_way_at.
--
-- Until now an accepted trip was enough, so for a trip booked for Friday the
-- passenger could follow the operator all week whenever the operator was off
-- the public map (vehicle switched off, working another vehicle, or a hidden
-- company vehicle), and a parcel's public tracking link showed the rider's
-- last position, however old, for the same days.
-- Now it starts with the trip itself: a trip booked for now, the operator
-- tapping "I'm on my way", or 20 minutes before the pickup.
--
-- The three functions are the live versions (identical to
-- 20261026120000_live_location_sharing.sql and
-- 20261022140000_urride_parcel_handover.sql) with only that condition added.
-- The public map rule (online operators anyone can see) and company members'
-- view of their drivers are unchanged. Grants are kept (create or replace).
-- Re-runnable.

begin;

CREATE OR REPLACE FUNCTION public.transport_track_operator(p_fleet_id uuid, p_trip_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(lat double precision, lng double precision, accuracy_m integer, heading double precision, speed_mps double precision, last_seen_at timestamp with time zone, status text, place text, fleet_type text, fleet_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
    location.lat::double precision,
    location.lng::double precision,
    case when location.accuracy_meters >= 0 then round(location.accuracy_meters)::integer end,
    location.heading::double precision,
    location.speed_mps::double precision,
    location.last_seen_at,
    location.status::text,
    nullif(left(btrim(coalesce(location.metadata->>'place', '')), 120), ''),
    lower(coalesce(fleet.fleet_type::text, '')),
    fleet.fleet_name::text
  from public.transport_fleets fleet
  join public.transport_operators operator on operator.id = fleet.operator_id
  join public.transport_operator_locations location on location.operator_id = operator.user_id
  where fleet.id = p_fleet_id
    and location.lat between -90 and 90
    and location.lng between -180 and 180
    and location.status::text in ('online', 'busy')
    and location.last_seen_at > now() - interval '10 minutes'
    and (
      -- An online operator passengers can see (the public map rule).
      (lower(coalesce(fleet.active_status::text, '')) = 'active'
        and (fleet.company_id is null or coalesce(fleet.is_visible_to_passengers, false)))
      -- The passenger of a booking this fleet accepted (ride or delivery), once
      -- the operator is working on it: a trip for now, "I'm on my way", or 20
      -- minutes before a pickup booked for later.
      or (auth.uid() is not null and p_trip_id is not null and exists (
        select 1 from public.transport_trips trip
        where trip.id = p_trip_id
          and trip.fleet_id = fleet.id
          and trip.passenger_id = auth.uid()
          and trip.status::text in ('accepted', 'arrived', 'start_requested', 'in_progress', 'paused')
          and public.transport_trip_working_now(trip.status::text, trip.scheduled_at, trip.operator_on_way_at)
      ))
      -- The operator's company (company transport).
      or (fleet.company_id is not null and auth.uid() is not null
        and public.transport_company_is_active_member(fleet.company_id, auth.uid()))
    )
  limit 1;
$function$;

CREATE OR REPLACE FUNCTION public.transport_parcel_tracking(p_trip_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_trip public.transport_trips;
  v_handover public.transport_parcel_handovers;
  v_lat double precision;
  v_lng double precision;
  v_at timestamptz;
  v_live boolean;
begin
  if auth.uid() is null then
    raise exception 'Sign in to track this parcel.' using errcode = '42501';
  end if;

  select * into v_trip from public.transport_trips where id = p_trip_id;
  if v_trip.id is null or v_trip.passenger_id is distinct from auth.uid() then
    raise exception 'Parcel not found.' using errcode = '42501';
  end if;
  if coalesce(v_trip.trip_type, v_trip.trip_mode) <> 'delivery' then
    raise exception 'This trip is not a delivery.';
  end if;

  v_handover := public.transport_parcel_ensure_handover(v_trip.id);
  v_live := v_trip.status in ('accepted', 'arrived', 'start_requested', 'in_progress', 'paused');
  -- The rider's position only once they are working on it (same rule as
  -- transport_track_operator); the codes keep the old rule.
  if v_live and public.transport_trip_working_now(v_trip.status::text, v_trip.scheduled_at, v_trip.operator_on_way_at) then
    select rider.lat, rider.lng, rider.located_at into v_lat, v_lng, v_at
    from public.transport_parcel_rider_position(v_trip) rider;
  end if;

  return jsonb_build_object(
    'status', v_trip.status,
    'pickup_code', case when v_trip.status in ('accepted', 'arrived', 'start_requested') then v_handover.pickup_code end,
    'dropoff_code', case when v_live then v_handover.dropoff_code end,
    'tracking_token', v_handover.tracking_token,
    'receiver_phone', v_trip.receiver_phone,
    'collected_at', coalesce(v_handover.collected_at, v_trip.started_at),
    'delivered_at', coalesce(v_handover.delivered_at, v_trip.completed_at),
    'rider_lat', v_lat,
    'rider_lng', v_lng,
    'rider_located_at', v_at
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.transport_public_parcel_tracking(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_handover public.transport_parcel_handovers;
  v_trip public.transport_trips;
  v_rider text;
  v_fleet_type text;
  v_plate text;
  v_lat double precision;
  v_lng double precision;
  v_at timestamptz;
  v_live boolean;
begin
  if coalesce(length(p_token), 0) < 16 then
    return null;
  end if;
  select * into v_handover from public.transport_parcel_handovers where tracking_token = p_token;
  if v_handover.trip_id is null then
    return null;
  end if;
  select * into v_trip from public.transport_trips where id = v_handover.trip_id;

  select split_part(coalesce(nullif(btrim(operator.full_name), ''), 'Rider'), ' ', 1), fleet.fleet_type::text, fleet.plate_number
    into v_rider, v_fleet_type, v_plate
  from public.transport_fleets fleet
  join public.transport_operators operator on operator.id = fleet.operator_id
  where fleet.id = v_trip.fleet_id;

  v_live := v_trip.status in ('accepted', 'arrived', 'start_requested', 'in_progress', 'paused');
  -- The rider's position only once they are working on it (same rule as
  -- transport_track_operator); the codes keep the old rule.
  if v_live and public.transport_trip_working_now(v_trip.status::text, v_trip.scheduled_at, v_trip.operator_on_way_at) then
    select rider.lat, rider.lng, rider.located_at into v_lat, v_lng, v_at
    from public.transport_parcel_rider_position(v_trip) rider;
  end if;

  return jsonb_build_object(
    'status', v_trip.status,
    'title', v_trip.title,
    'pickup_label', v_trip.pickup_label,
    'destination_label', v_trip.destination_label,
    'rider_name', v_rider,
    'fleet_type', v_fleet_type,
    'plate_number', v_plate,
    'dropoff_code', case when v_live then v_handover.dropoff_code end,
    'collected_at', coalesce(v_handover.collected_at, v_trip.started_at),
    'delivered_at', coalesce(v_handover.delivered_at, v_trip.completed_at),
    'rider_lat', v_lat,
    'rider_lng', v_lng,
    'rider_located_at', v_at
  );
end;
$function$;

commit;
