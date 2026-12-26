-- UrRide Send Delivery (2026-12-26): a delivery names who sends the parcel and
-- who receives it. A ride has neither.
--
-- * transport_trips gets the receiver's name, the sender's name and when the
--   sender confirmed what is inside. All optional: rides and older app
--   versions never send them.
-- * In an open delivery the request goes to many operators. The receiver's
--   name and number are kept apart (transport_delivery_people, server only)
--   and written on the trip only when an operator accepts it.
--
-- Additive only. Safe to run twice.

alter table public.transport_trips
  add column if not exists receiver_name text,
  add column if not exists sender_name text,
  add column if not exists sender_confirmed_at timestamptz;

create table if not exists public.transport_delivery_people (
  open_booking_id uuid primary key,
  passenger_id uuid not null references auth.users(id) on delete cascade,
  receiver_name text not null check (char_length(receiver_name) <= 120),
  receiver_phone text not null check (char_length(receiver_phone) <= 40),
  sender_name text check (char_length(sender_name) <= 120),
  sender_confirmed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists transport_delivery_people_passenger_idx
  on public.transport_delivery_people (passenger_id);

-- No policies on purpose: only the functions below read or write it.
alter table public.transport_delivery_people enable row level security;
revoke all on public.transport_delivery_people from public, anon, authenticated;
grant all on public.transport_delivery_people to service_role;

-- Sends an open delivery and keeps its receiver, in one step: either both are
-- saved or neither is. The booking itself is made by the same functions rides
-- use (p_kind 'broadcast' or 'open').
create or replace function public.create_transport_delivery_booking(
  p_kind text,
  p_booking jsonb,
  p_people jsonb
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_uid uuid := auth.uid();
  v_receiver_name text := left(btrim(coalesce(p_people ->> 'receiver_name', '')), 120);
  v_receiver_phone text := left(btrim(coalesce(p_people ->> 'receiver_phone', '')), 40);
  v_sender_name text := nullif(left(btrim(coalesce(p_people ->> 'sender_name', '')), 120), '');
  v_result jsonb;
  v_group uuid;
begin
  if v_uid is null then
    raise exception 'Sign in to send a delivery.';
  end if;
  if char_length(v_receiver_name) < 2 or char_length(v_receiver_phone) < 5 then
    raise exception 'Add the receiver''s name and phone number.';
  end if;

  if p_kind = 'broadcast' then
    v_result := public.create_transport_broadcast_booking(
      p_trip_type => 'delivery',
      p_fleet_type => p_booking ->> 'p_fleet_type',
      p_pickup_label => p_booking ->> 'p_pickup_label',
      p_pickup_lat => (p_booking ->> 'p_pickup_lat')::double precision,
      p_pickup_lng => (p_booking ->> 'p_pickup_lng')::double precision,
      p_destination_label => p_booking ->> 'p_destination_label',
      p_destination_lat => (p_booking ->> 'p_destination_lat')::double precision,
      p_destination_lng => (p_booking ->> 'p_destination_lng')::double precision,
      p_offer_amount => (p_booking ->> 'p_offer_amount')::numeric,
      p_currency => p_booking ->> 'p_currency',
      p_country_iso => p_booking ->> 'p_country_iso',
      p_country_name => p_booking ->> 'p_country_name',
      p_passenger_name => p_booking ->> 'p_passenger_name',
      p_contact_phone => p_booking ->> 'p_contact_phone',
      p_package_description => p_booking ->> 'p_package_description',
      p_trip_note => p_booking ->> 'p_trip_note',
      p_passenger_count => 1,
      p_estimated_distance_km => (p_booking ->> 'p_estimated_distance_km')::numeric,
      p_scheduled_at => (p_booking ->> 'p_scheduled_at')::timestamptz
    );
  else
    v_result := public.create_transport_open_booking(
      p_trip_type => 'delivery',
      p_fleet_type => p_booking ->> 'p_fleet_type',
      p_pickup_label => p_booking ->> 'p_pickup_label',
      p_pickup_lat => (p_booking ->> 'p_pickup_lat')::double precision,
      p_pickup_lng => (p_booking ->> 'p_pickup_lng')::double precision,
      p_destination_label => p_booking ->> 'p_destination_label',
      p_destination_lat => (p_booking ->> 'p_destination_lat')::double precision,
      p_destination_lng => (p_booking ->> 'p_destination_lng')::double precision,
      p_offer_amount => (p_booking ->> 'p_offer_amount')::numeric,
      p_currency => p_booking ->> 'p_currency',
      p_country_iso => p_booking ->> 'p_country_iso',
      p_country_name => p_booking ->> 'p_country_name',
      p_passenger_name => p_booking ->> 'p_passenger_name',
      p_contact_phone => p_booking ->> 'p_contact_phone',
      p_package_description => p_booking ->> 'p_package_description',
      p_trip_note => p_booking ->> 'p_trip_note',
      p_passenger_count => 1,
      p_estimated_distance_km => (p_booking ->> 'p_estimated_distance_km')::numeric,
      p_scheduled_at => (p_booking ->> 'p_scheduled_at')::timestamptz
    );
  end if;

  v_group := nullif(v_result ->> 'open_booking_id', '')::uuid;
  if v_group is not null then
    insert into public.transport_delivery_people (
      open_booking_id, passenger_id, receiver_name, receiver_phone, sender_name, sender_confirmed_at
    ) values (
      v_group, v_uid, v_receiver_name, v_receiver_phone, v_sender_name,
      case when coalesce((p_people ->> 'sender_confirmed')::boolean, false) then now() end
    )
    on conflict (open_booking_id) do nothing;
  end if;

  return v_result;
end;
$function$;

revoke all on function public.create_transport_delivery_booking(text, jsonb, jsonb) from public, anon;
grant execute on function public.create_transport_delivery_booking(text, jsonb, jsonb) to authenticated, service_role;

-- The operator who takes an open delivery gets its receiver.
create or replace function public.transport_fill_delivery_people()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_people public.transport_delivery_people;
begin
  select * into v_people
  from public.transport_delivery_people people
  where people.open_booking_id = new.open_booking_id;
  if found then
    new.receiver_name := coalesce(new.receiver_name, v_people.receiver_name);
    new.receiver_phone := coalesce(new.receiver_phone, v_people.receiver_phone);
    new.sender_name := coalesce(new.sender_name, v_people.sender_name);
    new.sender_confirmed_at := coalesce(new.sender_confirmed_at, v_people.sender_confirmed_at);
  end if;
  return new;
end;
$function$;

revoke all on function public.transport_fill_delivery_people() from public, anon, authenticated;

drop trigger if exists transport_trips_fill_delivery_people on public.transport_trips;
create trigger transport_trips_fill_delivery_people
  before update of status on public.transport_trips
  for each row
  when (new.open_booking_id is not null and new.status = 'accepted' and old.status is distinct from new.status)
  execute function public.transport_fill_delivery_people();

notify pgrst, 'reload schema';
