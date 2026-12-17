-- KAI label (2026-12-14)
--
-- Anything public that KAI (KAFT Artificial Intelligence) helped write shows a
-- small "KAI" label: Explore posts, Swip captions and UrMall products. The app
-- decides at publish time whether enough KAI text is still in the item
-- (src/Backend/services/ai/kaiLabel.js) and sends ai_assisted = true.
--
-- 1. explore_posts.ai_assisted and marketplace_products.ai_assisted.
-- 2. Once set, the label stays: an update can never turn it off.
-- 3. Posts also carry the flag as media_meta.kai (it travels through the
--    composer and the post resume queue that way). The two are kept in step:
--    media_meta.kai = true sets the column, and a labelled post always keeps
--    media_meta.kai, whatever an edit sends.

alter table public.explore_posts
  add column if not exists ai_assisted boolean not null default false;

alter table public.marketplace_products
  add column if not exists ai_assisted boolean not null default false;

comment on column public.explore_posts.ai_assisted is
  'KAI (KAFT Artificial Intelligence) helped write this post; shown as the KAI label. Never turns off once set.';
comment on column public.marketplace_products.ai_assisted is
  'KAI (KAFT Artificial Intelligence) helped write this product''s name or description; shown as the KAI label. Never turns off once set.';

create or replace function public.kunthai_keep_post_kai_label()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if coalesce(new.media_meta ->> 'kai', '') = 'true' then
    new.ai_assisted := true;
  end if;

  if tg_op = 'UPDATE' and old.ai_assisted then
    new.ai_assisted := true;
  end if;

  new.ai_assisted := coalesce(new.ai_assisted, false);

  if new.ai_assisted
    and jsonb_typeof(coalesce(new.media_meta, '{}'::jsonb)) = 'object'
    and coalesce(new.media_meta ->> 'kai', '') <> 'true' then
    new.media_meta := coalesce(new.media_meta, '{}'::jsonb) || jsonb_build_object('kai', true);
  end if;

  return new;
end;
$$;

-- "zzz" so it runs after the other BEFORE triggers on explore_posts
-- (they fire in name order), and nothing after it can drop the label.
drop trigger if exists explore_posts_zzz_keep_kai_label on public.explore_posts;
create trigger explore_posts_zzz_keep_kai_label
  before insert or update on public.explore_posts
  for each row execute function public.kunthai_keep_post_kai_label();

create or replace function public.kunthai_keep_product_kai_label()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if old.ai_assisted then
    new.ai_assisted := true;
  end if;
  new.ai_assisted := coalesce(new.ai_assisted, false);
  return new;
end;
$$;

drop trigger if exists marketplace_products_zzz_keep_kai_label on public.marketplace_products;
create trigger marketplace_products_zzz_keep_kai_label
  before update on public.marketplace_products
  for each row execute function public.kunthai_keep_product_kai_label();

revoke all on function public.kunthai_keep_post_kai_label() from public, anon, authenticated;
revoke all on function public.kunthai_keep_product_kai_label() from public, anon, authenticated;
