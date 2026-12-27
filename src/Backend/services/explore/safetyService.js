import supabase from "../../lib/supabaseClient";
import { CONTENT_MODERATION_ENABLED } from "../../../config/contentModeration";
import { guardGuestAction } from "../guestModeService";
import { isMissingTable } from "./errors";
import { PROFILE_IDENTITY_TYPE, SPACE_IDENTITY_TYPE, getIdentityKey, normalizeIdentityTarget } from "./identityService";
import {
  getBlockedIdentityStorageKeys,
  normalizeBlockedIdentityValues,
} from "./safetyIdentityUtils.js";
import { apiUrl } from "../../lib/apiUrl.js";
import { claimExploreAccountCache, hasOwnedCacheValue } from "./accountCache.js";

export { normalizeBlockedIdentityValues } from "./safetyIdentityUtils.js";

const BLOCKED_USERS_KEY = "explore-blocked-users";
const PRIVACY_SETTINGS_KEY = "explore-privacy-settings";
const PRIVACY_TABLE = "explore_user_privacy_settings";
const ACTION_LIMIT_KEY = "explore-safety-actions";
export const PRIVACY_SETTINGS_EVENT = "kuntai-explore-privacy-settings-updated";

const DEFAULT_PRIVACY_SETTINGS = {
  defaultPostPrivacy: "public",
  // "everyone" | "followers" (shown as Connections) | "none". An account that
  // never chose keeps an open inbox where strangers arrive as requests; the
  // server applies the same default (migration 20261009100000).
  allowMessages: "everyone",
  showActivity: true,
  allowMentions: true,
  filterSensitiveContent: true,
};

function addBlockedIdentity(identity) {
  const normalized = normalizeIdentityTarget(identity);
  if (!normalized.key) return readBlockedUsers();
  const next = readBlockedUsers();
  next.add(normalized.key);
  if (normalized.type === PROFILE_IDENTITY_TYPE && normalized.id) {
    next.add(normalized.id);
  }
  writeBlockedUsers(next);
  return next;
}

function readArray(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function writeArray(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

async function getCurrentUserId() {
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return user?.id || "";
}

export function readBlockedUsers() {
  return new Set(readArray(BLOCKED_USERS_KEY));
}

export function writeBlockedUsers(value) {
  writeArray(BLOCKED_USERS_KEY, Array.from(value));
}

export async function fetchBlockedUsers() {
  const userId = await getCurrentUserId();
  if (!userId) return readBlockedUsers();
  claimExploreAccountCache(userId);

  const { data, error } = await supabase
    .from("explore_user_blocks")
    .select("blocked_id")
    .eq("blocker_id", userId);

  if (error) {
    if (isMissingTable(error)) return readBlockedUsers();
    throw error;
  }

  const next = new Set((data || []).map((row) => row.blocked_id).filter(Boolean));
  writeBlockedUsers(next);
  return next;
}

export function blockUserLocally(userId) {
  if (!userId) return readBlockedUsers();
  const next = readBlockedUsers();
  next.add(userId);
  writeBlockedUsers(next);
  return next;
}

export function unblockUserLocally(userId) {
  const next = readBlockedUsers();
  getBlockedIdentityStorageKeys(userId).forEach((key) => next.delete(key));
  writeBlockedUsers(next);
  return next;
}

export async function fetchBlockedAccountSummaries(values = []) {
  const identities = normalizeBlockedIdentityValues(values);
  const profileIds = identities.filter((identity) => identity.type === PROFILE_IDENTITY_TYPE).map((identity) => identity.id);
  const spaceIds = identities.filter((identity) => identity.type === SPACE_IDENTITY_TYPE).map((identity) => identity.id);

  const [profileResult, spaceResult] = await Promise.all([
    profileIds.length
      ? supabase.from("explore_profiles").select("user_id, display_name, username, avatar_url, account_type").in("user_id", profileIds)
      : Promise.resolve({ data: [], error: null }),
    spaceIds.length
      ? supabase.from("explore_spaces").select("id, name, slug, avatar_url, category").in("id", spaceIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const profiles = new Map((profileResult.error ? [] : profileResult.data || []).map((profile) => [profile.user_id, profile]));
  const spaces = new Map((spaceResult.error ? [] : spaceResult.data || []).map((space) => [space.id, space]));

  return identities.map((identity) => {
    if (identity.type === SPACE_IDENTITY_TYPE) {
      const space = spaces.get(identity.id);
      return {
        ...identity,
        name: space?.name || "Unavailable Space",
        username: space?.slug ? `@${space.slug}` : "Space",
        avatarUrl: space?.avatar_url || "",
        accountType: space?.category || "Space",
        unavailable: !space,
      };
    }

    const profile = profiles.get(identity.id);
    return {
      ...identity,
      name: profile?.display_name || (profile?.username ? `@${profile.username}` : "Deleted or unavailable account"),
      username: profile?.username ? `@${profile.username}` : profile ? "Explore account" : "Account unavailable",
      avatarUrl: profile?.avatar_url || "",
      accountType: profile?.account_type || "Personal account",
      unavailable: !profile,
    };
  });
}

export async function blockExploreUser(targetUserId, reason = "blocked from Explore") {
  if (guardGuestAction("block", "user")) return readBlockedUsers();
  const userId = await getCurrentUserId();
  const next = blockUserLocally(targetUserId);

  if (!userId || !targetUserId || userId === targetUserId) {
    return next;
  }

  const { error } = await supabase.from("explore_user_blocks").upsert(
    {
      blocker_id: userId,
      blocked_id: targetUserId,
      reason,
    },
    { onConflict: "blocker_id,blocked_id" },
  );

  if (error && !isMissingTable(error)) {
    throw error;
  }

  return next;
}

export async function blockExploreIdentity(target, reason = "blocked from Explore") {
  const identity = normalizeIdentityTarget(target);
  if (identity.type === PROFILE_IDENTITY_TYPE) {
    return blockExploreUser(identity.id, reason);
  }

  if (guardGuestAction("block", "space")) return readBlockedUsers();
  const userId = await getCurrentUserId();
  const next = addBlockedIdentity(identity);

  if (!userId || !identity.id || identity.type !== SPACE_IDENTITY_TYPE) {
    return next;
  }

  const { error } = await supabase.from("explore_identity_blocks").upsert(
    {
      blocker_user_id: userId,
      target_type: SPACE_IDENTITY_TYPE,
      target_space_id: identity.id,
      reason,
    },
    { onConflict: "blocker_user_id,target_type,target_space_id", ignoreDuplicates: true },
  );

  if (error && !isMissingTable(error)) {
    throw error;
  }

  return next;
}

export async function unblockExploreUser(targetUserId) {
  const userId = await getCurrentUserId();
  const next = unblockUserLocally(targetUserId);

  if (!userId || !targetUserId) {
    return next;
  }

  const { error } = await supabase
    .from("explore_user_blocks")
    .delete()
    .eq("blocker_id", userId)
    .eq("blocked_id", targetUserId);

  if (error && !isMissingTable(error)) {
    throw error;
  }

  return next;
}

export async function reportExploreProfile(targetUserId, reason = "Profile reported from Explore") {
  if (guardGuestAction("report", "profile")) return { alreadyReported: false };
  const reporterId = await getCurrentUserId();
  if (!reporterId) throw new Error("Sign in to report this profile.");
  if (!targetUserId || reporterId === targetUserId) throw new Error("This profile cannot be reported.");

  const { error } = await supabase.from("explore_profile_reports").insert({
    reported_user_id: targetUserId,
    reporter_id: reporterId,
    reason: String(reason || "Profile reported from Explore").trim().slice(0, 500),
    status: "open",
  });

  if (error?.code === "23505") return { alreadyReported: true };
  if (error) throw error;
  return { alreadyReported: false };
}

export async function reportExploreSpace(targetSpaceId, reason = "Space reported from Explore") {
  if (guardGuestAction("report", "space")) return { alreadyReported: false };
  const reporterId = await getCurrentUserId();
  if (!reporterId) throw new Error("Sign in to report this Space.");
  if (!targetSpaceId) throw new Error("This Space cannot be reported.");

  const { data: space, error: spaceError } = await supabase
    .from("explore_spaces")
    .select("id, owner_user_id")
    .eq("id", targetSpaceId)
    .maybeSingle();

  if (spaceError) {
    if (isMissingTable(spaceError)) throw new Error("Spaces need the latest KunThai database update.");
    throw spaceError;
  }

  if (!space?.id) throw new Error("This Space could not be found.");
  if (space.owner_user_id === reporterId) throw new Error("You cannot report your own Space.");

  const { error } = await supabase.from("explore_space_reports").insert({
    space_id: targetSpaceId,
    reporter_user_id: reporterId,
    reason: String(reason || "Space reported from Explore").trim().slice(0, 500),
    status: "open",
  });

  if (error?.code === "23505") return { alreadyReported: true };
  if (error) {
    if (isMissingTable(error)) throw new Error("Spaces need the latest KunThai database update.");
    throw error;
  }
  return { alreadyReported: false };
}

export async function fetchBlockedIdentityKeys() {
  const userId = await getCurrentUserId();
  const local = readBlockedUsers();
  if (!userId) return local;

  const { data, error } = await supabase
    .from("explore_identity_blocks")
    .select("target_type, target_profile_user_id, target_space_id")
    .eq("blocker_user_id", userId);

  if (error) {
    if (isMissingTable(error)) return local;
    throw error;
  }

  const next = new Set(local);
  (data || []).forEach((row) => {
    const id = row.target_type === SPACE_IDENTITY_TYPE ? row.target_space_id : row.target_profile_user_id;
    if (!id) return;
    next.add(getIdentityKey(row.target_type, id));
    if (row.target_type === PROFILE_IDENTITY_TYPE) {
      next.add(id);
    }
  });
  writeBlockedUsers(next);
  return next;
}

export async function unblockExploreIdentity(target) {
  const identity = normalizeIdentityTarget(target);
  if (identity.type === PROFILE_IDENTITY_TYPE) {
    return unblockExploreUser(identity.id);
  }

  const next = readBlockedUsers();
  next.delete(identity.key);
  writeBlockedUsers(next);

  const userId = await getCurrentUserId();
  if (!userId || !identity.id || identity.type !== SPACE_IDENTITY_TYPE) {
    return next;
  }

  const { error } = await supabase
    .from("explore_identity_blocks")
    .delete()
    .eq("blocker_user_id", userId)
    .eq("target_type", SPACE_IDENTITY_TYPE)
    .eq("target_space_id", identity.id);

  if (error && !isMissingTable(error)) {
    throw error;
  }

  return next;
}

export function readPrivacySettings() {
  try {
    const value = JSON.parse(localStorage.getItem(PRIVACY_SETTINGS_KEY) || "null");
    return value && typeof value === "object"
      ? { ...DEFAULT_PRIVACY_SETTINGS, ...value }
      : DEFAULT_PRIVACY_SETTINGS;
  } catch {
    return DEFAULT_PRIVACY_SETTINGS;
  }
}

export function writePrivacySettings(settings) {
  const next = { ...DEFAULT_PRIVACY_SETTINGS, ...settings };
  try {
    localStorage.setItem(PRIVACY_SETTINGS_KEY, JSON.stringify(next));
  } catch {
    // Storage can be blocked in private browsers; the event still updates screens.
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(PRIVACY_SETTINGS_EVENT, { detail: next }));
  }
  return next;
}

async function savePrivacySettingsToServer(settings, userId) {
  const { error } = await supabase.from(PRIVACY_TABLE).upsert(
    {
      user_id: userId,
      settings,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id" },
  );

  if (error && !isMissingTable(error)) {
    throw error;
  }
}

// Loads the account's privacy settings. Another account's values left on this
// device are never returned (the cache is claimed per account first); when the
// account has nothing saved yet, this account's own device values are pushed up.
export async function fetchPrivacySettings() {
  const userId = await getCurrentUserId();
  if (userId) claimExploreAccountCache(userId);
  const localSettings = readPrivacySettings();

  if (!userId) {
    return localSettings;
  }

  const { data, error } = await supabase
    .from(PRIVACY_TABLE)
    .select("settings")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    if (isMissingTable(error)) {
      return localSettings;
    }
    throw error;
  }

  if (data?.settings && typeof data.settings === "object") {
    return writePrivacySettings(data.settings);
  }
  if (hasOwnedCacheValue(PRIVACY_SETTINGS_KEY, userId)) {
    await savePrivacySettingsToServer(localSettings, userId).catch(() => {});
  }
  return localSettings;
}

// Merges patch onto the LATEST stored privacy settings (never a screen's stale
// copy), keeps it on this device, then saves it to the account. Throws when
// the server save failed; the device keeps the change either way.
export async function updatePrivacySettings(patch) {
  const next = writePrivacySettings({ ...readPrivacySettings(), ...(patch || {}) });
  const userId = await getCurrentUserId();

  if (!userId) {
    return next;
  }

  await savePrivacySettingsToServer(next, userId);
  return next;
}

export function canRunSafetyAction(action, limit = 8) {
  const now = Date.now();
  const windowMs = 60 * 1000;
  const actions = readArray(ACTION_LIMIT_KEY).filter((item) => now - item.time < windowMs);
  const actionCount = actions.filter((item) => item.action === action).length;

  if (actionCount >= limit) {
    writeArray(ACTION_LIMIT_KEY, actions);
    return false;
  }

  writeArray(ACTION_LIMIT_KEY, [...actions, { action, time: now }]);
  return true;
}

export function contentHasModerationFlags(value) {
  const text = String(value || "").toLowerCase();
  const patterns = [
    "child abuse",
    "explicit nude",
    "kill yourself",
    "nude",
    "porn",
    "scam",
    "terror",
  ];

  return patterns.filter((pattern) => text.includes(pattern));
}

async function currentAccessToken() {
  try {
    const { data } = await supabase.auth.getSession();
    return data?.session?.access_token || "";
  } catch {
    return "";
  }
}

// With `postId`, the server reviews a video post that is already saved (it
// reads the stored file itself and writes the decision); the app's own
// "approved" is no longer accepted by the database.
export async function moderateExplorePost({ body = "", media = {}, signal = undefined, postId = "" }) {
  if (!CONTENT_MODERATION_ENABLED && !postId) {
    return {
      ok: true,
      decision: "approved",
      reason: "Automated moderation is currently disabled.",
      flags: ["moderation-disabled"],
      results: [],
    };
  }

  // The token goes in the body: a very large one was refused as a header
  // (same as api/explore-video-fix).
  const requestBody = JSON.stringify(postId ? { postId, accessToken: await currentAccessToken() } : { body, media });
  let lastError = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(apiUrl("/api/moderate-post"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal,
        body: requestBody,
      });
      const data = await response.json().catch(() => null);

      if (response.ok) return data;
      const error = new Error(data?.reason || (response.status === 413
        ? "This media is too large for the safety review. Try a smaller file."
        : "Unable to complete safety review."));
      error.status = response.status;
      lastError = error;
      if (![408, 429].includes(response.status) && response.status < 500) break;
    } catch (error) {
      lastError = error;
      if (signal?.aborted || error?.name === "AbortError") break;
    }

    if (attempt === 0) {
      await new Promise((resolve) => window.setTimeout(resolve, 900));
    }
  }

  throw lastError || new Error("Unable to complete safety review.");
}

export function buildModerationMediaPayload(media = {}) {
  const videoFrameDataUrls = Array.isArray(media.videoFrameDataUrls) ? media.videoFrameDataUrls : [];

  return {
    hasMedia: Boolean(media.imageDataUrl || media.videoDataUrl || media.videoUrl || videoFrameDataUrls.length || media.audioDataUrl),
    imageDataUrl: media.imageDataUrl || "",
    videoDataUrl: media.videoDataUrl || "",
    videoUrl: media.videoUrl || "",
    videoFrameDataUrls,
    videoFrameExtractionFailed: Boolean(media.videoFrameExtractionFailed),
    videoReviewRequired: Boolean(media.videoReviewRequired),
    audioDataUrl: media.audioDataUrl || "",
    imageName: media.imageName || "",
    videoName: media.videoName || "",
    audioName: media.audioName || "",
    imageType: media.imageType || "",
    videoType: media.videoType || "",
    audioType: media.audioType || "",
  };
}
