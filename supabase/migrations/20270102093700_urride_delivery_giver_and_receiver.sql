-- UrRide: a parcel between two other people (2026-12-26).
--
-- One person books, a second hands the parcel to the rider, a third receives
-- it. Until now only the receiver was told, and only at the very end. Now:
--
-- * The giver and the receiver are matched to their KunThai accounts by the
--   phone number the booker typed, whatever name the account uses.
-- * Each sees the delivery in their own KunThai with only their own part:
--   transport_my_parcels(). The giver has the pickup code, the receiver the
--   drop-off code once the rider is at the door.
-- * Anyone without a match gets a private link. The giver's link is a second
--   one (pickup_token), so neither link shows the other person's code.
-- * "This is not for me" (transport_parcel_not_mine) takes the delivery off a
--   wrong account and tells the booker to check the number.
--
-- Additive only. Safe to run twice.

alter table public.transport_parcel_handovers
  add column if not exists giver_user_id uuid references auth.users(id) on delete set null,
  add column if not exists giver_declined boolean not null default false,
  add column if not exists receiver_declined boolean not null default false,
  add column if not exists pickup_token text not null default replace(gen_random_uuid()::text, '-', '');

create unique index if not exists transport_parcel_handovers_pickup_token_idx
  on public.transport_parcel_handovers (pickup_token);
create index if not exists transport_parcel_handovers_giver_idx
  on public.transport_parcel_handovers (giver_user_id) where giver_user_id is not null;
create index if not exists transport_parcel_handovers_receiver_idx
  on public.transport_parcel_handovers (receiver_user_id) where receiver_user_id is not null;

-- The KunThai account behind a phone number. Server only.
create or replace function public.transport_parcel_phone_account(p_phone text, p_country text)
returns uuid
language sql
stable security definer
set search_path to 'public'
as $function$
  select identity.user_id
  from public.kunthai_account_identities identity
  where p_phone is not null
    and btrim(p_phone) <> ''
    and identity.normalized_phone = public.normalize_kunthai_phone(p_phone, p_country)
  limit 1;
$function$;

revoke all on function public.transport_parcel_phone_account(text, text) from public, anon, authenticated;
grant execute on function public.transport_parcel_phone_account(text, text) to service_role;

-- Same answer as before, except for someone who said the parcel is not theirs.
create or replace function public.transport_parcel_receiver_account(p_trip transport_trips)
returns uuid
language sql
stable security definer
set search_path to 'public'
as $function$
  select public.transport_parcel_phone_account(p_trip.receiver_phone, p_trip.country_iso)
  where not exists (
    select 1 from public.transport_parcel_handovers handover
    where handover.trip_id = p_trip.id and handover.receiver_declined
  );
$function$;

-- Tells the giver and the receiver what concerns them. A problem here must
-- never stop the rider from accepting or collecting.
create or replace function public.transport_parcel_tell_people()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_handover public.transport_parcel_handovers;
  v_rider_user uuid;
  v_rider text;
  v_plate text;
  v_booker text;
  v_parcel text;
  v_giver uuid;
  v_receiver uuid;
begin
  begin
    v_handover := public.transport_parcel_ensure_handover(new.id);

    select operator.user_id,
           split_part(coalesce(nullif(btrim(operator.full_name), ''), 'Your rider'), ' ', 1),
           nullif(btrim(fleet.plate_number), '')
      into v_rider_user, v_rider, v_plate
    from public.transport_fleets fleet
    join public.transport_operators operator on operator.id = fleet.operator_id
    where fleet.id = new.fleet_id;
    v_rider := coalesce(v_rider, 'Your rider');
    v_booker := coalesce(nullif(btrim(new.sender_name), ''), 'A KunThai user');
    v_parcel := coalesce(nullif(btrim(new.package_description), ''), 'a parcel');

    if new.status::text = 'accepted' then
      if not v_handover.giver_declined then
        v_giver := public.transport_parcel_phone_account(new.contact_phone, new.country_iso);
      end if;
      v_receiver := public.transport_parcel_receiver_account(new);
      -- The booker already sees the whole delivery; the rider never gets a code.
      if v_giver = new.passenger_id or v_giver = v_rider_user then v_giver := null; end if;
      if v_receiver = new.passenger_id or v_receiver = v_rider_user then v_receiver := null; end if;

      update public.transport_parcel_handovers
      set giver_user_id = v_giver,
          receiver_user_id = v_receiver
      where trip_id = new.id;

      if v_giver is not null then
        insert into public.transport_passenger_notifications (
          passenger_id, trip_id, fleet_id, notification_type, title, body
        ) values (
          v_giver, null, new.fleet_id, 'parcel_giver_code',
          'A rider will collect a parcel from you',
          v_booker || ' booked ' || v_rider || coalesce(' (' || v_plate || ')', '') || ' to collect: ' || v_parcel
            || '. Give this code only when the parcel is in the rider''s hands: ' || v_handover.pickup_code || '.'
        );
      end if;
    elsif new.status::text = 'in_progress' and old.status::text in ('accepted', 'arrived', 'start_requested') then
      if v_handover.receiver_user_id is not null then
        insert into public.transport_passenger_notifications (
          passenger_id, trip_id, fleet_id, notification_type, title, body
        ) values (
          v_handover.receiver_user_id, null, new.fleet_id, 'parcel_receiver_coming',
          'A parcel is on its way to you',
          v_rider || coalesce(' (' || v_plate || ')', '') || ' is bringing you: ' || v_parcel || ', from ' || v_booker
            || '. You get the drop-off code when the rider arrives.'
        );
      end if;
    elsif new.status::text = 'cancelled' and old.status::text in ('accepted', 'arrived', 'start_requested') then
      if v_handover.giver_user_id is not null then
        insert into public.transport_passenger_notifications (
          passenger_id, trip_id, fleet_id, notification_type, title, body
        ) values (
          v_handover.giver_user_id, null, new.fleet_id, 'parcel_giver_cancelled',
          'Parcel pickup cancelled',
          'Do not hand over the parcel (' || v_parcel || '). The delivery ' || v_booker || ' booked was cancelled.'
        );
      end if;
    end if;
  exception when others then
    raise warning 'transport_parcel_tell_people skipped: %', sqlerrm;
  end;
  return new;
end;
$function$;

revoke all on function public.transport_parcel_tell_people() from public, anon, authenticated;

drop trigger if exists transport_parcel_tell_people_trigger on public.transport_trips;
create trigger transport_parcel_tell_people_trigger
  after update of status on public.transport_trips
  for each row
  when (
    coalesce(new.trip_type, new.trip_mode) = 'delivery'
    and old.status is distinct from new.status
    and new.status in ('accepted', 'in_progress', 'cancelled')
  )
  execute function public.transport_parcel_tell_people();

-- What the giver or the receiver sees of a delivery: only their own part.
-- The drop-off code appears once the rider is at the door and asked for it.
create or replace function public.transport_my_parcels()
returns jsonb
language sql
stable security definer
set search_path to 'public'
as $function$
  with mine as (
    select 'giver'::text as role, handover.*
    from public.transport_parcel_handovers handover
    where auth.uid() is not null and handover.giver_user_id = auth.uid()
    union all
    select 'receiver'::text, handover.*
    from public.transport_parcel_handovers handover
    where auth.uid() is not null and handover.receiver_user_id = auth.uid()
  )
  select coalesce(jsonb_agg(row_.item order by row_.ordering desc), '[]'::jsonb)
  from (
    select trip.updated_at as ordering, jsonb_build_object(
      'trip_id', trip.id,
      'role', mine.role,
      'status', trip.status,
      'parcel', coalesce(nullif(btrim(trip.package_description), ''), trip.title),
      'booker_name', trip.sender_name,
      'place', case when mine.role = 'giver' then trip.pickup_label else trip.destination_label end,
      'scheduled_at', trip.scheduled_at,
      'rider_name', operator.full_name,
      'rider_phone', case when trip.status::text <> 'completed' then operator.phone end,
      'fleet_type', fleet.fleet_type,
      'plate_number', fleet.plate_number,
      'code', case
        when mine.role = 'giver' and trip.status::text in ('accepted', 'arrived', 'start_requested') then mine.pickup_code
        when mine.role = 'receiver' and trip.status::text in ('in_progress', 'paused')
          and mine.dropoff_code_sent_at is not null and mine.dropoff_code_expires_at > now() then mine.dropoff_code
      end,
      'rider_lat', position_.lat,
      'rider_lng', position_.lng,
      'rider_located_at', position_.located_at,
      'updated_at', trip.updated_at
    ) as item
    from mine
    join public.transport_trips trip on trip.id = mine.trip_id
    left join public.transport_fleets fleet on fleet.id = trip.fleet_id
    left join public.transport_operators operator on operator.id = fleet.operator_id
    -- Where the rider is matters to the giver until the parcel is collected,
    -- and to the receiver after that.
    left join lateral (
      select rider.lat, rider.lng, rider.located_at
      from public.transport_parcel_rider_position(trip) rider
      where public.transport_trip_working_now(trip.status::text, trip.scheduled_at, trip.operator_on_way_at)
        and trip.status::text in ('accepted', 'arrived', 'start_requested', 'in_progress', 'paused')
        and (mine.role = 'receiver') = (trip.status::text in ('in_progress', 'paused'))
    ) position_ on true
    -- The booker has the whole delivery on their own card.
    where trip.passenger_id is distinct from auth.uid()
      and (
        trip.status::text in ('accepted', 'arrived', 'start_requested', 'in_progress', 'paused')
        or (trip.status::text = 'completed' and trip.completed_at > now() - interval '30 minutes')
      )
    order by trip.updated_at desc
    limit 10
  ) row_;
$function$;

revoke all on function public.transport_my_parcels() from public, anon;
grant execute on function public.transport_my_parcels() to authenticated, service_role;

-- "This is not for me": the number belongs to someone else.
create or replace function public.transport_parcel_not_mine(p_trip_id uuid)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_uid uuid := auth.uid();
  v_trip public.transport_trips;
  v_was_giver boolean := false;
  v_was_receiver boolean := false;
begin
  if v_uid is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select handover.giver_user_id = v_uid, handover.receiver_user_id = v_uid
    into v_was_giver, v_was_receiver
  from public.transport_parcel_handovers handover
  where handover.trip_id = p_trip_id
  for update;
  v_was_giver := coalesce(v_was_giver, false);
  v_was_receiver := coalesce(v_was_receiver, false);
  if not (v_was_giver or v_was_receiver) then
    return false;
  end if;

  update public.transport_parcel_handovers
  set giver_user_id = case when v_was_giver then null else giver_user_id end,
      giver_declined = giver_declined or v_was_giver,
      receiver_user_id = case when v_was_receiver then null else receiver_user_id end,
      receiver_declined = receiver_declined or v_was_receiver
  where trip_id = p_trip_id;

  select * into v_trip from public.transport_trips where id = p_trip_id;
  -- Once the parcel is with the rider, who handed it over no longer matters.
  if v_trip.passenger_id is not null
     and v_trip.status::text in ('accepted', 'arrived', 'start_requested', 'in_progress', 'paused')
     and (v_was_receiver or v_trip.status::text in ('accepted', 'arrived', 'start_requested')) then
    insert into public.transport_passenger_notifications (
      passenger_id, trip_id, fleet_id, notification_type, title, body
    ) values (
      v_trip.passenger_id, v_trip.id, v_trip.fleet_id, 'parcel_person_wrong',
      case when v_was_giver then 'Check who hands over your parcel' else 'Check who receives your parcel' end,
      'The KunThai account with the phone number '
        || coalesce(case when v_was_giver then v_trip.contact_phone else v_trip.receiver_phone end, 'you gave')
        || ' says this parcel is not theirs. Send your person the link from Track parcel instead.'
    );
  end if;
  return true;
end;
$function$;

revoke all on function public.transport_parcel_not_mine(uuid) from public, anon;
grant execute on function public.transport_parcel_not_mine(uuid) to authenticated, service_role;

-- The booker also gets the giver's link and who already has it in KunThai.
create or replace function public.transport_parcel_tracking(p_trip_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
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
    'pickup_token', case when v_trip.status in ('accepted', 'arrived', 'start_requested') then v_handover.pickup_token end,
    -- The booker hands it over or receives it themself.
    'giver_is_me', v_trip.sender_name is null or v_trip.passenger_name is null
      or lower(btrim(v_trip.passenger_name)) = lower(btrim(v_trip.sender_name)),
    'receiver_is_me', coalesce(lower(btrim(v_trip.receiver_name)) = lower(btrim(v_trip.sender_name)), false),
    'giver_in_app', v_handover.giver_user_id is not null,
    'receiver_in_app', v_handover.receiver_user_id is not null,
    'giver_name', v_trip.passenger_name,
    'giver_phone', v_trip.contact_phone,
    'receiver_name', v_trip.receiver_name,
    'receiver_phone', v_trip.receiver_phone,
    'collected_at', coalesce(v_handover.collected_at, v_trip.started_at),
    'delivered_at', coalesce(v_handover.delivered_at, v_trip.completed_at),
    'rider_lat', v_lat,
    'rider_lng', v_lng,
    'rider_located_at', v_at
  );
end;
$function$;

-- One page, two links: the receiver's shows the drop-off code, the giver's the
-- pickup code. Neither shows the other's code, and the giver's link does not
-- say where the parcel goes.
create or replace function public.transport_public_parcel_tracking(p_token text)
returns jsonb
language plpgsql
stable security definer
set search_path to 'public'
as $function$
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
  v_giver boolean := false;
  v_before_pickup boolean;
begin
  if coalesce(length(p_token), 0) < 16 then
    return null;
  end if;
  select * into v_handover from public.transport_parcel_handovers where tracking_token = p_token;
  if v_handover.trip_id is null then
    select * into v_handover from public.transport_parcel_handovers where pickup_token = p_token;
    v_giver := v_handover.trip_id is not null;
  end if;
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
  v_before_pickup := v_trip.status in ('accepted', 'arrived', 'start_requested');
  -- The rider's position only once they are working on it (same rule as
  -- transport_track_operator); the codes keep the old rule. The giver stops
  -- seeing it once the parcel has left them.
  if v_live and (not v_giver or v_before_pickup)
     and public.transport_trip_working_now(v_trip.status::text, v_trip.scheduled_at, v_trip.operator_on_way_at) then
    select rider.lat, rider.lng, rider.located_at into v_lat, v_lng, v_at
    from public.transport_parcel_rider_position(v_trip) rider;
  end if;

  return jsonb_build_object(
    'role', case when v_giver then 'giver' else 'receiver' end,
    'status', v_trip.status,
    'title', coalesce(nullif(btrim(v_trip.package_description), ''), v_trip.title),
    'pickup_label', v_trip.pickup_label,
    'destination_label', case when not v_giver then v_trip.destination_label end,
    'rider_name', v_rider,
    'fleet_type', v_fleet_type,
    'plate_number', v_plate,
    'pickup_code', case when v_giver and v_before_pickup then v_handover.pickup_code end,
    'dropoff_code', case when v_live and not v_giver then v_handover.dropoff_code end,
    'collected_at', coalesce(v_handover.collected_at, v_trip.started_at),
    'delivered_at', coalesce(v_handover.delivered_at, v_trip.completed_at),
    'rider_lat', v_lat,
    'rider_lng', v_lng,
    'rider_located_at', v_at
  );
end;
$function$;

notify pgrst, 'reload schema';
