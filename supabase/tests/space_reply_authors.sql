-- Run in a disposable database named space_reply_authors_test:
-- psql ... -d space_reply_authors_test -f supabase/tests/space_reply_authors.sql
\set ON_ERROR_STOP on
do $$ begin if current_database() <> 'space_reply_authors_test' then raise exception 'This fixture requires the disposable space_reply_authors_test database.'; end if; end $$;

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
end $$;
create schema auth;
grant usage on schema auth to authenticated;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create table public.explore_profiles(user_id uuid primary key, display_name text, username text, avatar_url text);
create table public.explore_spaces(id uuid primary key, owner_user_id uuid, name text, avatar_url text);
create table public.explore_space_members(id uuid primary key default gen_random_uuid(), space_id uuid, user_id uuid, role text, status text, member_name text, unique(space_id, user_id));
create table public.explore_conversations(id uuid primary key, space_id uuid, participant_ids uuid[]);
create table public.explore_messages(id uuid primary key, conversation_id uuid, sender_id uuid, body text, metadata jsonb, created_at timestamptz default now());
create table public.explore_post_comments(id uuid primary key, user_id uuid, space_id uuid, actor_type text, body text, created_at timestamptz default now());

-- 1 owner, 2 administrator, 3 support, 4 customer, 5 left the team, 6 owner of another Space.
insert into public.explore_profiles select ('00000000-0000-0000-0000-00000000000' || n)::uuid, 'Person ' || n, 'person' || n, 'https://x.test/' || n || '.jpg' from generate_series(1, 6) n;
insert into public.explore_spaces values
  ('a0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'Shop', 'https://x.test/shop.jpg'),
  ('a0000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000006', 'Other', '');
insert into public.explore_space_members(space_id, user_id, role, status) values
  ('a0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'owner', 'active'),
  ('a0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', 'administrator', 'active'),
  ('a0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', 'customer_support', 'active'),
  ('a0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000005', 'administrator', 'removed');
insert into public.explore_conversations values
  ('c0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', array['00000000-0000-0000-0000-000000000004']::uuid[]),
  ('c0000000-0000-0000-0000-000000000002', null, array['00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000004']::uuid[]);
-- A reply sent before this update, with the teammate named inside.
insert into public.explore_messages(id, conversation_id, sender_id, body, metadata) values
  ('b0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', 'old',
   '{"keep": 1, "actor": {"actorType": "space", "spaceId": "a0000000-0000-0000-0000-000000000001", "actorName": "Shop", "actorRole": "customer_support", "staffName": "Person 3", "staffUserId": "00000000-0000-0000-0000-000000000003"}}'),
  ('b0000000-0000-0000-0000-000000000009', 'c0000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000004', 'plain', '{"actor": {}}');

\i supabase/migrations/20261223200000_space_reply_authors.sql
create trigger explore_messages_stamp_space_actor before insert on public.explore_messages for each row execute function public.stamp_explore_space_message_actor();
\i supabase/migrations/20261223200000_space_reply_authors.sql

insert into public.explore_messages(id, conversation_id, sender_id, body, metadata) values
  ('b0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', 'new', '{"reply": true, "actor": {"actorRole": "customer_support", "staffName": "Person 3"}}'),
  ('b0000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000004', 'customer', '{"actor": {"actorType": "space"}}'),
  ('b0000000-0000-0000-0000-000000000004', 'c0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000005', 'left', null);
insert into public.explore_post_comments(id, user_id, space_id, actor_type, body) values
  ('d0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'space', 'as Space'),
  ('d0000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000003', null, 'profile', 'as themselves');

create function pg_temp.ask(p_person int, p_kind text, p_id text) returns jsonb language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', case when p_person = 0 then '' else '00000000-0000-0000-0000-00000000000' || p_person end, false);
  return public.explore_space_reply_author(p_kind, p_id::uuid);
end $$;

do $$
declare old_reply jsonb; new_reply jsonb; answer jsonb; person int; item text;
begin
  -- Nothing about the teammate is left in the messages.
  select metadata into old_reply from public.explore_messages where id = 'b0000000-0000-0000-0000-000000000001';
  select metadata into new_reply from public.explore_messages where id = 'b0000000-0000-0000-0000-000000000002';
  assert old_reply ->> 'keep' = '1' and old_reply #>> '{actor,actorName}' = 'Shop', 'old reply kept its own details';
  assert new_reply ->> 'reply' = 'true' and new_reply #>> '{actor,spaceId}' = 'a0000000-0000-0000-0000-000000000001', 'new reply is from the Space';
  assert not (old_reply::text || new_reply::text) ~ '(staff|Person 3|actorRole|00000000-0000-0000-0000-000000000003)', 'teammate not named';
  assert (select metadata from public.explore_messages where id = 'b0000000-0000-0000-0000-000000000009') = '{"actor": {}}', 'other chats untouched';
  assert not (select metadata ? 'actor' from public.explore_messages where id = 'b0000000-0000-0000-0000-000000000003'), 'a customer never speaks as the Space';

  -- Owner and administrator see the writer, in chat and in comments.
  foreach person in array array[1, 2] loop
    foreach item in array array['message:b0000000-0000-0000-0000-000000000002', 'comment:d0000000-0000-0000-0000-000000000001'] loop
      answer := pg_temp.ask(person, split_part(item, ':', 1), split_part(item, ':', 2));
      assert answer ->> 'name' = 'Person 3' and answer ->> 'role' = 'customer_support' and answer ->> 'avatarUrl' = 'https://x.test/3.jpg' and answer ->> 'sentAt' is not null, 'writer shown: ' || item;
    end loop;
  end loop;
  answer := pg_temp.ask(1, 'message', 'b0000000-0000-0000-0000-000000000004');
  assert answer ->> 'name' = 'Person 5' and answer ->> 'role' = '', 'someone who left has no role';

  -- Support, the customer, a removed administrator, another Space's owner and
  -- someone signed out see nothing.
  foreach person in array array[0, 3, 4, 5, 6] loop
    assert pg_temp.ask(person, 'message', 'b0000000-0000-0000-0000-000000000002') is null, 'hidden in chat from ' || person;
    assert pg_temp.ask(person, 'comment', 'd0000000-0000-0000-0000-000000000001') is null, 'hidden in comments from ' || person;
  end loop;

  -- Only a Space's own replies have an answer.
  assert pg_temp.ask(1, 'message', 'b0000000-0000-0000-0000-000000000003') is null, 'the customer''s message';
  assert pg_temp.ask(1, 'message', 'b0000000-0000-0000-0000-000000000009') is null, 'a personal chat';
  assert pg_temp.ask(1, 'comment', 'd0000000-0000-0000-0000-000000000002') is null, 'a personal comment';
  assert pg_temp.ask(1, 'post', 'd0000000-0000-0000-0000-000000000001') is null, 'an unknown kind';

  assert not has_function_privilege('anon', 'public.explore_space_reply_author(text, uuid)', 'execute'), 'closed to visitors';
  assert has_function_privilege('authenticated', 'public.explore_space_reply_author(text, uuid)', 'execute'), 'open to members';
end $$;
\echo space_reply_authors passed
