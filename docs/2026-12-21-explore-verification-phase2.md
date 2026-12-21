# Explore verification — Phase 2: backend foundation (2026-12-21)

Plan: "KunThai Explore Verification — Investigation & Implementation Plan" (Claude Docs). Owner
decisions taken as recommended: usernames stay repeatable (KunThai ID shown instead), minimum age
18 (server-checked), raw identity evidence deleted 90 days after the final decision, a new
"Verification Officer (Explore)" role, a second officer for Government approvals, public-figure
direct grants and every revocation, legacy verified profiles kept for re-confirmation within 30
days, Space verification untouched.

No screens yet: this phase is the database only. Applications stay closed until an officer with
the settings permission opens them.

## SQL to run in Supabase (once, in this order)

1. `supabase/migrations/20261221130000_explore_verification_foundation.sql` — tables, the officer
   role and `explore_verification.*` permissions, settings, the private
   `explore-verification-evidence` bucket, the public projection, and the guard that stops anyone
   (admins included) setting `explore_profiles.verified` by hand. Profiles already marked verified
   become "legacy" standard badges to re-confirm.
2. `supabase/migrations/20261221130100_explore_verification_applicant.sql` — what an account
   holder can do: drafts, evidence, submit, withdraw, invitations, professional identity
   settings, appeals.
3. `supabase/migrations/20261221130200_explore_verification_officers.sql` — officer review,
   direct standard verification, second-officer approvals, suspend/revoke, invitations, appeals,
   settings, statistics, and the daily job (`kunthai-explore-verification-daily`, 05:43 UTC).
4. `supabase/migrations/20261221130300_explore_verification_centre.sql` (Phase 4) — read-only
   functions for the admin Verification Centre: settings, officer list, appeals list, account
   summary and a fuller second-approval list. No tables or data changes.
5. `supabase/migrations/20261221130400_explore_verification_direct.sql` (Phase 5) — read-only
   functions for direct verification: account search (name, username or KunThai ID), the list of
   direct decisions, and direct-grant details on second approvals. No tables or data changes.
6. `supabase/migrations/20261221130500_explore_verification_invitations.sql` (Phase 6) — read-only
   functions for the Invitations tab: the invitation list (with search and status filters) and
   invitation analytics (funnel, by category, recent batches). No tables or data changes.
7. `supabase/migrations/20261221130600_explore_verification_lifecycle.sql` (Phase 8) — the officers'
   re-confirmation queue (legacy badges, re-verification requests, renewals due), re-confirming a
   badge, the document clean-up summary, and a nightly job that asks the
   `explore-verification-purge` Edge Function to delete files past their retention date. No tables.
   Legacy badges past their date are never removed automatically.

### Turning on automatic document deletion (Phase 8)

Until these steps are done the nightly job does nothing, and the Reviews due tab says so.

1. Make a new random secret on your own computer, e.g. `openssl rand -hex 32`. Don't paste it
   anywhere public.
2. In the Supabase SQL editor:
   `select vault.create_secret('<secret>', 'kunthai_explore_purge_secret', 'x-purge-secret for explore-verification-purge');`
3. `supabase secrets set EXPLORE_PURGE_SECRET=<same secret>`
4. `supabase functions deploy explore-verification-purge --no-verify-jwt`

The function deletes files with the Storage API and logs counts only, never file names or users.

Each file is safe to run more than once. Test: `supabase/tests/explore_verification.sql`
(disposable `explore_verification_test` database).

## After running

- Give reviewers the **Verification Officer (Explore)** role in the admin Team page. Super and
  Chief Admins already hold every verification permission; Explore Managers can direct-grant,
  decide, revoke and change settings but cannot open identity documents.
- Check: `select public.explore_verification_public_settings();` returns `"enabled": false`.
- The admin console has an **Explore verification** page (Operations) for anyone with
  `explore_verification.view`. The existing **Verification** page (UrMall/UrRide) is unchanged.
- Not yet built (later phases): the storage
  clean-up job that deletes files past their date (functions
  `explore_verification_evidence_due_for_purge` / `_mark_evidence_purged` are ready for it), and
  external email invitations.
