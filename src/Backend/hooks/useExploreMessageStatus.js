import { useEffect, useMemo, useRef, useState } from "react";

import {
  dedupeExploreConversations,
  EXPLORE_MESSAGE_CACHE_CLEARED_EVENT,
  EXPLORE_MESSAGE_ACTIVITY_EVENT,
  EXPLORE_MESSAGE_EVENT,
  fetchExploreConversations,
  fetchExploreMessageActivity,
  markExploreMessagesDelivered,
  readCachedExploreConversations,
  subscribeToExploreInstantDelivery,
  subscribeToExploreMessages,
} from "../services/explore/messageService";
import { LIVE_CONNECTION_RESTORED_EVENT } from "../lib/liveConnection.js";
import { hurryLiveReads } from "../lib/requestScheduler.js";
import { newMessageCount, withArrivedMessages } from "../services/explore/messageInboxModels.js";
import { isBannerContextActive } from "../services/notificationBannerService";
import { readExploreSettings } from "../services/explore/preferencesService";
import { readBlockedUsers } from "../services/explore/safetyService";
import {
  EXPLORE_MESSAGE_SEEN_SCOPE,
  readNotificationScopeVisitedAt,
  subscribeNotificationSeen,
} from "../services/notificationSeenStore";

function isFreshActivity(item) {
  return Date.now() - new Date(item.updatedAt || 0).getTime() < 15000;
}
// How long an instant copy may wait for a read that includes it.
const ARRIVED_KEEP_MS = 10_000;
const MESSAGE_STATUS_CACHE = new Map();
// The Explore header and the bottom tab both use this hook: one realtime
// event or resume refreshes the inbox once for both.
const MESSAGE_STATUS_INFLIGHT = new Map();

function getCachedStatus(userId = "") {
  return MESSAGE_STATUS_CACHE.get(userId) || { conversations: [], loadedAt: 0 };
}

// force: a fresh read even while one is under way (that one may have started
// before a read receipt was saved).
function loadStatusConversations(userId = "", { force = false } = {}) {
  const pending = MESSAGE_STATUS_INFLIGHT.get(userId);
  if (pending && !force) return pending;
  const request = fetchExploreConversations(userId)
    .then((items) => {
      const deduped = dedupeExploreConversations(items);
      MESSAGE_STATUS_CACHE.set(userId, { conversations: deduped, loadedAt: Date.now() });
      return deduped;
    })
    .finally(() => MESSAGE_STATUS_INFLIGHT.delete(userId));
  MESSAGE_STATUS_INFLIGHT.set(userId, request);
  return request;
}

// Until the first fetch: the inbox this phone saved last time, so the badge
// is right from the first frame after a cold start.
function initialConversations(userId = "") {
  const cached = getCachedStatus(userId).conversations;
  if (cached.length || !userId) return cached;
  try {
    return dedupeExploreConversations(readCachedExploreConversations(userId));
  } catch {
    return [];
  }
}

export function useExploreMessageStatus(currentUserId = "") {
  const [conversations, setConversations] = useState(() => initialConversations(currentUserId));
  const conversationsRef = useRef(conversations);
  conversationsRef.current = conversations;
  const [activity, setActivity] = useState(() => fetchExploreMessageActivity());
  const [messagesVisitedAt, setMessagesVisitedAt] = useState(() => readNotificationScopeVisitedAt(EXPLORE_MESSAGE_SEEN_SCOPE));

  // Kept per account, and the bottom tabs are on screen before the app knows
  // who is signed in: read it again for that person. Without this the Explore
  // tab counted messages already looked at after every restart, with nothing
  // inside Explore to match the number.
  useEffect(() => {
    const readVisitedAt = () => setMessagesVisitedAt(readNotificationScopeVisitedAt(EXPLORE_MESSAGE_SEEN_SCOPE));
    readVisitedAt();
    return subscribeNotificationSeen((event) => {
      if (event.detail?.scope === EXPLORE_MESSAGE_SEEN_SCOPE || event.detail?.scope === "*") readVisitedAt();
    });
  }, [currentUserId]);

  useEffect(() => {
    // Instant copies a finished read may not know yet.
    let arrived = [];
    let unsavedTimer = 0;

    function reloadMessages(options) {
      if (!currentUserId) return;
      loadStatusConversations(currentUserId, options)
        .then((items) => {
          arrived = arrived.filter((message) => Date.now() - message.at < ARRIVED_KEEP_MS);
          const next = withArrivedMessages(items, arrived);
          setConversations(next);
          // Still not saved: it is asked once more, and then no longer counted
          // (the sender's phone could not send it).
          window.clearTimeout(unsavedTimer);
          if (next.some((conversation, index) => conversation !== items[index])) {
            unsavedTimer = window.setTimeout(() => reloadMessages({ force: true }), ARRIVED_KEEP_MS);
          }
        })
        .catch(() => {
          setConversations(getCachedStatus(currentUserId).conversations || []);
        });
    }

    // Back from the background: messages that arrived meanwhile (realtime
    // was asleep) show on the badge at once, and their senders see
    // Delivered.
    function reloadWhenVisible() {
      if (document.visibilityState !== "visible") return;
      reloadMessages();
      markExploreMessagesDelivered();
    }

    // A live change: always a fresh read (one already under way may have
    // started before this change), a moment later so a burst is one read.
    let liveTimer = 0;
    function reloadForLiveChange() {
      hurryLiveReads();
      window.clearTimeout(liveTimer);
      liveTimer = window.setTimeout(() => reloadMessages({ force: true }), 120);
    }

    // This hook is on every screen (the bottom tabs use it), so a message
    // is stamped Delivered the moment it reaches this phone, whichever
    // screen is open. It used to happen only with Messages open, so the
    // sender saw "Sent" until then.
    function handleLiveChange(payload = {}) {
      const row = payload?.new;
      if (payload?.table === "explore_messages" && String(payload?.eventType || "").toUpperCase() === "INSERT"
        && row?.sender_id && row.sender_id !== currentUserId) {
        markExploreMessagesDelivered(row.conversation_id);
      }
      reloadForLiveChange();
    }

    // The sender's instant copy arrives before the saved row: the badge
    // goes up now, and the read that follows confirms the number.
    const countedInstant = new Set();
    function handleInstantMessage(row = {}) {
      const conversationId = row.conversation_id || row.conversationId;
      const senderId = row.sender_id || row.senderId;
      if (!conversationId || !senderId || senderId === currentUserId) return;
      if (row.id) {
        if (countedInstant.has(row.id)) return;
        countedInstant.add(row.id);
      }
      // Being read right now, in the open chat.
      if (isBannerContextActive(`conversation:${conversationId}`)) return;
      const createdAt = row.created_at || new Date().toISOString();
      arrived.push({ conversationId, createdAt, at: Date.now() });
      const known = conversationsRef.current.some((item) => item.id === conversationId);
      setConversations((current) => current.map((item) => (
        item.id === conversationId
          ? { ...item, unreadCount: Number(item.unreadCount || 0) + 1, updatedAt: new Date().toISOString() }
          : item
      )));
      hurryLiveReads();
      window.clearTimeout(liveTimer);
      // A first message from someone is counted as soon as it is saved.
      liveTimer = window.setTimeout(() => reloadMessages({ force: true }), known ? 1500 : 500);
    }

    // Live updates are back after a gap: what came meanwhile is read now.
    function reloadAfterGap() {
      reloadMessages({ force: true });
      markExploreMessagesDelivered();
    }

    function reloadActivity() {
      setActivity(fetchExploreMessageActivity());
    }

    function clearMessageStatusCache() {
      MESSAGE_STATUS_CACHE.clear();
      setConversations([]);
      setActivity([]);
    }

    const cachedStatus = getCachedStatus(currentUserId);
    setConversations(initialConversations(currentUserId));
    if (!cachedStatus.conversations.length || Date.now() - cachedStatus.loadedAt > 120000) {
      reloadMessages();
    }
    reloadActivity();
    // Whatever arrived while KunThai was closed is on this phone now.
    if (currentUserId) markExploreMessagesDelivered();
    const unsubscribeRealtime = subscribeToExploreMessages(currentUserId, handleLiveChange);
    const unsubscribeInstant = subscribeToExploreInstantDelivery(currentUserId, handleInstantMessage);
    // A chat opened anywhere (the inbox, a notification, a profile) and read:
    // it leaves the badge at once, and the inbox is read again once the
    // server has the receipt.
    function handleMessageEvent(event) {
      const detail = event?.detail || {};
      if (detail.type === "read" && detail.conversationId) {
        const zero = (items) => items.map((item) => (
          item.id === detail.conversationId ? { ...item, unreadCount: 0 } : item
        ));
        arrived = arrived.filter((message) => message.conversationId !== detail.conversationId);
        const cached = getCachedStatus(currentUserId);
        MESSAGE_STATUS_CACHE.set(currentUserId, { ...cached, conversations: zero(cached.conversations || []) });
        setConversations((current) => zero(current));
        return;
      }
      // A phone notification about a message, with KunThai open: counted now.
      if (detail.type === "native-push") {
        if (detail.route) reloadForLiveChange();
        return;
      }
      reloadMessages(detail.type === "read-saved" ? { force: true } : undefined);
    }
    window.addEventListener(EXPLORE_MESSAGE_EVENT, handleMessageEvent);
    window.addEventListener(EXPLORE_MESSAGE_ACTIVITY_EVENT, reloadActivity);
    window.addEventListener(EXPLORE_MESSAGE_CACHE_CLEARED_EVENT, clearMessageStatusCache);
    window.addEventListener("storage", reloadMessages);
    document.addEventListener("visibilitychange", reloadWhenVisible);
    // The internet is back: what was sent meanwhile arrives now.
    window.addEventListener("online", reloadWhenVisible);
    window.addEventListener(LIVE_CONNECTION_RESTORED_EVENT, reloadAfterGap);

    const interval = window.setInterval(reloadActivity, 30000);

    return () => {
      unsubscribeRealtime();
      unsubscribeInstant();
      window.clearTimeout(liveTimer);
      window.clearTimeout(unsavedTimer);
      window.removeEventListener(EXPLORE_MESSAGE_EVENT, handleMessageEvent);
      window.removeEventListener(EXPLORE_MESSAGE_ACTIVITY_EVENT, reloadActivity);
      window.removeEventListener(EXPLORE_MESSAGE_CACHE_CLEARED_EVENT, clearMessageStatusCache);
      window.removeEventListener("storage", reloadMessages);
      document.removeEventListener("visibilitychange", reloadWhenVisible);
      window.removeEventListener("online", reloadWhenVisible);
      window.removeEventListener(LIVE_CONNECTION_RESTORED_EVENT, reloadAfterGap);
      window.clearInterval(interval);
    };
  }, [currentUserId]);

  return useMemo(() => {
    const settings = readExploreSettings().messages;
    const unreadCount = newMessageCount(conversations, { visitedAt: messagesVisitedAt, blocked: readBlockedUsers(), currentUserId });
    const liveActivity = activity.find((item) => item.userId !== currentUserId && isFreshActivity(item));
    const activeConversation = conversations.find((conversation) => Date.now() - new Date(conversation.updatedAt || 0).getTime() < 5 * 60 * 1000);
    const visibleActivity = liveActivity && (
      (liveActivity.activity === "typing" && settings.showTypingStatus) ||
      (liveActivity.activity === "recording" && settings.allowVoiceNotes) ||
      (liveActivity.activity === "active" && settings.showActiveStatus)
    );

    return {
      unreadCount,
      activity: visibleActivity ? liveActivity.activity : "",
      active: Boolean(visibleActivity || (settings.showActiveStatus && activeConversation)),
    };
  }, [activity, conversations, currentUserId, messagesVisitedAt]);
}
