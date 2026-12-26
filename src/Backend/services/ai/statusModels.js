import { tripFactsForAi } from "./urrideAiModels.js";

// KAI — "where's my order / ride / quote?": which of the person's records to
// show, and the facts the model reads about them. The records themselves are
// loaded by assistantTools/statusTools.js through the app's own services.

export const OPEN_ORDER_STATUSES = ["pending", "shipped"];
export const OPEN_JOB_STATUSES = ["requested", "quoted", "confirmed"];
const SHOWN = 3;

function orderFacts(order) {
  return {
    id: order.id,
    item: order.preview || "",
    seller: order.sellerName,
    status: order.status,
    total: order.totalAmount,
    currency: (order.currency ?? order.product?.currency) || undefined,
    items: order.itemCount || undefined,
    placed: order.createdAt ? String(order.createdAt).slice(0, 16) : undefined,
    personCanCancel: order.status === "pending",
  };
}

function jobFacts(job) {
  return {
    id: job.id,
    provider: job.provider?.name || "",
    service: job.category,
    status: job.status,
    job: String(job.description || "").slice(0, 160),
    when: job.preferred_time || undefined,
    quote: job.quote_amount == null ? null : `${job.quote_amount} ${job.currency || ""}`.trim(),
    quoteNote: job.quote_note || undefined,
    updated: job.updated_at ? String(job.updated_at).slice(0, 16) : undefined,
  };
}

// Open ones first; when nothing is open and the person asked about that kind,
// the latest one or two.
function pick(list, isOpen, asked) {
  const open = list.filter(isOpen);
  if (open.length) return open.slice(0, SHOWN);
  return asked ? list.slice(0, 2) : [];
}

/**
 * @param {object} input
 * @param {"order"|"ride"|"quote"|"any"} input.about
 * @param {{value?: Array, error?: string}|null} input.orders  fetchBuyerOrders()
 * @param {{value?: Array, error?: string}|null} input.trips   fetchActiveTrips()
 * @param {{value?: {userId, jobs}, error?: string}|null} input.jobs  fetchMyServiceJobs()
 * @returns {{ result: object, entities: object }}
 */
export function buildStatusAnswer({ about = "any", orders = null, trips = null, jobs = null }) {
  const want = (kind) => about === "any" || about === kind;
  const orderList = Array.isArray(orders?.value) ? orders.value : [];
  const tripList = Array.isArray(trips?.value) ? trips.value : [];
  // Requests the person made, not jobs they do as a provider.
  const myJobs = (jobs?.value?.jobs || []).filter((job) => job.customer_id === jobs.value.userId);

  let shownOrders = pick(orderList, (order) => OPEN_ORDER_STATUSES.includes(order.status), about === "order");
  const shownTrips = tripList.slice(0, SHOWN);
  let shownJobs = pick(myJobs, (job) => OPEN_JOB_STATUSES.includes(job.status), about === "quote");
  // "Where are my things?" with nothing open: the latest order and request.
  if (about === "any" && !shownOrders.length && !shownTrips.length && !shownJobs.length) {
    shownOrders = orderList.slice(0, 1);
    shownJobs = myJobs.slice(0, 1);
  }

  const unavailable = [orders?.error && "orders", trips?.error && "trips", jobs?.error && "quote requests"].filter(Boolean);
  return {
    result: {
      about,
      ...(want("order") ? { orders: shownOrders.map(orderFacts), openOrders: orderList.filter((order) => OPEN_ORDER_STATUSES.includes(order.status)).length } : {}),
      ...(want("ride") ? { activeTrips: shownTrips.map(tripFactsForAi).filter(Boolean) } : {}),
      ...(want("quote") ? { quoteRequests: shownJobs.map(jobFacts), openRequests: myJobs.filter((job) => OPEN_JOB_STATUSES.includes(job.status)).length } : {}),
      ...(unavailable.length ? { couldNotLoad: unavailable, firstError: orders?.error || trips?.error || jobs?.error } : {}),
      note: "Each one is shown to the person as a status card with its actions. Cancelling an order, accepting a quote or changing a trip is the person's own tap on the card or in the app; never say you did it. Live positions and ETAs are on the trip screen.",
    },
    entities: {
      statusOrders: shownOrders,
      statusTrips: shownTrips,
      statusJobs: shownJobs,
    },
  };
}
