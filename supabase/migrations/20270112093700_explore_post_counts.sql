-- Explore: a post's numbers, with the reader's own in them (2026-12-31).
--
-- The app counted likes, comments and saves by reading every one of their
-- rows, in three requests. It could not tell whether the answer already held
-- the reader's own like of a moment ago, so on a slow line the emoji showed
-- while the number stayed behind. One request now brings all of it and says
-- which of them are the reader's own.
--
-- Runs as the reader: hidden like counts and private posts stay as they are.
-- Additive and safe to run again.

create or replace function public.explore_post_counts(p_post_ids uuid[])
returns table (
  post_id uuid,
  likes_count integer,
  comments_count integer,
  saves_count integer,
  reactions jsonb,
  my_reaction text,
  my_save boolean
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    asked.id,
    coalesce(liked.total, 0)::integer,
    (select count(*) from public.explore_post_comments c where c.post_id = asked.id)::integer,
    coalesce(saved.total, 0)::integer,
    coalesce(liked.kinds, '{}'::jsonb),
    coalesce(liked.mine, ''),
    coalesce(saved.mine, false)
  from (select distinct ids.id from unnest(p_post_ids) as ids(id) where ids.id is not null limit 500) asked
  left join lateral (
    select sum(kind.total) as total, jsonb_object_agg(kind.reaction, kind.total) as kinds, max(kind.mine) as mine
    from (
      select l.reaction, count(*) as total,
        max(l.reaction) filter (where l.user_id = (select auth.uid())) as mine
      from public.explore_post_likes l
      where l.post_id = asked.id
      group by l.reaction
    ) kind
  ) liked on true
  left join lateral (
    select count(*) as total, bool_or(s.user_id = (select auth.uid())) as mine
    from public.explore_post_saves s
    where s.post_id = asked.id
  ) saved on true;
$$;

revoke all on function public.explore_post_counts(uuid[]) from public;
grant execute on function public.explore_post_counts(uuid[]) to anon, authenticated, service_role;

-- Who reacted, newest first (the list behind a post's emojis).
create index if not exists explore_post_likes_post_created_idx
  on public.explore_post_likes (post_id, created_at desc);
