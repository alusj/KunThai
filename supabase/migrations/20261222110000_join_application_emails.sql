-- Join KunThai: automatic emails when an application is submitted.
--
--   applicant_thanks  -> the applicant: "we received your application",
--                        from their group (Investor Relations / Careers /
--                        Volunteers). Confirms receipt only.
--   team_copy         -> the group's KunThai mailbox (invest@, career@ or
--                        volunteer@kunthai.app) with the application details.
--
-- A trigger on join_applications writes two rows to the outbox below when an
-- application moves from draft to submitted, then pings the
-- join-application-email Edge Function with only the row id. The function
-- re-reads the row and the application with the service role, so a call to it
-- can only deliver emails the database queued, once. pg_net sends the request
-- after the submit commits, so the function sees the final application.
-- A failure here never blocks the submit that triggered it.

create table if not exists public.join_application_emails (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.join_applications (id) on delete cascade,
  kind text not null check (kind in ('applicant_thanks', 'team_copy')),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  attempts int not null default 0,
  last_error text,
  skipped_reason text,
  unique (application_id, kind)
);

comment on table public.join_application_emails is
  'Outbox of Join KunThai emails (applicant thank-you, team copy). Backend-only; delivered by the join-application-email Edge Function.';

create index if not exists join_application_emails_pending_idx
  on public.join_application_emails (created_at)
  where sent_at is null and skipped_reason is null;

alter table public.join_application_emails enable row level security;
revoke all on public.join_application_emails from anon, authenticated;

create or replace function public.join_queue_application_emails()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  r record;
begin
  if old.status is distinct from 'draft' or new.status is distinct from 'submitted' then
    return new;
  end if;

  for r in
    insert into public.join_application_emails (application_id, kind)
    values (new.id, 'applicant_thanks'), (new.id, 'team_copy')
    on conflict (application_id, kind) do nothing
    returning id
  loop
    -- If the ping fails, the row stays queued and the retry job sends it.
    begin
      perform net.http_post(
        url := 'https://gwiqnoymozmvzhfjvysy.supabase.co/functions/v1/join-application-email',
        body := jsonb_build_object('id', r.id),
        headers := jsonb_build_object('Content-Type', 'application/json')
      );
    exception when others then
      null;
    end;
  end loop;
  return new;
exception when others then
  return new; -- an email must never stop an application from being submitted
end;
$$;

revoke execute on function public.join_queue_application_emails() from public, anon, authenticated;

drop trigger if exists join_application_submitted_email on public.join_applications;
create trigger join_application_submitted_email
  after update of status on public.join_applications
  for each row
  when (old.status = 'draft' and new.status = 'submitted')
  execute function public.join_queue_application_emails();

-- Retry: every 10 minutes, re-ping the function for emails still unsent
-- (e.g. Resend was briefly down). The function caps attempts at 3 and
-- ignores emails older than a day.
create or replace function public.join_retry_application_emails()
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  r record;
begin
  for r in
    select id from public.join_application_emails
    where sent_at is null
      and skipped_reason is null
      and attempts < 3
      and created_at < now() - interval '2 minutes'
      and created_at > now() - interval '1 day'
    order by created_at
    limit 50
  loop
    perform net.http_post(
      url := 'https://gwiqnoymozmvzhfjvysy.supabase.co/functions/v1/join-application-email',
      body := jsonb_build_object('id', r.id),
      headers := jsonb_build_object('Content-Type', 'application/json')
    );
  end loop;
end;
$$;

revoke execute on function public.join_retry_application_emails() from public, anon, authenticated;

select cron.unschedule('join-retry-application-emails')
where exists (select 1 from cron.job where jobname = 'join-retry-application-emails');
select cron.schedule(
  'join-retry-application-emails',
  '*/10 * * * *',
  $$select public.join_retry_application_emails()$$
);
