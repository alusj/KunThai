-- Run right after supabase/tests/explore_verification.sql in the same
-- disposable explore_verification_test database (it reuses its people, roles
-- and account rules):
-- psql ... -f supabase/tests/explore_verification.sql
-- psql ... -f supabase/tests/admin_teamwork.sql
\set ON_ERROR_STOP on
do $$ begin if current_database() <> 'explore_verification_test' then raise exception 'This fixture requires the disposable explore_verification_test database.'; end if; end $$;

-- Stubs ----------------------------------------------------------------------
alter table public.admin_cases add column case_number bigserial, add column sector text not null default 'explore', add column queue text not null default 'support',
  add column resource_type text not null default 'explore_support_ticket', add column resource_id uuid default gen_random_uuid(), add column title text not null default '',
  add column description text not null default '', add column status text not null default 'new', add column priority text not null default 'normal',
  add column subject_user_id uuid references auth.users on delete set null, add column assignee_user_id uuid, add column assigned_at timestamptz,
  add column metadata jsonb not null default '{}', add column created_at timestamptz not null default now(), add column updated_at timestamptz;
alter table public.admin_cases enable row level security;
create policy "admins read scoped cases" on public.admin_cases for select to authenticated using (public.admin_has_permission('cases.view', sector));
create table public.admin_case_notes(id uuid primary key default gen_random_uuid(), case_id uuid not null references public.admin_cases on delete cascade,
  author_user_id uuid not null references auth.users, body text not null, visibility text not null default 'internal', created_at timestamptz not null default clock_timestamp());
create table public.admin_case_events(id uuid primary key default gen_random_uuid(), case_id uuid not null references public.admin_cases on delete cascade, actor_user_id uuid,
  event_type text not null, from_status text, to_status text, summary text not null default '', metadata jsonb not null default '{}', created_at timestamptz not null default clock_timestamp());
create table public.admin_activity_notifications(id uuid primary key default gen_random_uuid(), recipient_user_id uuid not null references auth.users on delete cascade,
  notification_type text not null constraint admin_activity_notifications_notification_type_check check (notification_type in ('admin_action', 'case_intake', 'case_resubmitted', 'system')),
  title text not null, body text not null default '', priority text not null default 'normal', actor_user_id uuid, audit_log_id uuid, case_id uuid, sector text, action_key text,
  resource_type text, resource_id uuid, metadata jsonb not null default '{}', read_at timestamptz, created_at timestamptz not null default now());
create unique index on public.admin_activity_notifications (recipient_user_id, case_id, notification_type) where case_id is not null;
alter table public.explore_posts add column if not exists created_at timestamptz default now(), add column if not exists moderation_status text;
create table public.marketplace_businesses(id uuid primary key default gen_random_uuid(), user_id uuid, business_name text);
create table public.marketplace_orders(id uuid primary key default gen_random_uuid(), business_id uuid, status text, total_amount numeric, created_at timestamptz default now(),
  buyer_id uuid, buyer_name text, preview text, currency text, delivery_location text);
create table public.marketplace_vertical_bookings(id uuid primary key default gen_random_uuid(), business_id uuid, buyer_id uuid, listing_name text, buyer_name text, phone text,
  start_date date, end_date date, note text, status text, created_at timestamptz default now());
create table public.transport_companies(id uuid primary key default gen_random_uuid(), owner_user_id uuid, company_name text);
create table public.transport_operators(id uuid primary key default gen_random_uuid(), user_id uuid, full_name text);
create table public.transport_fleets(id uuid primary key default gen_random_uuid(), operator_id uuid, company_id uuid);
create table public.transport_trips(id uuid primary key default gen_random_uuid(), passenger_id uuid, fleet_id uuid, trip_mode text, status text, pickup_label text, destination_label text,
  fare_amount numeric, fare_currency text, passenger_name text, contact_phone text, trip_note text, open_booking_id uuid, created_at timestamptz default now());
create table public.transport_company_rentals(id uuid primary key default gen_random_uuid(), company_id uuid, title text);
create table public.transport_rental_reservations(id uuid primary key default gen_random_uuid(), rental_id uuid, customer_user_id uuid, customer_name text, starts_at timestamptz, ends_at timestamptz,
  total_price numeric, currency text, status text, created_at timestamptz default now());

\i supabase/migrations/20261223190000_admin_teamwork.sql
\i supabase/migrations/20261223190000_admin_teamwork.sql

insert into public.admin_permissions(permission_key, name) values ('cases.view', 'v'), ('cases.manage', 'm'), ('explore.view', 'e'), ('marketplace.view', 'm'), ('transport.view', 't') on conflict do nothing;
insert into public.admin_role_permissions select r.id, p from public.admin_roles r, unnest(array['cases.view', 'cases.manage', 'users.view', 'users.manage']) p
where r.role_key in ('transport_manager', 'marketplace_manager', 'explore_manager', 'chief_admin', 'super_admin') on conflict do nothing;
insert into public.admin_role_permissions select r.id, v.p from (values ('transport_manager', 'transport.view'), ('marketplace_manager', 'marketplace.view'), ('explore_manager', 'explore.view'),
  ('auditor', 'users.view'), ('auditor', 'cases.view'), ('super_admin', 'transport.view'), ('super_admin', 'marketplace.view'), ('super_admin', 'explore.view')) v(k, p)
join public.admin_roles r on r.role_key = v.k on conflict do nothing;
-- The explore manager works for Explore only; an auditor reads but changes nothing.
update public.admin_assignments set sector_scopes = array['explore'] where user_id = '99999999-0000-0000-0000-000000000006';
insert into auth.users(id, email) values ('e5000000-0000-0000-0000-000000000001', 'aud@x.test');
insert into public.admin_assignments(user_id, role_id, sector_scopes) select 'e5000000-0000-0000-0000-000000000001', id, array['explore'] from public.admin_roles where role_key = 'auditor';

create function pg_temp.as_user(p text) returns void language sql as $$ select set_config('request.jwt.claim.sub', case p
  when 'explore' then '99999999-0000-0000-0000-000000000006' when 'urride' then 'e4000000-0000-0000-0000-000000000001' when 'urride2' then 'e4000000-0000-0000-0000-000000000002'
  when 'urmall' then 'e4000000-0000-0000-0000-000000000003' when 'chief' then 'c0000000-0000-0000-0000-00000000000c' when 'super' then 'e4000000-0000-0000-0000-000000000004'
  when 'auditor' then 'e5000000-0000-0000-0000-000000000001' when 'person' then 'e3000000-0000-0000-0000-000000000004' end, false) $$;
create function pg_temp.expect_error(p_sql text, p_fragment text) returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
    if position(lower(p_fragment) in lower(sqlerrm)) = 0 then raise exception 'expected "%" got "%"', p_fragment, sqlerrm; end if;
    return;
  end;
  raise exception 'expected error "%" but statement succeeded', p_fragment;
end $$;
create function pg_temp.ok(p boolean, p_what text) returns void language plpgsql as $$ begin if p is not true then raise exception 'failed: %', p_what; end if; end $$;
create temp table ids(k text primary key, v uuid);
grant all on ids to authenticated;
create function pg_temp.id(p text) returns uuid language sql as $$ select v from ids where k = p $$;
insert into ids values ('person', 'e3000000-0000-0000-0000-000000000004'), ('verified', 'e3000000-0000-0000-0000-000000000001'),
  ('t2', 'e4000000-0000-0000-0000-000000000002'), ('m1', 'e4000000-0000-0000-0000-000000000003'), ('explore', '99999999-0000-0000-0000-000000000006');
delete from public.platform_account_controls;

-- 1. Everything an account does -----------------------------------------------
insert into public.explore_posts(user_id, body) values (pg_temp.id('person'), 'Hello Freetown');
insert into ids values ('shop', gen_random_uuid()), ('own', gen_random_uuid()), ('op', gen_random_uuid()), ('fleet', gen_random_uuid()), ('cofleet', gen_random_uuid()), ('co', gen_random_uuid()), ('rental', gen_random_uuid()), ('open', gen_random_uuid());
insert into public.marketplace_businesses values (pg_temp.id('shop'), gen_random_uuid(), 'Big Shop'), (pg_temp.id('own'), pg_temp.id('person'), 'My Shop');
insert into public.marketplace_orders(business_id, status, total_amount, buyer_id, buyer_name, preview, currency, delivery_location) values
  (pg_temp.id('shop'), 'completed', 4242.42, pg_temp.id('person'), 'Me', 'Rice', 'SLE', '12 Secret Street'), (pg_temp.id('own'), 'pending', 20, gen_random_uuid(), 'Buyer', 'Oil', 'SLE', 'There');
insert into public.marketplace_vertical_bookings(business_id, buyer_id, listing_name, buyer_name, phone, start_date, end_date, note, status) values
  (pg_temp.id('shop'), pg_temp.id('person'), 'Room 4', 'Me', '+23299', '2026-12-01', '2026-12-03', 'private note', 'confirmed');
insert into public.transport_operators values (pg_temp.id('op'), pg_temp.id('person'), 'Driver Me');
insert into public.transport_companies values (pg_temp.id('co'), pg_temp.id('person'), 'My Cars');
insert into public.transport_fleets values (pg_temp.id('fleet'), pg_temp.id('op'), null), (pg_temp.id('cofleet'), null, pg_temp.id('co'));
insert into public.transport_trips(passenger_id, fleet_id, trip_mode, status, pickup_label, destination_label, passenger_name, contact_phone, trip_note, open_booking_id) values
  (pg_temp.id('person'), null, 'ride', 'completed', 'Home', 'Work', 'Me', '+23277', 'my note', null),
  (pg_temp.id('person'), null, 'ride', 'completed', 'A', 'B', 'Me', null, null, pg_temp.id('open')), (pg_temp.id('person'), null, 'ride', 'taken', 'A', 'B', 'Me', null, null, pg_temp.id('open')),
  (pg_temp.id('person'), null, 'ride', 'withdrawn', 'A', 'B', 'Me', null, null, pg_temp.id('rental')), (pg_temp.id('person'), null, 'ride', 'withdrawn', 'A', 'B', 'Me', null, null, pg_temp.id('rental')),
  (gen_random_uuid(), pg_temp.id('fleet'), 'ride', 'completed', 'C', 'D', 'P', null, null, null), (gen_random_uuid(), pg_temp.id('cofleet'), 'ride', 'completed', 'C', 'D', 'P', null, null, null),
  (gen_random_uuid(), pg_temp.id('fleet'), 'ride', 'taken', 'C', 'D', 'P', null, null, pg_temp.id('co')), (gen_random_uuid(), pg_temp.id('fleet'), 'delivery', 'completed', 'C', 'D', 'P', null, null, null);
insert into public.transport_company_rentals values (pg_temp.id('rental'), pg_temp.id('co'), 'Jeep');
insert into public.transport_rental_reservations(rental_id, customer_user_id, customer_name, starts_at, ends_at, total_price, currency, status) values (pg_temp.id('rental'), gen_random_uuid(), 'C', now(), now() + interval '1 day', 9, 'SLE', 'confirmed');
grant execute on function pg_temp.id(text), pg_temp.ok(boolean, text), pg_temp.as_user(text), pg_temp.expect_error(text, text) to authenticated;

set role authenticated;
select pg_temp.as_user('urmall');
select pg_temp.ok((select string_agg((a ->> 'area') || '=' || (a ->> 'count'), ',' order by n) from jsonb_array_elements(public.admin_account_activity(pg_temp.id('person'))) with ordinality x(a, n))
  = 'posts=1,orders_bought=1,orders_sold=1,bookings_made=1,bookings_received=0,rides_taken=3,rides_given=2,deliveries_sent=0,deliveries_carried=1,rentals_taken=0,rentals_given=1',
  'counts ' || (select string_agg((a ->> 'area') || '=' || (a ->> 'count'), ',' order by n) from jsonb_array_elements(public.admin_account_activity(pg_temp.id('person'))) with ordinality x(a, n)));
select pg_temp.ok(public.admin_account_activity(pg_temp.id('person'), 'orders_bought') -> 'rows' -> 0 ->> 'person' = 'Big Shop', 'own team sees details');
select pg_temp.ok(public.admin_account_activity(pg_temp.id('person'), 'rides_taken')::text !~ '(Home|Work|Me|note|2327)' and (public.admin_account_activity(pg_temp.id('person'), 'rides_taken') ->> 'details') = 'false', 'another team sees when and status only');
select pg_temp.as_user('urride');
select pg_temp.ok(public.admin_account_activity(pg_temp.id('person'), 'rides_taken')::text ~ 'Home → Work' and public.admin_account_activity(pg_temp.id('person'), 'rides_taken')::text !~ '(23277|my note)', 'no phone or note');
select pg_temp.ok(public.admin_account_activity(pg_temp.id('person'), 'orders_bought')::text !~ '(Rice|Secret|4242\.42)', 'orders stay with UrMall');
select pg_temp.expect_error($$select public.admin_account_activity(pg_temp.id('person'), 'messages')$$, 'Unknown section');
select pg_temp.expect_error($$select * from public.admin_account_activity_rows(pg_temp.id('person'), 'orders_bought')$$, 'permission denied');
select pg_temp.as_user('person');
select pg_temp.expect_error($$select public.admin_account_activity(pg_temp.id('person'))$$, 'Not authorized');
select pg_temp.expect_error($$select public.admin_team_inbox()$$, 'Not authorized');

-- 2. Asking another team about a case --------------------------------------------
reset role;
insert into public.admin_cases(id, sector, queue, resource_type, title, description, subject_user_id, metadata) values
  ('ca000000-0000-0000-0000-000000000001', 'explore', 'reports', 'explore_post_report', 'Reported post', 'A driver is insulting people', pg_temp.id('person'), '{"source":{"passport_path":"secret.jpg"}}'),
  ('ca000000-0000-0000-0000-000000000002', 'explore', 'support', 'explore_support_ticket', 'Lost parcel', 'My order never came', null, '{}'),
  ('ca000000-0000-0000-0000-000000000003', 'transport', 'support', 'urride_account_deletion_request', 'Delete me', '', null, '{}');
insert into ids values ('c1', 'ca000000-0000-0000-0000-000000000001'), ('c2', 'ca000000-0000-0000-0000-000000000002'), ('c3', 'ca000000-0000-0000-0000-000000000003');
set role authenticated;
select pg_temp.as_user('urride');
select pg_temp.expect_error($$select public.admin_case_teamwork(pg_temp.id('c1'))$$, 'not open to your team');
select pg_temp.expect_error($$select public.admin_ask_team(pg_temp.id('c1'), 'transport', 'let me in please')$$, 'Not authorized');
select pg_temp.expect_error($$select public.admin_case_note(pg_temp.id('c1'), 'let me in')$$, 'Not authorized');
select pg_temp.as_user('auditor');
select pg_temp.expect_error($$select public.admin_ask_team(pg_temp.id('c1'), 'transport', 'please look')$$, 'Not authorized');
select pg_temp.ok((public.admin_case_teamwork(pg_temp.id('c1')) ->> 'canNote') = 'false', 'an auditor only reads');
select pg_temp.as_user('explore');
select pg_temp.expect_error($$select public.admin_ask_team(pg_temp.id('c1'), 'explore', 'please look')$$, 'another team');
select pg_temp.expect_error($$select public.admin_ask_team(pg_temp.id('c1'), 'transport', '  hi ')$$, 'what you need');
select pg_temp.expect_error($$select public.admin_case_note(pg_temp.id('c1'), 'look', array[pg_temp.id('t2')])$$, 'cannot see this case');
select public.admin_ask_team(pg_temp.id('c1'), 'transport', 'Is this person one of your drivers?');
select pg_temp.expect_error($$select public.admin_ask_team(pg_temp.id('c1'), 'transport', 'Hello again there')$$, 'already been asked');
insert into ids select 'r1', (public.admin_case_teamwork(pg_temp.id('c1')) -> 'requests' -> 0 ->> 'id')::uuid;
select pg_temp.expect_error($$select public.admin_answer_team_request(pg_temp.id('r1'), 'I answer for them')$$, 'Not authorized');
-- Two mentions on the same case are two alerts.
select public.admin_case_note(pg_temp.id('c1'), 'Please check the plate', array[pg_temp.id('t2'), pg_temp.id('t2'), auth.uid()]);
select public.admin_case_note(pg_temp.id('c1'), 'And the licence', array[pg_temp.id('t2')]);
reset role;
select pg_temp.ok((select count(*) from public.admin_activity_notifications where recipient_user_id = pg_temp.id('t2') and notification_type = 'case_mention') = 2, 'mention alerts');
select pg_temp.ok((select count(*) from public.admin_activity_notifications where notification_type = 'team_request' and recipient_user_id = pg_temp.id('t2')) = 1, 'the team is told');
select pg_temp.ok(not exists (select 1 from public.admin_activity_notifications where recipient_user_id = pg_temp.id('m1')), 'UrMall was not asked');
set role authenticated;
select pg_temp.as_user('urride2');
select pg_temp.ok((public.admin_team_inbox() ->> 'count')::int = 1 and public.admin_team_inbox() -> 'waiting' -> 0 ->> 'caseTitle' = 'Reported post', 'inbox');
select pg_temp.ok(public.admin_case_teamwork(pg_temp.id('c1'))::text !~ 'secret' and jsonb_array_length(public.admin_case_teamwork(pg_temp.id('c1')) -> 'notes') = 2
  and (public.admin_case_teamwork(pg_temp.id('c1')) ->> 'canOpenFull') = 'false' and (public.admin_case_teamwork(pg_temp.id('c1')) ->> 'canAsk') = 'false', 'a copy without private fields');
select pg_temp.ok(not exists (select 1 from public.admin_cases where id = pg_temp.id('c1')), 'the case itself stays closed');
select pg_temp.expect_error($$select * from public.admin_team_requests$$, 'permission denied');
select pg_temp.expect_error($$select public.admin_withdraw_team_request(pg_temp.id('r1'))$$, 'Not authorized');
select public.admin_case_note(pg_temp.id('c1'), 'Looking now', array[pg_temp.id('explore')]);
select public.admin_answer_team_request(pg_temp.id('r1'), 'Yes, driver since May.');
select pg_temp.expect_error($$select public.admin_answer_team_request(pg_temp.id('r1'), 'Changed my mind')$$, 'already been answered');
select pg_temp.as_user('explore');
select pg_temp.ok(public.admin_case_teamwork(pg_temp.id('c1')) -> 'requests' -> 0 ->> 'answer' = 'Yes, driver since May.', 'answer arrives');
select pg_temp.ok(public.admin_team_inbox() -> 'asked' -> 0 ->> 'status' = 'answered', 'asked list');
-- A question that is taken back closes the case to that team.
select public.admin_ask_team(pg_temp.id('c1'), 'marketplace', 'Do they have a shop?');
insert into ids select 'r2', (r ->> 'id')::uuid from jsonb_array_elements(public.admin_case_teamwork(pg_temp.id('c1')) -> 'requests') r where r ->> 'team' = 'marketplace';
select public.admin_withdraw_team_request(pg_temp.id('r2'));
select pg_temp.as_user('urmall');
select pg_temp.expect_error($$select public.admin_case_teamwork(pg_temp.id('c1'))$$, 'not open to your team');
select pg_temp.expect_error($$select public.admin_answer_team_request(pg_temp.id('r2'), 'Yes they do')$$, 'already been answered or taken back');

-- 3. Handing a case over ------------------------------------------------------------
select pg_temp.expect_error($$select public.admin_hand_over_case(pg_temp.id('c2'), 'marketplace', 'Give it to me')$$, 'Not authorized');
select pg_temp.as_user('explore');
select pg_temp.expect_error($$select public.admin_hand_over_case(pg_temp.id('c1'), 'transport', 'This one is yours')$$, 'Only support cases');
select pg_temp.expect_error($$select public.admin_hand_over_case(pg_temp.id('c2'), 'explore', 'This one is yours')$$, 'another team');
select pg_temp.ok((public.admin_hand_over_case(pg_temp.id('c2'), 'marketplace', 'This is about an order') ->> 'stillOpenToYou') = 'false', 'handed over');
select pg_temp.expect_error($$select public.admin_case_teamwork(pg_temp.id('c2'))$$, 'not open to your team');
select pg_temp.as_user('urmall');
select pg_temp.ok(exists (select 1 from public.admin_cases where id = pg_temp.id('c2')) and public.admin_case_teamwork(pg_temp.id('c2')) -> 'notes' -> 0 ->> 'body' = 'This is about an order'
  and public.admin_case_teamwork(pg_temp.id('c2'))::text ~ 'Handed over from Explore to UrMall', 'the history moves with it');
select pg_temp.as_user('urride');
select pg_temp.expect_error($$select public.admin_hand_over_case(pg_temp.id('c3'), 'explore', 'Take this one')$$, 'Only support cases');

-- 4. Joint decision ----------------------------------------------------------------
select pg_temp.as_user('auditor');
select pg_temp.expect_error($$select public.admin_propose_joint_decision(pg_temp.id('person'), 'suspended', 'Three complaints this week', array['explore'])$$, 'Not authorized');
select pg_temp.as_user('explore');
select pg_temp.expect_error($$select public.admin_propose_joint_decision(auth.uid(), 'suspended', 'Three complaints this week', array['explore'])$$, 'your own account');
select pg_temp.expect_error($$select public.admin_propose_joint_decision(pg_temp.id('person'), 'active', 'Three complaints this week', array['explore'])$$, 'Invalid account status');
select pg_temp.expect_error($$select public.admin_propose_joint_decision(pg_temp.id('person'), 'suspended', 'Three complaints this week', '{}')$$, 'Choose the teams');
select pg_temp.expect_error($$select public.admin_propose_joint_decision(pg_temp.id('verified'), 'suspended', 'Three complaints this week', array['explore'], null, null, pg_temp.id('c1'))$$, 'not about this account');
insert into ids select 'd1', (public.admin_propose_joint_decision(pg_temp.id('person'), 'suspended', 'Three complaints this week', array['transport', 'marketplace', 'transport'], null, null, pg_temp.id('c1')) ->> 'id')::uuid;
select pg_temp.expect_error($$select public.admin_propose_joint_decision(pg_temp.id('person'), 'warned', 'Three complaints this week', array['explore'])$$, 'already deciding');
select pg_temp.expect_error($$select public.admin_decide_joint_decision(pg_temp.id('d1'), 'approve', 'You were rude to people.')$$, 'Only a Chief');
select pg_temp.as_user('urride');
insert into ids select 'v1', (v ->> 'id')::uuid from jsonb_array_elements(public.admin_account_joint_decisions(pg_temp.id('person')) -> 'rows' -> 0 -> 'views') v where v ->> 'team' = 'transport';
insert into ids select 'v2', (v ->> 'id')::uuid from jsonb_array_elements(public.admin_account_joint_decisions(pg_temp.id('person')) -> 'rows' -> 0 -> 'views') v where v ->> 'team' = 'marketplace';
select pg_temp.expect_error($$select public.admin_answer_team_request(pg_temp.id('v1'), 'Good driver otherwise')$$, 'Choose your team');
select pg_temp.expect_error($$select public.admin_answer_team_request(pg_temp.id('v2'), 'Bad shop too', 'agree')$$, 'Not authorized');
select public.admin_answer_team_request(pg_temp.id('v1'), 'Good driver otherwise', 'unsure');
select public.admin_answer_team_request(pg_temp.id('v1'), 'We looked again: agree', 'agree');
select pg_temp.expect_error($$select public.admin_decide_joint_decision(pg_temp.id('d1'), 'cancel')$$, 'Not authorized');
select pg_temp.as_user('urmall');
select public.admin_answer_team_request(pg_temp.id('v2'), 'No complaints here', 'disagree');
reset role;
select pg_temp.ok((select count(*) from public.admin_activity_notifications where title = 'All teams have answered' and recipient_user_id = 'c0000000-0000-0000-0000-00000000000c') = 1, 'the Chief is told once');
set role authenticated;
select pg_temp.as_user('chief');
select pg_temp.ok((select (d ->> 'canDecide')::boolean from jsonb_array_elements(public.admin_team_inbox() -> 'decisions') d), 'the Chief sees it');
select pg_temp.expect_error($$select public.admin_decide_joint_decision(pg_temp.id('d1'), 'approve', 'short')$$, 'message the person will receive');
select pg_temp.expect_error($$select public.admin_decide_joint_decision(pg_temp.id('d1'), 'maybe', 'I do not know yet')$$, 'Unknown action');
select public.admin_decide_joint_decision(pg_temp.id('d1'), 'approve', 'Your account broke our rules on respect.');
select pg_temp.expect_error($$select public.admin_decide_joint_decision(pg_temp.id('d1'), 'decline', 'Too late now')$$, 'already been answered');
select pg_temp.as_user('urmall');
select pg_temp.expect_error($$select public.admin_answer_team_request(pg_temp.id('v2'), 'We changed our mind', 'agree')$$, 'already been answered');
reset role;
select pg_temp.ok((select status from public.platform_account_controls where user_id = pg_temp.id('person')) = 'suspended', 'suspended');
select pg_temp.ok((select body from public.platform_notifications where user_id = pg_temp.id('person') order by created_at desc limit 1) = 'Your account broke our rules on respect.'
  and not exists (select 1 from public.platform_notifications where body like '%Three complaints%'), 'the person never gets the internal reason');
-- A verified account still needs its second admin.
set role authenticated;
select pg_temp.as_user('explore');
insert into ids select 'd2', (public.admin_propose_joint_decision(pg_temp.id('verified'), 'restricted', 'Selling fake tickets', array['marketplace'], array['explore', 'marketplace']) ->> 'id')::uuid;
select pg_temp.as_user('chief');
select pg_temp.ok((public.admin_decide_joint_decision(pg_temp.id('d2'), 'approve', 'We are checking a complaint.') ->> 'secondAdmin')::boolean, 'second admin');
reset role;
select pg_temp.ok(not exists (select 1 from public.platform_account_controls where user_id = pg_temp.id('verified')), 'nothing happens before the second admin');
set role authenticated;
insert into ids select 'a2', (public.admin_account_protection(pg_temp.id('verified')) -> 'pending' ->> 'id')::uuid;
select pg_temp.expect_error($$select public.admin_review_verified_action(pg_temp.id('a2'), true)$$, 'different admin');
select pg_temp.as_user('super');
select public.admin_review_verified_action(pg_temp.id('a2'), true);
reset role;
select pg_temp.ok((select restricted_sectors @> array['explore', 'marketplace'] and status = 'restricted' from public.platform_account_controls where user_id = pg_temp.id('verified')), 'applied after both');
-- Only a Super Admin bans; the asker may take a proposal back; staff never read about themselves.
set role authenticated;
select pg_temp.as_user('explore');
insert into ids select 'd3', (public.admin_propose_joint_decision(pg_temp.id('m1'), 'banned', 'Fake shop orders found', array['transport']) ->> 'id')::uuid;
select pg_temp.as_user('chief');
select pg_temp.expect_error($$select public.admin_decide_joint_decision(pg_temp.id('d3'), 'approve', 'Your account is closed.')$$, 'Only a Super Admin');
select pg_temp.as_user('urmall');
select pg_temp.ok(public.admin_account_joint_decisions(auth.uid()) -> 'rows' = '[]'::jsonb and public.admin_team_inbox()::text !~ 'Fake shop', 'not about oneself');
select pg_temp.as_user('explore');
select pg_temp.ok(public.admin_decide_joint_decision(pg_temp.id('d3'), 'cancel') ->> 'status' = 'cancelled', 'taken back');

-- 5. Who can run what ---------------------------------------------------------------
reset role;
do $$ declare bad text; begin
  select string_agg(p.proname, ', ') into bad from pg_proc p where p.pronamespace = 'public'::regnamespace
    and p.proname in ('admin_account_activity', 'admin_case_teamwork', 'admin_ask_team', 'admin_withdraw_team_request', 'admin_answer_team_request', 'admin_hand_over_case', 'admin_case_note',
      'admin_propose_joint_decision', 'admin_decide_joint_decision', 'admin_account_joint_decisions', 'admin_team_inbox', 'admin_account_activity_rows', 'admin_alert_staff', 'admin_team_members', 'admin_case_open_to')
    and has_function_privilege('anon', p.oid, 'execute');
  if bad is not null then raise exception 'anon can run %', bad; end if;
  if has_function_privilege('authenticated', 'public.admin_alert_staff(uuid[], text, text, text, text, text, uuid, jsonb, text)', 'execute')
    or has_function_privilege('authenticated', 'public.admin_case_open_to(uuid, text, uuid)', 'execute')
    or has_table_privilege('authenticated', 'public.admin_joint_decisions', 'select') then raise exception 'internal'; end if;
end $$;
-- Deleting an account removes its decisions.
delete from public.admin_approvals where payload ->> 'userId' = pg_temp.id('verified')::text;
delete from public.explore_professional_affiliations where user_id = pg_temp.id('verified');
delete from auth.users where id = pg_temp.id('person');
select pg_temp.ok(not exists (select 1 from public.admin_joint_decisions where id = pg_temp.id('d1')) and not exists (select 1 from public.admin_team_requests where id = pg_temp.id('v1')), 'removed with the account');

select 'admin_teamwork: all assertions passed' as result;
