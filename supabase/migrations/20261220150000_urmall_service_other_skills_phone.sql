-- Offer a service (UrMall People):
--  * up to 4 trades instead of 3;
--  * "Other skills" carries the skills the person typed (other_skills), shown
--    to customers in place of the words "Other skills";
--  * a contact phone for the profile, kept in its own table so it is not
--    public with the live profile (only the person and People admins read it).

alter table public.service_profiles
  add column if not exists other_skills text not null default '';

alter table public.service_profiles drop constraint if exists service_profiles_other_skills_check;
alter table public.service_profiles
  add constraint service_profiles_other_skills_check check (char_length(other_skills) <= 120);

alter table public.service_profiles drop constraint if exists service_profiles_categories_check;
alter table public.service_profiles
  add constraint service_profiles_categories_check check (cardinality(categories) >= 1 and cardinality(categories) <= 4);

create table if not exists public.service_profile_contacts (
  user_id uuid primary key references public.service_profiles(user_id) on delete cascade,
  phone text not null default '',
  updated_at timestamptz not null default now(),
  constraint service_profile_contacts_phone_check check (
    phone = '' or (char_length(phone) <= 32 and phone ~ '^\+[0-9][0-9 ]{5,30}$')
  )
);

alter table public.service_profile_contacts enable row level security;

drop policy if exists "people read their service contact" on public.service_profile_contacts;
create policy "people read their service contact" on public.service_profile_contacts
  for select using (
    user_id = (select auth.uid())
    or (select public.urmall_people_admin_can('marketplace.view'))
  );

drop policy if exists "people add their service contact" on public.service_profile_contacts;
create policy "people add their service contact" on public.service_profile_contacts
  for insert to authenticated with check (user_id = (select auth.uid()));

drop policy if exists "people edit their service contact" on public.service_profile_contacts;
create policy "people edit their service contact" on public.service_profile_contacts
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "people delete their service contact" on public.service_profile_contacts;
create policy "people delete their service contact" on public.service_profile_contacts
  for delete to authenticated using (user_id = (select auth.uid()));

revoke all on public.service_profile_contacts from anon;
grant select, insert, update, delete on public.service_profile_contacts to authenticated;

-- The nearby list returns the typed skills too.
drop function if exists public.urmall_services_near(double precision, double precision, text, integer);
create function public.urmall_services_near(p_lat double precision, p_lng double precision, p_category text default null::text, p_limit integer default 60)
 returns table(user_id uuid, display_name text, username text, avatar_url text, categories text[], other_skills text, bio text, pricing_type text, rate numeric, currency text, languages text[], available_days text[], portfolio_urls jsonb, area_label text, country_iso text, service_radius_km integer, business_id uuid, business_name text, certified_categories text[], teaches_children boolean, completed_jobs integer, rating_avg numeric, rating_count integer, distance_km double precision)
 language sql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
  select
    profile.user_id,
    coalesce(nullif(person.display_name, ''), person.username, 'KunThai member') as display_name,
    person.username,
    person.avatar_url,
    profile.categories,
    profile.other_skills,
    profile.bio,
    profile.pricing_type,
    profile.rate,
    profile.currency,
    profile.languages,
    profile.available_days,
    profile.portfolio_urls,
    profile.area_label,
    profile.country_iso,
    profile.service_radius_km,
    profile.business_id,
    biz.business_name,
    profile.certified_categories,
    profile.teaches_children,
    profile.completed_jobs,
    profile.rating_avg,
    profile.rating_count,
    public.urmall_distance_km(p_lat, p_lng, profile.latitude, profile.longitude) as distance_km
  from public.service_profiles profile
  left join public.explore_profiles person on person.user_id = profile.user_id
  left join public.marketplace_businesses biz on biz.id = profile.business_id
  where profile.status = 'live'
    and profile.latitude is not null
    and profile.longitude is not null
    and p_lat is not null
    and p_lng is not null
    and not public.urmall_people_account_blocked(profile.user_id)
    and (p_category is null or p_category = '' or p_category = any (profile.categories))
    and public.urmall_distance_km(p_lat, p_lng, profile.latitude, profile.longitude) <= profile.service_radius_km
  order by distance_km asc, profile.rating_avg desc
  limit greatest(1, least(coalesce(p_limit, 60), 200));
$function$;

grant execute on function public.urmall_services_near(double precision, double precision, text, integer) to anon, authenticated, service_role;
