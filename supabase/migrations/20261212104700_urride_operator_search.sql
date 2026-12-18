-- UrRide passenger search: find any operator in the passenger's country by
-- number plate, KT operator ID, operator name, fleet name, fleet type, company
-- or area — online or offline.
--
-- Before this, the search box only filtered the 100 most recently updated
-- fleets that happened to be online, on the phone, with exact spacing.
--
-- search_urride_operators returns ranked fleet ids plus the few public fields
-- an offline solo fleet would otherwise be missing (get_public_transport_fleet_
-- contacts only answers for fleets currently visible to passengers). It never
-- returns a phone number. The app then reads the fleet rows the normal way, so
-- passengers only ever get rows their own read rules already allow.
--
-- Visibility mirrors the passenger read policies on transport_fleets:
--   * solo fleets always, company fleets only while the company shows them;
--   * nothing an enforcement action hides from discovery.
-- Matching ignores case, spaces and dashes in plates and IDs ("aky 123" finds
-- "AKY-123", "kt12345" finds "KT-12345"). The app turns local vehicle words
-- (keke, okada, taxi…) into fleet types before calling.
--
-- Ranking: exact plate / ID first, then plate / ID starting with the text,
-- then names starting with it, then anything containing it, then company,
-- fleet type and area; online operators before offline within each rank.
--
-- Safe to run more than once.

begin;

drop function if exists public.search_urride_operators(text, text, text[], text, integer);

create function public.search_urride_operators(
  p_query text,
  p_country_iso text,
  p_fleet_types text[] default '{}',
  p_scope text default 'all',
  p_limit integer default 30
)
returns table (
  fleet_id uuid,
  match_rank integer,
  operator_name text,
  operator_code text,
  operator_verification_status text,
  fleet_verification_status text
)
language sql
stable
security definer
set search_path = public
as $$
  with input as (
    select
      lower(btrim(coalesce(p_query, ''))) as q,
      upper(regexp_replace(coalesce(p_query, ''), '[^a-zA-Z0-9]', '', 'g')) as compact,
      upper(btrim(coalesce(p_country_iso, ''))) as iso,
      coalesce(nullif(lower(btrim(coalesce(p_scope, ''))), ''), 'all') as scope,
      coalesce(p_fleet_types, '{}'::text[]) as fleet_types,
      least(greatest(coalesce(p_limit, 30), 1), 50) as lim
  ),
  candidates as (
    select
      fleet.id,
      fleet.active_status,
      coalesce(fleet.last_active_at, fleet.updated_at) as seen_at,
      fleet.fleet_type::text as fleet_type,
      lower(coalesce(fleet.fleet_name, '')) as fleet_name,
      upper(regexp_replace(coalesce(fleet.plate_number, ''), '[^a-zA-Z0-9]', '', 'g')) as plate,
      operator.full_name as operator_name,
      lower(coalesce(operator.full_name, '')) as operator_name_lower,
      coalesce(
        nullif(btrim(operator.display_code), ''),
        case when nullif(btrim(operator.operator_code::text), '') is not null then 'KT-' || btrim(operator.operator_code::text) end
      ) as operator_code,
      operator.verification_status::text as operator_verification_status,
      coalesce(company_fleet.verification_status::text, fleet.verification_status::text) as fleet_verification_status,
      lower(coalesce(company.company_name, '')) as company_name,
      upper(regexp_replace(coalesce(company.company_code, ''), '[^a-zA-Z0-9]', '', 'g')) as company_code,
      lower(concat_ws(' ',
        fleet.current_location_name, fleet.last_known_location_name, fleet.home_base_location,
        fleet.operating_area, fleet.service_area, fleet.district, fleet.region
      )) as places
    from public.transport_fleets fleet
    join public.transport_operators operator on operator.id = fleet.operator_id
    left join public.transport_company_fleets company_fleet on company_fleet.id = fleet.company_fleet_id
    left join public.transport_companies company on company.id = fleet.company_id
    cross join input
    where auth.uid() is not null
      and input.iso <> ''
      and (char_length(input.q) >= 2 or cardinality(input.fleet_types) > 0)
      and upper(coalesce(fleet.country_iso, '')) = input.iso
      and (fleet.company_fleet_id is null or fleet.is_visible_to_passengers = true)
      and not public.kunthai_enforcement_blocks('transport_operator', fleet.operator_id, 'discovery')
      and (fleet.company_id is null or not public.kunthai_enforcement_blocks('transport_company', fleet.company_id, 'discovery'))
  ),
  scored as (
    select
      candidate.*,
      upper(regexp_replace(coalesce(candidate.operator_code, ''), '[^a-zA-Z0-9]', '', 'g')) as code,
      input.q,
      input.compact,
      input.scope,
      input.fleet_types
    from candidates candidate
    cross join input
  ),
  ranked as (
    select
      scored.*,
      least(
        -- Plates and IDs: exact, then starting with, then containing.
        case when scope in ('all', 'plate') and char_length(compact) >= 2 and plate = compact then 0 end,
        case when scope in ('all', 'code') and char_length(compact) >= 2
          and (code = compact or (compact ~ '^[0-9]+$' and code = 'KT' || compact)) then 0 end,
        case when scope in ('all', 'plate') and char_length(compact) >= 3 and plate like compact || '%' then 1 end,
        case when scope in ('all', 'code') and char_length(compact) >= 3
          and (code like compact || '%' or (compact ~ '^[0-9]+$' and code like 'KT' || compact || '%')) then 1 end,
        case when scope in ('all', 'code') and char_length(compact) >= 3 and company_code <> '' and company_code = compact then 1 end,
        -- Names: the name or one of its words starting with the text.
        case when scope in ('all', 'car') and char_length(q) >= 2
          and (position(' ' || q in ' ' || operator_name_lower) > 0 or position(' ' || q in ' ' || fleet_name) > 0) then 2 end,
        case when scope in ('all', 'plate') and char_length(compact) >= 3 and position(compact in plate) > 0 then 3 end,
        case when scope in ('all', 'code') and char_length(compact) >= 3 and position(compact in code) > 0 then 3 end,
        case when scope in ('all', 'car') and char_length(q) >= 3
          and (position(q in operator_name_lower) > 0 or position(q in fleet_name) > 0) then 3 end,
        case when scope = 'all' and char_length(q) >= 3 and position(q in company_name) > 0 then 4 end,
        case when scope in ('all', 'category') and fleet_type = any(fleet_types) then 5 end,
        case when scope in ('all', 'location') and char_length(q) >= 3 and position(q in places) > 0 then 6 end
      ) as match_rank
    from scored
  )
  select
    ranked.id,
    ranked.match_rank,
    ranked.operator_name,
    ranked.operator_code,
    ranked.operator_verification_status,
    ranked.fleet_verification_status
  from ranked
  where ranked.match_rank is not null
  order by ranked.match_rank, (ranked.active_status = 'active') desc, ranked.seen_at desc nulls last, ranked.id
  limit (select lim from input);
$$;

revoke all on function public.search_urride_operators(text, text, text[], text, integer) from public, anon;
grant execute on function public.search_urride_operators(text, text, text[], text, integer) to authenticated;

-- The country filter runs on every search.
create index if not exists transport_fleets_country_iso_idx on public.transport_fleets (country_iso);

commit;
