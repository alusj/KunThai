-- UrMall: the seller's product request notice says what is wanted, and opens it.
--
-- Before, every one said "A buyer is looking for a product", and the push
-- opened the seller dashboard without saying which request it was about.
--   * urmall_product_request_create: the title names the product ("A buyer
--     wants iPhone 15"), the body gives category, distance and area, and the
--     notice ends with the request (7 days).
--   * push_queue_platform_notification: its push carries the store and the
--     request ("urmall:business:requests:<store>:<request>").
-- Both functions are otherwise as in 20261221090000_urmall_product_requests.sql.
--
-- Applied by hand:
--   supabase db query --linked -f <this file>
--   supabase migration repair --status applied 20261225103700 --linked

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
    action_target, action_data, expires_at, dedupe_key
  )
  select distinct on (staff.user_id)
    staff.user_id,
    'marketplace',
    'urmall_product_request',
    'commerce',
    public.push_short_text('A buyer wants ' || v_name, 100),
    public.push_short_text(
      concat_ws(' · ', v_category, recipient.distance_km::text || ' km away', nullif(v_request.area_label, ''))
      || '. Do you have it?', 180),
    'high',
    'urmall:business-requests',
    jsonb_build_object('requestId', v_request.id, 'businessId', recipient.business_id, 'actionLabel', 'Open'),
    -- After its 7 days there is nothing left to answer.
    v_request.expires_at,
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
      -- A buyer's product request names its store and request. It starts with
      -- 'urmall:business', which every installed KunThai can open.
      when v_workspace = 'marketplace_seller' and new.notification_type = 'urmall_product_request'
           and new.action_data ->> 'businessId' is not null and new.action_data ->> 'requestId' is not null
        then 'urmall:business:requests:' || (new.action_data ->> 'businessId') || ':' || (new.action_data ->> 'requestId')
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
