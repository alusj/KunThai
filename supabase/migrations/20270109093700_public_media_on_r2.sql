-- Public photos and videos on Cloudflare R2 (2026-12-29).
--
-- Explore, UrMall and UrRide public media moves from Supabase Storage to R2,
-- served from https://media.kunthai.app/<bucket>/<path>. Four database checks
-- only accepted Supabase addresses; from here they accept both, so the move
-- can happen file by file and be undone. Run BEFORE switching uploads to R2.
-- If the media address is not media.kunthai.app, change it in
-- public.kt_public_media_bases() below before running.
--
-- Undo: docs/r2-media/rollback.sql (puts the four checks back as they were).

create or replace function public.kt_public_media_bases()
returns text[]
language sql
immutable
set search_path = public, pg_temp
as $$
  select array[
    'https://gwiqnoymozmvzhfjvysy.supabase.co/storage/v1/object/public/',
    'https://media.kunthai.app/'
  ]
$$;

-- Whether `p_url` is a file in public bucket `p_bucket` (and, when given, in
-- `p_owner`'s own folder), on Supabase or on R2.
create or replace function public.kt_is_public_media_url(p_url text, p_bucket text, p_owner uuid default null)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select coalesce(p_url, '') <> ''
    and position('..' in p_url) = 0
    and exists (
      select 1
      from unnest(public.kt_public_media_bases()) as base
      where left(p_url, length(base || p_bucket || '/' || coalesce(p_owner::text || '/', '')))
        = base || p_bucket || '/' || coalesce(p_owner::text || '/', '')
    )
$$;

grant execute on function public.kt_public_media_bases() to anon, authenticated, service_role;
grant execute on function public.kt_is_public_media_url(text, text, uuid) to anon, authenticated, service_role;

-- 1-2. UrRide company and operator pictures.
alter table public.transport_operators drop constraint if exists transport_operators_public_cover_url_ours;
alter table public.transport_operators add constraint transport_operators_public_cover_url_ours
  check (public_cover_url is null or public.kt_is_public_media_url(public_cover_url, 'transport-public-media'));

alter table public.transport_companies drop constraint if exists transport_companies_picture_urls_ours;
alter table public.transport_companies add constraint transport_companies_picture_urls_ours
  check (
    (logo_url is null or public.kt_is_public_media_url(logo_url, 'transport-public-media'))
    and (cover_url is null or public.kt_is_public_media_url(cover_url, 'transport-public-media'))
  );

-- 3-4. The product request photo check and the photo report check. Each
-- function is rewritten from its live definition with only that one check
-- changed, and the migration stops if the live text is not what was reviewed.
do $migration$
declare
  definition text;
  old_check text := $old$position(('/storage/v1/object/public/marketplace-business-media/' || v_me::text || '/') in v_photo) = 0$old$;
  new_check text := $new$not public.kt_is_public_media_url(v_photo, 'marketplace-business-media', v_me)$new$;
begin
  definition := pg_get_functiondef('public.urmall_product_request_create(text, text, text, text, double precision, double precision, text, text, uuid)'::regprocedure);
  if position(old_check in definition) = 0 then
    raise exception 'urmall_product_request_create changed since this migration was written; review it first';
  end if;
  execute replace(definition, old_check, new_check);

  old_check := $old$if new.target_id !~ '^https://[^ ]+/storage/v1/object/public/' then$old$;
  new_check := $new$if new.target_id !~ '^https://[^ ]+/storage/v1/object/public/'
       and not (
         public.kt_is_public_media_url(new.target_id, 'explore-media')
         or public.kt_is_public_media_url(new.target_id, 'marketplace-business-media')
         or public.kt_is_public_media_url(new.target_id, 'transport-public-media')
       ) then$new$;
  definition := pg_get_functiondef('public.stamp_message_media_report()'::regprocedure);
  if position(old_check in definition) = 0 then
    raise exception 'stamp_message_media_report changed since this migration was written; review it first';
  end if;
  execute replace(definition, old_check, new_check);
end
$migration$;
