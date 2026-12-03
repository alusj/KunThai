-- Native push for UrMall and UrRide (2026-10-13).
--
-- Explore messages / notifications, UrMall order-status updates to the buyer
-- and admin campaigns already queue native pushes in public.push_outbox
-- (send-native-push delivers them). Nothing queued pushes for:
--   * UrMall conversations (marketplace_customer_messages), both directions;
--   * a new UrMall order, for the seller (notify_push_on_marketplace_order
--     only calls the web-push function push-send, never the native queue);
--   * UrMall bookings (marketplace_vertical_bookings: hotel and property
--     requests; restaurants use orders) and their status changes;
--   * UrRide operator alerts (transport_operator_alerts), passenger trip
--     updates (transport_passenger_notifications), and platform_notifications
--     rows created with the 'push' channel outside campaigns (UrRide rental
--     requests / confirmations / cancellations for company owners and admins).
--
-- This migration only ADDS functions and AFTER triggers. It changes no
-- existing function, trigger, table or policy, so Explore, campaigns, the
-- buyer order-status push and the web-push trigger keep working as before.
-- Every trigger body catches its own errors: a push problem never stops the
-- message, order, booking, alert or trip from being saved.
--
-- Recipients are resolved on the server from the row itself (business owner,
-- accepted business admins with message replies, buyer, the alert's operator,
-- the notification's passenger / user) and each one must pass the existing
-- push_recipient_allows(): a registered device, push turned on, the commerce
-- switch for UrMall, not the actor. UrRide additionally honours the account's
-- transport switch. dedupe_key makes every push at most once.
--
-- Re-runnable: create or replace / drop trigger if exists.

begin;

-- UrRide: push_recipient_allows() checks social / commerce only; transport
-- alerts also respect user_notification_preferences.transport_enabled.
create or replace function public.push_transport_recipient_allows(p_recipient uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.push_recipient_allows(p_recipient, 'transport', null, null, null)
    and coalesce((select prefs.transport_enabled from public.user_notification_preferences prefs
                  where prefs.user_id = p_recipient), true);
$$;

revoke all on function public.push_transport_recipient_allows(uuid) from public;

do $$ begin
  revoke all on function public.push_transport_recipient_allows(uuid) from anon, authenticated;
exception when undefined_object then null;
end $$;

-- 1. UrMall conversations -----------------------------------------------------
-- Buyer -> the business owner and accepted admins allowed to reply
-- (route urmall:business-messages). Seller -> the buyer (route urmall:messages).
create or replace function public.push_queue_urmall_message()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
  v_business text;
  v_from_seller boolean := lower(coalesce(new.sender_role, '')) = 'seller';
  v_title text;
  v_body text;
  v_route text;
begin
  begin
    select business.user_id, business.business_name into v_owner, v_business
    from public.marketplace_businesses business where business.id = new.business_id;

    v_body := public.push_short_text(coalesce(
      nullif(btrim(coalesce(new.preview, '')), ''),
      case when nullif(new.media_url, '') is not null then 'Sent an attachment' else 'New message' end), 160);

    if v_from_seller then
      v_title := coalesce(nullif(btrim(coalesce(v_business, '')), ''), 'UrMall');
      v_route := 'urmall:messages';
    else
      v_title := coalesce(nullif(btrim(coalesce(new.buyer_name, '')), ''), 'Customer')
        || coalesce(' · ' || nullif(btrim(coalesce(v_business, '')), ''), '');
      v_route := 'urmall:business-messages';
    end if;

    insert into public.push_outbox (user_id, title, body, route, kind, dedupe_key)
    select recipient, public.push_short_text(v_title, 100), v_body, v_route, 'urmall_message',
           'urmall_message:' || new.id::text || ':' || recipient::text
    from (
      select new.buyer_id as recipient where v_from_seller
      union
      select v_owner where not v_from_seller
      union
      select admin.user_id
      from public.marketplace_business_admins admin
      where not v_from_seller
        and admin.business_id = new.business_id
        and admin.status = 'accepted'
        and admin.responsibilities ->> 'messageReplies' = 'true'
    ) recipients
    where recipient is not null
      and (v_from_seller or recipient is distinct from new.buyer_id)
      and public.push_recipient_allows(recipient, 'commerce', null, null, null)
    on conflict (dedupe_key) do nothing;
  exception when others then
    raise warning 'push_queue_urmall_message skipped: %', sqlerrm;
  end;
  return new;
end;
$$;

drop trigger if exists push_queue_urmall_message on public.marketplace_customer_messages;

create trigger push_queue_urmall_message
after insert on public.marketplace_customer_messages
for each row execute function public.push_queue_urmall_message();

-- 2. New UrMall order -> seller ------------------------------------------------
create or replace function public.push_queue_urmall_new_order()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
  v_body text;
begin
  begin
    select business.user_id into v_owner
    from public.marketplace_businesses business where business.id = new.business_id;
    if v_owner is null or v_owner is not distinct from new.buyer_id then
      return new;
    end if;
    if not public.push_recipient_allows(v_owner, 'commerce', null, null, null) then
      return new;
    end if;
    v_body := public.push_short_text(coalesce(nullif(btrim(coalesce(to_jsonb(new) ->> 'preview', '')), ''), 'You received a new order'), 120)
      || case when new.total_amount is not null
           then ' - ' || coalesce(nullif(to_jsonb(new) ->> 'currency', '') || ' ', '') || new.total_amount::text
           else '' end;
    insert into public.push_outbox (user_id, title, body, route, kind, dedupe_key)
    values (v_owner, 'New UrMall order', public.push_short_text(v_body, 180), 'urmall:business', 'urmall_order',
            'urmall_new_order:' || new.id::text)
    on conflict (dedupe_key) do nothing;
  exception when others then
    raise warning 'push_queue_urmall_new_order skipped: %', sqlerrm;
  end;
  return new;
end;
$$;

drop trigger if exists push_queue_urmall_new_order on public.marketplace_orders;

create trigger push_queue_urmall_new_order
after insert on public.marketplace_orders
for each row execute function public.push_queue_urmall_new_order();

-- 3. UrMall bookings (hotel, property) ---------------------------------------------
-- New request -> seller; status change -> buyer.
create or replace function public.push_queue_urmall_booking()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
  v_listing text := coalesce(nullif(btrim(coalesce(new.listing_name, '')), ''), 'your listing');
  v_status text;
begin
  begin
    if tg_op = 'INSERT' then
      select business.user_id into v_owner
      from public.marketplace_businesses business where business.id = new.business_id;
      if v_owner is null or v_owner is not distinct from new.buyer_id
         or not public.push_recipient_allows(v_owner, 'commerce', null, null, null) then
        return new;
      end if;
      insert into public.push_outbox (user_id, title, body, route, kind, dedupe_key)
      values (v_owner, 'New booking request',
              public.push_short_text(coalesce(nullif(btrim(coalesce(new.buyer_name, '')), ''), 'A customer') || ' requested ' || v_listing, 180),
              'urmall:business', 'urmall_booking', 'urmall_booking:' || new.id::text || ':new')
      on conflict (dedupe_key) do nothing;
    elsif new.status is distinct from old.status and new.buyer_id is not null then
      if not public.push_recipient_allows(new.buyer_id, 'commerce', null, null, null) then
        return new;
      end if;
      v_status := initcap(replace(lower(coalesce(new.status, 'updated')), '_', ' '));
      insert into public.push_outbox (user_id, title, body, route, kind, dedupe_key)
      values (new.buyer_id, 'Booking update',
              public.push_short_text(v_listing || ': ' || v_status, 180),
              'orders', 'urmall_booking',
              'urmall_booking:' || new.id::text || ':' || lower(coalesce(new.status, '')) || ':' || txid_current()::text)
      on conflict (dedupe_key) do nothing;
    end if;
  exception when others then
    raise warning 'push_queue_urmall_booking skipped: %', sqlerrm;
  end;
  return new;
end;
$$;

drop trigger if exists push_queue_urmall_booking on public.marketplace_vertical_bookings;

create trigger push_queue_urmall_booking
after insert or update of status on public.marketplace_vertical_bookings
for each row execute function public.push_queue_urmall_booking();

-- 4. UrRide operator alerts -------------------------------------------------------
create or replace function public.push_queue_urride_operator_alert()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user uuid;
begin
  begin
    select operator.user_id into v_user
    from public.transport_operators operator where operator.id = new.operator_id;
    if v_user is null or not public.push_transport_recipient_allows(v_user) then
      return new;
    end if;
    insert into public.push_outbox (user_id, title, body, route, kind, dedupe_key)
    values (v_user,
            coalesce(nullif(public.push_short_text(new.title, 100), ''), 'UrRide'),
            public.push_short_text(new.body, 180),
            'urride', 'urride_operator', 'urride_operator_alert:' || new.id::text)
    on conflict (dedupe_key) do nothing;
  exception when others then
    raise warning 'push_queue_urride_operator_alert skipped: %', sqlerrm;
  end;
  return new;
end;
$$;

drop trigger if exists push_queue_urride_operator_alert on public.transport_operator_alerts;

create trigger push_queue_urride_operator_alert
after insert on public.transport_operator_alerts
for each row execute function public.push_queue_urride_operator_alert();

-- 5. UrRide passenger trip updates ------------------------------------------------
-- One trip change can write two rows (e.g. trip_status "Trip started" and
-- trip_started "Ride started"); one push per trip per transaction.
create or replace function public.push_queue_urride_passenger_notification()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  begin
    if new.passenger_id is null or not public.push_transport_recipient_allows(new.passenger_id) then
      return new;
    end if;
    insert into public.push_outbox (user_id, title, body, route, kind, dedupe_key)
    values (new.passenger_id,
            coalesce(nullif(public.push_short_text(new.title, 100), ''), 'UrRide'),
            public.push_short_text(new.body, 180),
            'urride', 'urride_trip',
            'urride_passenger:' || coalesce(new.trip_id, new.id)::text || ':' || new.passenger_id::text || ':' || txid_current()::text)
    on conflict (dedupe_key) do nothing;
  exception when others then
    raise warning 'push_queue_urride_passenger_notification skipped: %', sqlerrm;
  end;
  return new;
end;
$$;

drop trigger if exists push_queue_urride_passenger_notification on public.transport_passenger_notifications;

create trigger push_queue_urride_passenger_notification
after insert on public.transport_passenger_notifications
for each row execute function public.push_queue_urride_passenger_notification();

-- 6. Platform notifications with the push channel (not campaigns) ----------------
-- Campaign rows keep using push_queue_campaign_notifications. Rows created by
-- the platform with channels including 'push' (today: UrRide rental activity
-- for company owners and admins) are pushed to their user_id only.
create or replace function public.push_queue_platform_notification()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_sector text := lower(coalesce(new.sector, new.workspace, ''));
  v_allowed boolean;
begin
  begin
    if new.campaign_id is not null or new.user_id is null
       or not ('push' = any(coalesce(new.channels, '{}'::text[])))
       or (new.expires_at is not null and new.expires_at <= now()) then
      return new;
    end if;
    v_allowed := case
      when v_sector = 'transport' then public.push_transport_recipient_allows(new.user_id)
      when v_sector = 'marketplace' then public.push_recipient_allows(new.user_id, 'commerce', null, null, null)
      else public.push_recipient_allows(new.user_id, 'platform', null, null, null)
    end;
    if not v_allowed then
      return new;
    end if;
    insert into public.push_outbox (user_id, title, body, route, kind, dedupe_key)
    values (new.user_id,
            coalesce(nullif(public.push_short_text(new.title, 100), ''), 'KunThai'),
            public.push_short_text(new.body, 180),
            public.push_campaign_route(v_sector),
            coalesce(nullif(new.notification_type, ''), 'activity'),
            'platform_notification:' || new.id::text)
    on conflict (dedupe_key) do nothing;
  exception when others then
    raise warning 'push_queue_platform_notification skipped: %', sqlerrm;
  end;
  return new;
end;
$$;

drop trigger if exists push_queue_platform_notification on public.platform_notifications;

create trigger push_queue_platform_notification
after insert on public.platform_notifications
for each row execute function public.push_queue_platform_notification();

-- Trigger functions run as their owner; nobody calls them directly.
do $$
declare
  v_fn text;
begin
  foreach v_fn in array array[
    'push_queue_urmall_message()', 'push_queue_urmall_new_order()', 'push_queue_urmall_booking()',
    'push_queue_urride_operator_alert()', 'push_queue_urride_passenger_notification()',
    'push_queue_platform_notification()'
  ] loop
    execute format('revoke all on function public.%s from public', v_fn);
    begin
      execute format('revoke all on function public.%s from anon, authenticated', v_fn);
    exception when undefined_object then null;
    end;
  end loop;
end $$;

commit;
