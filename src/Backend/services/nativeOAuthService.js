// Native (Capacitor) OAuth + identity linking for Google, Facebook and Apple.
//
// Root cause this service fixes: inside the native app the old flow called
// supabase.auth.signInWithOAuth({ redirectTo: window.location.origin }). That
// navigates the webview away and the provider callback (a custom URL scheme)
// is never captured, so no session is ever created — the user lands back on
// Login signed-out. Here we instead open the provider in the system browser,
// catch the `app.kunthai.mobile://auth/callback?code=...` deep link, and
// exchange the PKCE code for a Supabase session.
//
// The web flow is untouched: on the web `signInWithOAuth` still redirects the
// page and `detectSessionInUrl` completes the exchange automatically.

import { Capacitor } from "@capacitor/core";
import { App as CapacitorApp } from "@capacitor/app";
import { Browser } from "@capacitor/browser";

import supabase from "../lib/supabaseClient";
import { describeOAuthFailure, isMissingEmailFailure } from "./oauthErrors";
import { emitOAuthReturning } from "./oauthProgress";
import { kunthaiSheetUrl } from "./oauthSheetUrl";
import { canUseNativeAppleSignIn, signInWithNativeApple } from "./appleNativeSignIn";
import {
  finishGoogleDirectSignIn,
  googleDirectAvailable,
  isNativeGoogleReturn,
  parseNativeGoogleReturn,
  prepareGoogleDirectSignIn,
} from "./googleDirectSignIn";
import {
  canUseNativeFacebookSignIn,
  canUseFacebookSheet,
  openFacebookSheet,
  shouldFallBackToWeb,
  signInWithNativeFacebook,
} from "./facebookNativeSignIn";

// Custom scheme registered in iOS Info.plist and the Android manifest, and
// allow-listed in Supabase Redirect URLs (app.kunthai.mobile://**).
export const NATIVE_AUTH_REDIRECT = "app.kunthai.mobile://auth/callback";

// UI listens for this to clear its loading state and surface errors. Payload:
// { status: "success" | "error" | "cancelled", mode?: "signin" | "link",
//   message?: string }.
export const OAUTH_SETTLED_EVENT = "kuntai-oauth-settled";

const isDev = Boolean(import.meta.env?.DEV);

// Dev-only breadcrumbs. Never logs codes, tokens, or session objects.
function devLog(step, extra) {
  if (!isDev) return;
  if (extra === undefined) console.log(`[KunThai OAuth] ${step}`);
  else console.log(`[KunThai OAuth] ${step}`, extra);
}

export function isNativePlatform() {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

// Native uses the custom scheme; web keeps the existing origin-based callback.
export function resolveOAuthRedirect() {
  return isNativePlatform() ? NATIVE_AUTH_REDIRECT : window.location.origin;
}

export function providerQueryParams(provider, intent) {
  // Preserve Google's account chooser (and consent on first sign-up).
  if (provider === "google") {
    return { prompt: intent === "signup" ? "select_account consent" : "select_account" };
  }
  // Supabase needs the Facebook email. Facebook remembers an earlier grant
  // ("You previously logged into KunThai") and does not ask again for a
  // permission the person skipped, so Supabase gets no email and refuses the
  // sign-in. "rerequest" makes Facebook ask for the missing email again; it
  // changes nothing when email was already granted.
  if (provider === "facebook") {
    return { auth_type: "rerequest" };
  }
  return undefined;
}

// --- Module-level listener state (registered once, app-wide) -----------------
let listenersBound = false;
let processing = false;
let sawCallback = false;
const handledCodes = new Set();
// Provider of the sign-in in progress, for error messages.
let activeProvider = "";

function emitSettled(detail) {
  window.dispatchEvent(new CustomEvent(OAUTH_SETTLED_EVENT, { detail }));
}

async function closeBrowserQuietly() {
  try {
    await Browser.close();
  } catch {
    // The in-app browser may already be gone (user dismissed it) — ignore.
  }
}

function parseCallback(url) {
  let query = "";
  let hash = "";
  const hashIndex = url.indexOf("#");
  if (hashIndex >= 0) hash = url.slice(hashIndex + 1);
  const queryIndex = url.indexOf("?");
  if (queryIndex >= 0) query = url.slice(queryIndex + 1, hashIndex >= 0 ? hashIndex : undefined);

  const queryParams = new URLSearchParams(query);
  const hashParams = new URLSearchParams(hash);
  return {
    code: queryParams.get("code"),
    error: queryParams.get("error") || hashParams.get("error"),
    errorDescription: queryParams.get("error_description") || hashParams.get("error_description"),
  };
}

// The single entry point that turns a callback deep link into a session. Safe
// to call from both appUrlOpen (warm) and getLaunchUrl (cold start); duplicate
// deliveries of the same code are ignored.
async function handleCallbackUrl(rawUrl) {
  const url = String(rawUrl || "");
  if (isNativeGoogleReturn(url)) {
    await handleGoogleReturnUrl(url);
    return;
  }
  if (!url.startsWith(NATIVE_AUTH_REDIRECT)) return;

  sawCallback = true;
  devLog("callback received");

  const { code, error, errorDescription } = parseCallback(url);
  // Cover Login before the browser closes, so the form never shows while the
  // code is exchanged.
  if (code && !error) emitOAuthReturning(true);

  // Bring the user back to the app; the SFSafariViewController / Custom Tab has
  // served its purpose.
  await closeBrowserQuietly();

  if (error) {
    devLog("provider returned error");
    emitSettled({
      status: "error",
      message: describeOAuthFailure({ error, description: errorDescription, provider: activeProvider }),
    });
    return;
  }

  if (!code) {
    emitSettled({ status: "error", message: "Sign-in did not return an authorization code. Please try again." });
    return;
  }

  if (processing || handledCodes.has(code)) {
    devLog("duplicate callback ignored");
    return;
  }

  processing = true;
  handledCodes.add(code);

  try {
    devLog("code exchange started");
    const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);
    if (exchangeError) throw exchangeError;

    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData?.session) {
      throw new Error("Session was not established after sign-in. Please try again.");
    }

    devLog("session established");
    // The auth-state listener (useAuth) now routes the user to their existing
    // profile or into onboarding — nothing provider- or UI-specific here.
    emitSettled({ status: "success" });
  } catch (err) {
    devLog("code exchange failed");
    emitSettled({
      status: "error",
      message: describeOAuthFailure({ code: err?.code || "", description: err?.message || "", provider: activeProvider }),
    });
  } finally {
    processing = false;
  }
}

// "Continue with Google" through kunthai.app (googleDirectSignIn.js): the
// return carries Google's ID token, which Supabase turns into a session.
const handledGoogleStates = new Set();
async function handleGoogleReturnUrl(url) {
  sawCallback = true;
  devLog("Google callback received");
  const result = parseNativeGoogleReturn(url);
  if (result.idToken && !result.error) emitOAuthReturning(true);
  await closeBrowserQuietly();

  if (processing || !result.state || handledGoogleStates.has(result.state)) {
    devLog("duplicate Google callback ignored");
    return;
  }
  processing = true;
  handledGoogleStates.add(result.state);
  try {
    const outcome = await finishGoogleDirectSignIn(supabase, result);
    devLog(outcome.status === "success" ? "session established" : "Google sign-in not completed");
    emitSettled(outcome.status === "success" ? { status: "success" } : outcome);
  } catch (err) {
    emitSettled({
      status: "error",
      message: describeOAuthFailure({ code: err?.code || "", description: err?.message || "", provider: "google" }),
    });
  } finally {
    processing = false;
  }
}

// Register the deep-link handlers ONCE at app startup. No-op on the web and
// idempotent so repeated calls (e.g. React strict-mode double effects) are
// safe.
export function initNativeOAuth() {
  if (listenersBound || !isNativePlatform()) return;
  listenersBound = true;

  CapacitorApp.addListener("appUrlOpen", (event) => {
    handleCallbackUrl(event?.url);
  });

  // Cold start: the OS may have terminated the app while the browser was open,
  // then relaunched it via the callback URL.
  CapacitorApp.getLaunchUrl()
    .then((result) => {
      if (result?.url) handleCallbackUrl(result.url);
    })
    .catch(() => {});

  // If the browser is dismissed and no callback ever arrives, release the
  // loading state so the button never spins forever.
  Browser.addListener("browserFinished", () => {
    window.setTimeout(() => {
      if (!sawCallback && !processing) {
        devLog("browser closed without callback (treated as cancel)");
        emitSettled({ status: "cancelled" });
      }
    }, 400);
  });

  devLog("native OAuth listeners bound", { platform: Capacitor.getPlatform() });
}

// Apple on iOS uses the system sheet instead of a browser. It settles through
// the same OAUTH_SETTLED_EVENT so Login's loading/cancel/error handling is
// shared with every other provider.
async function startNativeAppleSheet() {
  devLog("start Apple system sheet");
  try {
    const result = await signInWithNativeApple();
    devLog(result.status === "cancelled" ? "Apple sheet cancelled" : "session established");
    emitSettled({ status: result.status });
  } catch (err) {
    devLog("Apple sign-in failed");
    emitSettled({
      status: "error",
      message: describeOAuthFailure({ code: err?.code || "", description: err?.message || "", provider: "apple" }),
    });
  }
}

// Facebook through the Facebook SDK (the Facebook app or the existing Facebook
// session, no password page). Returns false when the browser flow should run
// instead (e.g. Facebook kept the email back); otherwise it has settled.
async function startNativeFacebookLogin() {
  devLog("start Facebook native login");
  try {
    const result = await signInWithNativeFacebook();
    devLog(result.status === "cancelled" ? "Facebook login cancelled" : "session established");
    emitSettled({ status: result.status });
    return true;
  } catch (err) {
    if (shouldFallBackToWeb(err)) {
      devLog("Facebook native login unavailable, using the browser", { code: err?.code });
      emitOAuthReturning(false);
      return false;
    }
    devLog("Facebook native login failed");
    emitSettled({
      status: "error",
      message: describeOAuthFailure({ code: err?.code || "", description: err?.message || "", provider: "facebook" }),
    });
    return true;
  }
}

// Kick off a native sign-in: create the PKCE authorize URL (without letting
// supabase-js redirect the webview) and open it in the system browser.
export async function startNativeOAuth({ provider, intent = "signin" }) {
  sawCallback = false;
  activeProvider = provider;
  devLog("start sign-in", { provider, intent, platform: Capacitor.getPlatform() });

  if (provider === "apple" && canUseNativeAppleSignIn()) {
    await startNativeAppleSheet();
    return;
  }

  // iPhone: not through the Facebook SDK. Its page, with tracking allowed
  // (m.facebook.com) or not (limited.facebook.com), shows Meta's developer
  // notice "If you are not using Limited Login ..." (seen on both, 2026-12-22).
  // The browser sign-in below opens the same page as the website instead.
  const facebookSheet = provider === "facebook" && canUseFacebookSheet();

  if (provider === "facebook" && !facebookSheet && canUseNativeFacebookSignIn() && (await startNativeFacebookLogin())) {
    return;
  }

  // Google through kunthai.app, so the account chooser does not show the
  // Supabase address. Falls back to the Supabase flow when not configured.
  if (provider === "google" && googleDirectAvailable({ native: true })) {
    const url = await prepareGoogleDirectSignIn({
      native: true,
      prompt: providerQueryParams(provider, intent).prompt,
    });
    await Browser.open({ url });
    return;
  }

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo: NATIVE_AUTH_REDIRECT,
      skipBrowserRedirect: true,
      queryParams: providerQueryParams(provider, intent),
    },
  });

  if (error) throw error;
  if (!data?.url) throw new Error("Could not start sign-in. Please try again.");

  if (facebookSheet) {
    await startFacebookSheet(kunthaiSheetUrl(data.url));
    return;
  }

  await Browser.open({ url: data.url });
}

// Opens the Facebook sign-in sheet (iPhone) and handles where it ends. It
// shares Safari's Facebook login, for the one-tap "Continue as <name>". An app
// build without the sheet falls back to the in-app browser.
async function startFacebookSheet(url) {
  let callbackUrl = "";
  try {
    callbackUrl = await openFacebookSheet(url, NATIVE_AUTH_REDIRECT.split("://")[0]);
  } catch (err) {
    if (err?.code === "UNIMPLEMENTED") {
      await Browser.open({ url });
      return;
    }
    throw err;
  }
  if (!callbackUrl) {
    devLog("Facebook sheet closed (treated as cancel)");
    emitSettled({ status: "cancelled" });
    return;
  }
  // The browser sign-in can refuse a Facebook account that shares no email.
  // The SDK sign-in can still let that person in, so it is tried once.
  const { error, errorDescription } = parseCallback(callbackUrl);
  if (isMissingEmailFailure({ error, description: errorDescription }) && (await startNativeFacebookLogin())) return;

  await handleCallbackUrl(callbackUrl);
}

// Link an additional provider to the CURRENTLY signed-in KunThai user. Works on
// native (custom-scheme callback, reusing the same handler) and web (page
// redirect). Requires the user to already be authenticated.
export async function linkOAuthIdentity(provider) {
  if (isNativePlatform()) {
    sawCallback = false;
    activeProvider = provider;
    devLog("start link", { provider });

    // Google through kunthai.app, as for signing in.
    if (provider === "google" && googleDirectAvailable({ native: true })) {
      const { data: current } = await supabase.auth.getSession();
      const linkUserId = current?.session?.user?.id || "";
      if (!linkUserId) throw new Error("Could not start account linking. Please try again.");
      await Browser.open({ url: await prepareGoogleDirectSignIn({ native: true, linkUserId }) });
      return;
    }

    const { data, error } = await supabase.auth.linkIdentity({
      provider,
      options: {
        redirectTo: NATIVE_AUTH_REDIRECT,
        skipBrowserRedirect: true,
      },
    });

    if (error) throw error;
    if (!data?.url) throw new Error("Could not start account linking. Please try again.");

    await Browser.open({ url: data.url });
    return;
  }

  // Web: navigate to the provider; detectSessionInUrl completes the link on
  // return to the origin.
  const { error } = await supabase.auth.linkIdentity({
    provider,
    options: { redirectTo: window.location.origin },
  });
  if (error) throw error;
}
