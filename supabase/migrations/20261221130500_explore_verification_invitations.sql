-- Explore verification, invitations (officer screens).
--
-- Additive only: the list of invitations officers have sent, and funnel
-- analytics. No tables, no data changes. Requires 20261221130000-130400.

-- An invitation's status as people see it: an open one past its date is expired.
create or replace function public.explore_verification_invitation_status(p_status text, p_expires_at timestamptz)
returns text
language sql
stable
as $$
  select case when p_status = 'active' and p_expires_at <= now() then 'expired' else p_status end;
$$;

-- p_status: open | accepted | declined | expired | cancelled | all.
create or replace function public.admin_explore_verification_invitations(
  p_status text default 'open',
  p_kind text default null,
  p_search text default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_pattern text := public.admin_like_pattern(p_search);
  v_status text := coalesce(nullif(p_status, ''), 'open');
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_result jsonb;
begin
  perform public.explore_verification_require('explore_verification.view');

  with filtered as (
    select invitation.*,
      public.explore_verification_invitation_status(invitation.status, invitation.expires_at) as shown_status,
      profile.display_name, profile.username
    from public.explore_verification_invitations invitation
    left join public.explore_profiles profile on profile.user_id = invitation.recipient_user_id
    where invitation.recipient_user_id is not null
      and (p_kind is null or invitation.kind = p_kind)
      and (v_status = 'all'
        or (v_status = 'open' and invitation.status = 'active' and invitation.expires_at > now())
        or (v_status <> 'open' and public.explore_verification_invitation_status(invitation.status, invitation.expires_at) = v_status))
      and (v_pattern is null
        or lower(coalesce(profile.display_name, '')) like v_pattern
        or lower(coalesce(profile.username, '')) like v_pattern
        or lower(public.kunthai_public_user_id_from_uuid(invitation.recipient_user_id)) like v_pattern)
  ),
  page as (
    select * from filtered order by created_at desc limit v_limit offset greatest(coalesce(p_offset, 0), 0)
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', page.id,
        'userId', page.recipient_user_id,
        'displayName', coalesce(page.display_name, ''),
        'username', coalesce(page.username, ''),
        'publicUserId', public.kunthai_public_user_id_from_uuid(page.recipient_user_id),
        'kind', page.kind,
        'suggestedSector', page.suggested_sector,
        'message', page.message,
        'status', page.shown_status,
        'expiresAt', page.expires_at,
        'createdAt', page.created_at,
        'createdBy', case when page.created_by is null then '' else public.explore_verification_staff_name(page.created_by) end,
        'sendCount', page.send_count,
        'lastSentAt', page.last_sent_at,
        'batchId', page.batch_id,
        'acceptedAt', page.accepted_at,
        'declinedAt', page.declined_at,
        'applicationId', page.application_id,
        'applicationReference', application.reference,
        'applicationStatus', application.status,
        'presentedAt', (select min(event.created_at) from public.explore_verification_invitation_events event
          where event.invitation_id = page.id and event.event = 'presented'),
        'viewedAt', (select min(event.created_at) from public.explore_verification_invitation_events event
          where event.invitation_id = page.id and event.event = 'viewed'),
        'laterCount', (select count(*) from public.explore_verification_invitation_events event
          where event.invitation_id = page.id and event.event = 'later')
      ) order by page.created_at desc)
      from page
      left join public.explore_verification_applications application on application.id = page.application_id
    ), '[]'::jsonb)
  ) into v_result;
  return v_result;
end;
$$;

-- Funnel for invitations created in the last p_days days.
create or replace function public.admin_explore_verification_invitation_analytics(p_days integer default 90)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_since timestamptz := now() - make_interval(days => least(greatest(coalesce(p_days, 90), 1), 3650));
begin
  perform public.explore_verification_require('explore_verification.view');
  return (
    with scoped as (
      select invitation.id, invitation.kind, invitation.suggested_sector, invitation.batch_id, invitation.created_at,
        public.explore_verification_invitation_status(invitation.status, invitation.expires_at) as shown_status,
        invitation.application_id
      from public.explore_verification_invitations invitation
      where invitation.created_at >= v_since and invitation.recipient_user_id is not null
    ),
    reached as (
      select scoped.*,
        exists (select 1 from public.explore_verification_invitation_events event where event.invitation_id = scoped.id and event.event = 'presented') as was_presented,
        exists (select 1 from public.explore_verification_invitation_events event where event.invitation_id = scoped.id and event.event = 'viewed') as was_viewed,
        exists (select 1 from public.explore_verification_invitation_events event where event.invitation_id = scoped.id and event.event = 'later') as was_later,
        exists (select 1 from public.explore_verification_invitation_events event where event.invitation_id = scoped.id and event.event = 'application_submitted') as was_submitted,
        exists (select 1 from public.explore_verification_invitation_events event where event.invitation_id = scoped.id and event.event = 'verification_approved') as was_approved,
        exists (select 1 from public.explore_verification_invitation_events event where event.invitation_id = scoped.id and event.event = 'verification_rejected') as was_rejected
      from scoped
    ),
    groups as (
      select case when kind = 'standard' then 'standard' else coalesce(suggested_sector, 'any') end as category, *
      from reached
    )
    select jsonb_build_object(
      'days', p_days,
      'funnel', jsonb_build_object(
        'sent', count(*),
        'presented', count(*) filter (where was_presented),
        'viewed', count(*) filter (where was_viewed or was_presented),
        'later', count(*) filter (where was_later),
        'accepted', count(*) filter (where shown_status = 'accepted'),
        'declined', count(*) filter (where shown_status = 'declined'),
        'expired', count(*) filter (where shown_status = 'expired'),
        'cancelled', count(*) filter (where shown_status = 'cancelled'),
        'open', count(*) filter (where shown_status = 'active'),
        'submitted', count(*) filter (where was_submitted),
        'approved', count(*) filter (where was_approved),
        'rejected', count(*) filter (where was_rejected)
      ),
      'byCategory', coalesce((
        select jsonb_object_agg(category, jsonb_build_object(
          'sent', sent, 'accepted', accepted, 'submitted', submitted, 'approved', approved))
        from (
          select category, count(*) as sent,
            count(*) filter (where shown_status = 'accepted') as accepted,
            count(*) filter (where was_submitted) as submitted,
            count(*) filter (where was_approved) as approved
          from groups group by category
        ) per_category
      ), '{}'::jsonb),
      'batches', coalesce((
        select jsonb_agg(batch order by (batch ->> 'createdAt') desc)
        from (
          select jsonb_build_object(
            'batchId', batch_id,
            'createdAt', min(created_at),
            'kind', min(kind),
            'suggestedSector', min(suggested_sector),
            'sent', count(*),
            'accepted', count(*) filter (where shown_status = 'accepted'),
            'approved', count(*) filter (where was_approved)
          ) as batch
          from reached where batch_id is not null
          group by batch_id
          order by min(created_at) desc
          limit 10
        ) recent
      ), '[]'::jsonb)
    )
    from groups
  );
end;
$$;

revoke all on function public.explore_verification_invitation_status(text, timestamptz) from public, anon, authenticated;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.admin_explore_verification_invitations(text, text, text, integer, integer)',
    'public.admin_explore_verification_invitation_analytics(integer)'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end;
$$;
