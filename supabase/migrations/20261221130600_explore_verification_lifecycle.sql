-- Explore verification, lifecycle (Phase 8).
--
-- Additive only. Requires 20261221130000-130500.
--   * Officers' re-confirmation queue: legacy badges carried over from the
--     earlier verified mark, badges an officer asked to be re-verified, and
--     professional badges close to renewal. Officers re-confirm from it.
--   * Storage clean-up: ID documents and selfies past their retention date
--     are deleted by the explore-verification-purge Edge Function (storage
--     files can only be removed through the Storage API). A daily cron job
--     calls it with a secret kept in Vault; nothing runs until that secret
--     exists. Rows are kept and marked purged, so the history still shows
--     that a document was reviewed.
-- Overdue legacy badges are NOT removed automatically: they stay at the top of
-- the queue for an officer to decide.

-- ---------------------------------------------------------------------------
-- Re-confirmation queue
-- ---------------------------------------------------------------------------

-- p_filter: all | legacy | reverify | renewal
create or replace function public.admin_explore_verification_reviews_due(p_filter text default 'all', p_limit integer default 100)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_filter text := coalesce(nullif(p_filter, ''), 'all');
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 500);
  v_result jsonb;
begin
  perform public.explore_verification_require('explore_verification.view');

  with due as (
    select credential.*,
      case
        when credential.source = 'legacy' and credential.review_due_at is not null then 'legacy'
        when credential.review_due_at is not null then 'reverify'
        else 'renewal'
      end as reason,
      coalesce(credential.review_due_at, credential.expires_at) as due_at
    from public.explore_verification_credentials credential
    where credential.status = 'active'
      and (credential.review_due_at is not null
        or (credential.kind = 'professional' and credential.expires_at is not null
            and credential.expires_at <= now() + interval '30 days'))
  ),
  filtered as (
    select * from due where v_filter = 'all' or reason = v_filter
  )
  select jsonb_build_object(
    'counts', jsonb_build_object(
      'legacy', (select count(*) from due where reason = 'legacy'),
      'reverify', (select count(*) from due where reason = 'reverify'),
      'renewal', (select count(*) from due where reason = 'renewal'),
      'overdue', (select count(*) from due where due_at <= now())
    ),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'credentialId', page.id,
        'userId', page.user_id,
        'displayName', coalesce(profile.display_name, ''),
        'username', coalesce(profile.username, ''),
        'avatarUrl', coalesce(profile.avatar_url, ''),
        'publicUserId', public.kunthai_public_user_id_from_uuid(page.user_id),
        'kind', page.kind,
        'sector', page.sector,
        'source', page.source,
        'assuranceLevel', page.assurance_level,
        'reason', page.reason,
        'dueAt', page.due_at,
        'overdue', page.due_at <= now(),
        'grantedAt', page.granted_at,
        'lastReviewedAt', page.last_reviewed_at,
        'expiresAt', page.expires_at,
        'statusReason', page.status_reason,
        'isMe', page.user_id = auth.uid(),
        'pendingRevocation', page.pending_approval_id is not null and exists (
          select 1 from public.admin_approvals approval where approval.id = page.pending_approval_id and approval.status = 'pending')
      ) order by page.due_at, page.id)
      from (select * from filtered order by due_at, id limit v_limit) page
      left join public.explore_profiles profile on profile.user_id = page.user_id
    ), '[]'::jsonb)
  ) into v_result;
  return v_result;
end;
$$;

-- An officer confirms a badge still belongs on the account: a legacy badge
-- becomes a normal reviewed badge, a re-verification request is closed.
-- Professional renewals are not done here: the person renews by applying.
create or replace function public.admin_explore_verification_reconfirm(p_credential_id uuid, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := public.explore_verification_require('explore_verification.decide');
  v_note text := btrim(coalesce(p_note, ''));
  c public.explore_verification_credentials%rowtype;
begin
  if char_length(v_note) < 10 then
    raise exception 'Say in a sentence how you confirmed it.';
  end if;
  select * into c from public.explore_verification_credentials where id = p_credential_id for update;
  if c.id is null then
    raise exception 'This badge was not found.';
  end if;
  if c.user_id = v_actor then
    raise exception 'Nobody can change their own verification.';
  end if;
  if c.status <> 'active' then
    raise exception 'Only an active badge can be re-confirmed.';
  end if;
  if c.review_due_at is null then
    raise exception 'This badge is not waiting for re-confirmation.';
  end if;

  update public.explore_verification_credentials set
    review_due_at = null,
    last_reviewed_at = now(),
    status_reason = case when c.source = 'legacy' then 'Re-confirmed by an officer.' else status_reason end,
    updated_at = now()
  where id = c.id;

  perform public.explore_verification_refresh_public(c.user_id);
  perform public.explore_verification_log(c.user_id, 'officer', 'credential_reconfirmed', null, c.id);
  perform public.admin_log_action('explore_verification.reconfirm', 'explore', 'explore_verification_credential', c.id, null,
    v_note, jsonb_build_object('reviewDueAt', c.review_due_at, 'source', c.source),
    jsonb_build_object('reviewDueAt', null, 'lastReviewedAt', now()), '{}'::jsonb);
  return jsonb_build_object('status', 'active', 'credentialId', c.id);
end;
$$;

-- Same as in 20261221130200, except that legacy badges an officer has
-- re-confirmed no longer count as waiting for re-confirmation.
create or replace function public.admin_explore_verification_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.explore_verification_require('explore_verification.view');
  return jsonb_build_object(
    'applications', (
      select jsonb_build_object(
        'total', count(*) filter (where status <> 'draft'),
        'pending', count(*) filter (where status in ('submitted', 'resubmitted')),
        'underReview', count(*) filter (where status = 'under_review'),
        'infoRequested', count(*) filter (where status = 'info_requested'),
        'approved', count(*) filter (where status = 'approved'),
        'rejected', count(*) filter (where status = 'rejected'),
        'withdrawn', count(*) filter (where status = 'withdrawn'),
        'awaitingSecondApproval', count(*) filter (where pending_approval_id is not null and status not in ('approved', 'rejected', 'withdrawn')),
        'bySector', jsonb_build_object(
          'standard', count(*) filter (where kind = 'standard' and status <> 'draft'),
          'government', count(*) filter (where sector = 'government' and status <> 'draft'),
          'private', count(*) filter (where sector = 'private' and status <> 'draft'),
          'business', count(*) filter (where sector = 'business' and status <> 'draft'),
          'ngo', count(*) filter (where sector = 'ngo' and status <> 'draft')
        )
      ) from public.explore_verification_applications
    ),
    'credentials', (
      select jsonb_build_object(
        'active', count(*) filter (where status = 'active'),
        'directlyVerified', count(*) filter (where source = 'admin_direct' and status = 'active'),
        'legacyToReconfirm', count(*) filter (where source = 'legacy' and status = 'active' and review_due_at is not null),
        'suspended', count(*) filter (where status = 'suspended'),
        'revoked', count(*) filter (where status = 'revoked'),
        'expired', count(*) filter (where status = 'expired'),
        'renewalsDue30Days', count(*) filter (where status = 'active' and expires_at <= now() + interval '30 days'),
        'bySector', jsonb_build_object(
          'standard', count(*) filter (where kind = 'standard' and status = 'active'),
          'government', count(*) filter (where sector = 'government' and status = 'active'),
          'private', count(*) filter (where sector = 'private' and status = 'active'),
          'business', count(*) filter (where sector = 'business' and status = 'active'),
          'ngo', count(*) filter (where sector = 'ngo' and status = 'active')
        )
      ) from public.explore_verification_credentials
    ),
    'invitations', (
      select jsonb_build_object(
        'sent', count(*),
        'active', count(*) filter (where status = 'active' and expires_at > now()),
        'accepted', count(*) filter (where status = 'accepted'),
        'declined', count(*) filter (where status = 'declined'),
        'expired', count(*) filter (where status = 'expired' or (status = 'active' and expires_at <= now())),
        'cancelled', count(*) filter (where status = 'cancelled'),
        'convertedToApplication', count(*) filter (where application_id is not null),
        'convertedToVerified', count(*) filter (where exists (
          select 1 from public.explore_verification_applications application
          where application.id = invitation.application_id and application.status = 'approved'))
      ) from public.explore_verification_invitations invitation
    ),
    'openAppeals', (select count(*) from public.explore_verification_appeals where status = 'open')
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Storage clean-up
-- ---------------------------------------------------------------------------

-- How much is waiting, for the officer centre (no paths, no file names).
create or replace function public.admin_explore_verification_retention()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_ready boolean := false;
begin
  perform public.explore_verification_require('explore_verification.view');
  begin
    v_ready := exists (select 1 from vault.decrypted_secrets where name = 'kunthai_explore_purge_secret');
  exception when others then
    v_ready := false;
  end;
  return jsonb_build_object(
    'duePurge', (select count(*) from public.explore_verification_evidence
      where status in ('active', 'removed') and purge_after is not null and purge_after <= now()),
    'scheduled', (select count(*) from public.explore_verification_evidence
      where status in ('active', 'removed') and purge_after is not null and purge_after > now()),
    'purged30Days', (select count(*) from public.explore_verification_evidence
      where status = 'purged' and purged_at > now() - interval '30 days'),
    'lastPurgedAt', (select max(purged_at) from public.explore_verification_evidence where status = 'purged'),
    'scheduleReady', v_ready
  );
end;
$$;

-- Asks the Edge Function to delete what is due. Quietly does nothing until
-- the Vault secret exists; never fails the cron job.
create or replace function public.explore_verification_request_purge()
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_secret text;
begin
  if not exists (select 1 from public.explore_verification_evidence
                 where status in ('active', 'removed') and purge_after is not null and purge_after <= now()) then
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

revoke all on function public.explore_verification_request_purge() from public, anon, authenticated;
do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.admin_explore_verification_reviews_due(text, integer)',
    'public.admin_explore_verification_reconfirm(uuid, text)',
    'public.admin_explore_verification_retention()'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end;
$$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      execute $cron$select cron.unschedule(jobid) from cron.job where jobname = 'kunthai-explore-verification-purge'$cron$;
      execute $cron$select cron.schedule('kunthai-explore-verification-purge', '17 3 * * *', 'select public.explore_verification_request_purge()')$cron$;
    exception when others then
      raise notice 'evidence purge not scheduled: %', sqlerrm;
    end;
  end if;
end;
$$;
