// Pure decisions for the answer buttons on pushes (Accept / Decline, I'm
// coming / OK, Reply / Mark as read). The native sides are KunThaiPushActions (Android, iPhone);
// pushAnswerButtons.js is the app's runtime part.

const TRIP_ROUTE = /^urride:trip:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
// Pushes an operator gets about one of their trips: a new request (and its
// reminders) or an operator alert ("Aminata is coming", "cancelled", ...).
const OPERATOR_KINDS = new Set(["urride_request", "urride_operator"]);
// Buttons the phone answers by itself; should one reach the app, it opens nothing.
const NATIVE_ONLY_ACTIONS = new Set(["KT_ACCEPT", "KT_DECLINE", "KT_COMING", "KT_OK", "KT_REPLY", "KT_READ", "KT_AGAIN", "dismiss"]);

const text = (value) => (typeof value === "string" ? value.trim() : "");

// What a tap on a push opens. (`accept`: an Android push that came without what
// the phone needs to accept by itself; its Accept button opens the card.) An operator's trip push
// opens that card in their requests, not the passenger's trips: a ride request
// as urride:operator-request:<trip> (the app checks it is still open), any
// other operator alert as urride:operator-trip:<trip>. Everything else keeps
// its route. null: open nothing.
export function pushAnswerTarget({ actionId = "", data = {} } = {}) {
  if (NATIVE_ONLY_ACTIONS.has(actionId)) return null;
  const route = text(data?.route);
  const kind = text(data?.kind);
  const accept = text(data?.kt_action) === "accept";
  const trip = TRIP_ROUTE.exec(route)?.[1] || "";
  if (trip && OPERATOR_KINDS.has(kind)) {
    const request = kind === "urride_request";
    return { route: `urride:${request ? "operator-request" : "operator-trip"}:${trip}`, accept, request };
  }
  return { route, accept: false, request: false };
}

// Android sends pushes with buttons as data messages: their title and body sit
// in data. The app's foreground banner reads them like any other push.
export function withPushText(notification) {
  if (!notification || typeof notification !== "object") return notification;
  const data = notification.data && typeof notification.data === "object" ? notification.data : {};
  if (text(notification.title) || text(notification.body)) return notification;
  const title = text(data.title);
  const body = text(data.body);
  return title || body ? { ...notification, title, body } : notification;
}

// The words handed to the phone, from the `pushActions` translations.
export function pushAnswerLabels(t, keys) {
  return Object.fromEntries(keys.map((key) => [key, t(`pushActions.${key}`)]));
}

// A trip opened from a push: still something to answer or follow, or gone.
const LIVE_STATUSES = new Set(["requested", "waiting_operator", "pending_confirmation", "accepted", "arrived", "start_requested", "in_progress", "paused"]);
const WAITING_STATUSES = new Set(["requested", "waiting_operator", "pending_confirmation"]);

export function operatorRequestState(trip, now = Date.now()) {
  if (!trip) return "gone";
  const status = text(trip.status);
  if (!LIVE_STATUSES.has(status)) return "gone";
  const closesAt = trip.broadcast_expires_at ? Date.parse(trip.broadcast_expires_at) : NaN;
  if (WAITING_STATUSES.has(status) && Number.isFinite(closesAt) && closesAt <= now) return "gone";
  return "open";
}
