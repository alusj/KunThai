-- New-device sign-in alerts.
--
-- One row per (account, device) the account has signed in on. The app sends a
-- random per-install id after each sign-in to the login-device-alert Edge
-- Function, which stores only a SHA-256 of "<user id>:<install id>", so the
-- raw id never reaches the database and cannot be matched across accounts.
-- No IP address or location is stored. The function emails the account when a
-- device appears that it has not seen before (never for the first device).
--
-- Backend-only: RLS on and no policies, so only the service role (the Edge
-- Function) can read or write it.

create table if not exists public.kunthai_login_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  device_hash text not null check (char_length(device_hash) = 64),
  platform text check (platform is null or char_length(platform) <= 20),
  label text check (label is null or char_length(label) <= 120),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  alert_sent_at timestamptz,
  unique (user_id, device_hash)
);

comment on table public.kunthai_login_devices is
  'Devices each account has signed in on (hashed per-install id, no IP or location). Backend-only; used for new-device sign-in alert emails.';

create index if not exists kunthai_login_devices_alerts_idx
  on public.kunthai_login_devices (user_id, alert_sent_at desc);

alter table public.kunthai_login_devices enable row level security;

revoke all on public.kunthai_login_devices from anon, authenticated;
