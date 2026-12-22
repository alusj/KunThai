-- UrMall People (sell an item, offer a service, ask for a product):
--  * A person signed in with Google, Apple or Facebook is a confirmed account.
--    Only an email or phone confirmed in Supabase counted before, so a
--    Facebook account that shares no email was told to confirm one, while
--    Google and Apple accounts (which share a confirmed email) went through.
--    Guests (anonymous sessions) are still refused.
--  * A certificate can be for something other than the trades chosen: it
--    then carries its own name (certificate_title).

create or replace function public.urmall_account_is_confirmed(p_user uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public, auth, pg_temp
as $$
  select exists (
    select 1 from auth.users u
    where u.id = p_user
      and coalesce(u.is_anonymous, false) = false
      and (
        u.email_confirmed_at is not null
        or u.phone_confirmed_at is not null
        or exists (
          select 1 from auth.identities i
          where i.user_id = u.id and i.provider in ('google', 'apple', 'facebook')
        )
      )
  );
$$;

alter table public.service_profile_documents
  add column if not exists certificate_title text not null default '';

alter table public.service_profile_documents drop constraint if exists service_profile_documents_certificate_title_check;
alter table public.service_profile_documents
  add constraint service_profile_documents_certificate_title_check check (char_length(certificate_title) <= 80);

-- A certificate names its trade, or (Other) its own title.
alter table public.service_profile_documents drop constraint if exists service_profile_documents_certificate_named_check;
alter table public.service_profile_documents
  add constraint service_profile_documents_certificate_named_check check (
    kind <> 'certificate' or category_key is not null or btrim(certificate_title) <> ''
  );
