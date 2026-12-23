-- Admin: teams working together (2026-12-23).
--
-- - Every account shows what it does across KunThai: posts, orders, bookings,
--   rides, deliveries and rentals. Everyone who may open an account sees how
--   many and when; the details stay with the team that owns them. Private
--   messages, phone numbers and trip notes are never returned.
-- - A team can ask another team about a case. That team gets a copy of the case
--   without its documents and private fields, sees the notes and history, and
--   answers. Support cases can also be handed over.
-- - Colleagues can be mentioned in a case note and get an alert.
-- - Joint decision on an account: the teams give their views, a Chief or Super
--   Admin decides. A verified account still needs its second admin.
--
-- The row level security of the case tables is unchanged. The UrMall and
-- UrRide verification systems are not touched. Safe to run again.

create table if not exists public.admin_joint_decisions (
  id uuid primary key default gen_random_uuid(),
  subject_user_id uuid not null references auth.users(id) on delete cascade,
  case_id uuid references public.admin_cases(id) on delete set null,
  proposed_status text not null check (proposed_status in ('warned', 'restricted', 'suspended', 'banned')),
  sectors text[] not null default array['all'],
  expires_at timestamptz,
  reason text not null,
  asked_by uuid references auth.users(id) on delete set null,
  status text not null default 'open' check (status in ('open', 'approved', 'declined', 'cancelled')),
  decided_by uuid references auth.users(id) on delete set null,
  decision_note text not null default '',
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create unique index if not exists admin_joint_decisions_open_idx on public.admin_joint_decisions (subject_user_id) where status = 'open';
create index if not exists admin_joint_decisions_subject_idx on public.admin_joint_decisions (subject_user_id, created_at desc);

-- One question to one team, about a case or a joint decision.
create table if not exists public.admin_team_requests (
  id uuid primary key default gen_random_uuid(),
  case_id uuid references public.admin_cases(id) on delete cascade,
  decision_id uuid references public.admin_joint_decisions(id) on delete cascade,
  sector text not null check (sector in ('explore', 'marketplace', 'transport')),
  question text not null,
  asked_by uuid references auth.users(id) on delete set null,
  status text not null default 'open' check (status in ('open', 'answered', 'withdrawn', 'closed')),
  view text check (view in ('agree', 'disagree', 'unsure')),
  answer text not null default '',
  answered_by uuid references auth.users(id) on delete set null,
  answered_at timestamptz,
  created_at timestamptz not null default now(),
  check (num_nonnulls(case_id, decision_id) = 1)
);
create unique index if not exists admin_team_requests_open_case_idx on public.admin_team_requests (case_id, sector) where status = 'open' and case_id is not null;
create unique index if not exists admin_team_requests_decision_idx on public.admin_team_requests (decision_id, sector) where decision_id is not null;
create index if not exists admin_team_requests_case_idx on public.admin_team_requests (case_id) where case_id is not null;
create index if not exists admin_team_requests_team_idx on public.admin_team_requests (sector, status, created_at desc);

alter table public.admin_joint_decisions enable row level security;
alter table public.admin_team_requests enable row level security;
revoke all on public.admin_joint_decisions, public.admin_team_requests from public, anon, authenticated;

alter table public.admin_case_notes add column if not exists mentions uuid[] not null default '{}';

-- New kinds of alert for the bell.
alter table public.admin_activity_notifications drop constraint if exists admin_activity_notifications_notification_type_check;
alter table public.admin_activity_notifications add constraint admin_activity_notifications_notification_type_check
  check (notification_type in ('admin_action', 'case_intake', 'case_resubmitted', 'system', 'case_mention', 'team_request', 'team_answer', 'joint_decision'));

create index if not exists marketplace_orders_buyer_created_idx on public.marketplace_orders (buyer_id, created_at desc);
create index if not exists marketplace_orders_business_created_idx on public.marketplace_orders (business_id, created_at desc);

-- ---------------------------------------------------------------------------
-- What an account does across KunThai
-- ---------------------------------------------------------------------------

create or replace function public.admin_account_activity_rows(p_user uuid, p_area text)
returns table (id uuid, happened_at timestamptz, status text, title text, person text, amount numeric, currency text, place text)
language sql
stable
security definer
set search_path = public
as $$
  select post.id, post.created_at, coalesce(post.moderation_status, 'published'), left(coalesce(nullif(btrim(post.body), ''), 'Media post'), 160),
    null::text, null::numeric, null::text, null::text
  from public.explore_posts post where p_area = 'posts' and post.user_id = p_user
  union all
  select o.id, o.created_at, o.status, left(coalesce(nullif(o.preview, ''), 'Order'), 160),
    case p_area when 'orders_bought' then business.business_name else o.buyer_name end, o.total_amount, o.currency, o.delivery_location
  from public.marketplace_orders o left join public.marketplace_businesses business on business.id = o.business_id
  where (p_area = 'orders_bought' and o.buyer_id = p_user) or (p_area = 'orders_sold' and business.user_id = p_user)
  union all
  select b.id, b.created_at, b.status, b.listing_name,
    case p_area when 'bookings_made' then business.business_name else b.buyer_name end, null, null,
    to_char(b.start_date, 'YYYY-MM-DD') || coalesce(' – ' || to_char(b.end_date, 'YYYY-MM-DD'), '')
  from public.marketplace_vertical_bookings b left join public.marketplace_businesses business on business.id = b.business_id
  where (p_area = 'bookings_made' and b.buyer_id = p_user) or (p_area = 'bookings_received' and business.user_id = p_user)
  union all
  -- One booking offered to several drivers makes a trip for each. It counts
  -- once for the person who booked, and only for the driver who took it.
  select t.id, t.created_at, t.status, concat_ws(' → ', nullif(t.pickup_label, ''), nullif(t.destination_label, '')),
    case when p_area in ('rides_taken', 'deliveries_sent') then operator.full_name else t.passenger_name end,
    t.fare_amount, t.fare_currency, null
  from public.transport_trips t
  left join public.transport_fleets fleet on fleet.id = t.fleet_id
  left join public.transport_operators operator on operator.id = fleet.operator_id
  left join public.transport_companies company on company.id = fleet.company_id
  where (t.open_booking_id is null or t.status not in ('taken', 'withdrawn') or (p_area in ('rides_taken', 'deliveries_sent') and not exists (
      select 1 from public.transport_trips other where other.open_booking_id = t.open_booking_id and other.id <> t.id
        and (other.status not in ('taken', 'withdrawn') or other.id < t.id)))) and (
    (p_area = 'rides_taken' and t.trip_mode = 'ride' and t.passenger_id = p_user)
    or (p_area = 'deliveries_sent' and t.trip_mode = 'delivery' and t.passenger_id = p_user)
    or (p_area = 'rides_given' and t.trip_mode = 'ride' and p_user in (operator.user_id, company.owner_user_id))
    or (p_area = 'deliveries_carried' and t.trip_mode = 'delivery' and p_user in (operator.user_id, company.owner_user_id)))
  union all
  select r.id, r.created_at, r.status, rental.title,
    case p_area when 'rentals_taken' then company.company_name else r.customer_name end, r.total_price, r.currency,
    to_char(r.starts_at, 'YYYY-MM-DD') || ' – ' || to_char(r.ends_at, 'YYYY-MM-DD')
  from public.transport_rental_reservations r
  join public.transport_company_rentals rental on rental.id = r.rental_id
  left join public.transport_companies company on company.id = rental.company_id
  where (p_area = 'rentals_taken' and r.customer_user_id = p_user) or (p_area = 'rentals_given' and company.owner_user_id = p_user);
$$;

-- Without an area: how many and when, for every area. With an area: its rows.
create or replace function public.admin_account_activity(p_user uuid, p_area text default null, p_limit integer default 20, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_team text;
  v_details boolean;
begin
  if not public.admin_has_permission('users.view') then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_area is null then
    return (
      select jsonb_agg(jsonb_build_object('area', area.key, 'team', area.team, 'count', totals.count, 'lastAt', totals.last_at,
        'details', public.admin_has_permission(area.team || '.view', area.team)) order by area.position)
      from (values (1, 'posts', 'explore'), (2, 'orders_bought', 'marketplace'), (3, 'orders_sold', 'marketplace'),
        (4, 'bookings_made', 'marketplace'), (5, 'bookings_received', 'marketplace'), (6, 'rides_taken', 'transport'),
        (7, 'rides_given', 'transport'), (8, 'deliveries_sent', 'transport'), (9, 'deliveries_carried', 'transport'),
        (10, 'rentals_taken', 'transport'), (11, 'rentals_given', 'transport')) area(position, key, team)
      cross join lateral (select count(*) as count, max(happened_at) as last_at from public.admin_account_activity_rows(p_user, area.key)) totals
    );
  end if;

  v_team := case when p_area = 'posts' then 'explore'
    when p_area in ('orders_bought', 'orders_sold', 'bookings_made', 'bookings_received') then 'marketplace'
    when p_area in ('rides_taken', 'rides_given', 'deliveries_sent', 'deliveries_carried', 'rentals_taken', 'rentals_given') then 'transport' end;
  if v_team is null then raise exception 'Unknown section'; end if;
  v_details := public.admin_has_permission(v_team || '.view', v_team);
  return jsonb_build_object('area', p_area, 'team', v_team, 'details', v_details, 'rows', coalesce((
    select jsonb_agg(case when v_details then
        jsonb_build_object('id', id, 'at', happened_at, 'status', status, 'title', title, 'person', person, 'amount', amount, 'currency', currency, 'place', place)
      else jsonb_build_object('at', happened_at, 'status', status) end order by happened_at desc, id)
    from (select * from public.admin_account_activity_rows(p_user, p_area) order by happened_at desc, id
      limit least(greatest(coalesce(p_limit, 20), 1), 50) offset greatest(coalesce(p_offset, 0), 0)) shown), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.admin_team_name(p_sector text)
returns text
language sql
immutable
as $$
  select case p_sector when 'explore' then 'Explore' when 'marketplace' then 'UrMall' when 'transport' then 'UrRide' else 'KunThai' end;
$$;

create or replace function public.admin_team_members(p_sector text)
returns uuid[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(distinct assignment.user_id), '{}') from public.admin_assignments assignment
  where assignment.status = 'active' and public.admin_has_permission('cases.manage', p_sector, assignment.user_id);
$$;

-- A case is open to its own team and to the teams that were asked about it.
create or replace function public.admin_case_open_to(p_case_id uuid, p_permission text, p_user uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.admin_cases c where c.id = p_case_id and public.admin_has_permission(p_permission, c.sector, p_user))
    or exists (select 1 from public.admin_team_requests r where r.case_id = p_case_id and r.status in ('open', 'answered')
      and public.admin_has_permission(p_permission, r.sector, p_user));
$$;

-- The case is named in the metadata: the case_id column allows a single alert
-- of each kind per person and case.
create or replace function public.admin_alert_staff(
  p_users uuid[], p_type text, p_title text, p_body text, p_sector text, p_resource_type text, p_resource_id uuid,
  p_metadata jsonb default '{}', p_priority text default 'normal'
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.admin_activity_notifications (recipient_user_id, notification_type, title, body, priority, actor_user_id, sector,
    action_key, resource_type, resource_id, metadata)
  select distinct person, p_type, p_title, left(coalesce(p_body, ''), 280), p_priority, auth.uid(), p_sector, p_type, p_resource_type, p_resource_id,
    coalesce(p_metadata, '{}'::jsonb)
  from unnest(p_users) person where person is not null and person <> auth.uid();
$$;

create or replace function public.admin_team_request_json(r public.admin_team_requests)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('id', r.id, 'team', r.sector, 'question', r.question, 'status', r.status, 'view', r.view, 'answer', r.answer,
    'askedBy', public.explore_verification_staff_name(r.asked_by), 'mine', r.asked_by = auth.uid(), 'createdAt', r.created_at,
    'answeredBy', case when r.answered_at is not null then public.explore_verification_staff_name(r.answered_by) end, 'answeredAt', r.answered_at,
    'canAnswer', r.status in ('open', 'answered') and public.admin_has_permission('cases.manage', r.sector)
      and (r.status = 'open' or r.decision_id is not null));
$$;

create or replace function public.admin_joint_decision_json(d public.admin_joint_decisions)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('id', d.id, 'userId', d.subject_user_id, 'publicUserId', public.kunthai_public_user_id_from_uuid(d.subject_user_id),
    'displayName', coalesce((select nullif(display_name, '') from public.explore_profiles where user_id = d.subject_user_id), 'KunThai account'),
    'avatarUrl', coalesce((select avatar_url from public.explore_profiles where user_id = d.subject_user_id), ''),
    'verified', public.admin_account_has_badge(d.subject_user_id),
    'proposed', d.proposed_status, 'sectors', to_jsonb(d.sectors), 'expiresAt', d.expires_at, 'reason', d.reason, 'status', d.status,
    'askedBy', public.explore_verification_staff_name(d.asked_by), 'mine', d.asked_by = auth.uid(), 'createdAt', d.created_at,
    'decidedBy', case when d.decided_at is not null then public.explore_verification_staff_name(d.decided_by) end,
    'decidedAt', d.decided_at, 'decisionNote', d.decision_note,
    'canDecide', d.status = 'open' and d.subject_user_id <> auth.uid() and public.admin_is_chief()
      and (d.proposed_status <> 'banned' or public.admin_has_role(array['super_admin'])),
    'views', coalesce((select jsonb_agg(public.admin_team_request_json(r) order by r.sector) from public.admin_team_requests r where r.decision_id = d.id), '[]'::jsonb));
$$;

-- ---------------------------------------------------------------------------
-- Cases: ask a team, hand over, notes with mentions
-- ---------------------------------------------------------------------------

create or replace function public.admin_case_teamwork(p_case_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  c public.admin_cases%rowtype;
  v_home boolean;
  v_open boolean;
begin
  select * into c from public.admin_cases where id = p_case_id;
  if c.id is null or not public.admin_case_open_to(p_case_id, 'cases.view') then
    raise exception 'This case is not open to your team.' using errcode = '42501';
  end if;
  v_home := public.admin_has_permission('cases.manage', c.sector);
  v_open := c.status not in ('resolved', 'closed');
  return jsonb_build_object(
    'case', jsonb_build_object('id', c.id, 'number', c.case_number, 'title', c.title, 'description', c.description, 'team', c.sector,
      'queue', c.queue, 'status', c.status, 'priority', c.priority, 'createdAt', c.created_at,
      'about', (select display_name from public.explore_profiles where user_id = c.subject_user_id),
      'aboutId', case when c.subject_user_id is not null then public.kunthai_public_user_id_from_uuid(c.subject_user_id) end),
    'canOpenFull', public.admin_has_permission('cases.view', c.sector),
    'canAsk', v_home and v_open,
    'canHandOver', v_home and v_open and c.queue = 'support' and c.resource_type not like '%deletion_request',
    'canNote', public.admin_case_open_to(p_case_id, 'cases.manage'),
    'teams', (select coalesce(jsonb_agg(s), '[]'::jsonb) from unnest(array['explore', 'marketplace', 'transport']) s where s <> c.sector),
    'requests', coalesce((select jsonb_agg(public.admin_team_request_json(r) order by r.created_at desc) from public.admin_team_requests r
      where r.case_id = c.id and r.status <> 'withdrawn'), '[]'::jsonb),
    'notes', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'body', n.body, 'visibility', n.visibility, 'createdAt', n.created_at,
        'author', public.explore_verification_staff_name(n.author_user_id), 'mine', n.author_user_id = auth.uid(),
        'mentions', (select coalesce(jsonb_agg(public.explore_verification_staff_name(m)), '[]'::jsonb) from unnest(n.mentions) m)) order by n.created_at desc)
      from public.admin_case_notes n where n.case_id = c.id), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'summary', e.summary, 'type', e.event_type, 'at', e.created_at,
        'by', case when e.actor_user_id is not null then public.explore_verification_staff_name(e.actor_user_id) end) order by e.created_at desc)
      from (select * from public.admin_case_events where case_id = c.id order by created_at desc limit 40) e), '[]'::jsonb),
    'colleagues', coalesce((select jsonb_agg(jsonb_build_object('id', person.user_id, 'name', public.explore_verification_staff_name(person.user_id),
        'role', person.role_name) order by public.explore_verification_staff_name(person.user_id))
      from (select assignment.user_id, min(role.name) as role_name from public.admin_assignments assignment
        join public.admin_roles role on role.id = assignment.role_id
        where assignment.status = 'active' and assignment.user_id <> auth.uid() group by assignment.user_id) person
      where public.admin_case_open_to(p_case_id, 'cases.view', person.user_id)), '[]'::jsonb));
end;
$$;

create or replace function public.admin_ask_team(p_case_id uuid, p_team text, p_question text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.admin_cases%rowtype;
  v_question text := left(btrim(coalesce(p_question, '')), 1000);
begin
  select * into c from public.admin_cases where id = p_case_id for update;
  if c.id is null then raise exception 'Case not found'; end if;
  if not public.admin_has_permission('cases.manage', c.sector) then raise exception 'Not authorized' using errcode = '42501'; end if;
  if c.status in ('resolved', 'closed') then raise exception 'This case is closed. Open it again first.'; end if;
  if p_team is null or p_team not in ('explore', 'marketplace', 'transport') or p_team = c.sector then raise exception 'Choose another team.'; end if;
  if char_length(v_question) < 5 then raise exception 'Write what you need from the team.'; end if;
  if exists (select 1 from public.admin_team_requests where case_id = c.id and sector = p_team and status = 'open') then
    raise exception 'This team has already been asked and has not answered yet.';
  end if;
  insert into public.admin_team_requests (case_id, sector, question, asked_by) values (c.id, p_team, v_question, auth.uid());
  insert into public.admin_case_events (case_id, actor_user_id, event_type, summary)
  values (c.id, auth.uid(), 'team_asked', 'Asked the ' || public.admin_team_name(p_team) || ' team');
  perform public.admin_log_action('case.team_asked', c.sector, c.resource_type, c.resource_id, c.id, v_question, null, null, jsonb_build_object('team', p_team));
  perform public.admin_alert_staff(public.admin_team_members(p_team), 'team_request',
    'The ' || public.admin_team_name(c.sector) || ' team needs your help', v_question, p_team, 'admin_case', c.id, jsonb_build_object('caseId', c.id, 'caseNumber', c.case_number));
  return public.admin_case_teamwork(c.id);
end;
$$;

create or replace function public.admin_withdraw_team_request(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.admin_team_requests%rowtype;
begin
  select * into r from public.admin_team_requests where id = p_request_id and case_id is not null for update;
  if r.id is null or r.status <> 'open' then raise exception 'This request has already been answered or taken back.'; end if;
  if not public.admin_has_permission('cases.manage', (select sector from public.admin_cases where id = r.case_id)) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  update public.admin_team_requests set status = 'withdrawn' where id = r.id;
  insert into public.admin_case_events (case_id, actor_user_id, event_type, summary)
  values (r.case_id, auth.uid(), 'team_request_withdrawn', 'Took back the question to the ' || public.admin_team_name(r.sector) || ' team');
  return public.admin_case_teamwork(r.case_id);
end;
$$;

create or replace function public.admin_answer_team_request(p_request_id uuid, p_answer text, p_view text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.admin_team_requests%rowtype;
  d public.admin_joint_decisions%rowtype;
  v_answer text := left(btrim(coalesce(p_answer, '')), 2000);
  v_team text;
begin
  select * into r from public.admin_team_requests where id = p_request_id;
  if r.id is null then raise exception 'This request was not found.'; end if;
  if not public.admin_has_permission('cases.manage', r.sector) then raise exception 'Not authorized' using errcode = '42501'; end if;
  -- The decision is locked first, as when it is decided.
  if r.decision_id is not null then select * into d from public.admin_joint_decisions where id = r.decision_id for update; end if;
  select * into r from public.admin_team_requests where id = p_request_id for update;
  v_team := public.admin_team_name(r.sector);
  if r.status not in ('open', 'answered') or (r.status = 'answered' and r.decision_id is null) or d.status <> 'open' then
    raise exception 'This request has already been answered or taken back.';
  end if;
  if r.decision_id is not null and (p_view is null or p_view not in ('agree', 'disagree', 'unsure')) then raise exception 'Choose your team''s view.'; end if;
  if char_length(v_answer) < 5 then raise exception 'Write your answer, in at least 5 characters.'; end if;

  update public.admin_team_requests set status = 'answered', answer = v_answer, view = case when r.decision_id is not null then p_view end,
    answered_by = auth.uid(), answered_at = now() where id = r.id;
  if r.case_id is not null then
    insert into public.admin_case_events (case_id, actor_user_id, event_type, summary) values (r.case_id, auth.uid(), 'team_answered', 'The ' || v_team || ' team answered');
    perform public.admin_log_action('case.team_answered', r.sector, 'admin_case', r.case_id, r.case_id, v_answer);
    perform public.admin_alert_staff(array[r.asked_by], 'team_answer', 'The ' || v_team || ' team answered', v_answer, r.sector, 'admin_case', r.case_id,
      jsonb_build_object('caseId', r.case_id));
    return public.admin_case_teamwork(r.case_id);
  end if;

  perform public.admin_log_action('joint_decision.view_given', r.sector, 'user', d.subject_user_id, null, v_answer, null, null,
    jsonb_build_object('decisionId', d.id, 'view', p_view));
  perform public.admin_alert_staff(array[d.asked_by], 'team_answer', 'The ' || v_team || ' team gave its view', v_answer, r.sector, 'user', d.subject_user_id,
    jsonb_build_object('decisionId', d.id));
  if r.status = 'open' and not exists (select 1 from public.admin_team_requests where decision_id = d.id and status = 'open') then
    perform public.admin_alert_staff(array(select assignment.user_id from public.admin_assignments assignment
        where assignment.status = 'active' and public.admin_is_chief(assignment.user_id) and assignment.user_id <> d.subject_user_id),
      'joint_decision', 'All teams have answered', 'A joint decision about an account is ready for you.', 'platform', 'user', d.subject_user_id,
      jsonb_build_object('decisionId', d.id), 'high');
  end if;
  return public.admin_joint_decision_json(d);
end;
$$;

-- Only support cases change teams: the decisions of a report or a verification
-- belong to the team whose record it is.
create or replace function public.admin_hand_over_case(p_case_id uuid, p_team text, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.admin_cases%rowtype;
  after_case public.admin_cases%rowtype;
  v_note text := left(btrim(coalesce(p_note, '')), 1000);
begin
  select * into c from public.admin_cases where id = p_case_id for update;
  if c.id is null then raise exception 'Case not found'; end if;
  if not public.admin_has_permission('cases.manage', c.sector) then raise exception 'Not authorized' using errcode = '42501'; end if;
  if c.status in ('resolved', 'closed') then raise exception 'This case is closed. Open it again first.'; end if;
  if c.queue <> 'support' or c.resource_type like '%deletion_request' then
    raise exception 'Only support cases can be handed over. Ask the other team for its view instead.';
  end if;
  if p_team is null or p_team not in ('explore', 'marketplace', 'transport') or p_team = c.sector then raise exception 'Choose another team.'; end if;
  if char_length(v_note) < 5 then raise exception 'Write a note for the team that takes over.'; end if;

  update public.admin_cases set sector = p_team, assignee_user_id = null, assigned_at = null,
    status = case when status = 'assigned' then 'triaged' else status end, updated_at = now()
  where id = c.id returning * into after_case;
  update public.admin_team_requests set status = 'closed' where case_id = c.id and sector = p_team and status = 'open';
  insert into public.admin_case_events (case_id, actor_user_id, event_type, from_status, to_status, summary, metadata)
  values (c.id, auth.uid(), 'handed_over', c.status, after_case.status,
    'Handed over from ' || public.admin_team_name(c.sector) || ' to ' || public.admin_team_name(p_team), jsonb_build_object('from', c.sector, 'to', p_team));
  insert into public.admin_case_notes (case_id, author_user_id, body) values (c.id, auth.uid(), v_note);
  perform public.admin_log_action('case.handed_over', p_team, c.resource_type, c.resource_id, c.id, v_note,
    jsonb_build_object('sector', c.sector), jsonb_build_object('sector', p_team));
  perform public.admin_alert_staff(public.admin_team_members(p_team), 'team_request',
    'The ' || public.admin_team_name(c.sector) || ' team handed you a case', v_note, p_team, 'admin_case', c.id, jsonb_build_object('caseId', c.id, 'caseNumber', c.case_number));
  return jsonb_build_object('id', c.id, 'sector', p_team, 'stillOpenToYou', public.admin_case_open_to(c.id, 'cases.view'));
end;
$$;

create or replace function public.admin_case_note(p_case_id uuid, p_body text, p_mentions uuid[] default '{}')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.admin_cases%rowtype;
  v_body text := left(btrim(coalesce(p_body, '')), 4000);
  v_mentions uuid[] := array(select distinct m from unnest(coalesce(p_mentions, '{}'::uuid[])) m where m is not null and m <> auth.uid());
  v_note uuid;
begin
  select * into c from public.admin_cases where id = p_case_id;
  if c.id is null then raise exception 'Case not found'; end if;
  if not public.admin_case_open_to(c.id, 'cases.manage') then raise exception 'Not authorized' using errcode = '42501'; end if;
  if v_body = '' then raise exception 'Write a note first.'; end if;
  if cardinality(v_mentions) > 10 then raise exception 'Mention at most 10 colleagues.'; end if;
  if exists (select 1 from unnest(v_mentions) m where not public.admin_case_open_to(c.id, 'cases.view', m)) then
    raise exception 'A colleague you mentioned cannot see this case. Ask their team first.';
  end if;
  insert into public.admin_case_notes (case_id, author_user_id, body, mentions) values (c.id, auth.uid(), v_body, v_mentions) returning id into v_note;
  insert into public.admin_case_events (case_id, actor_user_id, event_type, summary) values (c.id, auth.uid(), 'note_added', 'Case note added');
  perform public.admin_log_action('case.note_added', c.sector, c.resource_type, c.resource_id, c.id);
  perform public.admin_alert_staff(v_mentions, 'case_mention', public.explore_verification_staff_name(auth.uid()) || ' mentioned you',
    v_body, c.sector, 'admin_case', c.id, jsonb_build_object('caseId', c.id, 'caseNumber', c.case_number, 'noteId', v_note));
  return public.admin_case_teamwork(c.id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Joint decision on an account
-- ---------------------------------------------------------------------------

create or replace function public.admin_propose_joint_decision(
  p_user uuid, p_status text, p_reason text, p_teams text[], p_sectors text[] default array['all'], p_expires_at timestamptz default null, p_case_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text := left(btrim(coalesce(p_reason, '')), 1000);
  v_teams text[] := array(select distinct t from unnest(coalesce(p_teams, '{}'::text[])) t where t is not null);
  v_sectors text[] := case when p_status = 'restricted' then coalesce(nullif(p_sectors, '{}'::text[]), array['all']) else array['all'] end;
  v_team text;
  d public.admin_joint_decisions%rowtype;
begin
  if not public.admin_has_permission('users.view') or not (public.admin_has_permission('users.manage') or public.admin_has_permission('cases.manage')) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_user = auth.uid() then raise exception 'You cannot change your own account status'; end if;
  if not exists (select 1 from auth.users where id = p_user) then raise exception 'User not found'; end if;
  if p_status is null or p_status not in ('warned', 'restricted', 'suspended', 'banned') then raise exception 'Invalid account status'; end if;
  if exists (select 1 from unnest(v_sectors) s where s is null or s not in ('all', 'explore', 'marketplace', 'transport')) then raise exception 'Unknown section'; end if;
  if cardinality(v_teams) = 0 or exists (select 1 from unnest(v_teams) t where t not in ('explore', 'marketplace', 'transport')) then
    raise exception 'Choose the teams to ask.';
  end if;
  if char_length(v_reason) < 10 then raise exception 'Explain why, in at least 10 characters.'; end if;
  if p_expires_at is not null and p_expires_at <= now() then raise exception 'Choose an end date in the future.'; end if;
  if p_case_id is not null and not exists (select 1 from public.admin_cases c where c.id = p_case_id and c.subject_user_id = p_user
    and public.admin_case_open_to(c.id, 'cases.view')) then raise exception 'This case is not about this account.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('joint_decision:' || p_user::text, 0));
  if exists (select 1 from public.admin_joint_decisions where subject_user_id = p_user and status = 'open') then
    raise exception 'The teams are already deciding about this account.';
  end if;

  insert into public.admin_joint_decisions (subject_user_id, case_id, proposed_status, sectors, expires_at, reason, asked_by)
  values (p_user, p_case_id, p_status, v_sectors, p_expires_at, v_reason, auth.uid()) returning * into d;
  foreach v_team in array v_teams loop
    insert into public.admin_team_requests (decision_id, sector, question, asked_by) values (d.id, v_team, v_reason, auth.uid());
    perform public.admin_alert_staff(array_remove(public.admin_team_members(v_team), p_user), 'team_request', 'Your team''s view is needed on an account', v_reason, v_team, 'user', p_user,
      jsonb_build_object('decisionId', d.id));
  end loop;
  perform public.admin_log_action('joint_decision.proposed', 'platform', 'user', p_user, p_case_id, v_reason, null,
    jsonb_build_object('status', p_status, 'sectors', v_sectors), jsonb_build_object('decisionId', d.id, 'teams', v_teams));
  return public.admin_joint_decision_json(d);
end;
$$;

-- p_text: when agreeing, the message the person receives; when declining, the
-- reason for the teams. The asker may take the proposal back.
create or replace function public.admin_decide_joint_decision(p_decision_id uuid, p_action text, p_text text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  d public.admin_joint_decisions%rowtype;
  v_text text := left(btrim(coalesce(p_text, '')), 1000);
  v_sectors text[];
  v_second boolean := false;
  v_people uuid[];
begin
  select * into d from public.admin_joint_decisions where id = p_decision_id for update;
  if d.id is null then raise exception 'This request was not found.'; end if;
  if d.subject_user_id = auth.uid() then raise exception 'You cannot change your own account status'; end if;
  if p_action = 'cancel' then
    if d.asked_by is distinct from auth.uid() or not public.admin_has_permission('users.view') then raise exception 'Not authorized' using errcode = '42501'; end if;
  elsif not public.admin_is_chief() then
    raise exception 'Only a Chief or Super Admin decides.' using errcode = '42501';
  end if;
  if d.status <> 'open' then raise exception 'This request has already been answered.'; end if;

  if p_action = 'approve' then
    if char_length(v_text) < 10 then raise exception 'Write the message the person will receive, in at least 10 characters.'; end if;
    if d.expires_at is not null and d.expires_at <= now() then raise exception 'The end date has passed. Decline this and ask again.'; end if;
    -- The same rules as acting alone.
    v_sectors := public.admin_check_user_status(d.subject_user_id, d.proposed_status, d.sectors);
    v_second := d.proposed_status <> 'warned' and public.admin_account_has_badge(d.subject_user_id);
    if v_second then
      perform public.admin_request_verified_action(d.subject_user_id, d.proposed_status, v_text, v_sectors, d.expires_at);
    else
      perform public.admin_write_user_status(d.subject_user_id, d.proposed_status, v_text, v_sectors, d.expires_at);
    end if;
  elsif p_action = 'decline' then
    if char_length(v_text) < 5 then raise exception 'Give a reason for declining.'; end if;
  elsif p_action is distinct from 'cancel' then
    raise exception 'Unknown action';
  end if;

  update public.admin_joint_decisions set status = case p_action when 'approve' then 'approved' when 'decline' then 'declined' else 'cancelled' end,
    decided_by = auth.uid(), decided_at = now(), decision_note = v_text where id = d.id returning * into d;
  v_people := array(select answered_by from public.admin_team_requests where decision_id = d.id and answered_by is not null) || d.asked_by;
  update public.admin_team_requests set status = 'closed' where decision_id = d.id and status = 'open';
  perform public.admin_log_action('joint_decision.' || d.status, 'platform', 'user', d.subject_user_id, d.case_id, v_text, null,
    jsonb_build_object('status', d.proposed_status, 'sectors', d.sectors), jsonb_build_object('decisionId', d.id, 'secondAdmin', v_second));
  if p_action <> 'cancel' then
    perform public.admin_alert_staff(array_remove(v_people, d.subject_user_id), 'joint_decision',
      case when v_second then 'Joint decision agreed, waiting for a second admin' when p_action = 'approve' then 'Joint decision agreed' else 'Joint decision declined' end,
      v_text, 'platform', 'user', d.subject_user_id, jsonb_build_object('decisionId', d.id));
  end if;
  return public.admin_joint_decision_json(d) || jsonb_build_object('secondAdmin', v_second);
end;
$$;

create or replace function public.admin_account_joint_decisions(p_user uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.admin_has_permission('users.view') then raise exception 'Not authorized' using errcode = '42501'; end if;
  return jsonb_build_object(
    'canPropose', p_user <> auth.uid() and (public.admin_has_permission('users.manage') or public.admin_has_permission('cases.manage')),
    -- An admin does not read a decision about their own account.
    'rows', case when p_user = auth.uid() then '[]'::jsonb else coalesce((select jsonb_agg(public.admin_joint_decision_json(d) order by d.created_at desc)
      from (select * from public.admin_joint_decisions where subject_user_id = p_user order by created_at desc limit 20) d), '[]'::jsonb) end);
end;
$$;

-- ---------------------------------------------------------------------------
-- The "Team requests" page
-- ---------------------------------------------------------------------------

create or replace function public.admin_team_inbox()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.admin_has_permission('cases.view') then raise exception 'Not authorized' using errcode = '42501'; end if;
  return (
    with cases as (
      select r as request, c.id as case_id, r.status, r.created_at, r.answered_at,
        public.admin_has_permission('cases.view', r.sector) as for_us,
        (r.asked_by = auth.uid() or public.admin_has_permission('cases.manage', c.sector)) as by_us,
        jsonb_build_object('caseId', c.id, 'caseNumber', c.case_number, 'caseTitle', c.title, 'fromTeam', c.sector, 'caseStatus', c.status) as about
      from public.admin_team_requests r join public.admin_cases c on c.id = r.case_id
      where r.status in ('open', 'answered')
    ), decisions as (
      select d, d.status, d.created_at, exists (select 1 from public.admin_team_requests r where r.decision_id = d.id and r.status = 'open'
          and public.admin_has_permission('cases.manage', r.sector)) as needs_view
      from public.admin_joint_decisions d
      where d.subject_user_id <> auth.uid() and (d.status = 'open' or d.decided_at > now() - interval '30 days') and (d.asked_by = auth.uid() or public.admin_is_chief()
        or exists (select 1 from public.admin_team_requests r where r.decision_id = d.id and public.admin_has_permission('cases.view', r.sector)))
    )
    select jsonb_build_object(
      'waiting', (select coalesce(jsonb_agg(public.admin_team_request_json(request) || about order by created_at), '[]'::jsonb)
        from (select * from cases where for_us and status = 'open' order by created_at limit 100) x),
      'asked', (select coalesce(jsonb_agg(public.admin_team_request_json(request) || about order by coalesce(answered_at, created_at) desc), '[]'::jsonb)
        from (select * from cases where by_us or (for_us and status = 'answered') order by coalesce(answered_at, created_at) desc limit 50) x),
      'decisions', (select coalesce(jsonb_agg(public.admin_joint_decision_json(d) || jsonb_build_object('needsView', needs_view) order by (status = 'open') desc, created_at desc), '[]'::jsonb)
        from (select * from decisions order by (status = 'open') desc, created_at desc limit 50) x),
      'count', (select count(*) from cases where for_us and status = 'open' and public.admin_has_permission('cases.manage', (request).sector))
        + (select count(*) from decisions where status = 'open' and (needs_view or public.admin_is_chief()))
    )
  );
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'admin_account_activity_rows(uuid, text)', 'admin_team_name(text)', 'admin_team_members(text)', 'admin_case_open_to(uuid, text, uuid)',
    'admin_alert_staff(uuid[], text, text, text, text, text, uuid, jsonb, text)', 'admin_team_request_json(public.admin_team_requests)',
    'admin_joint_decision_json(public.admin_joint_decisions)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', fn);
  end loop;
  foreach fn in array array[
    'admin_account_activity(uuid, text, integer, integer)', 'admin_case_teamwork(uuid)', 'admin_ask_team(uuid, text, text)',
    'admin_withdraw_team_request(uuid)', 'admin_answer_team_request(uuid, text, text)', 'admin_hand_over_case(uuid, text, text)',
    'admin_case_note(uuid, text, uuid[])', 'admin_propose_joint_decision(uuid, text, text, text[], text[], timestamptz, uuid)',
    'admin_decide_joint_decision(uuid, text, text)', 'admin_account_joint_decisions(uuid)', 'admin_team_inbox()'
  ] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated', fn);
  end loop;
end;
$$;
