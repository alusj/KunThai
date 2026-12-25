-- UrRide profile pictures: a cover for drivers, a logo and a cover for
-- companies. Tapping a picture shows it full screen for everyone; its owner
-- changes it there (src/components/shared/useProfilePictures.jsx). The driver's
-- photo already has its column (public_selfie_url).
--
-- Who may write these columns is decided by the row rules already on the three
-- tables. Until this file is applied the app only shows what exists and does
-- not offer the new pictures. Safe to run more than once.

alter table public.transport_operators
  add column if not exists public_cover_url text;

alter table public.transport_fleets
  add column if not exists public_operator_cover_url text;

alter table public.transport_companies
  add column if not exists logo_url text,
  add column if not exists cover_url text;

-- Only pictures kept in KunThai's own public storage, never another site's
-- address (it would tell that site who opens the profile).
alter table public.transport_operators
  drop constraint if exists transport_operators_public_cover_url_ours;
alter table public.transport_operators
  add constraint transport_operators_public_cover_url_ours
  check (public_cover_url is null or public_cover_url ~ '^https://gwiqnoymozmvzhfjvysy\.supabase\.co/storage/v1/object/public/transport-public-media/');

alter table public.transport_companies
  drop constraint if exists transport_companies_picture_urls_ours;
alter table public.transport_companies
  add constraint transport_companies_picture_urls_ours
  check (
    (logo_url is null or logo_url ~ '^https://gwiqnoymozmvzhfjvysy\.supabase\.co/storage/v1/object/public/transport-public-media/')
    and (cover_url is null or cover_url ~ '^https://gwiqnoymozmvzhfjvysy\.supabase\.co/storage/v1/object/public/transport-public-media/')
  );

-- Passengers read a driver's pictures from the vehicle, so the cover is copied
-- there. The copy always comes from the driver's own record, whatever the
-- vehicle was saved with.
create or replace function public.fill_transport_fleet_operator_cover()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.public_operator_cover_url := (
    select operator.public_cover_url
    from public.transport_operators operator
    where operator.id = new.operator_id
  );
  return new;
end;
$$;

revoke all on function public.fill_transport_fleet_operator_cover() from public, anon, authenticated;

drop trigger if exists fill_transport_fleet_operator_cover_trigger on public.transport_fleets;
create trigger fill_transport_fleet_operator_cover_trigger
before insert or update of operator_id, public_operator_cover_url on public.transport_fleets
for each row execute function public.fill_transport_fleet_operator_cover();

create or replace function public.sync_transport_operator_public_selfie()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.transport_fleets
  set
    public_operator_photo_url = new.public_selfie_url,
    public_operator_cover_url = new.public_cover_url,
    updated_at = now()
  where operator_id = new.id;
  return new;
end;
$$;

drop trigger if exists sync_transport_operator_public_selfie_trigger on public.transport_operators;
create trigger sync_transport_operator_public_selfie_trigger
after update of public_selfie_url, public_cover_url on public.transport_operators
for each row execute function public.sync_transport_operator_public_selfie();

-- The public company profile and the company search also return the pictures.
-- Both functions are long and were changed by several migrations, so the lines
-- are added to the version in the database; if that version is not the one
-- expected, everything here stops and nothing is applied.
do $patch$
declare
  definition text;
  anchor constant text := '''company_name'', c.company_name,';
begin
  definition := pg_get_functiondef('public.get_public_transport_company_profile(uuid)'::regprocedure);
  if position('''logo_url'', c.logo_url' in definition) = 0 then
    if (length(definition) - length(replace(definition, anchor, ''))) <> length(anchor) then
      raise exception 'get_public_transport_company_profile is not the expected version';
    end if;
    execute replace(definition, anchor, anchor || ' ''logo_url'', c.logo_url, ''cover_url'', c.cover_url,');
  end if;

  definition := pg_get_functiondef('public.search_public_transport_companies(text, text, integer)'::regprocedure);
  if position('''logo_url'', c.logo_url' in definition) = 0 then
    if (length(definition) - length(replace(definition, anchor, ''))) <> length(anchor) then
      raise exception 'search_public_transport_companies is not the expected version';
    end if;
    execute replace(definition, anchor, anchor || ' ''logo_url'', c.logo_url,');
  end if;
end;
$patch$;

notify pgrst, 'reload schema';
