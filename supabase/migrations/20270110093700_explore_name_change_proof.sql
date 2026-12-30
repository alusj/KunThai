-- Explore Verification: proof with a name change (2026-12-30).
--
-- A verified person who asks for a different name can add up to 2 files with
-- the reason (a marriage certificate, a new ID). Nobody has to.
--
-- - The files go to the private verification folder, under
--   <user id>/name-change/. Only officers who may open identity documents can
--   open them; each view is a link that stops working after a few minutes.
-- - Deleted 30 days after the officer's answer, at once when the request is
--   cancelled, and after 2 days when a file was picked but never sent. The
--   nightly job that deletes ID documents does it; it needs no change.
-- - Older app versions send no files and work as before.
--
-- Additive and safe to run again.

create table if not exists public.explore_name_change_proof (
  id uuid primary key default gen_random_uuid(),
  change_id uuid not null references public.explore_name_changes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  storage_bucket text not null default 'explore-verification-evidence',
  storage_path text not null unique,
  mime_type text not null,
  size_bytes bigint not null default 0,
  status text not null default 'active' check (status in ('active', 'purged')),
  purge_after timestamptz,
  purged_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists explore_name_change_proof_change_idx on public.explore_name_change_proof (change_id);
create index if not exists explore_name_change_proof_user_idx on public.explore_name_change_proof (user_id);
create index if not exists explore_name_change_proof_purge_idx
  on public.explore_name_change_proof (purge_after) where status = 'active' and purge_after is not null;

alter table public.explore_name_change_proof enable row level security;
revoke all on public.explore_name_change_proof from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. The files
-- ---------------------------------------------------------------------------

-- <own user id>/name-change/<file>
create or replace function public.explore_name_proof_is_own(p_name text)
returns boolean
language sql
stable
set search_path = public
as $$
  select auth.uid() is not null and (storage.foldername(p_name))[1] = auth.uid()::text
    and (storage.foldername(p_name))[2] = 'name-change' and cardinality(storage.foldername(p_name)) = 2;
$$;

-- Verified accounts only, and never more than a few files waiting.
create or replace function public.explore_name_proof_can_upload(p_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.explore_name_proof_is_own(p_name) and public.explore_name_has_badge(auth.uid())
    and (
      select count(*) from storage.objects object
      where object.bucket_id = 'explore-verification-evidence'
        and object.name like auth.uid()::text || '/name-change/%'
        and not exists (select 1 from public.explore_name_change_proof f where f.storage_path = object.name)
    ) < 10;
$$;

-- A file taken off the form again. One sent to the officers stays.
create or replace function public.explore_name_proof_can_remove(p_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.explore_name_proof_is_own(p_name)
    and not exists (select 1 from public.explore_name_change_proof f where f.storage_path = p_name);
$$;

create or replace function public.explore_name_proof_can_read(p_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.explore_name_change_proof f where f.storage_path = p_name and f.status = 'active')
    and public.admin_has_permission('explore_verification.review_identity', 'explore');
$$;

drop policy if exists "Verified people upload name change proof" on storage.objects;
create policy "Verified people upload name change proof"
on storage.objects for insert to authenticated
with check (bucket_id = 'explore-verification-evidence' and public.explore_name_proof_can_upload(name));

drop policy if exists "Verified people remove unsent name change proof" on storage.objects;
create policy "Verified people remove unsent name change proof"
on storage.objects for delete to authenticated
using (bucket_id = 'explore-verification-evidence' and public.explore_name_proof_can_remove(name));

-- People already read their own folder.
drop policy if exists "Officers read name change proof" on storage.objects;
create policy "Officers read name change proof"
on storage.objects for select to authenticated
using (bucket_id = 'explore-verification-evidence' and public.explore_name_proof_can_read(name));

-- ---------------------------------------------------------------------------
-- 2. Sending them
-- ---------------------------------------------------------------------------

-- Sent by the app after the save that made the request, with files it has
-- already uploaded. Type and size come from storage, not from the app.
create or replace function public.explore_name_change_proof(p_paths text[])
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_change uuid;
  v_path text;
  v_type text;
  v_size bigint;
  v_count integer;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select id into v_change from public.explore_name_changes
  where user_id = auth.uid() and status = 'pending' for update;
  if v_change is null then raise exception 'No name change is waiting.'; end if;

  foreach v_path in array coalesce(p_paths, '{}'::text[]) loop
    if not coalesce(public.explore_name_proof_is_own(v_path), false) then raise exception 'This file is not yours.' using errcode = '42501'; end if;
    select lower(coalesce(object.metadata ->> 'mimetype', '')), coalesce((object.metadata ->> 'size')::bigint, 0)
    into v_type, v_size
    from storage.objects object
    where object.bucket_id = 'explore-verification-evidence' and object.name = v_path;
    if not found then raise exception 'This file did not arrive. Add it again.'; end if;
    if v_type not in ('image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf') then
      raise exception 'Use a photo or a PDF.';
    end if;
    insert into public.explore_name_change_proof (change_id, user_id, storage_path, mime_type, size_bytes)
    values (v_change, auth.uid(), v_path, v_type, v_size)
    on conflict (storage_path) do nothing;
  end loop;

  select count(*) into v_count from public.explore_name_change_proof where change_id = v_change;
  if v_count > 2 then raise exception 'You can add up to 2 files.'; end if;
  return v_count;
end;
$$;

-- Answered: kept 30 days, then deleted. Cancelled: deleted the next night.
create or replace function public.explore_name_change_proof_closing()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.explore_name_change_proof
  set purge_after = case when new.status = 'cancelled' then now() else now() + interval '30 days' end
  where change_id = new.id and status = 'active';
  return null;
end;
$$;

drop trigger if exists explore_name_change_proof_closing on public.explore_name_changes;
create trigger explore_name_change_proof_closing
after update of status on public.explore_name_changes
for each row when (old.status = 'pending' and new.status <> 'pending')
execute function public.explore_name_change_proof_closing();

-- As before, with how many files were sent.
create or replace function public.explore_my_name_change()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('id', id, 'status', status, 'newName', new_name, 'withPhoto', new_avatar_url is not null,
    'reason', reason, 'userReason', user_reason, 'note', decision_note, 'createdAt', created_at, 'decidedAt', decided_at,
    'proofCount', (select count(*) from public.explore_name_change_proof f where f.change_id = explore_name_changes.id))
  from public.explore_name_changes
  where user_id = auth.uid() and (status = 'pending' or (status in ('declined', 'undone') and decided_at > now() - interval '7 days'))
  order by status = 'pending' desc, created_at desc limit 1;
$$;

-- ---------------------------------------------------------------------------
-- 3. Officers: as before, with the files
-- ---------------------------------------------------------------------------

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
        'proofCount', (select count(*) from public.explore_name_change_proof f where f.change_id = c.id),
        'proof', case when v_identity then coalesce((
          select jsonb_agg(jsonb_build_object('id', f.id, 'storagePath', case when f.status = 'active' then f.storage_path else '' end,
            'mimeType', f.mime_type, 'sizeBytes', f.size_bytes, 'status', f.status, 'createdAt', f.created_at) order by f.created_at, f.id)
          from public.explore_name_change_proof f where f.change_id = c.id), '[]'::jsonb) else '[]'::jsonb end,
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

-- ---------------------------------------------------------------------------
-- 4. Nightly deletion: ID documents as before, and these files
-- ---------------------------------------------------------------------------

create or replace function public.explore_verification_evidence_due_for_purge(p_limit integer default 200)
returns table (id uuid, storage_bucket text, storage_path text)
language sql
stable
security definer
set search_path = public
as $$
  select due.id, due.storage_bucket, due.storage_path
  from (
    select evidence.id, evidence.storage_bucket, evidence.storage_path, evidence.purge_after as due_at
    from public.explore_verification_evidence evidence
    where evidence.status in ('active', 'removed') and evidence.purge_after is not null and evidence.purge_after <= now()
    union all
    select f.id, f.storage_bucket, f.storage_path, f.purge_after
    from public.explore_name_change_proof f
    where f.status = 'active' and f.purge_after is not null and f.purge_after <= now()
    union all
    -- Picked, uploaded and never sent (or the account is gone).
    select object.id, object.bucket_id, object.name, object.created_at
    from storage.objects object
    where object.bucket_id = 'explore-verification-evidence'
      and split_part(object.name, '/', 2) = 'name-change'
      and object.created_at < now() - interval '2 days'
      and not exists (select 1 from public.explore_name_change_proof f where f.storage_path = object.name)
  ) due
  order by due.due_at
  limit least(greatest(coalesce(p_limit, 200), 1), 1000);
$$;

create or replace function public.explore_verification_mark_evidence_purged(p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
  v_proof integer;
begin
  update public.explore_verification_evidence set status = 'purged', purged_at = now()
  where id = any(coalesce(p_ids, '{}'::uuid[])) and status in ('active', 'removed');
  get diagnostics v_count = row_count;
  update public.explore_name_change_proof set status = 'purged', purged_at = now()
  where id = any(coalesce(p_ids, '{}'::uuid[])) and status = 'active';
  get diagnostics v_proof = row_count;
  return v_count + v_proof;
end;
$$;

create or replace function public.explore_verification_request_purge()
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_secret text;
begin
  if not exists (select 1 from public.explore_verification_evidence_due_for_purge(1)) then
    return;
  end if;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'kunthai_explore_purge_secret' limit 1;
  if v_secret is null then
    return;
  end if;
  perform net.http_post(
    url := 'https://gwiqnoymozmvzhfjvysy.supabase.co/functions/v1/explore-verification-purge',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-purge-secret', v_secret)
  );
exception when others then
  null;
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'explore_name_change_proof_closing()', 'explore_verification_request_purge()',
    'explore_verification_evidence_due_for_purge(integer)', 'explore_verification_mark_evidence_purged(uuid[])'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', fn);
  end loop;
  foreach fn in array array[
    'explore_name_proof_is_own(text)', 'explore_name_proof_can_upload(text)', 'explore_name_proof_can_remove(text)',
    'explore_name_proof_can_read(text)', 'explore_name_change_proof(text[])', 'explore_my_name_change()',
    'admin_explore_verification_name_changes(text, integer)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated', fn);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.explore_verification_evidence_due_for_purge(integer) to service_role;
    grant execute on function public.explore_verification_mark_evidence_purged(uuid[]) to service_role;
  end if;
end;
$$;
