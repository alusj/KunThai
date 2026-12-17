// After "Continue with Facebook", keeps a copy of the Facebook profile photo
// in KunThai's storage (supabase/functions/save-facebook-photo).
//
// Facebook's photo addresses expire, so a profile that pointed at one would
// lose its picture after a while. The function replaces that address with
// KunThai's own copy, and only when the person has not picked a photo of
// their own. Best effort throughout: a failure leaves the account as it was
// and never gets in the way of signing in.

import supabase from "../lib/supabaseClient";
import { lastSignInProvider } from "./facebookPhotoUrl";

let inFlight = null;

// Resolves with the function's status ("saved", "kept_own_photo", ...) or ""
// when it could not run. Pass the Facebook access token from the sign-in when
// there is one: it gets a larger, fresh photo straight from Facebook.
export function saveFacebookProfilePhoto({ accessToken = "" } = {}) {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      const { data, error } = await supabase.functions.invoke("save-facebook-photo", {
        body: accessToken ? { accessToken } : {},
      });
      if (error) return "";
      // Load the new photo address into this session's account details.
      if (data?.status === "saved") await supabase.auth.refreshSession().catch(() => null);
      return String(data?.status || "");
    } catch {
      return "";
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

// The browser sign-in (web, and the app when the Facebook SDK is not used)
// comes back with Facebook's access token on the new session. Saved once per
// sign-in, while that token is still at hand.
let installed = false;
export function installFacebookProfilePhotoSync() {
  if (installed || typeof window === "undefined" || !supabase?.auth?.onAuthStateChange) return;
  installed = true;
  supabase.auth.onAuthStateChange((event, session) => {
    if (event !== "SIGNED_IN" || !session?.provider_token) return;
    if (lastSignInProvider(session.user) !== "facebook") return;
    const accessToken = session.provider_token;
    // Leave the auth callback first: supabase-js holds its lock while it runs.
    setTimeout(() => {
      void saveFacebookProfilePhoto({ accessToken });
    }, 0);
  });
}
