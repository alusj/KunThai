-- KunThai Explore verification, part 2 of 3: what an account holder can do
-- (2026-12-21). Every function acts only on the signed-in person's own
-- records; there is no direct table access. Run after part 1 (…130000).
--
-- Safe to run more than once.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.explore_verification_current_user()
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in to manage verification.' using errcode = '42501';
  end if;
  return auth.uid();
end;
$$;

create or replace function public.explore_verification_clean(p_value text, p_max integer)
returns text
language sql
immutable
as $$
  select left(btrim(regexp_replace(coalesce(p_value, ''), '[[:cntrl:]]', ' ', 'g')), p_max);
$$;

create or replace function public.explore_verification_evidence_class(p_kind text)
returns text
language sql
immutable
as $$
  select case when p_kind in ('id_front', 'id_back', 'selfie') then 'identity' else 'professional' end;
$$;

-- The applicant's view of one application (no officer fields).
create or replace function public.explore_verification_application_json(p_application uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select to_jsonb(application)
    - 'assigned_to' - 'assigned_at' - 'decided_by' - 'pending_approval_id'
    || jsonb_build_object(
      'evidence', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', evidence.id, 'kind', evidence.kind, 'evidenceClass', evidence.evidence_class,
          'mimeType', evidence.mime_type, 'sizeBytes', evidence.size_bytes,
          'storagePath', evidence.storage_path, 'createdAt', evidence.created_at
        ) order by evidence.created_at)
        from public.explore_verification_evidence evidence
        where evidence.application_id = application.id and evidence.status = 'active'
      ), '[]'::jsonb)
    )
  from public.explore_verification_applications application
  where application.id = p_application;
$$;

create or replace function public.explore_verification_own_application(p_application uuid, p_lock boolean default false)
returns public.explore_verification_applications
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.explore_verification_applications%rowtype;
begin
  if p_lock then
    select * into v from public.explore_verification_applications
    where id = p_application and user_id = auth.uid() for update;
  else
    select * into v from public.explore_verification_applications
    where id = p_application and user_id = auth.uid();
  end if;
  if v.id is null then
    raise exception 'This application was not found.';
  end if;
  return v;
end;
$$;

-- ---------------------------------------------------------------------------
-- Overview for the Account Verification screen
-- ---------------------------------------------------------------------------

create or replace function public.explore_verification_my_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_user uuid := public.explore_verification_current_user();
begin
  return jsonb_build_object(
    'settings', public.explore_verification_public_settings(),
    'publicUserId', public.kunthai_public_user_id_from_uuid(v_user),
    'publicIdentity', coalesce((
      select to_jsonb(projection) - 'user_id' from public.explore_public_verification projection where projection.user_id = v_user
    ), '{}'::jsonb),
    'applications', coalesce((
      select jsonb_agg(public.explore_verification_application_json(application.id) order by application.created_at desc)
      from public.explore_verification_applications application
      where application.user_id = v_user
    ), '[]'::jsonb),
    'credentials', coalesce((
      select jsonb_agg(to_jsonb(credential) - 'granted_by' - 'status_changed_by' - 'pending_approval_id' - 'direct_decision_id'
        order by credential.granted_at desc)
      from public.explore_verification_credentials credential
      where credential.user_id = v_user
    ), '[]'::jsonb),
    'affiliations', coalesce((
      select jsonb_agg(to_jsonb(affiliation) order by affiliation.created_at desc)
      from public.explore_professional_affiliations affiliation
      where affiliation.user_id = v_user
    ), '[]'::jsonb),
    'invitations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', invitation.id, 'kind', invitation.kind, 'suggestedSector', invitation.suggested_sector,
        'message', invitation.message,
        'status', case when invitation.status = 'active' and invitation.expires_at <= now() then 'expired' else invitation.status end,
        'expiresAt', invitation.expires_at, 'createdAt', invitation.created_at,
        'applicationId', invitation.application_id
      ) order by invitation.created_at desc)
      from public.explore_verification_invitations invitation
      where invitation.recipient_user_id = v_user
    ), '[]'::jsonb),
    'appeals', coalesce((
      select jsonb_agg(to_jsonb(appeal) - 'original_decider' - 'decided_by' order by appeal.created_at desc)
      from public.explore_verification_appeals appeal
      where appeal.user_id = v_user
    ), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object(
        'event', history.event, 'actorKind', history.actor_kind, 'note', history.public_note,
        'applicationId', history.application_id, 'credentialId', history.credential_id,
        'invitationId', history.invitation_id, 'createdAt', history.created_at
      ) order by history.created_at desc)
      from (
        select * from public.explore_verification_history
        where user_id = v_user and visible_to_user
        order by created_at desc
        limit 100
      ) history
    ), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Drafts
-- ---------------------------------------------------------------------------

-- Creates a draft (p_application_id null) or updates one that is a draft or
-- waiting for more information. p_fields uses camelCase keys; keys that are
-- absent keep their value.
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
    updated_at = now()
  where id = v.id;

  return public.explore_verification_application_json(v.id);
exception
  when invalid_text_representation then
    raise exception 'Something in this form is not valid. Check it and try again.';
end;
$$;

-- ---------------------------------------------------------------------------
-- Evidence
-- ---------------------------------------------------------------------------

-- Registers a file the applicant uploaded to
-- explore-verification-evidence/<user id>/<application id>/<file>.
create or replace function public.explore_verification_register_evidence(
  p_application_id uuid,
  p_kind text,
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
  v_class text := public.explore_verification_evidence_class(p_kind);
  v_id uuid;
begin
  v := public.explore_verification_own_application(p_application_id, true);
  if v.status not in ('draft', 'info_requested') then
    raise exception 'Files can no longer be added to this application.';
  end if;
  if p_kind not in (
    'id_front', 'id_back', 'selfie', 'staff_id', 'appointment_letter', 'employment_confirmation',
    'business_registration', 'ownership_proof', 'director_appointment', 'ngo_registration',
    'professional_licence', 'other'
  ) then
    raise exception 'Unknown document type.';
  end if;
  if v.kind = 'standard' and v_class = 'professional' then
    raise exception 'Standard verification only needs an identity document and a selfie.';
  end if;
  if coalesce(p_storage_path, '') not like v_user::text || '/' || v.id::text || '/%'
     or p_storage_path like '%..%' then
    raise exception 'This file is not in your application folder.';
  end if;
  if lower(coalesce(p_mime_type, '')) not in ('image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf') then
    raise exception 'Upload a photo (JPEG, PNG, WebP or HEIC) or a PDF.';
  end if;
  if p_kind = 'selfie' and lower(p_mime_type) = 'application/pdf' then
    raise exception 'The selfie must be a photo.';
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
  if (select count(*) from public.explore_verification_evidence
      where application_id = v.id and status = 'active') >= 15 then
    raise exception 'An application can hold at most 15 files.';
  end if;

  insert into public.explore_verification_evidence (
    application_id, user_id, kind, evidence_class, storage_path, mime_type, size_bytes, sha256
  ) values (
    v.id, v_user, p_kind, v_class, p_storage_path, lower(p_mime_type), p_size_bytes,
    left(lower(regexp_replace(coalesce(p_sha256, ''), '[^0-9a-fA-F]', '', 'g')), 64)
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

create or replace function public.explore_verification_remove_evidence(p_evidence_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := public.explore_verification_current_user();
  v_application uuid;
  v_status text;
begin
  select evidence.application_id, application.status into v_application, v_status
  from public.explore_verification_evidence evidence
  join public.explore_verification_applications application on application.id = evidence.application_id
  where evidence.id = p_evidence_id and evidence.user_id = v_user and evidence.status = 'active'
  for update of evidence;
  if v_application is null then
    raise exception 'This file was not found.';
  end if;
  if v_status not in ('draft', 'info_requested') then
    raise exception 'Files can no longer be removed from this application.';
  end if;
  update public.explore_verification_evidence set status = 'removed', purge_after = now() where id = p_evidence_id;
  return public.explore_verification_application_json(v_application);
end;
$$;

-- ---------------------------------------------------------------------------
-- Submit, withdraw, display corrections
-- ---------------------------------------------------------------------------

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
    if btrim(v.profession) = '' or btrim(v.official_position) = '' or btrim(v.official_institution) = '' then
      raise exception 'Enter your profession, official position and institution.';
    end if;
    if coalesce(nullif(v.institution_country_iso, ''), v.country_iso) = '' then
      raise exception 'Enter the country of your institution.';
    end if;
    perform public.explore_verification_check_display(v.display_position, v.display_institution);
    if v.institutional_email <> '' and v.institutional_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      raise exception 'Enter a valid institutional email or leave it empty.';
    end if;
    if not exists (select 1 from public.explore_verification_evidence
                   where application_id = v.id and status = 'active' and evidence_class = 'professional') then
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

create or replace function public.explore_verification_withdraw(p_application_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := public.explore_verification_current_user();
  v public.explore_verification_applications%rowtype;
begin
  v := public.explore_verification_own_application(p_application_id, true);
  if v.status not in ('draft', 'submitted', 'under_review', 'info_requested', 'resubmitted') then
    raise exception 'This application is already closed.';
  end if;
  update public.explore_verification_applications
  set status = 'withdrawn', withdrawn_at = now(), updated_at = now()
  where id = v.id;
  -- Abandoned evidence is not kept.
  update public.explore_verification_evidence set purge_after = now()
  where application_id = v.id and status = 'active';
  perform public.explore_verification_log(v_user, 'user', 'application_withdrawn', v.id);
  return public.explore_verification_application_json(v.id);
end;
$$;

create or replace function public.explore_verification_respond_correction(p_application_id uuid, p_accept boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := public.explore_verification_current_user();
  v public.explore_verification_applications%rowtype;
begin
  v := public.explore_verification_own_application(p_application_id, true);
  if v.correction_status <> 'proposed'
     or v.status not in ('submitted', 'under_review', 'resubmitted', 'info_requested') then
    raise exception 'There is no display correction waiting for your answer.';
  end if;
  update public.explore_verification_applications set
    display_position = case when p_accept then coalesce(suggested_display_position, display_position) else display_position end,
    display_institution = case when p_accept then coalesce(suggested_display_institution, display_institution) else display_institution end,
    correction_status = case when p_accept then 'accepted' else 'declined' end,
    updated_at = now()
  where id = v.id;
  perform public.explore_verification_log(v_user, 'user',
    case when p_accept then 'display_correction_accepted' else 'display_correction_declined' end, v.id);
  return public.explore_verification_application_json(v.id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Professional identity settings and voluntary removal
-- ---------------------------------------------------------------------------

create or replace function public.explore_verification_set_primary_affiliation(p_affiliation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := public.explore_verification_current_user();
begin
  if not exists (
    select 1
    from public.explore_professional_affiliations affiliation
    join public.explore_verification_credentials credential on credential.id = affiliation.credential_id
    where affiliation.id = p_affiliation_id and affiliation.user_id = v_user
      and credential.status = 'active' and (credential.expires_at is null or credential.expires_at > now())
  ) then
    raise exception 'Only an active, approved affiliation can be your primary identity.';
  end if;
  update public.explore_professional_affiliations set is_primary = false, updated_at = now()
  where user_id = v_user and is_primary and id <> p_affiliation_id;
  update public.explore_professional_affiliations set is_primary = true, updated_at = now()
  where id = p_affiliation_id;
  perform public.explore_verification_refresh_public(v_user);
  perform public.explore_verification_log(v_user, 'user', 'primary_affiliation_changed', null, null, null, null, '', true,
    jsonb_build_object('affiliationId', p_affiliation_id));
  return public.explore_verification_my_overview();
end;
$$;

create or replace function public.explore_verification_set_professional_visibility(p_affiliation_id uuid, p_show boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := public.explore_verification_current_user();
begin
  update public.explore_professional_affiliations set
    show_on_posts = coalesce(p_show, false),
    public_consent_at = case when coalesce(p_show, false) then coalesce(public_consent_at, now()) else public_consent_at end,
    updated_at = now()
  where id = p_affiliation_id and user_id = v_user;
  if not found then
    raise exception 'This affiliation was not found.';
  end if;
  perform public.explore_verification_refresh_public(v_user);
  perform public.explore_verification_log(v_user, 'user',
    case when coalesce(p_show, false) then 'professional_identity_shown' else 'professional_identity_hidden' end,
    null, null, null, null, '', true, jsonb_build_object('affiliationId', p_affiliation_id));
  return public.explore_verification_my_overview();
end;
$$;

create or replace function public.explore_verification_remove_credential(p_credential_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := public.explore_verification_current_user();
  v public.explore_verification_credentials%rowtype;
begin
  select * into v from public.explore_verification_credentials
  where id = p_credential_id and user_id = v_user for update;
  if v.id is null or v.status <> 'active' then
    raise exception 'Only an active badge can be removed.';
  end if;
  update public.explore_verification_credentials set
    status = 'removed', status_reason = 'Removed by the account owner.',
    status_changed_at = now(), status_changed_by = v_user, updated_at = now()
  where id = v.id;
  if v.affiliation_id is not null then
    update public.explore_professional_affiliations set is_primary = false, updated_at = now()
    where id = v.affiliation_id;
  end if;
  perform public.explore_verification_refresh_public(v_user);
  perform public.explore_verification_log(v_user, 'user', 'credential_removed', null, v.id);
  return public.explore_verification_my_overview();
end;
$$;

-- ---------------------------------------------------------------------------
-- Invitations (recipient side)
-- ---------------------------------------------------------------------------

-- p_response: accept | decline | later | presented | viewed
create or replace function public.explore_verification_respond_invitation(p_invitation_id uuid, p_response text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := public.explore_verification_current_user();
  v public.explore_verification_invitations%rowtype;
  v_application uuid;
begin
  if p_response not in ('accept', 'decline', 'later', 'presented', 'viewed') then
    raise exception 'Unknown answer.';
  end if;

  select * into v from public.explore_verification_invitations
  where id = p_invitation_id and recipient_user_id = v_user for update;
  if v.id is null then
    raise exception 'This invitation was not found.';
  end if;

  if p_response in ('presented', 'viewed') then
    if not exists (select 1 from public.explore_verification_invitation_events
                   where invitation_id = v.id and event = p_response) then
      insert into public.explore_verification_invitation_events (invitation_id, event, actor_user_id)
      values (v.id, p_response, v_user);
    end if;
    return jsonb_build_object('status', v.status);
  end if;

  if v.status = 'active' and v.expires_at <= now() then
    update public.explore_verification_invitations set status = 'expired', updated_at = now() where id = v.id;
    insert into public.explore_verification_invitation_events (invitation_id, event) values (v.id, 'expired');
    raise exception 'This invitation has expired.';
  end if;
  if v.status <> 'active' then
    raise exception 'This invitation is no longer open.';
  end if;

  if p_response = 'later' then
    insert into public.explore_verification_invitation_events (invitation_id, event, actor_user_id)
    values (v.id, 'later', v_user);
    return jsonb_build_object('status', 'active');
  end if;

  if p_response = 'decline' then
    update public.explore_verification_invitations
    set status = 'declined', declined_at = now(), updated_at = now() where id = v.id;
    insert into public.explore_verification_invitation_events (invitation_id, event, actor_user_id)
    values (v.id, 'declined', v_user);
    perform public.explore_verification_log(v_user, 'user', 'invitation_declined', null, null, v.id);
    return jsonb_build_object('status', 'declined');
  end if;

  -- Accept: open (or reuse) an application of the invited kind.
  select id into v_application from public.explore_verification_applications
  where user_id = v_user and kind = v.kind
    and status in ('draft', 'submitted', 'under_review', 'info_requested', 'resubmitted')
  order by created_at desc
  limit 1;

  if v_application is null then
    insert into public.explore_verification_applications (user_id, kind, sector, source, invitation_id)
    values (v_user, v.kind, case when v.kind = 'professional' then v.suggested_sector end, 'admin_invitation', v.id)
    returning id into v_application;
  else
    update public.explore_verification_applications
    set invitation_id = coalesce(invitation_id, v.id), updated_at = now()
    where id = v_application;
  end if;

  update public.explore_verification_invitations
  set status = 'accepted', accepted_at = now(), application_id = v_application, updated_at = now()
  where id = v.id;
  insert into public.explore_verification_invitation_events (invitation_id, event, actor_user_id)
  values (v.id, 'accepted', v_user), (v.id, 'application_started', v_user);
  perform public.explore_verification_log(v_user, 'user', 'invitation_accepted', v_application, null, v.id);

  return jsonb_build_object('status', 'accepted', 'application', public.explore_verification_application_json(v_application));
end;
$$;

-- ---------------------------------------------------------------------------
-- Appeals
-- ---------------------------------------------------------------------------

create or replace function public.explore_verification_open_appeal(
  p_application_id uuid,
  p_credential_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := public.explore_verification_current_user();
  v_reason text := public.explore_verification_clean(p_reason, 2000);
  v_decider uuid;
  v_id uuid;
begin
  if (p_application_id is null) = (p_credential_id is null) then
    raise exception 'Choose the decision you want to appeal.';
  end if;
  if char_length(v_reason) < 10 then
    raise exception 'Explain in a sentence or two why the decision should change.';
  end if;

  if p_application_id is not null then
    select decided_by into v_decider from public.explore_verification_applications
    where id = p_application_id and user_id = v_user and status = 'rejected';
    if not found then
      raise exception 'Only a rejected application can be appealed.';
    end if;
  else
    select status_changed_by into v_decider from public.explore_verification_credentials
    where id = p_credential_id and user_id = v_user and status in ('suspended', 'revoked');
    if not found then
      raise exception 'Only a suspended or revoked badge can be appealed.';
    end if;
  end if;

  begin
    insert into public.explore_verification_appeals (user_id, application_id, credential_id, reason, original_decider)
    values (v_user, p_application_id, p_credential_id, v_reason, v_decider)
    returning id into v_id;
  exception when unique_violation then
    raise exception 'An appeal for this decision is already open.';
  end;

  perform public.explore_verification_log(v_user, 'user', 'appeal_opened', p_application_id, p_credential_id, null, v_id);
  perform public.explore_verification_notify(v_user, 'verification_appeal_received', 'Appeal received',
    'A different KunThai verification officer will review your appeal.', 'verification-appeal:' || v_id,
    jsonb_build_object('appealId', v_id));
  return public.explore_verification_my_overview();
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all on function public.explore_verification_current_user() from public, anon, authenticated;
revoke all on function public.explore_verification_application_json(uuid) from public, anon, authenticated;
revoke all on function public.explore_verification_own_application(uuid, boolean) from public, anon, authenticated;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.explore_verification_my_overview()',
    'public.explore_verification_save_draft(uuid, text, text, jsonb)',
    'public.explore_verification_register_evidence(uuid, text, text, text, bigint, text)',
    'public.explore_verification_remove_evidence(uuid)',
    'public.explore_verification_submit(uuid, boolean)',
    'public.explore_verification_withdraw(uuid)',
    'public.explore_verification_respond_correction(uuid, boolean)',
    'public.explore_verification_set_primary_affiliation(uuid)',
    'public.explore_verification_set_professional_visibility(uuid, boolean)',
    'public.explore_verification_remove_credential(uuid)',
    'public.explore_verification_respond_invitation(uuid, text)',
    'public.explore_verification_open_appeal(uuid, uuid, text)'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end $$;
