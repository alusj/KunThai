import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useAppReturn } from "./useAppReturn";
import { LIVE_CONNECTION_RESTORED_EVENT } from "../lib/liveConnection";
import {
  clearPendingConversationOpen,
  deleteExploreMessage,
  deleteExploreMessageForEveryone,
  dedupeExploreConversations,
  editExploreMessage,
  EXPLORE_MESSAGE_CACHE_CLEARED_EVENT,
  EXPLORE_OPEN_CONVERSATION_EVENT,
  EXPLORE_OPEN_SPACE_INBOX_EVENT,
  fetchExploreConversations,
  fetchNotificationConversation,
  fetchExploreMessagePage,
  markExploreMessagesDelivered,
  fetchExploreSpaceConversations,
  EXPLORE_MESSAGE_EVENT,
  markExploreConversationRead,
  peekPendingConversationOpen,
  readCachedExploreConversations,
  readCachedExploreMessages,
  readCachedExploreSpaceConversations,
  respondToExploreMessageRequest,
  sendExploreMessage,
  setExploreMessageActivity,
  spaceInboxCacheKey,
  startExploreConversation,
  startExploreSpaceConversation,
  subscribeToExploreInstantDelivery,
  takePrefetchedMessagePage,
  subscribeToExploreMessages,
  EXPLORE_INBOX_SAVED_EVENT,
} from "../services/explore/messageService";
import { setBannerContext } from "../services/notificationBannerService";
import { readExploreSettings } from "../services/explore/preferencesService";
import { blockExploreUser, fetchBlockedIdentityKeys, fetchBlockedUsers, readBlockedUsers } from "../services/explore/safetyService";
import {
  conversationTopicFields,
  filterBlockedConversations,
  acceptsInstantDelivery,
  isDirectConversationWith,
  splitMessageSections,
  unreadTotal,
  filterBlockedMessages,
  isBlockedMessageError,
  isConversationBlocked,
  mergeMessagePages,
  messageActionFields,
  oldestMessageCursor,
  reconcileLatestMessagePage,
  openingConversationMessages,
} from "../services/explore/messageInboxModels.js";
import { haptics, sounds } from "../services/feedbackService";
import { showToast } from "../services/toastService";
import { shortErrorToast } from "../services/friendlyErrorService";
import { t as i18nText } from "../../i18n/index";
import { startLiveShare } from "../../components/services/liveLocationShareService";

const CONVERSATION_SYNC_DELAY_MS = 700;

async function loadBlockedKeys() {
  // Person blocks first: the identity read merges into what that one stored.
  await fetchBlockedUsers().catch(() => null);
  return fetchBlockedIdentityKeys().catch(() => readBlockedUsers());
}

const MESSAGES_MEMORY = new Map();
const MESSAGE_TYPES = ["text", "image", "audio", "video", "location_request", "location_share", "system"];

function normalizeOutgoingMessage(input) {
  if (typeof input === "string") {
    return { body: input.trim(), mediaUrl: "", type: "text" };
  }

  const body = String(input?.body || "").trim();
  const mediaUrl = String(input?.media_url || input?.mediaUrl || "").trim();
  const metadata = input?.metadata && typeof input.metadata === "object" ? input.metadata : {};
  const requestedType = String(input?.type || input?.media_type || "").toLowerCase();
  const type = MESSAGE_TYPES.includes(requestedType)
    ? requestedType
    : mediaUrl
      ? "image"
      : "text";

  return {
    body,
    mediaUrl,
    metadata,
    type: mediaUrl || !["image", "audio", "video"].includes(type) ? type : "text",
    replyToId: input?.replyToId || "",
    replySnapshot: input?.replyToId ? input.replySnapshot || null : null,
  };
}

function getMessagePreview(message) {
  if (message.deletedAt) return "This message was deleted";
  if (message.type === "location_request") return "Location request";
  if (message.type === "location_share") return "Location sharing";
  if (message.body) return message.body;
  if (message.type === "image") return "Photo";
  if (message.type === "audio") return "Voice note";
  if (message.type === "video") return "Video";
  return "Message";
}

function normalizeIncomingMessage(row = {}) {
  return {
    id: row.id,
    conversationId: row.conversation_id || row.conversationId,
    senderId: row.sender_id || row.senderId,
    body: row.body || "",
    type: row.type || row.media_type || "text",
    mediaUrl: row.media_url || row.mediaUrl || "",
    metadata: typeof row.metadata === "string" ? safeParseObject(row.metadata) : row.metadata || {},
    read: Boolean(row.read),
    // When the recipient's app received it (Sent → Delivered → Seen).
    deliveredAt: row.delivered_at || row.deliveredAt || "",
    createdAt: row.created_at || row.createdAt || new Date().toISOString(),
    ...messageActionFields(row),
  };
}

function safeParseObject(value) {
  try {
    const parsed = JSON.parse(value || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function messagesLookLikeSamePending(localMessage = {}, remoteMessage = {}) {
  const localTime = new Date(localMessage.createdAt || 0).getTime();
  const remoteTime = new Date(remoteMessage.createdAt || 0).getTime();
  const timeClose = Number.isFinite(localTime) && Number.isFinite(remoteTime) && Math.abs(localTime - remoteTime) < 10_000;
  const localIsOptimistic = localMessage.pending ||
    String(localMessage.id || "").startsWith("pending-message") ||
    String(localMessage.id || "").startsWith("message-");

  return Boolean(
    localIsOptimistic &&
      timeClose &&
      localMessage.conversationId === remoteMessage.conversationId &&
      localMessage.senderId === remoteMessage.senderId &&
      (localMessage.body || "") === (remoteMessage.body || "") &&
      (localMessage.type || "text") === (remoteMessage.type || "text") &&
      (localMessage.mediaUrl || "") === (remoteMessage.mediaUrl || ""),
  );
}

function mergeMessageList(messages = [], incomingMessage = {}) {
  if (!incomingMessage?.id && !incomingMessage?.conversationId) return messages;
  const exactIndex = messages.findIndex((message) => message.id === incomingMessage.id);
  if (exactIndex >= 0) {
    return messages.map((message, index) => (index === exactIndex ? { ...message, ...incomingMessage, pending: false, instant: Boolean(incomingMessage.instant) } : message));
  }

  const pendingIndex = messages.findIndex((message) => messagesLookLikeSamePending(message, incomingMessage));
  if (pendingIndex >= 0) {
    return messages.map((message, index) => (index === pendingIndex ? { ...message, ...incomingMessage, pending: false } : message));
  }

  return [...messages, incomingMessage].sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0));
}

function getOtherParticipant(conversation, currentUserId) {
  if (conversation?.counterpart) return conversation.counterpart;
  const otherId = conversation?.participantIds?.find((id) => id !== currentUserId);
  return conversation?.participants?.[otherId] || { userId: otherId || "" };
}

// Whether a message came from the other side of the thread. In a Space inbox
// "the other side" is the customer; every team member's reply is our side.
function isIncomingMessage(conversation, message, currentUserId) {
  if (conversation?.spaceInbox) return message?.senderId === conversation.customerId;
  return message?.senderId !== currentUserId;
}

function activeSpaceIdOf(profile) {
  if (!profile) return "";
  const isSpace = profile.identityType === "space" || profile.accountType === "space";
  return isSpace ? profile.spaceId || profile.identityId || "" : "";
}

function formatSharedLocationMessage(location = {}) {
  const label = location.label || location.address || location.name || "Selected location";
  const coordinates = location.coordinatesLabel ||
    (Number.isFinite(Number(location.lat)) && Number.isFinite(Number(location.lng))
      ? `${Number(location.lat).toFixed(6)}, ${Number(location.lng).toFixed(6)}`
      : "");
  return `Shared location: ${label}${coordinates ? ` (${coordinates})` : ""}.`;
}

function buildSharedLocationMetadata(location = {}) {
  const lat = Number(location.lat ?? location.latitude);
  const lng = Number(location.lng ?? location.longitude);
  return {
    address: location.address || location.label || location.name || "Shared location",
    coordinatesLabel: location.coordinatesLabel || (Number.isFinite(lat) && Number.isFinite(lng) ? `${lat.toFixed(6)}, ${lng.toFixed(6)}` : ""),
    lat: Number.isFinite(lat) ? lat : null,
    lng: Number.isFinite(lng) ? lng : null,
    name: location.name || "Shared location",
    // Rendered in the reader's language (see locationMessageParts).
    textKey: "locationShare",
  };
}

function parseLocationFromMessageBody(body = "") {
  const match = String(body || "").match(/\((-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)\)/);
  if (!match) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

function friendlyMessageError(err) {
  if (isBlockedMessageError(err)) return i18nText("exploreMessagesFix.cannotMessage");
  const message = String(err?.message || "");
  if (message.toLowerCase().includes("uuid") || message.includes("__")) {
    return "We could not open that conversation. Please try starting the chat again.";
  }
  return message || "Unable to load messages.";
}

function mergeConversationUpdate(existing = {}, row = {}) {
  return {
    ...existing,
    id: row.id || existing.id,
    createdBy: row.created_by || row.createdBy || existing.createdBy || "",
    participantIds: row.participant_ids || row.participantIds || existing.participantIds || [],
    participants: { ...(existing.participants || {}), ...(row.participants || {}) },
    request: row.request ?? existing.request ?? false,
    updatedAt: row.updated_at || row.updatedAt || existing.updatedAt || new Date().toISOString(),
    // The item or service a UrMall / Services chat is about (a realtime row
    // carries the columns; a partial update keeps what is known).
    ...("topic_kind" in row || "topicKind" in row ? conversationTopicFields(row) : {}),
  };
}

export function useExploreMessages(currentProfile, initialRecipient) {
  const currentUserId = currentProfile?.userId || "";
  // Acting as a Space, Messages is that Space's shared inbox (every team
  // member who can reply sees the same threads); otherwise the personal inbox.
  const spaceId = activeSpaceIdOf(currentProfile);
  const cacheKey = spaceInboxCacheKey(currentUserId, spaceId);
  const loadConversations = () => (spaceId
    ? fetchExploreSpaceConversations(spaceId, currentUserId)
    : fetchExploreConversations(currentUserId));
  const markReadRef = useRef(null);
  const markRead = (conversation) => markExploreConversationRead(conversation.id, currentUserId, conversation.spaceInbox
    ? { cacheKey, fromSenderId: conversation.customerId }
    : {});
  markReadRef.current = markRead;
  const initialConversations = useMemo(() => {
    const stored = spaceId
      ? readCachedExploreSpaceConversations(currentUserId, spaceId)
      : readCachedExploreConversations(currentUserId);
    const memory = MESSAGES_MEMORY.get(cacheKey)?.conversations || [];
    // The app-wide badge refreshes the stored inbox even with Messages
    // unmounted. An older in-memory copy must not hide a newly arrived row.
    if (!stored.length) return memory;
    const ids = new Set(stored.map((item) => item.id));
    return dedupeExploreConversations([...memory.filter((item) => ids.has(item.id)), ...stored]);
  }, [cacheKey, currentUserId, spaceId]);
  const [activeConversation, setActiveConversation] = useState(null);
  const [conversations, setConversationState] = useState(() => dedupeExploreConversations(initialConversations));
  const [loading, setLoading] = useState(() => Boolean(currentUserId && !initialConversations.length));
  const [conversationLoading, setConversationLoading] = useState(false);
  const [error, setError] = useState("");
  const [messages, setMessages] = useState([]);
  const [pendingMessageKeys, setPendingMessageKeys] = useState(new Set());
  // A chat opened from a profile before the server has confirmed it: the
  // first message waits for that (usually well under a second).
  const openingRef = useRef(null);
  // The account or Space the screen was last reset for (see the reset below).
  const resetCacheKeyRef = useRef(cacheKey);
  const reloadRef = useRef(null);
  const [blockedKeys, setBlockedKeys] = useState(() => readBlockedUsers());
  const blockedKeysRef = useRef(blockedKeys);
  blockedKeysRef.current = blockedKeys;
  // Messages already counted as unread (an instant copy, then its saved row).
  const countedIncomingRef = useRef(new Set());
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);
  const loadingOlderRef = useRef(false);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const syncTimerRef = useRef(0);
  const conversationsRef = useRef(conversations);
  const activeConversationRef = useRef(activeConversation);
  const lookupRef = useRef(null);
  const threadReadRef = useRef(0);
  const inboxReadRef = useRef(0);

  function setConversationList(nextValue) {
    setConversationState((current) => {
      const resolved = typeof nextValue === "function" ? nextValue(current) : nextValue;
      const deduped = dedupeExploreConversations(resolved || []);
      conversationsRef.current = deduped;
      return deduped;
    });
  }

  // Several realtime events often arrive together (a message, the
  // conversation's updated_at, a read flag): refresh the inbox once after
  // they settle instead of once per event.
  function scheduleConversationSync(delay = CONVERSATION_SYNC_DELAY_MS) {
    window.clearTimeout(syncTimerRef.current);
    syncTimerRef.current = window.setTimeout(refreshInbox, delay);
  }

  function patchConversation(conversationId, patch) {
    setConversationList((current) => current.map((conversation) => (
      conversation.id === conversationId
        ? { ...conversation, ...(typeof patch === "function" ? patch(conversation) : patch) }
        : conversation
    )));
  }

  useEffect(() => () => {
    window.clearTimeout(syncTimerRef.current);
    threadReadRef.current += 1;
    inboxReadRef.current += 1;
    lookupRef.current = null;
  }, [cacheKey]);

  // The block list hides blocked people's conversations and messages.
  useEffect(() => {
    if (!currentUserId) return undefined;
    let active = true;
    loadBlockedKeys().then((keys) => {
      if (active && keys) setBlockedKeys(new Set(keys));
    });
    return () => {
      active = false;
    };
  }, [currentUserId]);

  useEffect(() => {
    activeConversationRef.current = activeConversation;
  }, [activeConversation]);

  // The banner system suppresses "new message" banners for the conversation
  // currently on screen.
  useEffect(() => {
    const conversationId = activeConversation?.id;
    if (!conversationId) return undefined;
    setBannerContext(`conversation:${conversationId}`, true);
    return () => setBannerContext(`conversation:${conversationId}`, false);
  }, [activeConversation?.id]);

  // A new thread may not be in this device's inbox yet. Resolve just the
  // tapped thread while the inbox loads, including the identity it belongs to.
  useLayoutEffect(() => {
    function show(conversation) {
      if (!conversation || conversation.id !== peekPendingConversationOpen()) return;
      if (!isConversationBlocked(conversation, blockedKeysRef.current, currentUserId)) {
        const targetSpaceId = conversation.spaceInbox ? conversation.spaceId : "";
        if (targetSpaceId !== spaceId) {
          window.dispatchEvent(new CustomEvent(EXPLORE_OPEN_SPACE_INBOX_EVENT, { detail: { spaceId: targetSpaceId, conversationId: conversation.id } }));
          return;
        }
        openConversation(conversation);
      }
      clearPendingConversationOpen();
      lookupRef.current = null;
    }
    function tryOpenPendingConversation() {
      const pendingId = peekPendingConversationOpen();
      if (!currentUserId || !pendingId) return;
      const found = conversationsRef.current.find((conversation) => conversation.id === pendingId);
      if (found) return show(found);
      if (lookupRef.current?.id === pendingId) return;
      const lookup = { id: pendingId };
      lookupRef.current = lookup;
      fetchNotificationConversation(pendingId, currentUserId, spaceId).then((conversation) => {
        if (lookupRef.current === lookup) show(conversation);
      }).catch(() => {});
    }

    tryOpenPendingConversation();
    window.addEventListener(EXPLORE_OPEN_CONVERSATION_EVENT, tryOpenPendingConversation);
    return () => window.removeEventListener(EXPLORE_OPEN_CONVERSATION_EVENT, tryOpenPendingConversation);
    // Recheck a missing target when the inbox read supplies it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey, conversations, currentUserId, spaceId]);

  useEffect(() => {
    conversationsRef.current = initialConversations;
    setConversationState(initialConversations);
    // Only a switch of account or Space closes the open chat. On the first
    // run nothing is open yet, except a chat a notification tap (or Message
    // on a profile) has just opened: closing it here sent a tap that had to
    // start KunThai to the inbox instead of the chat.
    if (resetCacheKeyRef.current !== cacheKey) {
      setActiveConversation(null);
      setMessages([]);
      setConversationLoading(false);
    }
    resetCacheKeyRef.current = cacheKey;
    setPendingMessageKeys(new Set());
    setError("");
    setLoading(Boolean(currentUserId && !initialConversations.length));
  }, [cacheKey, currentUserId, initialConversations]);

  useEffect(() => {
    function clearMessageMemory() {
      threadReadRef.current += 1;
      inboxReadRef.current += 1;
      lookupRef.current = null;
      MESSAGES_MEMORY.clear();
      conversationsRef.current = [];
      setConversationState([]);
      setActiveConversation(null);
      setMessages([]);
      setConversationLoading(false);
      setPendingMessageKeys(new Set());
    }

    window.addEventListener(EXPLORE_MESSAGE_CACHE_CLEARED_EVENT, clearMessageMemory);
    return () => window.removeEventListener(EXPLORE_MESSAGE_CACHE_CLEARED_EVENT, clearMessageMemory);
  }, []);

  useEffect(() => {
    if (!currentUserId) return;
    const currentMemory = MESSAGES_MEMORY.get(cacheKey) || {};
    const messagesByConversation = { ...(currentMemory.messagesByConversation || {}) };

    if (activeConversation?.id) {
      messagesByConversation[activeConversation.id] = messages;
    }

    MESSAGES_MEMORY.set(cacheKey, {
      ...currentMemory,
      conversations: dedupeExploreConversations(conversations),
      messagesByConversation,
    });
  }, [activeConversation?.id, cacheKey, conversations, currentUserId, messages]);

  function cacheConversationMessages(conversationId, nextMessages) {
    if (!currentUserId || !conversationId) return;
    const currentMemory = MESSAGES_MEMORY.get(cacheKey) || {};
    MESSAGES_MEMORY.set(cacheKey, {
      ...currentMemory,
      messagesByConversation: {
        ...(currentMemory.messagesByConversation || {}),
        [conversationId]: nextMessages,
      },
    });
  }

  async function reload() {
    if (!currentUserId) {
      setConversationList([]);
      setMessages([]);
      setLoading(false);
      return;
    }

    // On resume, catch the open chat up in parallel with the inbox. The
    // message request must never wait on every other conversation's profile.
    if (activeConversation?.id && !activeConversation.opening) {
      refreshThread(activeConversation, messagesRef.current, true);
    }
    setLoading(!conversationsRef.current.length);
    setError("");
    return refreshInbox();
  }

  async function refreshInbox() {
    const request = ++inboxReadRef.current;
    try {
      const next = await loadConversations();
      if (request === inboxReadRef.current) setConversationList(next);
    } catch (err) {
      if (request === inboxReadRef.current) setError(friendlyMessageError(err));
    } finally {
      if (request === inboxReadRef.current) setLoading(false);
    }
  }

  useEffect(() => {
    reload();
    // Opening a conversation performs its own stale-first fetch; re-running the
    // full inbox loader here would duplicate the message request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey]);

  // The personal inbox loaded elsewhere (the message badge on resume, a
  // push) shows here at once, without a second request.
  useEffect(() => {
    if (spaceId || !currentUserId) return undefined;
    const handleInboxSaved = (event) => {
      if (event?.detail?.userId !== currentUserId || !Array.isArray(event.detail.conversations)) return;
      setConversationList(event.detail.conversations);
      setLoading(false);
    };
    window.addEventListener(EXPLORE_INBOX_SAVED_EVENT, handleInboxSaved);
    return () => window.removeEventListener(EXPLORE_INBOX_SAVED_EVENT, handleInboxSaved);
    // setConversationList only writes state and a ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUserId, spaceId]);

  useEffect(() => {
    const recipientSpaceId = initialRecipient?.identityType === "space" || initialRecipient?.accountType === "space"
      ? initialRecipient?.spaceId || initialRecipient?.identityId || ""
      : initialRecipient?.spaceId || "";
    if (recipientSpaceId || initialRecipient?.userId || initialRecipient?.username) {
      // Messaging a Space opens the thread with the Space itself (its team
      // answers), never a direct chat with the owner. Acting as a Space,
      // messaging a person opens that person's thread in the Space inbox.
      // The chat opens at once (Message on a profile goes straight to it, never
      // through the inbox): the saved thread with this person when there is
      // one, otherwise an empty thread under their name. The server then
      // confirms the conversation and the latest messages arrive in place.
      const viewKey = `opening:${recipientSpaceId || initialRecipient.userId || initialRecipient.username}`;
      const known = !recipientSpaceId && !spaceId && initialRecipient.userId
        ? conversationsRef.current.find((conversation) => isDirectConversationWith(conversation, currentUserId, initialRecipient.userId))
        : null;
      const knownMessages = known ? getOpeningMessages(known) : [];
      setActiveConversation(known
        ? { ...known, viewKey }
        : {
          id: viewKey,
          viewKey,
          opening: true,
          participantIds: [currentUserId, initialRecipient.userId].filter(Boolean),
          participants: initialRecipient.userId ? { [initialRecipient.userId]: initialRecipient } : {},
          counterpart: { ...initialRecipient, userId: initialRecipient.userId || "" },
          spaceId: recipientSpaceId || spaceId || "",
        });
      setMessages(knownMessages);
      setConversationLoading(!knownMessages.length);

      const opening = recipientSpaceId
        ? startExploreSpaceConversation(currentProfile, { ...initialRecipient, spaceId: recipientSpaceId })
        : spaceId
          ? startExploreSpaceConversation(currentProfile, { spaceId }, { customerUserId: initialRecipient.userId, customer: initialRecipient })
          : startExploreConversation(currentProfile, initialRecipient);
      openingRef.current = { viewKey, promise: opening };
      opening.then(async (conversation) => {
        if (activeConversationRef.current?.viewKey !== viewKey) return;
        activeConversationRef.current = { ...conversation, viewKey };
        setActiveConversation({ ...conversation, viewKey });
        const page = await fetchExploreMessagePage(conversation.id, cacheKey);
        if (activeConversationRef.current?.viewKey !== viewKey) return;
        setMessages((current) => mergeMessagePages(current.filter((message) => !message.pending), page.messages));
        setHasOlderMessages(page.hasMore);
        cacheConversationMessages(conversation.id, page.messages);
        setConversationLoading(false);
        scheduleConversationSync(0);
      }).catch((err) => {
        setConversationLoading(false);
        setError(friendlyMessageError(err));
      });
    }
    // Only the target recipient identity should open the initial chat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialRecipient?.userId, initialRecipient?.username, initialRecipient?.spaceId]);

  useEffect(() => {
    function syncConversationsQuietly() {
      scheduleConversationSync();
    }

    function applyMessageUpdate(updatedMessage) {
      if (activeConversationRef.current?.id === updatedMessage.conversationId) {
        setMessages((current) => {
          if (!current.some((message) => message.id === updatedMessage.id)) return current;
          const nextMessages = current.map((message) => (message.id === updatedMessage.id ? { ...message, ...updatedMessage, pending: false } : message));
          cacheConversationMessages(updatedMessage.conversationId, nextMessages);
          return nextMessages;
        });
      }
      setConversationList((current) => current.map((conversation) => (
        conversation.id === updatedMessage.conversationId && conversation.lastMessage?.id === updatedMessage.id
          ? { ...conversation, lastMessage: { ...conversation.lastMessage, ...updatedMessage }, preview: getMessagePreview(updatedMessage) }
          : conversation
      )));
    }

    function applyIncomingMessage(incomingMessage) {
      if (!incomingMessage?.conversationId) return false;
      // Received here: the sender's bubble moves from Sent to Delivered.
      if (incomingMessage.senderId && incomingMessage.senderId !== currentUserId && !incomingMessage.instant) {
        markExploreMessagesDelivered(incomingMessage.conversationId);
      }
      const preview = getMessagePreview(incomingMessage);
      // An instant copy and then its saved row: the unread count goes up once.
      const alreadyCounted = countedIncomingRef.current.has(incomingMessage.id);
      if (incomingMessage.id) countedIncomingRef.current.add(incomingMessage.id);
      const conversationKnown = conversationsRef.current.some((conversation) => conversation.id === incomingMessage.conversationId);

      setConversationList((current) => {
        if (!conversationKnown) return current;

        return current
          .map((conversation) => {
            if (conversation.id !== incomingMessage.conversationId) return conversation;
            const unreadCount = isIncomingMessage(conversation, incomingMessage, currentUserId) && !alreadyCounted
              ? Number(conversation.unreadCount || 0) + (activeConversationRef.current?.id === incomingMessage.conversationId ? 0 : 1)
              : Number(conversation.unreadCount || 0);
            return {
              ...conversation,
              preview,
              lastMessage: incomingMessage,
              unreadCount,
              updatedAt: incomingMessage.createdAt,
            };
          })
          .sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
      });

      if (activeConversationRef.current?.id === incomingMessage.conversationId) {
        setMessages((current) => {
          const nextMessages = mergeMessageList(current, incomingMessage);
          cacheConversationMessages(incomingMessage.conversationId, nextMessages);
          return nextMessages;
        });
        // The chat is open, so the message is read now. The instant copy
        // gets here before the row is saved, when there is nothing yet to
        // mark; without this the saved row then stayed "Delivered" on the
        // sender's side until another message came.
        if (!incomingMessage.instant && isIncomingMessage(activeConversationRef.current, incomingMessage, currentUserId)) {
          markReadRef.current?.(activeConversationRef.current)?.catch?.(() => {});
        }
      }

      if (!conversationKnown) syncConversationsQuietly();
      return true;
    }

    function handleMessageEvent(payload = {}) {
      const detail = payload?.detail || payload;
      const incomingRow = detail?.message || detail?.new;
      const table = detail?.table || "";
      const eventType = String(detail?.eventType || "").toUpperCase();

      if (table === "explore_conversation_members") {
        syncConversationsQuietly();
        return;
      }

      if (table === "explore_conversations") {
        const conversationId = incomingRow?.id || detail?.old?.id;
        if (eventType === "DELETE") {
          setConversationList((current) => current.filter((conversation) => conversation.id !== conversationId));
          return;
        }

        const existing = conversationsRef.current.find((conversation) => conversation.id === conversationId);
        if (existing && incomingRow?.id) {
          const updated = mergeConversationUpdate(existing, incomingRow);
          setConversationList((current) => [updated, ...current.filter((conversation) => conversation.id !== updated.id)]);
          // A known conversation's row change (request accepted, updated_at)
          // is applied in place; only a new one needs the inbox refreshed.
          return;
        }
        syncConversationsQuietly();
        return;
      }

      if (detail?.type === "delete" || eventType === "DELETE") {
        const messageId = detail?.messageId || detail?.old?.id;
        const conversationId = detail?.conversationId || detail?.old?.conversation_id || detail?.old?.conversationId;
        const activeConversationId = activeConversationRef.current?.id;
        if (messageId && activeConversationId && (!conversationId || activeConversationId === conversationId)) {
          setMessages((current) => {
            const nextMessages = current.filter((message) => message.id !== messageId);
            cacheConversationMessages(activeConversationId, nextMessages);
            return nextMessages;
          });
        }
        syncConversationsQuietly();
        return;
      }

      // An edit, a delete for everyone or a read receipt changes a message
      // in place: no new-message preview or unread count.
      if (eventType === "UPDATE" && incomingRow?.id && (incomingRow.conversation_id || incomingRow.conversationId)) {
        applyMessageUpdate(normalizeIncomingMessage(incomingRow));
        return;
      }

      if (incomingRow?.conversation_id || incomingRow?.conversationId) {
        applyIncomingMessage(normalizeIncomingMessage(incomingRow));
        return;
      }

      // A phone notification about the open chat, with KunThai open.
      if (detail?.type === "native-push" && activeConversationRef.current?.id
        && detail.route === `conversation:${activeConversationRef.current.id}`) {
        refreshThread(activeConversationRef.current, messagesRef.current, true);
      }

      // Read receipts and local bookkeeping events change nothing the inbox
      // must refetch right away.
      if (detail?.type === "read") return;
      syncConversationsQuietly();
    }

    const unsubscribeRealtime = subscribeToExploreMessages(currentUserId, handleMessageEvent);
    const unsubscribeInstant = subscribeToExploreInstantDelivery(currentUserId, (row) => {
      if (!acceptsInstantDelivery(row, conversationsRef.current, currentUserId, blockedKeysRef.current)) return;
      applyIncomingMessage({ ...normalizeIncomingMessage(row), instant: true });
    });
    window.addEventListener(EXPLORE_MESSAGE_EVENT, handleMessageEvent);
    window.addEventListener("storage", handleMessageEvent);
    return () => {
      unsubscribeRealtime();
      unsubscribeInstant();
      window.removeEventListener(EXPLORE_MESSAGE_EVENT, handleMessageEvent);
      window.removeEventListener("storage", handleMessageEvent);
    };
    // The realtime channel stays stable for the active inbox; refs provide current UI state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey]);

  reloadRef.current = reload;
  useAppReturn(() => {
    if (currentUserId) reloadRef.current?.();
  });
  // Live updates are back after a gap (lib/liveConnection.js): what came
  // between the read above and that moment is read now.
  useEffect(() => {
    if (!currentUserId) return undefined;
    const readMissed = () => reloadRef.current?.();
    window.addEventListener(LIVE_CONNECTION_RESTORED_EVENT, readMissed);
    return () => window.removeEventListener(LIVE_CONNECTION_RESTORED_EVENT, readMissed);
  }, [currentUserId]);

  // The newest unread message from the other side: marking read runs only
  // when it changes, never on every new message length.
  const lastIncomingUnreadId = useMemo(() => {
    if (!activeConversation) return "";
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (!message.pending && !message.read && isIncomingMessage(activeConversation, message, currentUserId)) return message.id;
    }
    return "";
  }, [activeConversation, currentUserId, messages]);

  useEffect(() => {
    const conversation = activeConversationRef.current;
    if (!conversation?.id || !currentUserId) return;
    patchConversation(conversation.id, { unreadCount: 0 });
    if (!lastIncomingUnreadId) return;
    markRead(conversation).catch(() => {});
    // markRead is derived from the identity (cacheKey).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeConversation?.id, cacheKey, currentUserId, lastIncomingUnreadId]);

  function getOpeningMessages(conversation) {
    const memoryPage = MESSAGES_MEMORY.get(cacheKey)?.messagesByConversation?.[conversation.id];
    return openingConversationMessages(conversation, memoryPage ?? readCachedExploreMessages(conversation.id, cacheKey));
  }

  function openConversation(conversation) {
    // A local navigation supersedes any slow lookup for the previous tap.
    clearPendingConversationOpen();
    lookupRef.current = null;
    const cached = getOpeningMessages(conversation);
    activeConversationRef.current = conversation;
    setActiveConversation(conversation);
    setMessages(cached);
    setHasOlderMessages(false);
    setConversationLoading(!cached.length);
    setError("");
    return refreshThread(conversation, cached);
  }

  async function refreshThread(conversation, snapshot, keepOlder = false) {
    const request = ++threadReadRef.current;
    const isCurrent = () => request === threadReadRef.current && activeConversationRef.current?.id === conversation.id;
    try {
      const prefetched = takePrefetchedMessagePage(conversation.id, currentUserId, cacheKey);
      const readyPage = prefetched && await prefetched;
      if (!isCurrent()) return;
      const page = readyPage || await fetchExploreMessagePage(conversation.id, cacheKey);
      if (!isCurrent()) return;
      // Keep changes received while the request was running (a new message,
      // edit or local send), even if the server snapshot predates them.
      setMessages((current) => {
        if (!isCurrent()) return current;
        const next = reconcileLatestMessagePage(snapshot, current, page, keepOlder);
        cacheConversationMessages(conversation.id, next);
        return next;
      });
      if (!keepOlder) setHasOlderMessages(page.hasMore);
    } catch (err) {
      if (isCurrent()) setError(friendlyMessageError(err));
    } finally {
      if (isCurrent()) setConversationLoading(false);
    }
  }

  // Scrolling to the top of a thread loads the 50 messages before the oldest
  // one on screen.
  async function loadOlderMessages() {
    const conversation = activeConversationRef.current;
    if (!conversation?.id || loadingOlderRef.current || !hasOlderMessages) return { ok: false };
    const before = oldestMessageCursor(messagesRef.current);
    if (!before) return { ok: false };
    loadingOlderRef.current = true;
    setLoadingOlderMessages(true);
    try {
      const page = await fetchExploreMessagePage(conversation.id, cacheKey, { before });
      if (activeConversationRef.current?.id !== conversation.id) return { ok: false };
      setMessages((current) => {
        const nextMessages = mergeMessagePages(current, page.messages);
        cacheConversationMessages(conversation.id, nextMessages);
        return nextMessages;
      });
      setHasOlderMessages(page.hasMore);
      return { ok: true, count: page.messages.length };
    } catch (err) {
      setError(friendlyMessageError(err));
      return { ok: false };
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlderMessages(false);
    }
  }

  async function respondToRequest(conversation, accept) {
    if (!conversation?.id) return { ok: false, error: "Unable to identify this request." };
    try {
      setError("");
      const updated = await respondToExploreMessageRequest(conversation.id, accept);
      if (accept && updated) {
        setConversationList((current) => current.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)));
        showToast("Message request accepted.", "success");
      } else {
        setConversationList((current) => current.filter((item) => item.id !== conversation.id));
        if (activeConversationRef.current?.id === conversation.id) {
          setActiveConversation(null);
          setMessages([]);
        }
        showToast("Message request removed.", "info");
      }
      scheduleConversationSync(0);
      return { ok: true };
    } catch (err) {
      const message = friendlyMessageError(err);
      setError(message);
      showToast(shortErrorToast(err, "Couldn't update request"), "danger");
      return { ok: false, error: message };
    }
  }

  function closeConversation() {
    setActivity("active");
    clearPendingConversationOpen();
    lookupRef.current = null;
    threadReadRef.current += 1;
    activeConversationRef.current = null;
    setActiveConversation(null);
    setMessages([]);
    setHasOlderMessages(false);
    setConversationLoading(false);
    scheduleConversationSync();
  }

  async function sendMessage(body) {
    const draft = normalizeOutgoingMessage(body);
    let sendingConversation = activeConversation;
    if (sendingConversation?.opening && openingRef.current?.viewKey === sendingConversation.viewKey) {
      const confirmed = await openingRef.current.promise.catch(() => null);
      if (!confirmed?.id) return { ok: false, error: "Message failed. Try again." };
      sendingConversation = { ...confirmed, viewKey: sendingConversation.viewKey };
    }
    const conversationId = sendingConversation?.id;
    const signature = [conversationId || "", currentUserId, draft.type, draft.body, draft.mediaUrl].join("|");

    if (!conversationId || (!draft.body && !draft.mediaUrl) || pendingMessageKeys.has(signature)) {
      return { ok: false, duplicate: pendingMessageKeys.has(signature) };
    }

    if (draft.type === "audio") {
      haptics.medium("messages");
      sounds.send("messages");
    } else {
      haptics.light("messages");
    }

    const tempMessage = {
      id: `pending-message-${Date.now()}`,
      conversationId,
      senderId: currentUserId,
      body: draft.body,
      type: draft.type,
      mediaUrl: draft.mediaUrl,
      metadata: draft.metadata,
      read: false,
      createdAt: new Date().toISOString(),
      pending: true,
      replyToId: draft.replyToId,
      replySnapshot: draft.replySnapshot,
    };
    const preview = getMessagePreview(tempMessage);

    setError("");
    setPendingMessageKeys((current) => new Set(current).add(signature));
    setMessages((current) => [...current, tempMessage]);
    setConversationList((current) =>
      current.map((conversation) =>
        conversation.id === conversationId
          ? { ...conversation, preview, lastMessage: tempMessage, updatedAt: tempMessage.createdAt }
          : conversation,
      ),
    );

    try {
      // A direct thread: the other person gets the message at once.
      const deliverTo = sendingConversation?.spaceId || sendingConversation?.spaceInbox
        ? []
        : (sendingConversation?.participantIds || []).filter((id) => id && id !== currentUserId);
      const created = await sendExploreMessage(conversationId, currentProfile, body, { optimisticManaged: true, deliverTo });
      if (created) {
        setMessages((current) => {
          const nextMessages = mergeMessageList(current.filter((message) => message.id !== tempMessage.id), created);
          cacheConversationMessages(conversationId, nextMessages);
          return nextMessages;
        });
        // Only this conversation changed: update its row instead of
        // refetching the whole inbox.
        patchConversation(conversationId, { lastMessage: created, updatedAt: created.createdAt || tempMessage.createdAt });
      }
      return { ok: true, message: created || tempMessage };
    } catch (err) {
      setMessages((current) => current.filter((message) => message.id !== tempMessage.id));
      if (isBlockedMessageError(err)) {
        setError(i18nText("exploreMessagesFix.cannotMessage"));
        showToast(i18nText("exploreMessagesFix.cannotMessageToast"), "danger");
      } else {
        setError("Message failed. Try again.");
      }
      return { ok: false, error: friendlyMessageError(err) };
    } finally {
      setPendingMessageKeys((current) => {
        const next = new Set(current);
        next.delete(signature);
        return next;
      });
    }
  }

  // forEveryone: my own message is replaced by "This message was deleted"
  // for both people. Otherwise it is hidden for this account only.
  async function deleteConversationMessage(message, { forEveryone = false } = {}) {
    const messageId = message?.id;
    const conversationId = message?.conversationId || activeConversation?.id;
    if (!messageId || !conversationId) return { ok: false, error: "Unable to identify this message." };
    if (forEveryone && message.senderId !== currentUserId) return { ok: false, error: "Only your own messages can be deleted for everyone." };

    const previousMessages = messages;
    const nextMessages = forEveryone
      ? previousMessages.map((item) => (item.id === messageId
        ? { ...item, body: "", mediaUrl: "", type: "text", deletedAt: new Date().toISOString() }
        : item))
      : previousMessages.filter((item) => item.id !== messageId);
    setMessages(nextMessages);
    cacheConversationMessages(conversationId, nextMessages);

    try {
      if (forEveryone) {
        const saved = await deleteExploreMessageForEveryone(message, currentUserId, { cacheKey });
        setMessages((current) => {
          const merged = current.map((item) => (item.id === messageId ? { ...item, ...saved } : item));
          cacheConversationMessages(conversationId, merged);
          return merged;
        });
        patchConversation(conversationId, (conversation) => (
          conversation.lastMessage?.id === messageId ? { lastMessage: { ...conversation.lastMessage, ...saved } } : {}
        ));
        showToast(i18nText("messageActions.deletedToast"), "info");
        return { ok: true };
      }
      await deleteExploreMessage(message, currentUserId, { cacheKey, forEveryone: false });
      showToast(i18nText("messageActions.hiddenToast"), "info");
      patchConversation(conversationId, (conversation) => (
        conversation.lastMessage?.id === messageId
          ? { lastMessage: nextMessages[nextMessages.length - 1] || null }
          : {}
      ));
      return { ok: true };
    } catch (err) {
      setMessages(previousMessages);
      cacheConversationMessages(conversationId, previousMessages);
      const expired = /24 hours/i.test(String(err?.message || ""));
      showToast(expired ? i18nText("messageActions.deleteExpired") : i18nText("messageActions.deleteFailed"), "danger");
      return { ok: false, error: friendlyMessageError(err), notified: true };
    }
  }

  async function editConversationMessage(message, body) {
    const text = String(body || "").trim();
    const conversationId = message?.conversationId || activeConversation?.id;
    if (!message?.id || !conversationId || !text) return { ok: false, error: i18nText("messageActions.editFailed") };
    if (text === message.body) return { ok: true };

    const previousMessages = messages;
    const nextMessages = previousMessages.map((item) => (item.id === message.id ? { ...item, body: text, editedAt: new Date().toISOString() } : item));
    setMessages(nextMessages);
    cacheConversationMessages(conversationId, nextMessages);

    try {
      const saved = await editExploreMessage(message, text, currentUserId, { cacheKey });
      setMessages((current) => {
        const merged = current.map((item) => (item.id === message.id ? { ...item, ...saved } : item));
        cacheConversationMessages(conversationId, merged);
        return merged;
      });
      patchConversation(conversationId, (conversation) => (
        conversation.lastMessage?.id === message.id ? { lastMessage: { ...conversation.lastMessage, ...saved }, preview: saved.body } : {}
      ));
      return { ok: true };
    } catch (err) {
      setMessages(previousMessages);
      cacheConversationMessages(conversationId, previousMessages);
      const expired = /15 minutes/i.test(String(err?.message || ""));
      showToast(expired ? i18nText("messageActions.editExpired") : i18nText("messageActions.editFailed"), "danger");
      return { ok: false, error: expired ? i18nText("messageActions.editExpired") : i18nText("messageActions.editFailed"), notified: true };
    }
  }


  function setActivity(activity) {
    const settings = readExploreSettings().messages;
    if (activity === "typing" && !settings.showTypingStatus) return;
    if (activity === "recording" && !settings.allowVoiceNotes) return;
    if (activity === "active" && !settings.showActiveStatus) return;
    setExploreMessageActivity(activeConversation?.id, currentUserId, activity);
  }

  function openMessageAreaView(action = "shareLocation", onLocationPicked = null) {
    const title = action === "approveLocationRequest" ? "Share requested location" : "Share my location";
    window.dispatchEvent(new CustomEvent("kuntai-open-area-view", {
      detail: {
        action,
        autoRoute: false,
        conversationId: activeConversation?.id,
        destination: {
          id: `explore-message-${action}`,
          name: title,
          label: title,
          address: "Use Locate Me or Drop Pin to choose the location for this conversation.",
          type: "message-location",
          status: "private",
        },
        mode: "businessLocationPicker",
        onLocationPicked,
        pickerLabels: {
          historyKey: "explore-message-location-picker",
          backLabel: "Back to messages",
          eyebrow: "Explore message",
          headerCurrentTitle: "Share current location",
          headerDropTitle: "Drop a pin",
          cardEyebrow: "Private location",
          currentHeading: "Your current location",
          dropHeading: "Choose a map point",
          dropInstruction: "Move the map until the pin sits on the location you want to share, then send it.",
          currentPreparing: "Your current location is being prepared.",
          currentStatus: "Confirming your current location...",
          dropStatus: "Move the map until the pin is exactly where you want to share.",
          currentName: "Shared current location",
          droppedName: "Shared pinned location",
        },
        pickerStart: "current",
        returnTo: "explore-messages",
        source: "explore-message",
      },
    }));
  }

  function openSharedLocation(message = {}) {
    const metadata = message.metadata || {};
    const parsedBodyLocation = parseLocationFromMessageBody(message.body);
    const lat = Number(metadata.lat ?? metadata.latitude ?? parsedBodyLocation?.lat);
    const lng = Number(metadata.lng ?? metadata.longitude ?? parsedBodyLocation?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      showToast("No map point shared", "warning");
      return { ok: false };
    }

    window.dispatchEvent(new CustomEvent("kuntai-open-area-view", {
      detail: {
        autoRoute: true,
        destination: {
          id: `message-location-${message.id || Date.now()}`,
          name: metadata.name || "Shared location",
          label: metadata.name || "Shared location",
          address: metadata.address || message.body || "Shared from Explore messages",
          type: "message-location",
          status: "private",
          lat,
          lng,
        },
        returnTo: "explore-messages",
        source: "explore-message-location",
      },
    }));

    return { ok: true };
  }

  async function handleConversationAction(action, payload = {}) {
    if (!activeConversation?.id) return { ok: false, error: "Open a conversation first." };
    const otherUser = getOtherParticipant(activeConversation, currentUserId);
    const myName = currentProfile?.displayName || currentProfile?.name || currentProfile?.username || "This user";

    if (action === "shareLocation") {
      openMessageAreaView("shareLocation", (location) =>
        sendMessage({
          type: "location_share",
          body: formatSharedLocationMessage(location),
          metadata: buildSharedLocationMetadata(location),
        }),
      );
      return { ok: true };
    }

    // Live location for a chosen time (at most 1 hour): the other person
    // watches it move until it ends (liveLocationShareService).
    if (action === "shareLiveLocation") {
      const share = await startLiveShare({ context: "message", conversationId: activeConversation.id, minutes: payload.minutes });
      const until = new Date(share.expiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      return sendMessage({
        type: "location_share",
        body: `${myName} is sharing their live location until ${until}.`,
        metadata: { live: true, shareId: share.id, expiresAt: share.expiresAt, sharerName: myName },
      });
    }

    if (action === "requestLocation") {
      // The text key lets each reader see the request in their own language;
      // the English body stays for older app versions and push previews.
      return sendMessage({
        type: "location_request",
        body: `${myName} is requesting your location.`,
        metadata: { textKey: "locationRequest", requesterName: myName },
      });
    }

    // The answer names the request (respondsTo), so both people see the
    // request card change to Approved or Declined.
    if (action === "approveLocationRequest") {
      const requestId = payload.message?.id || "";
      openMessageAreaView("approveLocationRequest", (location) =>
        sendMessage({
          type: "location_share",
          body: formatSharedLocationMessage(location),
          metadata: { ...buildSharedLocationMetadata(location), ...(requestId ? { respondsTo: requestId } : {}) },
        }),
      );
      return { ok: true };
    }

    if (action === "declineLocationRequest") {
      const requestId = payload.message?.id || "";
      if (!requestId) return { ok: false, error: "Unable to identify this request." };
      return sendMessage({
        type: "text",
        body: `${myName} declined the location request.`,
        metadata: { textKey: "locationDeclined", declinerName: myName, respondsTo: requestId },
      });
    }

    if (action === "openSharedLocation") {
      return openSharedLocation(payload.message);
    }

    if (action === "blockUser") {
      const targetUserId = payload.userId || otherUser.userId;
      if (!targetUserId) return { ok: false, error: "Unable to identify this account." };
      const name = otherUser.displayName || otherUser.username || i18nText("exploreMessagesFix.thisAccount");
      if (!payload.confirmed && typeof window !== "undefined" && !window.confirm(i18nText("exploreMessagesFix.blockConfirm", { name }))) {
        return { ok: false, cancelled: true };
      }
      try {
        // explore_identity_blocks has no Space blocker yet, so in a Space
        // inbox the block is made by the team member's own account.
        await blockExploreUser(targetUserId, "blocked from Explore messages");
        setBlockedKeys((current) => new Set([...current, targetUserId, `profile:${targetUserId}`]));
        setActiveConversation(null);
        setMessages([]);
        showToast("Contact has been blocked", "success");
        return { ok: true };
      } catch (err) {
        showToast(shortErrorToast(err, i18nText("exploreMessagesFix.blockFailedToast")), "danger");
        return { ok: false, error: friendlyMessageError(err), notified: true };
      }
    }

    if (action === "deleteMessage") {
      return deleteConversationMessage(payload.message, { forEveryone: payload.forEveryone === true });
    }

    if (action === "editMessage") {
      return editConversationMessage(payload.message, payload.body);
    }

    return { ok: false, error: "This message action is not available." };
  }

  const visibleConversations = useMemo(
    () => filterBlockedConversations(dedupeExploreConversations(conversations), blockedKeys, currentUserId),
    [blockedKeys, conversations, currentUserId],
  );
  const visibleMessages = useMemo(
    () => filterBlockedMessages(messages, blockedKeys, currentUserId),
    [blockedKeys, currentUserId, messages],
  );
  // A Space never receives "requests": anyone may message a Space, and a
  // thread the team opened waits on the customer, not on a teammate. Chats
  // about an item (UrMall) or a service provider (Services) have their own
  // sections and are never requests.
  const sections = useMemo(
    () => splitMessageSections(visibleConversations, currentUserId, { spaceInbox: Boolean(spaceId) }),
    [currentUserId, spaceId, visibleConversations],
  );
  const { inbox, requests, urmall, services } = sections;

  const inboxUnreadCount = useMemo(() => unreadTotal(inbox), [inbox]);
  const urmallUnreadCount = useMemo(() => unreadTotal(urmall), [urmall]);
  const servicesUnreadCount = useMemo(() => unreadTotal(services), [services]);

  return {
    activeConversation,
    inboxUnreadCount,
    spaceInbox: Boolean(spaceId),
    closeConversation,
    conversations: visibleConversations,
    error,
    inbox,
    loading,
    conversationLoading,
    hasOlderMessages,
    loadingOlderMessages,
    loadOlderMessages,
    messages: visibleMessages,
    openConversation,
    reload,
    respondToRequest,
    requests,
    services,
    servicesUnreadCount,
    urmall,
    urmallUnreadCount,
    handleConversationAction,
    sendMessage,
    setActivity,
  };
}
