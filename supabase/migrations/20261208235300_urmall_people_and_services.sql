-- UrMall: people selling without a business, and service providers (2026-12-08).
-- Plan: docs/2026-12-08-urmall-people-listings-and-services-plan.md
--
-- Adds, without touching any existing table:
--   1. marketplace_personal_listings  one-off items from a person with no business.
--      Chat only (no cart, orders or stock). 15 days live, then "Still for sale?";
--      no answer in 3 days -> taken down; kept 30 days in the seller's Expired
--      list, then deleted (photos queued for the owner's app to remove).
--   2. service_profiles / service_profile_documents / service_categories
--      a Service profile on a personal account (no business needed). Shown only
--      after an admin approves the ID document.
--   3. service_job_requests / service_reviews  quote -> confirm -> done; a
--      review only for a done job.
--   4. urmall_services_near / urmall_services_area_summary  what is near a buyer,
--      so the app shows the Services tab only where there are enough providers.
--   5. An hourly pg_cron tick for the listing expiry steps.
--   6. The admin side follows the admin roles: marketplace.view to look,
--      marketplace.verify for ID checks, marketplace.moderate for takedowns
--      and reviews. Every admin decision goes to the shared action log
--      (admin_log_action). Accounts the admin suspended, banned or restricted
--      in UrMall can't sell, offer services or take jobs, and their items and
--      profiles are hidden. urmall_admin_people_counts feeds the admin menu
--      badge and the dashboard.
--
-- Apply by hand (see memory: never db push):
--   supabase db query --linked -f supabase/migrations/20261208235300_urmall_people_and_services.sql
--   supabase migration repair --status applied 20261208235300 --linked

-- ---------------------------------------------------------------------------
-- Rules in one place (change here, the app reads them through the RPCs).
-- ---------------------------------------------------------------------------
create or replace function public.urmall_people_rules()
returns jsonb
language sql
immutable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'listing_days', 15,
    'reply_days', 3,
    'keep_expired_days', 30,
    'max_active', 10,
    'max_photos', 6
  );
$$;

-- Every notice here goes through one door that honours the person's UrMall
-- (commerce) push setting, like the other UrMall pushes.
create or replace function public.urmall_people_push(
  p_user uuid, p_title text, p_body text, p_route text, p_kind text, p_dedupe text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_user is null or not public.push_recipient_allows(p_user, 'commerce', null, null, null) then
    return;
  end if;
  insert into public.push_outbox (user_id, title, body, route, kind, dedupe_key)
  values (p_user, p_title, p_body, p_route, p_kind, p_dedupe)
  on conflict (dedupe_key) do nothing;
end;
$$;

revoke all on function public.urmall_people_push(uuid, text, text, text, text, text) from public, anon, authenticated;

-- A person may sell or offer a service only from a confirmed, non-guest account.
create or replace function public.urmall_account_is_confirmed(p_user uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public, auth, pg_temp
as $$
  select exists (
    select 1 from auth.users u
    where u.id = p_user
      and coalesce(u.is_anonymous, false) = false
      and (u.email_confirmed_at is not null or u.phone_confirmed_at is not null)
  );
$$;

-- Staff rights follow the admin roles (admin_has_permission, UrMall sector):
-- marketplace.view to look, marketplace.verify for ID checks,
-- marketplace.moderate for takedowns and reviews.
create or replace function public.urmall_people_admin_can(p_permission text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p_permission in ('marketplace.view', 'marketplace.verify', 'marketplace.moderate')
    and public.admin_has_permission(p_permission, 'marketplace');
$$;

-- What the admin set on the account (platform_account_controls): suspended or
-- banned stops everything; restricted stops UrMall when it covers 'all' or
-- 'marketplace'. The same rule the app uses for its restriction notice.
create or replace function public.urmall_people_account_blocked(p_user uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p_user is not null and exists (
    select 1 from public.platform_account_controls control
    where control.user_id = p_user
      and (control.expires_at is null or control.expires_at > now())
      and (
        control.status in ('suspended', 'banned')
        or (control.status = 'restricted' and control.restricted_sectors && array['all', 'marketplace']::text[])
      )
  );
$$;

-- Both are used inside the read rules below, so every caller may run them.
grant execute on function public.urmall_people_admin_can(text) to anon, authenticated;
grant execute on function public.urmall_people_account_blocked(uuid) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. Personal listings
-- ---------------------------------------------------------------------------
create table if not exists public.marketplace_personal_listings (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 3 and 80),
  description text not null default '' check (char_length(description) <= 1500),
  category text not null default 'other' check (char_length(category) between 1 and 40),
  condition text not null default 'used' check (condition in ('new', 'like_new', 'used')),
  price numeric not null check (price >= 0 and price < 1000000000000),
  currency text not null default '' check (char_length(currency) <= 8),
  negotiable boolean not null default false,
  image_urls jsonb not null default '[]'::jsonb
    check (jsonb_typeof(image_urls) = 'array' and jsonb_array_length(image_urls) between 1 and 6),
  location_label text not null default '' check (char_length(location_label) <= 120),
  latitude double precision check (latitude is null or latitude between -90 and 90),
  longitude double precision check (longitude is null or longitude between -180 and 180),
  country_iso text not null default '' check (char_length(country_iso) <= 3),
  status text not null default 'active'
    check (status in ('active', 'awaiting_reply', 'expired', 'sold', 'removed')),
  published_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '15 days',
  check_sent_at timestamptz,
  expired_at timestamptz,
  sold_at timestamptz,
  sold_on_kunthai boolean,
  removed_reason text not null default '',
  purge_after timestamptz,
  views integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists marketplace_personal_listings_feed_idx
  on public.marketplace_personal_listings (country_iso, published_at desc)
  where status in ('active', 'awaiting_reply');
create index if not exists marketplace_personal_listings_seller_idx
  on public.marketplace_personal_listings (seller_id, status);
create index if not exists marketplace_personal_listings_due_idx
  on public.marketplace_personal_listings (status, expires_at);
create index if not exists marketplace_personal_listings_title_trgm_idx
  on public.marketplace_personal_listings using gin (title gin_trgm_ops);

-- Set while one of the RPCs below changes a listing's state, so the guard
-- trigger lets that change through.
create or replace function public.urmall_people_rpc_active()
returns boolean
language sql
stable
set search_path = public, pg_temp
as $$
  select coalesce(current_setting('kunthai.people_rpc', true), '') = 'on';
$$;

create or replace function public.urmall_personal_listing_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_rules jsonb := public.urmall_people_rules();
  v_active integer;
begin
  if tg_op = 'INSERT' then
    if public.urmall_people_rpc_active() then
      return new;
    end if;
    new.seller_id := coalesce(auth.uid(), new.seller_id);
    if auth.uid() is null or new.seller_id <> auth.uid() then
      raise exception 'KT_PEOPLE_LISTING_OWNER' using errcode = '42501';
    end if;
    if not public.urmall_account_is_confirmed(new.seller_id) then
      raise exception 'KT_PEOPLE_ACCOUNT_UNCONFIRMED' using errcode = '42501';
    end if;
    if public.urmall_people_account_blocked(new.seller_id) then
      raise exception 'KT_PEOPLE_ACCOUNT_BLOCKED' using errcode = '42501';
    end if;
    select count(*) into v_active
    from public.marketplace_personal_listings
    where seller_id = new.seller_id and status in ('active', 'awaiting_reply');
    if v_active >= (v_rules ->> 'max_active')::integer then
      raise exception 'KT_PEOPLE_LISTING_LIMIT' using errcode = 'P0001';
    end if;
    new.title := btrim(new.title);
    new.status := 'active';
    new.published_at := now();
    new.expires_at := now() + make_interval(days => (v_rules ->> 'listing_days')::integer);
    new.check_sent_at := null;
    new.expired_at := null;
    new.sold_at := null;
    new.sold_on_kunthai := null;
    new.removed_reason := '';
    new.purge_after := null;
    new.views := 0;
    new.created_at := now();
    new.updated_at := now();
    return new;
  end if;

  -- UPDATE (admins change listings only through the logged RPCs below)
  new.updated_at := now();
  if public.urmall_people_rpc_active() then
    return new;
  end if;
  if old.status = 'removed' then
    raise exception 'KT_PEOPLE_LISTING_REMOVED' using errcode = '42501';
  end if;
  if public.urmall_people_account_blocked(old.seller_id) then
    raise exception 'KT_PEOPLE_ACCOUNT_BLOCKED' using errcode = '42501';
  end if;
  -- The owner edits the item itself; its state only changes through the RPCs.
  new.seller_id := old.seller_id;
  new.status := old.status;
  new.published_at := old.published_at;
  new.expires_at := old.expires_at;
  new.check_sent_at := old.check_sent_at;
  new.expired_at := old.expired_at;
  new.sold_at := old.sold_at;
  new.sold_on_kunthai := old.sold_on_kunthai;
  new.removed_reason := old.removed_reason;
  new.purge_after := old.purge_after;
  new.views := old.views;
  new.created_at := old.created_at;
  new.title := btrim(new.title);
  return new;
end;
$$;

drop trigger if exists marketplace_personal_listings_guard on public.marketplace_personal_listings;
create trigger marketplace_personal_listings_guard
  before insert or update on public.marketplace_personal_listings
  for each row execute function public.urmall_personal_listing_guard();

alter table public.marketplace_personal_listings enable row level security;

drop policy if exists "people listings are public while live" on public.marketplace_personal_listings;
create policy "people listings are public while live" on public.marketplace_personal_listings
  for select
  using (
    (status in ('active', 'awaiting_reply') and not public.urmall_people_account_blocked(seller_id))
    or seller_id = auth.uid()
    or (select public.urmall_people_admin_can('marketplace.view'))
  );

drop policy if exists "people add their own listings" on public.marketplace_personal_listings;
create policy "people add their own listings" on public.marketplace_personal_listings
  for insert to authenticated
  with check (seller_id = auth.uid());

drop policy if exists "people edit their own listings" on public.marketplace_personal_listings;
create policy "people edit their own listings" on public.marketplace_personal_listings
  for update to authenticated
  using (seller_id = auth.uid())
  with check (seller_id = auth.uid());

drop policy if exists "people delete their own listings" on public.marketplace_personal_listings;
create policy "people delete their own listings" on public.marketplace_personal_listings
  for delete to authenticated
  using (seller_id = auth.uid());

grant select on public.marketplace_personal_listings to anon, authenticated;
grant insert, update, delete on public.marketplace_personal_listings to authenticated;

-- Reports from buyers.
create table if not exists public.marketplace_personal_listing_reports (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.marketplace_personal_listings(id) on delete cascade,
  reporter_id uuid not null references auth.users(id) on delete cascade,
  reason text not null check (reason in ('scam', 'prohibited', 'wrong_info', 'offensive', 'other')),
  details text not null default '' check (char_length(details) <= 500),
  status text not null default 'open' check (status in ('open', 'closed')),
  created_at timestamptz not null default now(),
  unique (listing_id, reporter_id)
);

alter table public.marketplace_personal_listing_reports enable row level security;

drop policy if exists "people report listings" on public.marketplace_personal_listing_reports;
create policy "people report listings" on public.marketplace_personal_listing_reports
  for insert to authenticated
  with check (
    reporter_id = auth.uid()
    and not exists (
      select 1 from public.marketplace_personal_listings listing
      where listing.id = listing_id and listing.seller_id = auth.uid()
    )
  );

drop policy if exists "reporters and admins read reports" on public.marketplace_personal_listing_reports;
create policy "reporters and admins read reports" on public.marketplace_personal_listing_reports
  for select to authenticated
  using (reporter_id = auth.uid() or (select public.urmall_people_admin_can('marketplace.view')));

-- Reports are closed only by the logged admin RPCs (remove / keep).
grant select, insert on public.marketplace_personal_listing_reports to authenticated;

-- Photos of a listing the tick deleted. The owner's app removes the files
-- (only the owner may delete in their own storage folder), then the row.
create table if not exists public.marketplace_media_cleanup_queue (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  bucket text not null default 'marketplace-business-media',
  url text not null,
  created_at timestamptz not null default now()
);

create index if not exists marketplace_media_cleanup_queue_owner_idx
  on public.marketplace_media_cleanup_queue (owner_id);

alter table public.marketplace_media_cleanup_queue enable row level security;

drop policy if exists "owners read their cleanup queue" on public.marketplace_media_cleanup_queue;
create policy "owners read their cleanup queue" on public.marketplace_media_cleanup_queue
  for select to authenticated using (owner_id = auth.uid());

drop policy if exists "owners clear their cleanup queue" on public.marketplace_media_cleanup_queue;
create policy "owners clear their cleanup queue" on public.marketplace_media_cleanup_queue
  for delete to authenticated using (owner_id = auth.uid());

grant select, delete on public.marketplace_media_cleanup_queue to authenticated;

-- "Still for sale?" answer: 'available' renews for 15 days, 'sold' closes it.
create or replace function public.urmall_people_listing_answer(
  p_listing uuid,
  p_answer text,
  p_sold_on_kunthai boolean default null
)
returns public.marketplace_personal_listings
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_rules jsonb := public.urmall_people_rules();
  v_row public.marketplace_personal_listings;
begin
  select * into v_row from public.marketplace_personal_listings where id = p_listing for update;
  if v_row.id is null or v_row.seller_id <> auth.uid() then
    raise exception 'KT_PEOPLE_LISTING_OWNER' using errcode = '42501';
  end if;
  if v_row.status not in ('active', 'awaiting_reply') then
    raise exception 'KT_PEOPLE_LISTING_STATE' using errcode = 'P0001';
  end if;
  if p_answer = 'available' and public.urmall_people_account_blocked(v_row.seller_id) then
    raise exception 'KT_PEOPLE_ACCOUNT_BLOCKED' using errcode = '42501';
  end if;

  perform set_config('kunthai.people_rpc', 'on', true);
  if p_answer = 'available' then
    update public.marketplace_personal_listings
    set status = 'active',
        expires_at = now() + make_interval(days => (v_rules ->> 'listing_days')::integer),
        check_sent_at = null
    where id = p_listing
    returning * into v_row;
  elsif p_answer = 'sold' then
    update public.marketplace_personal_listings
    set status = 'sold',
        sold_at = now(),
        sold_on_kunthai = p_sold_on_kunthai,
        check_sent_at = null,
        purge_after = now() + make_interval(days => (v_rules ->> 'keep_expired_days')::integer)
    where id = p_listing
    returning * into v_row;
  else
    raise exception 'KT_PEOPLE_LISTING_ANSWER' using errcode = '22023';
  end if;
  perform set_config('kunthai.people_rpc', 'off', true);
  return v_row;
end;
$$;

-- "Did you sell it on KunThai?" asked after Sold.
create or replace function public.urmall_people_listing_sold_here(p_listing uuid, p_sold_on_kunthai boolean)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform set_config('kunthai.people_rpc', 'on', true);
  update public.marketplace_personal_listings
  set sold_on_kunthai = p_sold_on_kunthai
  where id = p_listing and seller_id = auth.uid() and status = 'sold';
  perform set_config('kunthai.people_rpc', 'off', true);
end;
$$;

-- One tap relist from Expired or Sold: back to Active for 15 days.
create or replace function public.urmall_people_listing_relist(p_listing uuid)
returns public.marketplace_personal_listings
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_rules jsonb := public.urmall_people_rules();
  v_row public.marketplace_personal_listings;
  v_active integer;
begin
  select * into v_row from public.marketplace_personal_listings where id = p_listing for update;
  if v_row.id is null or v_row.seller_id <> auth.uid() then
    raise exception 'KT_PEOPLE_LISTING_OWNER' using errcode = '42501';
  end if;
  if v_row.status not in ('expired', 'sold') then
    raise exception 'KT_PEOPLE_LISTING_STATE' using errcode = 'P0001';
  end if;
  if public.urmall_people_account_blocked(v_row.seller_id) then
    raise exception 'KT_PEOPLE_ACCOUNT_BLOCKED' using errcode = '42501';
  end if;
  select count(*) into v_active
  from public.marketplace_personal_listings
  where seller_id = v_row.seller_id and status in ('active', 'awaiting_reply');
  if v_active >= (v_rules ->> 'max_active')::integer then
    raise exception 'KT_PEOPLE_LISTING_LIMIT' using errcode = 'P0001';
  end if;

  perform set_config('kunthai.people_rpc', 'on', true);
  update public.marketplace_personal_listings
  set status = 'active',
      published_at = now(),
      expires_at = now() + make_interval(days => (v_rules ->> 'listing_days')::integer),
      check_sent_at = null,
      expired_at = null,
      sold_at = null,
      sold_on_kunthai = null,
      purge_after = null
  where id = p_listing
  returning * into v_row;
  perform set_config('kunthai.people_rpc', 'off', true);
  return v_row;
end;
$$;

-- One organic view (never the seller's own).
create or replace function public.urmall_people_listing_view(p_listing uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform set_config('kunthai.people_rpc', 'on', true);
  update public.marketplace_personal_listings
  set views = views + 1
  where id = p_listing
    and status in ('active', 'awaiting_reply')
    and seller_id is distinct from auth.uid();
  perform set_config('kunthai.people_rpc', 'off', true);
end;
$$;

-- Staff with marketplace.moderate take a listing down, with a reason the
-- seller sees. Its open reports close; the decision is in the action log.
create or replace function public.urmall_admin_remove_people_listing(p_listing uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_before public.marketplace_personal_listings;
  v_row public.marketplace_personal_listings;
  v_reason text := left(coalesce(btrim(p_reason), ''), 300);
  v_closed integer;
begin
  if not public.urmall_people_admin_can('marketplace.moderate') then
    raise exception 'KT_ADMIN_ONLY' using errcode = '42501';
  end if;
  if v_reason = '' then
    raise exception 'KT_ADMIN_REASON' using errcode = '22023';
  end if;
  select * into v_before from public.marketplace_personal_listings where id = p_listing for update;
  if v_before.id is null or v_before.status = 'removed' then
    return;
  end if;

  perform set_config('kunthai.people_rpc', 'on', true);
  update public.marketplace_personal_listings
  set status = 'removed',
      removed_reason = v_reason,
      check_sent_at = null,
      purge_after = now() + interval '30 days'
  where id = p_listing
  returning * into v_row;
  perform set_config('kunthai.people_rpc', 'off', true);

  update public.marketplace_personal_listing_reports
  set status = 'closed'
  where listing_id = p_listing and status = 'open';
  get diagnostics v_closed = row_count;

  perform public.admin_log_action(
    'marketplace.people_listing_removed', 'marketplace', 'people_listing', p_listing, null, v_reason,
    jsonb_build_object('status', v_before.status),
    jsonb_build_object('status', v_row.status),
    jsonb_build_object('label', v_row.title, 'sellerId', v_row.seller_id, 'reportsClosed', v_closed)
  );
  perform public.urmall_people_push(
    v_row.seller_id,
    'UrMall',
    public.push_short_text('Your listing "' || v_row.title || '" was removed: ' || v_reason, 180),
    'urmall:my-listings:' || v_row.id::text,
    'urmall_people',
    'urmall_people_removed:' || v_row.id::text
  );
end;
$$;

-- The reports were wrong: the listing stays and its open reports close.
-- The seller isn't told; the decision is in the action log.
create or replace function public.urmall_admin_keep_people_listing(p_listing uuid, p_note text default '')
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_closed integer;
  v_title text;
begin
  if not public.urmall_people_admin_can('marketplace.moderate') then
    raise exception 'KT_ADMIN_ONLY' using errcode = '42501';
  end if;
  update public.marketplace_personal_listing_reports
  set status = 'closed'
  where listing_id = p_listing and status = 'open';
  get diagnostics v_closed = row_count;
  if v_closed > 0 then
    select title into v_title from public.marketplace_personal_listings where id = p_listing;
    perform public.admin_log_action(
      'marketplace.people_reports_dismissed', 'marketplace', 'people_listing', p_listing, null,
      left(coalesce(btrim(p_note), ''), 300), null, null,
      jsonb_build_object('label', coalesce(v_title, ''), 'reportsClosed', v_closed)
    );
  end if;
  return v_closed;
end;
$$;

-- Hourly: ask, take down, then delete.
create or replace function public.kunthai_urmall_people_tick()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_rules jsonb := public.urmall_people_rules();
  v_row record;
begin
  perform set_config('kunthai.people_rpc', 'on', true);

  -- Day 15: "Is your item still for sale?"
  for v_row in
    update public.marketplace_personal_listings
    set status = 'awaiting_reply', check_sent_at = now()
    where status = 'active' and expires_at <= now()
    returning id, seller_id, title
  loop
    perform public.urmall_people_push(
      v_row.seller_id,
      'UrMall',
      public.push_short_text('Is your "' || v_row.title || '" still for sale? Tap to answer.', 180),
      'urmall:my-listings:' || v_row.id::text,
      'urmall_people',
      'urmall_people_check:' || v_row.id::text || ':' || to_char(now(), 'YYYYMMDD')
    );
  end loop;

  -- No answer in 3 days: taken down, kept 30 days for a one-tap relist.
  for v_row in
    update public.marketplace_personal_listings
    set status = 'expired',
        expired_at = now(),
        check_sent_at = null,
        purge_after = now() + make_interval(days => (v_rules ->> 'keep_expired_days')::integer)
    where status = 'awaiting_reply'
      and check_sent_at <= now() - make_interval(days => (v_rules ->> 'reply_days')::integer)
    returning id, seller_id, title
  loop
    perform public.urmall_people_push(
      v_row.seller_id,
      'UrMall',
      public.push_short_text('We''ve taken down your "' || v_row.title || '" because we didn''t hear back. Tap to relist.', 180),
      'urmall:my-listings:' || v_row.id::text,
      'urmall_people',
      'urmall_people_expired:' || v_row.id::text || ':' || to_char(now(), 'YYYYMMDD')
    );
  end loop;

  -- 30 days later: delete; the owner's app removes the photo files.
  insert into public.marketplace_media_cleanup_queue (owner_id, url)
  select listing.seller_id, photo.url
  from public.marketplace_personal_listings listing
  cross join lateral jsonb_array_elements_text(listing.image_urls) as photo(url)
  where listing.status in ('expired', 'sold', 'removed')
    and listing.purge_after is not null
    and listing.purge_after <= now();

  delete from public.marketplace_personal_listings
  where status in ('expired', 'sold', 'removed')
    and purge_after is not null
    and purge_after <= now();

  perform set_config('kunthai.people_rpc', 'off', true);
end;
$$;

revoke all on function public.kunthai_urmall_people_tick() from public, anon, authenticated;
revoke all on function public.urmall_admin_remove_people_listing(uuid, text) from public, anon;
revoke all on function public.urmall_admin_keep_people_listing(uuid, text) from public, anon;
grant execute on function public.urmall_people_rules() to anon, authenticated;
grant execute on function public.urmall_people_listing_answer(uuid, text, boolean) to authenticated;
grant execute on function public.urmall_people_listing_sold_here(uuid, boolean) to authenticated;
grant execute on function public.urmall_people_listing_relist(uuid) to authenticated;
grant execute on function public.urmall_people_listing_view(uuid) to anon, authenticated;
grant execute on function public.urmall_admin_remove_people_listing(uuid, text) to authenticated;
grant execute on function public.urmall_admin_keep_people_listing(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Service providers
-- ---------------------------------------------------------------------------
create table if not exists public.service_categories (
  key text primary key check (key ~ '^[a-z_]{2,40}$'),
  icon text not null default 'Wrench',
  requires_certificate boolean not null default false,
  involves_children boolean not null default false,
  sort integer not null default 100,
  active boolean not null default true
);

insert into public.service_categories (key, icon, requires_certificate, involves_children, sort) values
  ('carpentry', 'Hammer', false, false, 10),
  ('plumbing', 'Droplets', false, false, 20),
  ('electrical', 'Zap', true, false, 30),
  ('painting', 'PaintRoller', false, false, 40),
  ('building', 'BrickWall', false, false, 50),
  ('welding', 'Flame', false, false, 60),
  ('auto_repair', 'Car', false, false, 70),
  ('cooling', 'Snowflake', true, false, 80),
  ('device_repair', 'Smartphone', false, false, 90),
  ('cleaning', 'Sparkles', false, false, 100),
  ('moving', 'Truck', false, false, 110),
  ('tailoring', 'Scissors', false, false, 120),
  ('hair_beauty', 'Brush', false, false, 130),
  ('tutoring', 'GraduationCap', false, true, 140),
  ('photography', 'Camera', false, false, 150),
  ('gardening', 'Leaf', false, false, 160),
  ('other_skill', 'Wrench', false, false, 999)
on conflict (key) do nothing;

alter table public.service_categories enable row level security;
drop policy if exists "service categories are public" on public.service_categories;
create policy "service categories are public" on public.service_categories for select using (true);
drop policy if exists "admins manage service categories" on public.service_categories;
create policy "admins manage service categories" on public.service_categories
  for all to authenticated
  using ((select public.urmall_people_admin_can('marketplace.moderate')))
  with check ((select public.urmall_people_admin_can('marketplace.moderate')));
grant select on public.service_categories to anon, authenticated;
grant insert, update, delete on public.service_categories to authenticated;

create table if not exists public.service_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  categories text[] not null check (cardinality(categories) between 1 and 3),
  bio text not null default '' check (char_length(bio) <= 600),
  pricing_type text not null default 'quote' check (pricing_type in ('hourly', 'fixed', 'quote')),
  rate numeric check (rate is null or (rate >= 0 and rate < 1000000000000)),
  currency text not null default '' check (char_length(currency) <= 8),
  languages text[] not null default '{}'::text[],
  available_days text[] not null default '{mon,tue,wed,thu,fri,sat}'::text[]
    check (available_days <@ '{mon,tue,wed,thu,fri,sat,sun}'::text[]),
  portfolio_urls jsonb not null default '[]'::jsonb
    check (jsonb_typeof(portfolio_urls) = 'array' and jsonb_array_length(portfolio_urls) <= 8),
  area_label text not null default '' check (char_length(area_label) <= 120),
  latitude double precision check (latitude is null or latitude between -90 and 90),
  longitude double precision check (longitude is null or longitude between -180 and 180),
  country_iso text not null default '' check (char_length(country_iso) <= 3),
  service_radius_km integer not null default 15 check (service_radius_km between 1 and 100),
  business_id uuid references public.marketplace_businesses(id) on delete set null,
  status text not null default 'draft'
    check (status in ('draft', 'pending_review', 'live', 'paused', 'rejected')),
  review_note text not null default '',
  certified_categories text[] not null default '{}'::text[],
  teaches_children boolean not null default false,
  completed_jobs integer not null default 0,
  rating_avg numeric(3, 2) not null default 0,
  rating_count integer not null default 0,
  submitted_at timestamptz,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists service_profiles_live_idx
  on public.service_profiles (country_iso, status) where status = 'live';
create index if not exists service_profiles_categories_idx
  on public.service_profiles using gin (categories);

create table if not exists public.service_profile_documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('id', 'certificate')),
  category_key text references public.service_categories(key) on delete set null,
  storage_bucket text not null,
  storage_path text not null,
  file_name text not null default '',
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  note text not null default '',
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);

create index if not exists service_profile_documents_user_idx
  on public.service_profile_documents (user_id, kind, status);

create or replace function public.urmall_service_profile_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_known integer;
begin
  new.updated_at := now();
  -- Admins change profiles only through the logged review RPC below.
  if public.urmall_people_rpc_active() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if auth.uid() is null or new.user_id <> auth.uid() then
      raise exception 'KT_SERVICE_PROFILE_OWNER' using errcode = '42501';
    end if;
    if not public.urmall_account_is_confirmed(new.user_id) then
      raise exception 'KT_PEOPLE_ACCOUNT_UNCONFIRMED' using errcode = '42501';
    end if;
    if public.urmall_people_account_blocked(new.user_id) then
      raise exception 'KT_PEOPLE_ACCOUNT_BLOCKED' using errcode = '42501';
    end if;
    new.status := case when new.status = 'pending_review' then 'pending_review' else 'draft' end;
    new.review_note := '';
    new.certified_categories := '{}'::text[];
    new.completed_jobs := 0;
    new.rating_avg := 0;
    new.rating_count := 0;
    new.approved_at := null;
    new.created_at := now();
  else
    -- A blocked account may still pause its profile (or delete it), nothing else.
    if public.urmall_people_account_blocked(old.user_id)
       and not (new.status = 'paused' and old.status in ('live', 'paused')) then
      raise exception 'KT_PEOPLE_ACCOUNT_BLOCKED' using errcode = '42501';
    end if;
    new.user_id := old.user_id;
    new.review_note := old.review_note;
    new.certified_categories := old.certified_categories;
    new.completed_jobs := old.completed_jobs;
    new.rating_avg := old.rating_avg;
    new.rating_count := old.rating_count;
    new.approved_at := old.approved_at;
    new.created_at := old.created_at;
    -- The owner may: send for review (draft / rejected -> pending_review),
    -- pause and resume a live profile. Everything else stays as it was.
    if new.status is distinct from old.status and not (
      (old.status in ('draft', 'rejected') and new.status = 'pending_review')
      or (old.status = 'live' and new.status = 'paused')
      or (old.status = 'paused' and new.status = 'live')
    ) then
      new.status := old.status;
    end if;
  end if;

  select count(*) into v_known from public.service_categories
  where key = any (new.categories) and active;
  if v_known <> cardinality(new.categories) then
    raise exception 'KT_SERVICE_CATEGORY' using errcode = '22023';
  end if;

  if new.status = 'pending_review' and (tg_op = 'INSERT' or old.status <> 'pending_review') then
    if new.latitude is null or new.longitude is null then
      raise exception 'KT_SERVICE_AREA_REQUIRED' using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.service_profile_documents doc
      where doc.user_id = new.user_id and doc.kind = 'id' and doc.status in ('pending', 'approved')
    ) then
      raise exception 'KT_SERVICE_ID_REQUIRED' using errcode = '22023';
    end if;
    new.submitted_at := now();
  end if;

  -- "Teaches children" only after a certificate for such a category was approved.
  if new.teaches_children and not exists (
    select 1 from public.service_categories cat
    where cat.involves_children and cat.key = any (new.certified_categories)
  ) then
    new.teaches_children := false;
  end if;

  if new.business_id is not null and not exists (
    select 1 from public.marketplace_businesses biz
    where biz.id = new.business_id and biz.user_id = new.user_id
  ) then
    raise exception 'KT_SERVICE_BUSINESS_OWNER' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists service_profiles_guard on public.service_profiles;
create trigger service_profiles_guard
  before insert or update on public.service_profiles
  for each row execute function public.urmall_service_profile_guard();

alter table public.service_profiles enable row level security;

drop policy if exists "live service profiles are public" on public.service_profiles;
create policy "live service profiles are public" on public.service_profiles
  for select
  using (
    (status = 'live' and not public.urmall_people_account_blocked(user_id))
    or user_id = auth.uid()
    or (select public.urmall_people_admin_can('marketplace.view'))
  );

drop policy if exists "people create their service profile" on public.service_profiles;
create policy "people create their service profile" on public.service_profiles
  for insert to authenticated with check (user_id = auth.uid());

drop policy if exists "people edit their service profile" on public.service_profiles;
create policy "people edit their service profile" on public.service_profiles
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "people delete their service profile" on public.service_profiles;
create policy "people delete their service profile" on public.service_profiles
  for delete to authenticated using (user_id = auth.uid());

grant select on public.service_profiles to anon, authenticated;
grant insert, update, delete on public.service_profiles to authenticated;

alter table public.service_profile_documents enable row level security;

-- ID photos and certificates: the owner, and staff who verify UrMall sellers.
drop policy if exists "owners and admins read service documents" on public.service_profile_documents;
create policy "owners and admins read service documents" on public.service_profile_documents
  for select to authenticated
  using (user_id = auth.uid() or (select public.urmall_people_admin_can('marketplace.verify')));

drop policy if exists "owners add service documents" on public.service_profile_documents;
create policy "owners add service documents" on public.service_profile_documents
  for insert to authenticated
  with check (user_id = auth.uid() and status = 'pending' and storage_path like auth.uid()::text || '/%');

drop policy if exists "owners remove pending service documents" on public.service_profile_documents;
create policy "owners remove pending service documents" on public.service_profile_documents
  for delete to authenticated using (user_id = auth.uid() and status <> 'approved');

grant select, insert, delete on public.service_profile_documents to authenticated;

-- Staff with marketplace.verify approve (live, with the categories it
-- certifies), update the certified services of an approved profile, or reject.
-- Every decision is in the action log.
create or replace function public.urmall_admin_review_service_provider(
  p_user uuid,
  p_decision text,
  p_note text default '',
  p_certified text[] default '{}'::text[]
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_before public.service_profiles;
  v_profile public.service_profiles;
  v_note text := left(coalesce(btrim(p_note), ''), 400);
  v_was_approved boolean;
  v_certified text[];
  v_action text;
begin
  if not public.urmall_people_admin_can('marketplace.verify') then
    raise exception 'KT_ADMIN_ONLY' using errcode = '42501';
  end if;
  if p_decision not in ('approve', 'reject') then
    raise exception 'KT_SERVICE_DECISION' using errcode = '22023';
  end if;
  select * into v_before from public.service_profiles where user_id = p_user for update;
  if v_before.user_id is null then
    raise exception 'KT_SERVICE_PROFILE_MISSING' using errcode = 'P0002';
  end if;
  v_was_approved := v_before.status in ('live', 'paused');
  v_certified := case
    when p_decision = 'approve' then array(select unnest(coalesce(p_certified, '{}'::text[])) intersect select unnest(v_before.categories))
    else v_before.certified_categories end;
  v_action := case
    when p_decision = 'reject' then 'marketplace.service_provider_rejected'
    when v_was_approved then 'marketplace.service_provider_certified'
    else 'marketplace.service_provider_approved' end;

  perform set_config('kunthai.people_rpc', 'on', true);
  update public.service_profiles
  set status = case
        when p_decision = 'reject' then 'rejected'
        when v_was_approved then v_before.status
        else 'live' end,
      review_note = v_note,
      certified_categories = v_certified,
      -- "Teaches children" stays only with a certified category for children.
      teaches_children = teaches_children and exists (
        select 1 from public.service_categories cat
        where cat.involves_children and cat.key = any (v_certified)
      ),
      approved_at = case when p_decision = 'approve' and not v_was_approved then now() else approved_at end
  where user_id = p_user
  returning * into v_profile;
  perform set_config('kunthai.people_rpc', 'off', true);

  perform public.admin_log_action(
    v_action, 'marketplace', 'service_provider', p_user, null, v_note,
    jsonb_build_object('status', v_before.status, 'certified', to_jsonb(v_before.certified_categories)),
    jsonb_build_object('status', v_profile.status, 'certified', to_jsonb(v_profile.certified_categories)),
    jsonb_build_object(
      'label', coalesce((select coalesce(nullif(person.display_name, ''), person.username) from public.explore_profiles person where person.user_id = p_user), 'Service provider'),
      'categories', to_jsonb(v_profile.categories)
    )
  );

  update public.service_profile_documents
  set status = case
        when p_decision = 'approve' and (kind = 'id' or category_key = any (v_profile.certified_categories)) then 'approved'
        when p_decision = 'reject' then 'rejected'
        else status end,
      reviewed_at = now(),
      note = case when p_decision = 'reject' then left(coalesce(btrim(p_note), ''), 400) else note end
  where user_id = p_user and status = 'pending';

  -- A certified-services update only tells the provider when it changed.
  if v_action = 'marketplace.service_provider_certified'
     and v_profile.certified_categories @> v_before.certified_categories
     and v_profile.certified_categories <@ v_before.certified_categories then
    return;
  end if;
  perform public.urmall_people_push(
    p_user,
    'UrMall',
    case
      when v_action = 'marketplace.service_provider_approved' then 'Your Service profile is live. People near you can now find you.'
      when v_action = 'marketplace.service_provider_certified' then 'Your Certified services on UrMall were updated.'
      else public.push_short_text('Your Service profile needs changes: ' || coalesce(nullif(v_note, ''), 'please check your ID document.'), 180)
    end,
    'urmall:service-profile',
    'urmall_services',
    'urmall_service_review:' || p_user::text || ':' || extract(epoch from now())::bigint::text
  );
end;
$$;

revoke all on function public.urmall_admin_review_service_provider(uuid, text, text, text[]) from public, anon;
grant execute on function public.urmall_admin_review_service_provider(uuid, text, text, text[]) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Job requests and reviews
-- ---------------------------------------------------------------------------
create table if not exists public.service_job_requests (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references auth.users(id) on delete cascade,
  provider_id uuid not null references public.service_profiles(user_id) on delete cascade,
  category text not null references public.service_categories(key),
  description text not null check (char_length(btrim(description)) between 5 and 1000),
  photo_urls jsonb not null default '[]'::jsonb
    check (jsonb_typeof(photo_urls) = 'array' and jsonb_array_length(photo_urls) <= 4),
  preferred_time text not null default '' check (char_length(preferred_time) <= 80),
  area_label text not null default '' check (char_length(area_label) <= 120),
  status text not null default 'requested'
    check (status in ('requested', 'quoted', 'confirmed', 'done', 'cancelled', 'declined')),
  quote_amount numeric check (quote_amount is null or (quote_amount >= 0 and quote_amount < 1000000000000)),
  quote_note text not null default '' check (char_length(quote_note) <= 400),
  currency text not null default '' check (char_length(currency) <= 8),
  done_by uuid,
  quoted_at timestamptz,
  confirmed_at timestamptz,
  completed_at timestamptz,
  closed_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (customer_id <> provider_id)
);

create index if not exists service_job_requests_customer_idx on public.service_job_requests (customer_id, created_at desc);
create index if not exists service_job_requests_provider_idx on public.service_job_requests (provider_id, created_at desc);
-- One open request per customer and provider at a time.
create unique index if not exists service_job_requests_one_open_idx
  on public.service_job_requests (customer_id, provider_id)
  where status in ('requested', 'quoted', 'confirmed');

create or replace function public.urmall_service_job_insert_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_provider public.service_profiles;
begin
  if auth.uid() is null or new.customer_id <> auth.uid() then
    raise exception 'KT_SERVICE_JOB_OWNER' using errcode = '42501';
  end if;
  if not public.urmall_account_is_confirmed(new.customer_id) then
    raise exception 'KT_PEOPLE_ACCOUNT_UNCONFIRMED' using errcode = '42501';
  end if;
  if public.urmall_people_account_blocked(new.customer_id) then
    raise exception 'KT_PEOPLE_ACCOUNT_BLOCKED' using errcode = '42501';
  end if;
  select * into v_provider from public.service_profiles where user_id = new.provider_id;
  if v_provider.user_id is null or v_provider.status <> 'live' or public.urmall_people_account_blocked(v_provider.user_id) then
    raise exception 'KT_SERVICE_PROVIDER_UNAVAILABLE' using errcode = 'P0001';
  end if;
  if not (new.category = any (v_provider.categories)) then
    new.category := v_provider.categories[1];
  end if;
  new.status := 'requested';
  new.quote_amount := null;
  new.quote_note := '';
  new.currency := coalesce(nullif(new.currency, ''), v_provider.currency, '');
  new.done_by := null;
  new.quoted_at := null;
  new.confirmed_at := null;
  new.completed_at := null;
  new.closed_by := null;
  new.created_at := now();
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists service_job_requests_insert_guard on public.service_job_requests;
create trigger service_job_requests_insert_guard
  before insert on public.service_job_requests
  for each row execute function public.urmall_service_job_insert_guard();

alter table public.service_job_requests enable row level security;

drop policy if exists "job parties read their jobs" on public.service_job_requests;
create policy "job parties read their jobs" on public.service_job_requests
  for select to authenticated
  using (
    customer_id = auth.uid()
    or provider_id = auth.uid()
    or (select public.urmall_people_admin_can('marketplace.moderate'))
  );

drop policy if exists "customers request jobs" on public.service_job_requests;
create policy "customers request jobs" on public.service_job_requests
  for insert to authenticated with check (customer_id = auth.uid());

-- No update policy: every change goes through urmall_service_job_action.
grant select, insert on public.service_job_requests to authenticated;

create or replace function public.urmall_service_job_notify(p_job public.service_job_requests, p_to uuid, p_text text)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  select public.urmall_people_push(
    p_to,
    'UrMall',
    public.push_short_text(p_text, 180),
    'urmall:service-jobs:' || p_job.id::text,
    'urmall_services',
    'urmall_service_job:' || p_job.id::text || ':' || p_job.status || ':' || p_to::text
  );
$$;

create or replace function public.urmall_service_job_after_insert()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.urmall_service_job_notify(new, new.provider_id, 'New job request near you. Tap to reply with a quote.');
  return null;
end;
$$;

drop trigger if exists service_job_requests_after_insert on public.service_job_requests;
create trigger service_job_requests_after_insert
  after insert on public.service_job_requests
  for each row execute function public.urmall_service_job_after_insert();

-- quote / decline (provider), confirm / cancel (customer), done (either side).
create or replace function public.urmall_service_job_action(
  p_job uuid,
  p_action text,
  p_amount numeric default null,
  p_note text default ''
)
returns public.service_job_requests
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_job public.service_job_requests;
  v_me uuid := auth.uid();
  v_is_provider boolean;
  v_is_customer boolean;
begin
  select * into v_job from public.service_job_requests where id = p_job for update;
  if v_job.id is null then
    raise exception 'KT_SERVICE_JOB_MISSING' using errcode = 'P0002';
  end if;
  v_is_provider := v_job.provider_id = v_me;
  v_is_customer := v_job.customer_id = v_me;
  if not (v_is_provider or v_is_customer) then
    raise exception 'KT_SERVICE_JOB_OWNER' using errcode = '42501';
  end if;
  -- A blocked account can still decline, cancel or finish, not take on more.
  if p_action in ('quote', 'confirm') and public.urmall_people_account_blocked(v_me) then
    raise exception 'KT_PEOPLE_ACCOUNT_BLOCKED' using errcode = '42501';
  end if;

  if p_action = 'quote' and v_is_provider and v_job.status in ('requested', 'quoted') then
    if p_amount is null or p_amount < 0 then
      raise exception 'KT_SERVICE_QUOTE_AMOUNT' using errcode = '22023';
    end if;
    update public.service_job_requests
    set status = 'quoted', quote_amount = p_amount, quote_note = left(coalesce(p_note, ''), 400),
        quoted_at = now(), updated_at = now()
    where id = p_job returning * into v_job;
    perform public.urmall_service_job_notify(v_job, v_job.customer_id, 'You have a quote for your job request. Tap to confirm.');
  elsif p_action = 'decline' and v_is_provider and v_job.status in ('requested', 'quoted') then
    update public.service_job_requests
    set status = 'declined', closed_by = v_me, updated_at = now()
    where id = p_job returning * into v_job;
    perform public.urmall_service_job_notify(v_job, v_job.customer_id, 'The provider can''t take your job request. Try someone else nearby.');
  elsif p_action = 'confirm' and v_is_customer and v_job.status = 'quoted' then
    update public.service_job_requests
    set status = 'confirmed', confirmed_at = now(), updated_at = now()
    where id = p_job returning * into v_job;
    perform public.urmall_service_job_notify(v_job, v_job.provider_id, 'Your quote was accepted. The job is confirmed.');
  elsif p_action = 'cancel' and v_is_customer and v_job.status in ('requested', 'quoted', 'confirmed') then
    update public.service_job_requests
    set status = 'cancelled', closed_by = v_me, updated_at = now()
    where id = p_job returning * into v_job;
    perform public.urmall_service_job_notify(v_job, v_job.provider_id, 'A job request was cancelled by the customer.');
  elsif p_action = 'done' and v_job.status = 'confirmed' then
    update public.service_job_requests
    set status = 'done', done_by = v_me, completed_at = now(), updated_at = now()
    where id = p_job returning * into v_job;
    perform set_config('kunthai.people_rpc', 'on', true);
    update public.service_profiles set completed_jobs = completed_jobs + 1 where user_id = v_job.provider_id;
    perform set_config('kunthai.people_rpc', 'off', true);
    perform public.urmall_service_job_notify(
      v_job,
      case when v_is_provider then v_job.customer_id else v_job.provider_id end,
      case when v_is_provider then 'Your job was marked done. Tap to leave a review.' else 'The customer marked your job done.' end
    );
  else
    raise exception 'KT_SERVICE_JOB_STATE' using errcode = 'P0001';
  end if;
  return v_job;
end;
$$;

grant execute on function public.urmall_service_job_action(uuid, text, numeric, text) to authenticated;

create table if not exists public.service_reviews (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null unique references public.service_job_requests(id) on delete cascade,
  provider_id uuid not null references public.service_profiles(user_id) on delete cascade,
  customer_id uuid not null references auth.users(id) on delete cascade,
  rating integer not null check (rating between 1 and 5),
  comment text not null default '' check (char_length(comment) <= 600),
  created_at timestamptz not null default now()
);

create index if not exists service_reviews_provider_idx on public.service_reviews (provider_id, created_at desc);

create or replace function public.urmall_service_review_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_job public.service_job_requests;
begin
  select * into v_job from public.service_job_requests where id = new.job_id;
  if v_job.id is null or v_job.customer_id <> auth.uid() or v_job.status <> 'done' then
    raise exception 'KT_SERVICE_REVIEW_NOT_ALLOWED' using errcode = '42501';
  end if;
  if public.urmall_people_account_blocked(v_job.customer_id) then
    raise exception 'KT_PEOPLE_ACCOUNT_BLOCKED' using errcode = '42501';
  end if;
  new.customer_id := v_job.customer_id;
  new.provider_id := v_job.provider_id;
  new.created_at := now();
  return new;
end;
$$;

drop trigger if exists service_reviews_guard on public.service_reviews;
create trigger service_reviews_guard
  before insert on public.service_reviews
  for each row execute function public.urmall_service_review_guard();

create or replace function public.urmall_service_review_totals()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_provider uuid := coalesce(new.provider_id, old.provider_id);
begin
  perform set_config('kunthai.people_rpc', 'on', true);
  update public.service_profiles profile
  set rating_avg = coalesce((select round(avg(rating)::numeric, 2) from public.service_reviews where provider_id = v_provider), 0),
      rating_count = (select count(*) from public.service_reviews where provider_id = v_provider)
  where profile.user_id = v_provider;
  perform set_config('kunthai.people_rpc', 'off', true);
  return null;
end;
$$;

drop trigger if exists service_reviews_totals on public.service_reviews;
create trigger service_reviews_totals
  after insert or delete on public.service_reviews
  for each row execute function public.urmall_service_review_totals();

alter table public.service_reviews enable row level security;

drop policy if exists "service reviews are public" on public.service_reviews;
create policy "service reviews are public" on public.service_reviews for select using (true);

drop policy if exists "customers review done jobs" on public.service_reviews;
create policy "customers review done jobs" on public.service_reviews
  for insert to authenticated with check (customer_id = auth.uid());

grant select on public.service_reviews to anon, authenticated;
grant insert on public.service_reviews to authenticated;

-- Staff with marketplace.moderate remove an abusive review, with a reason;
-- the provider's rating is recounted and the decision is in the action log.
create or replace function public.urmall_admin_remove_service_review(p_review uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_review public.service_reviews;
  v_reason text := left(coalesce(btrim(p_reason), ''), 300);
begin
  if not public.urmall_people_admin_can('marketplace.moderate') then
    raise exception 'KT_ADMIN_ONLY' using errcode = '42501';
  end if;
  if v_reason = '' then
    raise exception 'KT_ADMIN_REASON' using errcode = '22023';
  end if;
  delete from public.service_reviews where id = p_review returning * into v_review;
  if v_review.id is null then
    return;
  end if;
  perform public.admin_log_action(
    'marketplace.service_review_removed', 'marketplace', 'service_review', p_review, null, v_reason,
    jsonb_build_object('rating', v_review.rating, 'comment', v_review.comment, 'jobId', v_review.job_id),
    null,
    jsonb_build_object('providerId', v_review.provider_id, 'customerId', v_review.customer_id)
  );
end;
$$;

revoke all on function public.urmall_admin_remove_service_review(uuid, text) from public, anon;
grant execute on function public.urmall_admin_remove_service_review(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. What is near a buyer
-- ---------------------------------------------------------------------------
-- Per-country numbers come from kunthai_country_feature_settings
-- (feature_key 'urmall_services', metadata); missing keys use these defaults.
create or replace function public.urmall_services_settings(p_country text default '')
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'show_at_providers', 15,
    'show_at_categories', 3,
    'hide_below_providers', 10,
    'radius_km', 25
  ) || coalesce((
    select setting.metadata
    from public.kunthai_country_feature_settings setting
    where setting.feature_key = 'urmall_services'
      and setting.country_iso = upper(coalesce(p_country, ''))
      and jsonb_typeof(setting.metadata) = 'object'
  ), '{}'::jsonb);
$$;

create or replace function public.urmall_distance_km(p_lat1 double precision, p_lng1 double precision, p_lat2 double precision, p_lng2 double precision)
returns double precision
language sql
immutable
set search_path = public, pg_temp
as $$
  select 6371.0 * 2 * asin(least(1.0, sqrt(
    power(sin(radians(p_lat2 - p_lat1) / 2), 2)
    + cos(radians(p_lat1)) * cos(radians(p_lat2)) * power(sin(radians(p_lng2 - p_lng1) / 2), 2)
  )));
$$;

-- Live providers whose service area covers the buyer, nearest first.
create or replace function public.urmall_services_near(
  p_lat double precision,
  p_lng double precision,
  p_category text default null,
  p_limit integer default 60
)
returns table (
  user_id uuid,
  display_name text,
  username text,
  avatar_url text,
  categories text[],
  bio text,
  pricing_type text,
  rate numeric,
  currency text,
  languages text[],
  available_days text[],
  portfolio_urls jsonb,
  area_label text,
  country_iso text,
  service_radius_km integer,
  business_id uuid,
  business_name text,
  certified_categories text[],
  teaches_children boolean,
  completed_jobs integer,
  rating_avg numeric,
  rating_count integer,
  distance_km double precision
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    profile.user_id,
    coalesce(nullif(person.display_name, ''), person.username, 'KunThai member') as display_name,
    person.username,
    person.avatar_url,
    profile.categories,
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
$$;

-- How many providers cover the buyer, by category, plus the country's numbers.
create or replace function public.urmall_services_area_summary(
  p_lat double precision,
  p_lng double precision,
  p_country text default ''
)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with near as (
    select profile.user_id, profile.categories
    from public.service_profiles profile
    where profile.status = 'live'
      and profile.latitude is not null
      and profile.longitude is not null
      and p_lat is not null
      and p_lng is not null
      and not public.urmall_people_account_blocked(profile.user_id)
      and public.urmall_distance_km(p_lat, p_lng, profile.latitude, profile.longitude) <= profile.service_radius_km
  ),
  by_category as (
    select category, count(*)::integer as providers
    from near cross join lateral unnest(near.categories) as category
    group by category
  )
  select jsonb_build_object(
    'providers', (select count(*) from near),
    'categories', coalesce((select jsonb_object_agg(category, providers) from by_category), '{}'::jsonb),
    'settings', public.urmall_services_settings(p_country)
  );
$$;

grant execute on function public.urmall_services_settings(text) to anon, authenticated;
grant execute on function public.urmall_distance_km(double precision, double precision, double precision, double precision) to anon, authenticated;
grant execute on function public.urmall_services_near(double precision, double precision, text, integer) to anon, authenticated;
grant execute on function public.urmall_services_area_summary(double precision, double precision, text) to anon, authenticated;

-- What waits for staff: the admin menu badge and the dashboard row.
create or replace function public.urmall_admin_people_counts()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.urmall_people_admin_can('marketplace.view') then
    raise exception 'KT_ADMIN_ONLY' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'providersWaiting', (select count(*) from public.service_profiles where status = 'pending_review'),
    'reportedListings', (
      select count(distinct report.listing_id)
      from public.marketplace_personal_listing_reports report
      join public.marketplace_personal_listings listing on listing.id = report.listing_id
      where report.status = 'open' and listing.status in ('active', 'awaiting_reply')
    ),
    'liveProviders', (select count(*) from public.service_profiles where status = 'live'),
    'liveListings', (select count(*) from public.marketplace_personal_listings where status in ('active', 'awaiting_reply'))
  );
end;
$$;

revoke all on function public.urmall_admin_people_counts() from public, anon;
grant execute on function public.urmall_admin_people_counts() to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Hourly tick
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      execute $cron$select cron.unschedule(jobid) from cron.job where jobname = 'urmall-people-listings'$cron$;
      execute $cron$select cron.schedule('urmall-people-listings', '23 * * * *', 'select public.kunthai_urmall_people_tick()')$cron$;
    exception when others then
      raise notice 'urmall-people-listings was not scheduled: %', sqlerrm;
    end;
  end if;
end;
$$;
