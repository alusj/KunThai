-- Explore Verification: name changes on verified accounts (2026-12-23).
--
-- - A new photo is always instant. So is a small change of wording: capitals,
--   accents, spacing, word order, an initial, a shorter form of the same name,
--   a one-letter spelling fix, or the name on the approved ID.
-- - A different name keeps the old one until an officer approves it, and a new
--   photo sent together with it waits too. The person is told why, and gives
--   a reason for the officer.
-- - Every comparison is with the APPROVED name, never the last spelling, so a
--   name cannot be turned into another one letter at a time.
-- - Enforced in the database, so older app versions follow the same rule.
--   Accounts without a badge are not affected.
--
-- Additive and safe to run again.

create table if not exists public.explore_verified_names (
  user_id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.explore_name_changes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  approved_name text not null,
  old_name text not null,
  new_name text not null,
  old_avatar_url text,
  -- Set only when a new photo came with the new name and waits with it.
  new_avatar_url text,
  status text not null check (status in ('instant', 'pending', 'approved', 'declined', 'cancelled', 'undone')),
  reason text not null,
  decided_by uuid references auth.users(id) on delete set null,
  decision_note text not null default '',
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
-- Why the person wants the new name, in their own words. Only officers read it.
alter table public.explore_name_changes add column if not exists user_reason text not null default '';
create unique index if not exists explore_name_changes_one_pending_idx
  on public.explore_name_changes (user_id) where status = 'pending';
create index if not exists explore_name_changes_user_idx on public.explore_name_changes (user_id, created_at desc);
create index if not exists explore_name_changes_status_idx on public.explore_name_changes (status, created_at desc);

alter table public.explore_verified_names enable row level security;
alter table public.explore_name_changes enable row level security;
revoke all on public.explore_verified_names, public.explore_name_changes from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. Comparing two names
-- ---------------------------------------------------------------------------

-- Lower case, without accents, invisible characters or punctuation. Symbols
-- and emoji stay, so adding a check mark counts as a change.
create or replace function public.explore_name_key(p_name text)
returns text
language sql
immutable
set search_path = public
as $$
  select btrim(regexp_replace(regexp_replace(regexp_replace(
    lower(normalize(coalesce(p_name, ''), NFKD)),
    '[\u0300-\u036f\u064b-\u065f\u200b-\u200f\u2060\ufeff''’‘ʼ`´.]', '', 'g'),
    '[-_,;:/\\|()\[\]{}"&+*#@!?~=<>%]+', ' ', 'g'),
    '\s+', ' ', 'g'));
$$;

-- One letter added, removed or replaced, or two neighbours swapped.
create or replace function public.explore_name_one_edit(p_a text, p_b text)
returns boolean
language plpgsql
immutable
set search_path = public
as $$
declare
  a text := p_a;
  b text := p_b;
begin
  while a <> '' and b <> '' and left(a, 1) = left(b, 1) loop a := substr(a, 2); b := substr(b, 2); end loop;
  while a <> '' and b <> '' and right(a, 1) = right(b, 1) loop a := left(a, -1); b := left(b, -1); end loop;
  return (char_length(a) <= 1 and char_length(b) <= 1) or (char_length(a) = 2 and a = reverse(b));
end;
$$;

create or replace function public.explore_name_has_badge(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.explore_verification_credentials
    where user_id = p_user and status in ('active', 'suspended')
      and (expires_at is null or expires_at > now())
  );
$$;

-- Another account that already uses this word in its name.
create or replace function public.explore_name_word_in_use(p_user uuid, p_word text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.explore_profiles
    where user_id <> p_user and ' ' || lower(display_name) || ' ' like '% ' || p_word || ' %'
  );
$$;

-- instant: same | word_order | matches_id | short_form | initial | spelling
-- needs approval: reserved_word | other_verified | different_name
create or replace function public.explore_name_verdict(p_user uuid, p_approved text, p_new text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  a_key text := public.explore_name_key(p_approved);
  b_key text := public.explore_name_key(p_new);
  a text[] := string_to_array(a_key, ' ');
  b text[] := string_to_array(b_key, ' ');
  v_legal text[];
  v_long_a text[];
  v_long_b text[];
  v_at integer;
  v_old text;
  v_fresh text;
begin
  if replace(a_key, ' ', '') = replace(b_key, ' ', '') then
    return jsonb_build_object('instant', true, 'reason', 'same');
  end if;
  if (select array_agg(w order by w) from unnest(a) w) = (select array_agg(w order by w) from unnest(b) w) then
    return jsonb_build_object('instant', true, 'reason', 'word_order');
  end if;

  select string_to_array(public.explore_name_key(legal_name), ' ') into v_legal
  from public.explore_verification_applications
  where user_id = p_user and status = 'approved' and btrim(legal_name) <> ''
  order by decided_at desc nulls last limit 1;
  if cardinality(b) >= 2 and b <@ v_legal then
    return jsonb_build_object('instant', true, 'reason', 'matches_id');
  end if;

  if exists (select 1 from unnest(b) w where w <> all (a) and w = any (array[
    'kunthai', 'urmall', 'urride', 'official', 'verified', 'verification', 'support', 'admin', 'administrator',
    'moderator', 'staff', 'team', 'help', 'helpdesk', 'service', 'services', 'customer', 'security', 'bank', 'banking',
    'police', 'army', 'military', 'government', 'ministry', 'minister', 'president', 'presidency', 'parliament',
    'embassy', 'court', 'judge', 'commission', 'commissioner', 'authority', 'hospital', 'doctor', 'dr'])) then
    return jsonb_build_object('instant', false, 'reason', 'reserved_word');
  end if;
  if exists (
    select 1 from public.explore_verification_credentials credential
    join public.explore_profiles profile on profile.user_id = credential.user_id
    where credential.status in ('active', 'suspended') and credential.user_id <> p_user
      and public.explore_name_key(profile.display_name) = b_key
  ) then
    return jsonb_build_object('instant', false, 'reason', 'other_verified');
  end if;

  if cardinality(b) >= 2 and b <@ a and b[1] = a[1] and b[cardinality(b)] = a[cardinality(a)] then
    return jsonb_build_object('instant', true, 'reason', 'short_form');
  end if;
  select array_agg(w order by n) into v_long_a from unnest(a) with ordinality x(w, n) where char_length(w) > 1;
  select array_agg(w order by n) into v_long_b from unnest(b) with ordinality x(w, n) where char_length(w) > 1;
  if v_long_a = v_long_b and cardinality(b) - cardinality(v_long_b) <= 2
    and not exists (select 1 from unnest(b) w where char_length(w) = 1 and w !~ '^[[:alpha:]]$') then
    return jsonb_build_object('instant', true, 'reason', 'initial');
  end if;

  -- One word, one letter. Short words and first letters are left out, and so
  -- is a letter that turns one name people use into another (Amina, Amira).
  if cardinality(a) = cardinality(b)
    and (select count(*) from generate_subscripts(a, 1) i where a[i] <> b[i]) = 1 then
    select i into v_at from generate_subscripts(a, 1) i where a[i] <> b[i];
    v_old := a[v_at];
    v_fresh := b[v_at];
    if regexp_replace(v_old, '(.)\1+', '\1', 'g') = regexp_replace(v_fresh, '(.)\1+', '\1', 'g') then
      return jsonb_build_object('instant', true, 'reason', 'spelling');
    end if;
    if least(char_length(v_old), char_length(v_fresh)) >= 5 and left(v_old, 1) = left(v_fresh, 1)
      and public.explore_name_one_edit(v_old, v_fresh)
      and not (public.explore_name_word_in_use(p_user, v_old) and public.explore_name_word_in_use(p_user, v_fresh)) then
      return jsonb_build_object('instant', true, 'reason', 'spelling');
    end if;
  end if;

  return jsonb_build_object('instant', false, 'reason', 'different_name');
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Saving a profile
-- ---------------------------------------------------------------------------

create or replace function public.explore_profiles_verified_name()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old_name text;
  v_old_avatar text;
  v_approved text;
  v_verdict jsonb;
  v_photo boolean;
  p public.explore_name_changes%rowtype;
begin
  if tg_op = 'DELETE' then
    -- Remembered, so deleting and creating the profile again is not a way round.
    if exists (select 1 from auth.users where id = old.user_id) and public.explore_name_has_badge(old.user_id) then
      insert into public.explore_verified_names (user_id, name) values (old.user_id, old.display_name)
      on conflict (user_id) do nothing;
    end if;
    return old;
  end if;

  if coalesce(current_setting('kunthai.name_approval', true), '') = 'on' then return new; end if;

  if tg_op = 'INSERT' then
    -- An upsert of an existing profile is handled by the update that follows.
    if exists (select 1 from public.explore_profiles where user_id = new.user_id) then return new; end if;
    if not public.explore_name_has_badge(new.user_id) then return new; end if;
    select name into v_approved from public.explore_verified_names where user_id = new.user_id;
    if v_approved is null then return new; end if;
    v_old_name := v_approved;
    v_old_avatar := '';
  else
    if auth.uid() is null or new.display_name is not distinct from old.display_name then return new; end if;
    if not public.explore_name_has_badge(old.user_id) then
      delete from public.explore_verified_names where user_id = old.user_id;
      return new;
    end if;
    v_old_name := coalesce(old.display_name, '');
    v_old_avatar := coalesce(old.avatar_url, '');
    insert into public.explore_verified_names (user_id, name) values (old.user_id, v_old_name)
    on conflict (user_id) do nothing;
    select name into v_approved from public.explore_verified_names where user_id = old.user_id;
  end if;

  v_verdict := public.explore_name_verdict(new.user_id, v_approved, new.display_name);
  if (v_verdict ->> 'instant')::boolean then
    if new.display_name is distinct from v_old_name then
      insert into public.explore_name_changes (user_id, approved_name, old_name, new_name, status, reason)
      values (new.user_id, v_approved, v_old_name, new.display_name, 'instant', v_verdict ->> 'reason');
    end if;
    return new;
  end if;

  v_photo := coalesce(new.avatar_url, '') is distinct from v_old_avatar;
  select * into p from public.explore_name_changes where user_id = new.user_id and status = 'pending' for update;

  if p.id is null and exists (
    select 1 from public.explore_name_changes
    where user_id = new.user_id and status in ('declined', 'undone') and decided_at > now() - interval '30 days'
      and public.explore_name_key(new_name) = public.explore_name_key(new.display_name)
  ) then
    -- Declined a short while ago: not asked again. The photo alone is fine.
    new.display_name := v_old_name;
    return new;
  end if;

  if p.id is not null and p.new_name = new.display_name then
    if v_photo then
      update public.explore_name_changes set new_avatar_url = new.avatar_url where id = p.id;
    end if;
  else
    update public.explore_name_changes set status = 'cancelled', decided_at = now() where id = p.id;
    insert into public.explore_name_changes (
      user_id, approved_name, old_name, new_name, old_avatar_url, new_avatar_url, status, reason
    ) values (
      new.user_id, v_approved, v_old_name, new.display_name, v_old_avatar,
      case when v_photo then new.avatar_url end, 'pending', v_verdict ->> 'reason'
    ) returning * into p;
    perform public.explore_verification_notify(
      new.user_id, 'name_change_pending', 'Your new name is being checked',
      'You have a verified badge, so an officer checks a new name before it shows. This stops people using a badge to pretend to be someone else. Your current name and badge stay until then.',
      'name-change-pending:' || p.id, jsonb_build_object('nameChangeId', p.id));
  end if;

  new.display_name := v_old_name;
  if v_photo then new.avatar_url := v_old_avatar; end if;
  return new;
end;
$$;

drop trigger if exists explore_profiles_verified_name on public.explore_profiles;
create trigger explore_profiles_verified_name
before insert or delete or update of display_name on public.explore_profiles
for each row execute function public.explore_profiles_verified_name();

-- Posts and comments keep a copy of the name, sent by the app. On a verified
-- account that copy is always the profile's own.
create or replace function public.explore_verified_author_name()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  p record;
begin
  if auth.uid() is null or new.user_id is null or coalesce(new.actor_type, '') = 'space' then return new; end if;
  if tg_op = 'UPDATE' and new.author_name is not distinct from old.author_name
    and new.author_avatar_url is not distinct from old.author_avatar_url then return new; end if;
  if not public.explore_name_has_badge(new.user_id) then return new; end if;
  select display_name, avatar_url into p from public.explore_profiles where user_id = new.user_id;
  if found and coalesce(p.display_name, '') <> '' then
    new.author_name := p.display_name;
    new.author_avatar_url := p.avatar_url;
  end if;
  return new;
end;
$$;

drop trigger if exists explore_posts_verified_author_name on public.explore_posts;
create trigger explore_posts_verified_author_name
before insert or update of author_name, author_avatar_url on public.explore_posts
for each row execute function public.explore_verified_author_name();
drop trigger if exists explore_comments_verified_author_name on public.explore_post_comments;
create trigger explore_comments_verified_author_name
before insert or update of author_name, author_avatar_url on public.explore_post_comments
for each row execute function public.explore_verified_author_name();

-- ---------------------------------------------------------------------------
-- 3. What the person sees
-- ---------------------------------------------------------------------------

-- Asked before saving, so the app can explain first.
create or replace function public.explore_name_change_check(p_name text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_current text;
  v_approved text;
  v_verdict jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select display_name into v_current from public.explore_profiles where user_id = auth.uid();
  if v_current is null or btrim(coalesce(p_name, '')) = v_current or not public.explore_name_has_badge(auth.uid()) then
    return jsonb_build_object('instant', true, 'reason', 'free');
  end if;
  select name into v_approved from public.explore_verified_names where user_id = auth.uid();
  v_verdict := public.explore_name_verdict(auth.uid(), coalesce(v_approved, v_current), p_name);
  return v_verdict || jsonb_build_object('declined', not (v_verdict ->> 'instant')::boolean and exists (
    select 1 from public.explore_name_changes
    where user_id = auth.uid() and status in ('declined', 'undone') and decided_at > now() - interval '30 days'
      and public.explore_name_key(new_name) = public.explore_name_key(p_name)));
end;
$$;

create or replace function public.explore_my_name_change()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('id', id, 'status', status, 'newName', new_name, 'withPhoto', new_avatar_url is not null,
    'reason', reason, 'userReason', user_reason, 'note', decision_note, 'createdAt', created_at, 'decidedAt', decided_at)
  from public.explore_name_changes
  where user_id = auth.uid() and (status = 'pending' or (status in ('declined', 'undone') and decided_at > now() - interval '7 days'))
  order by status = 'pending' desc, created_at desc limit 1;
$$;

-- Sent by the app right after the save that made the request.
create or replace function public.explore_name_change_reason(p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text := left(btrim(regexp_replace(coalesce(p_reason, ''), '\s+', ' ', 'g')), 300);
begin
  if char_length(v_reason) < 10 then raise exception 'Write at least 10 characters.'; end if;
  update public.explore_name_changes set user_reason = v_reason where user_id = auth.uid() and status = 'pending';
  if not found then raise exception 'No name change is waiting.'; end if;
end;
$$;

create or replace function public.explore_cancel_name_change()
returns void
language sql
security definer
set search_path = public
as $$
  update public.explore_name_changes set status = 'cancelled', decided_at = now()
  where user_id = auth.uid() and status = 'pending';
$$;

-- ---------------------------------------------------------------------------
-- 4. Officers
-- ---------------------------------------------------------------------------

-- Puts a name (and photo) on the profile, the sign-in account and past posts.
create or replace function public.explore_name_apply(p_user uuid, p_name text, p_avatar text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_avatar text;
begin
  perform set_config('kunthai.name_approval', 'on', true);
  update public.explore_profiles set display_name = p_name, avatar_url = coalesce(p_avatar, avatar_url)
  where user_id = p_user returning avatar_url into v_avatar;
  perform set_config('kunthai.name_approval', '', true);
  update auth.users set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb)
    || jsonb_build_object('display_name', p_name, 'full_name', p_name)
    || case when p_avatar is null then '{}'::jsonb else jsonb_build_object('avatar_url', p_avatar, 'picture', p_avatar) end
  where id = p_user;
  update public.explore_posts set author_name = p_name, author_avatar_url = v_avatar
  where user_id = p_user and coalesce(actor_type, '') <> 'space';
  update public.explore_post_comments set author_name = p_name, author_avatar_url = v_avatar
  where user_id = p_user and coalesce(actor_type, '') <> 'space';
end;
$$;

create or replace function public.admin_explore_verification_name_changes(p_filter text default 'pending', p_limit integer default 100)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me uuid := public.explore_verification_require('explore_verification.view');
  v_decide boolean := public.admin_has_permission('explore_verification.decide', 'explore');
  v_identity boolean := public.admin_has_permission('explore_verification.review_identity', 'explore');
begin
  return jsonb_build_object(
    'counts', (select jsonb_build_object(
        'pending', count(*) filter (where status = 'pending'),
        'instant', count(*) filter (where status = 'instant'),
        'decided', count(*) filter (where status in ('approved', 'declined', 'undone')))
      from public.explore_name_changes),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'userId', c.user_id, 'publicUserId', public.kunthai_public_user_id_from_uuid(c.user_id),
        'username', coalesce(profile.username, ''), 'displayName', coalesce(profile.display_name, ''),
        'avatarUrl', coalesce(profile.avatar_url, ''),
        'approvedName', c.approved_name, 'oldName', c.old_name, 'newName', c.new_name,
        'newAvatarUrl', coalesce(c.new_avatar_url, ''),
        'legalName', case when v_identity then coalesce(identity.legal_name, '') else '' end,
        'status', c.status, 'reason', c.reason, 'userReason', c.user_reason, 'note', c.decision_note,
        'decidedBy', case when c.decided_by is null then '' else public.explore_verification_staff_name(c.decided_by) end,
        'createdAt', c.created_at, 'decidedAt', c.decided_at,
        'canDecide', v_decide and c.user_id <> v_me and c.status = 'pending',
        'canUndo', v_decide and c.user_id <> v_me and c.status = 'instant'
          and c.new_name = profile.display_name and c.new_name <> c.approved_name
      ) order by c.sort_at)
      from (
        select *, case when status = 'pending' then extract(epoch from created_at)
          else -extract(epoch from coalesce(decided_at, created_at)) end as sort_at
        from public.explore_name_changes
        where case p_filter
          when 'pending' then status = 'pending'
          when 'instant' then status = 'instant'
          when 'decided' then status in ('approved', 'declined', 'undone')
          else true end
        order by sort_at limit least(greatest(coalesce(p_limit, 100), 1), 200)
      ) c
      left join public.explore_profiles profile on profile.user_id = c.user_id
      left join lateral (
        select application.legal_name from public.explore_verification_applications application
        where application.user_id = c.user_id and application.status = 'approved' and btrim(application.legal_name) <> ''
        order by application.decided_at desc nulls last limit 1
      ) identity on true
    ), '[]'::jsonb));
end;
$$;

-- p_action: approve | decline (a waiting name), undo (an instant change).
create or replace function public.admin_explore_verification_decide_name(p_change_id uuid, p_action text, p_note text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := public.explore_verification_require('explore_verification.decide');
  v_note text := left(btrim(coalesce(p_note, '')), 500);
  v_status text;
  v_current text;
  c public.explore_name_changes%rowtype;
begin
  select * into c from public.explore_name_changes where id = p_change_id for update;
  if c.id is null then raise exception 'This name change was not found.'; end if;
  if c.user_id = v_me then raise exception 'Nobody can decide about their own account.'; end if;
  if p_action not in ('approve', 'decline', 'undo') then raise exception 'Unknown action.'; end if;
  if c.status <> (case when p_action = 'undo' then 'instant' else 'pending' end) then
    raise exception 'This name change has already been answered.';
  end if;
  if p_action <> 'approve' and char_length(v_note) < 5 then
    raise exception 'Give a reason. The person sees it.';
  end if;
  select display_name into v_current from public.explore_profiles where user_id = c.user_id for update;

  if p_action = 'approve' then
    v_status := 'approved';
    -- A photo changed again while waiting stays.
    perform public.explore_name_apply(c.user_id, c.new_name, (
      select c.new_avatar_url from public.explore_profiles
      where user_id = c.user_id and coalesce(avatar_url, '') = coalesce(c.old_avatar_url, '')));
    insert into public.explore_verified_names (user_id, name) values (c.user_id, c.new_name)
    on conflict (user_id) do update set name = excluded.name, updated_at = now();
    perform public.explore_verification_notify(c.user_id, 'name_change_approved', 'Your new name is approved',
      'Your profile now shows ' || c.new_name || '. Your badge stays.', 'name-change-approved:' || c.id);
  elsif p_action = 'decline' then
    v_status := 'declined';
    perform public.explore_verification_notify(c.user_id, 'name_change_declined', 'Your new name was not approved',
      v_note || ' Your current name and badge stay.', 'name-change-declined:' || c.id);
  else
    if v_current is distinct from c.new_name then raise exception 'The name has changed again since.'; end if;
    v_status := 'undone';
    perform public.explore_name_apply(c.user_id, c.approved_name, null);
    perform public.explore_verification_notify(c.user_id, 'name_change_undone', 'Your approved name was put back',
      v_note || ' Your badge stays.', 'name-change-undone:' || c.id);
  end if;

  update public.explore_name_changes
  set status = v_status, decided_by = v_me, decision_note = v_note, decided_at = now() where id = c.id;
  perform public.explore_verification_log(c.user_id, 'officer', 'name_change_' || v_status, null, null, null, null, v_note);
  perform public.admin_log_action('explore_verification.name_' || v_status, 'explore', 'user', c.user_id, null, v_note,
    jsonb_build_object('name', v_current), jsonb_build_object('name', case v_status when 'approved' then c.new_name
      when 'undone' then c.approved_name else v_current end), jsonb_build_object('nameChangeId', c.id, 'askedFor', c.new_name));
  return jsonb_build_object('status', v_status);
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'explore_name_key(text)', 'explore_name_one_edit(text, text)', 'explore_name_has_badge(uuid)',
    'explore_name_word_in_use(uuid, text)', 'explore_name_verdict(uuid, text, text)',
    'explore_profiles_verified_name()', 'explore_verified_author_name()', 'explore_name_apply(uuid, text, text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', fn);
  end loop;
  foreach fn in array array[
    'explore_name_change_check(text)', 'explore_my_name_change()', 'explore_name_change_reason(text)', 'explore_cancel_name_change()',
    'admin_explore_verification_name_changes(text, integer)', 'admin_explore_verification_decide_name(uuid, text, text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated', fn);
  end loop;
end;
$$;
