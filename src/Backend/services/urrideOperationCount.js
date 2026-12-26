// The last count behind the UrRide truck button (waiting bookings and new
// notices), kept while the app is open. UrRide draws one screen at a time, so
// its home starts over on every return: it shows this count until the fresh one
// arrives, instead of no number for a moment.
import { getUnseenNotificationCount } from "./notificationSeenStore.js";

const counts = new Map();
let lastOrder = 0;

function keyOf(operatorAccount, companyAccount) {
  // The same company can be opened by different users or with narrower
  // permissions. Only reuse a count from the same dashboard and access scope.
  const access = companyAccount?.access;
  return JSON.stringify([
    operatorAccount?.id, operatorAccount?.fleetId, operatorAccount?.companyFleetId,
    companyAccount?.id, access?.userId || companyAccount?.userId, access?.operatorId,
    Boolean(access?.isOwner), Boolean(access?.canViewAllBookings), Boolean(access?.canViewCompanyActivity),
  ]);
}

/** Call before asking for a count; an older answer never replaces a newer one. */
export function nextOperationCountOrder() {
  lastOrder += 1;
  return lastOrder;
}

export function rememberOperationCount(operatorAccount, companyAccount, order, state) {
  const key = keyOf(operatorAccount, companyAccount);
  if ((counts.get(key)?.order || 0) > order) return lastOperationCount(operatorAccount, companyAccount);
  counts.set(key, { order, state });
  return state;
}

// A failed read leaves that queue alone. An empty response, by contrast,
// means its bookings have actually cleared.
export function lastOperationBookings(operatorAccount, companyAccount, source) {
  const items = counts.get(keyOf(operatorAccount, companyAccount))?.state?.bookingItems;
  return items?.filter((item) => item.activitySource === source);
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
