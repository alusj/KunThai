import supabase from "../lib/supabaseClient";
import { markStartupOffline, startupLooksOffline } from "./startupConnection";
import { isMissingColumn, isMissingTable } from "./explore/errors";
import { readStoredProfile, writeStoredProfile } from "./explore/profileStorage";
import { normalizeSocialLinks } from "./explore/socialLinks";
import { getActiveCountryProfile, restoreAccountCountryContext, storeCountryContext } from "../../data/globalCountryProfiles";
import { consumeOAuthFlow } from "./sessionService";
import { hasUsableReturningProfile } from "./returningProfileRules";
import { NAME_PREFILL_PROVIDERS, providerNameParts } from "./providerNames";
import { isFacebookPhotoUrl } from "./facebookPhotoUrl";
import { getStoredVisibilityInviteCode } from "./visibilityCreditService";
import {
  clearPendingOnboardingDone,
  isSignedOutError,
  onboardingDoneMetadata,
  readPendingOnboardingDone,
  writePendingOnboardingDone,
} from "./onboardingDone";
import {
  checkKunThaiIdentityAvailability,
  EMAIL_ALREADY_LINKED_CODE,
  EMAIL_ALREADY_LINKED_MESSAGE,
  normalizeEmailForIdentity,
  normalizePhoneForIdentity,
  PHONE_ALREADY_LINKED_CODE,
  PHONE_ALREADY_LINKED_MESSAGE,
} from "./accountIdentityService";

const DEFAULT_NAV = "explore";
function withTimeout(promise, message = "Request timed out. Please try again.", ms = 12000) {
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      window.setTimeout(() => reject(new Error(message)), ms);
    }),
  ]);
}
function normalizeArray(value) {
  return Array.isArray(value) ? value.filter(Boolean) : [];
}

// The number the person verified at sign-up (Supabase keeps it as digits).
function verifiedAuthPhone(user) {
  const digits = String(user?.phone || "").replace(/\D/g, "");
  return digits ? `+${digits}` : "";
}

export function buildProfileFromUser(user) {
  const metadata = user?.user_metadata ?? {};
  // An account created by the native Facebook sign-in is stored by the
  // sign-in service as an "email" account; its metadata says where it came from.
  const provider = metadata.signed_in_with === "facebook_native"
    ? "facebook"
    : user?.app_metadata?.provider ?? "email";
  const providerName =
    provider === "google"
      ? "Google"
      : provider === "apple"
        ? "Apple"
      : provider === "facebook"
        ? "Facebook"
        : provider === "email"
          ? "Email"
          : provider === "phone"
            ? "Phone"
            : provider;

  const countryProfile = getActiveCountryProfile(metadata.country_code || metadata.country);
  // Name from Apple/Google/Facebook, offered as an editable onboarding
  // pre-fill only. Never stored as the person's own first/last name here.
  const providerSuppliedName = NAME_PREFILL_PROVIDERS.includes(provider)
    ? providerNameParts(metadata)
    : { firstName: "", lastName: "" };
  const profile = {
    // The account the profile belongs to (onboarding's last screen keeps its
    // choices on the phone under it when the server can't be reached).
    userId: user?.id || "",
    firstName: metadata.first_name ?? "",
    middleName: metadata.middle_name ?? "",
    lastName: metadata.last_name ?? "",
    providerFirstName: providerSuppliedName.firstName,
    providerLastName: providerSuppliedName.lastName,
    displayName: metadata.display_name ?? metadata.full_name ?? "",
    dateOfBirth: metadata.date_of_birth ?? "",
    username: metadata.username ?? "",
    city: metadata.city ?? "",
    country: metadata.country || countryProfile.name,
    countryCode: metadata.country_code || countryProfile.iso2,
    // False when country/countryCode above are only the device default (e.g. a
    // new Google/Facebook account): onboarding then asks instead of guessing.
    countryConfirmed: Boolean(metadata.country_code || metadata.country),
    currency: metadata.currency || countryProfile.currency.code,
    address: metadata.address ?? "",
    email: metadata.contact_email ?? user?.email ?? "",
    // Older phone-auth accounts can have an empty metadata phone even though
    // Supabase Auth still has the original verified number on user.phone,
    // which it stores without the "+" the phone field needs.
    phone: metadata.phone_number || verifiedAuthPhone(user),
    verifiedPhone: verifiedAuthPhone(user),
    avatarUrl: metadata.avatar_url ?? metadata.picture ?? "",
    bio: metadata.bio ?? "",
    socialLinks: normalizeSocialLinks(metadata.social_links),
    provider,
    providerName,
    accountType: metadata.account_type || "both",
    interests: normalizeArray(metadata.interests),
    primarySurface: metadata.primary_surface ?? DEFAULT_NAV,
    onboardingComplete: Boolean(metadata.onboarding_complete),
    onboardingStep: Number(metadata.onboarding_step ?? 1),
  };
  if (profile.country) restoreAccountCountryContext(profile.country);
  return profile;
}

async function finalizeOAuthRegistration(user) {
  const flow = consumeOAuthFlow();
  if (!flow) return user;

  const createdAt = Date.parse(user?.created_at || "");
  const metadata = user.user_metadata || {};
  // An account made by the native Facebook sign-in is stored as an "email"
  // account and arrives already marked "onboarding not done" by the server
  // (facebook-native-signin), without the registration details set below.
  // Without this it was never finalized: with no onboarding state saved, a
  // restart took its automatic Explore profile for a returning member's and
  // opened the app as if registration had been finished.
  const nativeFacebook = metadata.signed_in_with === "facebook_native";
  const provider = nativeFacebook ? "facebook" : user?.app_metadata?.provider || "";
  const serverMarkedOnly = nativeFacebook && metadata.onboarding_complete === false && !metadata.registration_method;
  const hasOnboardingMetadata = !serverMarkedOnly && (
    Object.prototype.hasOwnProperty.call(metadata, "onboarding_complete")
    || Object.prototype.hasOwnProperty.call(metadata, "onboarding_step")
  );
  const firstProviderRegistration = ["google", "apple", "facebook"].includes(flow.provider)
    && provider === flow.provider
    && Number.isFinite(createdAt)
    && Date.now() - createdAt < 10 * 60 * 1000
    && !hasOnboardingMetadata;

  if (!firstProviderRegistration) return user;

  // OAuth providers can create an account from either the Sign up or Sign in
  // button. Persist the referral in auth metadata so verification/onboarding
  // can finish on another tab or device without losing the inviter.
  const inviteCode = metadata.visibility_invite_code || getStoredVisibilityInviteCode();
  const { data, error } = await supabase.auth.updateUser({
    data: {
      account_type: metadata.account_type || "both",
      primary_surface: metadata.primary_surface || DEFAULT_NAV,
      onboarding_complete: false,
      onboarding_step: Number(metadata.onboarding_step) || 1,
      registration_method: flow.provider,
      email_verified_by_provider: Boolean(user.email_confirmed_at),
      ...(inviteCode ? { visibility_invite_code: inviteCode } : {}),
    },
  });

  if (error) {
    console.warn("[KunThai onboarding] Unable to finalize OAuth registration metadata.", error);
    return user;
  }

  return data?.user || user;
}

const NEW_ACCOUNT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export function isUnfinishedNewAccount(user, now = Date.now()) {
  if (user?.user_metadata?.onboarding_complete !== false) return false;
  const createdAt = Date.parse(user?.created_at || "");
  return Number.isFinite(createdAt) && now - createdAt < NEW_ACCOUNT_WINDOW_MS;
}

function hasExplicitOnboardingState(user) {
  const metadata = user?.user_metadata ?? {};
  return Object.prototype.hasOwnProperty.call(metadata, "onboarding_complete") ||
    Object.prototype.hasOwnProperty.call(metadata, "onboarding_step");
}

function mergeExploreProfile(authProfile, row) {
  if (!row) return authProfile;

  return {
    ...authProfile,
    displayName: row.display_name || authProfile.displayName,
    username: row.username || authProfile.username,
    email: row.contact_email || authProfile.email,
    address: row.address || authProfile.address,
    avatarUrl: row.avatar_url || authProfile.avatarUrl,
    bio: row.bio || authProfile.bio,
    socialLinks: normalizeSocialLinks(row.social_links || authProfile.socialLinks),
    accountType: row.account_type || authProfile.accountType,
  };
}

function mergeMarketplaceProfile(authProfile, row) {
  if (!row) return authProfile;

  return {
    ...authProfile,
    displayName: authProfile.displayName || row.business_name || "UrMall seller",
    email: row.email || authProfile.email,
    phone: row.phone || authProfile.phone,
    city: row.city || authProfile.city,
    country: row.country || authProfile.country,
    address: row.address || authProfile.address,
    avatarUrl: row.logo_url || authProfile.avatarUrl,
    bio: row.description || authProfile.bio,
    accountType: "business",
    primarySurface: "marketplace",
  };
}

function mergeTransportOperatorProfile(authProfile, row) {
  if (!row) return authProfile;

  return {
    ...authProfile,
    displayName: row.full_name || authProfile.displayName || "Transport operator",
    phone: row.phone || authProfile.phone,
    city: row.city || authProfile.city,
    accountType: "operator",
    primarySurface: "transport",
  };
}

async function fetchStoredExploreProfile(userId) {
  if (!userId) return null;

  const { data, error } = await supabase
    .from("explore_profiles")
    .select("user_id, display_name, username, contact_email, address, avatar_url, bio, social_links, account_type")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    if (isMissingTable(error)) return null;
    throw error;
  }

  return data || null;
}

async function fetchStoredMarketplaceBusiness(userId) {
  if (!userId) return null;

  const { data, error } = await supabase
    .from("marketplace_businesses")
    .select("id, business_name, description, country, city, address, phone, email, logo_url, updated_at, created_at")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    if (isMissingTable(error)) return null;
    throw error;
  }

  return data || null;
}

async function fetchStoredTransportOperator(userId) {
  if (!userId) return null;

  const { data, error } = await supabase
    .from("transport_operators")
    .select("id, full_name, phone, city, profile_completed_at, updated_at, created_at")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    if (isMissingTable(error)) return null;
    throw error;
  }

  return data || null;
}

async function syncReturningOnboardingMetadata(profile) {
  const { error } = await supabase.auth.updateUser({
    data: {
      display_name: profile.displayName,
      full_name: profile.displayName,
      username: profile.username,
      contact_email: profile.email,
      address: profile.address,
      avatar_url: profile.avatarUrl,
      bio: profile.bio,
      social_links: normalizeSocialLinks(profile.socialLinks),
      account_type: profile.accountType || "both",
      primary_surface: profile.primarySurface || DEFAULT_NAV,
      onboarding_complete: true,
      onboarding_step: 4,
    },
  });

  if (error) {
    console.warn("[KunThai onboarding] Unable to sync returning profile metadata.", error);
  }
}

async function readReturningProfiles(userId) {
  const [exploreProfile, marketplaceBusiness, transportOperator] = await Promise.all([
    fetchStoredExploreProfile(userId).catch((error) => {
      console.warn("[KunThai onboarding] Unable to read stored Explore profile.", error);
      return null;
    }),
    fetchStoredMarketplaceBusiness(userId).catch((error) => {
      console.warn("[KunThai onboarding] Unable to read stored UrMall profile.", error);
      return null;
    }),
    fetchStoredTransportOperator(userId).catch((error) => {
      console.warn("[KunThai onboarding] Unable to read stored transport profile.", error);
      return null;
    }),
  ]);

  return { exploreProfile, marketplaceBusiness, transportOperator };
}

function chooseReturningProfile(authProfile, records) {
  const exploreProfile = hasUsableReturningProfile(records.exploreProfile)
    ? {
        ...mergeExploreProfile(authProfile, records.exploreProfile),
        primarySurface: authProfile.primarySurface || DEFAULT_NAV,
      }
    : null;
  const marketplaceProfile = hasUsableReturningProfile(records.marketplaceBusiness)
    ? mergeMarketplaceProfile(authProfile, records.marketplaceBusiness)
    : null;
  const transportProfile = hasUsableReturningProfile(records.transportOperator)
    ? mergeTransportOperatorProfile(authProfile, records.transportOperator)
    : null;

  if (authProfile.primarySurface === "transport" && transportProfile) return transportProfile;
  if (authProfile.primarySurface === "marketplace" && marketplaceProfile) return marketplaceProfile;
  if (authProfile.primarySurface === "explore" && exploreProfile) return exploreProfile;

  return exploreProfile || transportProfile || marketplaceProfile || null;
}

// With a saved session already on the device, a weak connection must not hold
// the app on its startup skeleton: past this wait the saved session is used,
// exactly as when the device is offline.
const SAVED_SESSION_USER_WAIT_MS = 2500;

function fetchAuthUser(hasSavedUser) {
  const request = supabase.auth.getUser();
  if (!hasSavedUser) return request;

  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      markStartupOffline();
      reject(new Error("Account check timed out"));
    }, startupLooksOffline() ? 0 : SAVED_SESSION_USER_WAIT_MS);
  });
  return Promise.race([request, timeout]).finally(() => clearTimeout(timeoutId));
}

export async function getOnboardingProfile(sessionUser = null) {
  let user = sessionUser;

  try {
    const { data, error } = await fetchAuthUser(Boolean(sessionUser));
    if (error) throw error;
    user = data?.user || user;
  } catch (error) {
    if (!user) throw error;
  }

  if (!user) {
    return null;
  }

  user = await finalizeOAuthRegistration(user);

  const authProfile = buildProfileFromUser(user);
  if (authProfile.onboardingComplete) {
    clearPendingOnboardingDone(user.id);
    return authProfile;
  }

  // Finished onboarding on this phone while the server couldn't be reached:
  // the person is in. The choices are saved as soon as it can be.
  const pendingDone = readPendingOnboardingDone(user.id);
  if (pendingDone) {
    watchPendingOnboardingDone(user.id);
    return {
      ...authProfile,
      interests: pendingDone.interests,
      primarySurface: pendingDone.primary_surface,
      onboardingComplete: true,
      onboardingStep: 4,
    };
  }

  // A recently created account that is explicitly marked "onboarding not
  // done" is a new registration, never a returning member: it resumes
  // onboarding where it stopped. The checks below are for older accounts
  // from before onboarding state was saved. (A new Facebook account that
  // closed the app mid-onboarding was matched by them on the next start and
  // opened as if it had finished registering.)
  if (isUnfinishedNewAccount(user)) {
    return authProfile;
  }

  // A locally rendered profile is a strong continuity signal for an existing
  // account. Consult it before the legacy cross-dashboard lookup so a slow
  // network cannot briefly route a returning user into account creation.
  const cachedProfile = readStoredProfile(user.id);
  if (hasUsableReturningProfile(cachedProfile)) {
    return {
      ...authProfile,
      ...cachedProfile,
      onboardingComplete: true,
      onboardingStep: 4,
    };
  }

  const returningRecords = await readReturningProfiles(user.id);
  const matchedReturningProfile = chooseReturningProfile(authProfile, returningRecords);

  if (matchedReturningProfile) {
    const returningProfile = {
      ...matchedReturningProfile,
      onboardingComplete: true,
      onboardingStep: 4,
    };
    writeStoredProfile(user.id, {
      userId: user.id,
      displayName: returningProfile.displayName,
      username: returningProfile.username,
      email: returningProfile.email,
      address: returningProfile.address,
      accountType: returningProfile.accountType,
      avatarUrl: returningProfile.avatarUrl,
      bio: returningProfile.bio,
      socialLinks: returningProfile.socialLinks,
    });
    syncReturningOnboardingMetadata(returningProfile);
    return returningProfile;
  }

  if (hasExplicitOnboardingState(user)) {
    return authProfile;
  }

  return authProfile;
}

// Onboarding opens with the photo Facebook's sign-in handed over, an address
// that expires. Meanwhile KunThai may have saved its own copy of that photo
// (facebookProfilePhoto.js); saving the form keeps the copy rather than
// putting the expiring address back.
function keepSavedFacebookPhoto(nextAvatar, currentAvatar) {
  const next = nextAvatar ?? currentAvatar;
  if (isFacebookPhotoUrl(next) && currentAvatar && !isFacebookPhotoUrl(currentAvatar)) return currentAvatar;
  return next;
}

export async function updateOnboardingProfile(patch) {
 const {
  data: { user },
  error: userError,
} = await withTimeout(
  supabase.auth.getUser(),
  "KunThai could not read your active login session. Please refresh and sign in again.",
  12000
);

  if (userError) {
    throw userError;
  }

  if (!user) {
    throw new Error("No active session.");
  }

  const current = buildProfileFromUser(user);
  const requestedEmail = normalizeEmailForIdentity(patch.email ?? current.email);
  const currentEmail = normalizeEmailForIdentity(current.email);
  const requestedCountry = patch.country ?? current.country;
  const requestedCountryProfile = getActiveCountryProfile(patch.countryCode || requestedCountry);
  const requestedPhone = normalizePhoneForIdentity(patch.phone ?? current.phone, requestedCountry);
  const currentPhone = normalizePhoneForIdentity(current.phone, requestedCountry);

  const emailChanged = requestedEmail && requestedEmail !== currentEmail;
  const phoneChanged = requestedPhone && requestedPhone !== currentPhone;

  if (emailChanged || phoneChanged) {
    await checkKunThaiIdentityAvailability({
      email: emailChanged ? requestedEmail : "",
      phone: phoneChanged ? requestedPhone : "",
      country: requestedCountry,
    });
  }

  const nextData = {
    first_name: patch.firstName ?? current.firstName,
    middle_name: patch.middleName ?? current.middleName,
    last_name: patch.lastName ?? current.lastName,
    display_name: patch.displayName ?? current.displayName,
    full_name: patch.displayName ?? current.displayName,
    date_of_birth: patch.dateOfBirth ?? current.dateOfBirth,
    username: patch.username ?? current.username,
    city: patch.city ?? current.city,
    country: patch.country ?? current.country,
    country_code: requestedCountryProfile.iso2,
    currency: requestedCountryProfile.currency.code,
    address: patch.address ?? current.address,
    contact_email: requestedEmail,
    phone_number: requestedPhone,
    avatar_url: keepSavedFacebookPhoto(patch.avatarUrl, current.avatarUrl),
    bio: patch.bio ?? current.bio,
    social_links: normalizeSocialLinks(patch.socialLinks ?? current.socialLinks),
    account_type: patch.accountType ?? current.accountType,
    interests: patch.interests ?? current.interests,
    primary_surface: patch.primarySurface ?? current.primarySurface,
    onboarding_complete: patch.onboardingComplete ?? current.onboardingComplete,
    onboarding_step: patch.onboardingStep ?? current.onboardingStep,
  };

  const authUpdate = { data: nextData };

  if (emailChanged) {
    authUpdate.email = requestedEmail;
  }

  const { data, error } = await withTimeout(
  supabase.auth.updateUser(authUpdate),
  "KunThai could not save your auth profile. Please refresh and try again.",
  12000
);

  if (error) {
    // An email already held by another Auth user (race past the preflight).
    if (emailChanged && (error.code === "email_exists" || /already (been )?registered|already exists/i.test(error.message || ""))) {
      const conflictError = new Error(EMAIL_ALREADY_LINKED_MESSAGE);
      conflictError.code = EMAIL_ALREADY_LINKED_CODE;
      throw conflictError;
    }
    // The kunthai_account_identities trigger rejects duplicate phone/email with a
    // unique_violation, which GoTrue surfaces as a generic 500 "Error updating user".
    if (emailChanged && !phoneChanged && /error updating user/i.test(error.message || "")) {
      const conflictError = new Error(EMAIL_ALREADY_LINKED_MESSAGE);
      conflictError.code = EMAIL_ALREADY_LINKED_CODE;
      throw conflictError;
    }
    if (requestedPhone && /error updating user/i.test(error.message || "")) {
      const conflictError = new Error(PHONE_ALREADY_LINKED_MESSAGE);
      conflictError.code = PHONE_ALREADY_LINKED_CODE;
      throw conflictError;
    }
    throw error;
  }

  const profile = buildProfileFromUser(data.user);
  writeStoredProfile(user.id, {
    userId: user.id,
    displayName: profile.displayName,
    username: profile.username,
    email: profile.email,
    phone: profile.phone,
    dateOfBirth: profile.dateOfBirth,
    address: profile.address,
    accountType: profile.accountType,
    avatarUrl: profile.avatarUrl,
    bio: profile.bio,
    socialLinks: profile.socialLinks,
  });

  const exploreProfilePayload = {
    user_id: user.id,
    display_name: profile.displayName,
    username: profile.username,
    contact_email: profile.email,
    address: profile.address,
    avatar_url: profile.avatarUrl,
    bio: profile.bio || "",
    social_links: normalizeSocialLinks(profile.socialLinks),
    account_type: profile.accountType || "both",
    updated_at: new Date().toISOString(),
  };

  let { error: profileError } = await withTimeout(
  supabase.from("explore_profiles").upsert(exploreProfilePayload, { onConflict: "user_id" }),
  "KunThai could not save your Explore profile. Please check Supabase RLS/table policy.",
  12000
);

  let nextExploreProfilePayload = exploreProfilePayload;

  for (let attempt = 0; profileError && attempt < 3; attempt += 1) {
    const missingOptionalColumn = ["social_links", "contact_email", "address"].find((column) => isMissingColumn(profileError, column));
    if (!missingOptionalColumn) {
      break;
    }

    const { [missingOptionalColumn]: _removed, ...fallbackPayload } = nextExploreProfilePayload;
    nextExploreProfilePayload = fallbackPayload;
    const fallback = await supabase.from("explore_profiles").upsert(nextExploreProfilePayload, { onConflict: "user_id" });
    profileError = fallback.error;
  }

  if (profileError && !isMissingTable(profileError)) {
    throw profileError;
  }

  return profile;
}

export const ACCOUNT_COUNTRY_CHANGED_EVENT = "kunthai-account-country-changed";

// Settings > Country / Region. Writes only the country keys (auth metadata is
// merged), unlike updateOnboardingProfile, which re-normalizes the saved phone
// number under the requested country.
export async function saveAccountCountry(value) {
  const profile = getActiveCountryProfile(value);
  if (!profile?.iso2) throw new Error("Choose a country.");

  const { data, error } = await withTimeout(
    supabase.auth.updateUser({
      data: { country: profile.name, country_code: profile.iso2, currency: profile.currency.code },
    }),
    "KunThai could not save your country. Please try again.",
    12000,
  );
  if (error) throw error;

  const savedProfile = data?.user ? buildProfileFromUser(data.user) : null;
  // After buildProfileFromUser: a country saved on purpose always wins here,
  // even while the phone is in another country.
  storeCountryContext(profile.iso2);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(ACCOUNT_COUNTRY_CHANGED_EVENT, { detail: { iso2: profile.iso2 } }));
    // UrMall keeps per-session catalogues; drop them so the new market loads.
    window.dispatchEvent(new CustomEvent("kunthai-urmall-retention-updated"));
  }
  return savedProfile;
}

// Onboarding's last screen: saves only its choices (what the person cares
// about, which part opens first) and the "done" mark. The identity screen
// before it already saved the account, so nothing is checked twice. Throws
// only when the sign-in is gone; any other failure keeps the choices on this
// phone, lets the person in ({ synced: false }) and saves them later.
export async function finishOnboarding(userId, choices) {
  const metadata = onboardingDoneMetadata(choices);
  try {
    const { data, error } = await withTimeout(
      supabase.auth.updateUser({ data: metadata }),
      "KunThai could not reach the server. Please try again.",
      12000,
    );
    if (error) throw error;
    clearPendingOnboardingDone(userId);
    return { profile: data?.user ? buildProfileFromUser(data.user) : null, synced: true };
  } catch (error) {
    if (!userId || isSignedOutError(error)) throw error;
    writePendingOnboardingDone(userId, metadata);
    watchPendingOnboardingDone(userId);
    return { profile: null, synced: false };
  }
}

const PENDING_DONE_FIRST_TRY_MS = 3000;
const PENDING_DONE_MAX_WAIT_MS = 5 * 60 * 1000;
let pendingDoneWatch = null;

// Saves the choices waiting on this phone, only into the account they belong
// to (never into another account signed in on the same phone since).
async function syncPendingOnboardingDone(userId) {
  const metadata = readPendingOnboardingDone(userId);
  if (!metadata) return "done";
  const { data: sessionData } = await supabase.auth.getSession();
  if (sessionData?.session?.user?.id !== userId) return "other-account";
  const { error } = await supabase.auth.updateUser({ data: metadata });
  if (error) throw error;
  clearPendingOnboardingDone(userId);
  return "done";
}

// Retries soon, then less often (up to every 5 minutes), and at once when the
// phone comes back online. Stops once saved, signed out or switched account.
function watchPendingOnboardingDone(userId) {
  if (typeof window === "undefined" || !userId) return;
  if (pendingDoneWatch?.userId === userId) return;
  pendingDoneWatch?.stop();

  let attempt = 0;
  let timer = 0;
  const watch = { userId };
  const stop = () => {
    window.clearTimeout(timer);
    window.removeEventListener("online", tryNow);
    if (pendingDoneWatch === watch) pendingDoneWatch = null;
  };
  function tryNow() {
    window.clearTimeout(timer);
    syncPendingOnboardingDone(userId)
      .then(stop)
      .catch((error) => {
        if (isSignedOutError(error)) {
          stop();
          return;
        }
        attempt += 1;
        timer = window.setTimeout(tryNow, Math.min(PENDING_DONE_MAX_WAIT_MS, 15000 * 2 ** Math.min(attempt, 5)));
      });
  }
  watch.stop = stop;
  pendingDoneWatch = watch;
  window.addEventListener("online", tryNow);
  timer = window.setTimeout(tryNow, PENDING_DONE_FIRST_TRY_MS);
}
