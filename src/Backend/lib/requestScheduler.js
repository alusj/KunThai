// How many database requests this device has open at once, and which go first.
//
// Opening the app (or signing in) used to send about 45 database requests in
// the same second: badges, settings, UrRide and UrMall accounts, messages and
// the Explore feed. The server answered them all together, slowly: on
// 2026-12-20 a fresh sign-in waited 13-18 s for each, the Explore feed included
// (17 s on the loading cards). With at most a few open at a time, each is
// answered quickly, and the requests that fill the screen being looked at (the
// Explore feed, its posts and reactions, and anything the person just did) go
// to the front of the line instead of waiting behind the background ones.
//
// Only the database API (/rest/v1/) is scheduled. Sign-in, file uploads and
// downloads, server functions and live updates go straight through.

export const MAX_IN_FLIGHT = 6;

// Reads that fill Explore's first screen.
const FIRST_SCREEN_PATHS = [
  /\/rest\/v1\/rpc\/get_recommended_(feed|swip)(_v2)?(\?|$)/,
  /\/rest\/v1\/rpc\/get_recommended_explore_ads(\?|$)/,
  // The person's own adverts are put in the feed before it is shown: behind
  // settings and push reads this one request kept the skeleton up for 2 s more
  // on a Galaxy A06 (2026-12-29).
  /\/rest\/v1\/explore_ad_campaigns(\?|$)/,
  /\/rest\/v1\/explore_posts(\?|$)/,
  /\/rest\/v1\/explore_post_likes(\?|$)/,
  /\/rest\/v1\/explore_post_saves(\?|$)/,
  /\/rest\/v1\/explore_profiles(\?|$)/,
  // A profile's posts are filtered by whom the viewer follows, and show with
  // their comment counts: without these the posts wait behind background reads.
  /\/rest\/v1\/explore_post_comments(\?|$)/,
  /\/rest\/v1\/explore_follows(\?|$)/,
  /\/rest\/v1\/explore_identity_connections(\?|$)/,
];

// Reads that fill the UrMall seller dashboard. Opening it used to wait behind
// about 40 Explore, notification and UrRide reads: 6-9 s on a Galaxy A06
// (2026-12-24).
const SELLER_DASHBOARD_PATHS = [
  /\/rest\/v1\/marketplace_businesses\?/,
  /\/rest\/v1\/marketplace_business_admins\?/,
  /\/rest\/v1\/marketplace_[a-z_]+\?(.*&)?business_id=eq\./,
  /\/rest\/v1\/rpc\/get_kunthai_business_subscription(\?|$)/,
];

// What the badges and an open chat read when something new arrives.
const LIVE_READ_PATHS = [
  /\/rest\/v1\/rpc\/(list_explore_conversations|mark_explore_messages_delivered)(\?|$)/,
  /\/rest\/v1\/(explore_messages|explore_spaces|explore_notifications|platform_notifications)\?/,
  /\/rest\/v1\/(marketplace_orders|marketplace_customer_messages|transport_trips|transport_operator_alerts)\?/,
];
// UrRide's live cards and the steps taken on them (a booking, an accept, a
// pickup, a drop-off): always first. On 2026-12-27 a booker's delivery card
// came back 7-13 s after KunThai was reopened, behind Explore, UrMall and
// badge reads, while the server answered each of these in under 0.2 s.
const URRIDE_LIVE_PATHS = [
  /\/rest\/v1\/transport_trips\?(?=.*[?&](passenger_id|fleet_id)=eq\.)(?=.*[?&]status=in\.)/,
  /\/rest\/v1\/rpc\/(transport_my_parcels|transport_parcel_[a-z_]+|get_transport_trip_operator_contacts|transport_broadcast_booking_status|expand_transport_broadcast_booking|accept_transport_broadcast_request|cancel_transport_broadcast_booking|create_transport_delivery_booking|mark_transport_trip_on_the_way)(\?|$)/,
];
// UrRide's own first screen: the operators near the person.
const URRIDE_HOME_PATH = /\/rest\/v1\/rpc\/transport_available_operators_nearby(\?|$)/;
const LIVE_READS_MS = 3000;
let liveReadsUntil = 0;

// Something new just arrived (a message, an order, a trip): for a moment its
// reads go ahead of background ones, so the badge does not wait in line behind
// whatever a screen is loading. At other times they keep their normal place.
export function hurryLiveReads(ms = LIVE_READS_MS) {
  liveReadsUntil = Date.now() + ms;
}

// The screen being looked at, set by App.jsx. Explore's reads go first unless
// it is the seller dashboard ("seller"); UrRide's operators join them while
// UrRide is in front ("transport").
let screenInFront = "";

export function setScreenInFront(screen) {
  screenInFront = screen || "";
}

function requestUrl(input) {
  return typeof input === "string" ? input : input?.url || String(input || "");
}

function requestMethod(input, init) {
  return String(init?.method || input?.method || "GET").toUpperCase();
}

export function isScheduledRequest(input) {
  return /\/rest\/v1\//.test(requestUrl(input));
}

// "high" goes ahead of "normal". A change the person made (a like, a save, an
// edit, a delete) is high too, so it never waits behind background reads; an
// RPC is a POST either way, so only the ones listed above are high.
export function requestPriority(input, init = {}) {
  const url = requestUrl(input);
  const method = requestMethod(input, init);
  const firstPaths = screenInFront === "seller" ? SELLER_DASHBOARD_PATHS : FIRST_SCREEN_PATHS;
  if (firstPaths.some((pattern) => pattern.test(url))) return "high";
  if (screenInFront === "transport" && URRIDE_HOME_PATH.test(url)) return "high";
  if (URRIDE_LIVE_PATHS.some((pattern) => pattern.test(url))) return "high";
  if (Date.now() < liveReadsUntil && LIVE_READ_PATHS.some((pattern) => pattern.test(url))) return "high";
  if (["PATCH", "PUT", "DELETE"].includes(method)) return "high";
  if (method === "POST" && !/\/rest\/v1\/rpc\//.test(url)) return "high";
  return "normal";
}

function abortError(signal) {
  if (signal?.reason !== undefined) return signal.reason;
  try {
    return new DOMException("The operation was aborted.", "AbortError");
  } catch {
    const error = new Error("The operation was aborted.");
    error.name = "AbortError";
    return error;
  }
}

export function createRequestScheduler(baseFetch, { maxInFlight = MAX_IN_FLIGHT, priorityOf = requestPriority } = {}) {
  let inFlight = 0;
  const queue = [];

  function next() {
    while (inFlight < maxInFlight) {
      if (!queue.length) return;
      // Decided now, not when it joined the line: the person may have moved to
      // another screen since.
      const first = queue.findIndex((job) => priorityOf(job.input, job.init) === "high");
      queue.splice(Math.max(0, first), 1)[0].start();
    }
  }

  function scheduledFetch(input, init = {}) {
    if (!isScheduledRequest(input)) return baseFetch(input, init);
    const signal = init?.signal;
    if (signal?.aborted) return Promise.reject(abortError(signal));

    return new Promise((resolve, reject) => {
      const job = {
        input,
        init,
        start() {
          signal?.removeEventListener?.("abort", onAbortWhileQueued);
          inFlight += 1;
          let settled = false;
          const done = () => {
            if (settled) return;
            settled = true;
            inFlight -= 1;
            next();
          };
          Promise.resolve()
            .then(() => baseFetch(input, init))
            .then(
              (response) => {
                done();
                resolve(response);
              },
              (error) => {
                done();
                reject(error);
              },
            );
        },
      };
      // A request given up while still waiting leaves the line at once.
      function onAbortWhileQueued() {
        const index = queue.indexOf(job);
        if (index >= 0) queue.splice(index, 1);
        reject(abortError(signal));
      }
      signal?.addEventListener?.("abort", onAbortWhileQueued, { once: true });
      queue.push(job);
      next();
    });
  }

  scheduledFetch.stats = () => ({ inFlight, queued: queue.length });
  return scheduledFetch;
}
