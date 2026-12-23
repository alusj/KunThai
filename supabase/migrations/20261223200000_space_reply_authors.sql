-- Who on the team wrote a Space's reply (2026-12-23).
--
-- Replies in a Space chat carried the teammate's name and user id in the
-- message itself, so the customer's phone received them too. From here on the
-- message only says it came from the Space, and the Space's owner and
-- administrators ask for the writer with explore_space_reply_author().
-- Safe to run twice. No row is deleted.

create or replace function public.stamp_explore_space_message_actor()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  conversation_space uuid;
  conversation_participants uuid[];
  space_row record;
begin
  select conversation.space_id, conversation.participant_ids
  into conversation_space, conversation_participants
  from public.explore_conversations conversation
  where conversation.id = new.conversation_id;

  if conversation_space is null then
    return new;
  end if;

  if new.sender_id = any(conversation_participants) then
    new.metadata := coalesce(new.metadata, '{}'::jsonb) - 'actor';
    return new;
  end if;

  select space.id, space.name, space.avatar_url
  into space_row
  from public.explore_spaces space
  where space.id = conversation_space;

  -- The whole actor is replaced, so nothing an app sent about the teammate
  -- (an older version names their role) is kept.
  new.metadata := coalesce(new.metadata, '{}'::jsonb) || jsonb_build_object(
    'actor', jsonb_build_object(
      'actorType', 'space',
      'actorId', space_row.id,
      'spaceId', space_row.id,
      'actorName', coalesce(space_row.name, 'Space'),
      'actorAvatarUrl', coalesce(space_row.avatar_url, '')
    )
  );
  return new;
end;
$$;

revoke all on function public.stamp_explore_space_message_actor() from public, anon, authenticated;

-- The replies already sent lose the teammate's name, id and role too.
update public.explore_messages message
set metadata = jsonb_set(message.metadata, '{actor}', (message.metadata -> 'actor') - 'staffUserId' - 'staffName' - 'actorRole')
where jsonb_typeof(message.metadata -> 'actor') = 'object'
  and (message.metadata -> 'actor') ?| array['staffUserId', 'staffName', 'actorRole'];

-- The writer of one Space reply: p_kind is 'message' or 'comment'. Null for
-- anyone but the Space's owner and its active administrators, and for anything
-- that is not a Space's reply, so the answer never says which of the two it was.
create or replace function public.explore_space_reply_author(p_kind text, p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  caller uuid := auth.uid();
  reply_space uuid;
  writer uuid;
  written_at timestamptz;
  result jsonb;
begin
  if caller is null or p_id is null then
    return null;
  end if;

  if p_kind = 'message' then
    select conversation.space_id, message.sender_id, message.created_at
    into reply_space, writer, written_at
    from public.explore_messages message
    join public.explore_conversations conversation on conversation.id = message.conversation_id
    where message.id = p_id
      and conversation.space_id is not null
      -- The customer is a participant; the team is not.
      and not (message.sender_id = any(conversation.participant_ids));
  elsif p_kind = 'comment' then
    select comment.space_id, comment.user_id, comment.created_at
    into reply_space, writer, written_at
    from public.explore_post_comments comment
    where comment.id = p_id
      and comment.space_id is not null;
  end if;

  if reply_space is null or writer is null then
    return null;
  end if;

  if not exists (
    select 1 from public.explore_spaces space
    where space.id = reply_space and space.owner_user_id = caller
  ) and not exists (
    select 1 from public.explore_space_members member
    where member.space_id = reply_space
      and member.user_id = caller
      and member.status = 'active'
      and member.role in ('owner', 'administrator')
  ) then
    return null;
  end if;

  select jsonb_build_object(
    'userId', writer,
    'name', coalesce(nullif(btrim(profile.display_name), ''), nullif(btrim(member.member_name), ''), nullif(btrim(profile.username), ''), ''),
    'username', coalesce(profile.username, ''),
    'avatarUrl', coalesce(profile.avatar_url, ''),
    -- Their role on the team today; '' once they have left.
    'role', case
      when space.owner_user_id = writer then 'owner'
      when member.status = 'active' then member.role
      else ''
    end,
    'sentAt', written_at
  )
  into result
  from public.explore_spaces space
  left join public.explore_profiles profile on profile.user_id = writer
  left join public.explore_space_members member on member.space_id = space.id and member.user_id = writer
  where space.id = reply_space;

  return result;
end;
$$;

revoke all on function public.explore_space_reply_author(text, uuid) from public, anon;
grant execute on function public.explore_space_reply_author(text, uuid) to authenticated;

notify pgrst, 'reload schema';
