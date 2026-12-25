-- UrRide: automatic online hours (2026-12-25).
--
-- An operator chooses, for each day of the week, when a vehicle goes online and
-- offline. A timer checks once a minute, and the app asks for the same check
-- the moment it is due, so nobody has to switch themselves on and off daily.
--
--   * Only the start and the end of the hours act. Between them the operator's
--     own switch decides: going offline for lunch stays offline, going online
--     after hours stays online.
--   * Nobody is taken offline in the middle of a trip: it waits for the end.
--   * One vehicle at a time, as before: hours never take another vehicle offline.
--   * Each change writes an operator alert, which is also pushed to the phone.
--
-- The alert texts are English and are translated in the app from
-- src/i18n/onlineHours.js (`server`). Change a text in both places.

begin;

create table if not exists public.transport_operator_online_hours (
  operator_id uuid not null references public.transport_operators(id) on delete cascade,
  fleet_id uuid not null references public.transport_fleets(id) on delete cascade,
  enabled boolean not null default false,
  -- Seven days, Monday first: {"on": true, "from": "10:00", "to": "18:00"}.
  -- "to" at or before "from" means the next day; the same time is a whole day.
  days jsonb not null,
  timezone text not null,
  -- The latest start and end already dealt with, so each acts once.
  started_through timestamptz not null default now(),
  ended_through timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (operator_id, fleet_id)
);

create index if not exists transport_operator_online_hours_fleet_idx
  on public.transport_operator_online_hours (fleet_id);

-- Read and written through the functions below only.
alter table public.transport_operator_online_hours enable row level security;
revoke all on table public.transport_operator_online_hours from public, anon, authenticated;

-- The hours as real moments, from two days ago to a week ahead.
create or replace function public.transport_online_hours_windows(p_days jsonb, p_timezone text)
returns table (start_at timestamptz, end_at timestamptz)
language sql
stable
set search_path = public, pg_temp
as $$
  select
    (day.local_date + (day.entry->>'from')::time) at time zone p_timezone,
    (day.local_date + (day.entry->>'to')::time
      + case when (day.entry->>'to')::time <= (day.entry->>'from')::time then interval '1 day' else interval '0' end
    ) at time zone p_timezone
  from (
    select
      (now() at time zone p_timezone)::date + step as local_date,
      p_days -> (extract(isodow from (now() at time zone p_timezone)::date + step)::integer - 1) as entry
    from generate_series(-2, 7) as step
  ) day
  where coalesce((day.entry->>'on')::boolean, false);
$$;

revoke all on function public.transport_online_hours_windows(jsonb, text) from public, anon, authenticated;

-- When the operator is next switched: the end of the hours running now (days
-- that follow on from each other count as one), otherwise the next start.
create or replace function public.transport_online_hours_next_change(p_days jsonb, p_timezone text)
returns timestamptz
language plpgsql
stable
set search_path = public, pg_temp
as $$
declare
  v_until timestamptz;
  v_further timestamptz;
begin
  select max(span.end_at) into v_until
  from public.transport_online_hours_windows(p_days, p_timezone) span
  where span.start_at <= now() and span.end_at > now();
  if v_until is null then
    select min(span.start_at) into v_until
    from public.transport_online_hours_windows(p_days, p_timezone) span
    where span.start_at > now();
    return v_until;
  end if;
  loop
    select max(span.end_at) into v_further
    from public.transport_online_hours_windows(p_days, p_timezone) span
    where span.start_at <= v_until and span.end_at > v_until;
    exit when v_further is null;
    v_until := v_further;
  end loop;
  return v_until;
end;
$$;

revoke all on function public.transport_online_hours_next_change(jsonb, text) from public, anon, authenticated;

-- One notice per vehicle: the new one replaces the one from earlier.
create or replace function public.transport_online_hours_notice(p_operator uuid, p_fleet uuid, p_title text, p_body text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  delete from public.transport_operator_alerts
  where operator_id = p_operator and fleet_id = p_fleet and action_target = 'online_hours';
  insert into public.transport_operator_alerts (operator_id, fleet_id, alert_type, title, body, action_target)
  values (p_operator, p_fleet, 'system', p_title, p_body, 'online_hours');
end;
$$;

revoke all on function public.transport_online_hours_notice(uuid, uuid, text, text) from public, anon, authenticated;

-- Does what is due now: for everyone (the timer) or for one operator.
create or replace function public.transport_online_hours_tick(p_operator uuid default null, p_quiet boolean default false)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_pass text;
  v_item record;
  v_hours public.transport_operator_online_hours%rowtype;
  v_user uuid;
  v_active boolean;
  v_moment timestamptz;
  v_until timestamptz;
  v_changed integer := 0;
begin
  -- Ends first, so hours that follow on another vehicle can start.
  foreach v_pass in array array['end', 'start'] loop
    for v_item in
      select hours.operator_id, hours.fleet_id
      from public.transport_operator_online_hours hours
      join public.transport_fleets fleet on fleet.id = hours.fleet_id and fleet.operator_id = hours.operator_id
      where hours.enabled
        and (p_operator is null or hours.operator_id = p_operator)
        and exists (
          select 1
          from public.transport_online_hours_windows(hours.days, hours.timezone) span
          where case when v_pass = 'end'
            then span.end_at <= now() and span.end_at > hours.ended_through
            else span.start_at <= now() and span.end_at > now() and span.start_at > hours.started_through
          end
        )
    loop
      begin
        -- The same lock as the operator's own switch, taken first everywhere.
        select operator.user_id into v_user
        from public.transport_operators operator where operator.id = v_item.operator_id for update;
        select * into v_hours from public.transport_operator_online_hours
        where operator_id = v_item.operator_id and fleet_id = v_item.fleet_id and enabled;
        if not found then continue; end if;
        select coalesce(fleet.active_status, '') = 'active' into v_active
        from public.transport_fleets fleet
        where fleet.id = v_item.fleet_id and fleet.operator_id = v_item.operator_id;
        if not found then continue; end if;

        if v_pass = 'end' then
          select max(span.end_at) into v_moment
          from public.transport_online_hours_windows(v_hours.days, v_hours.timezone) span
          where span.end_at <= now() and span.end_at > v_hours.ended_through;
          if v_moment is null then continue; end if;

          if v_active and not exists (
            select 1 from public.transport_online_hours_windows(v_hours.days, v_hours.timezone) span
            where span.start_at <= now() and span.end_at > now()
          ) then
            -- On a trip: tried again every minute until it is done.
            if public.transport_operator_working_now(v_item.operator_id) then continue; end if;
            update public.transport_fleets
            set active_status = 'offline', is_visible_to_passengers = false, pause_reason = '',
                last_active_at = now(), updated_at = now()
            where id = v_item.fleet_id and operator_id = v_item.operator_id;
            -- Their position stops being shown, also from a phone still sharing it.
            delete from public.transport_operator_location_tokens where operator_id = v_user;
            update public.transport_operator_locations
            set status = 'offline', available = false, updated_at = now()
            where operator_id = v_user;
            if not p_quiet then
              perform public.transport_online_hours_notice(v_item.operator_id, v_item.fleet_id,
                'You''re offline now',
                'Your automatic hours ended at ' || to_char(v_moment at time zone v_hours.timezone, 'FMHH12:MI AM')
                  || '. Go online again any time.');
            end if;
            v_changed := v_changed + 1;
          end if;
          update public.transport_operator_online_hours set ended_through = v_moment
          where operator_id = v_item.operator_id and fleet_id = v_item.fleet_id;
          continue;
        end if;

        select max(span.start_at) into v_moment
        from public.transport_online_hours_windows(v_hours.days, v_hours.timezone) span
        where span.start_at <= now() and span.end_at > now() and span.start_at > v_hours.started_through;
        if v_moment is null then continue; end if;
        update public.transport_operator_online_hours set started_through = v_moment
        where operator_id = v_item.operator_id and fleet_id = v_item.fleet_id;
        if v_active then continue; end if;

        if exists (
          select 1 from public.transport_fleets other
          where other.operator_id = v_item.operator_id and other.id <> v_item.fleet_id and other.active_status = 'active'
        ) then
          perform public.transport_online_hours_notice(v_item.operator_id, v_item.fleet_id,
            'Automatic hours didn''t start',
            'You''re already online with another vehicle. Go online here when you''re ready.');
          continue;
        end if;

        begin
          update public.transport_fleets
          set active_status = 'active', is_visible_to_passengers = true, pause_reason = '',
              last_active_at = now(), updated_at = now()
          where id = v_item.fleet_id and operator_id = v_item.operator_id;
          if not p_quiet then
            v_until := public.transport_online_hours_next_change(v_hours.days, v_hours.timezone);
            perform public.transport_online_hours_notice(v_item.operator_id, v_item.fleet_id,
              'You''re online now',
              case when v_until <= now() + interval '24 hours'
                then 'Online until ' || to_char(v_until at time zone v_hours.timezone, 'FMHH12:MI AM')
                  || '. Open KunThai so passengers near you can find you.'
                else 'Open KunThai so passengers near you can find you.'
              end);
          end if;
          v_changed := v_changed + 1;
        exception when others then
          -- A rule of the vehicle or the company said no (membership, trip).
          raise warning 'online hours could not start for fleet %: %', v_item.fleet_id, sqlerrm;
          perform public.transport_online_hours_notice(v_item.operator_id, v_item.fleet_id,
            'Automatic hours didn''t start',
            'Open your operator dashboard to check this vehicle and go online.');
        end;
      exception when others then
        raise warning 'transport_online_hours_tick skipped fleet %: %', v_item.fleet_id, sqlerrm;
      end;
    end loop;
  end loop;
  return v_changed;
end;
$$;

revoke all on function public.transport_online_hours_tick(uuid, boolean) from public, anon, authenticated;

-- The signed-in operator's hours, one entry per vehicle.
create or replace function public.get_transport_online_hours()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'fleetId', fleet.id,
    'companyFleetId', fleet.company_fleet_id,
    'enabled', hours.enabled,
    'days', hours.days,
    'timezone', hours.timezone,
    'active', coalesce(fleet.active_status, '') = 'active',
    -- An end that waits for a trip to finish is still due: the app keeps asking.
    'nextChangeAt', case
      when not hours.enabled then null
      when fleet.active_status = 'active' and exists (
        select 1 from public.transport_online_hours_windows(hours.days, hours.timezone) span
        where span.end_at <= now() and span.end_at > hours.ended_through
      ) then now()
      else public.transport_online_hours_next_change(hours.days, hours.timezone)
    end
  ) order by hours.created_at), '[]'::jsonb)
  from public.transport_operators operator
  join public.transport_operator_online_hours hours on hours.operator_id = operator.id
  join public.transport_fleets fleet on fleet.id = hours.fleet_id and fleet.operator_id = operator.id
  where operator.user_id = auth.uid();
$$;

revoke all on function public.get_transport_online_hours() from public, anon;
grant execute on function public.get_transport_online_hours() to authenticated;

-- The app asks at the moment something is due, instead of waiting for the timer.
create or replace function public.apply_transport_online_hours()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_operator uuid;
begin
  select id into v_operator from public.transport_operators where user_id = auth.uid();
  if v_operator is null then return '[]'::jsonb; end if;
  perform public.transport_online_hours_tick(v_operator);
  return public.get_transport_online_hours();
end;
$$;

revoke all on function public.apply_transport_online_hours() from public, anon;
grant execute on function public.apply_transport_online_hours() to authenticated;

create or replace function public.save_transport_online_hours(
  p_fleet_id uuid,
  p_company_fleet_id uuid,
  p_enabled boolean,
  p_days jsonb,
  p_timezone text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_operator uuid;
  v_fleet uuid := p_fleet_id;
  v_enabled boolean := coalesce(p_enabled, false);
  v_timezone text := btrim(coalesce(p_timezone, ''));
  v_days jsonb;
  v_old public.transport_operator_online_hours%rowtype;
  v_was_inside boolean := false;
  v_inside_since timestamptz;
begin
  if auth.uid() is null then raise exception 'Sign in to set your online hours.' using errcode = '42501'; end if;
  select id into v_operator from public.transport_operators where user_id = auth.uid() for update;
  if v_operator is null then raise exception 'Your operator profile is unavailable.'; end if;

  -- A company vehicle gets its running record the first time it is used.
  if v_fleet is null and p_company_fleet_id is not null then
    select fleet.id into v_fleet from public.transport_fleets fleet
    where fleet.company_fleet_id = p_company_fleet_id and fleet.operator_id = v_operator;
    if v_fleet is null then
      select prepared.id into v_fleet
      from public.set_transport_company_operator_availability(p_company_fleet_id, false) prepared;
    end if;
  end if;
  if not exists (select 1 from public.transport_fleets where id = v_fleet and operator_id = v_operator) then
    raise exception 'Only the assigned operator can set the hours of this vehicle.' using errcode = '42501';
  end if;

  if length(v_timezone) not between 1 and 64 then raise exception 'Choose a valid time zone.' using errcode = '22023'; end if;
  begin
    perform now() at time zone v_timezone;
  exception when others then
    raise exception 'Choose a valid time zone.' using errcode = '22023';
  end;

  if jsonb_typeof(p_days) is distinct from 'array' or jsonb_array_length(p_days) <> 7 then
    raise exception 'Set the hours for all seven days.' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_days) entry
    where jsonb_typeof(entry) <> 'object'
      or jsonb_typeof(entry->'on') is distinct from 'boolean'
      or coalesce(entry->>'from', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      or coalesce(entry->>'to', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
  ) then
    raise exception 'Check the times and try again.' using errcode = '22023';
  end if;
  select jsonb_agg(jsonb_build_object('on', entry.value->'on', 'from', entry.value->>'from', 'to', entry.value->>'to') order by entry.ordinality)
  into v_days from jsonb_array_elements(p_days) with ordinality entry;
  if v_enabled and not exists (select 1 from jsonb_array_elements(v_days) entry where (entry->>'on')::boolean) then
    raise exception 'Turn on at least one day.' using errcode = '22023';
  end if;

  select * into v_old from public.transport_operator_online_hours
  where operator_id = v_operator and fleet_id = v_fleet;
  if v_old.enabled then
    v_was_inside := exists (
      select 1 from public.transport_online_hours_windows(v_old.days, v_old.timezone) span
      where span.start_at <= now() and span.end_at > now()
    );
  end if;
  select max(span.start_at) into v_inside_since
  from public.transport_online_hours_windows(v_days, v_timezone) span
  where span.start_at <= now() and span.end_at > now();

  insert into public.transport_operator_online_hours as hours
    (operator_id, fleet_id, enabled, days, timezone, started_through, ended_through)
  values (
    v_operator, v_fleet, v_enabled, v_days, v_timezone,
    -- Hours that already run now start at once, unless they were running
    -- before this change: then the operator's own switch stays as it is.
    case when v_inside_since is null or v_was_inside then now() else v_inside_since - interval '1 second' end,
    now()
  )
  on conflict (operator_id, fleet_id) do update set
    enabled = excluded.enabled,
    days = excluded.days,
    timezone = excluded.timezone,
    started_through = excluded.started_through,
    -- An end still waiting for a trip to finish is kept when nothing changed.
    ended_through = case when hours.enabled and hours.days = excluded.days and hours.timezone = excluded.timezone
      then hours.ended_through else excluded.ended_through end,
    updated_at = now();

  if v_enabled then perform public.transport_online_hours_tick(v_operator, true); end if;
  return public.get_transport_online_hours();
end;
$$;

revoke all on function public.save_transport_online_hours(uuid, uuid, boolean, jsonb, text) from public, anon;
grant execute on function public.save_transport_online_hours(uuid, uuid, boolean, jsonb, text) to authenticated;

commit;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      execute $cron$select cron.unschedule(jobid) from cron.job where jobname = 'urride-online-hours'$cron$;
      execute $cron$select cron.schedule('urride-online-hours', '* * * * *', 'select public.transport_online_hours_tick()')$cron$;
    exception when others then
      raise notice 'online hours not scheduled: %', sqlerrm;
    end;
  end if;
end;
$$;
