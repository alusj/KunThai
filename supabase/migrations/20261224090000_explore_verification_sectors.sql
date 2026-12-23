-- Professional verification: its own questions for each sector, and a small
-- flag or picture beside the two lines on posts (2026-12-24).
--
-- - Answers that differ by sector go in sector_details (known keys only).
-- - Government shows the flag of the country they work for; it needs no upload.
--   Business, Private and NGO may add one small square picture (their logo).
--   It is optional, public once approved, and an officer can take it away.
-- - The two lines may be longer, so official names from any country fit: 7
--   words and 40 letters for the workplace ("Government of the United Arab
--   Emirates"), 4 words and 24 letters for the title ("Deputy Prime Minister").
-- - "Profession" is no longer asked of everybody. A holder of a high office may
--   send an official web page in place of a document; Government still needs
--   two officers.
--
-- Badges already given do not change. Nothing is deleted. Safe to run twice.

alter table public.explore_verification_applications add column if not exists sector_details jsonb not null default '{}'::jsonb;
alter table public.explore_professional_affiliations
  add column if not exists sector_details jsonb not null default '{}'::jsonb,
  add column if not exists emblem_path text not null default '';
alter table public.explore_public_verification add column if not exists emblem_path text not null default '';

alter table public.explore_verification_evidence drop constraint if exists explore_verification_evidence_kind_check;
alter table public.explore_verification_evidence add constraint explore_verification_evidence_kind_check check (kind in (
  'id_front', 'id_back', 'selfie', 'selfie_video',
  'staff_id', 'appointment_letter', 'employment_confirmation', 'business_registration',
  'ownership_proof', 'director_appointment', 'ngo_registration', 'professional_licence', 'other', 'emblem'
));
alter table public.explore_verification_evidence drop constraint if exists explore_verification_evidence_evidence_class_check;
alter table public.explore_verification_evidence add constraint explore_verification_evidence_evidence_class_check
  check (evidence_class in ('identity', 'professional', 'emblem'));

-- ---------------------------------------------------------------------------
-- Limits and small helpers
-- ---------------------------------------------------------------------------

create or replace function public.explore_verification_config()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'positionWords', 4,
    'positionChars', 24,
    'institutionWords', 7,
    'institutionChars', 40,
    'professionalValidityMonths', 12,
    'renewalReminderDays', jsonb_build_array(30, 7, 1),
    'invitationValidityDays', jsonb_build_array(7, 14, 30, 60),
    'invitationDefaultDays', 14,
    'invitationBatchMax', 200,
    'invitationCooldownDays', 30,
    'minimumAge', 18,
    'identityEvidenceRetentionDays', 90,
    'professionalEvidenceRetentionDays', 90,
    'legacyReconfirmDays', 30
  ) || coalesce(
    (select flag.configuration from public.admin_feature_flags flag where flag.flag_key = 'explore_verification'),
    '{}'::jsonb
  );
$$;

create or replace function public.explore_verification_clean_details(p_details jsonb)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select coalesce(jsonb_object_agg(item.key, public.explore_verification_clean(item.value, 120)), '{}'::jsonb)
  from jsonb_each_text(case when jsonb_typeof(p_details) = 'object' then p_details else '{}'::jsonb end) item
  where item.key in ('level', 'stateName', 'department', 'constituency', 'businessType', 'registrationNumber',
      'city', 'worksFor', 'licenceNumber', 'scope')
    and btrim(coalesce(item.value, '')) <> '';
$$;

-- Must match isHighOffice() in src/Backend/services/explore/verificationSectors.js.
create or replace function public.explore_verification_high_office(p_position text)
returns boolean
language sql
immutable
as $$
  select lower(btrim(coalesce(p_position, ''))) ~ '^((acting|deputy|vice|first|second)[ -]+)*(president|prime minister|chief minister|minister|secretary of state|attorney general|speaker|chief justice|head of state|head of government|chancellor|premier|governor|inspector general|chief of defence staff|king|queen|emir|sultan)($|[^a-z])'
    or lower(btrim(coalesce(p_position, ''))) ~ '^(vice[- ]?)?(présidente?|presidente|presidenta|premi[eè]re? ministre|ministre|primer ministro|primera ministra|primeiro[- ]ministro|primeira[- ]ministra|ministr[oa]|gouverneure?|gobernador|governador|bundeskanzler(in)?|bundespräsident(in)?|ministerpräsident(in)?|bundesminister(in)?|ministerin|presiden|perdana menteri|menteri|gubernur|президент|премьер|министр|губернатор|tổng thống|chủ tịch nước|thủ tướng|bộ trưởng|总统|主席|总理|部长|省长|大統領|首相|総理|大臣|رئيس|الرئيس|وزير|الوزير|ملك|صدر|وزیر|राष्ट्रपति|प्रधान ?मंत्री|मुख्य ?मंत्री|मंत्री|পররাষ্ট্রমন্ত্রী|রাষ্ট্রপতি|প্রধানমন্ত্রী|মন্ত্রী|पंतप्रधान|मुख्यमंत्री)';
$$;

-- ---------------------------------------------------------------------------
-- The picture: a public bucket for small images only
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('explore-verification-emblems', 'explore-verification-emblems', true, 307200, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Files can be added and removed only while the application is open; there is
-- no update policy, so an approved picture can never be swapped for another.
drop policy if exists "Applicants upload own verification picture" on storage.objects;
create policy "Applicants upload own verification picture"
on storage.objects for insert to authenticated
with check (bucket_id = 'explore-verification-emblems' and public.explore_verification_can_upload(name));

drop policy if exists "Applicants read own verification picture" on storage.objects;
create policy "Applicants read own verification picture"
on storage.objects for select to authenticated
using (bucket_id = 'explore-verification-emblems' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Applicants remove own draft picture" on storage.objects;
create policy "Applicants remove own draft picture"
on storage.objects for delete to authenticated
using (bucket_id = 'explore-verification-emblems' and public.explore_verification_can_upload(name));

create or replace function public.explore_verification_register_emblem(
  p_application_id uuid,
  p_storage_path text,
  p_mime_type text,
  p_size_bytes bigint
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := public.explore_verification_current_user();
  v public.explore_verification_applications%rowtype;
  v_id uuid;
begin
  v := public.explore_verification_own_application(p_application_id, true);
  if v.status not in ('draft', 'info_requested') then
    raise exception 'Files can no longer be added to this application.';
  end if;
  if v.kind <> 'professional' or v.sector = 'government' then
    raise exception 'A picture can be added for Business, Private and NGO only.';
  end if;
  if coalesce(p_storage_path, '') not like v_user::text || '/' || v.id::text || '/%' or p_storage_path like '%..%' then
    raise exception 'This file is not in your application folder.';
  end if;
  if lower(coalesce(p_mime_type, '')) not in ('image/png', 'image/jpeg', 'image/webp')
     or coalesce(p_size_bytes, 0) <= 0 or p_size_bytes > 307200 then
    raise exception 'Choose a small square picture (JPG, PNG or WebP).';
  end if;
  if not exists (
    select 1 from storage.objects object
    where object.bucket_id = 'explore-verification-emblems' and object.name = p_storage_path
  ) then
    raise exception 'The upload did not finish. Try again.';
  end if;
  if (select count(*) from public.explore_verification_evidence
      where application_id = v.id and kind = 'emblem' and created_at > now() - interval '1 day') >= 20 then
    raise exception 'Too many pictures today. Try again tomorrow.';
  end if;

  -- One picture at a time: a new one takes the place of the last.
  update public.explore_verification_evidence set status = 'removed', purge_after = now()
  where application_id = v.id and kind = 'emblem' and status = 'active' and storage_path <> p_storage_path;

  insert into public.explore_verification_evidence (
    application_id, user_id, kind, evidence_class, storage_bucket, storage_path, mime_type, size_bytes
  ) values (
    v.id, v_user, 'emblem', 'emblem', 'explore-verification-emblems', p_storage_path, lower(p_mime_type), p_size_bytes
  )
  on conflict (storage_path) do nothing
  returning id into v_id;
  if v_id is null then
    raise exception 'This file is already attached.';
  end if;

  update public.explore_verification_applications set updated_at = now() where id = v.id;
  return public.explore_verification_application_json(v.id);
end;
$$;

-- An officer takes the picture away, before or after approval. The badge stays.
create or replace function public.admin_explore_verification_remove_emblem(p_application_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := public.explore_verification_require('explore_verification.decide');
  v public.explore_verification_applications%rowtype;
  v_reason text := left(btrim(coalesce(p_reason, '')), 500);
  v_id uuid;
begin
  select * into v from public.explore_verification_applications where id = p_application_id and status <> 'draft' for update;
  if v.id is null then raise exception 'This application was not found.'; end if;
  if v.user_id = v_actor then raise exception 'Nobody can review their own application.'; end if;
  if char_length(v_reason) < 5 then raise exception 'Give a reason. The account holder sees it.'; end if;

  update public.explore_verification_evidence set status = 'removed', purge_after = now()
  where application_id = v.id and kind = 'emblem' and status = 'active'
  returning id into v_id;
  if v_id is null then raise exception 'There is no picture on this application.'; end if;

  update public.explore_professional_affiliations set emblem_path = '', updated_at = now()
  where application_id = v.id and emblem_path <> '';
  perform public.explore_verification_refresh_public(v.user_id);
  perform public.explore_verification_log(v.user_id, 'officer', 'picture_removed', v.id, null, null, null, v_reason);
  perform public.explore_verification_notify(v.user_id, 'verification_picture_removed', 'Verification picture removed',
    v_reason, 'verification-picture:' || v_id, jsonb_build_object('applicationId', v.id));
  perform public.admin_log_action('explore_verification.picture_removed', 'explore', 'explore_verification_application', v.id, null,
    v_reason, '{}'::jsonb, '{}'::jsonb, jsonb_build_object('reference', v.reference));
  return jsonb_build_object('status', v.status);
end;
$$;

-- ---------------------------------------------------------------------------
-- The existing steps, with the new answers
-- ---------------------------------------------------------------------------

create or replace function public.explore_verification_save_draft(
  p_application_id uuid,
  p_kind text,
  p_sector text default null,
  p_fields jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := public.explore_verification_current_user();
  v public.explore_verification_applications%rowtype;
  f jsonb := coalesce(p_fields, '{}'::jsonb);
  v_sector text := nullif(btrim(coalesce(p_sector, '')), '');
  v_dob date;
begin
  if p_application_id is null then
    if p_kind not in ('standard', 'professional') then
      raise exception 'Choose standard or professional verification.';
    end if;
    if not public.explore_verification_enabled() then
      raise exception 'Verification applications are not open yet.';
    end if;
    if p_kind = 'standard' and exists (
      select 1 from public.explore_verification_credentials
      where user_id = v_user and kind = 'standard' and status in ('active', 'suspended')
        and assurance_level in ('A2', 'A3')
    ) then
      raise exception 'Your account already has standard verification.';
    end if;
    begin
      insert into public.explore_verification_applications (user_id, kind, sector)
      values (v_user, p_kind, case when p_kind = 'professional' then v_sector end)
      returning * into v;
    exception when unique_violation then
      raise exception 'You already have an open % application. Continue that one instead.', p_kind;
    end;
    perform public.explore_verification_log(v_user, 'user', 'application_started', v.id);
  else
    v := public.explore_verification_own_application(p_application_id, true);
    if v.status not in ('draft', 'info_requested') then
      raise exception 'This application can no longer be edited.';
    end if;
  end if;

  if f ? 'dateOfBirth' then
    begin
      v_dob := nullif(f ->> 'dateOfBirth', '')::date;
    exception when others then
      raise exception 'Enter the date of birth as YYYY-MM-DD.';
    end;
  else
    v_dob := v.date_of_birth;
  end if;

  if v.kind = 'professional' and v_sector is not null and v_sector not in ('government', 'private', 'business', 'ngo') then
    raise exception 'Choose Government, Private, Business or NGO.';
  end if;

  update public.explore_verification_applications set
    sector = case when kind = 'professional' then coalesce(v_sector, sector) else null end,
    legal_name = case when f ? 'legalName' then public.explore_verification_clean(f ->> 'legalName', 120) else legal_name end,
    date_of_birth = v_dob,
    country_iso = case when f ? 'countryIso' then upper(public.explore_verification_clean(f ->> 'countryIso', 2)) else country_iso end,
    id_document_type = case when f ? 'idDocumentType' then public.explore_verification_clean(f ->> 'idDocumentType', 40) else id_document_type end,
    id_document_country = case when f ? 'idDocumentCountry' then upper(public.explore_verification_clean(f ->> 'idDocumentCountry', 2)) else id_document_country end,
    reuse_credential_id = case when f ? 'reuseCredentialId' then nullif(f ->> 'reuseCredentialId', '')::uuid else reuse_credential_id end,
    profession = case when f ? 'profession' then public.explore_verification_clean(f ->> 'profession', 80) else profession end,
    official_position = case when f ? 'officialPosition' then public.explore_verification_clean(f ->> 'officialPosition', 160) else official_position end,
    display_position = case when f ? 'displayPosition' then public.explore_verification_clean(f ->> 'displayPosition', 40) else display_position end,
    official_institution = case when f ? 'officialInstitution' then public.explore_verification_clean(f ->> 'officialInstitution', 200) else official_institution end,
    display_institution = case when f ? 'displayInstitution' then public.explore_verification_clean(f ->> 'displayInstitution', 40) else display_institution end,
    institution_country_iso = case when f ? 'institutionCountryIso' then upper(public.explore_verification_clean(f ->> 'institutionCountryIso', 2)) else institution_country_iso end,
    institutional_email = case when f ? 'institutionalEmail' then lower(public.explore_verification_clean(f ->> 'institutionalEmail', 160)) else institutional_email end,
    institutional_website = case when f ? 'institutionalWebsite' then public.explore_verification_clean(f ->> 'institutionalWebsite', 200) else institutional_website end,
    explanation = case when f ? 'explanation' then public.explore_verification_clean(f ->> 'explanation', 2000) else explanation end,
    sector_details = case when f ? 'sectorDetails' then public.explore_verification_clean_details(f -> 'sectorDetails') else sector_details end,
    updated_at = now()
  where id = v.id;

  return public.explore_verification_application_json(v.id);
exception
  when invalid_text_representation then
    raise exception 'Something in this form is not valid. Check it and try again.';
end;
$$;

create or replace function public.explore_verification_submit(p_application_id uuid, p_public_consent boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := public.explore_verification_current_user();
  v public.explore_verification_applications%rowtype;
  cfg jsonb := public.explore_verification_config();
  v_min_age integer := (cfg ->> 'minimumAge')::int;
  v_needs_identity boolean;
  v_reuse public.explore_verification_credentials%rowtype;
  v_invited boolean;
  v_next text;
begin
  v := public.explore_verification_own_application(p_application_id, true);
  if v.status not in ('draft', 'info_requested') then
    raise exception 'This application has already been sent.';
  end if;

  v_invited := v.invitation_id is not null;
  if not public.explore_verification_enabled() and not v_invited then
    raise exception 'Verification applications are not open yet.';
  end if;

  v_needs_identity := v.kind = 'standard' or v.reuse_credential_id is null;

  if v.reuse_credential_id is not null then
    select * into v_reuse from public.explore_verification_credentials
    where id = v.reuse_credential_id and user_id = v_user;
    if v_reuse.id is null or v_reuse.kind <> 'standard' or v_reuse.status <> 'active'
       or v_reuse.assurance_level not in ('A2', 'A3') then
      raise exception 'Your existing verification cannot be reused here. Add your identity document instead.';
    end if;
  end if;

  if v_needs_identity then
    if btrim(v.legal_name) = '' or v.country_iso = '' or btrim(v.id_document_type) = '' then
      raise exception 'Enter your full legal name, country and identity document type.';
    end if;
    if v.date_of_birth is null then
      raise exception 'Enter your date of birth.';
    end if;
    if v.date_of_birth > (current_date - make_interval(years => v_min_age))::date then
      raise exception 'You must be at least % years old to apply for verification.', v_min_age;
    end if;
    if not exists (select 1 from public.explore_verification_evidence
                   where application_id = v.id and status = 'active' and kind = 'id_front') then
      raise exception 'Add a photo of your identity document.';
    end if;
    if not exists (select 1 from public.explore_verification_evidence
                   where application_id = v.id and status = 'active' and kind = 'selfie') then
      raise exception 'Add a selfie so an officer can compare it with your document.';
    end if;
  end if;

  if v.kind = 'professional' then
    if v.sector is null then
      raise exception 'Choose Government, Private, Business or NGO.';
    end if;
    if btrim(v.official_position) = '' or btrim(v.official_institution) = '' then
      raise exception 'Enter your role and where you work.';
    end if;
    if coalesce(nullif(v.institution_country_iso, ''), v.country_iso) = '' then
      raise exception 'Enter the country of your institution.';
    end if;
    perform public.explore_verification_check_display(v.display_position, v.display_institution);
    if v.institutional_email <> '' and v.institutional_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      raise exception 'Enter a valid institutional email or leave it empty.';
    end if;
    if not exists (select 1 from public.explore_verification_evidence
                   where application_id = v.id and status = 'active' and evidence_class = 'professional')
       -- A minister's appointment is public: an official web page is enough to send.
       and not (v.sector = 'government' and btrim(v.institutional_website) <> ''
                and public.explore_verification_high_office(v.official_position)) then
      raise exception 'Add at least one document that confirms your position.';
    end if;
    if not coalesce(p_public_consent, false) and v.public_display_consent_at is null then
      raise exception 'Agree to show your approved position and institution publicly.';
    end if;
  end if;

  v_next := case when v.status = 'info_requested' then 'resubmitted' else 'submitted' end;

  update public.explore_verification_applications set
    status = v_next,
    public_display_consent_at = case
      when kind = 'professional' then coalesce(public_display_consent_at, case when p_public_consent then now() end)
      else null end,
    submitted_at = coalesce(submitted_at, now()),
    resubmitted_at = case when v_next = 'resubmitted' then now() else resubmitted_at end,
    updated_at = now()
  where id = v.id;

  perform public.explore_verification_log(v_user, 'user', case when v_next = 'resubmitted' then 'application_resubmitted' else 'application_submitted' end, v.id,
    null, v.invitation_id);
  perform public.explore_verification_notify(
    v_user, 'verification_submitted',
    case when v_next = 'resubmitted' then 'Update received' else 'Verification application received' end,
    'Reference ' || v.reference || '. A KunThai verification officer will review it.',
    'verification-submitted:' || v.id || ':' || v.review_round,
    jsonb_build_object('applicationId', v.id)
  );
  if v.invitation_id is not null then
    insert into public.explore_verification_invitation_events (invitation_id, event, actor_user_id)
    values (v.invitation_id, 'application_submitted', v_user);
  end if;

  return public.explore_verification_application_json(v.id);
end;
$$;

create or replace function public.explore_verification_execute_approval(
  p_application_id uuid,
  p_checklist jsonb,
  p_sources jsonb,
  p_user_reason text,
  p_internal_note text,
  p_second_reviewer uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.explore_verification_applications%rowtype;
  cfg jsonb := public.explore_verification_config();
  v_actor uuid := auth.uid();
  v_assurance text := 'A2';
  v_affiliation uuid;
  v_credential uuid;
  v_expires timestamptz;
  v_superseded uuid;
begin
  select * into v from public.explore_verification_applications where id = p_application_id for update;
  perform public.explore_verification_lock_user(v.user_id);
  if v.status not in ('submitted', 'under_review', 'resubmitted') then
    raise exception 'This application is no longer waiting for a decision.';
  end if;

  if v.kind = 'standard' then
    -- A document-verified badge replaces an account-authenticity or legacy one.
    update public.explore_verification_credentials set
      status = 'removed', status_reason = 'Replaced by identity-document verification.',
      status_changed_at = now(), status_changed_by = v_actor, updated_at = now()
    where user_id = v.user_id and kind = 'standard' and status in ('active', 'suspended')
    returning id into v_superseded;

    insert into public.explore_verification_credentials (
      user_id, kind, status, source, assurance_level, application_id, granted_by
    ) values (
      v.user_id, 'standard', 'active', v.source, 'A2', v.id, v_actor
    ) returning id into v_credential;
  else
    if v.reuse_credential_id is not null then
      select assurance_level into v_assurance from public.explore_verification_credentials where id = v.reuse_credential_id;
      v_assurance := coalesce(v_assurance, 'A2');
    end if;
    v_expires := now() + make_interval(months => (cfg ->> 'professionalValidityMonths')::int);

    insert into public.explore_professional_affiliations (
      user_id, sector, profession, official_position, display_position, official_institution,
      display_institution, country_iso, institutional_email, institutional_website,
      application_id, show_on_posts, public_consent_at, sector_details, emblem_path
    ) values (
      v.user_id, v.sector, v.profession, v.official_position, v.display_position, v.official_institution,
      v.display_institution, coalesce(nullif(v.institution_country_iso, ''), v.country_iso),
      v.institutional_email, v.institutional_website, v.id, true, v.public_display_consent_at, v.sector_details,
      case when v.sector = 'government' then '' else coalesce((
        select evidence.storage_path from public.explore_verification_evidence evidence
        where evidence.application_id = v.id and evidence.kind = 'emblem' and evidence.status = 'active'
        order by evidence.created_at desc limit 1), '') end
    ) returning id into v_affiliation;

    insert into public.explore_verification_credentials (
      user_id, kind, sector, status, source, assurance_level, application_id, affiliation_id,
      granted_by, expires_at
    ) values (
      v.user_id, 'professional', v.sector, 'active', v.source, v_assurance, v.id, v_affiliation,
      v_actor, v_expires
    ) returning id into v_credential;

    update public.explore_professional_affiliations set credential_id = v_credential where id = v_affiliation;
  end if;

  update public.explore_verification_applications set
    status = 'approved', decided_at = now(), decided_by = v_actor,
    decision_reason = coalesce(nullif(btrim(p_user_reason), ''), 'Approved.'),
    pending_approval_id = null, updated_at = now()
  where id = v.id;

  -- Identity evidence is kept for the retention period; professional evidence
  -- for the credential's life plus the retention period.
  update public.explore_verification_evidence set purge_after = case
      when evidence_class = 'identity'
        then now() + make_interval(days => (cfg ->> 'identityEvidenceRetentionDays')::int)
      else coalesce(v_expires, now()) + make_interval(days => (cfg ->> 'professionalEvidenceRetentionDays')::int)
    end
  where application_id = v.id and status = 'active';

  insert into public.explore_verification_reviews (
    application_id, reviewer_id, decision, checklist, confirmation_sources, user_reason, internal_note
  ) values (
    v.id, v_actor, case when p_second_reviewer is null then 'approve' else 'second_approved' end,
    coalesce(p_checklist, '{}'::jsonb), coalesce(p_sources, '[]'::jsonb),
    coalesce(p_user_reason, ''), coalesce(p_internal_note, '')
  );

  perform public.explore_verification_refresh_public(v.user_id);
  perform public.explore_verification_log(v.user_id, 'officer', 'application_approved', v.id, v_credential, v.invitation_id);
  perform public.explore_verification_notify(
    v.user_id, 'verification_approved',
    case when v.kind = 'standard' then 'You''re verified' else 'Professional verification approved' end,
    case when v.kind = 'standard'
      then 'Hello ' || public.explore_verification_first_name(v.user_id) || ', your verification badge is now active.'
      else 'Your verified position and institution now show on your posts. You can hide them in Professional Identity.'
    end,
    'verification-approved:' || v_credential,
    jsonb_build_object('applicationId', v.id, 'credentialId', v_credential, 'kind', v.kind, 'sector', v.sector),
    'floating'
  );
  if v.invitation_id is not null then
    insert into public.explore_verification_invitation_events (invitation_id, event, actor_user_id)
    values (v.invitation_id, 'verification_approved', v_actor);
  end if;
  perform public.admin_log_action(
    'explore_verification.approved', 'explore', 'explore_verification_application', v.id, null,
    coalesce(p_user_reason, ''), jsonb_build_object('status', v.status),
    jsonb_build_object('status', 'approved', 'credentialId', v_credential, 'kind', v.kind, 'sector', v.sector,
      'superseded', v_superseded),
    jsonb_build_object('reference', v.reference, 'source', v.source, 'secondReviewer', p_second_reviewer)
  );
  return v_credential;
end;
$$;

create or replace function public.explore_verification_refresh_public(p_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_standard public.explore_verification_credentials%rowtype;
  v_affiliation public.explore_professional_affiliations%rowtype;
  v_credential public.explore_verification_credentials%rowtype;
  v_verified boolean;
begin
  if p_user is null then return; end if;

  select * into v_standard
  from public.explore_verification_credentials credential
  where credential.user_id = p_user and credential.kind = 'standard' and credential.status = 'active'
  order by credential.granted_at desc
  limit 1;

  -- Keep the primary affiliation pointed at an active, unexpired one.
  select affiliation.* into v_affiliation
  from public.explore_professional_affiliations affiliation
  join public.explore_verification_credentials credential on credential.id = affiliation.credential_id
  where affiliation.user_id = p_user and affiliation.is_primary
    and credential.status = 'active' and (credential.expires_at is null or credential.expires_at > now())
  limit 1;

  if v_affiliation.id is null then
    update public.explore_professional_affiliations set is_primary = false, updated_at = now()
    where user_id = p_user and is_primary;

    select affiliation.* into v_affiliation
    from public.explore_professional_affiliations affiliation
    join public.explore_verification_credentials credential on credential.id = affiliation.credential_id
    where affiliation.user_id = p_user
      and credential.status = 'active' and (credential.expires_at is null or credential.expires_at > now())
    order by credential.granted_at desc
    limit 1;

    if v_affiliation.id is not null then
      update public.explore_professional_affiliations set is_primary = true, updated_at = now()
      where id = v_affiliation.id;
    end if;
  end if;

  if v_affiliation.id is not null then
    select * into v_credential from public.explore_verification_credentials where id = v_affiliation.credential_id;
  end if;

  insert into public.explore_public_verification as projection (
    user_id, standard_active, standard_assurance, professional_active, sector, show_professional,
    profession, official_position, display_position, official_institution, display_institution,
    country_iso, professional_assurance, professional_expires_at, verified_since, last_reviewed_at, emblem_path, updated_at
  ) values (
    p_user,
    v_standard.id is not null,
    v_standard.assurance_level,
    v_affiliation.id is not null,
    v_affiliation.sector,
    coalesce(v_affiliation.show_on_posts and v_affiliation.public_consent_at is not null, false),
    coalesce(v_affiliation.profession, ''),
    coalesce(v_affiliation.official_position, ''),
    coalesce(v_affiliation.display_position, ''),
    coalesce(v_affiliation.official_institution, ''),
    coalesce(v_affiliation.display_institution, ''),
    coalesce(v_affiliation.country_iso, ''),
    v_credential.assurance_level,
    v_credential.expires_at,
    least(v_standard.granted_at, v_credential.granted_at),
    greatest(v_standard.last_reviewed_at, v_credential.last_reviewed_at),
    coalesce(v_affiliation.emblem_path, ''),
    now()
  )
  on conflict (user_id) do update set
    standard_active = excluded.standard_active,
    standard_assurance = excluded.standard_assurance,
    professional_active = excluded.professional_active,
    sector = excluded.sector,
    show_professional = excluded.show_professional,
    profession = excluded.profession,
    official_position = excluded.official_position,
    display_position = excluded.display_position,
    official_institution = excluded.official_institution,
    display_institution = excluded.display_institution,
    country_iso = excluded.country_iso,
    professional_assurance = excluded.professional_assurance,
    professional_expires_at = excluded.professional_expires_at,
    verified_since = excluded.verified_since,
    last_reviewed_at = excluded.last_reviewed_at,
    emblem_path = excluded.emblem_path,
    updated_at = now();

  -- A hidden professional identity shows no badge unless a standard one is active.
  v_verified := v_standard.id is not null
    or (v_affiliation.id is not null and v_affiliation.show_on_posts and v_affiliation.public_consent_at is not null);

  perform set_config('kunthai.verification_sync', 'on', true);
  update public.explore_profiles set verified = v_verified
  where user_id = p_user and verified is distinct from v_verified;
  perform set_config('kunthai.verification_sync', '', true);
end;
$$;

create or replace function public.explore_verification_badge_card(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v public.explore_public_verification%rowtype;
  v_professional boolean;
begin
  if auth.uid() is null then
    raise exception 'Sign in to view verification details.';
  end if;
  select * into v from public.explore_public_verification where user_id = p_user_id;
  if v.user_id is null then
    return jsonb_build_object('verified', false);
  end if;
  v_professional := v.professional_active and v.show_professional
    and (v.professional_expires_at is null or v.professional_expires_at > now());
  if not v_professional and not v.standard_active then
    return jsonb_build_object('verified', false);
  end if;
  return jsonb_build_object(
    'verified', true,
    'category', case when v_professional then v.sector else 'standard' end,
    'publicUserId', public.kunthai_public_user_id_from_uuid(p_user_id),
    'assuranceLevel', case when v_professional then v.professional_assurance else v.standard_assurance end,
    'profession', case when v_professional then v.profession else '' end,
    'officialPosition', case when v_professional then v.official_position else '' end,
    'officialInstitution', case when v_professional then v.official_institution else '' end,
    'countryIso', case when v_professional then v.country_iso else '' end,
    'emblemPath', case when v_professional and v.sector <> 'government' then v.emblem_path else '' end,
    'verifiedSince', v.verified_since,
    'lastReviewedAt', v.last_reviewed_at,
    'status', 'active'
  );
end;
$$;

-- Two more columns come back, so the function is made again (same rules).
drop function if exists public.explore_public_identities(uuid[]);
create function public.explore_public_identities(p_user_ids uuid[])
returns table (
  user_id uuid,
  badge_category text,
  standard_active boolean,
  professional_active boolean,
  show_professional boolean,
  display_position text,
  display_institution text,
  assurance_level text,
  public_user_id text,
  country_iso text,
  emblem_path text
)
language sql
stable
security definer
set search_path = public
as $$
  with live as (
    select projection.*,
      projection.professional_active
        and (projection.professional_expires_at is null or projection.professional_expires_at > now()) as professional_live
    from public.explore_public_verification projection
    where projection.user_id = any(coalesce(p_user_ids[1:100], '{}'::uuid[]))
  )
  select
    live.user_id,
    case
      when live.professional_live and live.show_professional then live.sector
      when live.standard_active then 'standard'
      else null
    end,
    live.standard_active,
    live.professional_live,
    live.professional_live and live.show_professional,
    case when live.professional_live and live.show_professional then live.display_position else '' end,
    case when live.professional_live and live.show_professional then live.display_institution else '' end,
    case when live.professional_live and live.show_professional then live.professional_assurance else live.standard_assurance end,
    public.kunthai_public_user_id_from_uuid(live.user_id),
    case when live.professional_live and live.show_professional then live.country_iso else '' end,
    case when live.professional_live and live.show_professional and live.sector <> 'government' then live.emblem_path else '' end
  from live
  where auth.uid() is not null
    and (live.standard_active or live.professional_live);
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'explore_verification_config()', 'explore_verification_clean_details(jsonb)', 'explore_verification_high_office(text)',
    'explore_verification_execute_approval(uuid, jsonb, jsonb, text, text, uuid)', 'explore_verification_refresh_public(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', fn);
  end loop;
  foreach fn in array array[
    'explore_public_identities(uuid[])', 'explore_verification_badge_card(uuid)',
    'explore_verification_save_draft(uuid, text, text, jsonb)', 'explore_verification_submit(uuid, boolean)',
    'explore_verification_register_emblem(uuid, text, text, bigint)', 'admin_explore_verification_remove_emblem(uuid, text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated, service_role', fn);
  end loop;
end;
$$;

notify pgrst, 'reload schema';
