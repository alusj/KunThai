-- UrRide push deep links (2026-10-13).
--
-- 20261013120000_urmall_urride_native_push.sql and
-- 20261013130000_urride_company_activity_push.sql queue UrRide pushes with the
-- route 'urride' (UrRide's notifications). This migration makes a tap open
-- the thing the push is about, using only route formats the app already
-- handles (Transport.jsx navigation targets, the same ones the in-app
-- notification centre uses):
--   * passenger trip update     -> urride:trip:<trip id>
--   * operator alert            -> urride:trip:<trip id>
--   * rental request / update   -> urride:rental:<rental id>  (the row's own action_target)
--   * company activity          -> urride:company-dashboard:<company id>
--
-- An id is only put in a push after checking on the server that the
-- recipient may see it: the trip's passenger is the recipient; the trip's
-- vehicle belongs to the alert's operator; the recipient owns or works for the
-- rental's company, or reserved that rental; the activity's company exists
-- (its recipients are already limited to that company's owner and members
-- with view_company_activity). Anything missing, malformed or not authorised
-- falls back to 'urride', as before.
--
-- Only the route changes. Recipients, preference checks, dedupe keys (one
-- push per logical event) and error handling are exactly as in the two
-- migrations above. Re-runnable.

begin;

-- Route helpers ------------------------------------------------------------------

-- A trip the recipient may open. p_operator: the transport_operators.id of an
-- operator alert (the trip's vehicle must be theirs); null for a passenger
-- (the trip must be theirs).
create or replace function public.push_urride_trip_route(p_trip text, p_recipient uuid, p_operator uuid default null)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_trip uuid := public.explore_try_uuid(regexp_replace(btrim(coalesce(p_trip, '')), '^(urride:)?trip:', ''));
  v_allowed boolean := false;
begin
  if v_trip is null or p_recipient is null then
    return 'urride';
  end if;
  if p_operator is null then
    select trip.passenger_id = p_recipient into v_allowed
    from public.transport_trips trip where trip.id = v_trip;
  else
    select exists (
      select 1
      from public.transport_trips trip
      join public.transport_fleets fleet on fleet.id = trip.fleet_id
      join public.transport_operators operator on operator.id = fleet.operator_id
      where trip.id = v_trip and fleet.operator_id = p_operator and operator.user_id = p_recipient
    ) into v_allowed;
  end if;
  return case when coalesce(v_allowed, false) then 'urride:trip:' || v_trip::text else 'urride' end;
end;
$$;

-- A rental the recipient may open: owner or member of the rental's company,
-- or the customer of one of its reservations.
create or replace function public.push_urride_rental_route(p_target text, p_recipient uuid)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_value text := btrim(coalesce(p_target, ''));
  v_rental uuid;
  v_allowed boolean := false;
begin
  if v_value !~ '^urride:rental:' or p_recipient is null then
    return 'urride';
  end if;
  v_rental := public.explore_try_uuid(substr(v_value, length('urride:rental:') + 1));
  if v_rental is null then
    return 'urride';
  end if;
  select exists (
    select 1
    from public.transport_company_rentals rental
    join public.transport_companies company on company.id = rental.company_id
    where rental.id = v_rental
      and (company.owner_user_id = p_recipient
        or exists (select 1 from public.transport_company_members member
                   where member.company_id = rental.company_id and member.user_id = p_recipient
                     and member.status = 'active')
        or exists (select 1 from public.transport_rental_reservations reservation
                   where reservation.rental_id = rental.id and reservation.customer_user_id = p_recipient))
  ) into v_allowed;
  return case when v_allowed then 'urride:rental:' || v_rental::text else 'urride' end;
end;
$$;

revoke all on function public.push_urride_trip_route(text, uuid, uuid) from public;

revoke all on function public.push_urride_rental_route(text, uuid) from public;

do $$ begin
  revoke all on function public.push_urride_trip_route(text, uuid, uuid) from anon, authenticated;
  revoke all on function public.push_urride_rental_route(text, uuid) from anon, authenticated;
exception when undefined_object then null;
end $$;

-- Operator alerts (from 20261013120000; only the route changes) ------------------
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
            public.push_urride_trip_route(new.action_target, v_user, new.operator_id),
            'urride_operator', 'urride_operator_alert:' || new.id::text)
    on conflict (dedupe_key) do nothing;
  exception when others then
    raise warning 'push_queue_urride_operator_alert skipped: %', sqlerrm;
  end;
  return new;
end;
$$;

-- Passenger trip updates (from 20261013120000; only the route changes) -----------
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
            public.push_urride_trip_route(new.trip_id::text, new.passenger_id, null),
            'urride_trip',
            'urride_passenger:' || coalesce(new.trip_id, new.id)::text || ':' || new.passenger_id::text || ':' || txid_current()::text)
    on conflict (dedupe_key) do nothing;
  exception when others then
    raise warning 'push_queue_urride_passenger_notification skipped: %', sqlerrm;
  end;
  return new;
end;
$$;

-- Platform notifications with the push channel (from 20261013120000) -------------
-- Transport rows with an urride:rental:<id> action_target open that rental when
-- the recipient may see it; everything else keeps its previous route.
create or replace function public.push_queue_platform_notification()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_sector text := lower(coalesce(new.sector, new.workspace, ''));
  v_allowed boolean;
  v_route text;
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
    v_route := case
      when v_sector = 'transport' then public.push_urride_rental_route(new.action_target, new.user_id)
      else public.push_campaign_route(v_sector)
    end;
    insert into public.push_outbox (user_id, title, body, route, kind, dedupe_key)
    values (new.user_id,
            coalesce(nullif(public.push_short_text(new.title, 100), ''), 'KunThai'),
            public.push_short_text(new.body, 180),
            v_route,
            coalesce(nullif(new.notification_type, ''), 'activity'),
            'platform_notification:' || new.id::text)
    on conflict (dedupe_key) do nothing;
  exception when others then
    raise warning 'push_queue_platform_notification skipped: %', sqlerrm;
  end;
  return new;
end;
$$;

-- Company activity (from 20261013130000; only the route changes) -----------------
create or replace function public.push_queue_urride_company_activity()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_key text := public.push_company_activity_preference_key(new.activity_type, coalesce(new.metadata, '{}'::jsonb));
  v_route text := case
    when exists (select 1 from public.transport_companies company where company.id = new.company_id)
      then 'urride:company-dashboard:' || new.company_id::text
    else 'urride'
  end;
begin
  begin
    insert into public.push_outbox (user_id, title, body, route, kind, dedupe_key)
    select recipient,
           coalesce(nullif(public.push_short_text(new.title, 100), ''), 'UrRide company'),
           public.push_short_text(new.body, 180),
           v_route, 'urride_company',
           'urride_company_activity:' || new.id::text || ':' || recipient::text
    from (
      select company.owner_user_id as recipient
      from public.transport_companies company
      where company.id = new.company_id
      union
      select member.user_id
      from public.transport_company_members member
      where member.company_id = new.company_id
        and member.user_id is not null
        and public.transport_company_user_has_permission(new.company_id, 'view_company_activity', member.user_id)
    ) recipients
    where recipient is not null
      and recipient is distinct from new.actor_user_id
      and coalesce((
        select (prefs.settings ->> v_key)::boolean
        from public.transport_company_notification_preferences prefs
        where prefs.company_id = new.company_id and prefs.user_id = recipients.recipient
      ), true)
      and public.push_transport_recipient_allows(recipient)
    on conflict (dedupe_key) do nothing;
  exception when others then
    raise warning 'push_queue_urride_company_activity skipped: %', sqlerrm;
  end;
  return new;
end;
$$;

commit;
