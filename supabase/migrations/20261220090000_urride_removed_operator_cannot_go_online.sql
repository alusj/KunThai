-- UrRide: an operator taken off a company vehicle must not be able to go
-- online with it, and must not be written back onto the vehicle.
--
-- Found 20 Dec 2026 with test accounts:
-- 1. "Remove operator from vehicle" (manage_transport_company_fleet) clears the
--    company fleet, but the live vehicle row (transport_fleets) keeps the old
--    operator_id. set_transport_operator_availability only checks operator_id,
--    so the removed operator could still go online and be shown to passengers.
-- 2. The trigger transport_company_mirror_runtime_availability then copied the
--    removed operator back onto the company fleet (operator_id = new.operator_id),
--    so Fleet HQ showed them on the vehicle again.
-- 3. "Remove from company" (manage_transport_company_member) takes the live
--    vehicle offline after clearing the company fleet, so the same trigger put
--    the removed person back on the company fleet.

-- A live company vehicle may only be active for the operator whose company
-- invitation for that vehicle is still accepted.
create or replace function public.transport_operator_holds_company_fleet(p_company_fleet_id uuid, p_operator_id uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select exists (
    select 1 from public.transport_company_operator_invites invite
    where invite.company_fleet_id = p_company_fleet_id
      and invite.status = 'accepted'
      and (
        invite.operator_id = p_operator_id
        or invite.operator_user_id = (select operator.user_id from public.transport_operators operator where operator.id = p_operator_id)
      )
  );
$$;

revoke all on function public.transport_operator_holds_company_fleet(uuid, uuid) from public, anon;
grant execute on function public.transport_operator_holds_company_fleet(uuid, uuid) to authenticated, service_role;

create or replace function public.transport_guard_operator_work_context()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_user uuid;
begin
  if new.operator_id is null or (new.active_status <> 'active' and not coalesce(new.is_visible_to_passengers, false)) then return new; end if;
  select user_id into v_user from public.transport_operators where id = new.operator_id for update;
  if new.company_id is not null and not exists (
    select 1 from public.transport_company_members member where member.company_id = new.company_id and member.user_id = v_user
      and member.status = 'active' and member.service_status = 'active'
  ) then raise exception 'Your company membership is not active. Contact the company administrator.'; end if;
  -- New: the company must still have this operator on this vehicle.
  if new.company_fleet_id is not null
    and not public.transport_operator_holds_company_fleet(new.company_fleet_id, new.operator_id) then
    raise exception 'This vehicle is no longer assigned to you. Ask the company to assign it again.';
  end if;
  if new.company_id is not null and not exists (
    select 1 from public.transport_operator_company_access where user_id = v_user and unlocked_at is not null
  ) then raise exception 'Accept the company invitation and complete company access before going active.'; end if;
  if exists (
    select 1 from public.transport_trips trip join public.transport_fleets fleet on fleet.id = trip.fleet_id
    where fleet.operator_id = new.operator_id and fleet.id <> new.id
      and trip.status in ('accepted', 'arrived', 'start_requested', 'in_progress', 'paused')
      and public.transport_trip_working_now(trip.status::text, trip.scheduled_at, trip.operator_on_way_at)
  ) then raise exception 'Complete your ongoing trip before making another company or solo fleet active.'; end if;
  update public.transport_fleets set active_status = 'offline', is_visible_to_passengers = false, updated_at = now()
  where operator_id = new.operator_id and id <> new.id and (active_status = 'active' or is_visible_to_passengers);
  return new;
end;
$function$;

-- The mirror keeps availability in step, but only names the operator on the
-- company fleet while their accepted invitation for it still stands.
create or replace function public.transport_company_mirror_runtime_availability()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if new.company_fleet_id is not null then
    update public.transport_company_fleets
    set
      transport_fleet_id = new.id,
      operator_id = case
        when public.transport_operator_holds_company_fleet(new.company_fleet_id, new.operator_id) then new.operator_id
        else null
      end,
      active_status = new.active_status,
      is_visible_to_passengers = new.is_visible_to_passengers,
      updated_at = now()
    where id = new.company_fleet_id;
  end if;
  return new;
end;
$function$;

-- One-time repair: company vehicles that still name an operator who no longer
-- holds an accepted invitation for them (one such vehicle found on 20 Dec).
update public.transport_company_fleets fleet
set operator_id = null, updated_at = now()
where fleet.operator_id is not null
  and not public.transport_operator_holds_company_fleet(fleet.id, fleet.operator_id);

-- Live vehicles of operators taken off them must not stay visible.
update public.transport_fleets runtime
set active_status = 'offline', is_visible_to_passengers = false, updated_at = now()
where runtime.company_fleet_id is not null
  and (runtime.active_status = 'active' or runtime.is_visible_to_passengers)
  and not public.transport_operator_holds_company_fleet(runtime.company_fleet_id, runtime.operator_id);
