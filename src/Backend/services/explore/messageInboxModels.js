// Pure helpers for Explore messages: private media references, block
// filtering, inbox rows from list_explore_conversations, thread paging and
// translated previews. No Supabase or DOM access, so they are unit-tested.

export const MESSAGE_MEDIA_BUCKET = "explore-message-media";
export const PRIVATE_MEDIA_PREFIX = `private:${MESSAGE_MEDIA_BUCKET}/`;
export const MESSAGE_PAGE_SIZE = 50;
// Signed URLs live for an hour and are renewed once less than 5 minutes remain.
export const SIGNED_MEDIA_TTL_SECONDS = 3600;
export const SIGNED_MEDIA_REFRESH_MARGIN_MS = 5 * 60 * 1000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuidValue(value) {
  return UUID.test(String(value || ""));
}

// Private media is stored as "private:explore-message-media/<path>" so it can
// never be mistaken for the public URLs older messages carry.
export function isPrivateMediaRef(value) {
  return String(value || "").startsWith(PRIVATE_MEDIA_PREFIX);
}

export function privateMediaPath(value) {
  return isPrivateMediaRef(value) ? String(value).slice(PRIVATE_MEDIA_PREFIX.length) : "";
}

export function toPrivateMediaRef(path) {
  const clean = String(path || "").replace(/^\/+/, "");
  return clean ? `${PRIVATE_MEDIA_PREFIX}${clean}` : "";
}

const EXTENSIONS = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/heic": "heic",
  "audio/webm": "webm",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/mpeg": "mp3",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
};

export function mediaExtension(mimeType = "", type = "image") {
  const base = String(mimeType || "").split(";")[0].trim().toLowerCase();
  if (EXTENSIONS[base]) return EXTENSIONS[base];
  if (type === "audio") return "webm";
  if (type === "video") return "mp4";
  return "jpg";
}

// <conversation id>/<sender id>/<type>-<stamp>.<ext>: the storage policies read
// the first two folders, so the order matters.
export function buildMessageMediaPath({ conversationId, userId, type = "image", mimeType = "", stamp = "" }) {
  if (!isUuidValue(conversationId) || !isUuidValue(userId)) return "";
  const safeType = ["image", "audio", "video"].includes(type) ? type : "image";
  const safeStamp = String(stamp || "").replace(/[^a-z0-9-]/gi, "") || "file";
  return `${conversationId}/${userId}/${safeType}-${safeStamp}.${mediaExtension(mimeType, safeType)}`;
}

export function signedUrlIsFresh(entry, now = Date.now(), marginMs = SIGNED_MEDIA_REFRESH_MARGIN_MS) {
  return Boolean(entry?.url && Number(entry.expiresAt) - now > marginMs);
}

// Keys a block list may hold for the other side of a conversation: a person
// appears as "<id>" and "profile:<id>", a Space as "space:<id>".
export function conversationCounterpartKeys(conversation = {}, currentUserId = "") {
  const keys = [];
  if (conversation.spaceInbox) {
    const customerId = conversation.customerId || conversation.participantIds?.[0] || "";
    if (customerId) keys.push(customerId, `profile:${customerId}`);
    return keys;
  }
  if (conversation.spaceId) {
    keys.push(`space:${conversation.spaceId}`);
    return keys;
  }
  (conversation.participantIds || [])
    .filter((id) => id && id !== currentUserId)
    .forEach((id) => keys.push(id, `profile:${id}`));
  return keys;
}

export function isConversationBlocked(conversation, blocked, currentUserId = "") {
  if (!blocked || !blocked.size) return false;
  return conversationCounterpartKeys(conversation, currentUserId).some((key) => blocked.has(key));
}

export function filterBlockedConversations(conversations = [], blocked, currentUserId = "") {
  if (!blocked || !blocked.size) return conversations;
  return conversations.filter((conversation) => !isConversationBlocked(conversation, blocked, currentUserId));
}

export function filterBlockedMessages(messages = [], blocked, currentUserId = "") {
  if (!blocked || !blocked.size) return messages;
  return messages.filter((message) => (
    message.senderId === currentUserId
    || !(blocked.has(message.senderId) || blocked.has(`profile:${message.senderId}`))
  ));
}

export function isBlockedMessageError(error) {
  const hint = String(error?.hint || "");
  const message = String(error?.message || "").toLowerCase();
  return hint === "explore_blocked" || message.includes("can't message this account") || message.includes("can’t message this account");
}

function parseMetadata(value) {
  if (!value) return {};
  if (typeof value === "object") return value;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

// Reply, edit and delete-for-everyone state of a message row (database or
// already-normalized shape).
export function messageActionFields(row = {}) {
  const snapshot = row.reply_snapshot ?? row.replySnapshot ?? null;
  return {
    replyToId: row.reply_to_id || row.replyToId || "",
    replySnapshot: typeof snapshot === "string" ? parseMetadata(snapshot) : snapshot,
    editedAt: row.edited_at || row.editedAt || "",
    deletedAt: row.deleted_at || row.deletedAt || "",
  };
}

export function normalizeMessageRow(row = {}) {
  return {
    id: row.id,
    conversationId: row.conversation_id || row.conversationId,
    senderId: row.sender_id || row.senderId,
    body: row.body || "",
    type: row.type || row.media_type || "text",
    mediaUrl: row.media_url || row.mediaUrl || "",
    metadata: parseMetadata(row.metadata),
    read: Boolean(row.read),
    // When the recipient's app received it (Sent → Delivered → Seen).
    deliveredAt: row.delivered_at || row.deliveredAt || "",
    createdAt: row.created_at || row.createdAt || new Date(0).toISOString(),
    ...messageActionFields(row),
  };
}

// One row of list_explore_conversations as the conversation shape the inbox
// uses. Participants are hydrated separately (profiles and Spaces).
export function normalizeInboxRow(row = {}) {
  const participantIds = Array.isArray(row.participant_ids) && row.participant_ids.length
    ? row.participant_ids
    : Array.isArray(row.member_ids) ? row.member_ids : [];
  return {
    id: row.id,
    createdBy: row.created_by || "",
    participantIds: Array.from(new Set(participantIds.filter(Boolean))),
    memberIds: Array.isArray(row.member_ids) ? row.member_ids.filter(Boolean) : [],
    participants: {},
    request: Boolean(row.request),
    spaceId: row.space_id || "",
    updatedAt: row.updated_at || new Date(0).toISOString(),
    lastMessage: row.last_message ? normalizeMessageRow(row.last_message) : null,
    unreadCount: Math.max(0, Number(row.unread_count) || 0),
    ...conversationTopicFields(row),
  };
}

// --- UrMall and Services chats (topic chats) -------------------------------
// A chat about one item a person sells (topicKind "item") or one service
// provider ("service"). Each buyer has one chat per item and each customer one
// per provider, apart from any personal chat with that person. Explore
// Messages lists them under UrMall and Services instead of the main inbox.
export const TOPIC_KINDS = ["item", "service"];

function parseTopic(value) {
  if (!value) return {};
  if (typeof value === "object") return value;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

// The topic columns of a conversation row (snake_case from the database or an
// already normalized conversation) in the shape the inbox uses.
export function conversationTopicFields(row = {}) {
  const kind = String(row.topic_kind ?? row.topicKind ?? "");
  if (!TOPIC_KINDS.includes(kind)) return { topicKind: "", topicId: "", topicOwnerId: "", topic: null };
  const topic = parseTopic(row.topic);
  const price = topic.price === null || topic.price === undefined || topic.price === "" ? null : Number(topic.price);
  return {
    topicKind: kind,
    topicId: String(row.topic_id ?? row.topicId ?? ""),
    topicOwnerId: String(row.topic_owner_id ?? row.topicOwnerId ?? ""),
    topic: {
      title: String(topic.title || ""),
      imageUrl: String(topic.imageUrl || ""),
      price: Number.isFinite(price) ? price : null,
      currency: String(topic.currency || ""),
      categories: Array.isArray(topic.categories) ? topic.categories.map(String) : [],
    },
  };
}

// "urmall" (an item), "services" (a provider) or "" (an ordinary chat).
export function conversationSection(conversation = {}) {
  if (conversation?.topicKind === "item") return "urmall";
  if (conversation?.topicKind === "service") return "services";
  return "";
}

// Whether this account is the seller / provider in a topic chat.
export function isTopicOwner(conversation = {}, currentUserId = "") {
  return Boolean(currentUserId && conversation?.topicOwnerId && conversation.topicOwnerId === currentUserId);
}

// The lists Explore Messages shows. Topic chats never count as requests: the
// person chose to sell or offer a service, so a buyer's message goes straight
// to them.
export function splitMessageSections(conversations = [], currentUserId = "", { spaceInbox = false } = {}) {
  if (spaceInbox) return { inbox: conversations, requests: [], urmall: [], services: [] };
  const sections = { inbox: [], requests: [], urmall: [], services: [] };
  conversations.forEach((conversation) => {
    const section = conversationSection(conversation);
    if (section) sections[section].push(conversation);
    else if (conversation.request === true && conversation.createdBy !== currentUserId) sections.requests.push(conversation);
    else sections.inbox.push(conversation);
  });
  return sections;
}

export function unreadTotal(conversations = []) {
  return conversations.reduce((total, conversation) => total + (Number(conversation?.unreadCount) || 0), 0);
}

// The number on the Explore tab, the header's message button and the menu:
// unread messages that came after the person last looked at Messages. A
// blocked chat is not in the inbox, so it never counts here either.
export function newMessageCount(conversations = [], { visitedAt = 0, blocked = null, currentUserId = "" } = {}) {
  return unreadTotal(filterBlockedConversations(conversations, blocked, currentUserId).filter((conversation) => {
    const updatedAt = new Date(conversation?.updatedAt || 0).getTime();
    return !(visitedAt && Number.isFinite(updatedAt) && updatedAt > 0 && updatedAt <= visitedAt);
  }));
}

// An inbox read can have started just before a message that already came
// instantly: its answer does not know that message, and the badge went down
// and up again. Those messages stay counted until a read includes them.
// arrived: [{ conversationId, createdAt }]
export function withArrivedMessages(conversations = [], arrived = []) {
  if (!arrived.length) return conversations;
  return conversations.map((conversation) => {
    const known = new Date(conversation.lastMessage?.createdAt || conversation.updatedAt || 0).getTime() || 0;
    const missing = arrived.filter((message) => (
      message.conversationId === conversation.id && new Date(message.createdAt || 0).getTime() > known
    ));
    if (!missing.length) return conversation;
    return {
      ...conversation,
      unreadCount: Number(conversation.unreadCount || 0) + missing.length,
      updatedAt: missing[missing.length - 1].createdAt,
    };
  });
}

// Splits a section into the chats where this account sells / provides and the
// ones where it buys / hires.
export function topicSides(conversations = [], currentUserId = "") {
  const mine = [];
  const theirs = [];
  conversations.forEach((conversation) => (isTopicOwner(conversation, currentUserId) ? mine : theirs).push(conversation));
  return { mine, theirs };
}

// One cached chat per pair of people, and separately one per item, provider
// and Space thread: opening a personal chat must never drop an item chat with
// the same person from this phone's saved inbox, or the other way round.
export function conversationCacheSlot(conversation = {}) {
  const pair = [...(conversation.participantIds || [])].filter(Boolean).sort().join("__");
  if (!pair) return "";
  const topic = conversation.topicKind ? `|${conversation.topicKind}:${conversation.topicId || ""}` : "";
  const space = conversation.spaceId ? `|space:${conversation.spaceId}` : "";
  return `${pair}${topic}${space}`;
}

// The person's personal chat with someone: never a topic or Space thread.
export function isDirectConversationWith(conversation = {}, currentUserId = "", otherUserId = "") {
  if (!conversation || conversation.topicKind || conversation.spaceId) return false;
  const ids = conversation.participantIds || [];
  return ids.includes(currentUserId) && ids.includes(otherUserId);
}

// Older pages arrive newest first; the thread keeps oldest first with no
// duplicates.
export function mergeMessagePages(current = [], incoming = []) {
  const byId = new Map();
  [...incoming, ...current].forEach((message) => {
    if (!message?.id) return;
    byId.set(message.id, { ...(byId.get(message.id) || {}), ...message });
  });
  return Array.from(byId.values()).sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0));
}

// The inbox already contains the full last visible message. It can be newer
// than the thread page saved before the app went into the background.
export function openingConversationMessages(conversation, cached = []) {
  const last = conversation?.lastMessage;
  if (!last?.id || last.conversationId !== conversation.id) return cached;
  const existing = cached.find((item) => item.id === last.id);
  if (existing?.deletedAt || (!last.deletedAt && Date.parse(existing?.editedAt) > new Date(last.editedAt || 0).getTime())) return cached;
  return mergeMessagePages([last], cached);
}

export function reconcileLatestMessagePage(snapshot, current, page, keepOlder = false) {
  const before = new Map(snapshot.map((item) => [item.id, item]));
  const visible = new Set(current.map((item) => item.id));
  const rows = page.messages.filter((item) => !before.has(item.id) || visible.has(item.id));
  const oldest = page.hasMore && keepOlder ? new Date(page.messages[0]?.createdAt).getTime() : 0;
  const retain = current.filter((item) => before.get(item.id) !== item || item.pending
    || (oldest && new Date(item.createdAt).getTime() < oldest));
  return mergeMessagePages(retain, rows);
}

export function oldestMessageCursor(messages = []) {
  const persisted = messages.filter((message) => !message.pending && isUuidValue(message.id));
  if (!persisted.length) return "";
  return persisted.reduce((oldest, message) => (
    new Date(message.createdAt) < new Date(oldest.createdAt) ? message : oldest
  )).createdAt;
}

// The translation key (under exploreMessagesFix, or `namespace`) and values
// for a message preview, or { text } when the message carries its own words.
export function messagePreviewParts(message) {
  if (!message) return { key: "" };
  if (message.deletedAt) return { namespace: "messageActions", key: "deleted" };
  const metadata = message.metadata || {};
  if (message.type === "location_request") return { key: "previewLocationRequest" };
  if (message.type === "location_share") return { key: "previewLocationShared" };
  if (message.body && !metadata.textKey) return { text: message.body };
  if (message.type === "image") return { key: "previewPhoto" };
  if (message.type === "audio") return { key: "previewVoiceNote" };
  if (message.type === "video") return { key: "previewVideo" };
  if (message.body) return { text: message.body };
  return { key: "previewMessage" };
}

// The answer to each location request in a thread, by request id: a shared
// location that names the request approves it, a decline declines it.
export function locationRequestAnswers(messages = []) {
  const answers = {};
  for (const message of messages) {
    const requestId = message?.metadata?.respondsTo;
    if (!requestId || message.deletedAt) continue;
    answers[requestId] = message.metadata.textKey === "locationDeclined" ? "declined" : "approved";
  }
  return answers;
}

// A message handed straight to this account's private channel (instant
// delivery) is shown only when it belongs to a known direct thread, comes from
// the other person in it, carries no file, and that person is not blocked.
// The saved row follows and confirms it.
export function acceptsInstantDelivery(row, conversations = [], currentUserId = "", blockedKeys = new Set()) {
  if (!row?.id || !row.conversation_id || !row.sender_id || row.sender_id === currentUserId) return false;
  if (row.media_url) return false;
  const conversation = conversations.find((item) => item.id === row.conversation_id);
  if (!conversation || conversation.spaceId || conversation.spaceInbox) return false;
  if (!(conversation.participantIds || []).includes(row.sender_id)) return false;
  return !blockedKeys.has(row.sender_id) && !blockedKeys.has(`profile:${row.sender_id}`);
}

// Location messages store a text key so each reader sees them in their own
// language; the English body stays as the fallback for older app versions.
export function locationMessageParts(message) {
  const metadata = message?.metadata || {};
  if (metadata.textKey === "locationRequest") {
    return { key: "locationRequestBody", vars: { name: metadata.requesterName || "" } };
  }
  if (metadata.textKey === "locationDeclined") {
    return { namespace: "locationRequestReply", key: "declinedBody", vars: { name: metadata.declinerName || "" } };
  }
  if (metadata.textKey === "locationShare") {
    const label = metadata.address || metadata.name || "";
    return metadata.coordinatesLabel
      ? { key: "sharedLocationWithCoordinates", vars: { label, coordinates: metadata.coordinatesLabel } }
      : { key: "sharedLocationBody", vars: { label } };
  }
  return null;
}

export const PRESENCE_LABEL_KEYS = {
  typing: "presenceTyping",
  recording: "presenceRecording",
  online: "presenceOnline",
};
