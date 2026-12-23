-- Explore Verification: a short video recorded in the app (2026-12-23).
--
-- - Required for professional verification. For standard verification only
--   when an officer asks for it ("selfie_video" in an information request).
-- - The server picks a random instruction (which way to turn, three digits to
--   say). It is good for twenty minutes (a slow upload included) and one
--   video, so a video cannot be prepared in advance.
-- - An officer watches it and compares it with the document by eye. This is
--   not automatic face recognition or liveness detection.
-- - Identity evidence like the selfie: private, same officer permission,
--   deleted 90 days after the decision.
--
-- Additive and safe to run again. "videoForProfessional": false in the
-- 'explore_verification' flag's configuration makes the video optional.

-- { next: {turn, digits, expiresAt}, used: {turn, digits, evidenceId, recordedAt}, issued, windowStart }
alter table public.explore_verification_applications
  add column if not exists video_challenge jsonb not null default '{}'::jsonb;

alter table public.explore_verification_evidence drop constraint if exists explore_verification_evidence_kind_check;
alter table public.explore_verification_evidence add constraint explore_verification_evidence_kind_check check (kind in (
  'id_front', 'id_back', 'selfie', 'selfie_video',
  'staff_id', 'appointment_letter', 'employment_confirmation', 'business_registration',
  'ownership_proof', 'director_appointment', 'ngo_registration', 'professional_licence', 'other'
));

update storage.buckets
set allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf', 'video/mp4', 'video/webm']
where id = 'explore-verification-evidence';

create or replace function public.explore_verification_evidence_class(p_kind text)
returns text
language sql
immutable
as $$
  select case when p_kind in ('id_front', 'id_back', 'selfie', 'selfie_video') then 'identity' else 'professional' end;
$$;

-- Whether an application takes a video, and whether it cannot be sent without one.
create or replace function public.explore_verification_video_rule(p_kind text, p_info_request jsonb)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when jsonb_typeof(p_info_request -> 'items') = 'array' and (p_info_request -> 'items') ? 'selfie_video' then 'required'
    when p_kind <> 'professional' then 'none'
    when coalesce((public.explore_verification_config() ->> 'videoForProfessional')::boolean, true) then 'required'
    else 'optional'
  end;
$$;

-- What the app may read, now with whether professional needs the video.
create or replace function public.explore_verification_public_settings()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'enabled', public.explore_verification_enabled(),
    'positionWords', (cfg ->> 'positionWords')::int,
    'positionChars', (cfg ->> 'positionChars')::int,
    'institutionWords', (cfg ->> 'institutionWords')::int,
    'institutionChars', (cfg ->> 'institutionChars')::int,
    'minimumAge', (cfg ->> 'minimumAge')::int,
    'professionalValidityMonths', (cfg ->> 'professionalValidityMonths')::int,
    'videoForProfessional', coalesce((cfg ->> 'videoForProfessional')::boolean, true)
  )
  from (select public.explore_verification_config() as cfg) settings;
$$;

-- A fresh instruction for the next recording.
create or replace function public.explore_verification_video_challenge(p_application_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.explore_verification_applications%rowtype;
  v_window timestamptz;
  v_issued integer;
  v_next jsonb;
begin
  v := public.explore_verification_own_application(p_application_id, true);
  if v.status not in ('draft', 'info_requested') then
    raise exception 'Files can no longer be added to this application.';
  end if;
  if public.explore_verification_video_rule(v.kind, v.info_request) = 'none' then
    raise exception 'This application does not need a video.';
  end if;

  -- Asking again and again for a convenient instruction is not possible.
  v_window := (v.video_challenge ->> 'windowStart')::timestamptz;
  if v_window is null or v_window < now() - interval '1 hour' then
    v_window := now();
    v_issued := 0;
  else
    v_issued := coalesce((v.video_challenge ->> 'issued')::int, 0);
  end if;
  if v_issued >= 12 then
    raise exception 'Too many tries. Record your video again in an hour.';
  end if;

  v_next := jsonb_build_object(
    'turn', case when random() < 0.5 then 'left' else 'right' end,
    'digits', (select string_agg(n::text, '' order by place) from (
      select n, random() as place from generate_series(1, 9) n order by place limit 3) picked),
    'expiresAt', now() + interval '20 minutes'
  );
  update public.explore_verification_applications
  set video_challenge = video_challenge || jsonb_build_object('next', v_next, 'issued', v_issued + 1, 'windowStart', v_window)
  where id = v.id;
  return v_next;
end;
$$;

-- Registers a video recorded for the instruction above; it replaces the last one.
create or replace function public.explore_verification_register_video(
  p_application_id uuid,
  p_storage_path text,
  p_mime_type text,
  p_size_bytes bigint,
  p_sha256 text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := public.explore_verification_current_user();
  v public.explore_verification_applications%rowtype;
  v_next jsonb;
  v_id uuid;
begin
  v := public.explore_verification_own_application(p_application_id, true);
  if v.status not in ('draft', 'info_requested') then
    raise exception 'Files can no longer be added to this application.';
  end if;
  if public.explore_verification_video_rule(v.kind, v.info_request) = 'none' then
    raise exception 'This application does not need a video.';
  end if;
  v_next := v.video_challenge -> 'next';
  if v_next is null or (v_next ->> 'expiresAt')::timestamptz < now() then
    raise exception 'The instruction has expired. Record your video again.';
  end if;
  if coalesce(p_storage_path, '') not like v_user::text || '/' || v.id::text || '/%' or p_storage_path like '%..%' then
    raise exception 'This file is not in your application folder.';
  end if;
  if lower(coalesce(p_mime_type, '')) not in ('video/mp4', 'video/webm') then
    raise exception 'Record the video in KunThai.';
  end if;
  if coalesce(p_size_bytes, 0) <= 0 or p_size_bytes > 10485760 then
    raise exception 'Each file can be at most 10 MB.';
  end if;
  if not exists (
    select 1 from storage.objects object
    where object.bucket_id = 'explore-verification-evidence' and object.name = p_storage_path
  ) then
    raise exception 'The upload did not finish. Try again.';
  end if;

  insert into public.explore_verification_evidence (
    application_id, user_id, kind, evidence_class, storage_path, mime_type, size_bytes, sha256
  ) values (
    v.id, v_user, 'selfie_video', 'identity', p_storage_path, lower(p_mime_type), p_size_bytes,
    left(lower(regexp_replace(coalesce(p_sha256, ''), '[^0-9a-fA-F]', '', 'g')), 64)
  )
  on conflict (storage_path) do nothing
  returning id into v_id;
  if v_id is null then
    raise exception 'This file is already attached.';
  end if;

  update public.explore_verification_evidence set status = 'removed', purge_after = now()
  where application_id = v.id and kind = 'selfie_video' and status = 'active' and id <> v_id;

  update public.explore_verification_applications
  set video_challenge = (video_challenge - 'next') || jsonb_build_object('used',
        (v_next - 'expiresAt') || jsonb_build_object('evidenceId', v_id, 'recordedAt', now())),
      updated_at = now()
  where id = v.id;
  return public.explore_verification_application_json(v.id);
end;
$$;

-- Sending needs the video where it is required. When an officer asked for a
-- new one, a video from before the request does not count.
create or replace function public.explore_verification_require_video()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.explore_verification_video_rule(old.kind, case when old.status = 'info_requested' then old.info_request end) = 'required'
    and not exists (
      select 1 from public.explore_verification_evidence
      where application_id = old.id and kind = 'selfie_video' and status = 'active'
        and (old.status <> 'info_requested' or not coalesce((old.info_request -> 'items') ? 'selfie_video', false)
          or created_at > old.info_requested_at)
    ) then
    raise exception 'Record the short video so an officer can confirm it is you.';
  end if;
  return new;
end;
$$;

drop trigger if exists explore_verification_require_video on public.explore_verification_applications;
create trigger explore_verification_require_video
before update of status on public.explore_verification_applications
for each row
when (old.status in ('draft', 'info_requested') and new.status in ('submitted', 'resubmitted'))
execute function public.explore_verification_require_video();

revoke all on function public.explore_verification_video_rule(text, jsonb) from public, anon, authenticated;
revoke all on function public.explore_verification_require_video() from public, anon, authenticated;
revoke all on function public.explore_verification_video_challenge(uuid) from public, anon;
revoke all on function public.explore_verification_register_video(uuid, text, text, bigint, text) from public, anon;
grant execute on function public.explore_verification_video_challenge(uuid) to authenticated;
grant execute on function public.explore_verification_register_video(uuid, text, text, bigint, text) to authenticated;
