import { isNewerProfileVersion } from "./profilePostsModel.js";
import { PROFILE_STORAGE_PREFIX } from "./constants";
import { normalizeSocialLinks } from "./socialLinks";

const LAST_PROFILE_KEY = `${PROFILE_STORAGE_PREFIX}-last`;

function getProfileStorageKey(userId) {
  return `${PROFILE_STORAGE_PREFIX}-${userId}`;
}

export function readLastStoredProfile() {
  try {
    const value = JSON.parse(localStorage.getItem(LAST_PROFILE_KEY) || "{}");
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

export function readStoredProfile(userId) {
  if (!userId) {
    return readLastStoredProfile();
  }

  try {
    const value = JSON.parse(localStorage.getItem(getProfileStorageKey(userId)) || "{}");
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

export function writeStoredProfile(userId, profile) {
  if (!userId) {
    return;
  }

  if (profile?.updatedAt) {
    const cached = readStoredProfile(userId);
    if (isNewerProfileVersion(cached, profile)) return cached;
  }

  const normalized = {
    ...profile,
    socialLinks: normalizeSocialLinks(profile?.socialLinks),
  };

  try {
    const serialized = JSON.stringify(normalized);
    localStorage.setItem(getProfileStorageKey(userId), serialized);
    localStorage.setItem(LAST_PROFILE_KEY, serialized);
  } catch {
    // A full or disabled device cache does not undo the saved remote profile.
  }
  return normalized;
}

export function getMetadataAvatar(metadata = {}) {
  return (
    metadata.avatar_url ||
    metadata.picture ||
    metadata.avatarUrl ||
    metadata.photo_url ||
    metadata.photoURL ||
    metadata.image_url ||
    metadata.profile_image_url ||
    ""
  );
}

export function getMetadataCover(metadata = {}) {
  return metadata.cover_url || metadata.coverUrl || metadata.profile_cover_url || "";
}

export function buildExploreProfileFromUser(user) {
  const metadata = user?.user_metadata || {};
  const cached = readStoredProfile(user?.id);
  const username = cached.username || metadata.username || user?.email?.split("@")[0] || "";
  // Never show an email address as a name: fall back to the username.
  const namedAs = [cached.displayName, metadata.display_name, metadata.full_name, metadata.name]
    .map((value) => String(value || "").trim())
    .find((value) => value && !value.includes("@"));
  const displayName = namedAs || username;
  const avatarUrl = cached.avatarUrl || getMetadataAvatar(metadata) || "";
  const coverUrl = cached.coverUrl || getMetadataCover(metadata) || "preset:gradient";

  return {
    userId: user?.id || "",
    updatedAt: cached.updatedAt || "",
    displayName,
    username,
    email: metadata.contact_email || cached.email || user?.email || "",
    phone: metadata.phone_number || cached.phone || user?.phone || "",
    dateOfBirth: metadata.date_of_birth || cached.dateOfBirth || "",
    address: metadata.address || cached.address || "",
    accountType: metadata.account_type || cached.accountType || "personal",
    avatarUrl,
    coverUrl,
    bio: cached.bio || metadata.bio || "",
    socialLinks: normalizeSocialLinks(cached.socialLinks || metadata.social_links),
  };
}
