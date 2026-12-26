import { isRequestCardInView } from "../services/requestCardPresence";
import { useEffect, useRef } from "react";
import { isHeavyUploadActive } from "../../Backend/services/uploadActivity";

import supabase from "../../Backend/lib/supabaseClient";
import { haptics, sounds, startArrivalHorn, startRinging, stopRinging } from "../../Backend/services/feedbackService";
import {
  requestExploreScreen,
  requestMarketplaceScreen,
  showNotificationBanner,
  wasBannerShownRecently,
  wasSameBannerShown,
} from "../../Backend/services/notificationBannerService";
import { showToast } from "../../Backend/services/toastService";
import {
  getUnseenNotificationCount,
  subscribeNotificationSeen,
} from "../../Backend/services/notificationSeenStore";
import { showKunThaiSystemNotification } from "../../Backend/services/pushService";
import { t as i18nText } from "../../i18n/index";
import { fetchSurfacePlatformNotifications } from "../../Backend/services/surfaceNotificationService";
import { PLATFORM_NOTIFICATIONS_CHANGED_EVENT, mapSurfacePlatformNotification } from "../../Backend/services/surfaceNotificationModels";
import { openUnifiedNotification } from "../../Backend/services/unifiedNotificationService";
import { PRODUCT_REQUESTS_CHANGED_EVENT, isProductRequestNotice, waitingProductRequestNotices } from "../../Backend/services/marketplace/productRequestNotice.js";
import { announceProductRequest, markProductRequestsSeen, watchProductRequestsOpening } from "../../Backend/services/marketplace/productRequestNoticeService";
import { App as CapacitorApp } from "@capacitor/app";
import { sellerNoticeMayInterrupt } from "../../Backend/services/marketplace/sellerNotices";
import { urrideNoticeMayInterrupt } from "../../Backend/services/urrideNotices";
import { getUrMallBuyerSettings } from "../../Backend/services/marketplace/marketplaceBuyerSettings";
import { describeActivity } from "../../Backend/services/activityBannerText";
import { LIVE_ACTIVITY_EVENT, announceLiveActivity } from "../../Backend/services/liveActivity";
import { backstopDue, createLiveStatusTracker } from "../../Backend/services/refreshBackstop";

// How often the backstop timer looks. A look only reloads when the last
// reload is old enough (refreshBackstop.js); an online UrRide operator still
// checks for ride requests every look.
const ACTIVITY_REFRESH_MS = 20_000;
const EMPTY_ACTIVITY = {
  initialized: false,
  orderItems: [],
  messageItems: [],
  notificationItems: [],
  platformItems: [],
  bookingItems: [],
};

let activityModulesPromise = null;

function loadActivityModules() {
  if (!activityModulesPromise) {
    activityModulesPromise = Promise.all([
      import("../../Backend/services/marketplace/sellerHeaderService"),
      import("../../Backend/services/marketplace/buyerMarketplaceService"),
      import("../services/transportHeaderService"),
      import("../services/transportOperatorAccountService"),
      import("../services/transportCompanyService"),
      import("../services/passengerTransportService"),
    ]).then(([sellerHeader, buyerMarketplace, transportHeader, operatorAccounts, companyAccounts, passengerTrips]) => ({
      sellerHeader,
      buyerMarketplace,
      transportHeader,
      operatorAccounts,
      companyAccounts,
      passengerTrips,
    }));
  }
  return activityModulesPromise;
}

function itemId(item) {
  return String(item?.id || "");
}

function firstNewItem(items = [], previousItems = []) {
  const previousIds = new Set(previousItems.map(itemId).filter(Boolean));
  return items.find((item) => itemId(item) && !previousIds.has(itemId(item))) || null;
}

function unseenItems(scope, items = []) {
  return items.filter((item) => getUnseenNotificationCount(scope, [item], { unreadOnly: true }) > 0);
}

function unseenScopedItems(items = []) {
  return items.filter((item) => (
    item.activityScope
    && getUnseenNotificationCount(item.activityScope, [item], { unreadOnly: true }) > 0
  ));
}

const REQUEST_CARD_WAIT_MS = 1200;

function openService(page) {
  window.dispatchEvent(new CustomEvent("kuntai-return-main-page", { detail: { page } }));
}

// What a passenger feels and hears for each trip update (types come from the
// transport_passenger_notifications trigger). Anything else gets the default
// light tick and notification ping.
const PASSENGER_TRIP_FEEDBACK = {
  trip_accepted: () => {
    haptics.success("transport");
    sounds.success("transport");
  },
  // The UrRide horn, like the push sound, until the passenger touches the
  // screen (or a minute passes).
  operator_arrived: () => {
    haptics.heavy("transport");
    startArrivalHorn("transport");
  },
  trip_start_requested: () => {
    haptics.medium("transport");
    sounds.notification("transport");
  },
  trip_declined: () => {
    haptics.warning("transport");
    sounds.notification("transport");
  },
  trip_cancelled: () => {
    haptics.warning("transport");
    sounds.notification("transport");
  },
};

function defaultActivityFeedback(page) {
  haptics.light(page);
  sounds.notification(page);
}

// UrRide Settings > Trip alerts, read straight from storage so this host does
// not pull the whole passenger service into the startup bundle.
function readPassengerTripAlertsOff() {
  try {
    return JSON.parse(localStorage.getItem("kuntai.transport.passengerSettings") || "{}")?.tripAlerts === false;
  } catch {
    return false;
  }
}

// Notification settings > in-app banners (user_notification_preferences
// .floating_enabled), loaded when the host starts. A ride request for an
// online operator and "operator arrived" still show: they are the trip itself.
let floatingBannersEnabled = true;

function isTripCritical(page, source, item) {
  if (page !== "transport") return false;
  if (source === "bookings") return true;
  return item?.type === "operator_arrived";
}

// The push about a new order or message can arrive before this host has loaded
// it; its banner then already said so (the push shows "native-push:<route>").
const PUSH_BANNERS_FOR = {
  orders: ["native-push:orders", "native-push:urmall:orders"],
  messages: ["native-push:urmall:messages", "native-push:urmall:business-messages"],
};
const PUSH_BANNER_COVERS_MS = 15_000;

function pushAlreadySaidIt(page, source) {
  const pushed = page === "marketplace" ? PUSH_BANNERS_FOR[source] : null;
  return Boolean(pushed && wasBannerShownRecently(pushed, PUSH_BANNER_COVERS_MS));
}

// A seller notice opens what it is about; without a screen of its own, the
// seller's notifications.
function openSellerNotice(item) {
  if (item.row?.action_target && openUnifiedNotification(mapSurfacePlatformNotification(item.row))) return;
  requestMarketplaceScreen("business-notifications");
}

function announceActivity({ body: genericBody, item, page, source, title: genericTitle, feedback, onOpened }) {
  if (!genericBody || !item) return;
  if (!floatingBannersEnabled && !isTripCritical(page, source, item)) return;
  // UrMall Settings > Seller message alerts: a store's reply to this buyer.
  if (page === "marketplace" && String(item.id || "").startsWith("buyer-message:")
    && getUrMallBuyerSettings().messageAlerts === false) return;
  // UrMall Settings > Order & booking alerts.
  if (page === "marketplace" && source === "orders" && getUrMallBuyerSettings().orderAlerts === false) return;
  // Say what actually happened ("Aminata wants a ride", the message itself),
  // not just "You have a new booking"; the generic line is only a fallback.
  const described = describeActivity({ page, source, item }, i18nText);
  const title = described?.title || genericTitle;
  const body = described ? described.body : genericBody;
  // UrRide Settings > Trip alerts: passenger trip updates.
  if (page === "transport" && source === "notifications" && !item.activityScope
    && readPassengerTripAlertsOff()) return;
  const contextKey = `${page}:${source}`;
  if (pushAlreadySaidIt(page, source) || wasSameBannerShown({ title, body, contextKey })) return;

  // A new-message banner should land on the conversation list, not just the
  // service home, so tapping it takes the user straight toward the message
  // (works cross-service, e.g. tapped from UrRide). Buyer message items carry a
  // "buyer-message:" id; other activity keeps the plain service switch.
  const marketplaceMessage = page === "marketplace" && source === "messages";
  const opensBuyerMessages = marketplaceMessage && String(item.id || "").startsWith("buyer-message:");
  const onOpen = opensBuyerMessages
    ? () => requestMarketplaceScreen("messages", { conversationId: item.conversationId || "" })
    : marketplaceMessage
      ? () => requestMarketplaceScreen("business-messages")
      : page === "marketplace" && source === "orders"
        ? () => requestMarketplaceScreen("orders")
        : page === "marketplace" && source === "notifications"
          ? () => openSellerNotice(item)
          : () => openService(page);

  (feedback || (() => defaultActivityFeedback(page)))();
  const show = () => {
    showNotificationBanner({
      title,
      body,
      contextKey,
      openLabel: page === "marketplace" ? i18nText("common.open") : "Open UrRide",
      onOpen: () => {
        onOpened?.();
        onOpen();
      },
    });
    showKunThaiSystemNotification({
      title,
      body,
      tag: `${contextKey}:${itemId(item)}`,
      target: page === "marketplace" ? `urmall:${source}` : `urride:${source}`,
    }).catch(() => {});
  };
  // The request card on the UrRide home says the same and has the buttons. It is
  // drawn a moment after the request arrives, so look for it then.
  if (page === "transport" && source === "bookings") {
    window.setTimeout(() => {
      if (!isRequestCardInView()) show();
    }, REQUEST_CARD_WAIT_MS);
    return;
  }
  show();
}

// A recipient of shared Visibility Credits gets a live toast + slide-in banner
// the moment the transfer lands, naming the sender (the persisted notification
// row is written by the transfer_visibility_credits RPC). Fires only for the
// recipient-side 'credit_transfer' type, so the sender — who already saw their
// own confirmation toast — is never double-notified.
function announceCreditTransfer(notification) {
  if (!notification || notification.type !== "credit_transfer") return;
  const message = String(notification.message || "").trim()
    || i18nText("profile.creditsReceivedFallback");
  const title = i18nText("profile.creditsShared");

  haptics.light("explore");
  sounds.notification("explore");
  // The banner below carries the full message; the toast stays short.
  showToast("You received credits", "success", { title });
  showNotificationBanner({
    title,
    body: message,
    avatarUrl: notification.actor_avatar_url || "",
    tone: "message",
    contextKey: "explore:credit_transfer",
    openLabel: i18nText("common.open"),
    onOpen: () => requestExploreScreen("notifications"),
  });
}

function mapBuyerOrder(order) {
  return {
    ...order,
    id: `buyer-order:${order.id}`,
    createdAt: order.createdAt || "",
    unread: true,
  };
}

function mapBuyerMessage(message) {
  return {
    ...message,
    conversationId: message.id,
    id: `buyer-message:${message.id}:${message.createdAt || ""}`,
    createdAt: message.createdAt || "",
    unread: true,
  };
}

export default function CrossServiceActivityHost({
  onMarketplaceCountChange,
  onTransportCountChange,
  userId = "",
}) {
  const marketplaceRef = useRef(EMPTY_ACTIVITY);
  const transportRef = useRef(EMPTY_ACTIVITY);

  useEffect(() => {
    if (!userId) {
      marketplaceRef.current = EMPTY_ACTIVITY;
      transportRef.current = EMPTY_ACTIVITY;
      onMarketplaceCountChange?.(0);
      onTransportCountChange?.(0);
      return undefined;
    }

    let active = true;
    let marketplaceBusy = false;
    let transportBusy = false;
    let marketplaceQueued = false;
    let transportQueued = false;
    let sellerCleanup = () => {};
    let buyerMessageCleanup = () => {};
    let transportCompanyCleanup = () => {};
    let passengerTripCleanup = () => {};
    let realtimeChannel = null;
    let ringingBookingId = "";
    let lastMarketplaceRefreshAt = 0;
    let lastTransportRefreshAt = 0;
    let operatorOnline = false;

    marketplaceRef.current = EMPTY_ACTIVITY;
    transportRef.current = EMPTY_ACTIVITY;

    floatingBannersEnabled = true;
    supabase
      .from("user_notification_preferences")
      .select("floating_enabled")
      .eq("user_id", userId)
      .maybeSingle()
      .then(({ data }) => {
        if (active) floatingBannersEnabled = data?.floating_enabled !== false;
      })
      .catch(() => {});

    async function refreshMarketplace() {
      if (!active) return;
      if (marketplaceBusy) {
        marketplaceQueued = true;
        return;
      }
      marketplaceBusy = true;
      lastMarketplaceRefreshAt = Date.now();

      try {
        const modules = await loadActivityModules();
        const [sellerState, buyerOrders, buyerMessages, platformItems] = await Promise.all([
          modules.sellerHeader.fetchSellerHeaderState().catch(() => null),
          modules.buyerMarketplace.fetchBuyerOrders().catch(() => []),
          modules.buyerMarketplace.fetchBuyerMessages().catch(() => []),
          fetchSurfacePlatformNotifications("marketplace", { userId }).catch(() => []),
        ]);
        if (!active) return;

        const sellerOrderItems = sellerState?.orderItems || [];
        const sellerMessageItems = sellerState?.messageItems || [];
        const sellerNotices = sellerState?.notificationItems || [];
        // A buyer's product request has its own banner, which waits for the
        // seller: also when KunThai was closed as it arrived.
        if (floatingBannersEnabled) {
          waitingProductRequestNotices(sellerNotices.map((item) => item.row).filter(Boolean))
            .reverse()
            .forEach((row) => announceProductRequest(row).catch(() => {}));
        }
        const sellerNotificationItems = unseenItems("urmall:seller:notifications", sellerNotices);
        const buyerOrderItems = buyerOrders
          .filter((order) => String(order.status || "").toLowerCase() === "pending")
          .map(mapBuyerOrder);
        const buyerMessageItems = buyerMessages.filter((message) => message.unread).map(mapBuyerMessage);
        const nextState = {
          initialized: true,
          orderItems: [...sellerOrderItems, ...buyerOrderItems],
          sellerOrderItems,
          messageItems: [...sellerMessageItems, ...buyerMessageItems],
          notificationItems: sellerNotificationItems,
          platformItems,
          bookingItems: [],
        };
        const previous = marketplaceRef.current;
        marketplaceRef.current = nextState;
        onMarketplaceCountChange?.(
          nextState.orderItems.length
            + nextState.messageItems.length
            + nextState.notificationItems.length
            + unseenItems("urmall:buyer:notifications", nextState.platformItems).length,
        );

        if (previous.initialized) {
          announceActivity({
            title: i18nText("ui.literals.kb27663c8d970"),
            body: i18nText("ui.literals.k27e7dc4c1d6f"),
            item: firstNewItem(nextState.sellerOrderItems, previous.sellerOrderItems),
            page: "marketplace",
            source: "orders",
          });
          announceActivity({
            title: i18nText("ui.literals.kb27663c8d970"),
            body: i18nText("ui.literals.k509789d18404"),
            item: firstNewItem(nextState.messageItems, previous.messageItems),
            page: "marketplace",
            source: "messages",
          });
          announceActivity({
            title: i18nText("ui.literals.kb27663c8d970"),
            body: i18nText("ui.literals.k8b400f126918"),
            item: firstNewItem(
              nextState.notificationItems.filter((item) => sellerNoticeMayInterrupt(item) && !isProductRequestNotice(item.row)),
              previous.notificationItems,
            ),
            page: "marketplace",
            source: "notifications",
          });
        }
      } finally {
        marketplaceBusy = false;
        if (marketplaceQueued && active) {
          marketplaceQueued = false;
          window.setTimeout(refreshMarketplace, 0);
        }
      }
    }

    async function refreshTransport() {
      if (!active) return;
      if (transportBusy) {
        transportQueued = true;
        return;
      }
      transportBusy = true;
      lastTransportRefreshAt = Date.now();

      try {
        const modules = await loadActivityModules();
        const [operatorAccount, companyAccount] = await Promise.all([
          modules.operatorAccounts.getOperatorAccount().catch(() => null),
          modules.companyAccounts.getTransportCompanyAccount().catch(() => null),
        ]);
        operatorOnline = operatorAccount?.activeStatus === "active";
        const [operationState, passengerItems, platformItems] = await Promise.all([
          modules.transportHeader.fetchTransportOperationBadgeState(operatorAccount, companyAccount).catch(() => ({
            bookingCount: 0,
            notificationCount: 0,
            bookingItems: [],
            notificationItems: [],
          })),
          modules.transportHeader.fetchTransportNotifications(null, null, {
            includeCompany: false,
            includeOperator: false,
            includePassenger: true,
          }).catch(() => []),
          fetchSurfacePlatformNotifications("transport", { userId }).catch(() => []),
        ]);
        if (!active) return;

        const operationNotificationItems = unseenScopedItems(operationState.notificationItems || []);
        const passengerNotificationItems = unseenItems("transport:passenger", passengerItems);
        const nextState = {
          initialized: true,
          orderItems: [],
          messageItems: [],
          bookingItems: operationState.bookingItems || [],
          notificationItems: [...operationNotificationItems, ...passengerNotificationItems],
          platformItems,
        };
        const previous = transportRef.current;
        transportRef.current = nextState;
        onTransportCountChange?.(
          nextState.bookingItems.length
            + nextState.notificationItems.length
            + unseenItems("transport:passenger", nextState.platformItems).length,
        );

        // A ride request rings until it leaves the waiting list (accepted,
        // declined or expired), the banner is opened, or 45 seconds pass.
        if (ringingBookingId && !nextState.bookingItems.some((booking) => itemId(booking) === ringingBookingId)) {
          ringingBookingId = "";
          stopRinging();
        }

        if (previous.initialized) {
          const newBooking = firstNewItem(nextState.bookingItems, previous.bookingItems);
          // Only a solo operator who is online gets the ring; company queues
          // and offline operators get the normal notification.
          const ringForBooking = Boolean(newBooking)
            && newBooking.activitySource === "operator"
            && operatorAccount?.activeStatus === "active";
          announceActivity({
            title: i18nText("ui.literals.kd72dbe16af0c"),
            body: i18nText("ui.literals.kace42db22b36"),
            item: newBooking,
            page: "transport",
            source: "bookings",
            feedback: ringForBooking
              ? () => {
                ringingBookingId = itemId(newBooking);
                startRinging("transport");
              }
              : undefined,
            onOpened: ringForBooking ? stopRinging : undefined,
          });
          // A dashboard's notices only when they are news to this person; the
          // passenger's own trip updates always.
          const newNotification = firstNewItem(
            nextState.notificationItems.filter((item) => !item.activityScope || urrideNoticeMayInterrupt(item, userId)),
            previous.notificationItems,
          );
          announceActivity({
            title: i18nText("ui.literals.kd72dbe16af0c"),
            body: i18nText("ui.literals.k8b400f126918"),
            item: newNotification,
            page: "transport",
            source: "notifications",
            feedback: PASSENGER_TRIP_FEEDBACK[newNotification?.type],
          });
        }
      } finally {
        transportBusy = false;
        if (transportQueued && active) {
          transportQueued = false;
          window.setTimeout(refreshTransport, 0);
        }
      }
    }

    function refreshAll() {
      refreshMarketplace().catch(() => {});
      refreshTransport().catch(() => {});
    }

    // Live updates reload the badges at once; this timer is only a backstop.
    // Timed refreshes wait while a video uploads so they do not compete with
    // it on slow connections; realtime events and user actions still refresh.
    // An online operator keeps checking for ride requests every 20 seconds,
    // as before, even with the app in the background.
    const live = createLiveStatusTracker({ onReconnected: refreshAll });
    const intervalId = window.setInterval(() => {
      if (isHeavyUploadActive()) return;
      const liveConnected = live.isConnected();
      if (operatorOnline || (document.visibilityState !== "hidden"
        && backstopDue({ lastRefreshAt: lastTransportRefreshAt, liveConnected }))) {
        refreshTransport().catch(() => {});
      }
      if (document.visibilityState !== "hidden"
        && backstopDue({ lastRefreshAt: lastMarketplaceRefreshAt, liveConnected })) {
        refreshMarketplace().catch(() => {});
      }
    }, ACTIVITY_REFRESH_MS);
    const seenCleanup = subscribeNotificationSeen(refreshAll);
    // Each area reads its own badges again: a message in UrMall has nothing to
    // do with UrRide's.
    const refreshMarketplaceNow = () => refreshMarketplace().catch(() => {});
    const refreshTransportNow = () => refreshTransport().catch(() => {});
    const eventHandlers = [
      ["marketplace-orders-updated", refreshMarketplaceNow],
      ["marketplace-message-sent", refreshMarketplaceNow],
      ["marketplace-seller-messages-updated", refreshMarketplaceNow],
      ["transport-booking-created", refreshTransportNow],
      ["transport-trip-updated", refreshTransportNow],
    ];
    eventHandlers.forEach(([eventName, handler]) => window.addEventListener(eventName, handler));

    // A live change counts on every UrMall / UrRide badge at once, not only
    // on the bottom tabs, and is never read from a saved answer.
    const marketplaceChanged = () => {
      announceLiveActivity("marketplace");
      refreshMarketplace();
    };
    const transportChanged = () => {
      announceLiveActivity("transport");
      refreshTransport();
    };
    // The same news by phone notification, with KunThai open.
    const onPushActivity = (event) => {
      if (event.detail?.source !== "push") return;
      if (event.detail.area === "marketplace") refreshMarketplace();
      if (event.detail.area === "transport") refreshTransport();
    };
    window.addEventListener(LIVE_ACTIVITY_EVENT, onPushActivity);

    // Answered on the dashboard or the requests screen: its banner goes too.
    const onProductRequestAnswered = (event) => {
      if (event.detail?.answer) markProductRequestsSeen([event.detail.id]).catch(() => {});
    };
    window.addEventListener(PRODUCT_REQUESTS_CHANGED_EVENT, onProductRequestAnswered);
    const stopWatchingRequests = watchProductRequestsOpening();

    // Coming back to KunThai (a push was seen outside the app): live events
    // sent while it was away never arrive, so every badge reloads at once
    // instead of waiting for the next timer.
    let returnTimer = 0;
    const refreshOnReturn = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      window.clearTimeout(returnTimer);
      returnTimer = window.setTimeout(() => {
        if (!active) return;
        refreshAll();
        window.dispatchEvent(new CustomEvent(PLATFORM_NOTIFICATIONS_CHANGED_EVENT, { detail: { sector: "all" } }));
      }, 300);
    };
    document.addEventListener("visibilitychange", refreshOnReturn);
    window.addEventListener("focus", refreshOnReturn);
    const appStateListener = Promise.resolve(CapacitorApp.addListener("appStateChange", ({ isActive }) => {
      if (isActive) refreshOnReturn();
    })).catch(() => null);

    loadActivityModules().then(async (modules) => {
      if (!active) return;
      sellerCleanup = await modules.sellerHeader.subscribeSellerHeaderChanges(marketplaceChanged).catch(() => () => {});
      buyerMessageCleanup = await modules.buyerMarketplace.subscribeBuyerMarketplaceMessages(marketplaceChanged).catch(() => () => {});
      transportCompanyCleanup = modules.companyAccounts.subscribeTransportCompanyUpdates(refreshTransport);
      passengerTripCleanup = modules.passengerTrips.subscribePassengerTrips(transportChanged);
      if (!active) {
        sellerCleanup();
        buyerMessageCleanup();
        transportCompanyCleanup();
        passengerTripCleanup();
        return;
      }

      realtimeChannel = supabase
        .channel(`cross-service-activity-${userId}-${Date.now()}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "marketplace_orders" }, marketplaceChanged)
        .on("postgres_changes", { event: "*", schema: "public", table: "transport_operator_alerts" }, transportChanged)
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "platform_notifications", filter: `user_id=eq.${userId}` },
          (payload) => {
            const sector = String(payload.new?.sector || payload.old?.sector || "");
            if (payload.eventType === "INSERT" && floatingBannersEnabled && isProductRequestNotice(payload.new)) {
              announceProductRequest(payload.new).catch(() => {});
            }
            if (sector === "marketplace") marketplaceChanged();
            if (sector === "transport") transportChanged();
            const type = String(payload.new?.notification_type || payload.old?.notification_type || "");
            window.dispatchEvent(new CustomEvent(PLATFORM_NOTIFICATIONS_CHANGED_EVENT, { detail: { sector, type } }));
          },
        )
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "explore_notifications", filter: `user_id=eq.${userId}` },
          (payload) => { if (active) announceCreditTransfer(payload.new); },
        )
        .subscribe((status) => live.handleStatus(status));
    }).catch(() => {});

    refreshAll();
    return () => {
      active = false;
      stopRinging();
      window.clearInterval(intervalId);
      seenCleanup();
      sellerCleanup();
      buyerMessageCleanup();
      transportCompanyCleanup();
      passengerTripCleanup();
      eventHandlers.forEach(([eventName, handler]) => window.removeEventListener(eventName, handler));
      window.removeEventListener(PRODUCT_REQUESTS_CHANGED_EVENT, onProductRequestAnswered);
      window.removeEventListener(LIVE_ACTIVITY_EVENT, onPushActivity);
      stopWatchingRequests();
      window.clearTimeout(returnTimer);
      document.removeEventListener("visibilitychange", refreshOnReturn);
      window.removeEventListener("focus", refreshOnReturn);
      appStateListener.then((listener) => listener?.remove?.()).catch(() => {});
      if (realtimeChannel) supabase.removeChannel(realtimeChannel);
    };
  }, [onMarketplaceCountChange, onTransportCountChange, userId]);

  // UrMall messages show two ticks to their sender as soon as they reach this
  // phone, whichever screen is open.
  useEffect(() => {
    if (!userId) return undefined;
    let stop = () => {};
    let active = true;
    import("../../Backend/services/marketplace/marketplaceDeliveryReceipts")
      .then((receipts) => { if (active) stop = receipts.startMarketplaceDeliveryReceipts(userId); })
      .catch(() => {});
    return () => {
      active = false;
      stop();
    };
  }, [userId]);

  return null;
}
