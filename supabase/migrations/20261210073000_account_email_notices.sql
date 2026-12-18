-- Security notices when an email is added to an account or a sign-in
-- provider is linked.
--
--   email_added         -> the new address: "this email is now on your
--                          KunThai account" (sent once it is confirmed, i.e.
--                          when auth.users.email takes the new value)
--   email_changed_away  -> the previous address, when an email is replaced
--   identity_linked     -> the account's email (or the linked provider's
--                          email if the account has none) when Google,
--                          Facebook, Apple, ... is linked to an existing account
--
-- Signing up does not send any of these: a new account's own email/identity
-- is not an "added" email (confirming the signup email keeps the same
-- address, and identities created with the account are skipped).
--
-- Triggers write a row to the outbox below and ping the account-email-notice
-- Edge Function with only the row id. The function re-reads the row with the
-- service role, so a call to it can only deliver notices the database queued.
-- A failure here never blocks the auth write that triggered it.

create table if not exists public.kunthai_account_email_notices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('email_added', 'email_changed_away', 'identity_linked')),
  recipient text not null check (char_length(recipient) between 3 and 320),
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  attempts int not null default 0,
  last_error text
);

comment on table public.kunthai_account_email_notices is
  'Outbox of security notice emails (email added/changed, sign-in provider linked). Backend-only; delivered by the account-email-notice Edge Function.';

create index if not exists kunthai_account_email_notices_pending_idx
  on public.kunthai_account_email_notices (created_at)
  where sent_at is null;

alter table public.kunthai_account_email_notices enable row level security;
revoke all on public.kunthai_account_email_notices from anon, authenticated;

-- A real, mailable address or null (blank and fb_…@kunthai.invalid
-- placeholders are not emails).
create or replace function public.kunthai_mailable_email(addr text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when addr is null or btrim(addr) = '' then null
    when lower(btrim(addr)) like '%@kunthai.invalid' then null
    else lower(btrim(addr))
  end
$$;

create or replace function public.kunthai_queue_account_email_notice(
  p_user_id uuid,
  p_kind text,
  p_recipient text,
  p_detail jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_id uuid;
begin
  if p_recipient is null then
    return;
  end if;
  insert into public.kunthai_account_email_notices (user_id, kind, recipient, detail)
  values (p_user_id, p_kind, p_recipient, coalesce(p_detail, '{}'::jsonb))
  returning id into v_id;

  perform net.http_post(
    url := 'https://gwiqnoymozmvzhfjvysy.supabase.co/functions/v1/account-email-notice',
    body := jsonb_build_object('id', v_id),
    headers := jsonb_build_object('Content-Type', 'application/json')
  );
exception when others then
  null; -- a notice must never break the auth change that triggered it
end;
$$;

revoke execute on function public.kunthai_queue_account_email_notice(uuid, text, text, jsonb)
  from public, anon, authenticated;

create or replace function public.kunthai_notice_on_email_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old text := public.kunthai_mailable_email(old.email);
  v_new text := public.kunthai_mailable_email(new.email);
begin
  if v_new is null or new.email_confirmed_at is null then
    return new;
  end if;
  if v_new is not distinct from v_old then
    return new;
  end if;

  perform public.kunthai_queue_account_email_notice(
    new.id, 'email_added', v_new, jsonb_build_object('replaced', v_old is not null)
  );
  if v_old is not null then
    perform public.kunthai_queue_account_email_notice(
      new.id, 'email_changed_away', v_old, jsonb_build_object('new_email', v_new)
    );
  end if;
  return new;
exception when others then
  return new;
end;
$$;

drop trigger if exists kunthai_email_change_notice on auth.users;
create trigger kunthai_email_change_notice
  after update of email, email_confirmed_at on auth.users
  for each row
  execute function public.kunthai_notice_on_email_change();

create or replace function public.kunthai_notice_on_identity_linked()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user auth.users%rowtype;
  v_to text;
begin
  if new.provider in ('email', 'phone') then
    return new;
  end if;
  select * into v_user from auth.users where id = new.user_id;
  -- Identities created together with the account are part of signing up.
  if not found or v_user.created_at > now() - interval '10 minutes' then
    return new;
  end if;
  v_to := coalesce(
    public.kunthai_mailable_email(v_user.email),
    public.kunthai_mailable_email(new.identity_data ->> 'email')
  );
  perform public.kunthai_queue_account_email_notice(
    new.user_id, 'identity_linked', v_to, jsonb_build_object('provider', new.provider)
  );
  return new;
exception when others then
  return new;
end;
$$;

drop trigger if exists kunthai_identity_linked_notice on auth.identities;
create trigger kunthai_identity_linked_notice
  after insert on auth.identities
  for each row
  execute function public.kunthai_notice_on_identity_linked();

revoke execute on function public.kunthai_notice_on_email_change() from public, anon, authenticated;
revoke execute on function public.kunthai_notice_on_identity_linked() from public, anon, authenticated;

-- Retry: every 10 minutes, re-ping the function for notices still unsent
-- (e.g. Resend was briefly down). The function caps attempts at 3 and
-- ignores notices older than a day.
create or replace function public.kunthai_retry_account_email_notices()
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  r record;
begin
  for r in
    select id from public.kunthai_account_email_notices
    where sent_at is null
      and attempts < 3
      and created_at < now() - interval '2 minutes'
      and created_at > now() - interval '1 day'
    order by created_at
    limit 50
  loop
    perform net.http_post(
      url := 'https://gwiqnoymozmvzhfjvysy.supabase.co/functions/v1/account-email-notice',
      body := jsonb_build_object('id', r.id),
      headers := jsonb_build_object('Content-Type', 'application/json')
    );
  end loop;
end;
$$;

revoke execute on function public.kunthai_retry_account_email_notices() from public, anon, authenticated;

select cron.unschedule('kunthai-retry-account-email-notices')
where exists (select 1 from cron.job where jobname = 'kunthai-retry-account-email-notices');
select cron.schedule(
  'kunthai-retry-account-email-notices',
  '*/10 * * * *',
  $$select public.kunthai_retry_account_email_notices()$$
);
