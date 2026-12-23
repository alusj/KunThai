-- Message delivery receipts, campaign fixes, and what UrMall admins, UrRide
-- dispatchers and fleet managers can really do (2026-12-25).
--
--  1. Double tick: an Explore or UrMall message counts as delivered as soon as
--     it reaches the recipient's phone, with KunThai open, in the background
--     or closed. Until now only the recipient's open app marked it.
--  2. Campaigns: "Offers and announcements" off is respected; company
--     campaigns reach only people who can open the company dashboard; a tapped
--     phone alert opens what the campaign's button opens.
--  3. UrMall: the owner can change a product an admin added; an order an admin
--     handled can be reviewed; admins who handle orders are told about new ones.
--  4. UrRide: a dispatcher can move a waiting booking to another operator of
--     the company or decline it; a fleet manager's vehicle changes are
--     recorded and the owner is told.
--
-- Nothing is deleted and no saved row is rewritten. Safe to run again.

-- 1. Delivery receipts ----------------------------------------------------------

-- Was this message sent by a Space this person answers for? Then it is their own
-- team's message: seeing it is not the customer receiving it.
create or replace function public.explore_message_from_own_space(p_metadata jsonb, p_space uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  select p_space is not null
    and coalesce(p_metadata #>> '{actor,spaceId}', '') = p_space::text
    and public.explore_space_can_reply_messages(p_space, p_user);
$function$;

revoke all on function public.explore_message_from_own_space(jsonb, uuid, uuid) from public, anon, authenticated;

-- The open app's own marking: the same, with that rule.
create or replace function public.mark_explore_messages_delivered(p_conversation_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_user uuid := auth.uid();
  v_count integer := 0;
begin
  if v_user is null then
    return 0;
  end if;

  update public.explore_messages message
  set delivered_at = now()
  from public.explore_conversations conversation
  where message.conversation_id = conversation.id
    and message.delivered_at is null
    and message.sender_id is distinct from v_user
    and (p_conversation_id is null or message.conversation_id = p_conversation_id)
    and message.created_at > now() - interval '60 days'
    and (
      v_user = any(conversation.participant_ids)
      or (conversation.space_id is not null and public.explore_space_can_reply_messages(conversation.space_id, v_user))
    )
    and not public.explore_message_from_own_space(message.metadata, conversation.space_id, v_user);

  get diagnostics v_count = row_count;
  return v_count;
end;
$function$;

-- The push queue names the message in dedupe_key:
--   explore_message:<message>:<recipient>  /  urmall_message:<message>:<recipient>
create or replace function public.push_mark_message_delivered(p_kind text, p_dedupe_key text, p_user uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_source text := split_part(coalesce(p_dedupe_key, ''), ':', 1);
  v_message uuid;
  v_count integer := 0;
begin
  if p_user is null or coalesce(p_kind, '') not in ('messages', 'urmall_message') then
    return false;
  end if;
  v_message := public.explore_try_uuid(split_part(p_dedupe_key, ':', 2));
  if v_message is null then
    return false;
  end if;
  if v_source = 'explore_message' then
    -- In a Space's chat, a teammate of the sender is not the recipient.
    update public.explore_messages message
    set delivered_at = now()
    from public.explore_conversations conversation
    where message.id = v_message
      and conversation.id = message.conversation_id
      and message.delivered_at is null
      and message.sender_id is distinct from p_user
      and not public.explore_message_from_own_space(message.metadata, conversation.space_id, p_user);
    get diagnostics v_count = row_count;
  elsif v_source = 'urmall_message' then
    update public.marketplace_customer_messages message
    set delivered_at = now()
    where message.id = v_message
      and message.delivered_at is null
      and message.sent_by is distinct from p_user;
    get diagnostics v_count = row_count;
  end if;
  return v_count > 0;
end;
$function$;

revoke all on function public.push_mark_message_delivered(text, text, uuid) from public, anon, authenticated;
grant execute on function public.push_mark_message_delivered(text, text, uuid) to service_role;

-- Apple / Google took the push for this person's phone. iPhones and Android
-- builds that cannot confirm by themselves are marked now; a phone that can
-- ("message_receipts") confirms when the message really arrives on it
-- (push_message_received below).
create or replace function public.push_outbox_mark_delivered()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
begin
  begin
    if exists (
      select 1 from public.push_device_tokens device
      where device.user_id = new.user_id
        and (device.platform = 'ios' or not ('message_receipts' = any(coalesce(device.features, '{}'::text[]))))
    ) then
      perform public.push_mark_message_delivered(new.kind, new.dedupe_key, new.user_id);
    end if;
  exception when others then
    -- A receipt never stops the push from being recorded.
    raise warning 'push_outbox_mark_delivered skipped: %', sqlerrm;
  end;
  return null;
end;
$function$;

revoke all on function public.push_outbox_mark_delivered() from public, anon, authenticated;

drop trigger if exists push_outbox_mark_delivered on public.push_outbox;
create trigger push_outbox_mark_delivered
after update of sent_at on public.push_outbox
for each row
when (old.sent_at is null and new.sent_at is not null and new.kind in ('messages', 'urmall_message'))
execute function public.push_outbox_mark_delivered();

-- The phone itself: "this message arrived here". Called by push-action with
-- the signed token the push carried (queue row + person).
create or replace function public.push_message_received(p_outbox uuid, p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_row public.push_outbox%rowtype;
begin
  select * into v_row from public.push_outbox where id = p_outbox and user_id = p_user;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'unavailable');
  end if;
  perform public.push_mark_message_delivered(v_row.kind, v_row.dedupe_key, v_row.user_id);
  return jsonb_build_object('ok', true);
end;
$function$;

revoke all on function public.push_message_received(uuid, uuid) from public, anon, authenticated;
grant execute on function public.push_message_received(uuid, uuid) to service_role;

create or replace function public.set_push_device_features(p_token text, p_features text[])
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  caller uuid := auth.uid();
begin
  if caller is null then
    raise exception 'Sign in to turn on push alerts.' using errcode = '42501';
  end if;
  update public.push_device_tokens device
  set features = coalesce((
        select array_agg(distinct feature order by feature)
        from unnest(coalesce(p_features, '{}'::text[])) as feature
        where feature in ('trip_actions', 'message_receipts')
      ), '{}'::text[])
  where device.token = btrim(coalesce(p_token, ''))
    and device.user_id = caller;
end;
$function$;

-- 2. Campaigns ------------------------------------------------------------------

-- Everything except notices a person must get about their account, their safety
-- or KunThai's rules and working. Mirrors campaignCategoryIsOptional in
-- src/Backend/services/campaigns/campaignModel.js.
create or replace function public.campaign_category_is_optional(p_category text)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $function$
  select lower(coalesce(p_category, '')) not in
    ('account', 'payment', 'safety', 'security', 'emergency', 'policy', 'maintenance');
$function$;

revoke all on function public.campaign_category_is_optional(text) from public, anon;
grant execute on function public.campaign_category_is_optional(text) to authenticated, service_role;

create or replace function public.push_campaign_recipient_allows(p_recipient uuid, p_category text default null)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  prefs jsonb;
begin
  if p_recipient is null then
    return false;
  end if;
  if not exists (select 1 from public.push_device_tokens where user_id = p_recipient) then
    return false;
  end if;
  select to_jsonb(preference) into prefs
  from public.user_notification_preferences preference
  where preference.user_id = p_recipient;
  if prefs is null or coalesce(prefs ->> 'push_enabled', 'false') <> 'true' then
    return false;
  end if;
  if p_category is not null and public.campaign_category_is_optional(p_category)
     and coalesce(prefs ->> 'marketing_enabled', 'true') = 'false' then
    return false;
  end if;
  return true;
end;
$function$;

-- Publishing: people who turned "Offers and announcements" off are left out of
-- optional campaigns altogether (screen, inbox and phone alert).
create or replace function public.admin_publish_campaign_rows(campaign_uuid uuid)
returns public.admin_notification_campaigns
language plpgsql
security definer
set search_path = public, auth
as $function$
declare campaign public.admin_notification_campaigns; created integer := 0; total integer := 0;
begin
  select * into campaign from public.admin_notification_campaigns where id = campaign_uuid for update;
  if campaign.id is null then raise exception 'Campaign not found'; end if;
  if campaign.status not in ('approved','scheduled') then raise exception 'Campaign must be approved before publication'; end if;
  if campaign.scheduled_at is not null and campaign.scheduled_at > now() then raise exception 'The scheduled publication time has not arrived'; end if;
  if campaign.expires_at is not null and campaign.expires_at <= now() then raise exception 'This campaign expired before it could be sent'; end if;

  update public.admin_notification_campaigns set status = 'sending', updated_at = now() where id = campaign_uuid;

  insert into public.platform_notifications(
    user_id, campaign_id, sector, notification_type, title, body, priority, category, workspace,
    action_target, action_data, channels, presentation, display_config, dedupe_key, expires_at
  )
  select recipient_id, campaign.id, campaign.sector, 'admin_message', campaign.title, campaign.body, campaign.priority,
    campaign.category, campaign.sector, campaign.action_target, campaign.action_data, campaign.channels,
    campaign.presentation, campaign.configuration, 'campaign:' || campaign.id::text, campaign.expires_at
  from public.admin_campaign_recipient_ids(campaign.sector, campaign.audience_type, campaign.audience_filter) recipient_id
  where not public.campaign_category_is_optional(campaign.category)
     or not exists (
       select 1 from public.user_notification_preferences preference
       where preference.user_id = recipient_id and preference.marketing_enabled = false
     )
  on conflict (campaign_id, user_id) where campaign_id is not null do nothing;
  get diagnostics created = row_count;

  select count(*)::integer into total from public.platform_notifications where campaign_id = campaign_uuid;

  update public.admin_notification_campaigns set
    status = 'completed', sent_at = coalesce(sent_at, now()), published_at = now(), published_by = auth.uid(),
    estimated_audience = total, delivery_count = total, last_error = null, updated_at = now()
  where id = campaign_uuid returning * into campaign;

  perform public.admin_log_action('notification.campaign_published', campaign.sector, 'notification_campaign', campaign.id, null, '',
    null, to_jsonb(campaign), jsonb_build_object('recipientRowsCreated', created, 'scheduled', auth.uid() is null));
  return campaign;
end;
$function$;

-- Company campaigns: the owner and the team members who can open the company
-- dashboard (their campaign inbox and screen). An operator-only member never
-- sees that dashboard. Everything else is unchanged.
create or replace function public.admin_notification_user_matches_target(input_user_id uuid, target_path text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $function$
declare
  parts text[] := string_to_array(lower(btrim(coalesce(target_path, ''))), '.');
  area text := coalesce(nullif(parts[2], ''), 'general');
  kind text := coalesce(nullif(parts[3], ''), 'all');
  vehicle text := coalesce(nullif(parts[4], ''), 'all');
begin
  if target_path is null or btrim(target_path) = '' or lower(btrim(target_path)) = 'all' then return true; end if;
  if parts[1] in ('platform', 'explore') then return true; end if;

  if parts[1] = 'urmall' then
    if area in ('sellers', 'seller', 'seller_dashboard') then
      return exists (
        select 1
        from public.marketplace_businesses business
        where (
            business.user_id = input_user_id
            or exists (
              select 1 from public.marketplace_business_admins administrator
              where administrator.business_id = business.id
                and administrator.user_id = input_user_id
                and administrator.status = 'accepted'
            )
          )
          and (
            kind = 'all'
            or (case lower(coalesce(business.business_kind, 'retail')) when 'hotel' then 'property_agent' else lower(coalesce(business.business_kind, 'retail')) end) = kind
          )
      );
    end if;
    if area in ('buyers', 'buyer', 'buyer_dashboard') then
      return exists (select 1 from public.marketplace_orders purchase where purchase.buyer_id = input_user_id)
        or exists (select 1 from public.marketplace_customer_messages message where message.buyer_id = input_user_id);
    end if;
    return public.admin_notification_user_matches_target(input_user_id, 'urmall.buyers')
      or public.admin_notification_user_matches_target(input_user_id, 'urmall.sellers.all');
  end if;

  if parts[1] = 'nearby_area' then
    return public.admin_notification_user_matches_target(input_user_id, 'urride.general');
  end if;

  if parts[1] = 'urride' then
    if area in ('operator', 'operator_dashboard') then
      return exists (
        select 1
        from public.transport_operators operator
        join public.transport_fleets fleet on fleet.operator_id = operator.id
        where operator.user_id = input_user_id
          and (
            kind = 'all'
            or (kind = 'transport' and lower(coalesce(fleet.service_category::text, '')) in ('transport', 'both'))
            or (kind = 'delivery' and lower(coalesce(fleet.service_category::text, '')) in ('delivery', 'both'))
          )
          and (
            vehicle = 'all'
            or (vehicle in ('motorbike', 'motorcycle') and lower(coalesce(fleet.fleet_type::text, '')) in ('motorcycle', 'motorbike'))
            or (vehicle = 'tricycle' and lower(coalesce(fleet.fleet_type::text, '')) = 'tricycle')
            or (vehicle = 'taxi' and lower(coalesce(fleet.fleet_type::text, '')) in ('car', 'taxi'))
            or (vehicle = 'van' and lower(coalesce(fleet.fleet_type::text, '')) in ('car', 'van'))
          )
      );
    end if;
    if area in ('company', 'company_dashboard') then
      return exists (
        select 1
        from public.transport_companies company
        where (
            company.owner_user_id = input_user_id
            or exists (
              select 1 from public.transport_company_members member
              where member.company_id = company.id and member.user_id = input_user_id and member.status = 'active'
                and public.transport_company_user_has_permission(company.id, 'view_company_hq', input_user_id)
            )
          )
          and (
            kind = 'all'
            or exists (
              select 1 from public.transport_company_fleets fleet
              where fleet.company_id = company.id
                and (
                  (kind = 'transport' and fleet.service_category in ('Ride only', 'Ride and delivery'))
                  or (kind = 'delivery' and fleet.service_category in ('Delivery only', 'Ride and delivery'))
                  or (kind = 'rental' and fleet.service_category = 'Rental')
                )
            )
          )
      );
    end if;
    if area = 'passenger' then
      return exists (select 1 from public.transport_trips trip where trip.passenger_id = input_user_id);
    end if;
    return public.admin_notification_user_matches_target(input_user_id, 'urride.passenger')
      or public.admin_notification_user_matches_target(input_user_id, 'urride.operator.all')
      or public.admin_notification_user_matches_target(input_user_id, 'urride.company_dashboard.all');
  end if;

  return false;
end;
$function$;

-- Where a tapped campaign alert goes: what its button opens; without a button
-- (or for a web link, which stays on the button), the inbox it was sent to.
-- Routes an older app does not know fall back to a safe screen there
-- (pushTapRoute in src/Backend/services/nativePushLogic.js).
create or replace function public.push_campaign_action_route(p_sector text, p_target text, p_data jsonb, p_config jsonb)
returns text
language plpgsql
immutable
set search_path = public, pg_temp
as $function$
declare
  v_target text := btrim(coalesce(p_target, ''));
  v_data jsonb := coalesce(p_data, '{}'::jsonb);
  v_uuid constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_entity text := coalesce(v_data ->> 'postId', v_data ->> 'userId', v_data ->> 'productId', v_data ->> 'businessId', '');
begin
  if v_target in ('notifications', 'messages', 'explore:urfeed', 'explore:swip-tab',
                  'urmall', 'urmall:orders', 'urmall:messages', 'urmall:business', 'urmall:business-messages',
                  'urride', 'urride:notifications', 'urride:trips', 'urride:operator-dashboard',
                  'urride:company-dashboard', 'urride:nearby-area') then
    return v_target;
  end if;
  if v_target = 'settings' then return 'explore:settings'; end if;
  if v_target = 'verification' then return 'explore:profile'; end if;
  if v_entity ~ v_uuid then
    if v_target in ('explore:post', 'explore:swip', 'urmall:product', 'urmall:store') then
      return v_target || ':' || lower(v_entity);
    end if;
    if v_target = 'profile' then return 'explore:person:' || lower(v_entity); end if;
  end if;
  return case coalesce(p_config ->> 'inbox', '')
    when 'urmall.seller' then 'urmall:business'
    when 'urride.operator' then 'urride:operator-dashboard'
    when 'urride.company' then 'urride:company-dashboard'
    else public.push_campaign_route(p_sector)
  end;
end;
$function$;

revoke all on function public.push_campaign_action_route(text, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.push_campaign_action_route(text, text, jsonb, jsonb) to service_role;

create or replace function public.push_queue_campaign_notifications()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
begin
  begin
    insert into public.push_outbox (user_id, title, body, route, kind, dedupe_key)
    select delivery.user_id,
           coalesce(nullif(public.push_short_text(delivery.data ->> 'title', 100), ''), 'KunThai'),
           public.push_short_text(delivery.data ->> 'body', 180),
           public.push_campaign_action_route(delivery.data ->> 'sector', delivery.data ->> 'action_target',
                                             delivery.data -> 'action_data', delivery.data -> 'display_config'),
           'announcement',
           'campaign:' || (delivery.data ->> 'campaign_id') || ':' || delivery.user_id::text
    from (
      select inserted.user_id, to_jsonb(inserted) as data
      from new_platform_notifications inserted
      where inserted.campaign_id is not null
    ) delivery
    where coalesce(delivery.data -> 'channels', '[]'::jsonb) ? 'push'
      and coalesce((delivery.data ->> 'expires_at')::timestamptz > now(), true)
      and public.push_campaign_recipient_allows(delivery.user_id, delivery.data ->> 'category')
    on conflict (dedupe_key) do nothing;
  exception when others then
    raise warning 'push_queue_campaign_notifications skipped: %', sqlerrm;
  end;
  return null;
end;
$function$;

-- 3. UrMall ---------------------------------------------------------------------

-- The owner manages every product of the shop, whoever added it. (Before, a
-- product with an admin's user_id could not be paused or changed by the owner.)
drop policy if exists "business owners manage products" on public.marketplace_products;
create policy "business owners manage products" on public.marketplace_products
for all
using (exists (
  select 1 from public.marketplace_businesses b
  where b.id = marketplace_products.business_id and b.user_id = (select auth.uid())
))
with check (exists (
  select 1 from public.marketplace_businesses b
  where b.id = marketplace_products.business_id and b.user_id = (select auth.uid())
));

-- An admin who handles orders answers for the shop, like the owner: the buyer
-- can then review. Never the buyer themself.
create or replace function public.mark_marketplace_seller_response()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  actor_answers_for_business boolean := false;
begin
  if tg_op = 'INSERT' then
    new.seller_responded_at := null;
    return new;
  end if;

  if auth.uid() is null then
    return new;
  end if;

  actor_answers_for_business := auth.uid() is distinct from old.buyer_id and (
    exists (
      select 1
      from public.marketplace_businesses business
      where business.id = new.business_id
        and business.user_id = auth.uid()
    )
    or public.has_urmall_admin_responsibility(new.business_id, 'dashboardAccess')
  );

  if actor_answers_for_business
    and new.status is distinct from old.status
    and new.status in ('shipped', 'completed', 'cancelled', 'refunded')
  then
    new.seller_responded_at := coalesce(old.seller_responded_at, now());
  else
    new.seller_responded_at := old.seller_responded_at;
  end if;

  return new;
end;
$function$;

-- Who hears about a new order: the owner and the accepted admins who handle
-- orders; never the person who placed it.
create or replace function public.urmall_order_alert_recipients(p_business uuid, p_buyer uuid)
returns table (user_id uuid, is_owner boolean)
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  select business.user_id, true
  from public.marketplace_businesses business
  where business.id = p_business
    and business.user_id is not null
    and business.user_id is distinct from p_buyer
  union
  select admin.user_id, false
  from public.marketplace_business_admins admin
  join public.marketplace_businesses business on business.id = admin.business_id
  where admin.business_id = p_business
    and admin.status = 'accepted'
    and admin.responsibilities ->> 'dashboardAccess' = 'true'
    and admin.user_id is not null
    and admin.user_id is distinct from p_buyer
    and admin.user_id is distinct from business.user_id;
$function$;

revoke all on function public.urmall_order_alert_recipients(uuid, uuid) from public, anon, authenticated;

create or replace function public.push_queue_urmall_new_order()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_body text;
begin
  begin
    v_body := public.push_short_text(coalesce(nullif(btrim(coalesce(to_jsonb(new) ->> 'preview', '')), ''), 'You received a new order'), 120)
      || case when new.total_amount is not null
           then ' - ' || coalesce(nullif(to_jsonb(new) ->> 'currency', '') || ' ', '') || new.total_amount::text
           else '' end;
    insert into public.push_outbox (user_id, title, body, route, kind, dedupe_key)
    select recipient.user_id, 'New UrMall order', public.push_short_text(v_body, 180), 'urmall:business', 'urmall_order',
           'urmall_new_order:' || new.id::text || case when recipient.is_owner then '' else ':' || recipient.user_id::text end
    from public.urmall_order_alert_recipients(new.business_id, new.buyer_id) recipient
    where public.push_recipient_allows(recipient.user_id, 'commerce', null, null, null)
    on conflict (dedupe_key) do nothing;
  exception when others then
    raise warning 'push_queue_urmall_new_order skipped: %', sqlerrm;
  end;
  return new;
end;
$function$;

create or replace function public.notify_push_on_marketplace_order()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  recipients uuid[];
begin
  select array_agg(recipient.user_id) into recipients
  from public.urmall_order_alert_recipients(new.business_id, new.buyer_id) recipient;
  if recipients is null then
    return new;
  end if;

  perform public.send_kunthai_push(
    recipients,
    'New UrMall order',
    left(coalesce(nullif(new.preview, ''), 'You received a new order'), 120)
      || case when new.total_amount is not null then ' - ' || coalesce(new.currency, '') || ' ' || new.total_amount::text else '' end,
    'orders',
    'kunthai-order'
  );
  return new;
exception when others then
  return new;
end;
$function$;

-- 4. UrRide company roles -------------------------------------------------------

-- A name for company activity rows and notices.
create or replace function public.transport_company_person_name(p_company uuid, p_user uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  select coalesce(
    (select nullif(btrim(member.full_name), '') from public.transport_company_members member
      where member.company_id = p_company and member.user_id = p_user limit 1),
    (select nullif(btrim(profile.display_name), '') from public.explore_profiles profile where profile.user_id = p_user limit 1),
    'Fleet HQ');
$function$;

revoke all on function public.transport_company_person_name(uuid, uuid) from public, anon, authenticated;

-- A fleet manager's added or changed vehicle is recorded like an operator
-- manager's changes (the owner is told; see push_queue_urride_company_activity).
-- Before, this record was refused and the whole save failed.
drop policy if exists "delegated staff can create company activities" on public.transport_company_activities;
create policy "delegated staff can create company activities" on public.transport_company_activities
for insert to authenticated
with check (
  actor_user_id = (select auth.uid())
  and (
    public.transport_company_user_has_permission(company_id, 'manage_operators', (select auth.uid()))
    or public.transport_company_user_has_permission(company_id, 'manage_fleets', (select auth.uid()))
  )
);

-- Assigning a team operator to a vehicle: unchanged, plus the activity record.
create or replace function public.assign_transport_company_operator_vehicle(p_company_fleet_id uuid, p_operator_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_fleet public.transport_company_fleets%rowtype;
  v_invite public.transport_company_operator_invites%rowtype;
  v_current text;
  v_now timestamptz := now();
begin
  if auth.uid() is null then raise exception 'Sign in to assign operators.'; end if;

  select * into v_fleet from public.transport_company_fleets where id = p_company_fleet_id for update;
  if v_fleet.id is null then raise exception 'This vehicle no longer exists. Refresh Fleet HQ.'; end if;
  if lower(coalesce(v_fleet.service_category, '')) = 'rental' then
    raise exception 'Rental vehicles are managed by the company and cannot have an operator.';
  end if;
  if not (public.transport_company_user_has_permission(v_fleet.company_id, 'manage_operators', auth.uid())
    or public.transport_company_user_has_permission(v_fleet.company_id, 'manage_fleets', auth.uid())) then
    raise exception 'Only the company owner or a manager can assign operators.';
  end if;

  -- The operator must already be on the team: their accepted invitation.
  select invite.* into v_invite
  from public.transport_company_operator_invites invite
  left join public.transport_operators operator on operator.id = invite.operator_id
  where invite.company_id = v_fleet.company_id
    and invite.status = 'accepted'
    and coalesce(invite.operator_user_id, operator.user_id) = p_operator_user_id
  order by invite.updated_at desc
  limit 1
  for update of invite;
  if v_invite.id is null then
    -- Not on the team (or left it): the caller sends a vehicle invitation.
    raise exception 'operator_not_on_team' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from public.transport_company_members member
    where member.company_id = v_fleet.company_id and member.user_id = p_operator_user_id
      and (member.status <> 'active' or coalesce(member.service_status, 'active') <> 'active')
  ) then
    raise exception 'This operator is suspended or removed. Restore them before assigning a vehicle.';
  end if;

  if v_invite.company_fleet_id = p_company_fleet_id then
    return jsonb_build_object('ok', true, 'inviteId', v_invite.id, 'companyFleetId', p_company_fleet_id, 'unchanged', true);
  end if;
  if v_invite.company_fleet_id is not null then
    select coalesce(nullif(btrim(fleet.fleet_name), ''), nullif(btrim(fleet.plate_number), ''), fleet.fleet_code)
    into v_current from public.transport_company_fleets fleet where fleet.id = v_invite.company_fleet_id;
    raise exception '% already drives %. Remove them from that vehicle first.',
      coalesce(nullif(v_invite.operator_name, ''), 'This operator'), coalesce(v_current, 'another vehicle');
  end if;

  -- Anyone still invited to drive this vehicle is no longer needed.
  update public.transport_company_operator_invites
  set status = 'revoked', updated_at = v_now
  where company_fleet_id = p_company_fleet_id and status = 'pending' and id <> v_invite.id;

  -- Giving the accepted invitation its vehicle runs the usual assignment
  -- triggers: one operator per vehicle, the live vehicle record, the
  -- "Vehicle assigned to you" notice.
  update public.transport_company_operator_invites
  set company_fleet_id = p_company_fleet_id, fleet_code = v_fleet.fleet_code, updated_at = v_now
  where id = v_invite.id;

  insert into public.transport_company_activities (company_id, actor_user_id, activity_type, title, body, metadata)
  values (
    v_fleet.company_id, auth.uid(), 'vehicle_operator_assigned', 'Vehicle assigned',
    public.transport_company_person_name(v_fleet.company_id, auth.uid()) || ' assigned '
      || coalesce(nullif(btrim(v_invite.operator_name), ''), 'an operator') || ' to '
      || coalesce(nullif(btrim(v_fleet.fleet_name), ''), nullif(btrim(v_fleet.plate_number), ''), v_fleet.fleet_code, 'a vehicle') || '.',
    jsonb_build_object('companyFleetId', v_fleet.id, 'operatorUserId', p_operator_user_id, 'inviteId', v_invite.id)
  );

  return jsonb_build_object('ok', true, 'inviteId', v_invite.id, 'companyFleetId', p_company_fleet_id);
end;
$function$;

-- The company's activity line for a trip change. When Fleet HQ declined the
-- booking (dispatch_transport_company_trip), it names that person instead of
-- saying the operator did it.
create or replace function public.transport_company_record_trip_status_action()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  assigned_company_id uuid;
  assigned_operator_name text;
  dispatched_by text := nullif(btrim(coalesce(current_setting('kunthai.dispatch_actor', true), '')), '');
  action_label text;
begin
  if new.status is not distinct from old.status then
    return new;
  end if;

  select fleet.company_id, operator.full_name
  into assigned_company_id, assigned_operator_name
  from public.transport_fleets fleet
  join public.transport_operators operator on operator.id = fleet.operator_id
  where fleet.id = new.fleet_id
    and fleet.company_fleet_id is not null;

  if assigned_company_id is null then
    return new;
  end if;

  action_label := case new.status
    when 'accepted' then 'accepted the booking'
    when 'arrived' then 'marked arrival at pickup'
    when 'start_requested' then 'requested passenger approval to start'
    when 'in_progress' then 'started the trip'
    when 'paused' then 'paused the trip'
    when 'completed' then 'completed the trip'
    when 'cancelled' then 'declined or cancelled the booking'
    when 'declined' then 'declined the booking'
    else 'updated the trip to ' || replace(new.status, '_', ' ')
  end;
  if dispatched_by is not null and new.status in ('cancelled', 'declined') then
    action_label := 'declined the booking of ' || coalesce(nullif(assigned_operator_name, ''), 'a company operator');
  end if;

  insert into public.transport_company_activities (
    company_id,
    actor_user_id,
    activity_type,
    title,
    body,
    metadata
  ) values (
    assigned_company_id,
    auth.uid(),
    'trip_status_updated',
    'Company trip updated',
    coalesce(dispatched_by, nullif(assigned_operator_name, ''), 'Company operator') || ' ' || action_label ||
      ' for ' || coalesce(nullif(new.passenger_name, ''), 'a passenger') || '.',
    jsonb_build_object(
      'tripId', new.id,
      'fleetId', new.fleet_id,
      'operatorName', assigned_operator_name,
      'passengerName', new.passenger_name,
      'previousStatus', old.status,
      'status', new.status,
      'updatedAt', new.updated_at
    )
  );

  return new;
end;
$function$;

-- Can this company vehicle take that waiting booking right now?
--   'available'  yes
--   'offline'    its operator is not online
--   'busy'       its operator is on another trip
--   'suspended'  the vehicle or operator cannot work now
--   'other_type' another kind of vehicle, or it does not take this service
-- The passenger chose the kind of vehicle and was shown its fare, so a booking
-- only moves to the same kind.
create or replace function public.transport_dispatch_fleet_state(p_trip public.transport_trips, p_fleet uuid)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_from public.transport_fleets%rowtype;
  v_to public.transport_fleets%rowtype;
  v_company_fleet public.transport_company_fleets%rowtype;
  v_operator_user uuid;
  v_delivery boolean := coalesce(p_trip.trip_type, p_trip.trip_mode) = 'delivery';
begin
  select * into v_from from public.transport_fleets where id = p_trip.fleet_id;
  select * into v_to from public.transport_fleets where id = p_fleet;
  select * into v_company_fleet from public.transport_company_fleets where id = v_to.company_fleet_id;
  if v_to.id is null or v_company_fleet.id is null or v_to.company_id is distinct from v_from.company_id then
    return 'suspended';
  end if;
  if v_to.fleet_type is distinct from v_from.fleet_type
     or (v_delivery and not coalesce(v_to.accepts_delivery, false))
     or (not v_delivery and not coalesce(v_to.accepts_ride, false)) then
    return 'other_type';
  end if;
  select operator.user_id into v_operator_user from public.transport_operators operator where operator.id = v_to.operator_id;
  if v_operator_user is null
     or v_operator_user = p_trip.passenger_id
     or v_company_fleet.archived_at is not null
     or coalesce(v_company_fleet.plan_suspended, false)
     or v_company_fleet.operator_id is distinct from v_to.operator_id
     or lower(coalesce(v_company_fleet.service_category, '')) = 'rental'
     or public.transport_fleet_blocked(v_to.id, 'trips')
     or exists (
       select 1 from public.transport_company_members member
       where member.company_id = v_to.company_id and member.user_id = v_operator_user
         and (member.status <> 'active' or coalesce(member.service_status, 'active') <> 'active')
     ) then
    return 'suspended';
  end if;
  if coalesce(v_to.active_status, '') <> 'active' then
    return 'offline';
  end if;
  if not public.transport_pickup_is_later(p_trip.scheduled_at) and exists (
    select 1 from public.transport_trips other
    join public.transport_fleets other_fleet on other_fleet.id = other.fleet_id
    where other_fleet.operator_id = v_to.operator_id
      and other.id <> p_trip.id
      and other.status in ('accepted', 'arrived', 'start_requested', 'in_progress', 'paused')
      and public.transport_trip_working_now(other.status::text, other.scheduled_at, other.operator_on_way_at)
  ) then
    return 'busy';
  end if;
  return 'available';
end;
$function$;

revoke all on function public.transport_dispatch_fleet_state(public.transport_trips, uuid) from public, anon, authenticated;

-- The operators a waiting booking could move to, for the dispatcher's list.
create or replace function public.transport_company_dispatch_options(p_trip uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_trip public.transport_trips%rowtype;
  v_company uuid;
begin
  if auth.uid() is null then raise exception 'Sign in to manage bookings.' using errcode = '42501'; end if;
  select * into v_trip from public.transport_trips where id = p_trip;
  select fleet.company_id into v_company from public.transport_fleets fleet
  where fleet.id = v_trip.fleet_id and fleet.company_fleet_id is not null;
  if v_company is null or not public.transport_company_user_has_permission(v_company, 'dispatch_bookings', auth.uid()) then
    raise exception 'Only the company owner, an admin or a dispatcher can manage this booking.' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'waiting', v_trip.status in ('requested', 'waiting_operator', 'pending_confirmation'),
    'movable', v_trip.open_booking_id is null,
    'options', coalesce((
      select jsonb_agg(jsonb_build_object(
          'companyFleetId', entry.company_fleet_id,
          'operatorName', entry.operator_name,
          'fleetName', entry.fleet_name,
          'plateNumber', entry.plate_number,
          'status', entry.state
        ) order by array_position(array['available', 'busy', 'offline', 'suspended'], entry.state), entry.operator_name)
      from (
        select fleet.company_fleet_id,
               coalesce(nullif(btrim(operator.full_name), ''), 'Operator') as operator_name,
               fleet.fleet_name, fleet.plate_number,
               public.transport_dispatch_fleet_state(v_trip, fleet.id) as state
        from public.transport_fleets fleet
        join public.transport_company_fleets company_fleet on company_fleet.id = fleet.company_fleet_id
        join public.transport_operators operator on operator.id = fleet.operator_id
        where fleet.company_id = v_company
          and fleet.id <> v_trip.fleet_id
          and company_fleet.archived_at is null
          and company_fleet.operator_id = fleet.operator_id
      ) entry
      where entry.state <> 'other_type'
    ), '[]'::jsonb)
  );
end;
$function$;

revoke all on function public.transport_company_dispatch_options(uuid) from public, anon;
grant execute on function public.transport_company_dispatch_options(uuid) to authenticated, service_role;

-- A dispatcher (or the owner or a company admin) answers a waiting booking:
--   'decline'  the passenger is told, as when the operator declines
--   'move'     the booking goes to another operator of the company, who still
--              has to accept it; the fare the passenger agreed stays
create or replace function public.dispatch_transport_company_trip(p_trip uuid, p_action text, p_company_fleet_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_trip public.transport_trips%rowtype;
  v_from public.transport_fleets%rowtype;
  v_to public.transport_fleets%rowtype;
  v_from_name text;
  v_to_name text;
  v_state text;
  v_actor text;
  v_route text;
  v_passenger text;
begin
  if auth.uid() is null then raise exception 'Sign in to manage bookings.' using errcode = '42501'; end if;
  if coalesce(p_action, '') not in ('decline', 'move') then raise exception 'Unknown booking action.' using errcode = '22023'; end if;

  -- Locked first: if the operator is accepting at the same moment, one of the
  -- two waits and then sees the other's answer.
  select * into v_trip from public.transport_trips where id = p_trip for update;
  select * into v_from from public.transport_fleets where id = v_trip.fleet_id and company_fleet_id is not null;
  if v_from.company_id is null or not public.transport_company_user_has_permission(v_from.company_id, 'dispatch_bookings', auth.uid()) then
    raise exception 'Only the company owner, an admin or a dispatcher can manage this booking.' using errcode = '42501';
  end if;
  if v_trip.status not in ('requested', 'waiting_operator', 'pending_confirmation') then
    raise exception 'This booking is no longer waiting. Refresh the list.';
  end if;

  v_actor := public.transport_company_person_name(v_from.company_id, auth.uid());
  v_passenger := coalesce(nullif(btrim(v_trip.passenger_name), ''), 'A passenger');
  v_route := coalesce(nullif(v_trip.pickup_label, ''), 'pickup') || ' to ' || coalesce(nullif(v_trip.destination_label, ''), 'destination');
  select operator.full_name into v_from_name from public.transport_operators operator where operator.id = v_from.operator_id;

  if p_action = 'decline' then
    perform set_config('kunthai.dispatch_actor', v_actor, true);
    update public.transport_trips set status = 'cancelled', ended_by = 'operator' where id = v_trip.id;
    perform set_config('kunthai.dispatch_actor', '', true);
    if v_from.operator_id is not null then
      insert into public.transport_operator_alerts (operator_id, fleet_id, alert_type, title, body, action_label, action_target)
      values (v_from.operator_id, v_from.id, 'system', 'Your company declined a booking',
              v_passenger || ', ' || v_route, 'Open trip', v_trip.id::text);
    end if;
  else
    if v_trip.open_booking_id is not null then
      raise exception 'Several operators already have this request. It cannot be moved.';
    end if;
    select * into v_to from public.transport_fleets
    where company_fleet_id = p_company_fleet_id and company_id = v_from.company_id
    limit 1;
    if v_to.id is null or v_to.id = v_from.id then
      raise exception 'Choose another operator of this company.';
    end if;
    -- The same lock an operator's own accept takes.
    perform 1 from public.transport_operators where id = v_to.operator_id for update;
    v_state := public.transport_dispatch_fleet_state(v_trip, v_to.id);
    if v_state <> 'available' then
      raise exception '%', case v_state
        when 'offline' then 'This operator is offline now. Choose another operator.'
        when 'busy' then 'This operator is on another trip. Choose another operator.'
        when 'other_type' then 'This booking needs the same kind of vehicle.'
        else 'This operator cannot take bookings now. Choose another operator.' end;
    end if;
    select operator.full_name into v_to_name from public.transport_operators operator where operator.id = v_to.operator_id;

    update public.transport_trips set fleet_id = v_to.id where id = v_trip.id;

    update public.transport_operator_alerts
    set status = 'read', read_at = coalesce(read_at, now())
    where operator_id = v_from.operator_id and action_target = v_trip.id::text
      and alert_type = 'passenger_waiting' and status = 'unread';
    if v_from.operator_id is not null then
      insert into public.transport_operator_alerts (operator_id, fleet_id, alert_type, title, body, action_label, action_target)
      values (v_from.operator_id, v_from.id, 'system', 'Booking moved to another operator',
              v_passenger || ', ' || v_route, null, null);
    end if;
    insert into public.transport_operator_alerts (operator_id, fleet_id, alert_type, title, body, action_label, action_target)
    values (v_to.operator_id, v_to.id, 'passenger_waiting', 'New booking request',
            concat_ws(' ', coalesce(v_trip.passenger_name, 'Passenger'), 'requested', coalesce(v_trip.title, v_trip.trip_type, 'transport'),
                      'from', coalesce(v_trip.pickup_label, 'pickup'), 'to', coalesce(v_trip.destination_label, 'destination')),
            'Open trip', v_trip.id::text);

    if v_trip.passenger_id is not null then
      insert into public.transport_passenger_notifications (passenger_id, trip_id, fleet_id, notification_type, title, body)
      values (v_trip.passenger_id, v_trip.id, v_to.id, 'trip_operator_changed', 'Your booking has a new operator',
              coalesce(nullif(btrim(v_to_name), ''), 'Another operator') || ' from the same company now has your request. Your fare stays the same.');
    end if;
    insert into public.transport_company_activities (company_id, actor_user_id, activity_type, title, body, metadata)
    values (v_from.company_id, auth.uid(), 'booking_moved', 'Booking moved',
            v_actor || ' moved the booking of ' || v_passenger || ' from ' || coalesce(nullif(btrim(v_from_name), ''), 'an operator')
              || ' to ' || coalesce(nullif(btrim(v_to_name), ''), 'another operator') || '.',
            jsonb_build_object('tripId', v_trip.id, 'fromFleetId', v_from.id, 'fleetId', v_to.id, 'operatorName', v_to_name,
                               'passengerName', v_trip.passenger_name));
  end if;

  return jsonb_build_object('ok', true, 'action', p_action, 'tripId', v_trip.id, 'operatorName', coalesce(v_to_name, ''));
end;
$function$;

revoke all on function public.dispatch_transport_company_trip(uuid, text, uuid) from public, anon;
grant execute on function public.dispatch_transport_company_trip(uuid, text, uuid) to authenticated, service_role;
