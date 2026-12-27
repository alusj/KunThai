-- Only the server can approve a video (2026-12-27).
--
-- Before: the app chose a video post's moderation_status, so any signed-in
-- account could insert or update its own video as "approved" and skip the
-- safety review entirely. Now an app write (roles anon/authenticated) can
-- never make a video approved: a new or changed video is always "pending"
-- (seen only by its author, per the explore_posts select policy), and the
-- server's review (/api/moderate-post with the post id, service role) writes
-- "approved" or "blocked". Admin tools and other security-definer functions run
-- as their owner and keep full control.
--
-- An app update that leaves the video alone (an edited caption, privacy, the
-- outbox repeating a write) keeps whatever status the post already has, so a
-- reviewed video is never sent back to review and a blocked one can't be
-- unblocked by the app.

create or replace function public.normalize_explore_swip_video_post()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
declare
  has_video boolean;
  is_advert boolean;
  requested_moderation_status text;
  privileged boolean;
begin
  has_video := nullif(btrim(coalesce(new.video_url, '')), '') is not null;
  is_advert := new.post_type = 'advert'
    or new.category = 'advert'
    or coalesce(new.media_meta, '{}'::jsonb) ? 'advert';
  privileged := current_user not in ('anon', 'authenticated');

  if has_video then
    requested_moderation_status := lower(btrim(coalesce(new.moderation_status, '')));

    if privileged then
      if requested_moderation_status in ('approved', 'blocked', 'pending') then
        new.moderation_status := requested_moderation_status;
      elsif tg_op = 'UPDATE'
        and new.video_url is not distinct from old.video_url
        and requested_moderation_status = 'legacy'
      then
        new.moderation_status := 'legacy';
      else
        new.moderation_status := 'pending';
      end if;
    else
      if tg_op = 'UPDATE'
        and new.video_url is not distinct from old.video_url
        and old.moderation_status in ('approved', 'legacy', 'blocked', 'pending')
      then
        new.moderation_status := old.moderation_status;
      elsif requested_moderation_status = 'blocked' then
        raise exception 'This video cannot be published because it violates KunThai safety rules';
      else
        new.moderation_status := 'pending';
      end if;
    end if;

    if is_advert then
      new.feed_scope := case when new.feed_scope = 'connections' then 'connections' else 'feed' end;
      new.post_type := 'advert';
      new.category := 'advert';
    else
      new.feed_scope := 'swip';
      new.post_type := 'video';
      new.category := 'swip';
    end if;

    new.video_trim_start := greatest(0, coalesce(new.video_trim_start, 0));
    new.video_trim_end := least(
      new.video_trim_start + 15,
      greatest(new.video_trim_start + 0.5, coalesce(new.video_trim_end, new.video_trim_start + 15))
    );
  else
    new.moderation_status := 'not_required';
    new.video_trim_start := null;
    new.video_trim_end := null;

    if new.feed_scope = 'swip' then
      new.feed_scope := 'feed';
      new.post_type := 'post';
      new.category := 'urfeed';
    end if;
  end if;

  return new;
end;
$function$;

comment on column public.explore_posts.moderation_status is
'pending: saved, visible only to its author until the server review decides; approved: passed review (written only by the server or admin tools); blocked: failed review, hidden; legacy: videos from before review existed; not_required: posts without video.';

-- Signed-in people saw videos that were never reviewed: the permissive
-- "Explore posts are visible by privacy" policy lets any public post through,
-- whatever its moderation_status. Signed-out visitors already had this
-- restrictive rule; signed-in accounts now get it too. A video that is pending
-- or blocked is seen only by its author and KunThai admins (who review it).
drop policy if exists "signed-in people see only reviewed videos" on public.explore_posts;
create policy "signed-in people see only reviewed videos"
on public.explore_posts
as restrictive
for select
to authenticated
using (
  nullif(btrim(coalesce(video_url, '')), '') is null
  or moderation_status in ('approved', 'legacy')
  or user_id = (select auth.uid())
  or (select public.is_kunthai_admin())
);
