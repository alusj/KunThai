-- The Contributor badge (2026-12-31).
--
-- The team can thank a person whose report or idea in Your Voice helped, with
-- a badge on their profile and beside their name. It is a thank-you, not a
-- check of who they are: it is kept apart from the verified badges
-- (explore_public_verification) and never changes them. The person chooses
-- whether other people see it.
--
--   explore_contributors          who has it, and whether they show it
--   admin_set_contributor         given and taken back by support staff
--   admin_list_contributors       who has it, hidden ones too, for support staff
--   set_contributor_visible       shown or hidden by the person themself
--   explore_public_identities     carries it next to the verified badge, in the
--                                 same call
begin;

create table if not exists public.explore_contributors (
  user_id uuid primary key references auth.users(id) on delete cascade,
  -- The report it was given for.
  feedback_id uuid references public.user_care_feedback(id) on delete set null,
  granted_by uuid,
  granted_at timestamptz not null default now(),
  -- Their own choice: false hides it from everyone else.
  visible boolean not null default true
);
create index if not exists explore_contributors_feedback_idx on public.explore_contributors (feedback_id) where feedback_id is not null;
-- Read and written only through the functions below.
alter table public.explore_contributors enable row level security;
revoke all on table public.explore_contributors from public, anon, authenticated;

create or replace function public.admin_set_contributor(p_user uuid, p_on boolean, p_feedback uuid default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  if not coalesce(public.admin_has_permission('support.manage', 'explore'), false) then
    raise exception 'You do not have permission to give the Contributor badge.' using errcode = '42501';
  end if;

  if not coalesce(p_on, false) then
    delete from public.explore_contributors where user_id = p_user;
    if found then
      perform public.admin_log_action('contributor.removed', 'explore', 'user_care_feedback', p_feedback, null, '',
        jsonb_build_object('userId', p_user), null);
    end if;
    return false;
  end if;

  if not exists (
    select 1 from public.user_care_feedback feedback
    where feedback.user_id = p_user and (p_feedback is null or feedback.id = p_feedback)
  ) then
    raise exception 'This person has not sent anything in Your Voice.' using errcode = '22023';
  end if;

  insert into public.explore_contributors (user_id, feedback_id, granted_by)
  values (p_user, p_feedback, (select auth.uid()))
  on conflict (user_id) do nothing;
  if not found then return true; end if;

  perform public.admin_log_action('contributor.granted', 'explore', 'user_care_feedback', p_feedback, null, '',
    null, jsonb_build_object('userId', p_user));

  select nullif(split_part(btrim(profile.display_name), ' ', 1), '') into v_name
  from public.explore_profiles profile where profile.user_id = p_user;
  -- Told once, also if the badge is taken back and given again.
  insert into public.platform_notifications (
    user_id, sector, notification_type, title, body, priority, status,
    category, workspace, action_target, action_data, channels, presentation, dedupe_key
  ) values (
    p_user, 'explore', 'contributor_badge', 'You are a KunThai contributor',
    'Thank you' || coalesce(', ' || v_name, '') || '! What you sent in Your Voice helped make KunThai better. The Contributor badge is now on your profile. Tap it there to choose if people see it.',
    'high', 'unread', 'account', 'explore', 'explore:profile', '{}'::jsonb,
    array['in_app', 'push']::text[], 'floating', 'contributor-badge'
  )
  on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
  return true;
end;
$$;
revoke all on function public.admin_set_contributor(uuid, boolean, uuid) from public, anon;
grant execute on function public.admin_set_contributor(uuid, boolean, uuid) to authenticated;

-- Who has it among these people, also when they hide it.
create or replace function public.admin_list_contributors(p_users uuid[])
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select given.user_id
  from public.explore_contributors given
  where given.user_id = any (p_users[1:1000])
    and coalesce((select public.admin_has_permission('support.view', 'explore')), false);
$$;
revoke all on function public.admin_list_contributors(uuid[]) from public, anon;
grant execute on function public.admin_list_contributors(uuid[]) to authenticated;

-- Only ever the caller's own badge. Answers whether people see it now; null
-- when they have no badge.
create or replace function public.set_contributor_visible(p_visible boolean)
returns boolean
language sql
security definer
set search_path = ''
as $$
  update public.explore_contributors given
  set visible = coalesce(p_visible, true)
  where given.user_id = (select auth.uid())
  returning given.visible;
$$;
revoke all on function public.set_contributor_visible(boolean) from public, anon;
grant execute on function public.set_contributor_visible(boolean) to authenticated;

-- Two more columns, so the function is made again. A contributor who is not
-- verified has a row without a badge category. A hidden badge is not told to
-- anyone but the person themself (contributor_hidden).
drop function if exists public.explore_public_identities(uuid[]);
create function public.explore_public_identities(p_user_ids uuid[])
returns table (
  user_id uuid, badge_category text, standard_active boolean, professional_active boolean, show_professional boolean,
  display_position text, display_institution text, assurance_level text, public_user_id text, country_iso text, emblem_path text,
  contributor boolean, contributor_hidden boolean
)
language sql
stable
security definer
set search_path = public
as $$
  with asked as (
    select distinct id from unnest(coalesce(p_user_ids[1:100], '{}'::uuid[])) id where id is not null
  ),
  live as (
    select asked.id as asked_id, projection.*,
      coalesce(projection.standard_active, false) as standard_live,
      coalesce(projection.professional_active
        and (projection.professional_expires_at is null or projection.professional_expires_at > now()), false) as professional_live,
      coalesce(given.visible, false) as is_contributor,
      coalesce(not given.visible and asked.id = auth.uid(), false) as is_hidden_contributor
    from asked
    left join public.explore_public_verification projection on projection.user_id = asked.id
    left join public.explore_contributors given on given.user_id = asked.id
  )
  select
    live.asked_id,
    case
      when live.professional_live and live.show_professional then live.sector
      when live.standard_live then 'standard'
      else null
    end,
    live.standard_live,
    live.professional_live,
    live.professional_live and coalesce(live.show_professional, false),
    case when live.professional_live and live.show_professional then live.display_position else '' end,
    case when live.professional_live and live.show_professional then live.display_institution else '' end,
    case when live.professional_live and live.show_professional then live.professional_assurance else live.standard_assurance end,
    public.kunthai_public_user_id_from_uuid(live.asked_id),
    case when live.professional_live and live.show_professional then live.country_iso else '' end,
    case when live.professional_live and live.show_professional and live.sector <> 'government' then live.emblem_path else '' end,
    live.is_contributor,
    live.is_hidden_contributor
  from live
  where auth.uid() is not null
    and (live.standard_live or live.professional_live or live.is_contributor or live.is_hidden_contributor);
$$;
revoke all on function public.explore_public_identities(uuid[]) from public, anon;
grant execute on function public.explore_public_identities(uuid[]) to authenticated, service_role;

commit;
