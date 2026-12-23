// "Get more buyers" (UrMall) and "Get more passengers" (UrRide): the possible
// reasons a seller's products or an operator's vehicle are seen but not
// contacted, each with the fix its dashboard opens. Plain rules, unit-tested;
// the cards only display what these return.
//
// A reason is { id, state, text: { key, vars }, action }:
//   state "fix"     something to do; `action.id` names the button
//   state "pending" waiting on KunThai (verification under review), no button
//   state "done"    already fine; the card shows a green check
// A reason whose data is unknown (a server figure not available yet) is left
// out rather than guessed.
//
// `struggling` says whether the card belongs on the dashboard at all: someone
// doing well is not shown a list of things to fix.

// Passengers (or product viewers) before "seen but not contacted" is raised.
export const SEEN_ALERT_MIN = 30;
export const PHOTOS_MIN = 3;
export const DESCRIPTION_MIN = 60;
export const SLOW_REPLY_MINUTES = 60;
// A price counts as high when it is 20% above the middle price of at least
// five similar listings nearby.
export const PRICE_HIGH_RATIO = 1.2;
export const PRICE_MIN_COMPARABLE = 5;
export const FEW_AREA_USERS = 200;
export const FEW_AREA_REQUESTS = 10;
export const FEW_SEEN = 10;
export const LOW_RATING = 4;
export const LOW_RATING_MIN_REVIEWS = 3;

// One contact (a buyer's message, a booking) per this many people who saw them
// is doing well; fewer is not.
export const SEEN_PER_CONTACT = 50;
export const MISSED_MANY = 3;

const VERIFIED = new Set(["verified", "recommended", "approved", "verified_recommended"]);
const UNDER_REVIEW = new Set(["pending", "submitted", "under_review", "pending_review", "in_review", "verification_pending"]);

function status(value) {
  return String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function known(value) {
  return value !== null && value !== undefined && Number.isFinite(Number(value));
}

function reason(id, state, key, vars = {}, action = null) {
  return { id, state, text: { key: `growthTips.reasons.${id}.${key}`, vars }, action: state === "fix" ? action : null };
}

function verificationReason(verificationStatus) {
  const value = status(verificationStatus);
  if (VERIFIED.has(value)) return reason("verification", "done", "done");
  if (UNDER_REVIEW.has(value)) return reason("verification", "pending", "pending");
  return reason("verification", "fix", "fix", {}, { id: "verify" });
}

function ratingReason(rating, reviewCount, shareAction, readAction) {
  const count = Number(reviewCount || 0);
  const value = Number(rating || 0);
  if (count === 0) return reason("rating", "fix", "none", {}, { id: shareAction });
  if (count >= LOW_RATING_MIN_REVIEWS && value > 0 && value < LOW_RATING) {
    return reason("rating", "fix", "low", { rating: value.toFixed(1) }, { id: readAction });
  }
  return reason("rating", "done", "done", { rating: value.toFixed(1), count });
}

function hasLowRating(rating, reviewCount) {
  return Number(reviewCount || 0) >= LOW_RATING_MIN_REVIEWS && Number(rating || 0) > 0 && Number(rating) < LOW_RATING;
}

// Seen by enough people to judge, and too few of them got in touch.
function fewContacts(seen, contacts) {
  return seen >= SEEN_ALERT_MIN && contacts * SEEN_PER_CONTACT < seen;
}

function effectivePrice(product = {}) {
  const discount = Number(product.discountPrice || 0);
  const price = Number(product.price || 0);
  return discount > 0 && (price <= 0 || discount < price) ? discount : price;
}

function isHigh(value, median, count) {
  return Number(count || 0) >= PRICE_MIN_COMPARABLE
    && Number(median || 0) > 0
    && Number(value || 0) > Number(median) * PRICE_HIGH_RATIO;
}

function summarize(reasons) {
  const fixes = reasons.filter((item) => item.state === "fix").length;
  return { fixes, allDone: fixes === 0 && reasons.every((item) => item.state === "done") };
}

/**
 * UrMall seller.
 *
 * input.products: [{ id, name, price, discountPrice, stock, status, views,
 *   photoCount, descriptionLength, category, buyersMessaged }]
 * input.priceContext: { [productId]: { median, count } } or null
 * input.areaUsers: KunThai users in the seller's region, or null
 */
export function sellerGrowthReasons(input = {}) {
  const products = (input.products || []).filter((product) => !product.status || product.status === "active");
  // The product most seen without a single buyer message: the card's headline
  // and the one its product reasons are about.
  const focus = products
    .filter((product) => Number(product.views || 0) >= SEEN_ALERT_MIN && Number(product.buyersMessaged || 0) === 0)
    .sort((a, b) => Number(b.views || 0) - Number(a.views || 0))[0] || null;
  const scope = focus ? [focus] : products;
  const firstWhere = (test) => scope.find(test) || null;

  const reasons = [verificationReason(input.verificationStatus)];

  const priceContext = input.priceContext || null;
  if (priceContext && scope.length) {
    const compared = scope.filter((product) => Number(priceContext[product.id]?.count || 0) >= PRICE_MIN_COMPARABLE);
    if (compared.length) {
      const high = compared.find((product) => isHigh(effectivePrice(product), priceContext[product.id].median, priceContext[product.id].count));
      reasons.push(high
        ? reason("price", "fix", "fix", { name: high.name, category: high.category || "" }, { id: "editPrice", productId: high.id })
        : reason("price", "done", "done"));
    }
  }

  if (scope.length) {
    const fewPhotos = firstWhere((product) => Number(product.photoCount || 0) < PHOTOS_MIN);
    reasons.push(fewPhotos
      ? reason("photos", "fix", "fix", { name: fewPhotos.name, count: Number(fewPhotos.photoCount || 0), min: PHOTOS_MIN }, { id: "addPhotos", productId: fewPhotos.id })
      : reason("photos", "done", "done"));

    const shortDetails = firstWhere((product) => Number(product.descriptionLength || 0) < DESCRIPTION_MIN);
    reasons.push(shortDetails
      ? reason("details", "fix", "fix", { name: shortDetails.name }, { id: "editDetails", productId: shortDetails.id })
      : reason("details", "done", "done"));

    const outOfStock = firstWhere((product) => known(product.stock) && Number(product.stock) <= 0);
    reasons.push(outOfStock
      ? reason("stock", "fix", "fix", { name: outOfStock.name }, { id: "updateStock", productId: outOfStock.id })
      : reason("stock", "done", "done"));
  }

  const unread = Number(input.unreadBuyerMessages || 0);
  const replyMinutes = known(input.averageReplyMinutes) ? Number(input.averageReplyMinutes) : null;
  if (unread > 0) reasons.push(reason("replies", "fix", "unread", { n: unread }, { id: "openMessages" }));
  else if (replyMinutes !== null && replyMinutes > SLOW_REPLY_MINUTES) reasons.push(reason("replies", "fix", "slow", { minutes: Math.round(replyMinutes) }, { id: "openMessages" }));
  else if (replyMinutes !== null) reasons.push(reason("replies", "done", "done"));

  reasons.push(ratingReason(input.rating, input.reviewCount, "shareStore", "readReviews"));

  if (known(input.readinessScore)) {
    const score = Math.round(Number(input.readinessScore));
    reasons.push(score < 100
      ? reason("setup", "fix", "fix", { score }, { id: "completeSetup" })
      : reason("setup", "done", "done"));
  }

  if (known(input.areaUsers)) {
    reasons.push(Number(input.areaUsers) < FEW_AREA_USERS
      ? reason("areaBuyers", "fix", "fix", { area: input.areaName || "" }, { id: "shareStore" })
      : reason("areaBuyers", "done", "done", { area: input.areaName || "" }));
  }

  reasons.push(Number(input.activePromotions || 0) > 0
    ? reason("promotion", "done", "done")
    : reason("promotion", "fix", "fix", {}, { id: "promote", productId: focus?.id || null }));

  // The card is only for a store that is not doing well: products up but no
  // buyer in touch yet, too few for the views, or a low rating.
  const buyers = products.reduce((total, product) => total + Number(product.buyersMessaged || 0), 0);
  const views = products.reduce((total, product) => total + Number(product.views || 0), 0);
  const struggling = products.length > 0
    && (buyers === 0 || fewContacts(views, buyers) || hasLowRating(input.rating, input.reviewCount));

  return {
    struggling,
    focus: focus ? { productId: focus.id, name: focus.name, views: Number(focus.views || 0) } : null,
    reasons,
    ...summarize(reasons),
  };
}

/**
 * UrRide operator (solo) or fleet company (company: {...}).
 *
 * input.reach: last 7 days { seen, opened, booked, missed } or null
 * input.fare: { pricePerKm, medianPerKm, count } or null
 * input.areaRequests: booking requests in the operating area this week, or null
 * input.company: { vehiclesWithoutOperator, waitingRequests } for Fleet HQ
 */
export function operatorGrowthReasons(input = {}) {
  const company = input.company || null;
  const reach = input.reach && known(input.reach.seen) ? {
    seen: Number(input.reach.seen || 0),
    opened: Number(input.reach.opened || 0),
    booked: Number(input.reach.booked || 0),
    missed: Number(input.reach.missed || 0),
  } : null;
  const seenNotBooked = Boolean(reach && reach.seen >= SEEN_ALERT_MIN && reach.booked === 0);
  const reasons = [];

  if (!company) {
    reasons.push(input.isActive
      ? reason("online", "done", "done")
      : reason("online", "fix", "fix", {}, { id: "goOnline" }));
  }

  reasons.push(verificationReason(input.verificationStatus));

  const fare = input.fare || null;
  if (fare && Number(fare.count || 0) >= PRICE_MIN_COMPARABLE && Number(fare.pricePerKm || 0) > 0) {
    reasons.push(isHigh(fare.pricePerKm, fare.medianPerKm, fare.count)
      ? reason("fares", "fix", "fix", { area: input.areaName || "" }, { id: "editFares" })
      : reason("fares", "done", "done"));
  }

  if (!company) {
    const pushOn = input.pushEnabled === true;
    if (reach && reach.missed > 0) {
      reasons.push(reason("requests", "fix", "missed", { n: reach.missed }, { id: pushOn ? "setHours" : "requestAlerts" }));
    } else if (!pushOn && input.pushEnabled !== null && input.pushEnabled !== undefined) {
      reasons.push(reason("requests", "fix", "alertsOff", {}, { id: "requestAlerts" }));
    } else if (pushOn || reach) {
      reasons.push(reason("requests", "done", "done"));
    }
  }

  if (known(input.photoCount)) {
    reasons.push(Number(input.photoCount) > 0
      ? reason("vehiclePhotos", "done", "done")
      : reason("vehiclePhotos", "fix", "fix", { opened: reach?.opened || 0 }, { id: "addPhotos" }));
  }

  if (known(input.setupScore)) {
    const score = Math.round(Number(input.setupScore));
    reasons.push(score < 100
      ? reason("profile", "fix", "fix", { score }, { id: "completeProfile" })
      : reason("profile", "done", "done"));
  }

  // Fleet HQ does not load company reviews: no figure, no reason.
  if (known(input.reviewCount)) reasons.push(ratingReason(input.rating, input.reviewCount, "shareProfile", "readReviews"));

  // Few passengers around: a quiet area by the server's count, or, while the
  // operator was online, hardly anyone shown their card.
  const quietByRequests = known(input.areaRequests) ? Number(input.areaRequests) < FEW_AREA_REQUESTS : null;
  const quietBySeen = reach && (company || input.isActive) ? reach.seen < FEW_SEEN : null;
  if (quietByRequests !== null || quietBySeen !== null) {
    reasons.push(quietByRequests || quietBySeen
      ? reason("areaPassengers", "fix", "fix", { area: input.areaName || "" }, { id: "changeArea" })
      : reason("areaPassengers", "done", "done", { area: input.areaName || "" }));
  }

  // Each company figure only when the viewer's role can see it.
  if (company && known(company.vehiclesWithoutOperator)) {
    const idle = Number(company.vehiclesWithoutOperator);
    reasons.push(idle > 0
      ? reason("vehiclesIdle", "fix", "fix", { n: idle }, { id: "assignOperator" })
      : reason("vehiclesIdle", "done", "done"));
  }
  if (company && known(company.waitingRequests)) {
    const waiting = Number(company.waitingRequests);
    reasons.push(waiting > 0
      ? reason("waitingRequests", "fix", "fix", { n: waiting }, { id: "openRequests" })
      : reason("waitingRequests", "done", "done"));
  }

  // The card is only for an operator (or company) who is not doing well: no
  // booking this week, too few for the passengers who saw them, more requests
  // missed than taken, or a low rating. Unknown figures say nothing.
  const struggling = Boolean(reach) && (
    reach.booked === 0
    || fewContacts(reach.seen, reach.booked)
    || (reach.missed >= MISSED_MANY && reach.missed > reach.booked)
    || hasLowRating(input.rating, input.reviewCount)
  );

  return { struggling, reach, seenNotBooked, reasons, ...summarize(reasons) };
}

/** Sums the week's reach of a company's vehicles (rows from the server). */
export function sumReach(rows = []) {
  if (!Array.isArray(rows) || !rows.length) return null;
  return rows.reduce((total, row) => ({
    seen: total.seen + Number(row?.seen || 0),
    opened: total.opened + Number(row?.opened || 0),
    booked: total.booked + Number(row?.booked || 0),
    missed: total.missed + Number(row?.missed || 0),
  }), { seen: 0, opened: 0, booked: 0, missed: 0 });
}
