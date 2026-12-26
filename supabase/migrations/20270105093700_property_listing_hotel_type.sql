-- Previously shared version 20260801130000 with restaurant menu availability.
-- Keep that version for the one-time menu backfill. This forward-only migration
-- is a no-op on databases that already received the hotel fields and constraint.
do $$
declare
  existing_check text;
begin
  select pg_get_constraintdef(oid) into existing_check
  from pg_constraint
  where conrelid = 'public.marketplace_property_listings'::regclass
    and conname = 'marketplace_property_listings_property_type_check';

  if existing_check is null or position('''hotel''' in existing_check) = 0 then
    alter table public.marketplace_property_listings
      drop constraint if exists marketplace_property_listings_property_type_check;
    alter table public.marketplace_property_listings
      add constraint marketplace_property_listings_property_type_check
      check (property_type in ('house', 'apartment', 'land', 'commercial', 'hotel'));
  end if;
  if not exists (select 1 from pg_attribute where attrelid = 'public.marketplace_property_listings'::regclass
      and attname = 'rooms' and not attisdropped) then
    alter table public.marketplace_property_listings
      add column rooms integer not null default 0 check (rooms >= 0);
  end if;
  if not exists (select 1 from pg_attribute where attrelid = 'public.marketplace_property_listings'::regclass
      and attname = 'star_rating' and not attisdropped) then
    alter table public.marketplace_property_listings
      add column star_rating integer check (star_rating is null or star_rating between 1 and 5);
  end if;
end $$;
