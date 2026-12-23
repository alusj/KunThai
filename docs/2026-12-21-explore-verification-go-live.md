# Explore verification: going live

Everything for Explore verification (Phases 2–9) is on the branch
`claude/explore-verification`. Nothing is on `main`, nothing is deployed and no
SQL has been run on the live database. This page is the order to do it in.
Details for each migration are in `2026-12-21-explore-verification-phase2.md`.

## What was tested (Phase 10)

- **Database:** `supabase/tests/explore_verification.sql` runs all eight
  migrations twice on a blank database, under the same default permissions a
  Supabase project has, and checks every flow: applying, review, second
  approval, direct verification, invitations in the app and by email, appeals,
  revocation, expiry, renewals, legacy re-confirmation, document deletion and a
  security sweep. The sweep fails if any verification table loses row level
  security, if anonymous visitors can read a table or run a privileged
  function, if signed-in users can run an internal function, or if the evidence
  bucket becomes public. It was checked against deliberate breakages.
- **Fits the live database:** every table, column and function the migrations
  rely on already exists in earlier migrations. Existing notification triggers
  leave verification notices alone. The guard on `explore_profiles.verified`
  protects the same single column as before; the only change is that admins
  can no longer flip it by hand (no admin screen does).
- **App:** lint (0 errors), translations (15 languages), 1757 unit tests and a
  production build. In a browser the production build starts with no errors,
  and an email invitation link is saved and removed from the address bar.
- **Not affected:** UrMall and UrRide verification, existing migrations, and
  the four restricted push migrations are untouched.

**CI is red on this branch, and on `main`, because of 5 KAI order tests**
(`src/Backend/services/ai/orderFlow.test.js`): KAI now asks for the customer's
name before the contact number and the tests expect the old order. They are
not related to verification. Decide which order is right, then fix either the
tests or the flow, so CI can go green before the merge.

## Order of go-live

Do these in order. Steps 1–5 change the database and Supabase only; the public
app does not change until step 7.

1. **Backup.** Supabase → Database → Backups: make sure a recent backup exists.
2. **Pre-flight.** Run `supabase/checks/explore_verification_preflight.sql` in
   the SQL editor. It only reads. Fix anything marked `MISSING` (usually an
   extension under Database → Extensions: `pg_cron`, `pg_net`, Vault).
3. **Migrations 1–8,** one at a time, in this order. Each is safe to run again.
   1. `20261221130000_explore_verification_foundation.sql`
   2. `20261221130100_explore_verification_applicant.sql`
   3. `20261221130200_explore_verification_officers.sql`
   4. `20261221130300_explore_verification_centre.sql`
   5. `20261221130400_explore_verification_direct.sql`
   6. `20261221130500_explore_verification_invitations.sql`
   7. `20261221130600_explore_verification_lifecycle.sql`
   8. `20261221130700_explore_verification_external_invitations.sql`

   Migration 1 gives every profile that has the old verified mark a legacy
   badge to re-confirm within 30 days. Nobody loses a badge. Applications stay
   **closed** until you open them (step 8); only invited people can apply
   before then.
4. **Post-deploy check.** Run `supabase/checks/explore_verification_postdeploy.sql`.
   Every row should be `ok`; `info` rows are for reading.
5. **Edge Functions** (Supabase CLI):
   - `supabase functions deploy explore-verification-invite-email`
     (uses the existing `RESEND_API_KEY`; nothing new to set).
   - Automatic deletion of ID documents: follow "Turning on automatic document
     deletion" in the Phase 2 notes (a Vault secret, the same value as a
     function secret, then deploy `explore-verification-purge`). Until then
     nothing is deleted, and the Reviews due tab says so.
6. **Officers.** Admin → Team: give reviewers the **Verification Officer
   (Explore)** role. Government approvals, public-figure grants and
   revocations need a second officer.
7. **The app.** Open a pull request from `claude/explore-verification` into
   `main`. Try the Vercel preview on a phone and a laptop (checklist below).
   Merge only when you're happy; that publishes the website. The iOS and
   Android apps get it in their next release build.
8. **Open applications** in Admin → Explore verification → Settings when
   officers are ready.

If the website goes live before the SQL by mistake, nothing breaks: badges
fall back to the old verified mark, and only the new verification screens show
an error until the migrations are run.

## Preview checklist (step 7)

With a test account and an officer account:

- Account Verification: apply for standard verification; the officer sees it,
  asks for a correction, then approves; the badge appears on posts, comments,
  the profile, messages and mentions.
- Professional (Government): approval waits for a second officer.
- Direct verification from the admin side; the congratulations card shows once.
- Invitation in the app: card, "Maybe later", accept, apply.
- Invitation by email to an address with no account: the email arrives, the
  link opens the sign-up, and after confirming the email the invitation shows
  in Account Verification. Opening the link from another account is refused.
- Appeal after a suspension; officer decides it.
- Dark mode and a narrow phone screen.

## If something goes wrong

- **Pause:** Admin → Explore verification → Settings → close applications.
  Badges keep showing and nobody can start a new application, except people
  who were invited (cancel open invitations in the Invitations tab too).
- **Stop email invitations:** take `explore_verification.invite` away from the
  officers' roles, or don't deploy the invite function yet.
- **The website:** Vercel → Deployments → previous production deployment →
  Instant Rollback. The old app keeps showing badges correctly, because the
  verification system keeps the old verified mark in step.
- **The database:** leave it in place. The migrations only add things.
  Dropping the new tables would delete people's applications, decisions and
  the audit trail, so it isn't offered as a rollback.

## Still needs your approval (not built)

- Paid ID-check or liveness services (the selfie is compared by eye; the app
  never claims liveness).
- Payments for verification.
- Verification for Spaces.
- Opening email invitation links straight in the iPhone app (they open the
  website, which handles everything; Android opens the app).


## Update 2026-12-23: by invitation

- Verification is no longer in the Explore menu. An invitation, an open
  application or the badge shows at the right of the person's own profile header.
- Reaching 5,000 followers sends the standard invitation automatically.
  Officers invite anyone from Verification > Invitations: standard,
  professional or both.
- Migration: `supabase/migrations/20261223090000_explore_verification_by_invitation.sql`
  (additive, safe to run again). Until it runs, nobody is invited automatically.
- Nobody can start an application without an invitation, also while
  "applications open" is on. Two settings on the `explore_verification` flag
  change this without a migration: `inviteAtFollowers` (5000), `inviteOnly` (true).
- The invitation has no card. An animation drops from the notification button
  on Explore and in the top corner of the profile header, once each; then the
  header shows "Apply for verification" and "Cancel". Cancel only puts it away:
  a small badge with a red dot stays until the invitation expires.

## Update 2026-12-23 (2): the short selfie video

- Seven seconds, recorded in the app only, for a random instruction the
  database picks (turn left or right, say three digits; good for 20 minutes and
  one video). Required for professional verification; for standard only when an
  officer ticks "A short video recorded in the app" under Request information.
- Officers see the instruction beside the video and compare it with the
  document by eye. It is not liveness detection; never describe it as that.
- Recorded and compressed small (480p, 0.8 Mbps, about 1 MB or less). Private,
  identity permission, deleted 90 days after the decision.
- Migration: `supabase/migrations/20261223150000_explore_verification_selfie_video.sql`
  (additive, safe to run again). Until it runs the app never asks for a video.
  `videoForProfessional: false` on the flag's configuration makes it optional.

## Update 2026-12-23: name changes and protected accounts

Two migrations, in this order. Both are safe to run again.

1. `20261223170000_explore_verified_name_changes.sql`: on accounts with a badge a
   photo or a small correction of the name is instant. A different name (alone or
   with a photo) waits for an officer, and the person gives a reason that only the
   verification team reads. The rule is a database trigger, so older app versions
   follow it too: there the person gets a notice, and the newer profile form asks
   for the missing reason. `explore_name_verdict()` holds the rule.
2. `20261223180000_admin_verified_account_protection.sql`: Explore, UrMall and
   UrRide admins restrict accounts only in their own section. On verified accounts
   every restriction needs a second admin with the same rights. A Chief or Super
   Admin can lock a hacked account for 24 hours at once. The Undo button follows
   the same rules.

Admin pages: Explore verification > Name changes, and Verified accounts.

Needed people: two Chief or Super Admins, otherwise nobody can agree to an action
on a whole verified account (the 24-hour lock still works).

Usernames (@handle) are not covered by the name rule.
