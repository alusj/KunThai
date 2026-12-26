// The last count behind the UrRide truck button (waiting bookings and new
// notices), kept while the app is open. UrRide draws one screen at a time, so
// its home starts over on every return: it shows this count until the fresh one
// arrives, instead of no number for a moment.
import { getUnseenNotificationCount } from "./notificationSeenStore.js";

const counts = new Map();
let lastOrder = 0;

function keyOf(operatorAccount, companyAccount) {
  return `${operatorAccount?.id || ""}|${companyAccount?.id || ""}`;
}

/** Call before asking for a count; an older answer never replaces a newer one. */
export function nextOperationCountOrder() {
  lastOrder += 1;
  return lastOrder;
}

export function rememberOperationCount(operatorAccount, companyAccount, order, state) {
  const key = keyOf(operatorAccount, companyAccount);
  if ((counts.get(key)?.order || 0) > order) return;
  counts.set(key, { order, state });
}

/**
 * The last count for these accounts, or null. What was opened since then no
 * longer counts: "seen" is read again, so a cleared number does not come back.
 */
export function lastOperationCount(operatorAccount, companyAccount) {
  const state = counts.get(keyOf(operatorAccount, companyAccount))?.state;
  if (!state) return null;
  const notificationCount = (state.notificationItems || [])
    .filter((item) => getUnseenNotificationCount(item.activityScope, [item], { unreadOnly: true }) > 0)
    .length;
  const bookingCount = Number(state.bookingCount || 0);
  return { ...state, notificationCount, totalCount: bookingCount + notificationCount };
}
