-- Like and save notices follow the likes themselves.
--
-- Before: every like wrote a new notice (one from this trigger, one more from
-- the app), and taking the like back removed neither, so a post five people
-- liked and four unliked still said "5 people".
--
-- Now there is one notice per person, post and kind. Unliking withdraws it,
-- liking again brings the same one back (no second banner or push). A
-- withdrawn notice is kept, not deleted, and nobody sees it.
set local lock_timeout = '4s';

alter table public.explore_notifications add column if not exists withdrawn_at timestamptz;

create index if not exists explore_notifications_reaction_idx
  on public.explore_notifications (post_id, actor_user_id, type)
  where type in ('reaction', 'like', 'save');

-- Withdrawn notices are out of every list and count, in older versions of the
-- app too. The first minute they are still readable, so that an open screen
-- is told about the change and drops the notice at once.
drop policy if exists "withdrawn notices are not shown" on public.explore_notifications;
create policy "withdrawn notices are not shown" on public.explore_notifications
  as restrictive for select to public
  using (withdrawn_at is null or withdrawn_at > now() - interval '1 minute');

create or replace function public.explore_notify_post_reaction()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  post_record record;
  actor_record record;
  actor_display_name text;
  actor_avatar text;
  notification_type text;
  media_label text;
  notification_message text;
  earlier record;
begin
  select * into post_record
  from public.explore_posts
  where id = new.post_id;

  if post_record.user_id is null or post_record.user_id = new.user_id then
    return new;
  end if;

  notification_type := case when tg_table_name = 'explore_post_saves' then 'save' else 'reaction' end;

  -- Liked before: the same notice comes back. It is news again only when the
  -- like had been gone for a day.
  select id, withdrawn_at into earlier
  from public.explore_notifications
  where user_id = post_record.user_id
    and actor_user_id = new.user_id
    and type = notification_type
    and post_id = new.post_id
  order by created_at desc, id
  limit 1;

  if found then
    update public.explore_notifications
    set withdrawn_at = null,
        created_at = case when earlier.withdrawn_at < now() - interval '1 day' then now() else created_at end,
        read = case when earlier.withdrawn_at < now() - interval '1 day' then false else read end
    where id = earlier.id and withdrawn_at is not null;
    return new;
  end if;

  select display_name, avatar_url into actor_record
  from public.explore_profiles
  where user_id = new.user_id;

  actor_display_name := coalesce(nullif(actor_record.display_name, ''), 'Someone');
  actor_avatar := coalesce(nullif(actor_record.avatar_url, ''), '');
  media_label := case
    when post_record.video_url is not null and post_record.video_url <> '' then 'Swip video'
    when post_record.feed_scope = 'swip' then 'Swip video'
    when post_record.image_url is not null and post_record.image_url <> '' then 'photo post'
    when post_record.audio_url is not null and post_record.audio_url <> '' then 'voice post'
    else 'post'
  end;
  notification_message := case
    when notification_type = 'save' then actor_display_name || ' saved your ' || media_label
    else actor_display_name || ' reacted to your ' || media_label
  end;

  insert into public.explore_notifications (
    user_id, actor_user_id, actor_name, actor_avatar_url, type, media_type, message,
    read, post_id, post_preview, priority, category, group_key
  )
  values (
    post_record.user_id, new.user_id, actor_display_name, actor_avatar, notification_type, media_label, notification_message,
    false, new.post_id, coalesce(nullif(post_record.body, ''), notification_message), 'medium', 'activity',
    notification_type || ':' || new.post_id::text
  );

  return new;
end;
$function$;

create or replace function public.explore_withdraw_post_reaction()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  update public.explore_notifications
  set withdrawn_at = now()
  where post_id = old.post_id
    and actor_user_id = old.user_id
    and type = any (case when tg_table_name = 'explore_post_saves' then array['save'] else array['reaction', 'like'] end)
    and withdrawn_at is null;
  return old;
end;
$function$;
revoke all on function public.explore_withdraw_post_reaction() from public, anon, authenticated;

drop trigger if exists explore_likes_withdraw_notice on public.explore_post_likes;
create trigger explore_likes_withdraw_notice
after delete on public.explore_post_likes
for each row execute function public.explore_withdraw_post_reaction();

drop trigger if exists explore_saves_withdraw_notice on public.explore_post_saves;
create trigger explore_saves_withdraw_notice
after delete on public.explore_post_saves
for each row execute function public.explore_withdraw_post_reaction();

-- Older versions of the app also write a notice of their own for a like. The
-- one above already covers it.
create or replace function public.explore_notifications_one_per_reaction()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if exists (
    select 1 from public.explore_notifications earlier
    where earlier.post_id = new.post_id
      and earlier.actor_user_id = new.actor_user_id
      and earlier.type = new.type
      and earlier.user_id = new.user_id
  ) then
    return null;
  end if;
  return new;
end;
$function$;
revoke all on function public.explore_notifications_one_per_reaction() from public, anon, authenticated;

drop trigger if exists explore_notifications_one_per_reaction on public.explore_notifications;
create trigger explore_notifications_one_per_reaction
before insert on public.explore_notifications
for each row
when (new.type in ('reaction', 'like', 'save') and new.post_id is not null and new.actor_user_id is not null)
execute function public.explore_notifications_one_per_reaction();

-- A deleted account's likes are gone, and so are its like notices.
create or replace function public.explore_notifications_drop_deleted_actor()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
begin
  new.withdrawn_at := coalesce(new.withdrawn_at, now());
  return new;
end;
$function$;
revoke all on function public.explore_notifications_drop_deleted_actor() from public, anon, authenticated;

drop trigger if exists explore_notifications_drop_deleted_actor on public.explore_notifications;
create trigger explore_notifications_drop_deleted_actor
before update of actor_user_id on public.explore_notifications
for each row
when (old.actor_user_id is not null and new.actor_user_id is null and new.type in ('reaction', 'like', 'save'))
execute function public.explore_notifications_drop_deleted_actor();

-- The badge on each Space counts the same notices.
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
    where notification.user_id = caller
      and notification.read = false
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
revoke all on function public.get_my_explore_space_activity(jsonb) from public;
grant execute on function public.get_my_explore_space_activity(jsonb) to authenticated;

-- What is there already: one notice stays per person, post and kind, read if
-- any of its repeats was read. The repeats, the likes since taken back and
-- those of deleted accounts are withdrawn (hidden, not deleted).
with ranked as (
  select id,
         row_number() over same_reaction as place,
         bool_or(coalesce(read, false)) over (partition by user_id, actor_user_id, post_id, type) as was_read
  from public.explore_notifications
  where type in ('reaction', 'like', 'save') and post_id is not null and actor_user_id is not null
  window same_reaction as (partition by user_id, actor_user_id, post_id, type order by created_at desc, id)
)
update public.explore_notifications notice
set withdrawn_at = case when ranked.place > 1 then notice.created_at else notice.withdrawn_at end,
    read = ranked.was_read
from ranked
where ranked.id = notice.id
  and (ranked.place > 1 or notice.read is distinct from ranked.was_read);

update public.explore_notifications notice
set withdrawn_at = notice.created_at
where notice.type in ('reaction', 'like', 'save')
  and notice.withdrawn_at is null
  and (
    (notice.actor_user_id is null and notice.post_id is not null)
    or (notice.type in ('reaction', 'like') and notice.actor_user_id is not null and notice.post_id is not null and not exists (
      select 1 from public.explore_post_likes liked where liked.post_id = notice.post_id and liked.user_id = notice.actor_user_id))
    or (notice.type = 'save' and notice.actor_user_id is not null and notice.post_id is not null and not exists (
      select 1 from public.explore_post_saves saved where saved.post_id = notice.post_id and saved.user_id = notice.actor_user_id))
  );
