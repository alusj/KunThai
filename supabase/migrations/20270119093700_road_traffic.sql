-- KunThai's own traffic (2027-01-01).
--
-- For roads where the live route service knows no traffic, in any country.
-- It comes from two things only, both KunThai's own:
--   1. phones on the road say how fast a small map square (about 150 m) was
--      crossed, and in which direction;
--   2. people report traffic, an accident or a closed road.
-- Nothing here is taken from a map or route service.
--
-- Privacy. A speed is stored with its square, direction and time, and never
-- with a person, a trip or a position. `mark` (0 to 255) only tells two phones
-- apart inside one square: it differs from square to square, so it cannot be
-- followed along a road, and one in 256 of all people has the same one. Speeds
-- are gone after half an hour; what stays is the usual speed of the square.
-- A square is never shown from one phone alone unless different phones have
-- been seen on it before, so a private drive gives nothing away.
--
-- The app calls, as the signed-in person:
--   share_road_speeds(readings)              speeds from this phone
--   road_traffic(lat, lng, squares)          speeds on a route, reports around
--   report_road(kind, lat, lng, heading)     traffic | accident | closed
--   answer_road_report(report, still there)  "Still there?" or "It is gone"
--
-- road_traffic_settings.enabled = false switches all of it off.
-- Nothing existing is changed or deleted. Safe to run again.

create table if not exists public.road_traffic_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default true,
  -- Mixed into every mark, so a mark cannot be worked out from outside.
  secret text not null default gen_random_uuid()::text || gen_random_uuid()::text,
  updated_at timestamptz not null default now()
);
insert into public.road_traffic_settings (id) values (true) on conflict (id) do nothing;

-- Squares are the map's own tiles at zoom 18; `dir` is the direction of travel
-- in sixteenths of a circle from north; speeds are in decimetres a second.
-- Unlogged: these rows never reach a backup, and losing them costs nothing.
create unlogged table if not exists public.road_speed_now (
  x integer not null,
  y integer not null,
  dir smallint not null check (dir between 0 and 15),
  mark smallint not null check (mark between 0 and 255),
  speed smallint not null check (speed between 1 and 450),
  at timestamptz not null,
  primary key (x, y, dir, mark)
);
create index if not exists road_speed_now_at_idx on public.road_speed_now (at);

-- How fast the square is when nothing is in the way, learned from the same
-- speeds. `mark` is kept (as one of only 16) until a second phone was seen.
create table if not exists public.road_speed_usual (
  x integer not null,
  y integer not null,
  dir smallint not null check (dir between 0 and 15),
  speed smallint not null,
  readings integer not null default 1,
  mark smallint,
  shared boolean not null default false,
  last_on date not null default current_date,
  primary key (x, y, dir)
);

-- How much one phone has sent in the last minutes, and nothing about where.
create unlogged table if not exists public.road_speed_turns (
  sender text primary key,
  started_at timestamptz not null default now(),
  readings integer not null default 0
);

create table if not exists public.road_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('traffic', 'accident', 'closed')),
  lat double precision not null check (lat between -85 and 85),
  lng double precision not null check (lng between -180 and 180),
  x integer not null,
  y integer not null,
  -- The way the person was going, when known: traffic is often on one side.
  heading smallint check (heading between 0 and 359),
  yes integer not null default 0,
  -- "It is gone" since the last time someone said it is still there.
  gone integer not null default 0,
  created_at timestamptz not null default now(),
  seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  ended_at timestamptz
);
create index if not exists road_reports_open_idx on public.road_reports (x, y) where ended_at is null;
create index if not exists road_reports_reporter_idx on public.road_reports (reporter_id, created_at desc);

create table if not exists public.road_report_answers (
  report_id uuid not null references public.road_reports (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  still boolean not null,
  answered_at timestamptz not null default now(),
  primary key (report_id, user_id)
);
create index if not exists road_report_answers_user_idx on public.road_report_answers (user_id);

-- Only the functions below read or write these.
alter table public.road_traffic_settings enable row level security;
alter table public.road_speed_now enable row level security;
alter table public.road_speed_usual enable row level security;
alter table public.road_speed_turns enable row level security;
alter table public.road_reports enable row level security;
alter table public.road_report_answers enable row level security;
revoke all on table public.road_traffic_settings, public.road_speed_now, public.road_speed_usual,
  public.road_speed_turns, public.road_reports, public.road_report_answers from public, anon, authenticated;
grant select, insert, update, delete on table public.road_traffic_settings, public.road_speed_now, public.road_speed_usual,
  public.road_speed_turns, public.road_reports, public.road_report_answers to service_role;

-- May this person send speeds and reports? Guests may look, not send.
create or replace function public.road_traffic_member(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth, pg_temp
as $function$
  select exists (
    select 1
    from public.road_traffic_settings setting, auth.users person
    where setting.enabled and person.id = p_user and person.is_anonymous is not true
  );
$function$;
revoke all on function public.road_traffic_member(uuid) from public, anon, authenticated;

create or replace function public.road_square_x(p_lng double precision)
returns integer
language sql
immutable
set search_path = pg_catalog
as $function$
  select greatest(0, least(262143, floor((p_lng + 180) / 360 * 262144)::integer));
$function$;

create or replace function public.road_square_y(p_lat double precision)
returns integer
language sql
immutable
set search_path = pg_catalog
as $function$
  select greatest(0, least(262143, floor((1 - ln(tan(radians(p_lat)) + 1 / cos(radians(p_lat))) / pi()) / 2 * 262144)::integer));
$function$;

create or replace function public.road_meters(p_lat1 double precision, p_lng1 double precision, p_lat2 double precision, p_lng2 double precision)
returns double precision
language sql
immutable
set search_path = pg_catalog
as $function$
  select 12742000 * asin(least(1, sqrt(
    power(sin(radians(p_lat2 - p_lat1) / 2), 2)
    + cos(radians(p_lat1)) * cos(radians(p_lat2)) * power(sin(radians(p_lng2 - p_lng1) / 2), 2)
  )));
$function$;
revoke all on function public.road_square_x(double precision) from public, anon, authenticated;
revoke all on function public.road_square_y(double precision) from public, anon, authenticated;
revoke all on function public.road_meters(double precision, double precision, double precision, double precision) from public, anon, authenticated;

-- p_readings: x, y, dir, speed, seconds ago, and the same again for the next
-- square. Anything out of range is left out without a word; nothing is
-- answered, so nothing can be probed.
create or replace function public.share_road_speeds(p_readings integer[])
returns void
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $function$
declare
  v_user uuid := auth.uid();
  v_secret text;
  v_sender text;
  v_used integer;
begin
  if v_user is null or coalesce(cardinality(p_readings), 0) not between 5 and 300 or not public.road_traffic_member(v_user) then
    return;
  end if;
  select secret into v_secret from public.road_traffic_settings;

  -- More than a phone on the road could measure is not a phone on the road.
  v_sender := encode(sha256(convert_to(v_secret || ':turn:' || v_user, 'UTF8')), 'hex');
  insert into public.road_speed_turns as turn (sender, readings) values (v_sender, cardinality(p_readings) / 5)
  on conflict (sender) do update set
    readings = case when turn.started_at < now() - interval '10 minutes' then excluded.readings else turn.readings + excluded.readings end,
    started_at = case when turn.started_at < now() - interval '10 minutes' then now() else turn.started_at end
  returning readings into v_used;
  if v_used > 240 then
    return;
  end if;

  with sent as (
    select p_readings[n] as x, p_readings[n + 1] as y, p_readings[n + 2] as dir, p_readings[n + 3] as speed, p_readings[n + 4] as ago
    from generate_series(1, cardinality(p_readings) - 4, 5) n
  ), good as (
    -- One phone counts once in a square, with its latest speed.
    select distinct on (x, y, dir) x, y, dir::smallint as dir, speed::smallint as speed,
      now() - make_interval(secs => ago) as at,
      get_byte(sha256(convert_to(v_secret || ':' || v_user || ':' || x || ':' || y, 'UTF8')), 0)::smallint as mark
    from sent
    where x between 0 and 262143 and y between 0 and 262143 and dir between 0 and 15
      and speed between 1 and 450 and ago between 0 and 1200
    order by x, y, dir, ago
  ), live as (
    insert into public.road_speed_now as now_row (x, y, dir, mark, speed, at)
    select x, y, dir, mark, speed, at from good order by x, y, dir
    on conflict (x, y, dir, mark) do update set speed = excluded.speed, at = excluded.at where excluded.at > now_row.at
  )
  insert into public.road_speed_usual as usual (x, y, dir, speed, mark)
  select x, y, dir, speed, (mark % 16)::smallint from good order by x, y, dir
  on conflict (x, y, dir) do update set
    -- Leans to the faster speeds: quick up, slow down, a little at a time.
    speed = case
      when excluded.speed > usual.speed then usual.speed + least(15, ceil((excluded.speed - usual.speed) * 0.25))
      else usual.speed - least(4, floor((usual.speed - excluded.speed) * 0.06))
    end,
    readings = least(usual.readings + 1, 1000000),
    shared = usual.shared or usual.mark is distinct from excluded.mark,
    mark = case when usual.shared or usual.mark is distinct from excluded.mark then null else usual.mark end,
    last_on = current_date;
end;
$function$;
revoke all on function public.share_road_speeds(integer[]) from public, anon;
grant execute on function public.share_road_speeds(integer[]) to authenticated;

-- p_squares: [x, y, x, y, ...], the squares a route passes. Answers
--   speeds:  [[x, y, dir, level, km/h, few], ...] where level is 1 clear,
--            2 slow or 3 heavy, and few is 1 when only one phone is behind it
--   reports: open reports within about 30 km of the person or on the route
create or replace function public.road_traffic(p_lat double precision, p_lng double precision, p_squares integer[] default '{}')
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth, pg_temp
as $function$
declare
  v_user uuid := auth.uid();
  v_x integer;
  v_y integer;
  v_reach integer;
  v_speeds jsonb;
  v_reports jsonb;
begin
  if v_user is null or p_lat is null or p_lng is null or p_lat not between -85 and 85 or p_lng not between -180 and 180
    or not exists (select 1 from public.road_traffic_settings where enabled) then
    return jsonb_build_object('speeds', '[]'::jsonb, 'reports', '[]'::jsonb);
  end if;
  -- A longer route is looked up again further on.
  p_squares := coalesce(p_squares[1:2400], '{}');
  v_x := public.road_square_x(p_lng);
  v_y := public.road_square_y(p_lat);
  v_reach := ceil(30000 / (152.87 * cos(radians(p_lat))));

  with asked as materialized (
    select distinct p_squares[n] as x, p_squares[n + 1] as y from generate_series(1, cardinality(p_squares) - 1, 2) n
  ), fresh as materialized (
    select recent.x, recent.y, recent.dir, recent.mark, recent.speed
    from asked join public.road_speed_now recent on recent.x = asked.x and recent.y = asked.y
    where recent.at > now() - interval '20 minutes'
  ), live as (
    -- A road between two directions is measured in both of them.
    select spot.x, spot.y, spot.dir, count(distinct near.mark) as phones,
      percentile_cont(0.5) within group (order by near.speed) as speed
    from (select distinct x, y, dir from fresh) spot
      join fresh near on near.x = spot.x and near.y = spot.y and (near.dir - spot.dir + 17) % 16 in (0, 1, 2)
    group by spot.x, spot.y, spot.dir
  ), judged as (
    select live.x, live.y, live.dir, live.phones, live.speed, known.shared,
      case
        when known.readings >= 8 and live.speed >= known.speed * 0.62 then 1
        when known.readings >= 8 and live.speed >= known.speed * 0.36 then 2
        when known.readings >= 8 then 3
        when live.speed >= 50 then 1
        -- On a road not known yet, one slow phone proves nothing.
        when live.phones < 2 then null
        when live.speed >= 25 then 2
        else 3
      end as level
    from live
      cross join lateral (
        select coalesce(sum(usual.readings), 0) as readings, bool_or(usual.shared) as shared,
          sum(usual.speed::numeric * usual.readings) / nullif(sum(usual.readings), 0) as speed
        from public.road_speed_usual usual
        where usual.x = live.x and usual.y = live.y and usual.dir in (live.dir, (live.dir + 1) % 16, (live.dir + 15) % 16)
      ) known
  )
  select coalesce(jsonb_agg(jsonb_build_array(x, y, dir, level, greatest(5, round(speed * 0.36 / 5) * 5)::integer, case when phones < 2 then 1 else 0 end)), '[]'::jsonb)
  into v_speeds
  from judged
  where level is not null and (phones >= 2 or shared);

  select coalesce(jsonb_agg(row_to_json(report)::jsonb order by report.meters), '[]'::jsonb)
  into v_reports
  from (
    select open.id, open.kind, open.lat, open.lng, open.heading,
      open.yes > 0 as confirmed,
      open.reporter_id = v_user as mine,
      answer.user_id is not null as answered,
      floor(extract(epoch from now() - open.seen_at) / 60)::integer as minutes,
      floor(extract(epoch from open.expires_at - now()))::integer as seconds_left,
      round(public.road_meters(p_lat, p_lng, open.lat, open.lng)) as meters
    from public.road_reports open
      left join public.road_report_answers answer on answer.report_id = open.id and answer.user_id = v_user
    where open.ended_at is null and open.expires_at > now()
      and (
        (open.x between v_x - v_reach and v_x + v_reach and open.y between v_y - v_reach and v_y + v_reach)
        or (open.x, open.y) in (select p_squares[n], p_squares[n + 1] from generate_series(1, cardinality(p_squares) - 1, 2) n)
      )
    order by meters
    limit 80
  ) report;

  return jsonb_build_object('speeds', v_speeds, 'reports', v_reports);
end;
$function$;
revoke all on function public.road_traffic(double precision, double precision, integer[]) from public, anon;
grant execute on function public.road_traffic(double precision, double precision, integer[]) to authenticated;

create or replace function public.road_report_lasts(p_kind text)
returns interval
language sql
immutable
set search_path = pg_catalog
as $function$
  select case p_kind when 'traffic' then interval '30 minutes' when 'accident' then interval '60 minutes' else interval '4 hours' end;
$function$;
revoke all on function public.road_report_lasts(text) from public, anon, authenticated;

-- { ok: true, id, joined } or { ok: false, reason }: off | limit | place.
-- `joined`: someone had already reported the same thing here, so this counts
-- as "still there" instead of a second pin.
create or replace function public.report_road(p_kind text, p_lat double precision, p_lng double precision, p_heading integer default null)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $function$
declare
  v_user uuid := auth.uid();
  v_report public.road_reports;
  v_x integer;
  v_y integer;
  v_recent integer;
  v_today integer;
begin
  if v_user is null or not public.road_traffic_member(v_user) then
    return jsonb_build_object('ok', false, 'reason', 'off');
  end if;
  if p_kind is null or p_kind not in ('traffic', 'accident', 'closed') or p_lat is null or p_lng is null
    or p_lat not between -85 and 85 or p_lng not between -180 and 180 then
    return jsonb_build_object('ok', false, 'reason', 'place');
  end if;
  -- One at a time for each person, so the count below holds.
  perform pg_advisory_xact_lock(hashtextextended('road-report:' || v_user, 0));
  v_x := public.road_square_x(p_lng);
  v_y := public.road_square_y(p_lat);

  select * into v_report
  from public.road_reports open
  where open.ended_at is null and open.expires_at > now() and open.kind = p_kind
    and open.x between v_x - 3 and v_x + 3 and open.y between v_y - 3 and v_y + 3
    and public.road_meters(p_lat, p_lng, open.lat, open.lng) <= 200
  order by public.road_meters(p_lat, p_lng, open.lat, open.lng)
  limit 1;
  if v_report.id is not null then
    perform public.answer_road_report(v_report.id, true);
    return jsonb_build_object('ok', true, 'id', v_report.id, 'joined', true);
  end if;

  select count(*) filter (where created_at > now() - interval '10 minutes'), count(*)
  into v_recent, v_today
  from public.road_reports where reporter_id = v_user and created_at > now() - interval '1 day';
  if v_recent >= 3 or v_today >= 15 then
    return jsonb_build_object('ok', false, 'reason', 'limit');
  end if;

  insert into public.road_reports (reporter_id, kind, lat, lng, x, y, heading, expires_at)
  values (v_user, p_kind, round(p_lat::numeric, 5), round(p_lng::numeric, 5), v_x, v_y,
    case when p_heading between 0 and 359 then p_heading end, now() + public.road_report_lasts(p_kind))
  returning * into v_report;
  return jsonb_build_object('ok', true, 'id', v_report.id, 'joined', false);
end;
$function$;
revoke all on function public.report_road(text, double precision, double precision, integer) from public, anon;
grant execute on function public.report_road(text, double precision, double precision, integer) to authenticated;

-- "Still there" keeps a report alive; "gone" ends it: at once when the person
-- reported it themselves or nobody else has confirmed it, else with the
-- second person who says so. { ok, open }.
create or replace function public.answer_road_report(p_report uuid, p_still boolean)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $function$
declare
  v_user uuid := auth.uid();
  v_report public.road_reports;
  v_before boolean;
begin
  if v_user is null or p_still is null or not public.road_traffic_member(v_user) then
    return jsonb_build_object('ok', false, 'reason', 'off');
  end if;
  select * into v_report from public.road_reports where id = p_report for update;
  if v_report.id is null or v_report.ended_at is not null or v_report.expires_at <= now() then
    return jsonb_build_object('ok', true, 'open', false);
  end if;

  if v_report.reporter_id = v_user then
    -- Their own word keeps it a little longer but never confirms it.
    update public.road_reports set
      ended_at = case when p_still then null else now() end,
      seen_at = case when p_still then now() else seen_at end,
      expires_at = case when p_still then least(greatest(expires_at, now() + public.road_report_lasts(kind)), created_at + interval '24 hours') else expires_at end
    where id = p_report;
    return jsonb_build_object('ok', true, 'open', p_still);
  end if;

  select still into v_before from public.road_report_answers where report_id = p_report and user_id = v_user;
  insert into public.road_report_answers as answer (report_id, user_id, still) values (p_report, v_user, p_still)
  on conflict (report_id, user_id) do update set still = excluded.still, answered_at = now();

  update public.road_reports set
    yes = yes + case when p_still and v_before is distinct from true then 1 else 0 end,
    gone = case when p_still then 0 when v_before is distinct from false then gone + 1 else gone end,
    seen_at = case when p_still then now() else seen_at end,
    expires_at = case when p_still then least(greatest(expires_at, now() + public.road_report_lasts(kind)), created_at + interval '24 hours') else expires_at end,
    ended_at = case when not p_still and (yes = 0 or (gone >= 1 and v_before is distinct from false)) then now() end
  where id = p_report
  returning * into v_report;
  return jsonb_build_object('ok', true, 'open', v_report.ended_at is null);
end;
$function$;
revoke all on function public.answer_road_report(uuid, boolean) from public, anon;
grant execute on function public.answer_road_report(uuid, boolean) to authenticated;

-- Speeds go after half an hour, reports (with who sent them) after 30 days,
-- and squares nobody has driven on for half a year too.
create or replace function public.road_traffic_cleanup()
returns void
language sql
security definer
set search_path = public, pg_temp
as $function$
  delete from public.road_speed_now where at < now() - interval '30 minutes';
  delete from public.road_speed_turns where started_at < now() - interval '1 hour';
  delete from public.road_reports where created_at < now() - interval '30 days';
  delete from public.road_speed_usual
  where last_on < current_date - 180 or (readings < 3 and last_on < current_date - 30);
$function$;
revoke all on function public.road_traffic_cleanup() from public, anon, authenticated;
grant execute on function public.road_traffic_cleanup() to service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute $cron$select cron.unschedule(jobid) from cron.job where jobname = 'urride-road-traffic-cleanup'$cron$;
    execute $cron$select cron.schedule('urride-road-traffic-cleanup', '*/10 * * * *', 'select public.road_traffic_cleanup()')$cron$;
  end if;
end;
$$;
