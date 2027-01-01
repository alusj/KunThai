// The way to "Buy credits" from anywhere in the app: the person's own profile
// opens with the buying card up. Kept until the profile is there to show it
// (Explore loads when it is first opened).
import { requestExploreScreen } from "./notificationBannerService.js";

export const OPEN_BUY_CREDITS_EVENT = "kunthai-open-buy-credits";
const WAIT_MS = 15_000;
let askedAt = 0;

export function openBuyCredits() {
  askedAt = Date.now();
  requestExploreScreen("Profile");
  window.dispatchEvent(new CustomEvent(OPEN_BUY_CREDITS_EVENT));
}

/** True once for each request, for the profile that answers it. */
export function takeBuyCreditsRequest() {
  const asked = askedAt > 0 && Date.now() - askedAt < WAIT_MS;
  askedAt = 0;
  return asked;
}
