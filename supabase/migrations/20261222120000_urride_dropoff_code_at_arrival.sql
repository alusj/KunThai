-- UrRide deliveries: the drop-off code is sent when the rider reaches the
-- receiver, 2026-12-22.
--
-- Until now the receiver only learned the 4-digit drop-off code if the sender
-- passed it on (the tracking link or a text). Now, when the rider taps
-- Delivered, the app calls transport_parcel_send_dropoff_code(trip), which:
--
--   * sends the receiver an in-app notification (and push) with the code,
--     when the receiver phone on the booking belongs to a KunThai account
--     (matched server side through kunthai_account_identities; the rider never
--     sees the code and the sender is never told whether the number has an
--     account);
--   * always sends the sender the same code, so a receiver without KunThai
--     can still get it (the sender reads it out or shares the tracking link);
--   * starts a 30-minute window for that code. After 30 minutes the code no
--     longer works and the rider taps "Send the code again", which makes a
--     new code. Inside the window "Send again" repeats the same code, so a
--     code the sender already texted keeps working.
--   * allows one send a minute and 6 sends per delivery.
--
-- The check stays on the server (transport_parcel_check_code): 5 wrong codes
-- lock the step for 10 minutes, as before, and an expired code is refused
-- with reason 'expired'. A delivery whose code was never sent this way (an
-- older app build) keeps working exactly as before: no window, no expiry.
--
-- 1. transport_parcel_handovers: dropoff_code_sent_at, dropoff_code_expires_at,
--    dropoff_code_send_count, receiver_user_id (who was notified, if anyone).
-- 2. transport_parcel_send_dropoff_code(trip)   operator only.
-- 3. transport_parcel_check_code(...)           adds the expiry check.
--
-- Function and column changes only. No row is changed. Re-runnable.

begin;

alter table public.transport_parcel_handovers
  add column if not exists dropoff_code_sent_at timestamptz,
  add column if not exists dropoff_code_expires_at timestamptz,
  add column if not exists dropoff_code_send_count int not null default 0,
  add column if not exists receiver_user_id uuid references auth.users(id) on delete set null;

-- The KunThai account that owns the receiver phone on a delivery, if exactly
-- that number is registered. Server only.
create or replace function public.transport_parcel_receiver_account(p_trip public.transport_trips)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select identity.user_id
  from public.kunthai_account_identities identity
  where p_trip.receiver_phone is not null
    and btrim(p_trip.receiver_phone) <> ''
    and identity.normalized_phone = public.normalize_kunthai_phone(p_trip.receiver_phone, p_trip.country_iso)
  limit 1;
$$;

revoke all on function public.transport_parcel_receiver_account(public.transport_trips) from public, anon, authenticated;

create or replace function public.transport_parcel_send_dropoff_code(p_trip_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_trip public.transport_trips;
  v_handover public.transport_parcel_handovers;
  v_operator_user uuid := auth.uid();
  v_rider text;
  v_code text;
  v_new_code boolean := false;
  v_receiver uuid;
  v_route text;
  v_minutes int := 30;
begin
  if v_operator_user is null then
    raise exception 'Sign in to update this delivery.' using errcode = '42501';
  end if;

  select * into v_trip from public.transport_trips where id = p_trip_id for update;
  if v_trip.id is null or coalesce(v_trip.trip_type, v_trip.trip_mode) <> 'delivery' then
    raise exception 'Delivery not found.';
  end if;

  if not exists (
    select 1
    from public.transport_fleets fleet
    join public.transport_operators operator on operator.id = fleet.operator_id
    where fleet.id = v_trip.fleet_id
      and operator.user_id = v_operator_user
  ) then
    raise exception 'Only the assigned operator can update this delivery.' using errcode = '42501';
  end if;

  if v_trip.status not in ('in_progress', 'paused') then
    return jsonb_build_object('ok', false, 'reason', 'wrong_status', 'status', v_trip.status);
  end if;

  v_handover := public.transport_parcel_ensure_handover(v_trip.id);
  select * into v_handover from public.transport_parcel_handovers where trip_id = v_trip.id for update;

  -- One send a minute: the rider sees the same result again, nothing is sent.
  if v_handover.dropoff_code_sent_at is not null
     and v_handover.dropoff_code_sent_at > now() - interval '60 seconds' then
    return jsonb_build_object(
      'ok', true,
      'throttled', true,
      'receiver_notified', v_handover.receiver_user_id is not null,
      'expires_at', v_handover.dropoff_code_expires_at,
      'retry_in', greatest(1, 60 - extract(epoch from now() - v_handover.dropoff_code_sent_at)::int)
    );
  end if;

  if v_handover.dropoff_code_send_count >= 6 then
    return jsonb_build_object('ok', false, 'reason', 'send_limit');
  end if;

  -- Same code while it is still valid (so a code the sender already passed on
  -- keeps working); a new code once the window has run out.
  v_code := v_handover.dropoff_code;
  if v_handover.dropoff_code_expires_at is not null and v_handover.dropoff_code_expires_at <= now() then
    v_code := public.transport_parcel_random_code();
    v_new_code := true;
  end if;

  v_receiver := public.transport_parcel_receiver_account(v_trip);
  if v_receiver = v_operator_user then
    v_receiver := null;
  end if;

  update public.transport_parcel_handovers
  set dropoff_code = v_code,
      dropoff_failed_attempts = case when v_new_code then 0 else dropoff_failed_attempts end,
      dropoff_code_sent_at = now(),
      dropoff_code_expires_at = case
        when v_new_code or dropoff_code_expires_at is null then now() + make_interval(mins => v_minutes)
        else dropoff_code_expires_at
      end,
      dropoff_code_send_count = dropoff_code_send_count + 1,
      receiver_user_id = v_receiver
  where trip_id = v_trip.id
  returning * into v_handover;

  select split_part(coalesce(nullif(btrim(operator.full_name), ''), 'Your rider'), ' ', 1)
    into v_rider
  from public.transport_fleets fleet
  join public.transport_operators operator on operator.id = fleet.operator_id
  where fleet.id = v_trip.fleet_id;
  v_rider := coalesce(v_rider, 'Your rider');

  v_route := concat_ws(' ',
    coalesce(nullif(v_trip.title, ''), 'Delivery'),
    '-',
    coalesce(nullif(v_trip.pickup_label, ''), 'pickup'),
    'to',
    coalesce(nullif(v_trip.destination_label, ''), 'destination')
  );

  -- Receiver: no trip_id, so the notification opens the UrRide inbox and not
  -- a trip the receiver does not own. The push goes out through the usual
  -- push_queue_urride_passenger_notification trigger.
  if v_receiver is not null and v_receiver is distinct from v_trip.passenger_id then
    insert into public.transport_passenger_notifications (
      passenger_id, trip_id, fleet_id, notification_type, title, body
    )
    values (
      v_receiver,
      null,
      v_trip.fleet_id,
      'parcel_receiver_code',
      'Your package has arrived',
      v_rider || ' is at the drop-off with your package. Give them this code to receive it: '
        || v_code || '. It works for the next '
        || greatest(1, ceil(extract(epoch from v_handover.dropoff_code_expires_at - now()) / 60.0))::int
        || ' minutes.'
    );
  end if;

  -- Sender: always, so a receiver without KunThai can still get the code.
  if v_trip.passenger_id is not null then
    insert into public.transport_passenger_notifications (
      passenger_id, trip_id, fleet_id, notification_type, title, body
    )
    values (
      v_trip.passenger_id,
      v_trip.id,
      v_trip.fleet_id,
      'parcel_at_dropoff',
      case when v_new_code then 'New drop-off code for your parcel' else 'Rider at the drop-off' end,
      v_route || '. ' || v_rider || ' is at the drop-off. The drop-off code is '
        || v_code || '. Share it only with the receiver.'
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'throttled', false,
    'new_code', v_new_code,
    'receiver_notified', v_receiver is not null,
    'expires_at', v_handover.dropoff_code_expires_at,
    'retry_in', 60
  );
end;
$$;

-- transport_parcel_check_code as in 20261022140000, plus: a drop-off code
-- whose window has passed is refused with reason 'expired' (not counted as a
-- wrong try).
create or replace function public.transport_parcel_check_code(
  p_trip public.transport_trips,
  p_step text,
  p_code text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_handover public.transport_parcel_handovers;
  v_failed int;
  v_expected text;
begin
  if not exists (
    select 1
    from public.transport_fleets fleet
    join public.transport_operators operator on operator.id = fleet.operator_id
    where fleet.id = p_trip.fleet_id
      and operator.user_id = auth.uid()
  ) then
    raise exception 'Only the assigned operator can update this delivery.' using errcode = '42501';
  end if;

  v_handover := public.transport_parcel_ensure_handover(p_trip.id);
  v_failed := case when p_step = 'pickup' then v_handover.pickup_failed_attempts else v_handover.dropoff_failed_attempts end;
  if v_handover.last_failed_at < now() - interval '10 minutes' then
    v_failed := 0;
  end if;
  if v_failed >= 5 then
    return jsonb_build_object('ok', false, 'reason', 'locked');
  end if;

  if p_step = 'dropoff'
     and v_handover.dropoff_code_expires_at is not null
     and v_handover.dropoff_code_expires_at <= now() then
    return jsonb_build_object('ok', false, 'reason', 'expired');
  end if;

  v_expected := case when p_step = 'pickup' then v_handover.pickup_code else v_handover.dropoff_code end;
  if regexp_replace(coalesce(p_code, ''), '\D', '', 'g') = v_expected then
    return jsonb_build_object('ok', true);
  end if;

  update public.transport_parcel_handovers
  set pickup_failed_attempts = case when p_step = 'pickup' then v_failed + 1 else pickup_failed_attempts end,
      dropoff_failed_attempts = case when p_step = 'dropoff' then v_failed + 1 else dropoff_failed_attempts end,
      last_failed_at = now()
  where trip_id = p_trip.id;

  return jsonb_build_object('ok', false, 'reason', case when v_failed + 1 >= 5 then 'locked' else 'wrong_code' end, 'attempts_left', greatest(0, 4 - v_failed));
end;
$$;

revoke all on function public.transport_parcel_check_code(public.transport_trips, text, text) from public, anon, authenticated;

revoke all on function public.transport_parcel_send_dropoff_code(uuid) from public, anon;
grant execute on function public.transport_parcel_send_dropoff_code(uuid) to authenticated;

commit;
