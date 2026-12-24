// Shows a buyer's product request to the seller: one banner that stays until
// they open it, answer it or close it. CrossServiceActivityHost is the only
// caller, so the live update and the push for the same request can't each
// show their own.
import supabase from "../../lib/supabaseClient";
import { resizedImageUrl } from "../../lib/imageProxy";
import { t } from "../../../i18n/index.js";
import { haptics, sounds } from "../feedbackService";
import {
  OPEN_MARKETPLACE_SCREEN_EVENT,
  dismissNotificationBanner,
  isBannerContextActive,
  requestMarketplaceScreen,
  showNotificationBanner,
} from "../notificationBannerService";
import {
  PRODUCT_REQUEST_NOTICE_TYPE,
  PRODUCT_REQUESTS_CONTEXT,
  productRequestContextKey,
  productRequestIds,
  productRequestNoticeText,
} from "./productRequestNotice.js";

// Shown, opened or found closed since KunThai started.
const handled = new Set();
// Opening the screen takes a moment; no banner may slip in meanwhile.
const OPENING_MS = 15_000;
let openingUntil = 0;

// Whatever opens the requests screen (a banner, a phone notification, the
// seller's notification list) asks UrMall for it; the banner steps aside.
export function watchProductRequestsOpening() {
  function onOpen(event) {
    if (event.detail?.screen !== "business-requests") return;
    openingUntil = Date.now() + OPENING_MS;
    const requestId = event.detail.request?.requestId;
    if (!requestId) return;
    handled.add(requestId);
    dismissNotificationBanner(productRequestContextKey(requestId));
  }
  window.addEventListener(OPEN_MARKETPLACE_SCREEN_EVENT, onOpen);
  return () => window.removeEventListener(OPEN_MARKETPLACE_SCREEN_EVENT, onOpen);
}

function screenIsOpen() {
  return Date.now() < openingUntil || isBannerContextActive(PRODUCT_REQUESTS_CONTEXT);
}

/** The newest request notice's ids, for a push that doesn't name its request. */
export async function latestProductRequestNotice() {
  const { data } = await supabase
    .from("platform_notifications")
    .select("action_data")
    .eq("notification_type", PRODUCT_REQUEST_NOTICE_TYPE)
    .order("created_at", { ascending: false })
    .limit(1);
  return productRequestIds(data?.[0]);
}

/** The seller has these requests in front of them: no banner, and read in the bell. */
export async function markProductRequestsSeen(requestIds = []) {
  const ids = requestIds.filter(Boolean);
  if (!ids.length) return;
  ids.forEach((id) => {
    handled.add(id);
    dismissNotificationBanner(productRequestContextKey(id));
  });
  const at = new Date().toISOString();
  await supabase
    .from("platform_notifications")
    .update({ status: "read", read_at: at, seen_at: at })
    .eq("notification_type", PRODUCT_REQUEST_NOTICE_TYPE)
    .eq("status", "unread")
    .in("action_data->>requestId", ids);
}

export async function announceProductRequest(row) {
  const { requestId, businessId } = productRequestIds(row);
  if (!requestId || handled.has(requestId) || screenIsOpen()) return;
  handled.add(requestId);

  let request = null;
  try {
    // Loaded when needed: it brings the photo upload code with it.
    const { fetchBusinessProductRequests } = await import("./productRequestService");
    request = (await fetchBusinessProductRequests(businessId)).find((item) => item.id === requestId) || null;
    // Closed by the buyer, or this shop already answered.
    if (!request || request.answer !== "pending") return;
  } catch {
    // Offline or slow: the notice's own words still say what is wanted.
  }
  if (screenIsOpen()) return;

  const { title, body, photoUrl } = productRequestNoticeText(row, request, t);
  const shown = showNotificationBanner({
    title,
    body,
    avatarUrl: photoUrl ? resizedImageUrl(photoUrl, { width: 140, quality: 70 }) : "",
    tone: "activity",
    contextKey: productRequestContextKey(requestId),
    openLabel: t("common.open"),
    persistent: true,
    onOpen: () => requestMarketplaceScreen("business-requests", { request: { businessId, requestId } }),
    // Closed with the X: it stays unread in the seller's notifications, but
    // the banner doesn't come back.
    onDismiss: () => {
      supabase.from("platform_notifications").update({ seen_at: new Date().toISOString() }).eq("id", row.id).then(() => {}, () => {});
    },
  });
  if (!shown) return;
  haptics.light("marketplace");
  sounds.notification("marketplace");
}
