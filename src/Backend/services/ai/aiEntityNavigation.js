import { getAiSurface } from "./aiSurfaceService";

// KAI — opening real KunThai items from assistant results.
//
// Every card the assistant shows is a real record, opened through the same
// events the rest of KunThai already uses. When the person is in another
// section, KunThai switches section first and re-sends the open until the
// section (which mounts lazily) confirms it received it.

const PAGE_FOR_SECTION = { explore: "explore", urmall: "marketplace", urride: "transport" };
const RETRY_MS = 350;
const MAX_TRIES = 12;

export function openSection(section, detail = {}) {
  const page = PAGE_FOR_SECTION[section];
  if (!page || typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("kuntai-return-main-page", { detail: { page, ...detail } }));
}

function dispatchUntilHandled(eventName, detail, section, onGiveUp) {
  if (typeof window === "undefined") return;

  const send = () => {
    const payload = { ...detail };
    window.dispatchEvent(new CustomEvent(eventName, { detail: payload }));
    return payload.handled === true;
  };

  if (getAiSurface().surface === section && send()) return;

  openSection(section);
  let tries = 0;
  const timer = window.setInterval(() => {
    tries += 1;
    if (send()) {
      window.clearInterval(timer);
    } else if (tries >= MAX_TRIES) {
      window.clearInterval(timer);
      onGiveUp?.();
    }
  }, RETRY_MS);
}

/**
 * Open Area View at a destination through the same event UrMall's seller
 * directions use. Routing, operators and fares are calculated there by
 * UrRide's existing services; nothing is booked by opening it.
 */
export function openAreaViewDestination(destination) {
  if (!destination || typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("kuntai-open-area-view", { detail: { autoRoute: true, destination } }));
}

export const KAI_TRIP_BOOKING_EVENT = "kunthai-kai-trip-booking";

/**
 * Hand KAI's answers to UrRide's real booking form: the chosen operator's
 * booking drawer, or the open-booking sheet, opened already filled in. The
 * passenger reviews it there and presses Send; nothing is booked here.
 */
export function openKaiTripBooking(booking) {
  if (!booking?.kind) return;
  dispatchUntilHandled(KAI_TRIP_BOOKING_EVENT, { booking }, "urride");
}

export const KAI_ORDER_EVENT = "kunthai-kai-order";
// Sent first: a product or meal that is already open fills its own form.
export const KAI_ORDER_FORM_EVENT = "kunthai-kai-order-form";

/**
 * Hand KAI's order answers to UrMall's real order form: the product (or
 * restaurant meal) opens with its order form already filled in. The buyer
 * checks it there and taps Complete order (after the usual caution card);
 * nothing is ordered here. `listing` is the meal's catalog row when known.
 */
export function openKaiOrder({ product, order, listing = null } = {}) {
  if (!product?.id || !order || typeof window === "undefined") return;
  const openHere = { product, order };
  window.dispatchEvent(new CustomEvent(KAI_ORDER_FORM_EVENT, { detail: openHere }));
  if (openHere.handled === true) {
    if (getAiSurface().surface !== "urmall") openSection("urmall");
    return;
  }
  dispatchUntilHandled(KAI_ORDER_EVENT, { product, order, listing }, "urmall");
}

export const KAI_QUOTE_EVENT = "kunthai-kai-quote";

/**
 * Hand KAI's quote request answers to the provider's REAL "Request a quote"
 * form: the provider opens with the form filled in. The person checks it
 * there and taps Send; nothing is sent here.
 */
export function openKaiQuote({ provider, request } = {}) {
  if (!provider?.userId || !request) return;
  dispatchUntilHandled(KAI_QUOTE_EVENT, { provider, request }, "urmall");
}

/** Open a service provider KAI found, on UrMall's own provider screen. */
export function openServiceProvider(provider) {
  if (!provider?.userId) return;
  dispatchUntilHandled("urmall-open-people-screen", { screen: "service-provider", provider, providerId: provider.userId }, "urmall");
}

/** Open an Explore search result through Explore's own events. */
export function openExploreResult(item) {
  if (!item) return;
  if ((item.type === "feed" || item.type === "swip") && item.postId) {
    dispatchUntilHandled("explore-open-tab", { tab: item.type === "swip" ? "Swip" : "UrFeed", postId: item.postId }, "explore");
  } else if (item.type === "people" && item.userId) {
    dispatchUntilHandled(
      "kuntai-open-profile",
      { userId: item.userId, displayName: item.title || "", username: item.username || "", avatarUrl: item.avatarUrl || "" },
      "explore",
    );
  } else if (item.type === "hashtag" && item.query) {
    dispatchUntilHandled("explore-search-query", { query: item.query }, "explore");
  }
}

export function openMarketplaceProduct(product) {
  if (!product?.id) return;
  dispatchUntilHandled("marketplace-open-product", { product }, "urmall");
}

export function openMarketplaceSeller(seller) {
  if (!seller?.id) return;
  dispatchUntilHandled("marketplace-open-seller", { seller }, "urmall");
}

/** Open a seller from a shared profile link or QR code (Marketplace leaves any workspace first). */
/** Open an Explore profile (a person by userId, or a Space by spaceId) from a shared link or QR code. */
export function openSharedExploreProfile({ userId = "", spaceId = "" } = {}) {
  if (!userId && !spaceId) return;
  dispatchUntilHandled("kuntai-open-profile", spaceId ? { spaceId } : { userId }, "explore");
}

/**
 * Open a shared Explore post or Swip from a link: the same open as a
 * notification (the exact post pinned first, fetched by id), so Swip never
 * scrolls past other clips or plays another one first.
 */
export function openSharedExplorePost({ postId = "", tab = "", openComments = false, commentId = "" } = {}) {
  if (!postId) return;
  dispatchUntilHandled(
    "explore-open-tab",
    { tab: tab === "UrFeed" ? "UrFeed" : "Swip", postId, closeMenus: true, openComments, commentId },
    "explore",
  );
}

/** Open UrFeed or Swip itself, closing any Explore screen open on top. */
export function openExploreTab(tab = "UrFeed") {
  dispatchUntilHandled("explore-open-tab", { tab: tab === "Swip" ? "Swip" : "UrFeed", closeMenus: true }, "explore");
}

/** Open Explore's own composer full screen, over UrFeed. */
export function openExploreComposer(type = "text") {
  openExploreTab("UrFeed");
  dispatchUntilHandled("explore-create-post", { type }, "explore");
}

export function openSharedMarketplaceSeller(seller) {
  if (!seller?.id) return;
  dispatchUntilHandled("marketplace-open-shared-seller", { seller }, "urmall");
}

export function openSharedMarketplaceListing(type, id) {
  if (!id || !["restaurant", "property"].includes(type)) return;
  dispatchUntilHandled("marketplace-open-vertical", { type, id }, "urmall");
}

export function openMarketplaceVertical(type, item) {
  if (!type || !item?.id) return;
  // Meals, rooms and properties live in a view that is not always mounted; if
  // nothing picks the listing up, open the business that offers it instead.
  dispatchUntilHandled("marketplace-open-vertical", { type, item }, "urmall", () => {
    if (item.businessId) openMarketplaceSeller({ id: item.businessId, name: item.businessName || "" });
  });
}
