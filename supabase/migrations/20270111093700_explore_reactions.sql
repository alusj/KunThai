-- Reactions on Like (2026-12-30).
--
-- Holding Like opens six emojis. A reaction IS a like: the same row, the same
-- count, the same notice. Only which emoji it was is new, in one short
-- column, so nothing is counted twice and older versions of the app go on
-- working: their likes are "like", and every reaction counts as a like there.
set local lock_timeout = '4s';

alter table public.explore_post_likes add column if not exists reaction text not null default 'like';

alter table public.explore_post_likes drop constraint if exists explore_post_likes_reaction_check;
alter table public.explore_post_likes add constraint explore_post_likes_reaction_check
  check (reaction in ('like', 'love', 'funny', 'fire', 'well_done', 'respect'));

-- Choosing another emoji changes the person's own row ("Users manage own
-- likes" allows only that). It follows the same rules as liking: not on a
-- post that has likes off, or that the person may no longer see.
grant update (reaction) on public.explore_post_likes to authenticated;

drop trigger if exists explore_likes_guard_reaction on public.explore_post_likes;
create trigger explore_likes_guard_reaction
  before update of reaction on public.explore_post_likes
  for each row
  when (new.reaction is distinct from old.reaction)
  execute function public.explore_guard_post_interaction();
