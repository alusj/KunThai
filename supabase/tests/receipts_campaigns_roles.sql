-- Run ONLY against the disposable receipts_roles_test database:
-- psql -d receipts_roles_test -v ON_ERROR_STOP=1 -f supabase/tests/receipts_campaigns_roles.sql
\set ON_ERROR_STOP on
do $$ begin if current_database() <> 'receipts_roles_test' then raise exception 'This fixture requires the disposable receipts_roles_test database.'; end if; end $$;
drop schema if exists public cascade;
drop schema if exists auth cascade;
create schema public;
create schema auth;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role service_role; exception when duplicate_object then null; end $$;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create table auth.users(id uuid primary key, is_anonymous boolean default false, raw_user_meta_data jsonb default '{}');

-- Minimal stand-ins for what the migration builds on ------------------------------
create function public.explore_try_uuid(value text) returns uuid language plpgsql immutable as $$ begin return value::uuid; exception when others then return null; end $$;
create function public.push_short_text(v text, n integer) returns text language sql immutable as $$ select left(btrim(coalesce(v, '')), n) $$;
create table public.explore_profiles(user_id uuid primary key, display_name text);
create table public.explore_conversations(id uuid primary key, participant_ids uuid[], space_id uuid);
create table public.explore_messages(id uuid primary key default gen_random_uuid(), conversation_id uuid, sender_id uuid, metadata jsonb not null default '{}', created_at timestamptz default now(), delivered_at timestamptz);
create table public.space_team(space_id uuid, user_id uuid);
create function public.explore_space_can_reply_messages(s uuid, u uuid default auth.uid()) returns boolean language sql stable as $$ select exists(select 1 from public.space_team t where t.space_id = s and t.user_id = u) $$;
create table public.marketplace_businesses(id uuid primary key, user_id uuid, business_name text, business_kind text);
create table public.marketplace_business_admins(id uuid primary key default gen_random_uuid(), business_id uuid, user_id uuid, status text, responsibilities jsonb default '{}');
create table public.marketplace_customer_messages(id uuid primary key default gen_random_uuid(), business_id uuid, buyer_id uuid, sent_by uuid, sender_role text, created_at timestamptz default now(), delivered_at timestamptz);
create table public.marketplace_orders(id uuid primary key default gen_random_uuid(), business_id uuid, buyer_id uuid, status text default 'pending', preview text default '', currency text default 'EUR', total_amount numeric, seller_responded_at timestamptz);
create table public.marketplace_products(id uuid primary key default gen_random_uuid(), business_id uuid, user_id uuid, status text default 'active');
create table public.push_device_tokens(token text primary key, user_id uuid, platform text, features text[] not null default '{}');
create table public.push_outbox(id uuid primary key default gen_random_uuid(), user_id uuid not null, title text, body text, route text, kind text, dedupe_key text unique, created_at timestamptz default now(), sent_at timestamptz);
create table public.user_notification_preferences(user_id uuid primary key, push_enabled boolean default true, marketing_enabled boolean default true, commerce_enabled boolean default true);
create function public.push_recipient_allows(r uuid, c text, s text default null, a uuid default null, sp uuid default null) returns boolean language sql stable as $$
  select exists(select 1 from public.push_device_tokens where user_id = r) and exists(select 1 from public.user_notification_preferences where user_id = r and push_enabled) $$;
create table public.web_push_log(recipients uuid[], target text);
create function public.send_kunthai_push(r uuid[], t text, b text, target text, tag text) returns void language sql as $$ insert into public.web_push_log values (r, target) $$;
create function public.has_urmall_admin_responsibility(b uuid, k text) returns boolean language sql stable as $$
  select exists(select 1 from public.marketplace_business_admins a where a.business_id = b and a.user_id = auth.uid() and a.status = 'accepted' and coalesce((a.responsibilities ->> k)::boolean, false)) $$;
create function public.push_campaign_route(p_sector text) returns text language sql immutable as $$ select case p_sector when 'marketplace' then 'urmall' when 'transport' then 'urride' else 'notifications' end $$;
create table public.admin_notification_campaigns(id uuid primary key default gen_random_uuid(), title text, body text, sector text, audience_type text default 'all', audience_filter jsonb default '{}', priority text default 'normal',
  status text default 'approved', scheduled_at timestamptz, expires_at timestamptz, category text, action_target text, action_data jsonb default '{}', channels text[] default '{in_app,push}', presentation text default 'inbox',
  configuration jsonb default '{}', updated_at timestamptz, sent_at timestamptz, published_at timestamptz, published_by uuid, estimated_audience integer, delivery_count integer, last_error text);
create table public.platform_notifications(id uuid primary key default gen_random_uuid(), user_id uuid, campaign_id uuid, sector text, notification_type text, title text, body text, priority text, category text, workspace text,
  action_target text, action_data jsonb, channels text[], presentation text, display_config jsonb, dedupe_key text, expires_at timestamptz);
create unique index on public.platform_notifications(campaign_id, user_id) where campaign_id is not null;
create function public.admin_campaign_recipient_ids(s text, a text, f jsonb) returns setof uuid language sql stable as $$ select id from auth.users $$;
create function public.admin_log_action(text, text, text, uuid, uuid, text, jsonb, jsonb, jsonb) returns void language sql as $$ select $$;

create type public.fleet_kind as enum ('car','motorcycle','tricycle');
create type public.alert_kind as enum ('review','passenger_waiting','system','verification','payment');
create type public.alert_status as enum ('unread','read','archived');
create table public.transport_companies(id uuid primary key, owner_user_id uuid);
create table public.transport_company_members(company_id uuid, user_id uuid, full_name text, role text default 'operator', status text default 'active', service_status text default 'active', permissions jsonb default '{}');
create table public.transport_company_fleets(id uuid primary key, company_id uuid, operator_id uuid, fleet_code text, fleet_name text, plate_number text, service_category text default 'Ride and delivery', archived_at timestamptz, plan_suspended boolean default false);
create table public.transport_operators(id uuid primary key, user_id uuid, full_name text);
create table public.transport_fleets(id uuid primary key, operator_id uuid, company_id uuid, company_fleet_id uuid, fleet_type public.fleet_kind default 'motorcycle', service_category text default 'both', fleet_name text, plate_number text,
  active_status text default 'active', accepts_ride boolean default true, accepts_delivery boolean default true);
create table public.transport_trips(id uuid primary key, passenger_id uuid, passenger_name text, fleet_id uuid, status text default 'waiting_operator', trip_type text default 'ride', trip_mode text default 'ride', title text,
  pickup_label text default 'A', destination_label text default 'B', fare_amount numeric default 40, scheduled_at timestamptz, operator_on_way_at timestamptz, open_booking_id uuid, ended_by text, updated_at timestamptz);
create table public.transport_operator_alerts(id uuid primary key default gen_random_uuid(), operator_id uuid not null, fleet_id uuid, alert_type public.alert_kind default 'system', status public.alert_status default 'unread', title text not null, body text, action_label text, action_target text, read_at timestamptz);
create table public.transport_passenger_notifications(id uuid primary key default gen_random_uuid(), passenger_id uuid not null, trip_id uuid, fleet_id uuid, notification_type text, title text not null, body text);
create table public.transport_company_activities(id uuid primary key default gen_random_uuid(), company_id uuid, actor_user_id uuid, activity_type text, title text not null, body text, metadata jsonb default '{}');
create table public.transport_company_operator_invites(id uuid primary key default gen_random_uuid(), company_id uuid, company_fleet_id uuid, fleet_code text, operator_id uuid, operator_user_id uuid, operator_name text, status text, updated_at timestamptz default now());
create table public.blocked_fleets(id uuid);
create function public.transport_fleet_blocked(f uuid, c text) returns boolean language sql stable as $$ select exists(select 1 from public.blocked_fleets where id = f) $$;
create function public.transport_pickup_is_later(t timestamptz) returns boolean language sql stable as $$ select t is not null and t > now() + interval '30 minutes' $$;
create function public.transport_trip_working_now(s text, t timestamptz, w timestamptz) returns boolean language sql stable as $$
  select s in ('arrived','start_requested','in_progress','paused') or (s = 'accepted' and (t is null or w is not null or t <= now() + interval '20 minutes')) $$;
create function public.transport_company_user_has_permission(c uuid, p text, u uuid default auth.uid()) returns boolean language sql stable security definer as $$
  select exists(select 1 from public.transport_companies where id = c and owner_user_id = u)
    or exists(select 1 from public.transport_company_members m where m.company_id = c and m.user_id = u and m.status = 'active' and m.service_status = 'active' and (m.role = 'admin'
      or (m.role = 'fleet_manager' and p in ('view_company_hq','view_all_bookings','manage_fleets','view_company_activity'))
      or (m.role = 'dispatcher' and p in ('view_company_hq','view_all_bookings','dispatch_bookings','view_company_activity')))) $$;
-- The self-booking guard and the passenger's "declined" notice, as in production.
create function public.test_self_booking() returns trigger language plpgsql as $$ begin
  if exists(select 1 from public.transport_fleets f join public.transport_operators o on o.id = f.operator_id where f.id = new.fleet_id and o.user_id = new.passenger_id) then raise exception 'KT_SELF_BOOKING'; end if; return new; end $$;
create trigger test_self_booking before insert or update of fleet_id on public.transport_trips for each row execute function public.test_self_booking();
create function public.test_notify() returns trigger language plpgsql as $$ begin
  if new.status = 'cancelled' and new.ended_by = 'operator' then insert into public.transport_passenger_notifications(passenger_id, trip_id, fleet_id, notification_type, title) values (new.passenger_id, new.id, new.fleet_id, 'trip_declined', 'Operator declined your request'); end if; return new; end $$;
create trigger test_notify after update of status on public.transport_trips for each row execute function public.test_notify();

alter table public.marketplace_products enable row level security;
alter table public.transport_company_activities enable row level security;
create policy "business owners manage products" on public.marketplace_products for all
  using (exists (select 1 from public.marketplace_businesses b where b.id = business_id and b.user_id = (select auth.uid())))
  with check (exists (select 1 from public.marketplace_businesses b where b.id = business_id and b.user_id = (select auth.uid())) and (user_id is null or user_id = (select auth.uid())));
grant usage on schema public, auth to authenticated;
grant all on all tables in schema public to authenticated;

\i supabase/migrations/20261225090000_receipts_campaigns_roles.sql
-- Safe to run again.
\i supabase/migrations/20261225090000_receipts_campaigns_roles.sql

create trigger push_queue_campaign_notifications after insert on public.platform_notifications referencing new table as new_platform_notifications
  for each statement execute function public.push_queue_campaign_notifications();
create trigger seller_response before insert or update on public.marketplace_orders for each row execute function public.mark_marketplace_seller_response();
create trigger new_order_push after insert on public.marketplace_orders for each row execute function public.push_queue_urmall_new_order();
create trigger new_order_web after insert on public.marketplace_orders for each row execute function public.notify_push_on_marketplace_order();
create trigger trip_activity after update of status on public.transport_trips for each row execute function public.transport_company_record_trip_status_action();

create function public.test_assert(ok boolean, label text) returns void language plpgsql as $$ begin if ok is not true then raise exception 'FAILED: %', label; end if; end $$;
create function public.expect_error(command text, fragment text) returns void language plpgsql as $$
declare v_text text; begin
  begin execute command; exception when others then v_text := sqlerrm; end;
  if v_text is null then raise exception 'FAILED: no error for %', command; end if;
  if position(fragment in v_text) = 0 then raise exception 'FAILED: expected "%", got "%"', fragment, v_text; end if;
end $$;
create function public.as_user(u uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub', coalesce(u::text, ''), false) $$;
create function public.u(n integer) returns uuid language sql immutable as $$ select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

-- 1. Receipts --------------------------------------------------------------------
-- 1 sender · 2 iPhone · 3 older Android · 4 new Android · 5 no phone · 6/7 one Space's team
insert into auth.users(id) select u(n) from generate_series(1, 60) n;
insert into push_device_tokens(token, user_id, platform, features) values
  ('t2', u(2), 'ios', '{}'), ('t3', u(3), 'android', '{trip_actions}'), ('t4', u(4), 'android', '{message_receipts,trip_actions}'), ('t7', u(7), 'ios', '{}');
insert into space_team values (u(900), u(6)), (u(900), u(7));
insert into explore_conversations values (u(100), array[u(1), u(2)], null), (u(101), array[u(1), u(3)], null), (u(102), array[u(1), u(4)], null), (u(103), array[u(6), u(2)], u(900));
insert into explore_messages(id, conversation_id, sender_id, metadata) values
  (u(200), u(100), u(1), '{}'), (u(201), u(101), u(1), '{}'), (u(202), u(102), u(1), '{}'), (u(203), u(103), u(6), jsonb_build_object('actor', jsonb_build_object('spaceId', u(900))));
insert into push_outbox(id, user_id, kind, dedupe_key) values
  (u(300), u(2), 'messages', 'explore_message:' || u(200) || ':' || u(2)),
  (u(301), u(3), 'messages', 'explore_message:' || u(201) || ':' || u(3)),
  (u(302), u(4), 'messages', 'explore_message:' || u(202) || ':' || u(4)),
  (u(303), u(7), 'messages', 'explore_message:' || u(203) || ':' || u(7)),
  (u(304), u(2), 'messages', 'explore_message:not-an-id:x'),
  (u(305), u(2), 'reaction', 'explore_message:' || u(202) || ':' || u(2));
create function delivered(m uuid) returns boolean language sql as $$ select delivered_at is not null from explore_messages where id = m $$;
select test_assert(not delivered(u(200)), 'waiting in the queue is not delivered');
update push_outbox set sent_at = now();
select test_assert(delivered(u(200)), 'an iPhone message is delivered with KunThai closed');
select test_assert(delivered(u(201)), 'an older Android message is delivered with KunThai closed');
select test_assert(not delivered(u(202)), 'a phone that confirms by itself is waited for (and another kind of push marks nothing)');
select test_assert(not delivered(u(203)), 'a teammate receiving the Space''s own message is not the customer');
select test_assert((push_message_received(u(302), u(3)) ->> 'ok') = 'false', 'someone else''s receipt is refused');
select test_assert(not delivered(u(202)), 'a refused receipt marks nothing');
select test_assert((push_message_received(u(302), u(4)) ->> 'ok') = 'true' and delivered(u(202)), 'the phone''s own receipt marks it delivered');
select as_user(u(7));
select test_assert(mark_explore_messages_delivered() = 0, 'the open app follows the same Space rule');
select as_user(u(2));
select test_assert(mark_explore_messages_delivered() = 1 and delivered(u(203)), 'the customer''s open app marks the Space''s message');
create temp table first_time as select delivered_at from explore_messages where id = u(200);
update push_outbox set sent_at = null where id = u(300);
update push_outbox set sent_at = now() + interval '1 hour' where id = u(300);
select test_assert((select delivered_at from explore_messages where id = u(200)) = (select delivered_at from first_time), 'the first delivery time stays');

insert into marketplace_businesses values (u(400), u(2), 'Shop', 'retail');
insert into marketplace_customer_messages(id, business_id, buyer_id, sent_by, sender_role) values (u(410), u(400), u(3), u(3), 'buyer'), (u(411), u(400), u(3), u(2), 'seller');
insert into push_outbox(id, user_id, kind, dedupe_key) values (u(310), u(2), 'urmall_message', 'urmall_message:' || u(410) || ':' || u(2)), (u(311), u(3), 'urmall_message', 'urmall_message:' || u(411) || ':' || u(3));
update push_outbox set sent_at = now() where id in (u(310), u(311));
select test_assert((select bool_and(delivered_at is not null) from marketplace_customer_messages), 'UrMall messages are delivered both ways with KunThai closed');

select as_user(u(3));
select set_push_device_features('t3', array['trip_actions','message_receipts','other']);
select test_assert((select features = array['message_receipts','trip_actions'] from push_device_tokens where token = 't3'), 'the phone can say it confirms messages');
select set_push_device_features('t2', array['message_receipts']);
select test_assert((select features = '{}' from push_device_tokens where token = 't2'), 'only for one''s own phone');
select as_user(null);

-- 2. Campaigns --------------------------------------------------------------------
insert into user_notification_preferences(user_id, marketing_enabled) values (u(2), false), (u(3), true), (u(4), true);
insert into admin_notification_campaigns(id, title, body, sector, category, action_target, action_data) values
  (u(500), 'Offer', 'Body', 'marketplace', 'announcement', 'urmall:product', jsonb_build_object('productId', u(77))),
  (u(501), 'Security', 'Body', 'platform', 'security', null, '{}');
select admin_publish_campaign_rows(u(500)), admin_publish_campaign_rows(u(501));
select test_assert(not exists(select 1 from platform_notifications where campaign_id = u(500) and user_id = u(2)), 'offers off: no announcement on screen or in the inbox');
select test_assert(not exists(select 1 from push_outbox where dedupe_key like 'campaign:' || u(500) || '%' and user_id = u(2)), 'offers off: no announcement alert');
select test_assert(exists(select 1 from platform_notifications where campaign_id = u(500) and user_id = u(5)), 'people without saved settings still get it');
select test_assert(exists(select 1 from push_outbox where dedupe_key like 'campaign:' || u(501) || '%' and user_id = u(2)), 'security notices always arrive');
select test_assert((select route from push_outbox where dedupe_key like 'campaign:' || u(500) || '%' and user_id = u(3)) = 'urmall:product:' || u(77), 'the alert opens the button''s product');
select test_assert((select delivery_count = 59 from admin_notification_campaigns where id = u(500)), 'the campaign counts who really got it');
select test_assert(push_campaign_action_route('transport', 'urride:company-dashboard', '{}', '{}') = 'urride:company-dashboard', 'button screen');
select test_assert(push_campaign_action_route('transport', null, null, '{"inbox":"urride.company"}') = 'urride:company-dashboard', 'no button: the company dashboard');
select test_assert(push_campaign_action_route('marketplace', '', '{}', '{"inbox":"urmall.seller"}') = 'urmall:business', 'no button: the seller dashboard');
select test_assert(push_campaign_action_route('transport', 'external', '{"url":"https://example.com"}', '{"inbox":"urride.operator"}') = 'urride:operator-dashboard', 'a web link stays on its button');
select test_assert(push_campaign_action_route('platform', 'profile', jsonb_build_object('userId', u(9)), '{}') = 'explore:person:' || u(9), 'a profile');
select test_assert(push_campaign_action_route('platform', 'verification', '{}', '{}') = 'explore:profile' and push_campaign_action_route('platform', 'settings', '{}', '{}') = 'explore:settings', 'settings and verification');
select test_assert(push_campaign_action_route('platform', 'explore:post', '{"postId":"x"}', '{}') = 'notifications', 'a broken post id falls back');

-- 3. UrMall -------------------------------------------------------------------------
-- 2 owner · 10 orders admin · 11 products admin · 12 invited · 3 buyer
insert into marketplace_business_admins(business_id, user_id, status, responsibilities) values
  (u(400), u(10), 'accepted', '{"dashboardAccess":true}'), (u(400), u(11), 'accepted', '{"addProducts":true}'), (u(400), u(12), 'pending', '{"dashboardAccess":true}');
insert into push_device_tokens(token, user_id, platform) values ('t10', u(10), 'android'), ('t11', u(11), 'android'), ('t12', u(12), 'android');
insert into user_notification_preferences(user_id) values (u(10)), (u(11)), (u(12));
insert into marketplace_products(id, business_id, user_id) values (u(420), u(400), u(11)), (u(421), u(401), u(11));
insert into marketplace_orders(id, business_id, buyer_id, total_amount) values (u(430), u(400), u(3), 20), (u(431), u(400), u(10), 20), (u(432), u(400), u(3), 20);
select test_assert((select array_agg(user_id order by user_id) = array[u(2), u(10)] from push_outbox where dedupe_key like 'urmall_new_order:' || u(430) || '%'), 'the owner and the orders admin hear about a new order');
select test_assert((select array_agg(user_id) = array[u(2)] from push_outbox where dedupe_key like 'urmall_new_order:' || u(431) || '%'), 'not the admin who placed it');
select test_assert(exists(select 1 from push_outbox where dedupe_key = 'urmall_new_order:' || u(430)), 'the owner''s alert keeps its key');
select test_assert((select recipients @> array[u(2), u(10)] and cardinality(recipients) = 2 from web_push_log limit 1), 'the browser alert goes to the same people');
select as_user(u(10));
update marketplace_orders set status = 'shipped' where id = u(430);
update marketplace_orders set status = 'cancelled' where id = u(431);
select test_assert((select seller_responded_at is not null from marketplace_orders where id = u(430)), 'an admin''s answer counts as the shop''s');
select test_assert((select seller_responded_at is null from marketplace_orders where id = u(431)), 'an admin cannot answer their own purchase');
select as_user(u(11));
update marketplace_orders set status = 'shipped' where id = u(432);
select test_assert((select seller_responded_at is null from marketplace_orders where id = u(432)), 'an admin without orders access does not count');
select as_user(u(2));
set role authenticated;
update marketplace_products set status = 'paused' where id = u(420);
select test_assert((select status = 'paused' and user_id = u(11) from marketplace_products where id = u(420)), 'the owner pauses a product an admin added');
select test_assert(not exists(select 1 from marketplace_products where id = u(421)), 'another shop''s product stays out of reach');
select expect_error(format('insert into marketplace_products(business_id) values (%L)', u(401)), 'row-level security');
reset role;

-- 4. UrRide --------------------------------------------------------------------------
-- 20 owner · 21 dispatcher · 22 fleet manager · 23 company admin · 31-38 operators · 40 passenger
insert into transport_companies values (u(600), u(20)), (u(601), u(50));
insert into transport_company_members(company_id, user_id, full_name, role) values
  (u(600), u(21), 'Dana Dispatch', 'dispatcher'), (u(600), u(22), 'Femi Fleet', 'fleet_manager'), (u(600), u(23), 'Ada Admin', 'admin');
insert into transport_company_members(company_id, user_id, full_name) select u(600), u(n), 'Op ' || n from generate_series(31, 38) n;
insert into transport_operators select u(700 + n), u(n), 'Op ' || n from generate_series(31, 39) n;
insert into transport_company_fleets(id, company_id, operator_id, fleet_name) select u(800 + n), u(600), u(700 + n), 'Bike ' || n from generate_series(31, 38) n;
insert into transport_company_fleets(id, company_id, operator_id, fleet_name) values (u(839), u(601), u(739), 'Other');
insert into transport_fleets(id, operator_id, company_id, company_fleet_id, fleet_name) select u(1000 + n), u(700 + n), u(600), u(800 + n), 'Bike ' || n from generate_series(31, 38) n;
insert into transport_fleets(id, operator_id, company_id, company_fleet_id, fleet_name) values (u(1039), u(739), u(601), u(839), 'Other');
update transport_fleets set active_status = 'offline' where id = u(1033);
update transport_fleets set fleet_type = 'car' where id = u(1034);
update transport_company_members set service_status = 'suspended' where user_id = u(36);
insert into blocked_fleets values (u(1037));
insert into transport_trips(id, passenger_id, passenger_name, fleet_id, status) values
  (u(1100), u(40), 'Pat', u(1031), 'waiting_operator'), (u(1101), u(41), 'Busy', u(1035), 'in_progress'), (u(1102), u(40), 'Pat', u(1031), 'waiting_operator'),
  (u(1103), u(40), 'Pat', u(1031), 'accepted'), (u(1105), u(38), 'Op 38', u(1031), 'waiting_operator'), (u(1106), u(40), 'Pat', u(1039), 'waiting_operator');
insert into transport_trips(id, passenger_id, fleet_id, status, open_booking_id) values (u(1104), u(40), u(1031), 'requested', u(1));
update transport_trips set status = 'waiting_operator' where id = u(1103);
insert into transport_operator_alerts(operator_id, fleet_id, alert_type, title, action_target) values (u(731), u(1031), 'passenger_waiting', 'New booking request', u(1100)::text);
truncate transport_company_activities;

select as_user(u(21));
create temp table options as select entry ->> 'companyFleetId' as fleet, entry ->> 'status' as status from jsonb_array_elements(transport_company_dispatch_options(u(1100)) -> 'options') entry;
select test_assert((select status from options where fleet = u(832)::text) = 'available', 'a free operator');
select test_assert((select status from options where fleet = u(833)::text) = 'offline', 'an offline operator');
select test_assert((select status from options where fleet = u(835)::text) = 'busy', 'a busy operator');
select test_assert((select count(*) = 2 from options where fleet in (u(836)::text, u(837)::text) and status = 'suspended'), 'suspended and blocked operators');
select test_assert(not exists(select 1 from options where fleet in (u(831)::text, u(834)::text, u(839)::text)), 'not the current one, another vehicle type or another company');
select test_assert((transport_company_dispatch_options(u(1104)) ->> 'movable') = 'false', 'a request several operators have cannot be moved');

select expect_error(format('select dispatch_transport_company_trip(%L, ''move'', %L)', u(1100), u(833)), 'offline');
select expect_error(format('select dispatch_transport_company_trip(%L, ''move'', %L)', u(1100), u(834)), 'same kind of vehicle');
select expect_error(format('select dispatch_transport_company_trip(%L, ''move'', %L)', u(1100), u(835)), 'another trip');
select expect_error(format('select dispatch_transport_company_trip(%L, ''move'', %L)', u(1100), u(836)), 'cannot take bookings');
select expect_error(format('select dispatch_transport_company_trip(%L, ''move'', %L)', u(1100), u(839)), 'Choose another operator');
select expect_error(format('select dispatch_transport_company_trip(%L, ''move'', %L)', u(1100), u(831)), 'Choose another operator');
select expect_error(format('select dispatch_transport_company_trip(%L, ''move'', %L)', u(1104), u(832)), 'cannot be moved');
select expect_error(format('select dispatch_transport_company_trip(%L, ''move'', %L)', u(1105), u(838)), 'cannot take bookings');
select expect_error(format('select dispatch_transport_company_trip(%L, ''decline'')', u(1101)), 'no longer waiting');
select expect_error(format('select dispatch_transport_company_trip(%L, ''decline'')', u(1106)), 'Only the company owner');
select expect_error(format('select dispatch_transport_company_trip(%L, ''steal'')', u(1100)), 'Unknown');

select dispatch_transport_company_trip(u(1100), 'move', u(832));
select test_assert((select fleet_id = u(1032) and status = 'waiting_operator' and fare_amount = 40 from transport_trips where id = u(1100)), 'the booking moved, still waiting, same fare');
select test_assert(exists(select 1 from transport_operator_alerts where operator_id = u(732) and alert_type = 'passenger_waiting' and action_target = u(1100)::text), 'the new operator''s phone rings');
select test_assert(not exists(select 1 from transport_operator_alerts where operator_id = u(731) and alert_type = 'passenger_waiting' and status = 'unread'), 'the old request no longer waits for the first operator');
select test_assert(exists(select 1 from transport_operator_alerts where operator_id = u(731) and title = 'Booking moved to another operator'), 'the first operator is told');
select test_assert(exists(select 1 from transport_passenger_notifications where passenger_id = u(40) and notification_type = 'trip_operator_changed' and body like 'Op 32%'), 'the passenger is told');
select test_assert((select array_agg(body) = array['Dana Dispatch moved the booking of Pat from Op 31 to Op 32.'] from transport_company_activities), 'the company sees who moved it');

select dispatch_transport_company_trip(u(1102), 'decline');
select test_assert((select status = 'cancelled' and ended_by = 'operator' from transport_trips where id = u(1102)), 'declined');
select test_assert((select count(*) = 1 from transport_passenger_notifications where trip_id = u(1102) and notification_type = 'trip_declined'), 'the passenger is told once');
select test_assert(exists(select 1 from transport_company_activities where body = 'Dana Dispatch declined the booking of Op 31 for Pat.'), 'the record names the dispatcher');
select test_assert(coalesce(current_setting('kunthai.dispatch_actor', true), '') = '', 'the name does not leak into later changes');
update transport_trips set status = 'cancelled' where id = u(1103);
select test_assert(exists(select 1 from transport_company_activities where body = 'Op 31 declined or cancelled the booking for Pat.'), 'an operator''s own decline reads as before');

select as_user(u(22));
select expect_error(format('select dispatch_transport_company_trip(%L, ''decline'')', u(1100)), 'Only the company owner');
select expect_error(format('select transport_company_dispatch_options(%L)', u(1100)), 'Only the company owner');
set role authenticated;
insert into transport_company_activities(company_id, actor_user_id, activity_type, title) values (u(600), u(22), 'vehicle_updated', 'Vehicle updated');
select expect_error(format('insert into transport_company_activities(company_id, actor_user_id, title) values (%L, %L, ''x'')', u(600), u(20)), 'row-level security');
select expect_error(format('insert into transport_company_activities(company_id, actor_user_id, title) values (%L, %L, ''x'')', u(601), u(22)), 'row-level security');
reset role;
insert into transport_company_fleets(id, company_id, fleet_name) values (u(850), u(600), 'New bike');
insert into transport_company_operator_invites(company_id, operator_user_id, operator_name, status) values (u(600), u(31), 'Op 31', 'accepted');
select assign_transport_company_operator_vehicle(u(850), u(31));
select test_assert(exists(select 1 from transport_company_activities where activity_type = 'vehicle_operator_assigned' and body = 'Femi Fleet assigned Op 31 to New bike.'), 'the fleet manager''s assignment is recorded');
select as_user(u(31));
set role authenticated;
select expect_error(format('insert into transport_company_activities(company_id, actor_user_id, title) values (%L, %L, ''x'')', u(600), u(31)), 'row-level security');
select expect_error(format('select dispatch_transport_company_trip(%L, ''decline'')', u(1100)), 'Only the company owner');
reset role;

-- Company campaigns: people who can open the company dashboard.
select test_assert(admin_notification_user_matches_target(u(20), 'urride.company_dashboard.all'), 'the owner');
select test_assert(admin_notification_user_matches_target(u(21), 'urride.company_dashboard.transport'), 'a dispatcher');
select test_assert(not admin_notification_user_matches_target(u(32), 'urride.company_dashboard.all'), 'not an operator-only member');
select test_assert(admin_notification_user_matches_target(u(32), 'urride.operator.all') and admin_notification_user_matches_target(u(32), 'urride.general'), 'who still gets operator and all-UrRide campaigns');

select 'receipts, campaigns and roles: all assertions passed' as result;
