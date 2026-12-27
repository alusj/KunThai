# Android 1.0.7 (code 9) and the Play Console declarations — 2026-12-27

What changed in the code for the next Android release, and the answers to
paste in Play Console. Play Console itself is changed by hand by the owner.

## Code changes

### Version
`android/app/build.gradle`: `versionCode 9`, `versionName "1.0.7"`.
Code 8 (1.0.6) was already uploaded to internal testing, so Play refuses 8 again.

### App links (`kunthai.app` domain verification failed)
`public/.well-known/assetlinks.json` listed only
`6E:82:3C:…:CB:62:26`, which is **none** of the keys in Play Console →
Protected with Play → App signing. A phone checks the certificate of the
installed app, so every copy installed from Play failed verification and
shared `https://kunthai.app/#kunthai-profile-…` links opened in the browser.

The file now lists, read from Play Console on 2026-12-27:

| Fingerprint (SHA-256) | Key |
|---|---|
| `60:B4:9B:A5:…:F5:CC:37` | App signing key first used 7 Aug 2026 (the one Play's own "Digital Asset Links JSON" snippet shows; signs the installs today) |
| `49:5E:6A:10:…:2D:53:2F` | The newer classical app signing key now marked "In use" (key upgrade), so links keep working as installs move to it |
| `64:C7:C6:0F:…:B9:5E:2D` | Upload key (builds signed locally and installed by cable) |
| `6E:82:3C:98:…:CB:62:26` | The fingerprint that was there before (kept for development builds already on phones) |

The intent filter in `AndroidManifest.xml` (`autoVerify="true"`, host
`kunthai.app`, path `/`) was already right: every share link is
`https://kunthai.app/` plus a `#…` part, and Android matches the path only.
Meal and property links use the same root path, so Android needs no new
filter for them (the iPhone's apple-app-site-association is separate).

After the file is live, Play Console → Grow users → Deep links → kunthai.app
can be re-checked. Phones re-verify when the app is installed or updated, so
the 1.0.7 update fixes existing installs.

### Advertising ID
`facebook-core` 18.3.0 (pulled in by `facebook-login`) declares
`com.google.android.gms.permission.AD_ID` and four
`ACCESS_ADSERVICES_*` permissions in its own manifest, so they were in the
merged manifest even though advertiser-ID collection is off. The app manifest
now removes all five with `tools:node="remove"`. Facebook sign-in does not use
them.

### Edge-to-edge and deprecated display APIs (checked, not changed)
KunThai's own Java code calls none of the deprecated window APIs; edge-to-edge
is handled by Capacitor 8's SystemBars (`insetsHandling: "css"`) and the page's
`viewport-fit=cover`. The deprecated calls Play lists come from
`@capacitor/status-bar` 8.0.1 (`Window.setStatusBarColor`,
`setSystemUiVisibility`, run once when the plugin loads; the web app never
calls the plugin) and possibly the Facebook SDK. Removing the unused
status-bar plugin would clear its warnings, but it changes how the status bar
is set up on older Android phones, so it should only be done with a device
test. These are recommendations, not policy problems; they don't block a
release.

---

## Play Console → App content → Location permissions (precise location)

Due **27 January 2027** (Play offers a 60-day extension). KunThai asks for
`ACCESS_FINE_LOCATION` and `ACCESS_COARSE_LOCATION`, not
`ACCESS_BACKGROUND_LOCATION`. Background updates for online drivers run in a
foreground service with a visible notification (already declared under
Foreground service permissions).

**1. Which user-facing features require precise location?** Tick:
- **Navigation** (UrRide rides and deliveries: pickup point, drop-off, route
  and distance during a trip)
- **Live tracking** (an online UrRide driver's position for nearby passengers;
  a passenger following the driver on a live trip; "Share live location" in
  Messages for 15, 30 or 60 minutes)

**2. Why is approximate location or the location button not enough?** Paste:

> KunThai's UrRide is a ride-hailing and delivery service. Precise location is
> needed for three user-started features: (1) a driver who switches "Active"
> on is shown to nearby passengers and sends their position every few seconds
> while online, through a foreground service with a visible "KunThai: you're
> online" notification, until they switch it off; (2) during a booked trip the
> passenger and driver see each other's live position, distance and arrival
> time, and the pickup point must be the right street, not a 2 km area; (3) a
> member can share their live location in a chat for 15, 30 or 60 minutes,
> and it stops by itself.
>
> Approximate location is blurred to about 2 km, which would put a driver on
> the wrong street and make pickups and arrival times wrong. The location
> button gives precise location for one session only; a driver stays online
> for hours with the phone locked, and a trip lasts until it ends, so access
> has to continue while the feature runs. Where approximate location is
> enough (choosing the member's country and region, nearby marketplace
> listings), KunThai asks only for approximate accuracy. Location is never used
> for advertising alone and is never sold.

If Play asks for a video, record: UrRide → Operator dashboard → switch Active
on → the notification appears → lock the phone → switch Active off.

---

## Store declarations that don't match the app

| # | Where | What Play has | What the app does | Fix (yours to submit) |
|---|---|---|---|---|
| 1 | App content → Target audience | 18 and over | Sign-up allows age 13+ (`legalConfig.minimumAge`, onboarding); adverts can target 13+ | Either tick **13–15, 16–17 and 18+** in Play (keeps the app as it is; Play then reviews teen safeguards and ads shown to teens), or raise the app's minimum age to 18. Decide before submitting. |
| 2 | App content → Advertising ID | (check) | 1.0.7 removes the AD_ID permission | Answer **No, my app does not use an advertising ID**, and say so in the same release. Releases older than 1.0.7 still contain it, so change the answer when 1.0.7 goes to production. |
| 3 | Data safety → Contacts | Listed | "Import contacts" sends phone numbers and emails to the server to find accounts; nothing is stored, names stay on the phone | Keep **Contacts: Collected, Optional, Processed ephemerally: Yes, App functionality**. |
| 4 | Data safety → Personal info → Other info (date of birth) | App functionality, Fraud prevention | Date of birth also decides which adverts a member sees (advert age range) | Add **Advertising or marketing**. |
| 5 | Data safety → Approximate location | App functionality, Advertising or marketing | Adverts are matched to the member's country from their region | Already correct; keep it. Precise location is not used for adverts. |
| 6 | Data safety → Precise location | App functionality | Also used for live location sharing in Messages | Already covered by App functionality; keep it. |

`docs/2026-11-01-store-privacy-forms.md` has been updated to match.
