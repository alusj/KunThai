import { useEffect, useState } from "react";
import { inlineErrorMessage } from "../services/friendlyErrorService";

import supabase from "../lib/supabaseClient";
import { LIVE_CONNECTION_RESTORED_EVENT } from "../lib/liveConnection";
import { savedSessionUserId } from "../services/notificationListCache";
import { PLATFORM_NOTIFICATIONS_CHANGED_EVENT } from "../services/surfaceNotificationModels";
import {
  cacheExploreNotifications,
  fetchExploreNotifications,
  formatRelativeTime,
  hasCachedExploreNotifications,
  markAllExploreNotificationsRead,
  markExploreNotificationRead,
  NOTIFICATION_EVENT,
  readCachedExploreNotifications,
} from "../services/exploreService";
import { EXPLORE_SETTINGS_EVENT, readExploreSettings } from "../services/explore/preferencesService";
import { EXPLORE_NOTIFICATION_SEEN_SCOPE, markNotificationsSeen } from "../services/notificationSeenStore";
import {
  isLegacyMisroutedExploreNotification,
  notificationBelongsToSurface,
} from "../services/surfaceNotificationModels";
import { platformRowBelongsInInbox } from "../services/campaigns/campaignDeliveryService";
import { isWithdrawnNotice } from "../services/explore/reactionNotices";

const NOTIFICATIONS_MEMORY = {
  items: [],
  savedAt: 0,
  userId: "",
};
const PAGE_SIZE = 30;
const HIGH_PRIORITY_TYPES = new Set(["comment", "reply", "mention", "follow", "message", "creator_reply", "thread_reply"]);
const MEDIUM_PRIORITY_TYPES = new Set(["like", "share", "save", "reaction", "repost"]);
// Every subscriber (the header bell, Activity, Notifications) gets its own
// realtime topic. A shared topic meant one screen's unmount removed the
// channel the header still relied on.
let notificationChannelSequence = 0;

export function notificationChannelTopic(userId, sequence) {
  return `explore-notifications-${userId}-${sequence}`;
}

export function normalizeNotification(item) {
  const platformNotification = item?._notification_source === "platform" || Object.prototype.hasOwnProperty.call(item || {}, "notification_type");
  return {
    ...item,
    ...(platformNotification ? {
      _notification_source: "platform",
      actor_name: "KunThai",
      actor_avatar_url: null,
      type: item.notification_type || "admin_message",
      media_type: item.sector || "platform",
      message: item.body || item.title || "KunThai update",
      read: item.status === "read" || item.status === "archived",
    } : {}),
    priority: item.priority || (HIGH_PRIORITY_TYPES.has(item.type) ? "high" : MEDIUM_PRIORITY_TYPES.has(item.type) ? "medium" : "normal"),
    category: item.category || getCategory(item.notification_type || item.type),
    group_key: item.group_key || `${item.notification_type || item.type || "system"}:${item.post_id || item.comment_id || item.target_id || item.media_type || "account"}`,
    // Recalculate cached relative time on every hydration so a persisted "2m"
    // label cannot remain stale after the user returns hours later.
    time_label: item.created_at ? formatRelativeTime(item.created_at) : item.time_label || "",
  };
}

function getCategory(type) {
  if (type === "mention" || type === "tag") return "mentions";
  if (type === "follow" || type === "connect" || type === "connection") return "connections";
  if (["new_login", "password_changed", "verification_approved", "report_update", "moderation_action"].includes(type)) return "system";
  return "activity";
}

function notificationEnabled(item) {
  if (["visibility_credit_reward", "visibility_invite_success"].includes(item.type)) return true;
  const settings = readExploreSettings().notifications;
  if (item.type === "like" || item.type === "save" || item.type === "share" || item.type === "reaction" || item.type === "repost") return settings.reactions;
  if (item.type === "comment" || item.type === "reply" || item.type === "creator_reply" || item.type === "thread_reply") return settings.comments;
  if (item.type === "mention" || item.type === "tag") return settings.mentions;
  if (["follow", "connect", "connection", "connection_request"].includes(item.type)) return settings.follows;
  if (item.type === "post") return settings.followedPosts;
  if (item.type === "message") return settings.messages;
  if (["post_trending", "video_milestone", "profile_milestone", "follower_milestone"].includes(item.type)) return settings.milestones;
  // The "Reports & moderation" switch (safetyAlerts) covers report and
  // moderation updates only. Security and account alerts (new sign-in,
  // password change, verification) and KunThai announcements always show.
  if (["report_update", "moderation_action", "report", "content_removed", "content_restricted"].includes(item.type)) return settings.safetyAlerts;
  return true;
}

function mergeNotificationList(items) {
  const merged = new Map();

  items.forEach((item) => {
    if (!item?.id) return;
    const normalized = normalizeNotification(item);
    // No 10-day cutoff: notifications stay like UrMall and UrRide ones.
    const existing = merged.get(normalized.id);
    merged.set(normalized.id, existing ? { ...existing, ...normalized } : normalized);
  });

  return Array.from(merged.values()).sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
}

function storeNotificationMemory(items, userId = NOTIFICATIONS_MEMORY.userId) {
  const next = mergeNotificationList(items);
  NOTIFICATIONS_MEMORY.items = next;
  NOTIFICATIONS_MEMORY.savedAt = Date.now();
  NOTIFICATIONS_MEMORY.userId = userId || "";
  if (NOTIFICATIONS_MEMORY.userId) {
    cacheExploreNotifications(next, NOTIFICATIONS_MEMORY.userId);
  }
  return next;
}

function visibleNotifications(items = NOTIFICATIONS_MEMORY.items) {
  return items
    .filter((item) => !isLegacyMisroutedExploreNotification(item))
    .filter((item) => item._notification_source !== "platform" || notificationBelongsToSurface(item, "explore"))
    .filter(notificationEnabled);
}

function readInitialNotifications(userId) {
  const cachedItems = readCachedExploreNotifications(userId);
  if (!cachedItems.length) return [];
  return visibleNotifications(storeNotificationMemory(cachedItems, userId));
}

export function useExploreNotifications(requestedUserId = "") {
  const [notifications, setNotifications] = useState(() => readInitialNotifications(requestedUserId));
  const [loading, setLoading] = useState(() => !hasCachedExploreNotifications(requestedUserId));
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    let channel = null;
    let currentUserId = requestedUserId || "";
    let servingCachedItems = false;

    const immediateCache = readCachedExploreNotifications(currentUserId);
    const hasImmediateCache = hasCachedExploreNotifications(currentUserId) || immediateCache.length > 0;
    if (hasImmediateCache) {
      const storedItems = storeNotificationMemory(immediateCache, currentUserId);
      setNotifications(visibleNotifications(storedItems));
      setLoading(false);
      servingCachedItems = true;
    } else {
      setNotifications([]);
      setLoading(true);
    }

    // Whose notifications: the account asked for, else the session saved on
    // this phone (no round trip to the auth server, which on an iPhone resume
    // waited behind a token refresh), else the auth server.
    async function resolveUserId() {
      const knownUserId = requestedUserId || savedSessionUserId();
      if (knownUserId) return knownUserId;
      const { data: authData } = await supabase.auth.getUser();
      return authData?.user?.id || "";
    }

    async function load() {
      try {
        const loadUserId = await resolveUserId();
        currentUserId = loadUserId;
        const persistedItems = readCachedExploreNotifications(loadUserId);
        const hasCachedItems = hasCachedExploreNotifications(loadUserId) || Boolean(persistedItems.length) || (
          NOTIFICATIONS_MEMORY.userId === loadUserId && Boolean(NOTIFICATIONS_MEMORY.items?.length)
        );
        if (hasCachedItems) {
          const storedItems = persistedItems.length
            ? storeNotificationMemory(persistedItems, loadUserId)
            : NOTIFICATIONS_MEMORY.items;
          setNotifications(visibleNotifications(storedItems));
          setLoading(false);
          servingCachedItems = true;
        }

        if (!hasCachedItems) {
          setLoading(true);
        }
        setError("");
        const nextItems = await fetchExploreNotifications({ limit: PAGE_SIZE, userId: loadUserId });
        if (active) {
          const storedItems = storeNotificationMemory(nextItems, loadUserId);
          setNotifications(visibleNotifications(storedItems));
          setHasMore(nextItems.length >= PAGE_SIZE);
        }
      } catch (err) {
        if (active) {
          // Stale-while-revalidate: cached notifications remain usable offline
          // without replacing the whole screen with an avoidable error state.
          setError(servingCachedItems ? "" : inlineErrorMessage(err, "Unable to load notifications."));
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    load();

    resolveUserId().then((resolvedUserId) => {
      if (!active || !resolvedUserId) {
        return;
      }

      currentUserId = resolvedUserId;
      notificationChannelSequence += 1;
      channel = supabase
        .channel(notificationChannelTopic(currentUserId, notificationChannelSequence))
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "explore_notifications",
            filter: `user_id=eq.${currentUserId}`,
          },
          (payload) => {
            if (!active || !payload.new) {
              return;
            }

            const nextItem = normalizeNotification(payload.new);
            const storedItems = storeNotificationMemory([nextItem, ...NOTIFICATIONS_MEMORY.items], currentUserId);
            setNotifications(visibleNotifications(storedItems));
          },
        )
        .on(
          "postgres_changes",
          {
            event: "UPDATE",
            schema: "public",
            table: "explore_notifications",
            filter: `user_id=eq.${currentUserId}`,
          },
          (payload) => {
            if (!active || !payload.new) {
              return;
            }

            const nextItem = normalizeNotification(payload.new);
            const others = NOTIFICATIONS_MEMORY.items.filter((item) => item.id !== nextItem.id);
            const known = NOTIFICATIONS_MEMORY.items.find((item) => item.id === nextItem.id);
            // A like taken back takes its notice away; liked again, it is back.
            const storedItems = storeNotificationMemory(
              isWithdrawnNotice(nextItem) ? others : [{ ...known, ...nextItem }, ...others],
              currentUserId,
            );
            setNotifications(visibleNotifications(storedItems));
          },
        )
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "platform_notifications",
            filter: `user_id=eq.${currentUserId}`,
          },
          (payload) => {
            if (!active || !payload.new) return;
            if (!notificationBelongsToSurface(payload.new, "explore")) return;
            if (!platformRowBelongsInInbox(payload.new, "explore")) return;
            const nextItem = normalizeNotification({ ...payload.new, _notification_source: "platform" });
            const storedItems = storeNotificationMemory([nextItem, ...NOTIFICATIONS_MEMORY.items], currentUserId);
            setNotifications(visibleNotifications(storedItems));
          },
        )
        .on(
          "postgres_changes",
          {
            event: "UPDATE",
            schema: "public",
            table: "platform_notifications",
            filter: `user_id=eq.${currentUserId}`,
          },
          (payload) => {
            if (!active || !payload.new) return;
            if (!notificationBelongsToSurface(payload.new, "explore")) return;
            const nextItem = normalizeNotification({ ...payload.new, _notification_source: "platform" });
            const keep = platformRowBelongsInInbox(payload.new, "explore");
            const storedItems = storeNotificationMemory(
              NOTIFICATIONS_MEMORY.items
                .filter((item) => keep || item.id !== nextItem.id)
                .map((item) => (item.id === nextItem.id ? { ...item, ...nextItem } : item)),
              currentUserId,
            );
            setNotifications(visibleNotifications(storedItems));
          },
        )
        .subscribe((status) => {
          if (!active || status !== "SUBSCRIBED") return;
          // Catch arrivals between the initial fetch and the live channel joining.
          handleAppReturn();
        });
    });

    function handleNotificationCreated(event) {
      if (!active || !event.detail) {
        return;
      }

      if (!currentUserId || event.detail.user_id !== currentUserId) {
        return;
      }

      const nextItem = normalizeNotification(event.detail);
      const storedItems = storeNotificationMemory([nextItem, ...NOTIFICATIONS_MEMORY.items], currentUserId);
      setNotifications(visibleNotifications(storedItems));
    }

    function handleSettingsUpdated() {
      if (!active) return;
      setNotifications(visibleNotifications());
    }

    // Back in the app: notifications sent while it was away never came live,
    // so the saved list is refreshed quietly before the person opens it.
    let returnTimer = 0;
    function handleAppReturn(event) {
      if (!active) return;
      const sector = String(event?.detail?.sector || "");
      if (sector && sector !== "all") return;
      window.clearTimeout(returnTimer);
      returnTimer = window.setTimeout(() => {
        servingCachedItems = true;
        load();
      }, 250);
    }

    window.addEventListener(NOTIFICATION_EVENT, handleNotificationCreated);
    window.addEventListener(EXPLORE_SETTINGS_EVENT, handleSettingsUpdated);
    window.addEventListener(PLATFORM_NOTIFICATIONS_CHANGED_EVENT, handleAppReturn);
    window.addEventListener(LIVE_CONNECTION_RESTORED_EVENT, handleAppReturn);

    return () => {
      active = false;
      window.clearTimeout(returnTimer);
      window.removeEventListener(NOTIFICATION_EVENT, handleNotificationCreated);
      window.removeEventListener(EXPLORE_SETTINGS_EVENT, handleSettingsUpdated);
      window.removeEventListener(PLATFORM_NOTIFICATIONS_CHANGED_EVENT, handleAppReturn);
      window.removeEventListener(LIVE_CONNECTION_RESTORED_EVENT, handleAppReturn);
      if (channel) {
        supabase.removeChannel(channel);
      }
    };
  }, [requestedUserId]);

  async function loadMore() {
    const lastItem = notifications[notifications.length - 1];

    if (!lastItem?.created_at || loadingMore || !hasMore) {
      return;
    }

    try {
      setLoadingMore(true);
      setError("");
      const nextItems = await fetchExploreNotifications({ limit: PAGE_SIZE, before: lastItem.created_at });
      const storedItems = storeNotificationMemory([...NOTIFICATIONS_MEMORY.items, ...nextItems]);
      setNotifications(visibleNotifications(storedItems));
      setHasMore(nextItems.length >= PAGE_SIZE);
    } catch (err) {
      setError(inlineErrorMessage(err, "Unable to load more notifications."));
    } finally {
      setLoadingMore(false);
    }
  }

  async function markRead(notificationId) {
    const selected = NOTIFICATIONS_MEMORY.items.find((item) => item.id === notificationId);
    if (selected) markNotificationsSeen(EXPLORE_NOTIFICATION_SEEN_SCOPE, [selected]);
    const optimisticItems = storeNotificationMemory(
      NOTIFICATIONS_MEMORY.items.map((item) => (item.id === notificationId ? { ...item, read: true } : item)),
    );
    setNotifications(visibleNotifications(optimisticItems));

    try {
      const updated = await markExploreNotificationRead(notificationId, true);
      if (updated) {
        const storedItems = storeNotificationMemory(
          NOTIFICATIONS_MEMORY.items.map((item) => (item.id === notificationId ? { ...item, ...updated } : item)),
        );
        setNotifications(visibleNotifications(storedItems));
      }
    } catch (err) {
      setError(inlineErrorMessage(err, "Unable to update notification."));
    }
  }

  async function markAllRead() {
    markNotificationsSeen(EXPLORE_NOTIFICATION_SEEN_SCOPE, NOTIFICATIONS_MEMORY.items);
    const optimisticItems = storeNotificationMemory(NOTIFICATIONS_MEMORY.items.map((item) => ({ ...item, read: true })));
    setNotifications(visibleNotifications(optimisticItems));

    try {
      await markAllExploreNotificationsRead();
      return { ok: true };
    } catch (err) {
      const message = inlineErrorMessage(err, "Unable to update notifications.");
      setError(message);
      return { ok: false, error: message };
    }
  }

  async function retry() {
    try {
      setLoading(!notifications.length);
      setError("");
      const nextItems = await fetchExploreNotifications({ limit: PAGE_SIZE });
      const storedItems = storeNotificationMemory(nextItems);
      setNotifications(visibleNotifications(storedItems));
      setHasMore(nextItems.length >= PAGE_SIZE);
    } catch (err) {
      setError(inlineErrorMessage(err, "Unable to load notifications."));
    } finally {
      setLoading(false);
    }
  }

  return {
    notifications,
    unreadCount: notifications.filter((item) => !item.read).length,
    loading,
    retry,
    loadingMore,
    hasMore,
    error,
    loadMore,
    markRead,
    markAllRead,
  };
}
