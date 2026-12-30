// UrMall "From people" and "Services" rules (no app imports; unit-tested under Node).
// The database enforces the same numbers (urmall_people_rules / urmall_services_settings);
// these copies only shape what the app shows before it asks.
import { serviceSkills } from "./otherSkills.js";

export const PEOPLE_RULES = Object.freeze({
  listingDays: 15,
  replyDays: 3,
  keepExpiredDays: 30,
  maxActive: 10,
  maxPhotos: 6,
  // Photos on a service quote request (service_job_requests.photo_urls).
  maxJobPhotos: 4,
  titleMin: 3,
  titleMax: 80,
  descriptionMax: 1500,
});

export const PEOPLE_CATEGORIES = Object.freeze([
  "phones",
  "electronics",
  "home",
  "fashion",
  "baby",
  "sports",
  "vehicles",
  "books",
  "tools",
  "other",
]);

export const ITEM_CONDITIONS = Object.freeze(["new", "like_new", "used"]);

// Listings that buyers still see.
export const LIVE_LISTING_STATUSES = Object.freeze(["active", "awaiting_reply"]);

const DAY_MS = 24 * 60 * 60 * 1000;

function time(value) {
  const parsed = value ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

// Whole days left before a date (0 once it has passed).
export function daysUntil(value, now = Date.now()) {
  const at = time(value);
  if (at == null) return null;
  return Math.max(0, Math.ceil((at - now) / DAY_MS));
}

// The seller's view of one listing: which list it sits in and what it asks of them.
export function listingStage(listing = {}, now = Date.now()) {
  const status = String(listing.status || "");
  if (status === "awaiting_reply") {
    const asked = time(listing.check_sent_at ?? listing.checkSentAt);
    const deadline = asked == null ? null : asked + PEOPLE_RULES.replyDays * DAY_MS;
    return {
      list: "awaiting",
      needsAnswer: true,
      daysLeft: deadline == null ? PEOPLE_RULES.replyDays : Math.max(0, Math.ceil((deadline - now) / DAY_MS)),
    };
  }
  if (status === "active") {
    return { list: "active", needsAnswer: false, daysLeft: daysUntil(listing.expires_at ?? listing.expiresAt, now) };
  }
  if (status === "sold") return { list: "sold", needsAnswer: false, daysLeft: daysUntil(listing.purge_after ?? listing.purgeAfter, now) };
  if (status === "expired") return { list: "expired", needsAnswer: false, daysLeft: daysUntil(listing.purge_after ?? listing.purgeAfter, now) };
  if (status === "removed") return { list: "removed", needsAnswer: false, daysLeft: null };
  return { list: "other", needsAnswer: false, daysLeft: null };
}

export function countActiveListings(listings = []) {
  return listings.filter((listing) => LIVE_LISTING_STATUSES.includes(listing?.status)).length;
}

export function canAddListing(listings = []) {
  return countActiveListings(listings) < PEOPLE_RULES.maxActive;
}

export function countListingsNeedingAnswer(listings = []) {
  return listings.filter((listing) => listing?.status === "awaiting_reply").length;
}

// Form check before sending. Returns a list of problem keys (empty = fine).
export function validateListingDraft(draft = {}) {
  const problems = [];
  const title = String(draft.title || "").trim();
  if (title.length < PEOPLE_RULES.titleMin) problems.push("title");
  if (title.length > PEOPLE_RULES.titleMax) problems.push("titleLong");
  const price = Number(draft.price);
  if (draft.price === "" || draft.price == null || !Number.isFinite(price) || price < 0) problems.push("price");
  const photos = Array.isArray(draft.photos) ? draft.photos.length : 0;
  if (photos < 1) problems.push("photos");
  if (photos > PEOPLE_RULES.maxPhotos) problems.push("photosMany");
  if (!PEOPLE_CATEGORIES.includes(draft.category)) problems.push("category");
  if (!ITEM_CONDITIONS.includes(draft.condition)) problems.push("condition");
  if (String(draft.description || "").length > PEOPLE_RULES.descriptionMax) problems.push("description");
  return problems;
}

// Database refusals (raised as KT_* codes) -> translation keys under urmallPeople.errors.
const ERROR_KEYS = {
  KT_PEOPLE_LISTING_LIMIT: "limit",
  KT_PEOPLE_ACCOUNT_UNCONFIRMED: "unconfirmed",
  KT_PEOPLE_ACCOUNT_BLOCKED: "blocked",
  KT_ADMIN_ONLY: "adminOnly",
  KT_PEOPLE_LISTING_REMOVED: "removed",
  KT_PEOPLE_LISTING_STATE: "state",
  KT_SERVICE_ID_REQUIRED: "idRequired",
  KT_SERVICE_AREA_REQUIRED: "areaRequired",
  KT_SERVICE_CATEGORY: "category",
  KT_SERVICE_PROVIDER_UNAVAILABLE: "providerUnavailable",
  KT_SERVICE_JOB_STATE: "jobState",
  KT_SERVICE_REVIEW_NOT_ALLOWED: "reviewNotAllowed",
  KT_SERVICE_QUOTE_AMOUNT: "quoteAmount",
};

export function peopleErrorKey(error) {
  const text = `${error?.message || ""} ${error?.details || ""} ${error?.hint || ""}`;
  for (const [code, key] of Object.entries(ERROR_KEYS)) {
    if (text.includes(code)) return key;
  }
  if (error?.code === "23505" && /service_job_requests/.test(text)) return "jobOpen";
  if (error?.code === "23505" && /service_reviews/.test(text)) return "reviewed";
  return "";
}

// ---------------------------------------------------------------------------
// Services
// ---------------------------------------------------------------------------
export const SERVICE_DEFAULTS = Object.freeze({
  show_at_providers: 15,
  show_at_categories: 3,
  hide_below_providers: 10,
  radius_km: 25,
});

export const WEEK_DAYS = Object.freeze(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]);
export const PRICING_TYPES = Object.freeze(["hourly", "fixed", "quote"]);
export const SERVICE_JOB_OPEN = Object.freeze(["requested", "quoted", "confirmed"]);

function count(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : 0;
}

export function normalizeServiceSummary(summary = {}) {
  const categories = {};
  for (const [key, value] of Object.entries(summary?.categories || {})) {
    if (count(value) > 0) categories[key] = count(value);
  }
  return {
    providers: count(summary?.providers),
    categories,
    settings: { ...SERVICE_DEFAULTS, ...(summary?.settings && typeof summary.settings === "object" ? summary.settings : {}) },
  };
}

// Show the Services tab? Once someone has seen it, it stays until the count
// falls below hide_below_providers, so it does not flicker on and off.
export function servicesTabVisible(summary, { seenBefore = false } = {}) {
  const { providers, categories, settings } = normalizeServiceSummary(summary);
  const categoryCount = Object.keys(categories).length;
  if (providers >= count(settings.show_at_providers) && categoryCount >= count(settings.show_at_categories)) return true;
  return Boolean(seenBefore) && providers >= count(settings.hide_below_providers) && providers > 0;
}

// Categories to list inside the tab: only those with providers, busiest first,
// ties in the catalogue's own order.
export function visibleServiceCategories(summary, order = []) {
  const { categories } = normalizeServiceSummary(summary);
  const rank = (key) => {
    const index = order.indexOf(key);
    return index < 0 ? order.length : index;
  };
  return Object.keys(categories).sort((a, b) => categories[b] - categories[a] || rank(a) - rank(b));
}

// "You're one of the first in your area" while the area is still small.
export function isEarlyProviderArea(summary) {
  const { providers, settings } = normalizeServiceSummary(summary);
  return providers < count(settings.show_at_providers);
}

// A Service profile offers up to 4 trades. "Other skills" asks what they are,
// and each skill typed there is one of the 4, like a trade that was tapped.
export const PEOPLE_MAX_SERVICE_TRADES = 4;
export const OTHER_SKILL_KEY = "other_skill";

/** How many of the 4 are used. "Other skills" with nothing typed yet holds one. */
export function serviceTradeCount(categories = [], otherSkills = "") {
  const chosen = Array.isArray(categories) ? categories : [];
  if (!chosen.includes(OTHER_SKILL_KEY)) return chosen.length;
  return chosen.length - 1 + Math.max(1, serviceSkills(otherSkills).length);
}

export function validateServiceDraft(draft = {}) {
  const problems = [];
  const categories = Array.isArray(draft.categories) ? draft.categories : [];
  if (categories.length < 1) problems.push("categories");
  if (serviceTradeCount(categories, draft.otherSkills) > PEOPLE_MAX_SERVICE_TRADES) problems.push("categoriesMany");
  if (categories.includes(OTHER_SKILL_KEY) && !String(draft.otherSkills || "").trim()) problems.push("otherSkills");
  if (!PRICING_TYPES.includes(draft.pricingType)) problems.push("pricing");
  if (draft.pricingType !== "quote") {
    const rate = Number(draft.rate);
    if (draft.rate === "" || draft.rate == null || !Number.isFinite(rate) || rate < 0) problems.push("rate");
  }
  if (!Number.isFinite(Number(draft.latitude)) || !Number.isFinite(Number(draft.longitude)) || draft.latitude === null || draft.longitude === null) problems.push("area");
  const radius = Number(draft.radiusKm);
  if (!Number.isFinite(radius) || radius < 1 || radius > 100) problems.push("radius");
  if (String(draft.bio || "").length > 600) problems.push("bio");
  const days = Array.isArray(draft.availableDays) ? draft.availableDays : [];
  if (!days.length || days.some((day) => !WEEK_DAYS.includes(day))) problems.push("days");
  return problems;
}

// What each side of a job may do now.
export function serviceJobActions(job = {}, userId = "") {
  const status = String(job.status || "");
  const provider = Boolean(userId) && job.provider_id === userId;
  const customer = Boolean(userId) && job.customer_id === userId;
  const actions = [];
  if (provider && ["requested", "quoted"].includes(status)) actions.push("quote", "decline");
  if (customer && status === "quoted") actions.push("confirm");
  if (customer && SERVICE_JOB_OPEN.includes(status)) actions.push("cancel");
  if ((provider || customer) && status === "confirmed") actions.push("done");
  if (customer && status === "done" && !job.reviewed) actions.push("review");
  return actions;
}
