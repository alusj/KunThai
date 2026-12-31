-- Space news reaches the people who run the Space (2026-12-31).
--
-- A message to a Space told nobody on its team: the chat only has the customer
-- in it, so the phone notification went to no one, and the likes and comments
-- were only written to whoever had posted for the Space. While not switched to
-- the Space, its owner, its administrators and anyone approved ("Get
-- notifications" on the Space's team page) now hear about it.
--
--   explore_space_gets_notices     who may know (likes, comments, connections)
--   get_my_explore_space_activity  counts the team's news, not only one's own
--   list_explore_space_notices     what the Space's Activity screen shows
--   push_queue_explore_message     a customer's message reaches the team; the
--                                  customer hears from the Space by its name
--   push_queue_explore_notification names the Space, and tells the team
begin;

-- Messages keep their own approval (explore_space_can_reply_messages).
create or replace function public.explore_space_gets_notices(p_space uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user is not null and (
    exists (
      select 1 from public.explore_spaces space
      where space.id = p_space and space.owner_user_id = p_user
    )
    or exists (
      select 1 from public.explore_space_members member
      where member.space_id = p_space and member.user_id = p_user and member.status = 'active'
        and case
          when member.responsibilities ? 'canGetNotices'
            then lower(member.responsibilities ->> 'canGetNotices') = 'true'
          else member.role in ('owner', 'administrator')
        end
    )
  );
$$;
-- Asked about anyone, so only the functions here may ask.
revoke all on function public.explore_space_gets_notices(uuid, uuid) from public, anon, authenticated;

create or replace function public.get_my_explore_space_activity(seen jsonb default '{}'::jsonb)
returns table (
  space_id uuid,
  reactions integer,
  comments integer,
  shares integer,
  follows integer,
  other_activity integer,
  unread_messages integer,
  latest_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  caller uuid := auth.uid();
begin
  if caller is null then
    return;
  end if;

  return query
  with my_spaces as (
    select space.id as sid from public.explore_spaces space where space.owner_user_id = caller
    union
    select member.space_id from public.explore_space_members member
    where member.user_id = caller and member.status = 'active'
  ),
  last_seen as (
    select my_spaces.sid,
      public.explore_space_gets_notices(my_spaces.sid, caller) as informed,
      case
        when coalesce(seen ->> my_spaces.sid::text, '') ~ '^\d{4}-\d{2}-\d{2}'
          then (seen ->> my_spaces.sid::text)::timestamptz
        else timezone('utc', now()) - interval '30 days'
      end as since
    from my_spaces
  ),
  activity as (
    select notification.recipient_space_id as sid, notification.type, notification.created_at
    from public.explore_notifications notification
    join last_seen on last_seen.sid = notification.recipient_space_id
    where notification.actor_user_id is distinct from caller
      and (
        (notification.user_id = caller and notification.read = false)
        -- Written to a teammate (who posted for the Space): the others who may
        -- know count it until they open the Space themselves.
        or (notification.user_id <> caller and last_seen.informed)
      )
      and notification.withdrawn_at is null
      and notification.created_at > last_seen.since
  ),
  inbox as (
    select conversation.space_id as sid, count(*)::integer as unread, max(message.created_at) as latest
    from public.explore_conversations conversation
    join my_spaces on my_spaces.sid = conversation.space_id
    join public.explore_messages message on message.conversation_id = conversation.id
    where message.read = false
      and message.sender_id = any(conversation.participant_ids)
      and public.explore_space_can_reply_messages(conversation.space_id, caller)
    group by conversation.space_id
  )
  select
    my_spaces.sid,
    (select count(*) from activity where activity.sid = my_spaces.sid and activity.type in ('reaction', 'like', 'save'))::integer,
    (select count(*) from activity where activity.sid = my_spaces.sid and activity.type in ('comment', 'reply', 'mention'))::integer,
    (select count(*) from activity where activity.sid = my_spaces.sid and activity.type in ('share', 'repost'))::integer,
    (select count(*) from activity where activity.sid = my_spaces.sid and activity.type in ('follow', 'connect'))::integer,
    (select count(*) from activity where activity.sid = my_spaces.sid
      and activity.type not in ('reaction', 'like', 'save', 'comment', 'reply', 'mention', 'share', 'repost', 'follow', 'connect'))::integer,
    coalesce((select inbox.unread from inbox where inbox.sid = my_spaces.sid), 0),
    greatest(
      (select max(activity.created_at) from activity where activity.sid = my_spaces.sid),
      (select inbox.latest from inbox where inbox.sid = my_spaces.sid)
    )
  from my_spaces;
end;
$$;
revoke all on function public.get_my_explore_space_activity(jsonb) from public, anon;
grant execute on function public.get_my_explore_space_activity(jsonb) to authenticated;

-- The Space's news, newest first, for those who may know. p_before: the oldest
-- one already shown.
create or replace function public.list_explore_space_notices(p_space uuid, p_before timestamptz default null, p_limit integer default 60)
returns setof public.explore_notifications
language sql
stable
security definer
set search_path = ''
as $$
  select notice.*
  from public.explore_notifications notice
  where notice.recipient_space_id = p_space
    and (select public.explore_space_gets_notices(p_space, (select auth.uid())))
    and notice.withdrawn_at is null
    and notice.actor_user_id is distinct from (select auth.uid())
    and (p_before is null or notice.created_at < p_before)
  order by notice.created_at desc
  limit greatest(1, least(coalesce(p_limit, 60), 100));
$$;
revoke all on function public.list_explore_space_notices(uuid, timestamptz, integer) from public, anon;
grant execute on function public.list_explore_space_notices(uuid, timestamptz, integer) to authenticated;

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
  -- A chat with a Space: only the customer is in it, the team answers for it.
  chat_space uuid;
  space_name text;
  from_space boolean := false;
  for_team boolean;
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
    chat_space := public.explore_try_uuid(conversation_data ->> 'space_id');
    if chat_space is not null then
      select coalesce(nullif(btrim(space.name), ''), 'Your Space') into space_name
      from public.explore_spaces space where space.id = chat_space and space.status <> 'deleted';
      from_space := sender_space is not distinct from chat_space;
      -- The customer hears from the Space, not from the person who typed it.
      if from_space and space_name is not null then
        sender_name := space_name;
      end if;
    end if;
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
        union
        -- The Space's owner and everyone approved to answer its messages.
        select team.user_id
        from (
          select space.owner_user_id as user_id from public.explore_spaces space where space.id = chat_space
          union
          select member.user_id from public.explore_space_members member
          where member.space_id = chat_space and member.status = 'active'
        ) team
        where space_name is not null and not from_space
          and public.explore_space_can_reply_messages(chat_space, team.user_id)
      ) candidate
      where candidate.user_id is not null
        and candidate.user_id is distinct from new.sender_id
    loop
      if public.push_recipient_allows(recipient, 'social', 'messages', new.sender_id, sender_space) then
        for_team := chat_space is not null and space_name is not null and not from_space
          and not (recipient = any(participants));
        insert into public.push_outbox (user_id, title, body, route, kind, dedupe_key)
        values (recipient,
                case when for_team then 'New message for ' || public.push_short_text(space_name, 60) else push_title end,
                case when for_team then public.push_short_text(sender_name || ': ' || preview, 200) else preview end, 'conversation:' || new.conversation_id::text, 'messages',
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

create or replace function public.push_queue_explore_notification()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  row_data jsonb := to_jsonb(new);
  kind text := lower(coalesce(row_data ->> 'type', ''));
  setting text;
  actor uuid := public.explore_try_uuid(row_data ->> 'actor_user_id');
  actor_space uuid := public.explore_try_uuid(row_data ->> 'actor_space_id');
  title text;
  body text;
  to_space uuid := public.explore_try_uuid(row_data ->> 'recipient_space_id');
  space_name text;
  teammate uuid;
begin
  setting := case
    when kind in ('like', 'save', 'share', 'reaction', 'repost') then 'reactions'
    when kind in ('comment', 'reply', 'creator_reply', 'thread_reply') then 'comments'
    when kind in ('mention', 'tag') then 'mentions'
    when kind in ('follow', 'connect', 'connection', 'connection_request') then 'follows'
    else null
  end;
  if setting is null then
    return new;
  end if;

  begin
    title := public.push_short_text(coalesce(nullif(row_data ->> 'actor_name', ''), 'KunThai'), 60);
    body := public.push_short_text(coalesce(nullif(row_data ->> 'message', ''), 'New activity on KunThai'), 160);

    if to_space is not null then
      select nullif(btrim(space.name), '') into space_name
      from public.explore_spaces space where space.id = to_space and space.status <> 'deleted';
      -- Which of the person's accounts it is for: "Kuntai Farm: Ama".
      if space_name is not null then
        title := public.push_short_text(space_name || ': ' || title, 110);
      end if;
    end if;

    if public.push_recipient_allows(new.user_id, 'social', setting, actor, actor_space) then
      insert into public.push_outbox (user_id, title, body, route, kind, dedupe_key)
      values (new.user_id, title, body, 'notifications', setting, 'explore_notification:' || new.id::text)
      on conflict (dedupe_key) do nothing;
    end if;

    -- The rest of the Space's team who may know. Not for likes: those only
    -- count on the Space's card in the app.
    if space_name is not null and setting <> 'reactions' then
      for teammate in
        select team.user_id
        from (
          select space.owner_user_id as user_id from public.explore_spaces space where space.id = to_space
          union
          select member.user_id from public.explore_space_members member
          where member.space_id = to_space and member.status = 'active'
        ) team
        where team.user_id is distinct from new.user_id
          and team.user_id is distinct from actor
          and public.explore_space_gets_notices(to_space, team.user_id)
      loop
        if public.push_recipient_allows(teammate, 'social', setting, actor, actor_space) then
          insert into public.push_outbox (user_id, title, body, route, kind, dedupe_key)
          values (teammate, title, body, 'notifications', setting,
                  'explore_notification:' || new.id::text || ':' || teammate::text)
          on conflict (dedupe_key) do nothing;
        end if;
      end loop;
    end if;
  exception when others then
    raise warning 'push_queue_explore_notification skipped: %', sqlerrm;
  end;
  return new;
end;
$$;

commit;
