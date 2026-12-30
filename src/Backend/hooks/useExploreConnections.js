import { useEffect, useRef, useState } from "react";
import { inlineErrorMessage, shortErrorToast } from "../services/friendlyErrorService";
import supabase from "../lib/supabaseClient";
import { t as i18nText } from "../../i18n/index";

import { fetchExploreConnections } from "../services/exploreService";
import { keepConnections, readKeptConnections } from "../services/explore/keptConnections";
import { peopleInPlace, peopleOnScreen } from "../services/explore/peopleInPlace";
import { getIdentityKey, normalizeIdentityTarget } from "../services/exploreService";
import { blockExploreIdentity, fetchBlockedIdentityKeys, unblockExploreIdentity } from "../services/explore/safetyService";
import { GUEST_MODE_CHANGED_EVENT, isGuestMode } from "../services/guestModeService";
import { showToast } from "../services/toastService";
import { EXPLORE_FOLLOW_CHANGED_EVENT, useExploreFollows } from "./useExploreFollows";

const BLOCK_STORAGE_KEY = "explore-blocked-users";
const CONNECTIONS_MEMORY = new Map();
const CONNECTIONS_MEMORY_TTL = 120_000;
// The list renders a page at a time instead of the whole directory at once.
export const CONNECTIONS_PAGE_SIZE = 30;

function confirmAction(message) {
  return typeof window === "undefined" || typeof window.confirm !== "function" || window.confirm(message);
}

function connectionName(item) {
  return item?.name || item?.display_name || (item?.username ? `@${item.username}` : "") || i18nText("exploreMessagesFix.thisAccount");
}

// Removes this person's follow of the signed-in account (they are not told).
async function removeFollower(followerUserId) {
  const { error } = await supabase.rpc("remove_explore_follower", { p_follower: followerUserId });
  if (error) throw error;
}

function getConnectionsKey(kind, currentUserId) {
  return `${kind || "discover"}:${currentUserId || "guest"}`;
}

function browserStorage() {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

// This list as last seen: in memory while the app runs, else the copy kept on
// the phone (keptConnections.js). A kept copy counts as old (savedAt 0), so
// the live list is always read behind it.
function readConnectionsMemory(key, kind, userId) {
  const cached = CONNECTIONS_MEMORY.get(key);
  if (cached) return cached;
  const storage = browserStorage();
  const kept = storage ? readKeptConnections(storage, userId, kind) : null;
  return kept ? { items: kept.items, more: kept.total - kept.items.length, savedAt: 0 } : null;
}

function writeConnectionsMemory(key, kind, userId, { items, more = 0, savedAt }) {
  CONNECTIONS_MEMORY.set(key, { items, more, savedAt });
  const storage = browserStorage();
  if (storage) keepConnections(storage, userId, kind, items, items.length + more);
}

function readBlockedUsers() {
  try {
    const value = JSON.parse(localStorage.getItem(BLOCK_STORAGE_KEY) || "[]");
    return new Set(Array.isArray(value) ? value : []);
  } catch {
    return new Set();
  }
}

function writeBlockedUsers(value) {
  localStorage.setItem(BLOCK_STORAGE_KEY, JSON.stringify(Array.from(value)));
}

function getConnectionIdentity(item) {
  return normalizeIdentityTarget({
    identityType: item?.identityType || item?.identity_type || item?.targetType || item?.target_type || (item?.space_id ? "space" : "profile"),
    identityId: item?.identityId || item?.identity_id || item?.space_id || item?.user_id || item?.id || "",
  });
}

export function useExploreConnections(kind, currentUserId = "", placeRef) {
  const [guestMode, setGuestMode] = useState(isGuestMode);
  const cacheKey = getConnectionsKey(kind, guestMode ? "guest" : currentUserId);
  const [initial] = useState(() => (guestMode ? null : readConnectionsMemory(cacheKey, kind, currentUserId)));
  const [items, setItems] = useState(() => initial?.items || []);
  // Accounts beyond the kept copy, so its count is right from the start.
  const [moreThanKept, setMoreThanKept] = useState(() => initial?.more || 0);
  // Whose list `items` is, and when it was read live (0: a kept copy).
  const shownRef = useRef({ key: initial ? cacheKey : "", savedAt: initial?.savedAt || 0 });
  const [loading, setLoading] = useState(() => !guestMode && !initial?.items?.length);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [blockedUsers, setBlockedUsers] = useState(readBlockedUsers);
  const [shownCount, setShownCount] = useState(() => (placeRef?.current?.userId === currentUserId && placeRef.current[kind]) || CONNECTIONS_PAGE_SIZE);
  const { followedUsers, toggleFollow } = useExploreFollows(currentUserId);

  useEffect(() => {
    function handleGuestModeChanged() {
      setGuestMode(isGuestMode());
    }

    window.addEventListener(GUEST_MODE_CHANGED_EVENT, handleGuestModeChanged);
    return () => window.removeEventListener(GUEST_MODE_CHANGED_EVENT, handleGuestModeChanged);
  }, []);

  // Every change to the list on screen is kept too, under the account it
  // belongs to and with the time it was really read.
  useEffect(() => {
    if (guestMode || shownRef.current.key !== cacheKey) return;
    writeConnectionsMemory(cacheKey, kind, currentUserId, { items, more: moreThanKept, savedAt: shownRef.current.savedAt });
  }, [cacheKey, currentUserId, guestMode, items, kind, moreThanKept]);

  function showLive(nextItems) {
    shownRef.current = { key: cacheKey, savedAt: Date.now() };
    setItems(nextItems);
    setMoreThanKept(0);
  }

  async function load(options = {}) {
    if (guestMode) {
      setItems([]);
      setLoading(false);
      setRefreshing(false);
      setError("");
      return;
    }

    const force = Boolean(options.force);
    const currentCache = readConnectionsMemory(cacheKey, kind, currentUserId);
    // A list that has answered before stays as it is meanwhile, also when it
    // is empty: its number never turns back into a loading shape.
    const answered = shownRef.current.key === cacheKey && shownRef.current.savedAt > 0;
    const hasCachedItems = Boolean(currentCache?.items?.length || items.length || answered);
    const fresh = currentCache?.items?.length && Date.now() - currentCache.savedAt < CONNECTIONS_MEMORY_TTL;

    if (fresh && !force) {
      setLoading(false);
      setRefreshing(false);
      setError("");
      return;
    }

    if (hasCachedItems) {
      setLoading(false);
      setRefreshing(true);
    } else {
      setLoading(true);
      setRefreshing(false);
    }

    try {
      setError("");
      const nextItems = await fetchExploreConnections(kind, currentUserId);
      if (options.keepPlace?.()) {
        const seen = peopleOnScreen();
        showLive((current) => peopleInPlace(current, nextItems, seen, (item) => getConnectionIdentity(item).key));
      } else {
        showLive(nextItems);
      }
    } catch (err) {
      setError(hasCachedItems ? "" : inlineErrorMessage(err, "Unable to load connections."));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  useEffect(() => {
    let active = true;

    async function loadActive() {
      if (guestMode) {
        setItems([]);
        setLoading(false);
        setRefreshing(false);
        setError("");
        return;
      }

      const currentCache = readConnectionsMemory(cacheKey, kind, currentUserId);
      const hasCachedItems = Boolean(currentCache?.items?.length);
      const fresh = hasCachedItems && Date.now() - currentCache.savedAt < CONNECTIONS_MEMORY_TTL;

      if (hasCachedItems) {
        shownRef.current = { key: cacheKey, savedAt: currentCache.savedAt };
        setItems(currentCache.items);
        setMoreThanKept(currentCache.more || 0);
        setLoading(false);
        setRefreshing(!fresh);
      } else if (shownRef.current.key !== cacheKey) {
        // Another account's list never stays on screen.
        setItems([]);
        setMoreThanKept(0);
      }

      if (fresh) {
        setRefreshing(false);
        return;
      }

      try {
        if (!hasCachedItems) {
          setLoading(true);
          setRefreshing(false);
        } else {
          setRefreshing(true);
        }
        setError("");
        const nextItems = await fetchExploreConnections(kind, currentUserId);
        if (active) showLive(nextItems);
      } catch (err) {
        if (active) {
          setError(hasCachedItems ? "" : inlineErrorMessage(err, "Unable to load connections."));
        }
      } finally {
        if (active) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    }

    loadActive();
    if (!guestMode) {
      fetchBlockedIdentityKeys()
        .then((blocked) => {
          if (active) setBlockedUsers(new Set(blocked));
        })
        .catch(() => {});
    }

    return () => {
      active = false;
    };
    // showLive only uses the values listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey, currentUserId, guestMode, kind]);

  useEffect(() => {
    function handleFollowChanged(event) {
      const { userId, identityKey, identityType, identityId, active } = event.detail || {};
      const targetKey = identityKey || getIdentityKey(identityType || "profile", identityId || userId || "");
      if (!targetKey) {
        return;
      }

      setItems((current) => current.map((item) => (getConnectionIdentity(item).key === targetKey ? { ...item, isFollowing: active } : item)));

      load({ force: true });
    }

    window.addEventListener(EXPLORE_FOLLOW_CHANGED_EVENT, handleFollowChanged);
    return () => window.removeEventListener(EXPLORE_FOLLOW_CHANGED_EVENT, handleFollowChanged);
    // load is intentionally kept local so follow events force only this
    // connection cache; cacheKey: the list of the account signed in now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey, kind]);

  async function followUser(target) {
    const targetIdentity = getConnectionIdentity(typeof target === "object" ? target : { user_id: target });
    const targetItem = items.find((item) => getConnectionIdentity(item).key === targetIdentity.key);
    const active = await toggleFollow(targetIdentity);
    showToast(active ? "You're now connected" : "Connection removed.", "success", {
      actionLabel: "Undo",
      onAction: async () => {
        await toggleFollow(targetIdentity);
        load({ force: true });
      },
    });

    if (active && targetItem) {
      setItems((current) => {
        if (kind === "discover") {
          return current.filter((item) => getConnectionIdentity(item).key !== targetIdentity.key);
        }

        if (kind === "followers") {
          return current.filter((item) => getConnectionIdentity(item).key !== targetIdentity.key);
        }

        return current.map((item) => (getConnectionIdentity(item).key === targetIdentity.key ? { ...item, isFollowing: true, status: "Connected" } : item));
      });
    }

    load({ force: true });
  }

  async function blockUser(target) {
    const targetIdentity = getConnectionIdentity(typeof target === "object" ? target : { user_id: target });
    const blockedItem = items.find((item) => getConnectionIdentity(item).key === targetIdentity.key);
    if (!confirmAction(i18nText("exploreMessagesFix.blockConfirm", { name: connectionName(blockedItem || target) }))) return;
    const previous = new Set(blockedUsers);
    const optimistic = new Set(blockedUsers);
    optimistic.add(targetIdentity.key);
    writeBlockedUsers(optimistic);
    setBlockedUsers(optimistic);

    try {
      const synced = await blockExploreIdentity(targetIdentity, "blocked from Explore connections");
      setBlockedUsers(new Set(synced));
    } catch (error) {
      // One toast: the failure. The account stays visible.
      writeBlockedUsers(previous);
      setBlockedUsers(previous);
      showToast(shortErrorToast(error, i18nText("exploreMessagesFix.blockFailedToast")), "danger");
      return;
    }

    showToast("Account blocked.", "danger", {
      actionLabel: "Undo",
      onAction: async () => {
        setBlockedUsers((current) => {
          const next = new Set(current);
          next.delete(targetIdentity.key);
          writeBlockedUsers(next);
          return next;
        });
        await unblockExploreIdentity(targetIdentity).catch(() => null);
        if (blockedItem) {
          setItems((current) => (current.some((item) => getConnectionIdentity(item).key === targetIdentity.key) ? current : [blockedItem, ...current]));
        }
      },
    });
  }

  async function removeUser(target) {
    const targetIdentity = getConnectionIdentity(typeof target === "object" ? target : { user_id: target });
    const removedItem = items.find((item) => getConnectionIdentity(item).key === targetIdentity.key);

    // Followers -> Remove: the person stops following you (server side).
    if (kind === "followers") {
      const followerId = removedItem?.user_id || (typeof target === "object" ? target.user_id : "") || targetIdentity.id;
      if (!followerId || targetIdentity.type === "space") return;
      if (!confirmAction(i18nText("exploreMessagesFix.removeFollowerConfirm", { name: connectionName(removedItem || target) }))) return;
      try {
        await removeFollower(followerId);
        setItems((current) => current.filter((item) => getConnectionIdentity(item).key !== targetIdentity.key));
        showToast(i18nText("exploreMessagesFix.followerRemovedToast"), "success");
      } catch (error) {
        showToast(shortErrorToast(error, i18nText("exploreMessagesFix.removeFollowerFailedToast")), "danger");
      }
      return;
    }
    const wasFollowing = followedUsers.has(targetIdentity.key) || followedUsers.has(targetIdentity.id) || removedItem?.isFollowing;

    if (wasFollowing) {
      await toggleFollow(targetIdentity);
    }

    setItems((current) => current.filter((item) => getConnectionIdentity(item).key !== targetIdentity.key));
    showToast("Removed from this list", "info", {
      actionLabel: "Undo",
      onAction: async () => {
        if (removedItem) {
          setItems((current) => (current.some((item) => getConnectionIdentity(item).key === targetIdentity.key) ? current : [removedItem, ...current]));
        }

        if (wasFollowing) {
          await toggleFollow(targetIdentity);
          load({ force: true });
        }
      },
    });
  }

  const visibleItems = (guestMode ? [] : items)
    .filter((item) => !blockedUsers.has(getConnectionIdentity(item).key))
    .map((item) => {
      const identity = getConnectionIdentity(item);
      return { ...item, identityKey: identity.key, isFollowing: followedUsers.has(identity.key) || followedUsers.has(identity.id) || item.isFollowing };
    });

  return {
    items: visibleItems.slice(0, shownCount),
    totalCount: visibleItems.length + (visibleItems.length ? moreThanKept : 0),
    hasMoreItems: visibleItems.length > shownCount,
    showMore: () => {
      const next = shownCount + CONNECTIONS_PAGE_SIZE;
      if (placeRef) {
        const previous = placeRef.current?.userId === currentUserId ? placeRef.current : {};
        placeRef.current = { ...previous, userId: currentUserId, [kind]: next };
      }
      setShownCount(next);
    },
    loading,
    isInitialLoading: loading && visibleItems.length === 0,
    refreshing,
    isRefreshing: refreshing,
    error,
    // keepPlace(): asked when the list arrives. True: the people on the
    // screen stay where they are (peopleInPlace.js).
    reload: ({ keepPlace } = {}) => load({ force: true, keepPlace }),
    followUser,
    blockUser,
    removeUser,
  };
}
