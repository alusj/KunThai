# KunThai logo on emails and in-app purchase screens

## 1. Logo inside KunThai emails (code, this branch)

- `supabase/functions/_shared/emailBrand.ts` adds a logo + name header.
- `login-device-alert` ("New sign-in to your KunThai account") and
  `account-email-notice` (email added / changed / account linked) now start
  with that header. The logo loads from `https://kunthai.app/icons/kunthai-192.png`
  (override with the `EMAIL_LOGO_URL` secret).
- `supabase/email-templates/` holds branded Supabase Auth emails (sign-in link,
  confirm signup, reset password, change email) to paste into the dashboard.
  See the README there; they need custom SMTP to come from KunThai.

Going live: deploy the two functions
(`supabase functions deploy login-device-alert account-email-notice`).

## 2. The round picture next to "KunThai Security" in Gmail's inbox

This is not part of the email. Gmail shows a brand logo there only through
BIMI, which needs all of:

1. DMARC at enforcement on kunthai.app. Today `_dmarc.kunthai.app` is
   `v=DMARC1; p=none; ...` (monitoring only). It must become
   `p=quarantine` or `p=reject`. Zoho (kunthai.app) and Resend
   (mail.kunthai.app) both sign with DKIM on the domain, so both stay aligned.
2. The logo as a square SVG in the "SVG Tiny PS" profile, hosted over https.
3. A mark certificate:
   - VMC (Verified Mark Certificate): needs a registered trademark for the
     logo. Gives Gmail's blue check too.
   - CMC (Common Mark Certificate): no trademark, but the logo must have been
     publicly shown (for example on kunthai.app) for at least 12 months.
   Both cost roughly US$1,500 or more per year from DigiCert or Entrust.
4. A DNS record `default._bimi.kunthai.app TXT "v=BIMI1; l=<svg url>; a=<pem url>"`.

Without a certificate Gmail shows the grey placeholder. Some other inboxes
(Yahoo, Fastmail, Apple Mail with BIMI) are more lenient.

## 3. Logo on the in-app purchase sheet

The App Store sheet and the Google Play billing sheet both show the app's own
store icon. No code sets it, and a per-product picture is not shown there.

- iOS: the repo's `AppIcon` is a correct opaque 1024x1024 icon. The sandbox
  sheet for a build run from Xcode, before the app has an App Store icon,
  shows Apple's placeholder grid. Upload a build to App Store Connect and test
  through TestFlight; after release the sheet shows the KunThai icon.
  "UNRATED" on the sheet means the age rating in App Store Connect
  (App Information → Age Rating) is not filled in yet.
- Android: Google Play uses the 512x512 high-res icon from the store listing
  (Play Console → Grow users → Store presence → Main store listing → App
  icon). `store-assets/google-play-icon-512.png` is the file for it.
