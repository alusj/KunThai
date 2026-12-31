// In-app notification banners: tappable cards that slide in at the top when
// something happens elsewhere in the app (a message in another conversation,
// a new follower, a comment). Rendered by NotificationBannerHost at the app
// root. Suppression works through "contexts": screens register the content
// they are currently showing (e.g. conversation:<id>) and banners for that
// context are skipped, so users never get a banner for what is already on
// screen.

import { readExploreSettings } from "./explore/preferencesService";
import { announceConnectionTrouble, isOnline } from "./networkService";
import { showToast } from "./toastService";

export const BANNER_EVENT = "kuntai-notification-banner";
export const BANNER_DISMISS_EVENT = "kuntai-notification-banner-dismiss";
export const OPEN_EXPLORE_SCREEN_EVENT = "kuntai-open-explore-screen";
export const OPEN_EXPLORE_SPACE_EVENT = "kuntai-open-explore-space";
export const OPEN_MARKETPLACE_SCREEN_EVENT = "kuntai-open-marketplace-screen";

const activeContexts = new Set();
// contextKey -> when its last banner was shown (for push de-duplication).
const recentBanners = new Map();
let pendingExploreScreen = "";
let pendingExploreSpace = null;
let pendingMarketplaceRequest = null;

export function runNotificationAction(action) {
  if (!isOnline()) {
    // The global network toast is the offline notice.
    if (!announceConnectionTrouble()) {
      showToast("You're offline now", "warning", {
        title: "No network",
      });
    }
    return false;
  }

  return action?.() !== false;
}

export function setBannerContext(key, active) {
  if (!key) return;
  if (active) activeContexts.add(key);
  else activeContexts.delete(key);
}

// The main page on screen (App reports it). Explore stays mounted behind
// UrMall and UrRide, so a conversation left open there must not silence its
// banners while another page is showing.
let visibleMainPage = "";

export function setVisibleMainPage(page) {
  visibleMainPage = String(page || "");
}

export function isBannerContextActive(key) {
  if (!key || !activeContexts.has(key)) return false;
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return false;
  if (key.startsWith("conversation:") && visibleMainPage && visibleMainPage !== "explore") return false;
  return true;
}

// Was a banner whose context key starts with one of these prefixes shown in
// the last withinMs? A push that arrives while the app is open uses it to
// avoid a second banner for what the realtime banner already announced.
export function wasBannerShownRecently(prefixes = [], withinMs = 10_000) {
  const since = Date.now() - withinMs;
  for (const [key, shownAt] of recentBanners) {
    if (shownAt >= since && prefixes.some((prefix) => prefix && key.startsWith(prefix))) return true;
  }
  return false;
}

/** News of this kind was just told in a banner with another context key. */
export function markBannerShown(key) {
  if (key) recentBanners.set(key, Date.now());
}

// The live update and the push about one thing carry the same words, and
// either can arrive first (the live update waits for its details to load).
// The second one is not shown. A push may cut a long body shorter, so only
// the start of it counts.
const SAME_NEWS_MS = 20_000;
const recentTexts = new Map();

function bannerTextKey(title, body) {
  const plain = (value) => String(value || "").replace(/\s+/g, " ").trim();
  return `${plain(title)}|${plain(body).slice(0, 60)}`;
}

export function wasSameBannerShown({ title, body, contextKey = "" }) {
  const last = recentTexts.get(bannerTextKey(title, body));
  return Boolean(last && last.contextKey !== contextKey && Date.now() - last.at < SAME_NEWS_MS);
}

/** Take the banner for this context off the screen (what it said is handled). */
export function dismissNotificationBanner(contextKey) {
  if (!contextKey || typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(BANNER_DISMISS_EVENT, { detail: { contextKey } }));
}

// persistent: stays until it is opened, closed, or dismissed by its context,
// for news that needs an answer. onDismiss runs when the person closes it.
// switches: opening it goes to another account of the person (a Space), shown
// as a Switch button.
export function showNotificationBanner({ title, body, avatarUrl = "", tone = "message", contextKey = "", onOpen = null, openLabel = "Open", switches = false, persistent = false, onDismiss = null }) {
  if (!title && !body) return false;
  if (readExploreSettings().feedbackFx.banners === false) return false;
  if (isBannerContextActive(contextKey)) return false;
  if (wasSameBannerShown({ title, body, contextKey })) return false;

  const now = Date.now();
  recentTexts.set(bannerTextKey(title, body), { at: now, contextKey });
  for (const [key, last] of recentTexts) if (now - last.at > SAME_NEWS_MS) recentTexts.delete(key);
  if (contextKey) {
    recentBanners.set(contextKey, now);
    for (const [key, shownAt] of recentBanners) if (now - shownAt > 60_000) recentBanners.delete(key);
  }
  window.dispatchEvent(
    new CustomEvent(BANNER_EVENT, {
      detail: {
        id: `banner-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        title: String(title || ""),
        body: String(body || ""),
        avatarUrl,
        tone,
        contextKey,
        onOpen: typeof onOpen === "function" ? onOpen : null,
        openLabel,
        switches: switches === true,
        persistent: persistent === true,
        onDismiss: typeof onDismiss === "function" ? onDismiss : null,
      },
    }),
  );
  return true;
}

// Deep-link helper: banners can ask the app to land on a specific Explore
// screen (Messages, Notifications). The request survives the Explore module
// mounting lazily — Explore consumes the pending value on mount.
export function requestExploreScreen(screen) {
  pendingExploreScreen = String(screen || "");
  window.dispatchEvent(new CustomEvent("kuntai-return-main-page", { detail: { page: "explore" } }));
  window.dispatchEvent(new CustomEvent(OPEN_EXPLORE_SCREEN_EVENT, { detail: { screen: pendingExploreScreen } }));
}

export function consumePendingExploreScreen() {
  const screen = pendingExploreScreen;
  pendingExploreScreen = "";
  return screen;
}

// Switch in a Space's banner: use the app as that Space, on this screen. Kept
// until Explore has the person's Spaces (it may still be opening).
export function requestExploreSpace(spaceId, screen = "Activity") {
  if (!spaceId) return;
  pendingExploreSpace = { spaceId, screen };
  window.dispatchEvent(new CustomEvent("kuntai-return-main-page", { detail: { page: "explore" } }));
  window.dispatchEvent(new CustomEvent(OPEN_EXPLORE_SPACE_EVENT));
}

export function takePendingExploreSpace(spaces = []) {
  const target = pendingExploreSpace;
  const space = target ? spaces.find((item) => item.spaceId === target.spaceId && item.membershipStatus !== "pending") : null;
  if (!space) return null;
  pendingExploreSpace = null;
  return { space, screen: target.screen };
}

// Marketplace deep-link: a cross-service banner (e.g. a new UrMall message
// arriving while the user is in UrRide) can ask the app to switch to UrMall and
// land on a specific screen. Mirrors requestExploreScreen: the pending value
// survives UrMall mounting lazily and is consumed on mount, while the event
// covers the already-mounted case.
export function requestMarketplaceScreen(screen, detail = {}) {
  pendingMarketplaceRequest = {
    ...detail,
    screen: String(screen || ""),
  };
  window.dispatchEvent(new CustomEvent("kuntai-return-main-page", { detail: { page: "marketplace" } }));
  window.dispatchEvent(new CustomEvent(OPEN_MARKETPLACE_SCREEN_EVENT, { detail: pendingMarketplaceRequest }));
}

export function consumePendingMarketplaceScreen() {
  const request = pendingMarketplaceRequest;
  pendingMarketplaceRequest = null;
  return request;
}
