-- Answering from the notification itself, KunThai staying closed (2026-12-31).
--
-- Until now Accept on a ride or delivery request opened KunThai, and a message
-- could only be answered inside it. Now the phone sends the answer to
-- supabase/functions/push-action, which calls one of these:
--
--  1. push_trip_accept: Accept, in one tap. The first operator still wins.
--  2. push_message_answer: Reply to, or mark as read, the chat a message
--     notification is about: an Explore chat, a Space's chat (by its team) or
--     an UrMall chat (buyer or store).
--  3. set_push_device_features: also keeps 'message_answers', reported by an
--     Android build that draws message notifications with these buttons.
--  4. push_outbox.answered_at: pushes answered this way no longer count in the
--     number on the app icon (send-native-push).
--
-- Both answers run AS THE PERSON (role authenticated, their auth.uid()), so
-- row level security and every trigger decide exactly as they do in the app:
-- a blocked person, a suspended operator or a removed store admin gets the
-- same refusal. That needs functions without SECURITY DEFINER (Postgres does
-- not allow changing role inside one); only the service role may call them,
-- after push-action has checked the push's signed token.
--
-- p_device ties an answer to the phone the push was sent to: a phone that was
-- signed out (its push token is gone) can no longer answer from an old
-- notification.
--
-- Nothing is deleted and no saved row is rewritten. Safe to run again.

alter table public.push_outbox add column if not exists answered_at timestamptz;

-- The first 32 characters of the push token's SHA-256; push-action never sees
-- or stores the token itself. Mirrors deviceTag in _shared/pushActionToken.ts.
create or replace function public.push_device_is_theirs(p_user uuid, p_device text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  select p_user is not null and coalesce(p_device, '') <> '' and exists (
    select 1 from public.push_device_tokens device
    where device.user_id = p_user
      and left(encode(sha256(convert_to(device.token, 'UTF8')), 'hex'), 32) = p_device
  );
$function$;

revoke all on function public.push_device_is_theirs(uuid, text) from public, anon, authenticated;
grant execute on function public.push_device_is_theirs(uuid, text) to service_role;

-- 1. Accept ---------------------------------------------------------------------

-- { ok: true, name, place, delivery, scheduled_at }  accepted (or already theirs)
-- { ok: false, reason }  taken | withdrawn | expired | busy | blocked |
--                        forbidden | unavailable
create or replace function public.push_trip_accept(p_trip uuid, p_user uuid, p_device text)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $function$
declare
  v_trip public.transport_trips%rowtype;
  v_operator_user uuid;
  v_role text := coalesce(nullif(current_setting('role', true), ''), 'none');
  v_result jsonb;
  v_reason text;
  v_count integer := 0;
begin
  if p_trip is null or not public.push_device_is_theirs(p_user, p_device) then
    return jsonb_build_object('ok', false, 'reason', 'unavailable');
  end if;

  select * into v_trip from public.transport_trips trip where trip.id = p_trip;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'unavailable');
  end if;
  select operator.user_id into v_operator_user
  from public.transport_fleets fleet
  join public.transport_operators operator on operator.id = fleet.operator_id
  where fleet.id = v_trip.fleet_id;
  if v_operator_user is distinct from p_user then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;

  -- A second tap, or an answer whose reply got lost: it is already theirs.
  if v_trip.status::text not in ('accepted', 'arrived', 'start_requested', 'in_progress', 'paused') then
    perform set_config('request.jwt.claim.sub', p_user::text, true);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', p_user::text, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    begin
      if v_trip.open_booking_id is not null then
        v_result := public.accept_transport_broadcast_request(p_trip, null, null);
        if not coalesce((v_result ->> 'ok')::boolean, false) then
          v_reason := coalesce(v_result ->> 'reason', 'unavailable');
        end if;
      else
        -- The same step as Accept on the request card.
        update public.transport_trips trip
        set status = 'accepted', updated_at = now()
        where trip.id = p_trip
          and trip.status in ('requested', 'waiting_operator', 'pending_confirmation')
          and (trip.broadcast_expires_at is null or trip.broadcast_expires_at > now());
        get diagnostics v_count = row_count;
        if v_count = 0 then
          v_reason := 'unavailable';
        end if;
      end if;
    exception
      when deadlock_detected then
        v_reason := 'taken';
      when insufficient_privilege then
        v_reason := 'blocked';
      when raise_exception then
        -- The app's own refusals, by their words (broadcastBookingModels.js).
        v_reason := case
          when sqlerrm ~* 'another operator (accepted this trip|already took this open booking)' then 'taken'
          when sqlerrm ~* 'passenger cancelled this request' then 'withdrawn'
          when sqlerrm ~* 'request has expired' then 'expired'
          when sqlerrm ~* 'complete your ongoing trip' then 'busy'
          when sqlerrm ~* 'no longer available' then 'unavailable'
          else 'blocked' end;
    end;
    perform set_config('role', v_role, true);
    if v_reason is not null then
      return jsonb_build_object('ok', false, 'reason', v_reason);
    end if;
  end if;
  update public.push_outbox push set answered_at = now()
  where push.user_id = p_user and push.answered_at is null and push.route = 'urride:trip:' || p_trip::text;

  return jsonb_build_object(
    'ok', true,
    'name', coalesce(public.push_short_text(nullif(btrim(v_trip.passenger_name), ''), 40), ''),
    'place', coalesce(public.push_short_text(nullif(btrim(v_trip.pickup_label), ''), 80), ''),
    'delivery', coalesce(coalesce(v_trip.trip_type, v_trip.trip_mode)::text = 'delivery', false),
    'scheduled_at', v_trip.scheduled_at
  );
end;
$function$;

revoke all on function public.push_trip_accept(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.push_trip_accept(uuid, uuid, text) to service_role;

-- 2. Reply and Mark as read -----------------------------------------------------

-- p_action 'reply' (p_text, and p_reply: the new message's id, named by the
-- phone so trying again never sends it twice) or 'read'. A reply also marks
-- the chat read, as opening it does.
-- { ok: true } | { ok: false, reason: invalid | unavailable | blocked }
create or replace function public.push_message_answer(
  p_action text, p_outbox uuid, p_user uuid, p_device text, p_text text default null, p_reply uuid default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $function$
declare
  v_role text := coalesce(nullif(current_setting('role', true), ''), 'none');
  v_push public.push_outbox%rowtype;
  v_source text;
  v_key text;
  v_text text := btrim(coalesce(p_text, ''), E' \t\r\n');
  v_explore public.explore_messages%rowtype;
  v_space uuid;
  v_people uuid[];
  v_mall public.marketplace_customer_messages%rowtype;
  v_as_buyer boolean;
  v_saved boolean := true;
  v_reason text;
begin
  if coalesce(p_action, '') not in ('reply', 'read')
     or (p_action = 'reply' and (v_text = '' or char_length(v_text) > 4000 or p_reply is null)) then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  if not public.push_device_is_theirs(p_user, p_device) then
    return jsonb_build_object('ok', false, 'reason', 'unavailable');
  end if;

  -- The push names its message: explore_message:<message>:<recipient> or
  -- urmall_message:<message>:<recipient>.
  select * into v_push from public.push_outbox push
  where push.id = p_outbox and push.user_id = p_user and push.kind in ('messages', 'urmall_message');
  v_source := split_part(coalesce(v_push.dedupe_key, ''), ':', 1);
  v_key := split_part(coalesce(v_push.dedupe_key, ''), ':', 2);
  if v_key !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    return jsonb_build_object('ok', false, 'reason', 'unavailable');
  end if;

  if v_source = 'explore_message' then
    select * into v_explore from public.explore_messages message where message.id = v_key::uuid;
    if not found then
      return jsonb_build_object('ok', false, 'reason', 'unavailable');
    end if;
    select conversation.space_id, conversation.participant_ids into v_space, v_people
    from public.explore_conversations conversation where conversation.id = v_explore.conversation_id;
  elsif v_source = 'urmall_message' then
    select * into v_mall from public.marketplace_customer_messages message where message.id = v_key::uuid;
    if not found then
      return jsonb_build_object('ok', false, 'reason', 'unavailable');
    end if;
    -- What the store wrote is answered by the buyer; what a buyer wrote, by the store.
    v_as_buyer := v_mall.sender_role = 'seller';
    if v_as_buyer is distinct from (v_mall.buyer_id is not distinct from p_user) then
      return jsonb_build_object('ok', false, 'reason', 'unavailable');
    end if;
  else
    return jsonb_build_object('ok', false, 'reason', 'unavailable');
  end if;

  perform set_config('request.jwt.claim.sub', p_user::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_user::text, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    if v_source = 'explore_message' then
      if p_action = 'reply' then
        insert into public.explore_messages (id, conversation_id, sender_id, body, media_type, metadata, read, created_at)
        values (p_reply, v_explore.conversation_id, p_user, v_text, 'text', '{}'::jsonb, false, now())
        on conflict (id) do nothing;
        v_saved := exists (
          select 1 from public.explore_messages message
          where message.id = p_reply and message.sender_id = p_user and message.conversation_id = v_explore.conversation_id
        );
        update public.explore_conversations set updated_at = now() where id = v_explore.conversation_id;
      end if;
      -- In a Space's chat the team marks only the customer's messages read,
      -- never a teammate's.
      update public.explore_messages message
      set read = true
      where message.conversation_id = v_explore.conversation_id
        and message.sender_id <> p_user
        and message.read = false
        and (v_space is null or p_user = any(coalesce(v_people, '{}'::uuid[])) or message.sender_id = v_explore.sender_id);
    else
      if p_action = 'reply' then
        insert into public.marketplace_customer_messages (
          id, buyer_id, business_id, product_id, product_name, buyer_name, topic, preview,
          message_type, conversation_key, sender_role, unread, media_url, media_type
        ) values (
          p_reply, v_mall.buyer_id, v_mall.business_id, v_mall.product_id, v_mall.product_name, v_mall.buyer_name,
          v_mall.topic, v_text, case when v_as_buyer then 'message' else v_mall.message_type end,
          v_mall.conversation_key, case when v_as_buyer then 'buyer' else 'seller' end, true, '', 'text'
        )
        on conflict (id) do nothing;
        v_saved := exists (
          select 1 from public.marketplace_customer_messages message
          where message.id = p_reply and message.sent_by = p_user and message.business_id = v_mall.business_id
        );
      end if;
      update public.marketplace_customer_messages message
      set unread = false
      where message.business_id = v_mall.business_id
        and message.buyer_id is not distinct from v_mall.buyer_id
        and message.sender_role = v_mall.sender_role
        and message.unread;
    end if;
    if not v_saved then
      v_reason := 'unavailable';
    end if;
  exception
    -- Blocked by the other person, no longer on the team, or restricted.
    when insufficient_privilege or raise_exception then
      v_reason := 'blocked';
  end;
  perform set_config('role', v_role, true);

  if v_reason is not null then
    return jsonb_build_object('ok', false, 'reason', v_reason);
  end if;
  -- Everything this chat had sent them so far is answered.
  update public.push_outbox push set answered_at = now()
  where push.user_id = p_user and push.answered_at is null and push.route = v_push.route;
  return jsonb_build_object('ok', true);
end;
$function$;

revoke all on function public.push_message_answer(text, uuid, uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.push_message_answer(text, uuid, uuid, text, text, uuid) to service_role;

-- 3. What this phone's build can do ----------------------------------------------

create or replace function public.set_push_device_features(p_token text, p_features text[])
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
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
        where feature in ('trip_actions', 'message_receipts', 'message_answers')
      ), '{}'::text[])
  where device.token = btrim(coalesce(p_token, ''))
    and device.user_id = caller;
end;
$function$;
