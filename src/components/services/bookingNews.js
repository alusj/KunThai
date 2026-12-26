// "A booking was made": badges, lists and dashboards all over the app reload on
// this. They wait a moment, so on a slow connection they don't hold up the
// screen the passenger is looking at (the search, or the new trip).
export const BOOKING_NEWS_DELAY_MS = 1200;

export function announceBookingCreated(detail) {
  if (typeof window === "undefined") return;
  window.setTimeout(() => {
    window.dispatchEvent(new CustomEvent("transport-booking-created", { detail }));
  }, BOOKING_NEWS_DELAY_MS);
}
