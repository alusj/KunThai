// Native "Continue with Facebook" for the iOS and Android apps.
//
// The KunThaiFacebookLogin plugin (ios/App/App/FacebookLoginPlugin.swift,
// android/.../KunThaiFacebookLoginPlugin.java) uses the Facebook SDK, which
// signs in through the Facebook app or the person's existing Facebook session:
// one confirmation, no Facebook password page. The SDK returns
//   - an OIDC authentication token (iOS Limited Login, e.g. when the phone
//     does not allow tracking), which Supabase takes directly through
//     signInWithIdToken, and/or
//   - a classic access token (the Facebook app switch), which the
//     facebook-native-signin edge function checks with Facebook and turns into
//     a one-time token redeemed with verifyOtp.
//
// The web, and an older app build without the plugin, keep the browser OAuth
// flow. So does a failure here that the browser flow can fix (see
// shouldFallBackToWeb).

import { Capacitor, registerPlugin } from "@capacitor/core";

import supabase from "../lib/supabaseClient";
import { emitOAuthReturning } from "./oauthProgress";
import { sha256Hex } from "./appleNativeSignIn";
import { saveFacebookProfilePhoto } from "./facebookProfilePhoto";

const KunThaiFacebookLogin = registerPlugin("KunThaiFacebookLogin");

export function canUseNativeFacebookSignIn() {
  try {
    return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("KunThaiFacebookLogin");
  } catch {
    return false;
  }
}

// iPhone only: "Use another Facebook account". The SDK's page shares Safari's
// Facebook login, so it always offered the account logged in there; this opens
// the browser sign-in in a private sheet that shares no logins
// (FacebookLoginPlugin.swift, privateSignIn).
export function canUsePrivateFacebookSignIn() {
  try {
    return Capacitor.isNativePlatform()
      && Capacitor.getPlatform() === "ios"
      && Capacitor.isPluginAvailable("KunThaiFacebookLogin");
  } catch {
    return false;
  }
}

// Resolves with the address the private sheet ended on ("" when it was
// closed). An app build without the method rejects with UNIMPLEMENTED.
// shareLogins: the sheet keeps Safari's Facebook login (plain "Continue with
// Facebook" on an iPhone that does not allow tracking); an older build ignores
// it and opens the private sheet.
export async function openPrivateFacebookSignIn(url, callbackScheme, { shareLogins = false } = {}) {
  try {
    const result = await KunThaiFacebookLogin.privateSignIn({ url, callbackScheme, shareLogins });
    return String(result?.url || "");
  } catch (error) {
    if (error?.code === "cancelled") return "";
    throw error;
  }
}

function randomNonce(length = 32) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

class FacebookNativeError extends Error {
  constructor(message, code, { fallBackToWeb = false } = {}) {
    super(message);
    this.code = code;
    this.fallBackToWeb = fallBackToWeb;
  }
}

// Errors the browser sign-in can still fix: Facebook kept the email back (the
// web flow asks again with auth_type=rerequest), an account the one-time token
// cannot reach, or the SDK not being set up on this build.
export function shouldFallBackToWeb(error) {
  return Boolean(error?.fallBackToWeb);
}

async function signInWithAuthenticationToken(token, rawNonce) {
  const { data, error } = await supabase.auth.signInWithIdToken({ provider: "facebook", token, nonce: rawNonce });
  if (error) throw error;
  if (!data?.session) throw new Error("Session was not established after sign-in. Please try again.");
}

async function signInWithAccessToken(accessToken) {
  const { data, error } = await supabase.functions.invoke("facebook-native-signin", { body: { accessToken } });
  if (error) {
    let body = null;
    try {
      body = await error.context?.json?.();
    } catch {
      body = null;
    }
    const code = body?.code || "server_error";
    throw new FacebookNativeError(body?.message || "Facebook sign-in could not be completed. Please try again.", code, {
      fallBackToWeb: code === "facebook_no_email" || code === "account_without_email",
    });
  }
  if (!data?.tokenHash) throw new Error("Facebook sign-in could not be completed. Please try again.");

  const { data: verified, error: verifyError } = await supabase.auth.verifyOtp({
    token_hash: data.tokenHash,
    type: data.type || "magiclink",
  });
  if (verifyError) throw verifyError;
  if (!verified?.session) throw new Error("Session was not established after sign-in. Please try again.");
}

// Facebook remembers that the person approved KunThai and, from then on,
// signs them in without showing anything: no "Continue as <name>" screen, so
// they never see which Facebook account is being used (or get the chance to
// pick another). KunThai keeps its own session and never uses the Facebook
// one again, so once signed in it hands the approval back. The next
// "Continue with Facebook" then shows Facebook's confirm screen with the
// account's name. Best effort: a failure changes nothing, and a Limited Login
// token (iPhone, tracking off) cannot do this; that route shows Facebook's
// page each time anyway.
const FACEBOOK_GRAPH = "https://graph.facebook.com/v24.0";

async function forgetFacebookApproval(accessToken) {
  if (!accessToken || typeof fetch !== "function") return;
  try {
    await fetch(`${FACEBOOK_GRAPH}/me/permissions`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${accessToken}` },
      credentials: "omit",
    });
  } catch {
    // Offline or refused: the next sign-in is simply silent, as before.
  }
}

// Once signed in: keep a copy of the Facebook profile photo (Facebook's photo
// addresses expire), then hand the approval back. The photo comes first
// because it still needs the access token, which the hand-back ends. Neither
// holds up the sign-in.
function afterFacebookSignIn(accessToken) {
  void saveFacebookProfilePhoto({ accessToken }).finally(() => forgetFacebookApproval(accessToken));
}

// Resolves { status: "success" } or { status: "cancelled" }; throws on failure
// (error.fallBackToWeb marks the ones the browser flow should retry).
export async function signInWithNativeFacebook() {
  const rawNonce = randomNonce();
  const hashedNonce = await sha256Hex(rawNonce);

  let result;
  try {
    result = await KunThaiFacebookLogin.login({ nonce: hashedNonce, permissions: ["public_profile", "email"] });
  } catch (error) {
    if (error?.code === "cancelled") return { status: "cancelled" };
    if (error?.code === "in_progress") throw error;
    // SDK not configured on this build, Facebook app errors and the like: the
    // browser sign-in still works.
    throw new FacebookNativeError(error?.message || "Facebook sign-in failed.", error?.code || "failed", {
      fallBackToWeb: true,
    });
  }

  const authenticationToken = result?.authenticationToken || "";
  const accessToken = result?.accessToken || "";
  // An account was chosen: cover Login while the token becomes a session.
  if (authenticationToken || accessToken) emitOAuthReturning(true);

  if (authenticationToken) {
    try {
      await signInWithAuthenticationToken(authenticationToken, rawNonce);
      afterFacebookSignIn(accessToken);
      return { status: "success" };
    } catch (error) {
      // Supabase only accepts some Facebook OIDC tokens (iOS Limited Login);
      // a classic access token, when there is one, still works.
      if (!accessToken) throw error;
    }
  }

  if (accessToken) {
    await signInWithAccessToken(accessToken);
    afterFacebookSignIn(accessToken);
    return { status: "success" };
  }

  throw new FacebookNativeError("Facebook did not return a sign-in token.", "no_token", { fallBackToWeb: true });
}
