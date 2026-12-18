// Figures behind the "Get more buyers / passengers" cards, and the record of
// passengers seeing an operator (migration 20261209101700_growth_tips.sql).
//
// The server functions may not exist yet (the migration is applied by hand):
// a missing function only leaves its reasons out of the card. Recording
// views never slows or breaks a screen: ids are queued, sent in batches,
// guests are skipped and every failure is ignored.
import supabase from "../../lib/supabaseClient";
import { normalizePriceContext, productPhotoCount, summarizeBuyerMessages, textLength } from "./growthFigures";

export const REACH_DAYS = 7;
const FLUSH_DELAY_MS = 4000;

function isMissingFunction(error) {
  return Boolean(error) && (["PGRST202", "42883"].includes(error.code) || /could not find the function/i.test(error.message || ""));
}

/**
 * Everything sellerGrowthReasons needs for one store. `overview` is the
 * dashboard's useSellerOverview data (verification, rating, setup score,
 * unread messages), so none of that is fetched twice.
 */
export async function loadSellerGrowthInput(overview) {
  const business = overview?.business || {};
  const businessId = business.id;
  if (!businessId) return null;

  const [productsResult, messagesResult, promotionsResult, contextResult] = await Promise.all([
    supabase
      .from("marketplace_products")
      .select("id,name,price,discount_price,stock,status,views,image_urls,main_image_url,description,category")
      .eq("business_id", businessId)
      .order("views", { ascending: false })
      .limit(200),
    supabase
      .from("marketplace_customer_messages")
      .select("id,product_id,buyer_id,sender_role,created_at")
      .eq("business_id", businessId)
      .order("created_at", { ascending: false })
      .limit(1500),
    supabase
      .from("marketplace_promotions")
      .select("id", { count: "exact", head: true })
      .eq("business_id", businessId)
      .eq("status", "active")
      .or(`ends_at.is.null,ends_at.gt.${new Date().toISOString()}`),
    supabase.rpc("get_marketplace_growth_context", { p_business_id: businessId }),
  ]);
  if (productsResult.error) throw productsResult.error;

  const messages = summarizeBuyerMessages(messagesResult.error ? [] : messagesResult.data || []);
  // A missing function (or any failure) only leaves price and area out.
  const context = contextResult.error || !contextResult.data ? null : contextResult.data;

  return {
    verificationStatus: business.verificationStatus,
    rating: business.rating,
    reviewCount: business.reviewCount,
    readinessScore: overview?.health?.score ?? null,
    unreadBuyerMessages: overview?.today?.pendingMessages ?? 0,
    averageReplyMinutes: messages.averageReplyMinutes,
    activePromotions: promotionsResult.error ? 0 : promotionsResult.count || 0,
    products: (productsResult.data || []).map((row) => ({
      id: row.id,
      name: row.name || "",
      price: row.price,
      discountPrice: row.discount_price,
      stock: row.stock,
      status: row.status,
      views: Number(row.views || 0),
      photoCount: productPhotoCount(row),
      descriptionLength: textLength(row.description),
      category: row.category || "",
      buyersMessaged: messages.buyersByProduct[row.id] || 0,
    })),
    priceContext: normalizePriceContext(context?.prices),
    areaUsers: context && context.area_users !== null && context.area_users !== undefined ? Number(context.area_users) : null,
    areaName: context?.area_name || "",
  };
}

/** This week's reach per vehicle: [{ fleetId, seen, opened, booked, missed }], or null. */
export async function loadFleetReach(fleetIds = []) {
  const ids = [...new Set(fleetIds.filter(Boolean))];
  if (!ids.length) return null;
  const { data, error } = await supabase.rpc("get_transport_fleet_reach", { p_fleet_ids: ids, p_days: REACH_DAYS });
  if (error) return null;
  return (data || []).map((row) => ({
    fleetId: row.fleet_id,
    seen: Number(row.seen || 0),
    opened: Number(row.opened || 0),
    booked: Number(row.booked || 0),
    missed: Number(row.missed || 0),
  }));
}

/** Fare comparison and nearby demand for one vehicle, or null. */
export async function loadFleetMarket(fleetId) {
  if (!fleetId) return null;
  const { data, error } = await supabase.rpc("get_transport_fleet_market", { p_fleet_id: fleetId });
  if (error || !data) return null;
  return {
    medianPerKm: data.median_per_km === null || data.median_per_km === undefined ? null : Number(data.median_per_km),
    comparable: Number(data.comparable || 0),
    areaRequests: data.area_requests === null || data.area_requests === undefined ? null : Number(data.area_requests),
    areaName: data.area_name || "",
  };
}

// --- Recording passengers who see an operator --------------------------------

const pending = { seen: new Set(), opened: new Set() };
const sentToday = new Set();
let flushTimer = 0;
let recordingUnavailable = false;

function today() {
  return new Date().toISOString().slice(0, 10);
}

async function signedInPassenger() {
  try {
    const { data } = await supabase.auth.getSession();
    const user = data?.session?.user;
    return Boolean(user && !user.is_anonymous);
  } catch {
    return false;
  }
}

async function flushViews() {
  flushTimer = 0;
  const batches = Object.entries(pending)
    .map(([kind, ids]) => [kind, [...ids]])
    .filter(([, ids]) => ids.length);
  pending.seen.clear();
  pending.opened.clear();
  if (!batches.length || recordingUnavailable || !(await signedInPassenger())) return;
  for (const [kind, ids] of batches) {
    for (let start = 0; start < ids.length; start += 50) {
      try {
        const { error } = await supabase.rpc("record_transport_fleet_views", { p_fleet_ids: ids.slice(start, start + 50), p_kind: kind });
        if (isMissingFunction(error)) {
          recordingUnavailable = true;
          return;
        }
      } catch {
        // Best-effort: a lost view only makes an operator's figures slightly low.
      }
    }
  }
}

function scheduleFlush() {
  if (!flushTimer && typeof window !== "undefined") flushTimer = window.setTimeout(flushViews, FLUSH_DELAY_MS);
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && (pending.seen.size || pending.opened.size)) {
      window.clearTimeout(flushTimer);
      flushViews();
    }
  });
}

function queueView(kind, fleetId) {
  if (!fleetId || recordingUnavailable) return;
  // Once per vehicle, kind and day from this device: the server counts each
  // passenger once a day anyway, so repeats would only cost data.
  const key = `${today()}:${kind}:${fleetId}`;
  if (sentToday.has(key)) return;
  sentToday.add(key);
  pending[kind].add(fleetId);
  scheduleFlush();
}

/** A vehicle's card came on screen in a passenger's list. */
export function recordFleetSeen(fleetId) {
  queueView("seen", fleetId);
}

/** A passenger opened a vehicle's profile. */
export function recordFleetOpened(fleetId) {
  queueView("opened", fleetId);
}
