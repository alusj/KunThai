-- UrMall and Services chats in Explore Messages (2026-12-18).
--
-- 1. explore_conversations gets a topic: a chat about one item a person sells
--    ("From people" listing, topic_kind 'item') or about one service provider
--    (topic_kind 'service'). A buyer gets one chat per item and a customer one
--    chat per provider, apart from any personal chat the two people already
--    have. Explore Messages lists them under UrMall and Services, not in the
--    main inbox.
-- 2. get_or_create_urmall_topic_conversation opens (or creates) that chat. It
--    never arrives as a message request and does not apply the seller's
--    "who can message me" setting (they chose to sell or offer a service);
--    blocks still apply. The seller / provider opens an existing chat with a
--    buyer by naming them (p_with); a provider may also start one with a
--    customer who sent them a job request.
-- 3. Only that function can set the topic columns (guard trigger), and keys
--    starting with "item:" / "service:" are reserved for it.
-- 4. get_or_create_explore_direct_conversation ignores topic and Space chats,
--    so a personal chat is never mixed with an item chat.
-- 5. list_explore_conversations also returns the topic.
-- 6. Message pushes in a topic chat say who wrote about what:
--    "Abu sent you a message about iPhone 13".
-- 7. Service job updates now go to the Notifications list
--    (platform_notifications, which also queues the phone push) and say who
--    did what about which service. The push still opens the job.
-- 8. Chats whose first message carries the item / service card (sent from
--    "Message seller" before this change) become topic chats.

-- ---------------------------------------------------------------------------
-- 1. Topic columns
-- ---------------------------------------------------------------------------
alter table public.explore_conversations
  add column if not exists topic_kind text,
  add column if not exists topic_id uuid,
  add column if not exists topic_owner_id uuid,
  add column if not exists topic jsonb not null default '{}'::jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'explore_conversations_topic_check'
      and conrelid = 'public.explore_conversations'::regclass
  ) then
    alter table public.explore_conversations
      add constraint explore_conversations_topic_check check (
        (topic_kind is null and topic_id is null and topic_owner_id is null)
        or (topic_kind in ('item', 'service') and topic_id is not null and topic_owner_id is not null)
      );
  end if;
end;
$$;

create index if not exists explore_conversations_topic_idx
  on public.explore_conversations (topic_kind, topic_id)
  where topic_kind is not null;

-- ---------------------------------------------------------------------------
-- 3. Guard: topic columns only through get_or_create_urmall_topic_conversation
-- ---------------------------------------------------------------------------
create or replace function public.explore_guard_conversation_topic()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if coalesce(current_setting('kunthai.topic_chat', true), '') = 'on' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.topic_kind := null;
    new.topic_id := null;
    new.topic_owner_id := null;
    new.topic := '{}'::jsonb;
    if new.conversation_key like 'item:%' or new.conversation_key like 'service:%' then
      new.conversation_key := null;
    end if;
  else
    new.topic_kind := old.topic_kind;
    new.topic_id := old.topic_id;
    new.topic_owner_id := old.topic_owner_id;
    new.topic := old.topic;
    if old.topic_kind is not null then
      new.conversation_key := old.conversation_key;
      new.request := false;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists explore_conversations_guard_topic on public.explore_conversations;
create trigger explore_conversations_guard_topic
  before insert or update on public.explore_conversations
  for each row execute function public.explore_guard_conversation_topic();

-- English service names for pushes and the chat's stored title (the app shows
-- the reader's language from the category keys).
create or replace function public.urmall_service_label(p_key text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select case coalesce(p_key, '')
    when 'carpentry' then 'Carpentry'
    when 'plumbing' then 'Plumbing'
    when 'electrical' then 'Electrical work'
    when 'painting' then 'Painting'
    when 'building' then 'Building & masonry'
    when 'welding' then 'Welding & metalwork'
    when 'auto_repair' then 'Car repair'
    when 'cooling' then 'AC & fridge repair'
    when 'device_repair' then 'Phone & computer repair'
    when 'cleaning' then 'Cleaning'
    when 'moving' then 'Moving & delivery'
    when 'tailoring' then 'Tailoring'
    when 'hair_beauty' then 'Hair & beauty'
    when 'tutoring' then 'Tutoring & lessons'
    when 'photography' then 'Photography'
    when 'gardening' then 'Gardening'
    when 'other_skill' then 'Other skills'
    else coalesce(nullif(initcap(replace(p_key, '_', ' ')), ''), 'Service')
  end
$$;

create or replace function public.urmall_service_topic_title(p_categories text[])
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select coalesce(
    (select string_agg(public.urmall_service_label(category.key), ', ' order by category.position)
     from unnest(coalesce(p_categories, '{}'::text[])) with ordinality as category(key, position)),
    'Service'
  )
$$;

-- ---------------------------------------------------------------------------
-- 2. Open the chat about an item or a provider
-- ---------------------------------------------------------------------------
drop function if exists public.get_or_create_urmall_topic_conversation(text, uuid);

create or replace function public.get_or_create_urmall_topic_conversation(p_kind text, p_topic uuid, p_with uuid default null)
returns public.explore_conversations
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_owner uuid;
  v_customer uuid;
  v_open boolean := false;
  v_topic jsonb;
  v_key text;
  v_row public.explore_conversations;
  v_listing public.marketplace_personal_listings;
  v_profile public.service_profiles;
begin
  if v_actor is null then
    raise exception 'Authentication is required to message.' using errcode = '28000';
  end if;

  if p_kind = 'item' then
    select * into v_listing from public.marketplace_personal_listings where id = p_topic;
    if v_listing.id is null then
      raise exception 'KT_TOPIC_MISSING' using errcode = 'P0002';
    end if;
    v_owner := v_listing.seller_id;
    v_open := v_listing.status in ('active', 'awaiting_reply');
    v_topic := jsonb_build_object(
      'title', v_listing.title,
      'price', v_listing.price,
      'currency', v_listing.currency,
      'imageUrl', coalesce(v_listing.image_urls ->> 0, '')
    );
  elsif p_kind = 'service' then
    select * into v_profile from public.service_profiles where user_id = p_topic;
    if v_profile.user_id is null then
      raise exception 'KT_TOPIC_MISSING' using errcode = 'P0002';
    end if;
    v_owner := v_profile.user_id;
    v_open := v_profile.status = 'live';
    v_topic := jsonb_build_object(
      'title', public.urmall_service_topic_title(v_profile.categories),
      'categories', to_jsonb(v_profile.categories),
      'imageUrl', coalesce(v_profile.portfolio_urls ->> 0, '')
    );
  else
    raise exception 'KT_TOPIC_KIND' using errcode = '22023';
  end if;

  -- The buyer / customer side of the chat.
  if v_owner = v_actor then
    if p_with is null or p_with = v_actor then
      raise exception 'KT_TOPIC_OWN' using errcode = '22023';
    end if;
    v_customer := p_with;
  else
    v_customer := v_actor;
  end if;

  v_key := p_kind || ':' || p_topic::text || ':' || v_customer::text;
  perform set_config('kunthai.topic_chat', 'on', true);

  select * into v_row from public.explore_conversations where conversation_key = v_key;
  if v_row.id is not null then
    -- Keep the title, price and picture current without moving the chat up
    -- the list when nothing changed.
    if v_row.topic is distinct from v_topic then
      update public.explore_conversations
      set topic = v_topic
      where id = v_row.id
      returning * into v_row;
    end if;
  else
    -- The seller only answers chats buyers opened; a provider may also start
    -- one with a customer who sent them a job request.
    if v_owner = v_actor and not (
      p_kind = 'service'
      and exists (
        select 1 from public.service_job_requests job
        where job.provider_id = v_actor and job.customer_id = v_customer
      )
    ) then
      raise exception 'KT_TOPIC_OWN' using errcode = '22023';
    end if;
    -- A new chat needs the item still for sale / the provider still live.
    if v_customer = v_actor and not v_open then
      raise exception 'KT_TOPIC_CLOSED' using errcode = 'P0001';
    end if;
    if public.urmall_people_account_blocked(v_actor) then
      raise exception 'KT_PEOPLE_ACCOUNT_BLOCKED' using errcode = '42501';
    end if;
    insert into public.explore_conversations (
      created_by, participant_ids, conversation_key, request,
      topic_kind, topic_id, topic_owner_id, topic, updated_at
    )
    values (
      v_actor,
      array[least(v_customer, v_owner), greatest(v_customer, v_owner)],
      v_key,
      false,
      p_kind,
      p_topic,
      v_owner,
      v_topic,
      timezone('utc', now())
    )
    on conflict (conversation_key) where conversation_key is not null
    do update set topic = excluded.topic
    returning * into v_row;
  end if;

  insert into public.explore_conversation_members (conversation_id, user_id)
  values (v_row.id, v_customer), (v_row.id, v_owner)
  on conflict (conversation_id, user_id) do nothing;

  perform set_config('kunthai.topic_chat', 'off', true);
  return v_row;
end;
$$;

revoke all on function public.get_or_create_urmall_topic_conversation(text, uuid, uuid) from public, anon;
grant execute on function public.get_or_create_urmall_topic_conversation(text, uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. The personal (direct) chat skips topic and Space chats
-- ---------------------------------------------------------------------------
create or replace function public.get_or_create_explore_direct_conversation(
  recipient_user_id uuid
)
returns public.explore_conversations
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  actor_user_id uuid := auth.uid();
  canonical_participants uuid[];
  canonical_key text;
  selected_conversation public.explore_conversations;
  recipient_message_mode text;
  recipient_follows_actor boolean := false;
  should_request boolean := true;
begin
  if actor_user_id is null then
    raise exception 'Authentication is required to create a conversation.' using errcode = '28000';
  end if;

  if recipient_user_id is null or recipient_user_id = actor_user_id then
    raise exception 'A different recipient is required.' using errcode = '22023';
  end if;

  if not exists (select 1 from auth.users where id = recipient_user_id) then
    raise exception 'The recipient account does not exist.' using errcode = '22023';
  end if;

  canonical_participants := array[
    least(actor_user_id, recipient_user_id),
    greatest(actor_user_id, recipient_user_id)
  ];
  canonical_key := array_to_string(canonical_participants, '__');

  select conversation.*
  into selected_conversation
  from public.explore_conversations conversation
  -- A chat about an item or a service (topic_kind) or a Space thread is never
  -- the two people's personal chat.
  where conversation.topic_kind is null
    and conversation.space_id is null
    and (
      conversation.conversation_key = canonical_key
      or (
        cardinality(conversation.participant_ids) = 2
        and conversation.participant_ids @> canonical_participants
        and conversation.participant_ids <@ canonical_participants
      )
      or conversation.id in (
        select member.conversation_id
        from public.explore_conversation_members member
        group by member.conversation_id
        having count(distinct member.user_id) = 2
          and count(distinct member.user_id) filter (where member.user_id = any(canonical_participants)) = 2
      )
    )
  order by (conversation.conversation_key = canonical_key) desc, conversation.created_at
  limit 1;

  if selected_conversation.id is null then
    if to_regclass('public.explore_user_privacy_settings') is not null then
      execute $privacy$
        select nullif(lower(settings->>'allowMessages'), '')
        from public.explore_user_privacy_settings
        where user_id = $1
      $privacy$
      into recipient_message_mode
      using recipient_user_id;
    end if;
    -- Never saved: open inbox, strangers arrive as message requests.
    recipient_message_mode := coalesce(recipient_message_mode, 'everyone');

    select exists (
      select 1 from public.explore_follows
      where follower_id = recipient_user_id and following_id = actor_user_id
    ) into recipient_follows_actor;

    if recipient_message_mode = 'none' then
      raise exception 'This account is not accepting new messages.' using errcode = '42501';
    end if;

    -- "Connections": the recipient must follow the sender.
    if recipient_message_mode = 'followers' and not recipient_follows_actor then
      raise exception 'Only connections can chat' using errcode = '42501',
        hint = 'The recipient only accepts new conversations from people they follow.';
    end if;

    should_request := not recipient_follows_actor;

    insert into public.explore_conversations (
      created_by,
      participant_ids,
      conversation_key,
      request,
      updated_at
    )
    values (
      actor_user_id,
      canonical_participants,
      canonical_key,
      should_request,
      timezone('utc', now())
    )
    on conflict (conversation_key) where conversation_key is not null
    do update set updated_at = public.explore_conversations.updated_at
    returning * into selected_conversation;
  else
    update public.explore_conversations
    set participant_ids = canonical_participants,
        conversation_key = canonical_key,
        created_by = coalesce(created_by, actor_user_id)
    where id = selected_conversation.id
    returning * into selected_conversation;
  end if;

  insert into public.explore_conversation_members (conversation_id, user_id)
  values
    (selected_conversation.id, actor_user_id),
    (selected_conversation.id, recipient_user_id)
  on conflict (conversation_id, user_id) do nothing;

  return selected_conversation;
end;
$$;

revoke all on function public.get_or_create_explore_direct_conversation(uuid) from public, anon;
grant execute on function public.get_or_create_explore_direct_conversation(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. The inbox list returns the topic (new columns at the end; older apps
--    ignore them)
-- ---------------------------------------------------------------------------
drop function if exists public.list_explore_conversations(uuid, integer);

create function public.list_explore_conversations(p_space_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 200)
 RETURNS TABLE(id uuid, created_by uuid, participant_ids uuid[], member_ids uuid[], request boolean, space_id uuid, updated_at timestamp with time zone, last_message jsonb, unread_count integer, topic_kind text, topic_id uuid, topic_owner_id uuid, topic jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $$
  with caller as (
    select auth.uid() as uid
  ),
  conversations as (
    select conversation.*
    from public.explore_conversations conversation, caller
    where caller.uid is not null
      and (
        (
          p_space_id is null
          and (
            caller.uid = any(coalesce(conversation.participant_ids, '{}'::uuid[]))
            or exists (
              select 1 from public.explore_conversation_members member
              where member.conversation_id = conversation.id and member.user_id = caller.uid
            )
          )
        )
        or (
          p_space_id is not null
          and conversation.space_id = p_space_id
          and public.explore_space_can_reply_messages(p_space_id, caller.uid)
        )
      )
    order by conversation.updated_at desc
    limit greatest(1, least(coalesce(p_limit, 200), 500))
  )
  select
    conversation.id,
    conversation.created_by,
    coalesce(conversation.participant_ids, '{}'::uuid[]),
    coalesce((
      select array_agg(member.user_id order by member.created_at)
      from public.explore_conversation_members member
      where member.conversation_id = conversation.id
    ), '{}'::uuid[]),
    conversation.request,
    conversation.space_id,
    conversation.updated_at,
    (
      select to_jsonb(message)
      from public.explore_messages message
      where message.conversation_id = conversation.id
        and not exists (
          select 1 from public.explore_message_hidden hidden
          where hidden.message_id = message.id and hidden.user_id = (select uid from caller)
        )
      order by message.created_at desc
      limit 1
    ),
    (
      select count(*)::integer
      from public.explore_messages message
      where message.conversation_id = conversation.id
        and message.read = false
        and case
          when p_space_id is not null then message.sender_id = any(coalesce(conversation.participant_ids, '{}'::uuid[]))
          else message.sender_id <> (select uid from caller)
        end
        and not exists (
          select 1 from public.explore_message_hidden hidden
          where hidden.message_id = message.id and hidden.user_id = (select uid from caller)
        )
    ),
    conversation.topic_kind,
    conversation.topic_id,
    conversation.topic_owner_id,
    conversation.topic
  from conversations conversation
  order by conversation.updated_at desc;
$$;

revoke all on function public.list_explore_conversations(uuid, integer) from public, anon;
grant execute on function public.list_explore_conversations(uuid, integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Message pushes say who wrote about what
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.push_queue_explore_message()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
declare
  row_data jsonb := to_jsonb(new);
  media text := lower(coalesce(row_data ->> 'media_type', 'text'));
  sender_space uuid := public.explore_try_uuid(coalesce(row_data -> 'metadata', '{}'::jsonb) #>> '{actor,spaceId}');
  conversation_data jsonb;
  participants uuid[];
  sender_name text;
  preview text;
  recipient uuid;
  push_title text;
  topic_kind text;
  topic_title text;
begin
  if media = 'system' then
    return new;
  end if;

  begin
    select to_jsonb(conversation) into conversation_data
    from public.explore_conversations conversation
    where conversation.id = new.conversation_id;

    participants := coalesce(
      (select array_agg(public.explore_try_uuid(value))
       from jsonb_array_elements_text(coalesce(conversation_data -> 'participant_ids', '[]'::jsonb)) value),
      '{}'::uuid[]
    );

    select coalesce(nullif(btrim(profile.display_name), ''), 'KunThai')
    into sender_name
    from public.explore_profiles profile
    where profile.user_id = new.sender_id;
    sender_name := public.push_short_text(coalesce(sender_name, 'KunThai'), 60);

    -- A chat about an item or a service says what it is about:
    -- "Abu sent you a message about iPhone 13".
    topic_kind := nullif(conversation_data ->> 'topic_kind', '');
    topic_title := nullif(btrim(coalesce(conversation_data #>> '{topic,title}', '')), '');
    push_title := case
      when topic_kind is null then sender_name
      else public.push_short_text(
        sender_name || ' sent you a message about '
          || coalesce(public.push_short_text(topic_title, 60), case topic_kind when 'service' then 'your service' else 'your item' end),
        110)
    end;

    preview := case
      when coalesce(conversation_data ->> 'request', 'false') = 'true' then 'Sent you a message request'
      when media = 'image' then 'Sent a photo'
      when media = 'video' then 'Sent a video'
      when media = 'audio' then 'Sent a voice message'
      else coalesce(nullif(public.push_short_text(row_data ->> 'body', 140), ''), 'Sent a message')
    end;

    for recipient in
      select distinct candidate.user_id
      from (
        select unnest(participants) as user_id
        union
        select member.user_id
        from public.explore_conversation_members member
        where member.conversation_id = new.conversation_id
      ) candidate
      where candidate.user_id is not null
        and candidate.user_id is distinct from new.sender_id
    loop
      if public.push_recipient_allows(recipient, 'social', 'messages', new.sender_id, sender_space) then
        insert into public.push_outbox (user_id, title, body, route, kind, dedupe_key)
        values (recipient, push_title, preview, 'conversation:' || new.conversation_id::text, 'messages',
                'explore_message:' || new.id::text || ':' || recipient::text)
        on conflict (dedupe_key) do nothing;
      end if;
    end loop;
  exception when others then
    raise warning 'push_queue_explore_message skipped: %', sqlerrm;
  end;
  return new;
end;
$$;

CREATE OR REPLACE FUNCTION public.notify_push_on_message()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare
  recipients uuid[];
  preview text;
  push_title text := 'New message on KunThai';
  conversation_space uuid;
  conversation_participants uuid[];
  space_name text;
  conversation_topic_kind text;
  conversation_topic_title text;
  sender_name text;
begin
  select conversation.space_id, conversation.participant_ids,
         conversation.topic_kind, nullif(btrim(coalesce(conversation.topic ->> 'title', '')), '')
  into conversation_space, conversation_participants, conversation_topic_kind, conversation_topic_title
  from public.explore_conversations conversation
  where conversation.id = new.conversation_id;

  if conversation_space is not null then
    select space.name into space_name from public.explore_spaces space where space.id = conversation_space;
    if new.sender_id = any(conversation_participants) then
      select array_agg(distinct team.user_id) into recipients
      from (
        select space.owner_user_id as user_id from public.explore_spaces space where space.id = conversation_space
        union
        select member.user_id from public.explore_space_members member
        where member.space_id = conversation_space and member.status = 'active'
      ) team
      where team.user_id is not null
        and team.user_id <> new.sender_id
        and public.explore_space_can_reply_messages(conversation_space, team.user_id);
      push_title := 'New message for ' || coalesce(nullif(space_name, ''), 'your Space');
    else
      select array_agg(participant) into recipients
      from unnest(conversation_participants) participant
      where participant <> new.sender_id;
      push_title := coalesce(nullif(space_name, ''), 'A Space') || ' replied';
    end if;
  else
    select array_agg(user_id) into recipients
    from public.explore_conversation_members
    where conversation_id = new.conversation_id and user_id <> new.sender_id;
    if conversation_topic_kind is not null then
      select coalesce(nullif(btrim(profile.display_name), ''), 'Someone') into sender_name
      from public.explore_profiles profile where profile.user_id = new.sender_id;
      push_title := left(coalesce(sender_name, 'Someone'), 60) || ' sent you a message about '
        || coalesce(left(conversation_topic_title, 60), case conversation_topic_kind when 'service' then 'your service' else 'your item' end);
    end if;
  end if;

  preview := case coalesce(new.media_type, 'text')
    when 'audio' then 'Voice note'
    when 'image' then 'Photo'
    when 'video' then 'Video'
    else left(coalesce(nullif(new.body, ''), 'New message'), 120)
  end;

  perform public.send_kunthai_push(
    recipients,
    push_title,
    preview,
    'conversation:' || new.conversation_id,
    'kunthai-message-' || new.conversation_id
  );
  return new;
exception when others then
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 7a. A platform notice about a service job pushes with the job's route
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.push_queue_platform_notification()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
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
      -- A service job notice opens that job.
      when coalesce(new.action_target, '') like 'urmall:service-jobs:%' then new.action_target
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
-- 7. Service job notices: Notifications list + phone, saying who did what
-- ---------------------------------------------------------------------------
-- p_event: requested | quoted | declined | confirmed | cancelled | done.
-- The row in platform_notifications is the list entry; its own trigger queues
-- the push (UrMall push setting, push_queue_platform_notification), which
-- opens the job.
create or replace function public.urmall_service_job_notice(
  p_job public.service_job_requests,
  p_to uuid,
  p_actor uuid,
  p_event text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_name text;
  v_service text := public.urmall_service_label(p_job.category);
  v_amount text := '';
  v_title text;
  v_body text;
begin
  if p_to is null or p_to = p_actor then
    return;
  end if;

  select nullif(btrim(profile.display_name), '') into v_name
  from public.explore_profiles profile
  where profile.user_id = p_actor;
  v_name := public.push_short_text(coalesce(v_name, 'Someone'), 60);

  if p_job.quote_amount is not null then
    v_amount := btrim(
      coalesce(nullif(p_job.currency, '') || ' ', '')
      || rtrim(rtrim(to_char(p_job.quote_amount, 'FM999G999G999G990D00'), '0'), '.')
    );
  end if;

  case p_event
    when 'requested' then
      v_title := v_name || ' sent you a job request for ' || v_service;
      v_body := coalesce(nullif(public.push_short_text(p_job.description, 160), ''), 'Tap to reply with a quote.');
    when 'quoted' then
      v_title := v_name || ' sent you a quote for ' || v_service;
      v_body := concat_ws(' · ', nullif(v_amount, ''), nullif(public.push_short_text(p_job.quote_note, 120), ''), 'Tap to confirm.');
    when 'declined' then
      v_title := v_name || ' can''t take your ' || v_service || ' job';
      v_body := 'Try someone else nearby.';
    when 'confirmed' then
      v_title := v_name || ' accepted your quote for ' || v_service;
      v_body := 'The job is confirmed.';
    when 'cancelled' then
      v_title := v_name || ' cancelled the ' || v_service || ' job request';
      v_body := 'Nothing more is needed from you.';
    when 'done' then
      v_title := v_name || ' marked the ' || v_service || ' job done';
      v_body := case when p_to = p_job.customer_id then 'Tap to leave a review.' else 'Thanks for finishing the job.' end;
    else
      return;
  end case;

  insert into public.platform_notifications (
    user_id, sector, notification_type, category, title, body, priority,
    action_target, action_data, dedupe_key
  )
  values (
    p_to,
    'marketplace',
    'urmall_services',
    'commerce',
    public.push_short_text(v_title, 140),
    v_body,
    case when p_event in ('requested', 'quoted', 'confirmed') then 'high' else 'normal' end,
    'urmall:service-jobs:' || p_job.id::text,
    jsonb_build_object('jobId', p_job.id, 'event', p_event, 'actionLabel', 'Open'),
    'urmall_service_job:' || p_job.id::text || ':' || p_event || ':' || p_to::text
  )
  on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
end;
$$;

revoke all on function public.urmall_service_job_notice(public.service_job_requests, uuid, uuid, text) from public, anon, authenticated;

create or replace function public.urmall_service_job_after_insert()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.urmall_service_job_notice(new, new.provider_id, new.customer_id, 'requested');
  return null;
end;
$$;

-- quote / decline (provider), confirm / cancel (customer), done (either side).
-- Same rules as before; only the notices changed.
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
    perform public.urmall_service_job_notice(v_job, v_job.customer_id, v_me, 'quoted');
  elsif p_action = 'decline' and v_is_provider and v_job.status in ('requested', 'quoted') then
    update public.service_job_requests
    set status = 'declined', closed_by = v_me, updated_at = now()
    where id = p_job returning * into v_job;
    perform public.urmall_service_job_notice(v_job, v_job.customer_id, v_me, 'declined');
  elsif p_action = 'confirm' and v_is_customer and v_job.status = 'quoted' then
    update public.service_job_requests
    set status = 'confirmed', confirmed_at = now(), updated_at = now()
    where id = p_job returning * into v_job;
    perform public.urmall_service_job_notice(v_job, v_job.provider_id, v_me, 'confirmed');
  elsif p_action = 'cancel' and v_is_customer and v_job.status in ('requested', 'quoted', 'confirmed') then
    update public.service_job_requests
    set status = 'cancelled', closed_by = v_me, updated_at = now()
    where id = p_job returning * into v_job;
    perform public.urmall_service_job_notice(v_job, v_job.provider_id, v_me, 'cancelled');
  elsif p_action = 'done' and v_job.status = 'confirmed' then
    update public.service_job_requests
    set status = 'done', done_by = v_me, completed_at = now(), updated_at = now()
    where id = p_job returning * into v_job;
    perform set_config('kunthai.people_rpc', 'on', true);
    update public.service_profiles set completed_jobs = completed_jobs + 1 where user_id = v_job.provider_id;
    perform set_config('kunthai.people_rpc', 'off', true);
    perform public.urmall_service_job_notice(
      v_job,
      case when v_is_provider then v_job.customer_id else v_job.provider_id end,
      v_me,
      'done'
    );
  else
    raise exception 'KT_SERVICE_JOB_STATE' using errcode = 'P0001';
  end if;
  return v_job;
end;
$$;

grant execute on function public.urmall_service_job_action(uuid, text, numeric, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Chats that started from "Message seller" / "Message" before this change
-- ---------------------------------------------------------------------------
-- Only a chat whose very first message carries the item or service card is
-- converted (it was opened about that item); a personal chat where the card
-- came later is left as it is.
do $$
declare
  r record;
  v_kind text;
  v_topic uuid;
  v_owner uuid;
  v_key text;
begin
  perform set_config('kunthai.topic_chat', 'on', true);
  for r in
    select distinct on (message.conversation_id)
      message.conversation_id,
      message.sender_id,
      message.metadata -> 'urmallCard' as card,
      conversation.participant_ids
    from public.explore_messages message
    join public.explore_conversations conversation on conversation.id = message.conversation_id
    where conversation.topic_kind is null
      and conversation.space_id is null
      and cardinality(conversation.participant_ids) = 2
      and message.conversation_id in (
        select card_message.conversation_id
        from public.explore_messages card_message
        where card_message.metadata ? 'urmallCard'
      )
    order by message.conversation_id, message.created_at asc
  loop
    if r.card is null or jsonb_typeof(r.card) <> 'object' then
      continue;
    end if;
    v_kind := r.card ->> 'kind';
    v_topic := public.explore_try_uuid(r.card ->> 'id');
    if v_kind not in ('item', 'service') or v_topic is null then
      continue;
    end if;
    v_owner := null;
    if v_kind = 'item' then
      select listing.seller_id into v_owner from public.marketplace_personal_listings listing where listing.id = v_topic;
    else
      select profile.user_id into v_owner from public.service_profiles profile where profile.user_id = v_topic;
    end if;
    if v_owner is null or v_owner = r.sender_id
       or not (v_owner = any(r.participant_ids)) or not (r.sender_id = any(r.participant_ids)) then
      continue;
    end if;
    v_key := v_kind || ':' || v_topic::text || ':' || r.sender_id::text;
    if exists (select 1 from public.explore_conversations where conversation_key = v_key) then
      continue;
    end if;
    update public.explore_conversations
    set topic_kind = v_kind,
        topic_id = v_topic,
        topic_owner_id = v_owner,
        topic = jsonb_strip_nulls(jsonb_build_object(
          'title', nullif(r.card ->> 'title', ''),
          'price', case when jsonb_typeof(r.card -> 'price') = 'number' then r.card -> 'price' end,
          'currency', nullif(r.card ->> 'currency', ''),
          'imageUrl', coalesce(r.card ->> 'imageUrl', '')
        )),
        conversation_key = v_key,
        request = false
    where id = r.conversation_id;
  end loop;
  perform set_config('kunthai.topic_chat', 'off', true);
end;
$$;
