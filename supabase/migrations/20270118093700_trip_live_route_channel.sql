-- UrRide: the driver's road, shared live with that trip's passenger
-- (2027-01-01). Apply after 20261209150700_urride_scheduled_trip_reminders.sql.
--
-- While the driver has the trip's route open in Area View, their phone sends
-- the route and where they are on it over a private live channel,
-- "trip-route:<trip id>". Nothing is stored: only the two phones see it, and
-- a live (Mapbox) route may not be kept.
--
-- Who may join the channel, to listen or to send: the operator whose vehicle
-- has the trip, and the trip's passenger; only while the trip is being worked
-- on (the same rule as Track operator, 20261209163100). The database checks
-- this when a phone joins; the driver's phone stops sending when the trip ends.
--
-- Re-runnable. Until it is applied, joining simply fails and both apps show
-- what they showed before.

begin;

create or replace function public.trip_route_channel_allowed(p_topic text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null
    and exists (
      select 1
      from public.transport_trips trip
      left join public.transport_fleets fleet on fleet.id = trip.fleet_id
      left join public.transport_operators operator on operator.id = fleet.operator_id
      -- In a CASE, so that other channels' names are never read as an id.
      where trip.id = case
          when p_topic ~ '^trip-route:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            then substr(p_topic, 12)::uuid
        end
        and auth.uid() in (trip.passenger_id, operator.user_id)
        and trip.status::text in ('accepted', 'arrived', 'start_requested', 'in_progress', 'paused')
        and public.transport_trip_working_now(trip.status::text, trip.scheduled_at, trip.operator_on_way_at)
    );
$$;

revoke all on function public.trip_route_channel_allowed(text) from public, anon;
grant execute on function public.trip_route_channel_allowed(text) to authenticated;

drop policy if exists "trip route: driver and passenger listen" on realtime.messages;
create policy "trip route: driver and passenger listen"
  on realtime.messages
  for select
  to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and public.trip_route_channel_allowed(realtime.topic())
  );

drop policy if exists "trip route: driver and passenger send" on realtime.messages;
create policy "trip route: driver and passenger send"
  on realtime.messages
  for insert
  to authenticated
  with check (
    realtime.messages.extension = 'broadcast'
    and public.trip_route_channel_allowed(realtime.topic())
  );

commit;
