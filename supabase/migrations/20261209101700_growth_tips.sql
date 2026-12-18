-- Growth tips (2026-12-09): "Get more buyers" on the UrMall seller dashboard
-- and "Get more passengers" on the UrRide operator dashboard and Fleet HQ.
-- The cards' rules live in src/Backend/services/growth/growthReasons.js; this
-- file gives them the figures only the server can count.
--
--  1. transport_fleet_views: one row per passenger, vehicle, day and kind
--     ('seen' = the vehicle's card came on screen in a passenger's list,
--     'opened' = they opened its profile). Nobody reads the rows directly:
--     operators get weekly totals from get_transport_fleet_reach, never who.
--     Rows older than 35 days are cleared as new ones arrive.
--  2. record_transport_fleet_views(ids, kind): what the passenger app sends,
--     in batches. Signed-in, non-anonymous passengers only; an operator's
--     own vehicle never counts.
--  3. get_transport_fleet_reach(ids, days): per vehicle this week: passengers
--     who saw it, who opened its profile, booking requests and requests that
--     ran out or were declined. Only for the operator or a company manager
--     (transport_viewer_manages_fleet).
--  4. get_transport_fleet_market(id): the middle fare per km of similar
--     vehicles (same type and country, within 30 km when the vehicle
--     has a location) and booking requests within 15 km this week.
--  5. get_marketplace_growth_context(business): KunThai users in the store's
--     region and, per product, the middle price of similar active products
--     (same category, same country) from other stores. Store staff only.
--  6. growth_tip_nudges(): at most one notice a week per vehicle or company
--     ("Passengers see you but don't book": 30+ passengers, no bookings) and
--     one per product ever (30+ views, no buyer message). The notice opens
--     the dashboard, where the card shows the reasons. Daily by pg_cron.
--
-- Reusable: every statement is idempotent.

-- 1 -------------------------------------------------------------------------
create table if not exists public.transport_fleet_views (
  fleet_id uuid not null references public.transport_fleets(id) on delete cascade,
  day date not null default ((now() at time zone 'utc')::date),
  kind text not null check (kind in ('seen', 'opened')),
  viewer_id uuid not null references auth.users(id) on delete cascade,
  primary key (fleet_id, day, kind, viewer_id)
);

create index if not exists transport_fleet_views_day_idx on public.transport_fleet_views (day);

alter table public.transport_fleet_views enable row level security;
revoke all on table public.transport_fleet_views from anon, authenticated;

create or replace function public.growth_distance_km(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
returns double precision
language sql
immutable
set search_path = public
as $$
  select 6371 * 2 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2)
    + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)
  ));
$$;

-- 2 -------------------------------------------------------------------------
create or replace function public.record_transport_fleet_views(p_fleet_ids uuid[], p_kind text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null or p_kind not in ('seen', 'opened') or coalesce(array_length(p_fleet_ids, 1), 0) = 0 then
    return;
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    return;
  end if;

  insert into public.transport_fleet_views (fleet_id, kind, viewer_id)
  select fleet.id, p_kind, v_user
  from public.transport_fleets fleet
  left join public.transport_operators operator on operator.id = fleet.operator_id
  where fleet.id = any (p_fleet_ids[1:50])
    and operator.user_id is distinct from v_user
  on conflict do nothing;

  -- Keep the table small: about one call in a hundred clears old days.
  if random() < 0.01 then
    delete from public.transport_fleet_views where day < (now() at time zone 'utc')::date - 35;
  end if;
end;
$$;

revoke all on function public.record_transport_fleet_views(uuid[], text) from public, anon;
grant execute on function public.record_transport_fleet_views(uuid[], text) to authenticated;

-- 3 -------------------------------------------------------------------------
create or replace function public.get_transport_fleet_reach(p_fleet_ids uuid[], p_days integer default 7)
returns table (fleet_id uuid, seen integer, opened integer, booked integer, missed integer)
language sql
stable
security definer
set search_path = public
as $$
  with window_start as (
    select now() - make_interval(days => least(greatest(coalesce(p_days, 7), 1), 30)) as since
  ),
  allowed as (
    select fleet.id
    from public.transport_fleets fleet
    where fleet.id = any (p_fleet_ids[1:200])
      and public.transport_viewer_manages_fleet(fleet.operator_id, fleet.company_id)
  )
  select
    allowed.id,
    (select count(distinct views.viewer_id)::integer from public.transport_fleet_views views, window_start
      where views.fleet_id = allowed.id and views.kind = 'seen' and views.day >= window_start.since::date),
    (select count(distinct views.viewer_id)::integer from public.transport_fleet_views views, window_start
      where views.fleet_id = allowed.id and views.kind = 'opened' and views.day >= window_start.since::date),
    (select count(*)::integer from public.transport_trips trip, window_start
      where trip.fleet_id = allowed.id and trip.created_at >= window_start.since),
    (select count(*)::integer from public.transport_trips trip, window_start
      where trip.fleet_id = allowed.id and trip.created_at >= window_start.since and trip.status in ('expired', 'declined'))
  from allowed;
$$;

revoke all on function public.get_transport_fleet_reach(uuid[], integer) from public, anon;
grant execute on function public.get_transport_fleet_reach(uuid[], integer) to authenticated;

-- 4 -------------------------------------------------------------------------
create or replace function public.get_transport_fleet_market(p_fleet_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_fleet public.transport_fleets%rowtype;
  v_has_location boolean;
  v_median numeric;
  v_count integer;
  v_requests integer;
begin
  select * into v_fleet from public.transport_fleets where id = p_fleet_id;
  if not found or not public.transport_viewer_manages_fleet(v_fleet.operator_id, v_fleet.company_id) then
    return null;
  end if;
  v_has_location := v_fleet.current_latitude is not null and v_fleet.current_longitude is not null;

  select percentile_cont(0.5) within group (order by other.price_per_km), count(*)::integer
  into v_median, v_count
  from public.transport_fleets other
  where other.id <> v_fleet.id
    and other.fleet_type is not distinct from v_fleet.fleet_type
    and other.country_iso is not distinct from v_fleet.country_iso
    and coalesce(other.price_per_km, 0) > 0
    and coalesce(other.is_visible_to_passengers, true)
    and (
      not v_has_location
      or (other.current_latitude is not null and other.current_longitude is not null
          and public.growth_distance_km(v_fleet.current_latitude, v_fleet.current_longitude, other.current_latitude, other.current_longitude) <= 30)
    );

  if v_has_location then
    select count(*)::integer into v_requests
    from public.transport_trips trip
    where trip.created_at >= now() - interval '7 days'
      and trip.pickup_latitude is not null and trip.pickup_longitude is not null
      and public.growth_distance_km(v_fleet.current_latitude, v_fleet.current_longitude, trip.pickup_latitude, trip.pickup_longitude) <= 15;
  end if;

  return jsonb_build_object(
    'median_per_km', v_median,
    'comparable', coalesce(v_count, 0),
    'area_requests', v_requests,
    'area_name', nullif(btrim(coalesce(v_fleet.operating_area, v_fleet.last_known_location_name, v_fleet.current_location_name, '')), '')
  );
end;
$$;

revoke all on function public.get_transport_fleet_market(uuid) from public, anon;
grant execute on function public.get_transport_fleet_market(uuid) to authenticated;

-- 5 -------------------------------------------------------------------------
create or replace function public.get_marketplace_growth_context(p_business_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_business public.marketplace_businesses%rowtype;
  v_region uuid;
  v_users integer;
  v_area text;
  v_prices jsonb;
begin
  if not public.marketplace_is_business_staff(p_business_id) then
    return null;
  end if;
  select * into v_business from public.marketplace_businesses where id = p_business_id;
  if not found then
    return null;
  end if;

  v_region := public.kunthai_resolve_region(v_business.country, v_business.city);
  if v_region is not null then
    select count(*)::integer into v_users
    from public.kunthai_account_regions account
    where account.region_id = v_region or v_region = any (account.region_path);
    select coalesce(region.display_name, region.name) into v_area
    from public.kunthai_country_regions region where region.id = v_region;
  end if;

  select coalesce(jsonb_object_agg(mine.id, jsonb_build_object('median', stats.median, 'count', stats.comparable)), '{}'::jsonb)
  into v_prices
  from (
    select product.id, product.category
    from public.marketplace_products product
    where product.business_id = p_business_id
      and product.status = 'active'
      and nullif(btrim(coalesce(product.category, '')), '') is not null
    order by product.views desc nulls last
    limit 100
  ) mine
  cross join lateral (
    select
      percentile_cont(0.5) within group (
        order by case when coalesce(other.discount_price, 0) > 0 and other.discount_price < other.price then other.discount_price else other.price end
      ) as median,
      count(*)::integer as comparable
    from public.marketplace_products other
    join public.marketplace_businesses store on store.id = other.business_id
    where other.business_id <> p_business_id
      and other.status = 'active'
      and lower(btrim(other.category)) = lower(btrim(mine.category))
      and coalesce(other.price, 0) > 0
      and store.country is not distinct from v_business.country
  ) stats;

  return jsonb_build_object(
    'area_users', v_users,
    'area_name', coalesce(v_area, nullif(btrim(coalesce(v_business.city, '')), '')),
    'prices', v_prices
  );
end;
$$;

revoke all on function public.get_marketplace_growth_context(uuid) from public, anon;
grant execute on function public.get_marketplace_growth_context(uuid) to authenticated;

-- 6 -------------------------------------------------------------------------
-- Titles match the English card text, so the app shows them in the reader's
-- language (growthTips.nudge.* in src/i18n/growthTips.js).
create or replace function public.growth_tip_nudges()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_week text := to_char(now() at time zone 'utc', 'IYYY-IW');
  v_sent integer := 0;
  v_rows integer;
begin
  -- Solo vehicles.
  insert into public.platform_notifications (user_id, sector, notification_type, title, body, priority, action_target, dedupe_key)
  select operator.user_id, 'transport', 'growth_tip',
         'Passengers see you but don''t book',
         'See what may be stopping them and fix it from your dashboard.',
         'normal', 'urride:operator-dashboard',
         'growth-tip:fleet:' || fleet.id || ':' || v_week
  from public.transport_fleets fleet
  join public.transport_operators operator on operator.id = fleet.operator_id
  where fleet.company_id is null
    and (select count(distinct views.viewer_id) from public.transport_fleet_views views
         where views.fleet_id = fleet.id and views.kind = 'seen' and views.day >= (now() at time zone 'utc')::date - 6) >= 30
    and not exists (select 1 from public.transport_trips trip where trip.fleet_id = fleet.id and trip.created_at >= now() - interval '7 days')
  on conflict do nothing;
  get diagnostics v_rows = row_count;
  v_sent := v_sent + v_rows;

  -- Companies: the vehicles together.
  insert into public.platform_notifications (user_id, sector, notification_type, title, body, priority, action_target, workspace_id, dedupe_key)
  select company.owner_user_id, 'transport', 'growth_tip',
         'Passengers see you but don''t book',
         'See what may be stopping them and fix it from your dashboard.',
         'normal', 'urride:company-dashboard:' || company.id, company.id,
         'growth-tip:company:' || company.id || ':' || v_week
  from public.transport_companies company
  where company.owner_user_id is not null
    and (select count(*) from public.transport_fleet_views views
         join public.transport_fleets fleet on fleet.id = views.fleet_id
         where fleet.company_id = company.id and views.kind = 'seen' and views.day >= (now() at time zone 'utc')::date - 6) >= 30
    and not exists (select 1 from public.transport_trips trip
                    join public.transport_fleets fleet on fleet.id = trip.fleet_id
                    where fleet.company_id = company.id and trip.created_at >= now() - interval '7 days')
  on conflict do nothing;
  get diagnostics v_rows = row_count;
  v_sent := v_sent + v_rows;

  -- Products: once per product, ever.
  insert into public.platform_notifications (user_id, sector, notification_type, title, body, priority, action_target, dedupe_key)
  select distinct on (business.id) business.user_id, 'marketplace', 'growth_tip',
         'Buyers see your products but don''t message',
         'See what may be stopping them and fix it from your dashboard.',
         'normal', 'urmall:business',
         'growth-tip:product:' || product.id
  from public.marketplace_products product
  join public.marketplace_businesses business on business.id = product.business_id
  where product.status = 'active'
    and coalesce(product.views, 0) >= 30
    and not exists (
      select 1 from public.marketplace_customer_messages message
      where message.business_id = product.business_id and message.product_id = product.id
        and coalesce(message.sender_role, 'buyer') = 'buyer'
    )
    and not exists (
      select 1 from public.platform_notifications sent
      where sent.user_id = business.user_id and sent.dedupe_key = 'growth-tip:product:' || product.id
    )
  order by business.id, product.views desc
  on conflict do nothing;
  get diagnostics v_rows = row_count;
  v_sent := v_sent + v_rows;

  return v_sent;
end;
$$;

revoke all on function public.growth_tip_nudges() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      execute $cron$select cron.unschedule(jobid) from cron.job where jobname = 'kunthai-growth-tip-nudges'$cron$;
      execute $cron$select cron.schedule('kunthai-growth-tip-nudges', '17 9 * * *', 'select public.growth_tip_nudges()')$cron$;
    exception when others then
      raise notice 'growth tip nudges not scheduled: %', sqlerrm;
    end;
  end if;
end;
$$;
