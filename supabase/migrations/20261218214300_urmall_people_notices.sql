-- UrMall "From people" and Services notices go into Notifications
-- (2026-12-18).
--
-- Until now these were only a push:
--   * a Service profile approved or rejected;
--   * a listing taken down by staff;
--   * the "Still for sale?" questions.
-- Nothing appeared in the Notifications list or on the UrMall bell's badge,
-- and a missed push was gone.
--
-- Each is now a platform notification (sector marketplace). The UrMall bell
-- and the Notifications list show it at once. The push goes out from that row
-- (push_queue_platform_notification) when the person allows pushes, and opens
-- the same screen as before.
--
-- Applied by hand:
--   supabase db query --linked -f <this file>
--   supabase migration repair --status applied 20261218214300 --linked

-- ---------------------------------------------------------------------------
-- 1. The helper every people/services notice goes through
-- ---------------------------------------------------------------------------
create or replace function public.urmall_people_push(
  p_user uuid,
  p_title text,
  p_body text,
  p_route text,
  p_kind text,
  p_dedupe text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_listing text := case when coalesce(p_route, '') like 'urmall:my-listings:%'
    then substr(p_route, length('urmall:my-listings:') + 1) else '' end;
begin
  if p_user is null then
    return;
  end if;
  insert into public.platform_notifications (
    user_id, sector, notification_type, category, title, body, priority,
    action_target, action_data, dedupe_key
  )
  values (
    p_user,
    'marketplace',
    coalesce(nullif(p_kind, ''), 'urmall_people'),
    'commerce',
    public.push_short_text(coalesce(nullif(btrim(p_title), ''), 'UrMall'), 140),
    coalesce(p_body, ''),
    'high',
    nullif(p_route, ''),
    jsonb_build_object('actionLabel', 'Open')
      || case when v_listing <> '' then jsonb_build_object('listingId', v_listing) else '{}'::jsonb end,
    nullif(p_dedupe, '')
  )
  on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
end;
$$;

revoke all on function public.urmall_people_push(uuid, text, text, text, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. The push from such a notice opens the same screen the old push did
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
      -- people" listing notice opens that screen.
      when coalesce(new.action_target, '') like 'urmall:service-jobs:%' then new.action_target
      when coalesce(new.action_target, '') = 'urmall:service-profile' then new.action_target
      when coalesce(new.action_target, '') like 'urmall:my-listings:%' then new.action_target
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

-- ---------------------------------------------------------------------------
-- 3. Service review: clear titles ("Your service is approved")
-- ---------------------------------------------------------------------------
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
    case
      when v_action = 'marketplace.service_provider_approved' then 'Your service is approved'
      when v_action = 'marketplace.service_provider_certified' then 'Certified services updated'
      else 'Your service needs changes'
    end,
    case
      when v_action = 'marketplace.service_provider_approved' then 'Your Service profile is live. People near you can now find and hire you.'
      when v_action = 'marketplace.service_provider_certified' then 'Your Certified services on UrMall were updated.'
      else public.push_short_text(coalesce(nullif(v_note, ''), 'Please check your ID document.') || ' Tap to fix it.', 180)
    end,
    'urmall:service-profile',
    'urmall_services',
    'urmall_service_review:' || p_user::text || ':' || extract(epoch from now())::bigint::text
  );
end;
$$;

revoke all on function public.urmall_admin_review_service_provider(uuid, text, text, text[]) from public, anon;
grant execute on function public.urmall_admin_review_service_provider(uuid, text, text, text[]) to authenticated;
