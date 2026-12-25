-- UrMall: a shop can take a buyer's product request off its dashboard.
--
-- Before, only "I don't have it" removed a request, and only while it was
-- unanswered: after "I have it" the card stayed for up to 7 days, with no way
-- to take it off.
--   * urmall_product_request_remove(request, business, unavailable):
--       - unanswered: the same as "I don't have it" (the buyer isn't told);
--       - answered "I have it": the card goes, the buyer keeps seeing that the
--         shop has it;
--       - with unavailable = true ("I no longer have it"): the shop also
--         leaves the buyer's list of shops that have it.
--     For the whole shop, on every phone.
--   * urmall_product_requests_for_business: leaves removed ones out, and its
--     100-row limit now keeps the newest (it was cut before sorting).
--
-- Applied by hand:
--   supabase db query --linked -f <this file>
--   supabase migration repair --status applied 20261229093700 --linked

alter table public.marketplace_product_request_recipients
  add column if not exists removed_at timestamptz;

create or replace function public.urmall_product_request_remove(
  p_request uuid,
  p_business uuid,
  p_unavailable boolean default false
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_status text;
begin
  if not public.marketplace_is_business_staff(p_business) then
    raise exception 'KT_REQUEST_NOT_STAFF' using errcode = '42501';
  end if;
  select status into v_status
  from public.marketplace_product_request_recipients
  where request_id = p_request and business_id = p_business
  for update;
  if v_status is null then
    raise exception 'KT_REQUEST_MISSING' using errcode = 'P0002';
  end if;

  update public.marketplace_product_request_recipients
  set removed_at = coalesce(removed_at, now()),
      status = case when v_status = 'pending' or coalesce(p_unavailable, false) then 'dont_have' else status end,
      answered_by = case when v_status = 'pending' then auth.uid() else answered_by end,
      answered_at = case when v_status = 'pending' then now() else answered_at end
  where request_id = p_request and business_id = p_business;
end;
$$;

revoke all on function public.urmall_product_request_remove(uuid, uuid, boolean) from public, anon;
grant execute on function public.urmall_product_request_remove(uuid, uuid, boolean) to authenticated;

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
        and recipient.removed_at is null
        and request.status = 'open'
        and request.expires_at > now()
      order by (recipient.status <> 'pending'), request.created_at desc
      limit 100
    ) listed
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.urmall_product_requests_for_business(uuid) from public, anon;
grant execute on function public.urmall_product_requests_for_business(uuid) to authenticated;
