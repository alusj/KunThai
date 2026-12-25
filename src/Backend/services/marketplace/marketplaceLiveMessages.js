// A message from the other side of an UrMall chat, shown the moment the live
// feed delivers it: the thread adds it at once from the delivered row, and the
// quiet reload that follows only confirms it. Without this the message waited
// for the whole message list to be read again.

/** A delivered marketplace_customer_messages row in the thread's message shape. */
export function marketplaceMessageFromRow(row = {}) {
  return {
    id: row.id,
    from: row.sender_role || "buyer",
    text: row.preview || "",
    topic: row.topic || row.product_name || "",
    productName: row.product_name || "",
    mediaUrl: row.media_url || "",
    mediaType: row.media_type || "text",
    createdAt: row.created_at || new Date().toISOString(),
    sentBy: row.sent_by || "",
    replyToId: row.reply_to_id || "",
    replySnapshot: row.reply_snapshot || null,
    editedAt: row.edited_at || "",
    deletedAt: row.deleted_at || "",
    deliveredAt: row.delivered_at || "",
    seen: row.unread === false,
  };
}

/**
 * The echoes list with a delivered row added for conversationId. My own
 * messages are already shown (sent from this screen), so only the other
 * side's are added, and each once.
 */
export function addDeliveredMessage(echoes = [], conversationId, row, myRole) {
  if (!conversationId || !row?.id) return echoes;
  if ((row.sender_role || "buyer") === myRole) return echoes;
  if (echoes.some((echo) => echo.message?.id === row.id)) return echoes;
  return [...echoes, { conversationId, message: marketplaceMessageFromRow(row) }];
}

// The chat list, kept right on the phone itself. A new, sent, edited or opened
// message changes the list at once; reading everything again from the server
// only confirms it. It used to be the other way round: the row changed only
// after that read, 2-5 s later on a phone connection (2026-12-25).
// timeKey: where a chat keeps the time of its last message ("time" for the
// seller, "createdAt" for the buyer). labels: { deleted, voiceNote }.

function newestFirst(conversations, timeKey) {
  return [...conversations].sort((a, b) => new Date(b[timeKey] || 0) - new Date(a[timeKey] || 0));
}

// The chat with these messages: its last words, time and "not read yet".
function conversationWith(conversation, messages, { myRole, timeKey, labels }) {
  const sorted = [...messages].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  const last = sorted.at(-1);
  return {
    ...conversation,
    messages: sorted,
    unread: sorted.some((message) => message.from !== myRole && !message.seen),
    ...(last ? {
      [timeKey]: last.createdAt,
      preview: last.deletedAt ? labels.deleted || "" : last.text || (last.mediaType === "audio" ? labels.voiceNote || "" : ""),
    } : {}),
  };
}

/**
 * The list with one marketplace_customer_messages row added or changed. The
 * same list comes back when there is nothing to do: a change to a message that
 * is not on the list (one this account deleted for itself stays away), or a
 * chat `create` cannot name.
 */
export function conversationsWithRow(conversations = [], row, { type = "INSERT", myRole, timeKey, labels = {}, matches, create } = {}) {
  if (!row?.id || type === "DELETE") return conversations;
  const conversation = conversations.find((item) => matches(item, row)) || null;
  const known = conversation?.messages?.find((message) => message.id === row.id);
  if (!known && type !== "INSERT") return conversations;
  const base = conversation || create?.(row);
  if (!base) return conversations;

  const message = marketplaceMessageFromRow(row);
  // The same change comes over more than one live line.
  if (known && Object.keys(message).every((key) => (known[key] ?? "") === (message[key] ?? "") || JSON.stringify(known[key]) === JSON.stringify(message[key]))) return conversations;
  const messages = known
    ? base.messages.map((item) => (item.id === row.id ? { ...item, ...message } : item))
    : [...(base.messages || []), message];
  const changed = conversationWith(base, messages, { myRole, timeKey, labels });
  // A new message brings its own subject and product: replies continue there.
  if (!known && changed.messages.at(-1)?.id === row.id) {
    changed.conversationKey = row.conversation_key || changed.conversationKey;
    changed.productId = row.product_id ?? null;
    changed.productName = row.product_name || "";
    changed.topic = row.topic || row.product_name || changed.topic;
    changed.type = row.message_type || changed.type;
  }
  return newestFirst([...conversations.filter((item) => item !== conversation), changed], timeKey);
}

/**
 * The list with the other side's messages up to `readAt[chat id]` (ms) read.
 * Also used on a list from the server that was read before it knew.
 */
export function conversationsWithReads(conversations = [], readAt = new Map(), myRole = "seller") {
  if (!readAt.size) return conversations;
  return conversations.map((conversation) => {
    const upTo = readAt.get(conversation.id);
    if (!upTo || !conversation.unread) return conversation;
    const messages = (conversation.messages || []).map((message) => (
      message.from !== myRole && !message.seen && new Date(message.createdAt).getTime() <= upTo ? { ...message, seen: true } : message
    ));
    return { ...conversation, messages, unread: messages.some((message) => message.from !== myRole && !message.seen) };
  });
}

/** Customer Care's figures and support list for these chats. */
export function customerCareFor(conversations = []) {
  return {
    metrics: {
      unreadMessages: conversations.filter((conversation) => conversation.unread).length,
      averageResponseTime: conversations.length ? "Pending" : "No messages yet",
      responseRate: 0,
      buyerQuestionsWaiting: conversations.filter((message) => message.type === "question" && message.unread).length,
      negotiationRequests: conversations.filter((message) => message.type === "negotiation").length,
      supportDisputes: conversations.filter((message) => message.supportDispute).length,
    },
    conversations,
    supportThreads: conversations
      .filter((message) => message.supportDispute)
      .map((message) => ({
        id: message.id,
        title: message.topic || "Support dispute",
        description: message.preview,
        priority: "high",
        time: "Needs review",
      })),
  };
}
