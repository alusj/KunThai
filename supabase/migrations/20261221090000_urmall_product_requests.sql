-- UrMall: Request a product (2026-12-21).
--
-- A buyer who can't find a product (a search with no results, or a product
-- out of stock) asks for it: name, category, an optional photo and a phone
-- number. The request goes to UrMall businesses in that category, nearest
-- first. Each business sees it on its dashboard with two answers:
--   * "I have it": the buyer gets a notification, and only then does that
--     business see the buyer's phone number;
--   * "I don't have it": no notification; the request leaves that
--     business's list.
-- A request is open for 7 days. The buyer can close it sooner.
--
-- Privacy: the phone number lives in its own table that only the buyer can
-- read. A business gets it from urmall_product_requests_for_business only
-- after its own "I have it". Every change goes through the RPCs below; the
-- tables have read rules only.
--
-- Applied by hand:
--   supabase db query --linked -f <this file>
--   supabase migration repair --status applied 20261221090000 --linked

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
create table if not exists public.marketplace_product_requests (
  id uuid primary key default gen_random_uuid(),
  buyer_id uuid not null references auth.users(id) on delete cascade,
  product_name text not null check (char_length(btrim(product_name)) between 2 and 120),
  category text not null check (char_length(btrim(category)) between 1 and 80),
  photo_url text check (photo_url is null or char_length(photo_url) <= 600),
  product_id uuid references public.marketplace_products(id) on delete set null,
  latitude double precision check (latitude is null or latitude between -90 and 90),
  longitude double precision check (longitude is null or longitude between -180 and 180),
  area_label text not null default '' check (char_length(area_label) <= 120),
  country_iso text not null default '' check (char_length(country_iso) <= 3),
  status text not null default 'open' check (status in ('open', 'closed')),
  sent_count integer not null default 0,
  expires_at timestamptz not null default (now() + interval '7 days'),
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists marketplace_product_requests_buyer_idx
  on public.marketplace_product_requests (buyer_id, created_at desc);

-- The buyer's number: read by the buyer only. Businesses get it through
-- urmall_product_requests_for_business after their own "I have it".
create table if not exists public.marketplace_product_request_contacts (
  request_id uuid primary key references public.marketplace_product_requests(id) on delete cascade,
  phone text not null check (char_length(phone) between 6 and 32)
);

-- One row per business the request was sent to.
create table if not exists public.marketplace_product_request_recipients (
  request_id uuid not null references public.marketplace_product_requests(id) on delete cascade,
  business_id uuid not null references public.marketplace_businesses(id) on delete cascade,
  distance_km numeric,
  status text not null default 'pending' check (status in ('pending', 'have', 'dont_have')),
  answered_by uuid,
  answered_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (request_id, business_id)
);

create index if not exists marketplace_product_request_recipients_business_idx
  on public.marketplace_product_request_recipients (business_id, status, created_at desc);

-- ---------------------------------------------------------------------------
-- 2. Read rules (no write rules: every change goes through the RPCs)
-- ---------------------------------------------------------------------------
alter table public.marketplace_product_requests enable row level security;
alter table public.marketplace_product_request_contacts enable row level security;
alter table public.marketplace_product_request_recipients enable row level security;

-- The two tables' rules refer to each other, so each check runs as its own
-- function (otherwise Postgres refuses the read as a loop between rules).
create or replace function public.urmall_product_request_is_buyer(p_request uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select auth.uid() is not null and exists (
    select 1 from public.marketplace_product_requests request
    where request.id = p_request and request.buyer_id = auth.uid()
  );
$$;

create or replace function public.urmall_product_request_is_asked(p_request uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select auth.uid() is not null and exists (
    select 1 from public.marketplace_product_request_recipients recipient
    where recipient.request_id = p_request
      and recipient.status <> 'dont_have'
      and public.marketplace_is_business_staff(recipient.business_id)
  );
$$;

revoke all on function public.urmall_product_request_is_buyer(uuid) from public, anon;
revoke all on function public.urmall_product_request_is_asked(uuid) from public, anon;
grant execute on function public.urmall_product_request_is_buyer(uuid) to authenticated;
grant execute on function public.urmall_product_request_is_asked(uuid) to authenticated;

drop policy if exists "buyers and asked businesses read product requests" on public.marketplace_product_requests;
create policy "buyers and asked businesses read product requests" on public.marketplace_product_requests
  for select to authenticated
  using (buyer_id = (select auth.uid()) or public.urmall_product_request_is_asked(id));

drop policy if exists "buyers read their request phone" on public.marketplace_product_request_contacts;
create policy "buyers read their request phone" on public.marketplace_product_request_contacts
  for select to authenticated
  using (public.urmall_product_request_is_buyer(request_id));

drop policy if exists "buyers and businesses read request answers" on public.marketplace_product_request_recipients;
create policy "buyers and businesses read request answers" on public.marketplace_product_request_recipients
  for select to authenticated
  using (public.marketplace_is_business_staff(business_id) or public.urmall_product_request_is_buyer(request_id));

revoke all on public.marketplace_product_requests from anon;
revoke all on public.marketplace_product_request_contacts from anon;
revoke all on public.marketplace_product_request_recipients from anon;
revoke insert, update, delete on public.marketplace_product_requests from authenticated;
revoke insert, update, delete on public.marketplace_product_request_contacts from authenticated;
revoke insert, update, delete on public.marketplace_product_request_recipients from authenticated;
grant select on public.marketplace_product_requests to authenticated;
grant select on public.marketplace_product_request_contacts to authenticated;
grant select on public.marketplace_product_request_recipients to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Rules in one place
-- ---------------------------------------------------------------------------
create or replace function public.urmall_product_request_rules()
returns jsonb
language sql
immutable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'open_days', 7,
    'max_open', 5,
    'max_businesses', 20,
    -- "Nearby": shops this close are asked first. When fewer than
    -- min_nearby are this close, the nearest others in the country are
    -- asked too, up to max_businesses.
    'nearby_km', 25,
    'min_nearby', 5
  );
$$;

grant execute on function public.urmall_product_request_rules() to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Create (buyer)
-- ---------------------------------------------------------------------------
create or replace function public.urmall_product_request_create(
  p_name text,
  p_category text,
  p_phone text,
  p_photo_url text default null,
  p_latitude double precision default null,
  p_longitude double precision default null,
  p_area text default '',
  p_country text default '',
  p_product uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_me uuid := auth.uid();
  v_rules jsonb := public.urmall_product_request_rules();
  v_name text := btrim(coalesce(p_name, ''));
  v_category text := btrim(coalesce(p_category, ''));
  v_phone text := btrim(coalesce(p_phone, ''));
  v_photo text := nullif(btrim(coalesce(p_photo_url, '')), '');
  v_lat double precision := case when p_latitude between -90 and 90 and p_longitude between -180 and 180 then p_latitude end;
  v_lng double precision := case when p_latitude between -90 and 90 and p_longitude between -180 and 180 then p_longitude end;
  v_country text := upper(left(btrim(coalesce(p_country, '')), 3));
  v_request public.marketplace_product_requests;
  v_sent integer := 0;
  v_nearby integer := 0;
begin
  if v_me is null then
    raise exception 'KT_REQUEST_SIGN_IN' using errcode = '42501';
  end if;
  if not public.urmall_account_is_confirmed(v_me) then
    raise exception 'KT_PEOPLE_ACCOUNT_UNCONFIRMED' using errcode = '42501';
  end if;
  if public.urmall_people_account_blocked(v_me) then
    raise exception 'KT_PEOPLE_ACCOUNT_BLOCKED' using errcode = '42501';
  end if;
  if char_length(v_name) not between 2 and 120 then
    raise exception 'KT_REQUEST_NAME' using errcode = '22023';
  end if;
  if char_length(v_category) not between 1 and 80 then
    raise exception 'KT_REQUEST_CATEGORY' using errcode = '22023';
  end if;
  if v_phone !~ '^\+?[0-9][0-9 ()-]{5,30}$' then
    raise exception 'KT_REQUEST_PHONE' using errcode = '22023';
  end if;
  -- A photo only from the buyer's own folder of the UrMall media bucket.
  if v_photo is not null
     and position(('/storage/v1/object/public/marketplace-business-media/' || v_me::text || '/') in v_photo) = 0 then
    raise exception 'KT_REQUEST_PHOTO' using errcode = '22023';
  end if;
  if (
    select count(*) from public.marketplace_product_requests request
    where request.buyer_id = v_me and request.status = 'open' and request.expires_at > now()
  ) >= (v_rules ->> 'max_open')::integer then
    raise exception 'KT_REQUEST_LIMIT' using errcode = 'P0001';
  end if;

  insert into public.marketplace_product_requests (
    buyer_id, product_name, category, photo_url, product_id, latitude, longitude,
    area_label, country_iso, expires_at
  )
  values (
    v_me, v_name, v_category, v_photo,
    case when p_product is not null and exists (select 1 from public.marketplace_products where id = p_product) then p_product end,
    v_lat, v_lng, left(btrim(coalesce(p_area, '')), 120), v_country,
    now() + make_interval(days => (v_rules ->> 'open_days')::integer)
  )
  returning * into v_request;

  insert into public.marketplace_product_request_contacts (request_id, phone)
  values (v_request.id, v_phone);

  -- Businesses in the category (declared, or selling a product in it),
  -- not the buyer's own, not blocked. Nearest first.
  with candidates as (
    select
      business.id as business_id,
      business.country_iso,
      (
        select min(public.urmall_distance_km(v_lat, v_lng, point.latitude, point.longitude))
        from (
          select business.latitude, business.longitude
          union all
          select location.latitude, location.longitude
          from public.marketplace_business_locations location
          where location.business_id = business.id
        ) point
        where v_lat is not null
          and point.latitude between -90 and 90
          and point.longitude between -180 and 180
      ) as distance_km
    from public.marketplace_businesses business
    where business.user_id <> v_me
      and not public.urmall_people_account_blocked(business.user_id)
      and not exists (
        select 1 from public.marketplace_business_admins admin
        where admin.business_id = business.id and admin.user_id = v_me and admin.status = 'accepted'
      )
      and (
        exists (
          select 1 from public.marketplace_business_categories category
          where category.business_id = business.id and lower(category.category) = lower(v_category)
        )
        or exists (
          select 1 from public.marketplace_products product
          where product.business_id = business.id and product.status = 'active'
            and lower(coalesce(product.category, '')) = lower(v_category)
        )
      )
  ),
  ranked as (
    select candidate.*,
      (candidate.distance_km is not null and candidate.distance_km <= (v_rules ->> 'nearby_km')::numeric) as is_nearby
    from candidates candidate
  ),
  nearby_count as (
    select count(*) as n from ranked where is_nearby
  ),
  chosen as (
    select ranked.business_id, ranked.distance_km
    from ranked, nearby_count
    where ranked.is_nearby
      -- Too few shops nearby: the nearest others in the country too.
      or (
        nearby_count.n < (v_rules ->> 'min_nearby')::integer
        and (v_country = '' or coalesce(ranked.country_iso, '') = '' or upper(ranked.country_iso) = v_country)
      )
    order by ranked.is_nearby desc, ranked.distance_km asc nulls last, ranked.business_id
    limit (v_rules ->> 'max_businesses')::integer
  )
  insert into public.marketplace_product_request_recipients (request_id, business_id, distance_km)
  select v_request.id, chosen.business_id, round(chosen.distance_km::numeric, 1)
  from chosen;

  get diagnostics v_sent = row_count;
  select count(*) into v_nearby
  from public.marketplace_product_request_recipients recipient
  where recipient.request_id = v_request.id
    and recipient.distance_km is not null
    and recipient.distance_km <= (v_rules ->> 'nearby_km')::numeric;

  update public.marketplace_product_requests set sent_count = v_sent where id = v_request.id;

  -- Tell each business's owner and accepted admins (their seller dashboard).
  insert into public.platform_notifications (
    user_id, sector, notification_type, category, title, body, priority,
    action_target, action_data, dedupe_key
  )
  select distinct on (staff.user_id)
    staff.user_id,
    'marketplace',
    'urmall_product_request',
    'commerce',
    'A buyer is looking for a product',
    public.push_short_text(
      'Someone ' || case when recipient.distance_km is not null then 'about ' || recipient.distance_km::text || ' km away ' else '' end
      || 'is looking for ' || v_name || ' (' || v_category || '). Tap if you have it.', 180),
    'high',
    'urmall:business-requests',
    jsonb_build_object('requestId', v_request.id, 'businessId', recipient.business_id, 'actionLabel', 'Open'),
    'urmall_product_request:' || v_request.id::text || ':' || staff.user_id::text
  from public.marketplace_product_request_recipients recipient
  join lateral (
    select business.user_id from public.marketplace_businesses business where business.id = recipient.business_id
    union
    select admin.user_id from public.marketplace_business_admins admin
    where admin.business_id = recipient.business_id and admin.status = 'accepted'
  ) staff on true
  where recipient.request_id = v_request.id
    and staff.user_id is not null
    and staff.user_id <> v_me
  order by staff.user_id, recipient.distance_km asc nulls last
  on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;

  return jsonb_build_object('id', v_request.id, 'sent', v_sent, 'nearby', v_nearby, 'expiresAt', v_request.expires_at);
end;
$$;

revoke all on function public.urmall_product_request_create(text, text, text, text, double precision, double precision, text, text, uuid) from public, anon;
grant execute on function public.urmall_product_request_create(text, text, text, text, double precision, double precision, text, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. The buyer's own requests, with the shops that said "I have it"
-- ---------------------------------------------------------------------------
create or replace function public.urmall_product_requests_mine()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(row_data order by created_at desc), '[]'::jsonb)
  from (
    select
      request.created_at,
      jsonb_build_object(
        'id', request.id,
        'productName', request.product_name,
        'category', request.category,
        'photoUrl', request.photo_url,
        'productId', request.product_id,
        'areaLabel', request.area_label,
        'status', case when request.status = 'open' and request.expires_at <= now() then 'expired' else request.status end,
        'sentCount', request.sent_count,
        'expiresAt', request.expires_at,
        'createdAt', request.created_at,
        'phone', (select contact.phone from public.marketplace_product_request_contacts contact where contact.request_id = request.id),
        'haveIt', coalesce((
          select jsonb_agg(jsonb_build_object(
            'businessId', business.id,
            'name', business.business_name,
            'logoUrl', business.logo_url,
            'distanceKm', recipient.distance_km,
            'answeredAt', recipient.answered_at
          ) order by recipient.answered_at desc)
          from public.marketplace_product_request_recipients recipient
          join public.marketplace_businesses business on business.id = recipient.business_id
          where recipient.request_id = request.id and recipient.status = 'have'
        ), '[]'::jsonb)
      ) as row_data
    from public.marketplace_product_requests request
    where request.buyer_id = auth.uid()
      and request.created_at > now() - interval '30 days'
    limit 50
  ) mine;
$$;

revoke all on function public.urmall_product_requests_mine() from public, anon;
grant execute on function public.urmall_product_requests_mine() to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Close (buyer)
-- ---------------------------------------------------------------------------
create or replace function public.urmall_product_request_close(p_request uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.marketplace_product_requests
  set status = 'closed', closed_at = now(), updated_at = now()
  where id = p_request and buyer_id = auth.uid() and status = 'open';
  if not found then
    raise exception 'KT_REQUEST_MISSING' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.urmall_product_request_close(uuid) from public, anon;
grant execute on function public.urmall_product_request_close(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. A business's list (staff only). The phone only after its "I have it".
-- ---------------------------------------------------------------------------
create or replace function public.urmall_product_requests_for_business(p_business uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.marketplace_is_business_staff(p_business) then
    raise exception 'KT_REQUEST_NOT_STAFF' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(row_data order by answered_rank, created_at desc)
    from (
      select
        case when recipient.status = 'pending' then 0 else 1 end as answered_rank,
        request.created_at,
        jsonb_build_object(
          'id', request.id,
          'productName', request.product_name,
          'category', request.category,
          'photoUrl', request.photo_url,
          'areaLabel', request.area_label,
          'distanceKm', recipient.distance_km,
          'answer', recipient.status,
          'expiresAt', request.expires_at,
          'createdAt', request.created_at,
          'phone', case when recipient.status = 'have'
            then (select contact.phone from public.marketplace_product_request_contacts contact where contact.request_id = request.id)
            end
        ) as row_data
      from public.marketplace_product_request_recipients recipient
      join public.marketplace_product_requests request on request.id = recipient.request_id
      where recipient.business_id = p_business
        and recipient.status in ('pending', 'have')
        and request.status = 'open'
        and request.expires_at > now()
      limit 100
    ) listed
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.urmall_product_requests_for_business(uuid) from public, anon;
grant execute on function public.urmall_product_requests_for_business(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Answer (staff): "have" notifies the buyer and returns the phone;
--    "dont_have" sends nothing and takes the request off the list.
-- ---------------------------------------------------------------------------
create or replace function public.urmall_product_request_answer(p_request uuid, p_business uuid, p_answer text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_me uuid := auth.uid();
  v_recipient public.marketplace_product_request_recipients;
  v_request public.marketplace_product_requests;
  v_store text;
  v_phone text;
begin
  if p_answer not in ('have', 'dont_have') then
    raise exception 'KT_REQUEST_ANSWER' using errcode = '22023';
  end if;
  if not public.marketplace_is_business_staff(p_business) then
    raise exception 'KT_REQUEST_NOT_STAFF' using errcode = '42501';
  end if;
  if p_answer = 'have' and public.urmall_people_account_blocked(v_me) then
    raise exception 'KT_PEOPLE_ACCOUNT_BLOCKED' using errcode = '42501';
  end if;
  select * into v_request from public.marketplace_product_requests where id = p_request;
  if v_request.id is null or v_request.status <> 'open' or v_request.expires_at <= now() then
    raise exception 'KT_REQUEST_CLOSED' using errcode = 'P0001';
  end if;
  select * into v_recipient
  from public.marketplace_product_request_recipients
  where request_id = p_request and business_id = p_business
  for update;
  if v_recipient.request_id is null then
    raise exception 'KT_REQUEST_MISSING' using errcode = 'P0002';
  end if;
  -- One answer per business. A second tap on the same answer is fine.
  if v_recipient.status <> 'pending' and v_recipient.status <> p_answer then
    raise exception 'KT_REQUEST_ANSWERED' using errcode = 'P0001';
  end if;

  if v_recipient.status = 'pending' then
    update public.marketplace_product_request_recipients
    set status = p_answer, answered_by = v_me, answered_at = now()
    where request_id = p_request and business_id = p_business;
  end if;

  if p_answer = 'dont_have' then
    return jsonb_build_object('answer', 'dont_have');
  end if;

  if v_recipient.status = 'pending' then
    select coalesce(nullif(btrim(business_name), ''), 'A shop') into v_store
    from public.marketplace_businesses where id = p_business;
    insert into public.platform_notifications (
      user_id, sector, notification_type, category, title, body, priority,
      action_target, action_data, dedupe_key
    )
    values (
      v_request.buyer_id,
      'marketplace',
      'urmall_product_request_have',
      'commerce',
      public.push_short_text(v_store || ' has your product', 100),
      public.push_short_text(v_store || ' says it has ' || v_request.product_name || '. They may call you, or tap to see the shop.', 180),
      'high',
      'urmall:product-requests:' || v_request.id::text,
      jsonb_build_object('requestId', v_request.id, 'businessId', p_business, 'actionLabel', 'View'),
      'urmall_product_request_have:' || v_request.id::text || ':' || p_business::text
    )
    on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
  end if;

  select phone into v_phone from public.marketplace_product_request_contacts where request_id = p_request;
  return jsonb_build_object('answer', 'have', 'phone', v_phone);
end;
$$;

revoke all on function public.urmall_product_request_answer(uuid, uuid, text) from public, anon;
grant execute on function public.urmall_product_request_answer(uuid, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 9. The buyer's push opens their requests (the seller's goes to the
--    seller dashboard through its workspace, as before).
-- ---------------------------------------------------------------------------
create or replace function public.push_queue_platform_notification()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_sector text := lower(coalesce(new.sector, new.workspace, ''));
  v_workspace text := lower(coalesce(new.workspace, ''));
  v_rental boolean := coalesce(new.action_target, '') like 'urride:rental:%';
  v_allowed boolean;
  v_route text;
begin
  begin
    if new.campaign_id is not null or new.user_id is null
       or not ('push' = any(coalesce(new.channels, '{}'::text[])))
       or (new.expires_at is not null and new.expires_at <= now()) then
      return new;
    end if;
    v_allowed := case
      when v_sector = 'transport' then public.push_transport_recipient_allows(new.user_id)
      when v_sector = 'marketplace' then public.push_recipient_allows(new.user_id, 'commerce', null, null, null)
      else public.push_recipient_allows(new.user_id, 'platform', null, null, null)
    end;
    if not v_allowed then
      return new;
    end if;
    v_route := case
      -- A service job notice opens that job. A Service profile or "From
      -- people" listing notice opens that screen. A product request answer
      -- opens the buyer's requests.
      when coalesce(new.action_target, '') like 'urmall:service-jobs:%' then new.action_target
      when coalesce(new.action_target, '') = 'urmall:service-profile' then new.action_target
      when coalesce(new.action_target, '') like 'urmall:my-listings:%' then new.action_target
      when coalesce(new.action_target, '') like 'urmall:product-requests:%' then new.action_target
      when v_workspace = 'marketplace_seller' then 'urmall:business'
      when v_workspace = 'transport_operator' and not v_rental then 'urride:operator-dashboard'
      when v_workspace = 'transport_company' and not v_rental and new.workspace_id is not null
        then 'urride:company-dashboard:' || new.workspace_id::text
      when v_sector = 'transport' then public.push_urride_rental_route(new.action_target, new.user_id)
      else public.push_campaign_route(v_sector)
    end;
    insert into public.push_outbox (user_id, title, body, route, kind, dedupe_key)
    values (new.user_id,
            coalesce(nullif(public.push_short_text(new.title, 100), ''), 'KunThai'),
            public.push_short_text(new.body, 180),
            v_route,
            coalesce(nullif(new.notification_type, ''), 'activity'),
            'platform_notification:' || new.id::text)
    on conflict (dedupe_key) do nothing;
  exception when others then
    raise warning 'push_queue_platform_notification skipped: %', sqlerrm;
  end;
  return new;
end;
$$;
