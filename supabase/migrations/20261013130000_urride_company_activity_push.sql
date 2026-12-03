-- Native push for UrRide company activity (2026-10-13).
--
-- transport_company_activities feeds the company workspace's activity drawer
-- (trip updates on company fleets, operator invitations, fleet changes). It
-- had no push. This adds one AFTER INSERT trigger that queues a push in
-- public.push_outbox for exactly the people who can read the activity in the
-- app (the RLS policies on transport_company_activities): the company owner
-- and members with the view_company_activity permission. The person who did
-- the action is never pushed about it.
--
-- Each person's company alert switches (transport_company_notification_preferences
-- .settings; missing = on) are honoured with the same mapping as the app's
-- getCompanyActivityPreferenceKey() in
-- src/Backend/services/transportCompanyNotificationPreferences.js, and the
-- account must pass push_transport_recipient_allows() (device registered,
-- push on, transport alerts on) from 20261013120000_urmall_urride_native_push.sql.
--
-- Only adds a function and a trigger; nothing existing changes. The trigger
-- body catches its own errors, so the activity is always saved.
-- Re-runnable.

begin;

create or replace function public.push_company_activity_preference_key(p_activity_type text, p_metadata jsonb)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select case
    when coalesce(p_activity_type, '') like 'operator\_invite\_%' then 'operatorInvitations'
    when coalesce(p_activity_type, '') <> 'trip_status_updated' then 'otherTripUpdates'
    else case lower(coalesce(p_metadata ->> 'status', ''))
      when 'accepted' then 'bookingAccepted'
      when 'arrived' then 'operatorArrived'
      when 'start_requested' then 'startApproval'
      when 'in_progress' then 'tripStarted'
      when 'paused' then 'tripPaused'
      when 'completed' then 'tripCompleted'
      when 'cancelled' then 'tripCancelled'
      else 'otherTripUpdates'
    end
  end;
$$;

create or replace function public.push_queue_urride_company_activity()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_key text := public.push_company_activity_preference_key(new.activity_type, coalesce(new.metadata, '{}'::jsonb));
begin
  begin
    insert into public.push_outbox (user_id, title, body, route, kind, dedupe_key)
    select recipient,
           coalesce(nullif(public.push_short_text(new.title, 100), ''), 'UrRide company'),
           public.push_short_text(new.body, 180),
           'urride', 'urride_company',
           'urride_company_activity:' || new.id::text || ':' || recipient::text
    from (
      select company.owner_user_id as recipient
      from public.transport_companies company
      where company.id = new.company_id
      union
      select member.user_id
      from public.transport_company_members member
      where member.company_id = new.company_id
        and member.user_id is not null
        and public.transport_company_user_has_permission(new.company_id, 'view_company_activity', member.user_id)
    ) recipients
    where recipient is not null
      and recipient is distinct from new.actor_user_id
      and coalesce((
        select (prefs.settings ->> v_key)::boolean
        from public.transport_company_notification_preferences prefs
        where prefs.company_id = new.company_id and prefs.user_id = recipients.recipient
      ), true)
      and public.push_transport_recipient_allows(recipient)
    on conflict (dedupe_key) do nothing;
  exception when others then
    raise warning 'push_queue_urride_company_activity skipped: %', sqlerrm;
  end;
  return new;
end;
$$;

drop trigger if exists push_queue_urride_company_activity on public.transport_company_activities;

create trigger push_queue_urride_company_activity
after insert on public.transport_company_activities
for each row execute function public.push_queue_urride_company_activity();

revoke all on function public.push_queue_urride_company_activity() from public;

revoke all on function public.push_company_activity_preference_key(text, jsonb) from public;

do $$ begin
  revoke all on function public.push_queue_urride_company_activity() from anon, authenticated;
  revoke all on function public.push_company_activity_preference_key(text, jsonb) from anon, authenticated;
exception when undefined_object then null;
end $$;

commit;
