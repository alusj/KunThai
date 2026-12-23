# Admin teamwork (2026-12-23)

Migration: `supabase/migrations/20261223190000_admin_teamwork.sql` (additive, safe
to run again). Run it after `20261223180000_admin_verified_account_protection.sql`
and before the admin pages go live. Test: `supabase/tests/admin_teamwork.sql`, run
right after `explore_verification.sql` in the same disposable database.

- **All activity** (Users > a person): posts, orders, bookings, rides, deliveries
  and rentals of one account. Everyone who may open the account sees how many and
  when. Titles, names, amounts and places only for the team that owns them.
  Private messages, phone numbers and trip notes are never returned.
- **Ask a team** (in a case): the other team gets a copy of the case with its
  title, description, notes and history, not its documents or private fields, and
  answers once. Taking the question back closes the case to that team again. The
  access rules of the case tables themselves did not change.
- **Hand over the case**: support cases only, and never account deletion requests.
  The decisions of reports and verifications belong to the team that owns the
  record.
- **Mention a colleague** in a case note: only people who can see the case. They
  get an alert in the bell. Alerts name the case in `metadata.caseId`, because the
  `case_id` column allows a single alert of each kind per person and case.
- **Joint decision** (a person's page, or a case about them): the asked teams agree,
  disagree or are not sure; a Chief or Super Admin decides, under the same rules as
  acting alone. The teams' reason stays internal; the person gets the message the
  Chief writes. On a verified account a second admin must still agree afterwards.
- **Team requests** (menu): questions waiting for a team, joint decisions, answers.
