import { useCallback, useEffect, useState } from "react";
import { registerSellerAccountReset, registerSellerMemory } from "./sellerMemoryRegistry";

import { t } from "../../i18n";
import { createJoinedLoader } from "../lib/joinedLoader";
import { conversationsWithReads, conversationsWithRow, customerCareFor } from "../services/marketplace/marketplaceLiveMessages";
import { fetchSellerCustomerCare } from "../services/marketplace/sellerCustomerCareService";
import { MARKETPLACE_BUSINESS_CHANGED_EVENT, readCachedActiveRegisteredBusinessId } from "../services/marketplace/sellerRegistrationService";

const DEFAULT_CUSTOMER_CARE = {
  metrics: null,
  conversations: [],
  supportThreads: [],
};

// One copy for every screen that shows the shop's messages.
const SELLER_CUSTOMER_CARE_MEMORY = registerSellerMemory({
  customerCare: null,
  savedAt: 0,
});

// Customer Care as last loaded on this phone for the active business, so it
// opens with the conversations at once after a restart or an iOS page reload
// (the memory copy above is lost then). Cleared with the seller's account
// (sellerMemoryRegistry SELLER_ACCOUNT_STORAGE_KEYS).
export const CUSTOMER_CARE_STORAGE_KEY = "kunthai.sellerCustomerCare";
// A burst of changes (a chat opened, five messages read) is confirmed by one
// read from the server; what is on screen has already changed.
const CONFIRM_AFTER_MS = 900;

function readStoredCustomerCare() {
  try {
    const businessId = readCachedActiveRegisteredBusinessId();
    if (!businessId) return null;
    const stored = JSON.parse(localStorage.getItem(CUSTOMER_CARE_STORAGE_KEY) || "null");
    return stored?.businessId === businessId && stored.customerCare ? stored.customerCare : null;
  } catch {
    return null;
  }
}

function storeCustomerCare(customerCare) {
  try {
    const businessId = readCachedActiveRegisteredBusinessId();
    if (!businessId) return;
    localStorage.setItem(CUSTOMER_CARE_STORAGE_KEY, JSON.stringify({
      businessId,
      customerCare: {
        ...customerCare,
        conversations: (customerCare.conversations || []).slice(0, 40),
        supportThreads: (customerCare.supportThreads || []).slice(0, 20),
      },
    }));
  } catch {
    // Storage full or unavailable: Customer Care just loads from the network.
  }
}

// The memory copy, else the one saved on this phone for the active business.
function cachedCustomerCareNow() {
  if (SELLER_CUSTOMER_CARE_MEMORY.customerCare) return SELLER_CUSTOMER_CARE_MEMORY.customerCare;
  const stored = readStoredCustomerCare();
  if (!stored) return null;
  SELLER_CUSTOMER_CARE_MEMORY.customerCare = { ...DEFAULT_CUSTOMER_CARE, ...stored };
  return SELLER_CUSTOMER_CARE_MEMORY.customerCare;
}

function hasCustomerCareData(customerCare) {
  return Boolean(
    customerCare?.metrics ||
      customerCare?.conversations?.length ||
      customerCare?.supportThreads?.length,
  );
}

const listeners = new Set();
const joinedLoad = createJoinedLoader(fetchSellerCustomerCare);
// Counts the changes made here: an answer from the server that started before
// the newest one is older than the screen and is left out.
let changes = 0;
let confirmTimer = 0;
// Chats opened here (chat id -> the newest message read, by the server's
// clock), until the server has it too.
const readAt = new Map();
registerSellerAccountReset(() => readAt.clear());

function publish(customerCare, { fromServer = false } = {}) {
  SELLER_CUSTOMER_CARE_MEMORY.customerCare = customerCare;
  if (fromServer) SELLER_CUSTOMER_CARE_MEMORY.savedAt = Date.now();
  storeCustomerCare(customerCare);
  listeners.forEach((listener) => listener(customerCare));
}

async function loadCustomerCare() {
  const startedAfter = changes;
  const businessId = readCachedActiveRegisteredBusinessId();
  const answer = { ...DEFAULT_CUSTOMER_CARE, ...(await joinedLoad()) };
  // Another store is open now (a first visit has no saved store yet).
  if (businessId && businessId !== readCachedActiveRegisteredBusinessId()) return;
  // Something changed here meanwhile: its own read is on the way.
  if (startedAfter !== changes) return;
  publish(readAt.size ? { ...answer, ...customerCareFor(conversationsWithReads(answer.conversations, readAt, "seller")) } : answer, { fromServer: true });
}

function confirmSoon() {
  if (typeof window === "undefined") return;
  window.clearTimeout(confirmTimer);
  confirmTimer = window.setTimeout(() => {
    if (listeners.size) loadCustomerCare().catch(() => {});
    // Nobody is looking: the next screen that opens reads it.
    else SELLER_CUSTOMER_CARE_MEMORY.savedAt = 0;
  }, CONFIRM_AFTER_MS);
}

function change(update) {
  const current = cachedCustomerCareNow();
  if (!current?.metrics) return;
  const conversations = update(current.conversations || []);
  if (conversations === current.conversations) return;
  changes += 1;
  publish({ ...current, ...customerCareFor(conversations) });
}

/**
 * A message row the live feed delivered, or one this phone just sent: the chat
 * list shows it at once. type: "INSERT" (new) or "UPDATE" (edited, deleted for
 * everyone, delivered, read).
 */
export function showSellerMessageRow(row, type = "INSERT") {
  if (!row?.id || !row.business_id || row.business_id !== readCachedActiveRegisteredBusinessId()) return;
  change((conversations) => conversationsWithRow(conversations, row, {
    type,
    myRole: "seller",
    timeKey: "time",
    labels: { deleted: t("messageActions.deleted"), voiceNote: t("voiceNotes.voiceNote") },
    // One thread per buyer, as fetchSellerCustomerCare groups them.
    matches: (conversation, message) => Boolean(message.buyer_id) && conversation.id === message.buyer_id,
    create: (message) => (message.buyer_id ? {
      id: message.buyer_id,
      conversationKey: message.conversation_key || "",
      buyerId: message.buyer_id,
      businessId: message.business_id,
      productId: message.product_id,
      buyerName: message.buyer_name || "Buyer",
      topic: message.topic || message.product_name || "UrMall message",
      productName: message.product_name || "",
      type: message.message_type,
      supportDispute: Boolean(message.support_dispute),
      messages: [],
    } : null),
  }));
  confirmSoon();
}

/** The seller opened this chat: it is read now, before the server says so. */
export function showSellerChatRead(conversationId) {
  const open = cachedCustomerCareNow()?.conversations?.find((conversation) => conversation.id === conversationId);
  if (!open) return;
  readAt.set(conversationId, Math.max(0, ...(open.messages || []).map((message) => new Date(message.createdAt).getTime() || 0)));
  if (open.unread) change((conversations) => conversationsWithReads(conversations, readAt, "seller"));
}

/** The server did not take the read receipt: its own answer counts again. */
export function forgetSellerChatRead(conversationId) {
  if (readAt.delete(conversationId)) confirmSoon();
}

// Ahead of time, when the dashboard opens: Messages then has it ready.
export function preloadSellerCustomerCare() {
  cachedCustomerCareNow();
  if (Date.now() - SELLER_CUSTOMER_CARE_MEMORY.savedAt < 60_000) return Promise.resolve();
  return loadCustomerCare();
}

if (typeof window !== "undefined") {
  window.addEventListener("marketplace-message-sent", (event) => {
    if (event.detail?.row) showSellerMessageRow(event.detail.row);
    else confirmSoon();
  });
  window.addEventListener("marketplace-seller-messages-updated", confirmSoon);
  window.addEventListener(MARKETPLACE_BUSINESS_CHANGED_EVENT, () => {
    changes += 1;
    readAt.clear();
    const customerCare = cachedCustomerCareNow() || DEFAULT_CUSTOMER_CARE;
    listeners.forEach((listener) => listener(customerCare));
    if (listeners.size) loadCustomerCare().catch(() => {});
  });
}

export function useSellerCustomerCare() {
  const [customerCare, setCustomerCare] = useState(() => cachedCustomerCareNow() || DEFAULT_CUSTOMER_CARE);
  const [refreshing, setRefreshing] = useState(true);

  const reload = useCallback(async () => {
    setRefreshing(true);
    try {
      await loadCustomerCare();
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    listeners.add(setCustomerCare);
    if (cachedCustomerCareNow()) setCustomerCare(cachedCustomerCareNow());
    let active = true;
    loadCustomerCare()
      .catch(() => {})
      .finally(() => { if (active) setRefreshing(false); });
    return () => {
      active = false;
      listeners.delete(setCustomerCare);
    };
  }, []);

  const loading = refreshing && !hasCustomerCareData(customerCare);
  return {
    ...customerCare,
    loading,
    isInitialLoading: loading,
    refreshing,
    isRefreshing: refreshing,
    reload,
  };
}
