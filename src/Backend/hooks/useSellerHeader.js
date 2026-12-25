import { useCallback, useEffect, useState } from "react";
import { isHeavyUploadActive } from "../services/uploadActivity";

import {
  getUnseenNotificationCount,
  markNotificationScopeVisited,
  markNotificationsSeen,
  subscribeNotificationSeen,
} from "../services/notificationSeenStore";
import {
  fetchSellerHeaderState,
  sellerMessageItem,
  subscribeSellerHeaderChanges,
} from "../services/marketplace/sellerHeaderService";
import { MARKETPLACE_BUSINESS_CHANGED_EVENT } from "../services/marketplace/sellerRegistrationService";
import { PLATFORM_NOTIFICATIONS_CHANGED_EVENT } from "../services/surfaceNotificationModels";
import { writeNotificationList } from "../services/notificationListCache";
import { registerSellerAccountReset } from "./sellerMemoryRegistry";
import { showSellerActivities } from "./useSellerActivities";
import { showSellerAttention } from "./useSellerAttention";
import { showSellerMessageRow } from "./useSellerCustomerCare";

const SELLER_SEEN_SCOPES = {
  orders: "urmall:seller:orders",
  messages: "urmall:seller:messages",
  notifications: "urmall:seller:notifications",
};

const DEFAULT_HEADER_STATE = {
  orderCount: 0,
  messageCount: 0,
  notificationCount: 0,
  orderItems: [],
  messageItems: [],
  notificationItems: [],
};

const POLL_MS = 20000;
// A burst of changes (one opened chat is an update per message) is one read.
const SETTLE_MS = 250;

// One copy for both headers that show these badges (UrMall's and the
// dashboard's), with one timer and one live line between them.
const store = {
  loaded: false,
  headerState: DEFAULT_HEADER_STATE,
  listeners: new Set(),
  // Counts the changes made here (a message arrived, a chat was opened, the
  // store was switched): an answer that started before the newest is left out.
  changes: 0,
  // Bumped when the active business changes, for the live line below.
  business: 0,
  timer: 0,
  stop: null,
};

function publish(headerState) {
  store.headerState = headerState;
  store.listeners.forEach((listener) => listener({ headerState, loaded: store.loaded }));
}

// Another account signed in on this phone (or nobody is).
registerSellerAccountReset(() => {
  store.changes += 1;
  store.loaded = false;
  publish(DEFAULT_HEADER_STATE);
});

async function load() {
  const startedAfter = store.changes;
  const { notices, ...answer } = await fetchSellerHeaderState();
  if (startedAfter !== store.changes) return;
  // The bell opens with exactly what its badge counted.
  if (notices?.activities) showSellerActivities(notices.activities, notices.businessId);
  if (notices?.attention) showSellerAttention(notices.attention, notices.businessId);
  if (notices?.campaigns) writeNotificationList("campaigns:urmall.seller", notices.campaigns);
  const fetchedState = { ...DEFAULT_HEADER_STATE, ...answer };
  // Keep the previous object identity when a poll returns identical data,
  // so consumers depending on headerState (or callbacks built from it)
  // don't churn every 20 seconds.
  const same = store.loaded && JSON.stringify(fetchedState) === JSON.stringify(store.headerState);
  store.loaded = true;
  publish(same ? store.headerState : fetchedState);
}

function loadSoon() {
  window.clearTimeout(store.timer);
  store.timer = window.setTimeout(() => load().catch(() => {}), SETTLE_MS);
}

function showMessages(messageItems) {
  store.changes += 1;
  publish({ ...store.headerState, messageItems, messageCount: messageItems.length });
}

// A buyer's message counts on the badge the moment it arrives, and stops
// counting the moment it is read; the read from the server confirms it.
function handleLiveChange(payload) {
  const row = payload?.table === "marketplace_customer_messages" ? payload.new : null;
  if (row?.id) {
    showSellerMessageRow(row, payload.eventType);
    const item = sellerMessageItem(row);
    const items = store.headerState.messageItems;
    const fromBuyer = (row.sender_role || "buyer") === "buyer";
    if (fromBuyer && payload.eventType === "INSERT" && row.unread !== false) {
      showMessages([item, ...items.filter((known) => known.id !== item.id && (!row.buyer_id || known.buyerId !== row.buyer_id))]);
    } else if (fromBuyer && row.unread === false) {
      const readAt = new Date(row.created_at).getTime();
      const left = items.filter((known) => !row.buyer_id || known.buyerId !== row.buyer_id || new Date(known.created_at).getTime() > readAt);
      if (left.length !== items.length) showMessages(left);
    }
  }
  loadSoon();
}

/** The seller opened this buyer's chat. */
export function showSellerBadgeRead(buyerId) {
  const items = store.headerState.messageItems;
  if (buyerId && items.some((item) => item.buyerId === buyerId)) showMessages(items.filter((item) => item.buyerId !== buyerId));
}

function openLiveLine() {
  const openedFor = store.business;
  let stop = null;
  let closed = false;
  subscribeSellerHeaderChanges(handleLiveChange)
    .then((unsubscribe) => {
      if (closed || openedFor !== store.business) unsubscribe();
      else stop = unsubscribe;
    })
    .catch(() => {});
  return () => {
    closed = true;
    stop?.();
  };
}

function start() {
  let closeLine = openLiveLine();
  const interval = window.setInterval(() => {
    // Skipped while a video uploads (see uploadActivity).
    if (isHeavyUploadActive()) return;
    load().catch(() => {});
  }, POLL_MS);

  function handleBusinessChanged() {
    store.business += 1;
    store.changes += 1;
    store.loaded = false;
    publish(DEFAULT_HEADER_STATE);
    // Live changes for the business active now.
    closeLine();
    closeLine = openLiveLine();
    load().catch(() => {});
  }

  const events = [
    "marketplace-message-sent",
    "marketplace-seller-messages-updated",
    "marketplace-orders-updated",
    "marketplace-seller-notifications-updated",
    PLATFORM_NOTIFICATIONS_CHANGED_EVENT,
  ];
  events.forEach((name) => window.addEventListener(name, loadSoon));
  window.addEventListener(MARKETPLACE_BUSINESS_CHANGED_EVENT, handleBusinessChanged);
  return () => {
    closeLine();
    window.clearInterval(interval);
    window.clearTimeout(store.timer);
    events.forEach((name) => window.removeEventListener(name, loadSoon));
    window.removeEventListener(MARKETPLACE_BUSINESS_CHANGED_EVENT, handleBusinessChanged);
  };
}

export function useSellerHeader() {
  const [{ headerState, loaded }, setShown] = useState(() => ({ headerState: store.headerState, loaded: store.loaded }));
  const [refreshing, setRefreshing] = useState(true);
  const [, setSeenVersion] = useState(0);

  useEffect(() => {
    let active = true;
    store.listeners.add(setShown);
    if (store.listeners.size === 1) store.stop = start();
    load()
      .catch(() => {})
      .finally(() => { if (active) setRefreshing(false); });
    return () => {
      active = false;
      store.listeners.delete(setShown);
      if (store.listeners.size) return;
      store.stop?.();
      store.stop = null;
    };
  }, []);

  useEffect(() => {
    return subscribeNotificationSeen(() => setSeenVersion((version) => version + 1));
  }, []);

  // Stable identity matters: Marketplace runs this from an effect, and the
  // seen-event it fires re-renders the owner. An unstable reference there
  // re-triggers the effect on every render and loops until React throws
  // "Maximum update depth exceeded".
  const markSellerSectionSeen = useCallback((section) => {
    const scope = SELLER_SEEN_SCOPES[section];
    if (!scope) return;

    const items =
      section === "orders"
        ? headerState.orderItems
        : section === "messages"
          ? headerState.messageItems
          : headerState.notificationItems;

    markNotificationsSeen(scope, items);
    markNotificationScopeVisited(scope);
    setSeenVersion((version) => version + 1);
  }, [headerState]);

  const loading = refreshing && !loaded;
  return {
    ...headerState,
    // The orders badge tracks live pending orders: it stays visible until the
    // seller marks each order shipped, completed, or cancelled — viewing the
    // list alone must not clear it.
    orderCount: headerState.orderCount,
    // Message badge mirrors the orders badge: it tracks live unread buyer
    // messages and only clears when the seller opens (reads) them.
    messageCount: headerState.messageCount,
    notificationCount: getUnseenNotificationCount(SELLER_SEEN_SCOPES.notifications, headerState.notificationItems, { unreadOnly: true }),
    loading,
    isInitialLoading: loading,
    refreshing,
    isRefreshing: refreshing,
    markSellerSectionSeen,
  };
}
