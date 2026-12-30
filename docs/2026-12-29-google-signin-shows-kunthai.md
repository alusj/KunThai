# Google sign-in shows kunthai.app, not the Supabase address

## Before / after

Before: "Continue with Google" opened Google's account chooser saying
"to continue to gwiqnoymozmvzhfjvysy.supabase.co", because Google sends the
person back to Supabase's own callback.

After: the app opens Google itself and Google sends the person back to
`https://kunthai.app/api/google-return`, so the chooser says
"to continue to kunthai.app" (and "KunThai" once Google has verified the
brand). Supabase stays on the Free plan: the Google ID token is handed to
`supabase.auth.signInWithIdToken`, so the session and the account are the
same as before.

## How it works

1. `src/Backend/services/googleDirectSignIn.js` builds Google's sign-in
   address (web client ID, `response_type=code`, random `state`, SHA-256 of a
   random nonce) and keeps the state and raw nonce in localStorage.
2. `api/google-return.js` (logic in `server/auth/googleReturn.js`) receives
   `?code&state`, trades the code for Google's ID token with the client
   secret, drops Google's access token, and redirects to
   `app.kunthai.mobile://auth/callback/google?state&id_token` (phone app,
   state starts with `n.`) or `/#google_state&google_id_token` (website,
   `w.`).
3. The app checks the state (used once, 30 minutes at most) and calls
   `signInWithIdToken({ provider: "google", token, nonce: rawNonce })`.

The phone return uses the existing `app.kunthai.mobile://auth/callback`
deep link (Android `pathPrefix="/callback"` already matches), so no native
code changes. The phone apps need a rebuild to get the new JavaScript.

Still on the Supabase flow: any site other than kunthai.app (previews,
localhost), the website or app when `VITE_GOOGLE_WEB_CLIENT_ID` is empty,
and "Link Google" on the website.

"Link Google" in the phone app (Linked accounts) goes through kunthai.app
too: the ID token is sent to `/auth/v1/token?grant_type=id_token` with
`link_identity: true` and the signed-in person's access token, the same
request newer supabase-js versions send.

Google verified the brand in December 2026: its pages say "KunThai" with the
logo, on both routes.

## Turning it on

Google Cloud Console, project that owns Supabase's Google web client:

1. APIs & Services > Credentials > the Web client that Supabase uses: add
   `https://kunthai.app/api/google-return` to Authorized redirect URIs.
   Keep the Supabase callback there (linking and fallback still use it).
2. Copy that client's ID and secret.

Vercel, project kunthai, Production:

3. `VITE_GOOGLE_WEB_CLIENT_ID` = the client ID.
4. `GOOGLE_WEB_CLIENT_SECRET` = the client secret (sensitive).
5. Redeploy production after merging.

Supabase needs no change: its Google provider already accepts tokens for
that web client ID. If "Skip nonce check" is on, it can stay off.

Phone apps: add `VITE_GOOGLE_WEB_CLIENT_ID=<client ID>` to the Mac's `.env`,
then build and copy the web app into both phone projects as usual.

## Brand verification (shows "KunThai" instead of "kunthai.app")

Google Auth Platform > Branding: app name KunThai, 120x120 logo, support
email, home page `https://kunthai.app`, privacy policy
`https://kunthai.app/privacy`, terms `https://kunthai.app/terms`, authorized
domain `kunthai.app` (verified in Google Search Console with the same Google
account). Then Verification centre > request brand verification. With only
openid / email / profile this is the light check, usually a few working days.

## Rollback

Empty `VITE_GOOGLE_WEB_CLIENT_ID` in Vercel and redeploy: every Google
button goes back to the Supabase flow.
