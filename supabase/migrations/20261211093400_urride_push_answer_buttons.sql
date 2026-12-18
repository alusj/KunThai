-- UrRide answer buttons on push notifications (2026-12-11).
--
-- A new ride or delivery request reaches the operator's lock screen with
-- Accept and Decline; "Your operator has arrived" reaches the passenger with
-- I'm coming and OK. Accept opens KunThai on the request (the fare and the
-- late-hour safety card are confirmed there). Decline and I'm coming work
-- without opening the app: the phone sends the push's signed action token to
-- supabase/functions/push-action, which calls push_trip_action below.
--
-- 1. push_device_tokens.features: what this phone's KunThai build can do.
--    Builds with the answer buttons report 'trip_actions'
--    (set_push_device_features). send-native-push only sends Android its own
--    data message, which the app draws with buttons, to phones that report
--    it; older builds keep the plain notification they understand. iPhone
--    needs no flag: an older build shows the same push without buttons.
-- 2. push_trip_action(action, trip, user): Decline (the operator) and
--    I'm coming (the passenger). Service role only: push-action checks the
--    token's signature and expiry first. The trip's state is checked again
--    here, so a request taken by someone else, cancelled or expired answers
--    'unavailable' and nothing changes.
--
-- Apply by hand (supabase db query --linked -f <this file>, then
-- migration repair --status applied 20261211093400).

alter table public.push_device_tokens
  add column if not exists features text[] not null default '{}';

-- Only names this file knows; anything else is dropped.
create or replace function public.set_push_device_features(p_token text, p_features text[])
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  caller uuid := auth.uid();
begin
  if caller is null then
    raise exception 'Sign in to turn on push alerts.' using errcode = '42501';
  end if;
  update public.push_device_tokens device
  set features = coalesce((
        select array_agg(distinct feature order by feature)
        from unnest(coalesce(p_features, '{}'::text[])) as feature
        where feature in ('trip_actions')
      ), '{}'::text[])
  where device.token = btrim(coalesce(p_token, ''))
    and device.user_id = caller;
end;
$$;

revoke all on function public.set_push_device_features(text, text[]) from public;
do $$ begin
  revoke all on function public.set_push_device_features(text, text[]) from anon;
exception when undefined_object then null;
end $$;
grant execute on function public.set_push_device_features(text, text[]) to authenticated;

create or replace function public.push_trip_action(p_action text, p_trip uuid, p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_trip public.transport_trips%rowtype;
  v_operator uuid;
  v_operator_user uuid;
  v_count integer := 0;
  v_name text;
  v_title text;
begin
  if p_trip is null or p_user is null or coalesce(p_action, '') not in ('decline', 'coming') then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;

  select * into v_trip from public.transport_trips trip where trip.id = p_trip;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'unavailable');
  end if;

  select fleet.operator_id, operator.user_id into v_operator, v_operator_user
  from public.transport_fleets fleet
  join public.transport_operators operator on operator.id = fleet.operator_id
  where fleet.id = v_trip.fleet_id;

  -- The trip's triggers see the same person as when they answer in the app
  -- (auth.uid()), e.g. "the operator declined" for the passenger.
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_user::text, 'role', 'authenticated')::text, true);

  if p_action = 'decline' then
    if v_operator_user is distinct from p_user then
      return jsonb_build_object('ok', false, 'reason', 'forbidden');
    end if;
    -- The same step as Decline on the request card (status cancelled,
    -- ended by the operator), only while the request is still open.
    update public.transport_trips trip
    set status = 'cancelled',
        ended_by = 'operator',
        updated_at = now()
    where trip.id = p_trip
      and trip.status in ('requested', 'waiting_operator', 'pending_confirmation')
      and (trip.broadcast_expires_at is null or trip.broadcast_expires_at > now());
    get diagnostics v_count = row_count;
    if v_count = 0 then
      return jsonb_build_object('ok', false, 'reason', 'unavailable');
    end if;
    return jsonb_build_object('ok', true);
  end if;

  -- I'm coming: the passenger (or sender) tells the operator who is waiting.
  if v_trip.passenger_id is distinct from p_user then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;
  if v_trip.status <> 'arrived' or v_operator is null then
    return jsonb_build_object('ok', false, 'reason', 'unavailable');
  end if;

  v_name := coalesce(
    nullif(btrim(v_trip.passenger_name), ''),
    case when coalesce(v_trip.trip_type, v_trip.trip_mode) = 'delivery' then 'The sender' else 'Your passenger' end
  );
  v_title := public.push_short_text(v_name || ' is coming', 100);

  -- Once is enough: a second tap within 10 minutes adds nothing.
  if not exists (
    select 1 from public.transport_operator_alerts alert
    where alert.operator_id = v_operator
      and alert.action_target = p_trip::text
      and alert.title = v_title
      and alert.created_at > now() - interval '10 minutes'
  ) then
    -- Reaches the operator as their usual alert and push.
    insert into public.transport_operator_alerts (
      operator_id, fleet_id, alert_type, title, body, action_label, action_target
    ) values (
      v_operator,
      v_trip.fleet_id,
      'system',
      v_title,
      'They know you have arrived at ' || coalesce(nullif(btrim(v_trip.pickup_label), ''), 'the pickup') || '.',
      'Open trip',
      p_trip::text
    );
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.push_trip_action(text, uuid, uuid) from public;
do $$ begin
  revoke all on function public.push_trip_action(text, uuid, uuid) from anon, authenticated;
exception when undefined_object then null;
end $$;
grant execute on function public.push_trip_action(text, uuid, uuid) to service_role;
