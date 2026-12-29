// "Continue with Google" that shows kunthai.app (or KunThai), not the
// Supabase project address, on Google's account chooser.
//
// The app opens Google itself with KunThai's web client ID and sends the
// person back to https://kunthai.app/api/google-return (see
// server/auth/googleReturn.js), which hands Google's ID token back here. The
// token is then given to supabase.auth.signInWithIdToken with the raw nonce,
// so the session and the KunThai account are exactly as before.
//
// Off until VITE_GOOGLE_WEB_CLIENT_ID is set (and the server has the client
// secret). Without it, and on any website other than kunthai.app (previews,
// localhost), Google keeps using the Supabase flow. Linking Google to an
// account that is already signed in also keeps the Supabase flow.
//
// No Supabase import here: supabaseClient.js calls captureGoogleWebReturn()
// before the client exists, and callers pass the client in.

import { describeOAuthFailure } from "./oauthErrors.js";

export const GOOGLE_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_DIRECT_ORIGIN = "https://kunthai.app";
export const GOOGLE_RETURN_URI = `${GOOGLE_DIRECT_ORIGIN}/api/google-return`;
export const NATIVE_GOOGLE_RETURN = "app.kunthai.mobile://auth/callback/google";

const PENDING_KEY = "kunthai.googleDirect.pending.v1";
const PENDING_MAX_AGE_MS = 30 * 60 * 1000;

function readEnvClientId() {
  try {
    return String(import.meta.env?.VITE_GOOGLE_WEB_CLIENT_ID || "").trim();
  } catch {
    return "";
  }
}

// Exposed for tests.
export function googleDirectAvailable({ clientId = readEnvClientId(), native = false, origin = "" } = {}) {
  if (!clientId) return false;
  if (native) return true;
  // Google only accepts the return address registered for kunthai.app, and
  // the pending state lives in this origin's storage.
  return origin === GOOGLE_DIRECT_ORIGIN;
}

function randomToken(bytes = 32) {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  return Array.from(buffer, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function storage() {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function savePending(pending) {
  storage()?.setItem(PENDING_KEY, JSON.stringify(pending));
}

// Reads and removes the pending sign-in, so a state can be used once.
function takePending(now = Date.now()) {
  const store = storage();
  if (!store) return null;
  let value = null;
  try {
    value = JSON.parse(store.getItem(PENDING_KEY) || "null");
  } catch {
    value = null;
  }
  store.removeItem(PENDING_KEY);
  if (!value?.state || !value?.rawNonce) return null;
  if (now - Number(value.startedAt || 0) > PENDING_MAX_AGE_MS) return null;
  return value;
}

// Builds Google's sign-in address and remembers the state and raw nonce.
// Google receives only the SHA-256 of the nonce; Supabase compares it with
// the raw one, so a token taken in transit cannot be replayed.
export async function prepareGoogleDirectSignIn({
  native,
  prompt = "select_account",
  clientId = readEnvClientId(),
  now = Date.now(),
} = {}) {
  const state = `${native ? "n" : "w"}.${randomToken(24)}`;
  const rawNonce = randomToken(32);
  const hashedNonce = await sha256Hex(rawNonce);
  savePending({ state, rawNonce, startedAt: now });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: GOOGLE_RETURN_URI,
    response_type: "code",
    scope: "openid email profile",
    state,
    nonce: hashedNonce,
    prompt,
  });
  return `${GOOGLE_AUTHORIZE_URL}?${params}`;
}

// The return carries either an ID token or an error, plus the state.
export async function finishGoogleDirectSignIn(supabase, { state, idToken, error }) {
  const pending = takePending();
  if (!pending || !state || pending.state !== state) {
    return {
      status: "error",
      message: "Google sign-in took too long or was started on another device. Please try again.",
    };
  }
  if (error || !idToken) {
    const cancelled = String(error || "").includes("access_denied");
    return {
      status: cancelled ? "cancelled" : "error",
      message: describeOAuthFailure({ error: error || "server_error", provider: "google" }),
    };
  }

  const { data, error: authError } = await supabase.auth.signInWithIdToken({
    provider: "google",
    token: idToken,
    nonce: pending.rawNonce,
  });
  if (authError) {
    return {
      status: "error",
      message: describeOAuthFailure({
        code: authError.code || "",
        description: authError.message || "",
        provider: "google",
      }),
    };
  }
  if (!data?.session) {
    return { status: "error", message: "Session was not established after sign-in. Please try again." };
  }
  return { status: "success" };
}

// --- Website return (kunthai.app/#google_state=...&google_id_token=...) ------

let webReturn = null; // null = not read yet, false = none
let webResult = null;

export function parseGoogleWebReturn(href) {
  try {
    const url = new URL(href);
    const hash = new URLSearchParams(url.hash.replace(/^#/, ""));
    const state = hash.get("google_state") || "";
    const error = hash.get("google_error") || "";
    if (!state && !error) return null;
    return { state, idToken: hash.get("google_id_token") || "", error };
  } catch {
    return null;
  }
}

// Called once before the Supabase client is created. Takes the token out of
// the address bar straight away so it never sits in history.
export function captureGoogleWebReturn(href = typeof window !== "undefined" ? window.location.href : "") {
  if (webReturn !== null) return;
  webReturn = (href && parseGoogleWebReturn(href)) || false;
  if (!webReturn || typeof window === "undefined") return;
  try {
    const url = new URL(window.location.href);
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}`);
  } catch {
    // Cosmetic only.
  }
}

export function hasGoogleWebReturn() {
  return Boolean(webReturn);
}

// Finishes a website return once per page load; later callers get the same
// promise. Resolves null when this page load was not a Google return.
export function completeGoogleWebReturn(supabase) {
  if (!webReturn) return Promise.resolve(null);
  if (!webResult) {
    webResult = finishGoogleDirectSignIn(supabase, webReturn).catch((err) => ({
      status: "error",
      message: describeOAuthFailure({ code: err?.code || "", description: err?.message || "", provider: "google" }),
    }));
  }
  return webResult;
}

// --- Phone app return (app.kunthai.mobile://auth/callback/google?...) --------

export function isNativeGoogleReturn(url) {
  const value = String(url || "");
  return value === NATIVE_GOOGLE_RETURN || value.startsWith(`${NATIVE_GOOGLE_RETURN}?`);
}

export function parseNativeGoogleReturn(url) {
  const value = String(url || "");
  const index = value.indexOf("?");
  const params = new URLSearchParams(index >= 0 ? value.slice(index + 1) : "");
  return {
    state: params.get("state") || "",
    idToken: params.get("id_token") || "",
    error: params.get("error") || "",
  };
}

// Test hook.
export function resetGoogleDirectForTests() {
  webReturn = null;
  webResult = null;
}
