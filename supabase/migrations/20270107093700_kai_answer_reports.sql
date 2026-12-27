-- Reports on KAI answers (2026-12-27).
--
-- Both app stores expect a way to report offensive AI-generated content. A
-- report is written only by the server (/api/ai, action "report", service
-- role) after it checks the reporter's session, so the table has row level
-- security with no app policies. Each report opens a case in the admin
-- console's Reports queue (admin_capture_source_case), like reported posts.

create table if not exists public.ai_response_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  usage_id uuid,
  reason text not null check (reason in ('offensive', 'harmful', 'sexual', 'false', 'other')),
  details text check (details is null or char_length(details) <= 500),
  answer_excerpt text not null default '' check (char_length(answer_excerpt) <= 2000),
  surface text not null default '' check (char_length(surface) <= 32),
  title text not null default 'Reported KAI answer',
  status text not null default 'open' check (status in ('open', 'reviewed', 'dismissed')),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

comment on table public.ai_response_reports is
'Reports that a KAI answer was offensive, harmful, sexual or false. Written by /api/ai with the service role; reviewed in the admin Reports queue.';

create unique index if not exists ai_response_reports_one_per_answer
  on public.ai_response_reports (user_id, usage_id)
  where usage_id is not null;

create index if not exists ai_response_reports_created_at_idx
  on public.ai_response_reports (created_at desc);

alter table public.ai_response_reports enable row level security;
revoke all on table public.ai_response_reports from anon, authenticated;

drop trigger if exists admin_intake_ai_response_reports on public.ai_response_reports;
create trigger admin_intake_ai_response_reports
after insert or update on public.ai_response_reports
for each row execute function public.admin_capture_source_case('ai_response_report', 'explore', 'reports', 'ai_answer_report');
