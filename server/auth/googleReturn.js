// "Continue with Google" without the Supabase address.
//
// Google's account chooser says "to continue to <the domain Google sends the
// person back to>". The Supabase flow sends them back to
// gwiqnoymozmvzhfjvysy.supabase.co, so that is what people saw. This flow
// sends them back to https://kunthai.app/api/google-return instead, so the
// chooser says "kunthai.app" (or "KunThai" once Google has verified the
// brand), and Supabase's Free plan is enough.
//
//   1. The app (googleDirectSignIn.js) opens Google with KunThai's own web
//      client ID, response_type=code, a random state and a hashed nonce.
//   2. Google redirects here with ?code&state. This function trades the code
//      for Google's ID token (server-side, with the client secret), exactly as
//      Supabase's callback does today.
//   3. It hands the ID token back: to the phone app through
//      app.kunthai.mobile://auth/callback/google, or to the website through
//      kunthai.app/#google_id_token=...
//   4. The app checks the state and calls supabase.auth.signInWithIdToken with
//      the raw nonce. Supabase checks Google's signature, the audience (the
//      same web client ID it already uses) and the nonce, then signs the
//      person in to the same KunThai account as before.
//
// The ID token alone cannot be used by anyone who intercepts it: Supabase
// also needs the raw nonce, which never leaves the device that started the
// sign-in. Google's access token is dropped here and never forwarded.

export const NATIVE_GOOGLE_RETURN = "app.kunthai.mobile://auth/callback/google";
export const DEFAULT_GOOGLE_REDIRECT_URI = "https://kunthai.app/api/google-return";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const TOKEN_TIMEOUT_MS = 10_000;

// "n." = started in the phone app, "w." = started on the website.
const STATE_PATTERN = /^[nw]\.[A-Za-z0-9_-]{16,128}$/;
const ID_TOKEN_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const ERROR_PATTERN = /^[a-z_]{1,64}$/;

export function readGoogleReturnConfig(env = process.env) {
  const clientId = String(env.GOOGLE_WEB_CLIENT_ID || env.VITE_GOOGLE_WEB_CLIENT_ID || "").trim();
  const clientSecret = String(env.GOOGLE_WEB_CLIENT_SECRET || "").trim();
  const redirectUri = String(env.GOOGLE_REDIRECT_URI || DEFAULT_GOOGLE_REDIRECT_URI).trim();
  return { clientId, clientSecret, redirectUri, configured: Boolean(clientId && clientSecret) };
}

export function isValidGoogleState(state) {
  return STATE_PATTERN.test(String(state || ""));
}

export function safeGoogleError(error) {
  const value = String(error || "").trim().toLowerCase();
  return ERROR_PATTERN.test(value) ? value : "server_error";
}

// Where to send the person after this function, as a Location header value.
// Only two places are possible: the KunThai app's own scheme, or the
// website's own origin. Nothing from the request picks the destination
// except the one-letter prefix of a well-formed state.
export function googleReturnLocation({ state, idToken = "", error = "" }) {
  if (!isValidGoogleState(state)) {
    return `/#google_error=${encodeURIComponent("invalid_state")}`;
  }
  const native = state.startsWith("n.");
  const params = new URLSearchParams();
  params.set(native ? "state" : "google_state", state);
  if (idToken && ID_TOKEN_PATTERN.test(idToken) && !error) {
    params.set(native ? "id_token" : "google_id_token", idToken);
  } else {
    params.set(native ? "error" : "google_error", safeGoogleError(error || "server_error"));
  }
  return native ? `${NATIVE_GOOGLE_RETURN}?${params}` : `/#${params}`;
}

// Trades Google's one-time code for its ID token. Throws with a short
// lowercase code on failure (never the code, secret or token itself).
export async function exchangeGoogleCode({ code, config, fetchImpl = fetch }) {
  const body = new URLSearchParams({
    code,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    redirect_uri: config.redirectUri,
    grant_type: "authorization_code",
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TOKEN_TIMEOUT_MS);
  let response;
  try {
    response = await fetchImpl(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: body.toString(),
      signal: controller.signal,
    });
  } catch {
    throw Object.assign(new Error("Google could not be reached."), { code: "temporarily_unavailable" });
  } finally {
    clearTimeout(timer);
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    // e.g. invalid_grant (code reused or expired), invalid_client (wrong secret).
    throw Object.assign(new Error("Google refused the sign-in code."), { code: safeGoogleError(payload?.error) });
  }
  const idToken = String(payload?.id_token || "");
  if (!ID_TOKEN_PATTERN.test(idToken)) {
    throw Object.assign(new Error("Google did not return an ID token."), { code: "server_error" });
  }
  return idToken;
}

// Whole request: returns the Location to redirect to. Never throws.
export async function handleGoogleReturn({ query = {}, env = process.env, fetchImpl = fetch } = {}) {
  const state = String(query.state || "");
  if (!isValidGoogleState(state)) return googleReturnLocation({ state });

  if (query.error) return googleReturnLocation({ state, error: query.error });

  const code = String(query.code || "");
  if (!code || code.length > 2048) return googleReturnLocation({ state, error: "invalid_request" });

  const config = readGoogleReturnConfig(env);
  if (!config.configured) return googleReturnLocation({ state, error: "not_configured" });

  try {
    const idToken = await exchangeGoogleCode({ code, config, fetchImpl });
    return googleReturnLocation({ state, idToken });
  } catch (err) {
    return googleReturnLocation({ state, error: err?.code || "server_error" });
  }
}
