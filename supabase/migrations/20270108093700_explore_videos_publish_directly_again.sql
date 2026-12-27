-- Videos publish straight away again (2026-12-27, the owner's decision).
--
-- KunThai shows a caution card before every post instead of screening it, so
-- automatic moderation stays off and the app's own "approved" is accepted
-- again, as before 20270106093700. Every app version, including the one in
-- the Play Store now, publishes videos for everyone at once. The restrictive
-- "signed-in people see only reviewed videos" policy is removed with it.
-- If moderation is turned on later, re-apply 20270106093700.

create or replace function public.normalize_explore_swip_video_post()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
declare
  has_video boolean;
  is_advert boolean;
  requested_moderation_status text;
begin
  has_video := nullif(btrim(coalesce(new.video_url, '')), '') is not null;
  is_advert := new.post_type = 'advert'
    or new.category = 'advert'
    or coalesce(new.media_meta, '{}'::jsonb) ? 'advert';

  if has_video then
    requested_moderation_status := lower(btrim(coalesce(new.moderation_status, '')));

    if requested_moderation_status = 'blocked' then
      raise exception 'This video cannot be published because it violates KunThai safety rules';
    end if;

    if requested_moderation_status = 'approved' then
      new.moderation_status := 'approved';
    elsif tg_op = 'UPDATE'
      and new.video_url is not distinct from old.video_url
      and requested_moderation_status = 'legacy'
    then
      new.moderation_status := 'legacy';
    else
      new.moderation_status := 'pending';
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
'approved marks completed review; pending allows publication while review is unavailable or incomplete; blocked is rejected for new Swip video writes; legacy marks videos published before pending review support.';

drop policy if exists "signed-in people see only reviewed videos" on public.explore_posts;
