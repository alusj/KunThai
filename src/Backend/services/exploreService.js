import supabase from "../lib/supabaseClient";
import { NOTIFICATION_EVENT, NOTIFICATION_STORAGE_KEY } from "./explore/constants";
import { isMissingColumn, isMissingTable } from "./explore/errors";
import { getCurrentUserProfile } from "./explore/profileService";
import { buildExploreProfileFromUser } from "./explore/profileStorage";
import { formatRelativeTime } from "./explore/time";
import { fetchRecommendedPeople } from "./explore/recommendationService";
import { fetchExploreSpacesForDiscovery } from "./explore/spaceService";
import { PROFILE_IDENTITY_TYPE, SPACE_IDENTITY_TYPE, getIdentityKey } from "./explore/identityService";
import { mergeExploreDiscoveryItems } from "./explore/connectionDirectoryModels";
import { saveLike, selectLikes } from "./explore/likeRows";
import { dropGoneNotices, isWithdrawnNotice } from "./explore/reactionNotices";
import { reactionKey } from "./explore/reactions";
import { isGuestMode } from "./guestModeService";
import { platformRowBelongsInInbox } from "./campaigns/campaignDeliveryService";
import {
  isLegacyMisroutedExploreNotification,
  notificationBelongsToSurface,
} from "./surfaceNotificationModels";
export {
  createExplorePost,
  deleteExplorePost,
  fetchCurrentUserRecentExplorePosts,
  fetchExplorePostById,
  fetchExplorePostCounts,
  fetchExplorePosts,
  isExplorePostVisibleInFeed,
  MAX_EXPLORE_VIDEO_BYTES,
  removeExploreVideoUpload,
  startPostAudio,
  startPostImage,
  startPostVideo,
  reportExplorePost,
  uploadExploreVideoForReview,
  updateExplorePost,
  updateExplorePostCounts,
  updateExploreVideoModerationStatus,
} from "./explore/postService";
export {
  createExploreComment,
  deleteExploreComment,
  fetchCurrentUserCommentLikes,
  fetchExploreComments,
  reportExploreComment,
  syncExploreCommentLike,
  updateExploreCommentCounts,
} from "./explore/commentService";
export { ensureExploreProfile, fetchExploreProfile, getCurrentUserProfile, updateExploreProfile } from "./explore/profileService";
export { fetchExploreFollowers, fetchExploreFollowing, fetchExploreFollowStats, syncExploreFollow } from "./explore/followService";
export { fetchExploreProfileStats } from "./explore/profileStatsService";
export {
  SPACE_CATEGORIES,
  SPACE_ROLES,
  SPACE_RESPONSIBILITIES,
  createExploreSpace,
  deleteExploreSpace,
  fetchExploreSpace,
  fetchExploreSpaceDepartments,
  fetchExploreSpaceMembers,
  fetchExploreSpacesForDiscovery,
  fetchMyExploreSpaces,
  inviteExploreSpaceMember,
  isExploreSpaceProfile,
  leaveExploreSpace,
  normalizeSpaceResponsibilities,
  normalizeSpaceSlug,
  readActiveExploreIdentity,
  readCachedExploreSpaces,
  removeExploreSpaceMember,
  respondExploreSpaceInvite,
  updateExploreSpaceMember,
  updateExploreSpace,
  updateExploreSpaceStatus,
  writeActiveExploreIdentity,
  writeCachedExploreSpaces,
} from "./explore/spaceService";
export {
  PROFILE_IDENTITY_TYPE,
  SPACE_IDENTITY_TYPE,
  buildProfileIdentity,
  buildSpaceIdentity,
  getIdentityKey,
  getPostIdentity,
  getProfileIdentity,
  isSpaceIdentity,
  normalizeIdentityTarget,
  postMatchesIdentity,
} from "./explore/identityService";
export {
  fetchRecommendedExplorePosts,
  fetchRecommendedPeople,
  recordRecommendationSignal,
} from "./explore/recommendationService";
export {
  createExploreAdvertCampaign,
  fetchExploreAdvertAnalytics,
  fetchRecommendedExploreAds,
  getExploreAdvertCampaign,
  getExploreAdvertCampaignId,
  getExploreAdvertReason,
  hydrateOwnedExploreAdverts,
  paceExploreAdvertPosts,
  readMutedExploreAdvertisers,
  recordExploreSearchInterests,
  recordExploreAdvertEvent,
  setExploreAdvertUserControl,
  storeMutedExploreAdvertiser,
} from "./explore/advertService";

function readStoredNotifications() {
  try {
    const value = JSON.parse(localStorage.getItem(NOTIFICATION_STORAGE_KEY) || "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function writeStoredNotifications(items) {
  try {
    localStorage.setItem(NOTIFICATION_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Mobile Safari can deny or exhaust storage. Notifications still work from
    // the network and the in-memory hook cache in that case.
  }
}

const NOTIFICATION_CACHE_RETENTION_MS = 10 * 24 * 60 * 60 * 1000;
const NOTIFICATION_CACHE_META_KEY = `${NOTIFICATION_STORAGE_KEY}:meta`;

export function hasCachedExploreNotifications(userId) {
  const normalizedUserId = String(userId || "").trim();
  if (!normalizedUserId) return false;

  try {
    const meta = JSON.parse(localStorage.getItem(NOTIFICATION_CACHE_META_KEY) || "null");
    return meta?.userId === normalizedUserId && Date.now() - Number(meta.savedAt || 0) <= NOTIFICATION_CACHE_RETENTION_MS;
  } catch {
    return false;
  }
}

export function readCachedExploreNotifications(userId) {
  const normalizedUserId = String(userId || "").trim();
  if (!normalizedUserId) return [];

  return readStoredNotifications()
    .map(normalizeNotification)
    .filter((item) => item.user_id === normalizedUserId)
    .sort((first, second) => new Date(second.created_at || 0) - new Date(first.created_at || 0));
}

export function cacheExploreNotifications(items, userId) {
  const normalizedUserId = String(userId || "").trim();
  if (!normalizedUserId) return [];

  const safeItems = mergeNotifications([], Array.isArray(items) ? items : [])
    .filter((item) => item.user_id === normalizedUserId)
    .slice(0, 60);
  writeStoredNotifications(safeItems);
  try {
    localStorage.setItem(NOTIFICATION_CACHE_META_KEY, JSON.stringify({
      userId: normalizedUserId,
      savedAt: Date.now(),
    }));
  } catch {
    // The cache is opportunistic; storage-denied browsers keep memory state.
  }
  return safeItems;
}

function normalizeNotification(item) {
  const platformNotification = item?._notification_source === "platform" || Object.prototype.hasOwnProperty.call(item || {}, "notification_type");

  if (platformNotification) {
    return {
      ...item,
      _notification_source: "platform",
      actor_name: "KunThai",
      actor_avatar_url: null,
      type: item.notification_type || "admin_message",
      media_type: item.sector || "platform",
      message: item.body || item.title || "KunThai update",
      post_preview: item.body || "",
      read: item.status === "read" || item.status === "archived",
      priority: item.priority || "normal",
      category: "system",
      group_key: `platform:${item.campaign_id || item.id}`,
      time_label: item.time_label || formatRelativeTime(item.created_at),
    };
  }

  return {
    ...item,
    actor_name: item.actor_name || item.user || "KunThai",
    media_type: item.media_type || "post",
    priority: item.priority || getNotificationPriority(item.type),
    category: item.category || getNotificationCategory(item.type),
    group_key: item.group_key || buildNotificationGroupKey(item),
    time_label: item.time_label || formatRelativeTime(item.created_at),
  };
}

function getNotificationPriority(type) {
  if (["comment", "reply", "mention", "follow", "message", "creator_reply", "thread_reply"].includes(type)) {
    return "high";
  }

  if (["like", "share", "save", "reaction", "repost"].includes(type)) {
    return "medium";
  }

  return "normal";
}

function getNotificationCategory(type) {
  if (["mention", "tag"].includes(type)) return "mentions";
  if (["follow", "connect", "connection"].includes(type)) return "connections";
  if (["new_login", "password_changed", "verification_approved", "report_update", "moderation_action"].includes(type)) return "system";
  return "activity";
}

function buildNotificationGroupKey(item) {
  const type = item?.type || "system";
  const target = item?.post_id || item?.comment_id || item?.target_id || item?.media_type || "account";
  return `${type}:${target}`;
}

function getNotificationMessage(type, actorName, mediaType = "post") {
  const name = actorName || "Someone";
  const target = mediaType || "post";

  switch (type) {
    case "like":
      return `${name} reacted to your ${target}`;
    case "comment":
      return `${name} joined the conversation on your ${target}`;
    case "reply":
      return `${name} replied to your comment thread`;
    case "creator_reply":
      return `${name} replied to your comment`;
    case "thread_reply":
      return `${name} added a new reply in a thread you joined`;
    case "save":
      return `${name} bookmarked your ${target}`;
    case "share":
      return `${name} shared your ${target}`;
    case "repost":
      return `${name} reposted your ${target}`;
    case "reaction":
      return `${name} reacted to your ${target}`;
    case "tag":
      return `${name} tagged you in a ${target}`;
    case "mention":
      return `${name} mentioned you`;
    case "follow":
      return `${name} connected with you`;
    case "new_login":
      return "New login detected on your account";
    case "password_changed":
      return "Your password was changed";
    case "verification_approved":
      return "Your verification was approved";
    case "report_update":
      return "There is an update on your report";
    case "moderation_action":
      return "A moderation action was applied to your content";
    case "post_trending":
      return `Your ${target} is trending`;
    case "video_milestone":
      return `Your video reached a new views milestone`;
    case "profile_milestone":
      return "Your profile visits reached a new milestone";
    case "follower_milestone":
      return "You reached a new follower milestone";
    case "post":
      return `${name} published a new ${target}`;
    default:
      return `${name} interacted with your account`;
  }
}

async function findRecentDuplicateNotification(draft) {
  if (!draft.user_id || !draft.actor_user_id || !draft.type) {
    return null;
  }

  const since = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  let query = supabase
    .from("explore_notifications")
    .select("*")
    .eq("user_id", draft.user_id)
    .eq("actor_user_id", draft.actor_user_id)
    .eq("type", draft.type)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(1);

  if (draft.post_id) {
    query = query.eq("post_id", draft.post_id);
  }

  const { data, error } = await query;

  if (error) {
    if (isMissingTable(error) || isMissingColumn(error, "created_at") || isMissingColumn(error, "post_id")) {
      return null;
    }
    throw error;
  }

  return data?.[0] ? normalizeNotification(data[0]) : null;
}

function mergeNotifications(remoteItems, localItems) {
  const merged = new Map();

  [...localItems, ...remoteItems].forEach((item) => {
    if (!item?.id) {
      return;
    }

    const normalized = normalizeNotification(item);
    const existing = merged.get(normalized.id);
    merged.set(normalized.id, existing ? { ...existing, ...normalized } : normalized);
  });

  return Array.from(merged.values()).sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
}

async function getCurrentUserId() {
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return user?.id ?? null;
}

export async function fetchCurrentUserReactions() {
  // When this was asked: withOwnReactions tells old news by it.
  const askedAt = Date.now();
  const userId = await getCurrentUserId();

  if (!userId) {
    return { likes: [], saves: [], reactions: {}, askedAt };
  }

  const [likesResult, savesResult] = await Promise.all([
    selectLikes((columns) => supabase.from("explore_post_likes").select(columns).eq("user_id", userId)),
    supabase.from("explore_post_saves").select("post_id").eq("user_id", userId),
  ]);

  if (likesResult.error && !isMissingTable(likesResult.error)) {
    throw likesResult.error;
  }

  if (savesResult.error && !isMissingTable(savesResult.error)) {
    throw savesResult.error;
  }

  return {
    likes: (likesResult.data || []).map((item) => item.post_id).filter(Boolean),
    saves: (savesResult.data || []).map((item) => item.post_id).filter(Boolean),
    // Which emoji, for the likes that are more than a plain thumb.
    reactions: Object.fromEntries((likesResult.data || [])
      .filter((item) => item.post_id && item.reaction && item.reaction !== "like")
      .map((item) => [item.post_id, item.reaction])),
    askedAt,
  };
}

export async function createExploreNotification(input) {
  const targetUserId = input?.user_id;

  if (!targetUserId) {
    return null;
  }

  const currentActor = (await getCurrentUserProfile()) || {
    id: null,
    name: "Someone",
    username: "someone",
    avatar_url: "",
  };
  const actor = input.actor_name || input.actorName
    ? {
      id: currentActor.id,
      name: input.actor_name || input.actorName,
      username: input.actor_username || input.actorUsername || "",
      avatar_url: input.actor_avatar_url || input.actorAvatarUrl || "",
    }
    : currentActor;
  const actorType = input.actor_type || input.actorType || "profile";
  const actorId = input.actor_id || input.actorId || (actorType === "space" ? input.actor_space_id || input.actorSpaceId || null : actor.id || null);
  const actorSpaceId = actorType === "space" ? input.actor_space_id || input.actorSpaceId || actorId : null;

  if (actor.id && actor.id === targetUserId) {
    return null;
  }

  const draft = normalizeNotification({
    id: `local-notification-${Date.now()}`,
    user_id: targetUserId,
    actor_user_id: actor.id || null,
    actor_type: actorType,
    actor_id: actorId,
    actor_space_id: actorSpaceId,
    recipient_space_id: input.recipient_space_id || input.recipientSpaceId || null,
    actor_name: actor.name,
    actor_avatar_url: actor.avatar_url,
    type: input.type || "system",
    media_type: input.media_type || "post",
    message: input.message || getNotificationMessage(input.type || "system", actor.name, input.media_type || "post"),
    priority: input.priority || getNotificationPriority(input.type || "system"),
    category: input.category || getNotificationCategory(input.type || "system"),
    read: false,
    post_id: input.post_id || null,
    post_preview: input.post_preview || "",
    created_at: new Date().toISOString(),
  });
  draft.group_key = input.group_key || buildNotificationGroupKey(draft);

  const duplicate = await findRecentDuplicateNotification(draft).catch(() => null);
  if (duplicate) {
    return duplicate;
  }

  const payload = {
    user_id: draft.user_id,
    actor_user_id: draft.actor_user_id,
    actor_type: draft.actor_type,
    actor_id: draft.actor_id,
    actor_space_id: draft.actor_space_id,
    recipient_space_id: draft.recipient_space_id,
    actor_name: draft.actor_name,
    actor_avatar_url: draft.actor_avatar_url,
    type: draft.type,
    media_type: draft.media_type,
    message: draft.message,
    priority: draft.priority,
    category: draft.category,
    group_key: draft.group_key,
    read: draft.read,
    post_id: draft.post_id,
    post_preview: draft.post_preview,
  };

  let insertPayload = { ...payload };
  let data = null;
  let error = null;

  for (let attempt = 0; attempt < 8; attempt += 1) {
    // No RETURNING here: notification rows are only SELECT-visible to the
    // recipient, so INSERT ... RETURNING for another user fails RLS (42501)
    // and the notification would silently never be created.
    const result = await supabase.from("explore_notifications").insert(insertPayload);
    error = result.error;

    if (!error) {
      data = { id: `local-${Date.now()}`, created_at: draft.created_at || new Date().toISOString(), ...insertPayload };
      break;
    }

    const optionalColumns = [
      "post_id",
      "post_preview",
      "actor_avatar_url",
      "actor_user_id",
      "actor_type",
      "actor_id",
      "actor_space_id",
      "recipient_space_id",
      "media_type",
      "message",
      "priority",
      "category",
      "group_key",
    ];
    const missingColumn = optionalColumns.find((column) => isMissingColumn(error, column));

    if (!missingColumn) {
      break;
    }

    const { [missingColumn]: _removed, ...nextPayload } = insertPayload;
    insertPayload = nextPayload;
  }

  if (error) {
    if (
      !isMissingTable(error) &&
      !isMissingColumn(error, "post_id") &&
      !isMissingColumn(error, "post_preview") &&
      !isMissingColumn(error, "actor_avatar_url") &&
      !isMissingColumn(error, "actor_user_id") &&
      !isMissingColumn(error, "actor_type") &&
      !isMissingColumn(error, "actor_id") &&
      !isMissingColumn(error, "actor_space_id") &&
      !isMissingColumn(error, "recipient_space_id") &&
      !isMissingColumn(error, "media_type") &&
      !isMissingColumn(error, "message") &&
      !isMissingColumn(error, "priority") &&
      !isMissingColumn(error, "category") &&
      !isMissingColumn(error, "group_key")
    ) {
      console.warn("Explore notification could not be synced.", error);
      return null;
    }

    const fallbackPayload = {
      user_id: draft.user_id,
      actor_user_id: draft.actor_user_id,
      actor_name: draft.actor_name,
      type: draft.type,
      read: draft.read,
    };
    const { error: fallbackError } = await supabase
      .from("explore_notifications")
      .insert(fallbackPayload);
    const fallbackData = fallbackError
      ? null
      : { id: `local-${Date.now()}`, created_at: new Date().toISOString(), ...fallbackPayload };

    if (!fallbackError && fallbackData) {
      const fallbackCreated = normalizeNotification({
        ...fallbackData,
        media_type: draft.media_type,
        message: draft.message,
        priority: draft.priority,
        category: draft.category,
        group_key: draft.group_key,
        post_preview: draft.post_preview,
      });
      window.dispatchEvent(new CustomEvent(NOTIFICATION_EVENT, { detail: fallbackCreated }));
      return fallbackCreated;
    }

    return null;
  }

  if (!data) {
    return null;
  }

  const created = normalizeNotification(data);
  window.dispatchEvent(new CustomEvent(NOTIFICATION_EVENT, { detail: created }));
  return created;
}

export async function markExploreNotificationRead(notificationId, read = true) {
  if (!notificationId) {
    return null;
  }

  const stored = readStoredNotifications();
  const storedItem = stored.find((item) => item.id === notificationId);
  if (stored.length) {
    writeStoredNotifications(stored.map((item) => (item.id === notificationId ? { ...item, read } : item)));
  }

  const platformNotification = storedItem?._notification_source === "platform";
  const { data, error } = platformNotification
    ? await supabase.from("platform_notifications").update({ status: read ? "read" : "unread", read_at: read ? new Date().toISOString() : null }).eq("id", notificationId).select().maybeSingle()
    : await supabase.from("explore_notifications").update({ read }).eq("id", notificationId).select().maybeSingle();

  if (error) {
    if (isMissingTable(error)) {
      return null;
    }
    throw error;
  }

  return data ? normalizeNotification(data) : null;
}

export async function markAllExploreNotificationsRead() {
  const currentUserId = await getCurrentUserId();

  if (!currentUserId) {
    return [];
  }

  const stored = readStoredNotifications();
  if (stored.length) {
    writeStoredNotifications(stored.map((item) => (item.user_id === currentUserId ? { ...item, read: true } : item)));
  }

  const [exploreResult, platformResult] = await Promise.all([
    supabase.from("explore_notifications").update({ read: true }).eq("user_id", currentUserId).eq("read", false).select(),
    supabase
      .from("platform_notifications")
      .update({ status: "read", read_at: new Date().toISOString() })
      .eq("user_id", currentUserId)
      .eq("status", "unread")
      .in("sector", ["explore", "platform", "all"])
      // On-screen-only campaigns are not in this inbox, so "mark all read" must not touch them.
      .not("presentation", "in", "(floating,inline,banner)")
      .select(),
  ]);

  const { data, error } = exploreResult;

  if (error) {
    if (isMissingTable(error)) {
      return [];
    }
    throw error;
  }

  const platformData = platformResult.error && !isMissingTable(platformResult.error) ? [] : (platformResult.data || []).map((item) => normalizeNotification({ ...item, _notification_source: "platform" }));
  return [...(data || []).map(normalizeNotification), ...platformData];
}

// active: false takes it back; true, or the emoji of a like, puts it on.
export async function syncExploreReaction(postId, reactionType, active) {
  const userId = await getCurrentUserId();

  if (!userId) {
    throw new Error("Sign in to react to posts.");
  }

  const tableName = reactionType === "like" ? "explore_post_likes" : "explore_post_saves";

  if (active) {
    const row = { post_id: postId, user_id: userId };
    const insert = (values) => supabase
      .from(tableName)
      .upsert(values, { onConflict: "post_id,user_id", ignoreDuplicates: true })
      .select("post_id");
    const reaction = reactionType === "like" ? reactionKey(active) : "";
    const { data, error } = reaction
      ? await saveLike(reaction, (extra) => insert({ ...row, ...extra }), (extra) => supabase
          .from(tableName).update(extra).eq("post_id", postId).eq("user_id", userId).neq("reaction", reaction).select("post_id"))
      : await insert(row);

    if (error && !isMissingTable(error)) {
      if (error.code === "23505") {
        return { active: true, changed: false };
      }
      throw error;
    }

    return { active: true, changed: Boolean(data?.length) };
  }

  const { data, error } = await supabase.from(tableName).delete().eq("post_id", postId).eq("user_id", userId).select("post_id");

  if (error && !isMissingTable(error)) {
    throw error;
  }

  return { active: false, changed: Boolean(data?.length) };
}

export async function fetchExploreNotifications(options = {}) {
  const askedAt = Date.now();
  const currentUserId = options.userId || await getCurrentUserId();
  const limit = Number.isFinite(options.limit) ? options.limit : 100;
  const before = options.before || "";
  // No age cutoff: Explore notifications stay until removed, like UrMall and
  // UrRide ones (the server's own retention decides when they go).
  const storedNotifications = readStoredNotifications()
    .map(normalizeNotification)
    .filter((item) => !currentUserId || item.user_id === currentUserId)
    .filter((item) => !isLegacyMisroutedExploreNotification(item))
    .filter((item) => item._notification_source !== "platform" || notificationBelongsToSurface(item, "explore"));

  if (!currentUserId) {
    return storedNotifications;
  }

  let query = supabase
    .from("explore_notifications")
    .select("*")
    .eq("user_id", currentUserId)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (before) {
    query = query.lt("created_at", before);
  }

  const [exploreResult, platformResult] = await Promise.all([
    query,
    supabase
      .from("platform_notifications")
      .select("*")
      .eq("user_id", currentUserId)
      .in("sector", ["explore", "platform", "all"])
      .order("created_at", { ascending: false })
      .limit(limit),
  ]);
  const { data, error } = exploreResult;

  if (error) {
    if (isMissingTable(error)) {
      return storedNotifications;
    }
    throw error;
  }

  const now = Date.now();
  const platformItems = platformResult.error && isMissingTable(platformResult.error)
    ? []
    : (platformResult.data || [])
        // Card-only campaigns, campaigns for other inboxes and expired or
        // removed campaigns do not belong in the Explore centre.
        .filter((item) => platformRowBelongsInInbox(item, "explore", now))
        .map((item) => normalizeNotification({ ...item, _notification_source: "platform" }));
  const rows = (data || []).filter((item) => !isWithdrawnNotice(item));
  // A like that was taken back leaves the phone's own list too.
  const stillThere = dropGoneNotices(storedNotifications, rows, { askedAt, before, limit: data?.length >= limit ? rows.length : limit });
  const merged = mergeNotifications([...rows.map(normalizeNotification), ...platformItems], stillThere)
    .sort((first, second) => new Date(second.created_at || 0) - new Date(first.created_at || 0))
    .slice(0, limit);
  writeStoredNotifications(merged);
  return merged;
}

export async function fetchExploreConnections(kind = "discover", profileUserId = "") {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || user.is_anonymous || isGuestMode()) return [];

  const currentUserId = profileUserId || user.id;
  let recommendedRead = null;

  if (currentUserId) {
    if (kind === "discover") {
      const authenticatedUserId = await getCurrentUserId();
      if (authenticatedUserId === currentUserId) {
        recommendedRead = fetchRecommendedPeople(currentUserId, 200);
      }
    }

    // Both at the same time: the list waits for the slower one, not for both.
    const [recommendedItems, liveItems] = await Promise.all([recommendedRead, fetchProfileConnections(kind, currentUserId)]);
    if (liveItems) {
      if (kind === "discover" && recommendedItems) {
        const people = recommendedItems.map((profile) => ({
          ...profile,
          id: getIdentityKey(PROFILE_IDENTITY_TYPE, profile.user_id),
          identityKey: getIdentityKey(PROFILE_IDENTITY_TYPE, profile.user_id),
          identity_type: PROFILE_IDENTITY_TYPE,
          identity_id: profile.user_id,
          targetType: PROFILE_IDENTITY_TYPE,
          label: "A Profile",
        }));
        return mergeExploreDiscoveryItems(people, liveItems);
      }
      return liveItems;
    }
  }

  const pageSize = 500;
  const legacyItems = [];
  for (let page = 0; ; page += 1) {
    const from = page * pageSize;
    const to = from + pageSize - 1;
    const { data, error } = await supabase
      .from("explore_connections")
      .select("*")
      .eq("kind", kind)
      .range(from, to);

    if (error) {
      if (isMissingTable(error)) return [];
      throw error;
    }

    legacyItems.push(...(data || []));
    if (!data || data.length < pageSize) break;
  }

  return legacyItems;
}

async function fetchExploreProfileDirectoryPages(currentUserId) {
  const pageSize = 500;
  const profiles = [];

  for (let page = 0; ; page += 1) {
    const from = page * pageSize;
    const { data, error } = await supabase.rpc("get_explore_profile_directory", {
      p_user_id: currentUserId,
      p_limit: pageSize,
      p_offset: from,
    });

    if (error) return null;
    profiles.push(...(data || []));
    if (!data || data.length < pageSize) break;
  }

  return profiles;
}

async function fetchAllExploreProfiles(currentUserId) {
  const directoryProfiles = await fetchExploreProfileDirectoryPages(currentUserId);
  if (directoryProfiles) return directoryProfiles;

  const pageSize = 500;
  const profiles = [];

  for (let page = 0; ; page += 1) {
    const from = page * pageSize;
    const to = from + pageSize - 1;
    let { data, error } = await supabase
      .from("explore_profiles")
      .select("user_id, display_name, username, avatar_url, bio, account_type, verified")
      .is("deactivated_at", null)
      .order("display_name", { ascending: true, nullsFirst: false })
      .range(from, to);

    if (error && isMissingColumn(error, "deactivated_at")) {
      ({ data, error } = await supabase
        .from("explore_profiles")
        .select("user_id, display_name, username, avatar_url, bio, account_type, verified")
        .order("display_name", { ascending: true, nullsFirst: false })
        .range(from, to));
    }

    if (error) {
      if (isMissingTable(error)) {
        return null;
      }
      throw error;
    }

    profiles.push(...(data || []));

    if (!data || data.length < pageSize) {
      break;
    }
  }

  return profiles;
}

async function fetchIdentityConnectionRows(currentUserId) {
  if (!currentUserId) return [];

  const { data, error } = await supabase
    .from("explore_identity_connections")
    .select("connector_user_id, target_type, target_profile_user_id, target_space_id")
    .or(`connector_user_id.eq.${currentUserId},target_profile_user_id.eq.${currentUserId}`);

  if (error) {
    if (isMissingTable(error)) return [];
    throw error;
  }

  return data || [];
}

function normalizeConnectionItem(base, identityType, identityId) {
  const identityKey = getIdentityKey(identityType, identityId);
  return {
    ...base,
    id: identityKey,
    identityKey,
    identity_type: identityType,
    identity_id: identityId,
    targetType: identityType,
  };
}

// Everything the Connections lists are made of, read at the same time (one
// after the other took five round trips). The screen's three lists ask at the
// same moment for the same things, so they share one read; a list asked for
// later, for example after connecting with someone, reads again.
const CONNECTION_READ_SHARED_MS = 300;
let connectionRead = null;

function readConnectionSources(currentUserId) {
  if (connectionRead?.userId === currentUserId && Date.now() - connectionRead.startedAt < CONNECTION_READ_SHARED_MS) {
    return connectionRead.promise;
  }
  const promise = Promise.all([
    supabase
      .from("explore_follows")
      .select("follower_id, following_id")
      .or(`follower_id.eq.${currentUserId},following_id.eq.${currentUserId}`),
    fetchIdentityConnectionRows(currentUserId),
    supabase
      .from("explore_user_blocks")
      .select("blocker_id, blocked_id")
      .or(`blocker_id.eq.${currentUserId},blocked_id.eq.${currentUserId}`),
    fetchAllExploreProfiles(currentUserId),
    fetchExploreSpacesForDiscovery(80),
  ]).then(([followsResult, identityRows, blocksResult, allProfiles, spaceProfiles]) => (
    { followsResult, identityRows, blocksResult, allProfiles, spaceProfiles }
  ));
  connectionRead = { userId: currentUserId, startedAt: Date.now(), promise };
  return promise;
}

async function fetchProfileConnections(kind, currentUserId) {
  const sources = await readConnectionSources(currentUserId);
  const { followsResult, identityRows, blocksResult, allProfiles, spaceProfiles } = sources;

  if (followsResult.error) {
    if (isMissingTable(followsResult.error)) {
      return null;
    }
    throw followsResult.error;
  }

  const follows = followsResult.data || [];
  const followingIds = follows.filter((item) => item.follower_id === currentUserId).map((item) => item.following_id);
  const followerIds = follows.filter((item) => item.following_id === currentUserId).map((item) => item.follower_id);
  const followingSet = new Set(followingIds);
  const followerSet = new Set(followerIds);
  const mutualIds = followerIds.filter((id) => followingSet.has(id));
  const mutualSet = new Set(mutualIds);

  if (blocksResult.error && !isMissingTable(blocksResult.error)) {
    throw blocksResult.error;
  }

  const blockedProfileIds = new Set(
    (blocksResult.data || [])
      .flatMap((item) => [item.blocker_id, item.blocked_id])
      .filter((id) => id && id !== currentUserId),
  );
  const connectedSpaceIds = new Set(
    identityRows
      .filter((item) => item.connector_user_id === currentUserId && item.target_type === SPACE_IDENTITY_TYPE)
      .map((item) => item.target_space_id)
      .filter(Boolean),
  );

  let targetIds = [];
  if (kind === "mycircle" || kind === "following") {
    targetIds = followingIds;
  } else if (kind === "followers") {
    targetIds = followerIds;
  }

  if (!allProfiles) {
    return null;
  }

  const targetSet = new Set(targetIds);

  const profileItems = allProfiles
    .filter((profile) => profile.user_id !== currentUserId)
    .filter((profile) => !blockedProfileIds.has(profile.user_id))
    .filter((profile) => {
      if (kind === "discover") return true;
      return targetSet.has(profile.user_id);
    })
    .filter((profile) => {
      if (kind !== "discover") return true;
      return !followingSet.has(profile.user_id);
    })
    .map((profile) => {
      const isFollowing = followingSet.has(profile.user_id);
      const followsYou = followerSet.has(profile.user_id);
      return normalizeConnectionItem({
        user_id: profile.user_id,
        name: profile.display_name || "Profile",
        username: profile.username || "user",
        avatar_url: profile.avatar_url || "",
        bio: profile.bio || "",
        account_type: profile.account_type || "personal",
        verified: Boolean(profile.verified),
        label: "A Profile",
        status: followsYou && isFollowing ? "Mutual connection" : followsYou ? "Connected with you" : isFollowing ? "Connected" : "Suggested for you",
        isFollowing,
        followsYou,
        mutual_count: mutualSet.has(profile.user_id) ? 1 : 0,
      }, PROFILE_IDENTITY_TYPE, profile.user_id);
    });

  const spaceItems = spaceProfiles
    .filter((space) => space.spaceId)
    .filter((space) => space.ownerUserId !== currentUserId || kind !== "discover")
    .filter((space) => {
      const connected = connectedSpaceIds.has(space.spaceId);
      if (kind === "discover") return !connected;
      if (kind === "mycircle" || kind === "following") return connected;
      return false;
    })
    .map((space) => normalizeConnectionItem({
      user_id: "",
      space_id: space.spaceId,
      owner_user_id: space.ownerUserId || "",
      name: space.displayName || "Space",
      username: space.username || "",
      avatar_url: space.avatarUrl || "",
      bio: space.bio || "",
      account_type: "space",
      category: space.category || "business",
      category_label: space.categoryLabel || "Space",
      verified: Boolean(space.verified),
      label: "A Space",
      status: connectedSpaceIds.has(space.spaceId) ? "Connected" : `${space.categoryLabel || "Space"} Space`,
      isFollowing: connectedSpaceIds.has(space.spaceId),
      followsYou: false,
      mutual_count: 0,
    }, SPACE_IDENTITY_TYPE, space.spaceId));

  if (kind === "discover") {
    return [...profileItems, ...spaceItems];
  }

  return [...profileItems, ...spaceItems];
}

export { formatRelativeTime };
export { NOTIFICATION_EVENT };
export { buildExploreProfileFromUser };
