-- Undo supabase/migrations/20270109093700_public_media_on_r2.sql.
-- Run only after every stored address points at Supabase again
-- (scripts/r2-media/rewrite-addresses.mjs --to supabase), or the checks below
-- will refuse rows that still hold R2 addresses.

alter table public.transport_operators drop constraint if exists transport_operators_public_cover_url_ours;
alter table public.transport_operators add constraint transport_operators_public_cover_url_ours
  check (public_cover_url is null or public_cover_url ~ '^https://gwiqnoymozmvzhfjvysy\.supabase\.co/storage/v1/object/public/transport-public-media/');

alter table public.transport_companies drop constraint if exists transport_companies_picture_urls_ours;
alter table public.transport_companies add constraint transport_companies_picture_urls_ours
  check (
    (logo_url is null or logo_url ~ '^https://gwiqnoymozmvzhfjvysy\.supabase\.co/storage/v1/object/public/transport-public-media/')
    and (cover_url is null or cover_url ~ '^https://gwiqnoymozmvzhfjvysy\.supabase\.co/storage/v1/object/public/transport-public-media/')
  );

do $rollback$
declare
  definition text;
  r2_check text := $new$not public.kt_is_public_media_url(v_photo, 'marketplace-business-media', v_me)$new$;
  supabase_check text := $old$position(('/storage/v1/object/public/marketplace-business-media/' || v_me::text || '/') in v_photo) = 0$old$;
begin
  definition := pg_get_functiondef('public.urmall_product_request_create(text, text, text, text, double precision, double precision, text, text, uuid)'::regprocedure);
  if position(r2_check in definition) > 0 then execute replace(definition, r2_check, supabase_check); end if;

  r2_check := $new$if new.target_id !~ '^https://[^ ]+/storage/v1/object/public/'
       and not (
         public.kt_is_public_media_url(new.target_id, 'explore-media')
         or public.kt_is_public_media_url(new.target_id, 'marketplace-business-media')
         or public.kt_is_public_media_url(new.target_id, 'transport-public-media')
       ) then$new$;
  supabase_check := $old$if new.target_id !~ '^https://[^ ]+/storage/v1/object/public/' then$old$;
  definition := pg_get_functiondef('public.stamp_message_media_report()'::regprocedure);
  if position(r2_check in definition) > 0 then execute replace(definition, r2_check, supabase_check); end if;
end
$rollback$;

drop function if exists public.kt_is_public_media_url(text, text, uuid);
drop function if exists public.kt_public_media_bases();
