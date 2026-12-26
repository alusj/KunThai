import { requireCountryFeature } from "../../../data/globalFeatureAvailability.js";
import supabase from "../../lib/supabaseClient";
import { assertNotOwnBusiness, SELF_MESSAGE_CODE, toSelfActionError } from "../selfActionGuard";
import { cachedQuery, invalidateCache } from "../../lib/queryCache";
import { createJoinedLoader } from "../../lib/joinedLoader";
import {
  fetchHiddenMarketplaceMessageIds,
  isMissingActionColumn,
  MESSAGE_ACTION_COLUMNS,
  markMarketplaceMessagesDelivered,
  messageActionFields,
} from "./marketplaceMessageActionsService";
import {
  filterCountryScopedItems,
  getActiveCountryProfile,
  getCountryCurrencyCode,
  getNearbyCountryProfiles,
  normalizeCountryIso,
} from "../../../data/globalCountryProfiles";
import { getTierUnitPrice, normalizeTierPricing } from "./tierPricingUtils";
import { PUBLIC_SELLER_COLUMNS, readLinkedBusiness } from "./linkedSeller";
import { buildCartOrders, cartMatches, commitCartOrders, insertWithOrderContext, orderCurrency } from "./cartCheckout";
import { t } from "../../../i18n";
import {
  getProductMinimumOrderQuantity,
  normalizeProductOrderQuantity,
} from "./vendorOrderRules";
import { uploadMediaDataUrl } from "../explore/mediaService";
import { haversineKm } from "../../utils/distance";
import {
  buildProductRecallFilter,
  buildRelaxedRecallFilter,
  rankSearchResults,
} from "./productSearch";
import { fetchPromotedVerticalListings } from "./marketplaceVerticalService";
import { getMyRegion, selectRegionScopedPromotions } from "../regions/regionService";
import { promotionHasCountryTargets, promotionReachesCountry } from "../regions/promotionTargeting";
import { rankMarketplaceProductsNearby, rankMarketplacePromotionsForBuyer } from "./marketplaceDiscovery";
import { getBuyerInterests, recordBuyerSignal } from "./buyerInterestService";
import { FRONT_PICTURE_KINDS, saveFrontPicture } from "../frontPictureService";

function toOptionalNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeNestedBusiness(value) {
  if (Array.isArray(value)) return value[0] || {};
  return value && typeof value === "object" ? value : {};
}

// Location filter scopes that are not free-text location matches.
export const LOCATION_SCOPE_NEARBY = "__nearby";
export const LOCATION_SCOPE_COUNTRY = "__country";
const NEARBY_RADIUS_KM = 50;
const VERTICAL_CATEGORY_PREFIX = "vertical:";

function isLocationScope(value) {
  return value === LOCATION_SCOPE_NEARBY || value === LOCATION_SCOPE_COUNTRY;
}

function getVerticalCategory(category) {
  return String(category || "").startsWith(VERTICAL_CATEGORY_PREFIX)
    ? String(category).slice(VERTICAL_CATEGORY_PREFIX.length)
    : "";
}

function getBrowserPosition(timeoutMs = 6000) {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({ latitude: position.coords.latitude, longitude: position.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: 300000 },
    );
  });
}

// Single source of truth for great-circle distance (returns km or null).
const distanceKm = haversineKm;

function mapBuyerProduct(product = {}) {
  const business = normalizeNestedBusiness(product.marketplace_businesses);
  const imageUrls = Array.isArray(product.image_urls) ? product.image_urls : [];
  const countryCode = normalizeCountryIso(product.country_iso || product.country || business.country_iso || business.country);
  const currency = product.currency || business.currency || getCountryCurrencyCode(countryCode || business.country);

  return {
    id: product.id,
    businessId: product.business_id,
    name: product.name,
    description: product.description || "",
    aiAssisted: product.ai_assisted === true,
    price: Number(product.price || 0),
    discountPrice:
      product.discount_price === null || product.discount_price === undefined
        ? null
        : Number(product.discount_price || 0),
    location: product.location || "Location not added",
    category: product.category || "General",
    condition: product.condition || "new",
    brand: product.brand || "",
    model: product.model || "",
    details: product.product_attributes || {},
    tierPricing: normalizeTierPricing(product.tier_pricing || product.product_attributes?.tierPricing),
    imageUrl: product.main_image_url,
    imageUrls: [product.main_image_url, ...imageUrls].filter(Boolean),
    videoUrl: product.video_url || "",
    stock: Number(product.stock || 0),
    views: Number(product.views || 0),
    sales: Number(product.sales || 0),
    createdAt: product.created_at,
    deliveryAvailable: Boolean(product.delivery_available),
    pickupAvailable: Boolean(product.pickup_available),
    deliveryTime: product.delivery_time || "",
    allowNegotiation: Boolean(product.allow_negotiation),
    country: product.country || business.country || "",
    countryCode,
    currency,
    rating: Number(product.rating || 0),
    reviewCount: Number(product.review_count || 0),
    seller: {
      id: business.id || product.business_id,
      publicBusinessId: business.public_business_id || "",
      name: business.business_name || "UrMall seller",
      description: business.description || "",
      category: product.category || "General Seller",
      address: business.address || "",
      city: business.city || "",
      country: business.country || "",
      countryCode: normalizeCountryIso(business.country_iso || business.country),
      currency: business.currency || currency,
      phone: business.phone || "",
      whatsappEnabled: Boolean(business.whatsapp_enabled),
      whatsapp: business.whatsapp || "",
      email: business.email || "",
      website: business.website_url || "",
      logoUrl: business.logo_url || "",
      bannerUrl: business.banner_url || "",
      latitude: toOptionalNumber(business.latitude),
      longitude: toOptionalNumber(business.longitude),
      businessType: business.business_type || "both",
      businessKind: business.business_kind || "retail",
      deliveryEnabled: Boolean(business.delivery_enabled),
      pickupEnabled: Boolean(business.pickup_enabled),
      operatingDays: Array.isArray(business.operating_days) ? business.operating_days : [],
      openTime: business.open_time || "",
      closeTime: business.close_time || "",
      verificationStatus: business.verification_status || "pending",
      readinessScore: Number(business.readiness_score || 0),
      joinedAt: business.created_at || "",
    },
  };
}

const PRODUCT_SELECT = `
  id,business_id,name,description,price,discount_price,location,category,condition,brand,model,
  product_attributes,tier_pricing,
  main_image_url,image_urls,video_url,stock,views,sales,created_at,delivery_available,pickup_available,
  delivery_time,allow_negotiation,country,country_iso,currency,
  marketplace_businesses (${PUBLIC_SELLER_COLUMNS})
`;

// ai_assisted (the KAI label) is only asked for here; where the column is not
// installed yet the next select in PRODUCT_DETAIL_SELECTS is used instead.
const PRODUCT_DETAIL_SELECT = `
  id,business_id,name,description,price,discount_price,location,category,condition,brand,model,
  product_attributes,tier_pricing,ai_assisted,
  main_image_url,image_urls,video_url,stock,views,sales,created_at,delivery_available,pickup_available,
  delivery_time,allow_negotiation,country,country_iso,currency,
  marketplace_businesses (${PUBLIC_SELLER_COLUMNS})
`;

const BASE_PRODUCT_SELECT = `
  id,business_id,name,description,price,discount_price,location,category,condition,brand,model,
  main_image_url,image_urls,video_url,stock,views,sales,created_at,delivery_available,pickup_available,
  delivery_time,allow_negotiation,
  marketplace_businesses (
    id,business_name,description,city,country,phone,whatsapp_enabled,whatsapp,email,
    logo_url,banner_url,verification_status,readiness_score
  )
`;

const MINIMAL_PRODUCT_SELECT = `
  id,business_id,name,description,price,discount_price,location,category,condition,brand,model,
  main_image_url,image_urls,video_url,stock,views,sales,created_at,delivery_available,pickup_available,
  delivery_time,allow_negotiation
`;

const PRODUCT_LIST_SELECTS = [PRODUCT_SELECT, BASE_PRODUCT_SELECT, MINIMAL_PRODUCT_SELECT];
const PRODUCT_DETAIL_SELECTS = [PRODUCT_DETAIL_SELECT, PRODUCT_SELECT, BASE_PRODUCT_SELECT, MINIMAL_PRODUCT_SELECT];

function isRecoverableSelectError(error) {
  const message = String(error?.message || error?.details || error?.hint || "").toLowerCase();
  const code = String(error?.code || "").toUpperCase();
  return (
    code === "PGRST200" ||
    code === "PGRST204" ||
    code === "42703" ||
    message.includes("schema cache") ||
    message.includes("could not find") ||
    message.includes("does not exist") ||
    message.includes("failed to parse select")
  );
}

async function runRecoverableSelects(selectClauses, queryFactory, fallbackMessage) {
  let lastError = null;

  for (const selectClause of selectClauses) {
    const { data, error } = await queryFactory(selectClause);
    if (!error) return data;
    if (!isRecoverableSelectError(error)) throw new Error(error.message || fallbackMessage);
    lastError = error;
  }

  throw new Error(lastError?.message || fallbackMessage);
}

async function runProductListQuery({ filters = {}, businessId = null, countryIsos = null } = {}) {
  let lastError = null;

  for (const selectClause of PRODUCT_LIST_SELECTS) {
    let query = supabase
      .from("marketplace_products")
      .select(selectClause)
      .eq("status", "active")
      .gt("stock", 0);

    if (businessId) query = query.eq("business_id", businessId);
    if (Array.isArray(countryIsos) && countryIsos.length) query = query.in("country_iso", countryIsos);
    query = applyProductFilters(query, filters);

    const { data, error } = await query.order("created_at", { ascending: false });
    if (!error) return data || [];
    if (!isRecoverableSelectError(error)) throw new Error(error.message);
    lastError = error;
  }

  throw new Error(lastError?.message || "Unable to load marketplace products.");
}

// Country scoping happens in the database query: local market first (plus
// legacy rows without a stamped country), then nearby markets, then the
// unscoped catalogue. The client-side filterCountryScopedItems pass stays as
// the final ordering/labelling step over the much smaller result.
async function runCountryScopedProductListQuery({ filters = {} } = {}) {
  const activeCountry = getActiveCountryProfile(filters.country || filters.countryCode);
  const nearbyIsos = getNearbyCountryProfiles(activeCountry.iso2).map((profile) => profile.iso2);

  try {
    const localRows = await runProductListQuery({ filters, countryIsos: [activeCountry.iso2, ""] });
    if (localRows.length) return localRows;

    if (nearbyIsos.length) {
      const nearbyRows = await runProductListQuery({ filters, countryIsos: [...nearbyIsos, ""] });
      if (nearbyRows.length) return nearbyRows;
    }
  } catch {
    // Older deployments without the country_iso column fall through to the
    // unscoped query below.
  }

  return runProductListQuery({ filters });
}

async function runProductDetailQuery(productId) {
  let lastError = null;

  for (const selectClause of PRODUCT_DETAIL_SELECTS) {
    const { data, error } = await supabase
      .from("marketplace_products")
      .select(selectClause)
      .eq("id", productId)
      .eq("status", "active")
      .gt("stock", 0)
      .maybeSingle();

    if (!error) return data;
    if (!isRecoverableSelectError(error)) throw new Error(error.message);
    lastError = error;
  }

  throw new Error(lastError?.message || "Unable to load product details.");
}

// The signed-in account from the saved session, without a trip to the
// sign-in server (the database checks the account on every read and write).
// Asking the server first made every message wait one more round trip.
async function currentAuthUser() {
  const { data: sessionData } = await supabase.auth.getSession();
  if (sessionData?.session?.user?.id) return sessionData.session.user;
  const { data, error } = await supabase.auth.getUser();
  return error ? null : data?.user || null;
}

async function getCurrentUserId(message = "Sign in to continue.") {
  const user = await currentAuthUser();
  if (!user?.id) throw new Error(message);
  return user.id;
}

async function getCurrentBuyer(message = "Sign in to continue.") {
  const user = await currentAuthUser();
  if (!user?.id) throw new Error(message);

  const meta = user.user_metadata || {};
  return {
    id: user.id,
    name: meta.full_name || meta.name || meta.username || user.email?.split("@")[0] || "Buyer",
  };
}

function applyProductFilters(query, filters = {}) {
  let nextQuery = query;

  // Vertical categories (restaurant, hotel, real estate, retail) filter on the
  // joined business kind after mapping, not on the product category column.
  if (filters.category && filters.category !== "all" && !getVerticalCategory(filters.category)) {
    nextQuery = nextQuery.eq("category", filters.category);
  }

  // Nearby and Country scopes are resolved client-side after mapping.
  if (filters.location && !isLocationScope(filters.location)) {
    nextQuery = nextQuery.ilike("location", `%${filters.location}%`);
  }

  // Broad candidate recall: the query is normalized (trim, collapse spaces,
  // drop punctuation, flatten hyphens) and every token must appear in at least
  // one searchable field — name, description, category, brand, model, location.
  // Precise product-first ranking happens after mapping (see rankSearchResults).
  // When `searchRelaxed` is set (no strict matches were found) a looser
  // prefix-based recall powers partial-word / typo tolerance without pulling the
  // whole catalogue into the browser.
  if (filters.search) {
    const recall = filters.searchRelaxed
      ? buildRelaxedRecallFilter(filters.search)
      : buildProductRecallFilter(filters.search);
    if (recall) nextQuery = nextQuery.or(recall);
  }

  if (filters.delivery === "delivery") nextQuery = nextQuery.eq("delivery_available", true);
  if (filters.delivery === "pickup") nextQuery = nextQuery.eq("pickup_available", true);

  if (filters.minPrice) nextQuery = nextQuery.gte("price", Number(filters.minPrice));
  if (filters.maxPrice) nextQuery = nextQuery.lte("price", Number(filters.maxPrice));

  return nextQuery;
}

function sortProducts(products, sort, buyerContext = {}) {
  const sortable = [...products];

  if (sort === "nearby") return rankMarketplaceProductsNearby(sortable, buyerContext);
  if (sort === "price-low") return sortable.sort((a, b) => (a.discountPrice || a.price) - (b.discountPrice || b.price));
  if (sort === "price-high") return sortable.sort((a, b) => (b.discountPrice || b.price) - (a.discountPrice || a.price));
  if (sort === "popular") return sortable.sort((a, b) => b.sales + b.views - (a.sales + a.views));
  if (sort === "discount") return sortable.sort((a, b) => (b.price - (b.discountPrice || b.price)) - (a.price - (a.discountPrice || a.price)));

  return sortable.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
}

function readLocalDiscoveryValue(key) {
  if (typeof window === "undefined") return null;
  try {
    return JSON.parse(window.localStorage.getItem(key) || "null");
  } catch {
    return null;
  }
}

function normalizeDiscoveryCoordinates(value = {}) {
  const rawLatitude = value.coordinates?.latitude ?? value.coordinates?.lat ?? value.latitude ?? value.lat;
  const rawLongitude = value.coordinates?.longitude ?? value.coordinates?.lng ?? value.longitude ?? value.lng;
  if (rawLatitude === null || rawLatitude === undefined || rawLatitude === "" || rawLongitude === null || rawLongitude === undefined || rawLongitude === "") return null;
  const latitude = Number(rawLatitude);
  const longitude = Number(rawLongitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return { latitude, longitude };
}

// Default discovery never forces a permission prompt. It uses a chosen buyer
// address first, then the privacy-safe cached location, and refreshes GPS only
// when permission was already granted.
async function getBuyerDiscoveryContext() {
  const preferredAddress = readLocalDiscoveryValue("marketplace-buyer-address") || {};
  const cachedLocation = readLocalDiscoveryValue("kunthai.buyerLocation.v1") || {};
  let coordinates = normalizeDiscoveryCoordinates(preferredAddress) || normalizeDiscoveryCoordinates(cachedLocation);

  if (!coordinates && typeof navigator !== "undefined" && navigator.permissions?.query) {
    try {
      const permission = await navigator.permissions.query({ name: "geolocation" });
      if (permission.state === "granted") coordinates = await getBrowserPosition();
    } catch {
      // City/country fallback below keeps discovery useful.
    }
  }

  // The buyer's favourite categories lift matching products (never blocks).
  const interests = await getBuyerInterests().catch(() => new Map());

  return {
    ...(coordinates || {}),
    interests,
    city: preferredAddress.city || cachedLocation.city || "",
    country: preferredAddress.country || cachedLocation.country || "",
    countryCode: preferredAddress.countryCode || cachedLocation.countryCode || getActiveCountryProfile().iso2,
  };
}

function mapBuyerDeliveryAddress(row) {
  if (!row) return null;

  return {
    id: row.id || "",
    category: row.category || "Resident",
    customCategory: row.custom_category || "",
    fullName: row.full_name || "",
    phone: row.phone || "",
    street: row.street || "",
    note: row.delivery_note || "",
    frontPictureUrl: row.front_picture_url || "",
    detectedAddress: row.detected_address || "",
    coordinates: row.latitude && row.longitude ? { latitude: Number(row.latitude), longitude: Number(row.longitude) } : null,
  };
}

function buildDeliveryAddressPayload(address, buyerId) {
  return {
    buyer_id: buyerId,
    category: address.category || "Resident",
    custom_category: address.category === "Other" ? String(address.customCategory || "").trim() : "",
    full_name: String(address.fullName || "").trim(),
    phone: String(address.phone || "").trim(),
    street: String(address.street || "").trim(),
    delivery_note: String(address.note || "").trim(),
    front_picture_url: address.frontPictureUrl || "",
    detected_address: address.detectedAddress || "",
    latitude: address.coordinates?.latitude ?? null,
    longitude: address.coordinates?.longitude ?? null,
    updated_at: new Date().toISOString(),
  };
}

async function insertMarketplaceOrder(payload) {
  function insert(rows) {
    const query = supabase.from("marketplace_orders").insert(rows).select();
    return Array.isArray(rows) ? query : query.maybeSingle();
  }
  let { data, error } = await insertWithOrderContext(payload, insert);

  // The database recomputes the total from the product rows and refuses a
  // total that no longer matches (a price, discount or tier changed).
  if (error && /KUNTHAI_ORDER_PRICE_CHANGED/.test(String(error.message || ""))) {
    error = { ...error, message: t("promoFix.orderPriceChanged") };
  }

  return { data, error };
}

function orderCountryContext(product) {
  return {
    country: product?.country || product?.seller?.country || "",
    country_iso: product?.countryCode || product?.seller?.countryCode || "",
    currency: product?.currency || product?.seller?.currency || getCountryCurrencyCode(product?.countryCode || product?.seller?.countryCode || product?.country || product?.seller?.country),
  };
}

export async function fetchBuyerDeliveryAddress() {
  const buyerId = await getCurrentUserId("Sign in to view your delivery address.");
  const { data, error } = await supabase
    .from("marketplace_buyer_delivery_addresses")
    .select("*")
    .eq("buyer_id", buyerId)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return mapBuyerDeliveryAddress(data);
}

export async function fetchBuyerDeliveryAddresses() {
  const buyerId = await getCurrentUserId("Sign in to view your delivery addresses.");
  const { data, error } = await supabase
    .from("marketplace_buyer_delivery_addresses")
    .select("*")
    .eq("buyer_id", buyerId)
    .order("updated_at", { ascending: false });

  if (error) throw new Error(error.message);
  return (data || []).map(mapBuyerDeliveryAddress).filter(Boolean);
}

export async function saveBuyerDeliveryAddress(address) {
  const buyerId = await getCurrentUserId("Sign in to save your delivery address.");
  const payload = buildDeliveryAddressPayload(address, buyerId);
  if (address.id && !String(address.id).startsWith("local-")) payload.id = address.id;

  const { data, error } = await supabase
    .from("marketplace_buyer_delivery_addresses")
    .upsert(payload, { onConflict: "id" })
    .select()
    .maybeSingle();

  if (error) throw new Error(error.message);
  return mapBuyerDeliveryAddress(data);
}

export async function deleteBuyerDeliveryAddress(addressId) {
  if (!addressId || String(addressId).startsWith("local-")) return true;

  const buyerId = await getCurrentUserId("Sign in to delete your delivery address.");
  const { data, error } = await supabase
    .from("marketplace_buyer_delivery_addresses")
    .delete()
    .eq("id", addressId)
    .eq("buyer_id", buyerId)
    .select("id");

  if (error) throw new Error(error.message);
  if ((data || []).some((row) => String(row.id) === String(addressId))) return true;

  // PostgREST can return a successful response when RLS prevents every row
  // from being deleted. Verify that the row is actually gone so the client can
  // keep its local deletion safeguard instead of restoring it on refresh.
  const { data: remaining, error: verifyError } = await supabase
    .from("marketplace_buyer_delivery_addresses")
    .select("id")
    .eq("id", addressId)
    .eq("buyer_id", buyerId)
    .maybeSingle();

  if (verifyError) throw new Error(verifyError.message);
  if (remaining) throw new Error("The delivery address could not be deleted. Please try again.");
  return true;
}

// Applies the "Nearby" / "Country" location scopes and vertical (business
// kind) categories that the database query intentionally skips.
async function applyClientProductScopes(products, filters = {}) {
  let scopedProducts = products;

  const verticalKind = getVerticalCategory(filters.category);
  if (verticalKind) {
    scopedProducts = scopedProducts.filter((product) => (product.seller?.businessKind || "retail") === verticalKind);
  }

  if (filters.location === LOCATION_SCOPE_COUNTRY) {
    const activeCountry = getActiveCountryProfile(filters.country || filters.countryCode);
    scopedProducts = scopedProducts.filter((product) => {
      const productIso = product.countryCode || product.seller?.countryCode || "";
      return !productIso || productIso === activeCountry.iso2;
    });
  }

  if (filters.location === LOCATION_SCOPE_NEARBY) {
    const position = await getBrowserPosition();
    if (position) {
      scopedProducts = scopedProducts
        .map((product) => {
          const latitude = product.seller?.latitude;
          const longitude = product.seller?.longitude;
          if (latitude === null || latitude === undefined || longitude === null || longitude === undefined) {
            return { product, distance: null };
          }
          return { product, distance: distanceKm(position, { latitude, longitude }) };
        })
        .filter((entry) => entry.distance !== null && entry.distance <= NEARBY_RADIUS_KM)
        .sort((a, b) => a.distance - b.distance)
        .map((entry) => entry.product);
    } else {
      // Without a device position, "Nearby" degrades to the buyer's country
      // so the screen still shows relevant products instead of an empty list.
      const activeCountry = getActiveCountryProfile(filters.country || filters.countryCode);
      scopedProducts = scopedProducts.filter((product) => {
        const productIso = product.countryCode || product.seller?.countryCode || "";
        return !productIso || productIso === activeCountry.iso2;
      });
    }
  }

  return scopedProducts;
}

// Buyer discovery (Browse tabs + promoted slider) changes slowly within a browsing
// session, but the UI re-fetches it on every tab switch and re-mount. A short cache
// lets those repeats reuse one download instead of re-pulling the product list.
const BUYER_DISCOVERY_TTL_MS = 30000;
const PROMOTED_DISCOVERY_STORAGE_PREFIX = "kunthai.urmall.promoted.v2";
const PROMOTED_DISCOVERY_FRESH_MS = 30 * 60 * 1000;
const PROMOTED_DISCOVERY_OFFLINE_MAX_MS = 7 * 24 * 60 * 60 * 1000;
const PROMOTED_DISCOVERY_MEMORY = new Map();

function stableKey(value) {
  try {
    return JSON.stringify(value ?? {});
  } catch {
    return String(value);
  }
}

function promotedDiscoveryKey(limit = 12) {
  // The adaptive sponsored carousel needs to distinguish a 25+ inventory, so
  // its cache must not collapse larger requests into the old 24-item key.
  const normalizedLimit = Math.max(1, Math.min(Number(limit) || 12, 60));
  return `${PROMOTED_DISCOVERY_STORAGE_PREFIX}|${getActiveCountryProfile().iso2}|${normalizedLimit}`;
}

function rememberPromotedMarketplaceProducts(limit, products) {
  const key = promotedDiscoveryKey(limit);
  const entry = {
    products: Array.isArray(products) ? products : [],
    savedAt: Date.now(),
  };
  PROMOTED_DISCOVERY_MEMORY.set(key, entry);
  if (typeof localStorage === "undefined") return entry.products;
  try {
    localStorage.setItem(key, JSON.stringify(entry));
  } catch {
    // The in-memory copy still prevents a carousel delay during this session.
  }
  return entry.products;
}

// Synchronous stale-while-revalidate snapshot for the Sponsored carousel. The
// component can paint this before Supabase responds, then refresh it in the
// background. A longer stale window is accepted only while offline.
export function readCachedPromotedMarketplaceProducts(limit = 12, options = {}) {
  const key = promotedDiscoveryKey(limit);
  let entry = PROMOTED_DISCOVERY_MEMORY.get(key) || null;
  if (!entry && typeof localStorage !== "undefined") {
    try {
      entry = JSON.parse(localStorage.getItem(key) || "null");
      if (entry) PROMOTED_DISCOVERY_MEMORY.set(key, entry);
    } catch {
      entry = null;
    }
  }

  if (!entry || !Array.isArray(entry.products)) return [];
  const age = Date.now() - Number(entry.savedAt || 0);
  const offline = options.allowStale === true
    || (typeof navigator !== "undefined" && navigator.onLine === false);
  const maxAge = offline ? PROMOTED_DISCOVERY_OFFLINE_MAX_MS : PROMOTED_DISCOVERY_FRESH_MS;
  return age >= 0 && age <= maxAge ? entry.products.slice(0, limit) : [];
}

export async function fetchBuyerMarketplaceProducts(filters = {}) {
  let localDiscoveryKey = "";
  if (filters.sort === "nearby" && typeof window !== "undefined") {
    try {
      localDiscoveryKey = [
        window.localStorage.getItem("marketplace-buyer-address") || "",
        window.localStorage.getItem("kunthai.buyerLocation.v1") || "",
      ].join("|");
    } catch {
      // Storage can be unavailable in strict privacy modes; country fallback
      // still provides a stable discovery order.
    }
  }
  return cachedQuery(
    `marketplace-products|${getActiveCountryProfile(filters.country || filters.countryCode).iso2}|${stableKey(filters)}|${localDiscoveryKey}`,
    () => loadBuyerMarketplaceProducts(filters),
    BUYER_DISCOVERY_TTL_MS,
  );
}

// Distance from the buyer to each store's NEAREST location (main store or
// branch), computed in the database. Best-effort: without it, ranking uses
// the store's main address as before.
async function attachStoreDistances(products, buyerContext = {}) {
  const latitude = Number(buyerContext.latitude);
  const longitude = Number(buyerContext.longitude);
  if (buyerContext.latitude == null || buyerContext.longitude == null) return products;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return products;

  const businessIds = Array.from(new Set(products.map((product) => product.businessId).filter(Boolean))).slice(0, 500);
  if (!businessIds.length) return products;

  try {
    const { data, error } = await supabase.rpc("marketplace_nearest_store_distances", {
      p_lat: latitude,
      p_lng: longitude,
      p_business_ids: businessIds,
    });
    if (error || !Array.isArray(data)) return products;
    const distances = new Map(data.map((row) => [row.business_id, Number(row.distance_km)]));
    return products.map((product) => (
      distances.has(product.businessId) ? { ...product, storeDistanceKm: distances.get(product.businessId) } : product
    ));
  } catch {
    return products;
  }
}

async function loadBuyerMarketplaceProducts(filters = {}) {
  const searchTerm = String(filters.search || "").trim();
  const buyerContext = filters.sort === "nearby" && !searchTerm
    ? await getBuyerDiscoveryContext()
    : {};

  async function loadScoped(effectiveFilters) {
    const data = await runCountryScopedProductListQuery({ filters: effectiveFilters });
    const scoped = filterCountryScopedItems(
      (data || []).map(mapBuyerProduct),
      (product) => [product.seller?.country, product.location],
      filters.country || filters.countryCode,
    );
    const scopedItems = await applyClientProductScopes(scoped.items, effectiveFilters);
    return { scoped, scopedItems };
  }

  let { scoped, scopedItems } = await loadScoped(filters);
  if (searchTerm.length >= 2) {
    // What the buyer searches for shapes later suggestions.
    recordBuyerSignal("search", {
      query: searchTerm,
      category: filters.category && filters.category !== "all" ? filters.category : scopedItems[0]?.category || "",
    });
  }
  if (filters.sort === "nearby" && !searchTerm) scopedItems = await attachStoreDistances(scopedItems, buyerContext);

  // When a strict search recalls nothing, retry once with the looser
  // prefix-based recall so typos and partial words still surface products. Only
  // when the relaxed filter is non-empty — never fall through to an unfiltered
  // full-catalogue fetch.
  if (searchTerm && !scopedItems.length && buildRelaxedRecallFilter(searchTerm)) {
    const relaxed = await loadScoped({ ...filters, searchRelaxed: true });
    scoped = relaxed.scoped;
    scopedItems = relaxed.scopedItems;
  }

  // With a search term, relevance ranking (product name > brand/model >
  // keywords > category > description > store, typo-tolerant) takes priority
  // over the plain newest/popular sort. An explicit price/discount sort still
  // wins so the sort selector keeps working; otherwise "Most relevant" is the
  // default order for searches.
  const useRelevance = Boolean(searchTerm) && !["price-low", "price-high", "discount"].includes(filters.sort);
  const products = useRelevance
    ? rankSearchResults(scopedItems, searchTerm)
    : sortProducts(searchTerm ? rankSearchResults(scopedItems, searchTerm) : scopedItems, filters.sort, buyerContext);

  return {
    newProducts: products,
    discountedProducts: products.filter((product) => product.discountPrice && product.discountPrice < product.price),
    highDemandProducts: searchTerm || filters.sort === "nearby"
      ? products
          .filter((product) => product.views > 0 || product.sales > 0)
      : [...products]
          .filter((product) => product.views > 0 || product.sales > 0)
          .sort((a, b) => b.sales + b.views - (a.sales + a.views)),
    topRatedProducts: products,
    countryScope: scoped.scope,
    country: scoped.country,
    fallbackCountries: scoped.fallbackCountries,
  };
}

// Active promotion rows power the advert slider. When a boost ends, the product
// leaves this surface even if an older product flag is still true.
export async function fetchPromotedMarketplaceProducts(limit = 12, options = {}) {
  // Boosts limited to states/districts depend on where the shopper is, so the
  // cache is per region.
  const myRegion = await getMyRegion();
  const products = await cachedQuery(
    `marketplace-promoted|${getActiveCountryProfile().iso2}|${myRegion?.regionId || "no-region"}|${limit}`,
    () => loadAllPromotedListings(limit),
    BUYER_DISCOVERY_TTL_MS,
    { force: options.force === true },
  );
  return rememberPromotedMarketplaceProducts(limit, products);
}

// The Sponsored slider now carries retail products AND promoted meals /
// properties. Interleave them so verticals stay visible even when products are
// plentiful.
async function loadAllPromotedListings(limit = 12) {
  const [products, verticals] = await Promise.all([
    loadPromotedMarketplaceProducts(limit).catch(() => []),
    loadPromotedVerticalAds(limit).catch(() => []),
  ]);

  const merged = [];
  const max = Math.max(products.length, verticals.length);
  for (let index = 0; index < max; index += 1) {
    if (products[index]) merged.push(products[index]);
    if (verticals[index]) merged.push(verticals[index]);
  }
  const buyerContext = await getBuyerDiscoveryContext();
  return rankMarketplacePromotionsForBuyer(merged, buyerContext).slice(0, limit);
}

async function loadPromotedVerticalAds(limit = 12) {
  const ads = await fetchPromotedVerticalListings(limit);
  if (!ads.length) return [];
  // Country-targeted boosts were already matched to this shopper's country;
  // older boosts keep the usual local-first scoping.
  const targeted = ads.filter((ad) => promotionHasCountryTargets(ad.promotionCountries));
  const legacy = ads.filter((ad) => !promotionHasCountryTargets(ad.promotionCountries));
  const scoped = legacy.length ? filterCountryScopedItems(legacy, (ad) => [ad.country, ad.location]).items : [];
  return [...targeted, ...scoped];
}

async function loadPromotedMarketplaceProducts(limit = 12) {
  const nowIso = new Date().toISOString();
  // Only boosts for the whole country or for the shopper's own state/district.
  const buildQuery = (columns) => () => supabase
    .from("marketplace_promotions")
    .select(columns)
    .eq("status", "active")
    .not("product_id", "is", null)
    .gt("ends_at", nowIso)
    .order("created_at", { ascending: false })
    .limit(Math.max(limit, 1) * 3);
  const baseColumns = "product_id,created_at,ends_at,status,credit_budget,metadata";
  let { data: promotionRows, error: promotionError } = await selectRegionScopedPromotions(buildQuery(`${baseColumns},target_country_isos`));
  // Before the country-targeting migration the column does not exist yet.
  if (promotionError && /target_country_isos/i.test(promotionError.message || "")) {
    ({ data: promotionRows, error: promotionError } = await selectRegionScopedPromotions(buildQuery(baseColumns)));
  }

  if (!promotionError) {
    // Boosts that paid for specific countries reach only those countries.
    const viewerCountry = getActiveCountryProfile().iso2;
    promotionRows = (promotionRows || []).filter((row) => promotionReachesCountry(row.target_country_isos, viewerCountry));
    const productIds = Array.from(new Set((promotionRows || []).map((row) => row.product_id).filter(Boolean))).slice(0, limit);
    if (!productIds.length) return [];
    const promotionByProductId = new Map();
    (promotionRows || []).forEach((promotion) => {
      if (!promotion.product_id || promotionByProductId.has(promotion.product_id)) return;
      promotionByProductId.set(promotion.product_id, promotion);
    });

    for (const selectClause of PRODUCT_LIST_SELECTS) {
      const { data, error } = await supabase
        .from("marketplace_products")
        .select(selectClause)
        .in("id", productIds)
        .eq("status", "active")
        .gt("stock", 0);

      if (!error) {
        const productsById = new Map((data || []).map((product) => [product.id, product]));
        const orderedProducts = productIds.map((id) => productsById.get(id)).filter(Boolean);
        const promoted = orderedProducts.map((row) => {
          const product = mapBuyerProduct(row);
          const promotion = promotionByProductId.get(row.id) || {};
          return {
            ...product,
            promotionAudience: promotion.metadata?.audienceType || "countrywide",
            promotionCredits: Number(promotion.credit_budget || 0),
            promotionCountries: Array.isArray(promotion.target_country_isos) ? promotion.target_country_isos : [],
            promotedAt: promotion.created_at || "",
          };
        });
        // Country-targeted boosts were matched above; older boosts keep the
        // usual local-first scoping by the seller's country.
        const targeted = promoted.filter((product) => promotionHasCountryTargets(product.promotionCountries));
        const legacy = promoted.filter((product) => !promotionHasCountryTargets(product.promotionCountries));
        const scoped = legacy.length
          ? filterCountryScopedItems(legacy, (product) => [product.seller?.country, product.location]).items
          : [];
        const keep = new Set([...targeted, ...scoped].map((product) => product.id));
        return promoted.filter((product) => keep.has(product.id));
      }
      if (!isRecoverableSelectError(error)) return [];
    }

    return [];
  }

  if (!isRecoverableSelectError(promotionError)) return [];

  let lastError = null;

  for (const selectClause of PRODUCT_LIST_SELECTS) {
    const { data, error } = await supabase
      .from("marketplace_products")
      .select(selectClause)
      .eq("status", "active")
      .eq("promoted", true)
      .gt("stock", 0)
      .order("promoted_at", { ascending: false, nullsFirst: false })
      .limit(limit);

    if (!error) {
      const scoped = filterCountryScopedItems(
        (data || []).map(mapBuyerProduct),
        (product) => [product.seller?.country, product.location],
      );
      return scoped.items;
    }
    if (!isRecoverableSelectError(error)) return [];
    lastError = error;
  }

  if (lastError) return [];
  return [];
}

export function subscribeBuyerMarketplaceProducts(onChange) {
  const channel = supabase.channel(`marketplace-buyer-products-${crypto.randomUUID()}`);
  ["marketplace_products", "marketplace_businesses"].forEach((table) => {
    channel.on("postgres_changes", { event: "*", schema: "public", table }, onChange);
  });
  channel.subscribe();
  return () => supabase.removeChannel(channel);
}

export async function fetchBuyerProductDetail(productId) {
  if (!productId) throw new Error("Choose a product to view.");

  const data = await runProductDetailQuery(productId);
  if (!data) throw new Error("This product is no longer available.");

  try {
    await supabase.rpc("increment_marketplace_product_view", { product_id: productId });
  } catch {
    // View counts are nice to have; product details should still open.
  }

  return mapBuyerProduct(data);
}

// Listing details for KAI. Same query and mapping as the product drawer
// but WITHOUT the view-count increment: an assistant looking a product up is
// not a buyer viewing it, and must never inflate a seller's analytics.
export async function fetchBuyerProductForAssistant(productId) {
  if (!productId) return null;
  const data = await runProductDetailQuery(productId);
  return data ? mapBuyerProduct(data) : null;
}

function mapStoreSearchRow(row = {}) {
  return {
    id: row.id,
    name: row.business_name || "UrMall seller",
    city: row.city || "",
    country: row.country || "",
    logoUrl: row.logo_url || "",
    businessKind: row.business_kind || "retail",
    verificationStatus: row.verification_status || "pending",
    publicBusinessId: row.public_business_id || "",
    ownerName: row.owner_name || "",
    ownerMatch: Boolean(row.owner_match),
    listingCount: row.listing_count == null ? null : Number(row.listing_count) || 0,
  };
}

// Store search for the marketplace search overlay and KAI. The
// search_marketplace_stores RPC matches the business name, its public UrMall
// ID (UM-12345) and the OWNER's name, and returns each store's live listing
// count across every vertical. Before that migration is applied it falls back
// to a plain business-name match. Only discoverable businesses are returned.
export async function searchMarketplaceStores(rawQuery, limit = 6) {
  const query = String(rawQuery || "").trim();
  if (query.length < 2) return [];

  const { data: rpcRows, error: rpcError } = await supabase.rpc("search_marketplace_stores", {
    search_query: query,
    result_limit: limit,
  });
  if (!rpcError) return (rpcRows || []).map(mapStoreSearchRow);

  const term = `%${query.replace(/[%_\\]/g, (match) => `\\${match}`)}%`;
  const { data, error } = await supabase
    .from("marketplace_businesses")
    .select("id,business_name,city,country,logo_url,business_kind,verification_status,public_business_id")
    .eq("discoverable_nearby", true)
    .ilike("business_name", term)
    .limit(limit);

  if (error) return [];

  return (data || []).map(mapStoreSearchRow);
}

export async function fetchBuyerDiscoveryOptions() {
  const data = await runCountryScopedProductListQuery();
  const scoped = filterCountryScopedItems(
    (data || []).map(mapBuyerProduct),
    (product) => [product.seller?.country, product.location],
  );
  const products = scoped.items;

  return {
    categories: Array.from(new Set(products.map((item) => item.category).filter(Boolean))).sort(),
    locations: Array.from(new Set(products.map((item) => item.location).filter(Boolean))).sort(),
  };
}

function mapCartItem(item) {
  const product = mapBuyerProduct(item.marketplace_products || {});
  const qty = Number(item.quantity || 1);
  const basePrice = product.discountPrice && product.discountPrice < product.price ? product.discountPrice : product.price;
  const unitPrice = getTierUnitPrice(product.tierPricing, qty, basePrice);

  return {
    id: item.id,
    createdAt: item.created_at,
    productId: item.product_id,
    businessId: item.business_id,
    qty,
    product,
    name: product.name,
    price: unitPrice,
    basePrice,
    imageUrl: product.imageUrl,
    location: product.location,
  };
}

function buildConversationKey(businessId, productId, topic = "") {
  return [businessId, productId || "marketplace", topic || "general"].join(":");
}

function normalizeConversationLabel(label) {
  return String(label || "").trim().toLowerCase().replace(/\s+/g, " ");
}

export async function fetchBuyerCart() {
  const buyerId = await getCurrentUserId("Sign in to view your cart.");
  const data = await runRecoverableSelects(
    PRODUCT_LIST_SELECTS,
    (selectClause) =>
      supabase
        .from("marketplace_cart_items")
        .select(`id,created_at,product_id,business_id,quantity,marketplace_products (${selectClause})`)
        .eq("buyer_id", buyerId)
        .order("created_at", { ascending: false }),
    "Unable to load cart.",
  );

  return (data || []).map(mapCartItem);
}

export async function addBuyerCartItem(product, quantity = 1) {
  requireCountryFeature("urmall");
  recordBuyerSignal("cart", { item: product });
  const buyerId = await getCurrentUserId("Sign in to add products to your cart.");
  if (!product?.id || !product?.businessId) throw new Error("Choose a valid product.");
  const minimumQuantity = getProductMinimumOrderQuantity(product);

  const { data: existing, error: existingError } = await supabase
    .from("marketplace_cart_items")
    .select("id,quantity")
    .eq("buyer_id", buyerId)
    .eq("product_id", product.id)
    .maybeSingle();

  if (existingError) throw new Error(existingError.message);

  if (existing) {
    const currentQuantity = Number(existing.quantity || 1);
    if (currentQuantity < minimumQuantity) {
      const { error: quantityError } = await supabase
        .from("marketplace_cart_items")
        .update({ quantity: minimumQuantity, updated_at: new Date().toISOString() })
        .eq("id", existing.id)
        .eq("buyer_id", buyerId);
      if (quantityError) throw new Error(quantityError.message);
    }
    window.dispatchEvent(new CustomEvent("marketplace-cart-updated"));
    return { status: "alreadyInCart", quantity: Math.max(currentQuantity, minimumQuantity) };
  }

  const nextQty = normalizeProductOrderQuantity(product, quantity);
  const payload = {
    buyer_id: buyerId,
    product_id: product.id,
    business_id: product.businessId,
    quantity: nextQty,
    updated_at: new Date().toISOString(),
  };

  const { error } = await supabase
    .from("marketplace_cart_items")
    .upsert(payload, { onConflict: "buyer_id,product_id" });

  if (error) throw new Error(error.message);
  window.dispatchEvent(new CustomEvent("marketplace-cart-updated"));
  return { status: "added", quantity: nextQty };
}

export async function updateBuyerCartItem(itemId, quantity, minimumQuantity = 1) {
  const buyerId = await getCurrentUserId("Sign in to update your cart.");
  const parsedQuantity = Number(quantity);
  if (!Number.isFinite(parsedQuantity)) throw new Error("Enter a valid order quantity.");
  const qty = Math.floor(parsedQuantity);

  if (qty <= 0) return removeBuyerCartItem(itemId);

  const parsedMinimumQuantity = Number(minimumQuantity);
  const safeQuantity = Number.isFinite(parsedMinimumQuantity)
    ? Math.max(1, Math.floor(parsedMinimumQuantity))
    : 1;
  if (qty < safeQuantity) {
    throw new Error(`This supplier requires a minimum order of ${safeQuantity}.`);
  }

  const { error } = await supabase
    .from("marketplace_cart_items")
    .update({ quantity: qty, updated_at: new Date().toISOString() })
    .eq("id", itemId)
    .eq("buyer_id", buyerId);

  if (error) throw new Error(error.message);
  window.dispatchEvent(new CustomEvent("marketplace-cart-updated"));
}

export async function removeBuyerCartItem(itemId) {
  const buyerId = await getCurrentUserId("Sign in to update your cart.");
  const { error } = await supabase.from("marketplace_cart_items").delete().eq("id", itemId).eq("buyer_id", buyerId);

  if (error) throw new Error(error.message);
  window.dispatchEvent(new CustomEvent("marketplace-cart-updated"));
}

export async function clearBuyerCart() {
  const buyerId = await getCurrentUserId("Sign in to update your cart.");
  const { error } = await supabase.from("marketplace_cart_items").delete().eq("buyer_id", buyerId);

  if (error) throw new Error(error.message);
  window.dispatchEvent(new CustomEvent("marketplace-cart-updated"));
}

export async function fetchSavedBuyerProductIds() {
  const buyerId = await getCurrentUserId("Sign in to view saved products.");
  const { data, error } = await supabase.from("marketplace_saved_products").select("product_id").eq("buyer_id", buyerId);

  if (error) throw new Error(error.message);
  return new Set((data || []).map((item) => item.product_id));
}

export async function fetchSavedBuyerSellerIds() {
  const buyerId = await getCurrentUserId("Sign in to view favorite stores.");
  const { data, error } = await supabase.from("marketplace_saved_sellers").select("business_id").eq("buyer_id", buyerId);

  if (error) throw new Error(error.message);
  return new Set((data || []).map((item) => item.business_id));
}

export async function toggleSavedBuyerProduct(productId, currentlySaved) {
  const buyerId = await getCurrentUserId("Sign in to save products.");

  if (currentlySaved) {
    const { error } = await supabase
      .from("marketplace_saved_products")
      .delete()
      .eq("buyer_id", buyerId)
      .eq("product_id", productId);
    if (error) throw new Error(error.message);
    return false;
  }

  const { error } = await supabase
    .from("marketplace_saved_products")
    .upsert({ buyer_id: buyerId, product_id: productId }, { onConflict: "buyer_id,product_id" });

  if (error) throw new Error(error.message);
  return true;
}

export async function toggleSavedBuyerSeller(businessId, currentlySaved) {
  const buyerId = await getCurrentUserId("Sign in to save stores.");

  if (currentlySaved) {
    const { error } = await supabase
      .from("marketplace_saved_sellers")
      .delete()
      .eq("buyer_id", buyerId)
      .eq("business_id", businessId);
    if (error) throw new Error(error.message);
    return false;
  }

  const { error } = await supabase
    .from("marketplace_saved_sellers")
    .upsert({ buyer_id: buyerId, business_id: businessId }, { onConflict: "buyer_id,business_id" });

  if (error) throw new Error(error.message);
  return true;
}

export async function fetchSavedBuyerProducts() {
  const buyerId = await getCurrentUserId("Sign in to view saved products.");
  const data = await runRecoverableSelects(
    PRODUCT_LIST_SELECTS,
    (selectClause) =>
      supabase
        .from("marketplace_saved_products")
        .select(`id,created_at,marketplace_products (${selectClause})`)
        .eq("buyer_id", buyerId)
        .order("created_at", { ascending: false }),
    "Unable to load saved products.",
  );

  return (data || [])
    .map((item) => (item.marketplace_products ? mapBuyerProduct(item.marketplace_products) : null))
    .filter(Boolean);
}

export async function checkoutBuyerCart(deliveryLocation = "", options = {}) {
  requireCountryFeature("urmall");
  const buyerId = await getCurrentUserId("Sign in to checkout.");
  const items = await fetchBuyerCart();
  if (!items.length) throw new Error(t("urmall.cart.cartEmpty"));
  if (items.some(line => line.qty > line.product?.stock)) {
    throw new Error(t("urmall.biz.cat.productUnavailable"));
  }
  if ((options.reviewed && !cartMatches(options.reviewed, items)) ||
      items.some((line) => !line.product?.id || line.product.businessId !== line.businessId)) {
    throw new Error(t("urmall.cart.changed"));
  }

  const belowMinimum = items.find((item) => {
    const minimumQuantity = getProductMinimumOrderQuantity(item.product);
    return item.qty < minimumQuantity;
  });
  if (belowMinimum) {
    const minimumQuantity = getProductMinimumOrderQuantity(belowMinimum.product);
    throw new Error(`${belowMinimum.name} requires a minimum order of ${minimumQuantity}.`);
  }

  const checkoutCoordinates = options.coordinates || null;
  const deliveryLatitude = toOptionalNumber(checkoutCoordinates?.latitude ?? checkoutCoordinates?.lat);
  const deliveryLongitude = toOptionalNumber(checkoutCoordinates?.longitude ?? checkoutCoordinates?.lng);

  const orders = buildCartOrders(items, {
    buyer_id: buyerId,
    delivery_location: deliveryLocation.trim(),
    delivery_latitude: deliveryLatitude,
    delivery_longitude: deliveryLongitude,
  });
  try {
    return await commitCartOrders(orders, {
      insert: insertMarketplaceOrder,
      read: async (ids) => {
        const { data, error } = await supabase.from("marketplace_orders").select("*")
          .eq("buyer_id", buyerId).in("id", ids);
        if (error) throw new Error(error.message);
        return data;
      },
      clear: async () => {
        // Another tab might add an item or change its quantity during checkout.
        // Delete only the specific, unchanged lines just ordered.
        const lines = items.map((item) => `and(id.eq.${item.id},quantity.eq.${item.qty})`);
        const { error } = await supabase.from("marketplace_cart_items").delete()
          .eq("buyer_id", buyerId).or(lines.join(","));
        if (error) throw error;
        window.dispatchEvent(new CustomEvent("marketplace-cart-updated"));
      },
    });
  } catch (error) {
    if (error.code === "CART_ORDER_CONFLICT") throw new Error(t("urmall.cart.checkOrders"));
    if (error.code === "CART_CLEANUP_FAILED") throw new Error(t("urmall.cart.cleanupFailed"));
    throw error;
  } finally {
    invalidateCache("buyer-orders");
    window.dispatchEvent(new CustomEvent("marketplace-orders-updated"));
  }
}

export async function createBuyerProductOrder(product, orderInput = {}) {
  requireCountryFeature("urmall");
  const buyer = await getCurrentBuyer("Sign in to order this product.");
  if (!product?.id || !product?.businessId) throw new Error("Choose a valid product.");
  // A business owner never orders from their own business.
  await assertNotOwnBusiness(product.businessId, buyer.id);

  const requestedQuantity = Number(orderInput.quantity || 1);
  if (!Number.isFinite(requestedQuantity)) throw new Error("Enter a valid order quantity.");
  const quantity = Math.max(1, Math.floor(requestedQuantity));
  const minimumQuantity = getProductMinimumOrderQuantity(product);
  if (quantity < minimumQuantity) {
    throw new Error(`This supplier requires a minimum order of ${minimumQuantity}.`);
  }
  const basePrice = product.discountPrice && product.discountPrice < product.price ? product.discountPrice : product.price;
  const unitPrice = getTierUnitPrice(product.tierPricing, quantity, basePrice);
  const total = Number(unitPrice || 0) * quantity;
  const buyerName = orderInput.buyerName || orderInput.fullName || "";
  const deliveryAddress = orderInput.address || orderInput.street || "";
  const addressCategory = orderInput.addressType || orderInput.category || "";
  const categoryLabel = addressCategory === "Other" && orderInput.customCategory ? orderInput.customCategory : addressCategory;
  const contact = [buyerName, orderInput.phone].filter(Boolean).join(" | ");
  const deliveryDetails = [
    orderInput.fulfillment ? `Fulfillment: ${orderInput.fulfillment}` : "",
    categoryLabel ? `${categoryLabel} address` : "",
    deliveryAddress ? `Address: ${deliveryAddress}` : "",
    contact ? `Contact: ${contact}` : "",
    orderInput.note ? `Note: ${orderInput.note}` : "",
  ]
    .filter(Boolean)
    .join(" | ");

  const orderCoordinates = orderInput.coordinates || null;
  const deliveryLatitude = toOptionalNumber(orderCoordinates?.latitude ?? orderCoordinates?.lat);
  const deliveryLongitude = toOptionalNumber(orderCoordinates?.longitude ?? orderCoordinates?.lng);

  const { data, error } = await insertMarketplaceOrder({
      buyer_id: buyer.id,
      buyer_name: buyerName.trim() || buyer.name,
      business_id: product.businessId,
      product_id: product.isVertical ? null : product.id,
      status: "pending",
      total_amount: total,
      item_count: quantity,
      preview: `${product.name} x${quantity}`,
      delivery_location: deliveryDetails,
      delivery_latitude: deliveryLatitude,
      delivery_longitude: deliveryLongitude,
      ...orderCountryContext(product),
    });

  if (error) throw toSelfActionError(new Error(error.message));

  // Optional front picture of the delivery address. Never fails the order.
  const orderId = Array.isArray(data) ? data[0]?.id : data?.id;
  if (orderInput.frontPictureUrl && orderInput.fulfillment !== "pickup" && orderId) {
    await saveFrontPicture(FRONT_PICTURE_KINDS.order, orderId, orderInput.frontPictureUrl);
  }

  invalidateCache("buyer-orders");
  window.dispatchEvent(new CustomEvent("marketplace-orders-updated"));
  window.dispatchEvent(new CustomEvent("marketplace-vertical-activity-updated", { detail: { businessId: product.businessId } }));
  return data;
}

export async function fetchBuyerOrders() {
  const buyerId = await getCurrentUserId("Sign in to view your orders.");
  // Cached + deduped: the header polls this every 20s and several events re-trigger
  // it. The TTL collapses overlapping loads; mutations invalidate "buyer-orders" so
  // a placed/cancelled/hidden order still shows immediately.
  return cachedQuery(`buyer-orders|${buyerId}`, () => loadBuyerOrders(buyerId), BUYER_DASHBOARD_TTL_MS);
}

const BUYER_DASHBOARD_TTL_MS = 15000;

async function loadBuyerOrders(buyerId) {
  const hiddenResult = await supabase
    .from("marketplace_buyer_hidden_orders")
    .select("order_id")
    .eq("buyer_id", buyerId);

  const hiddenIds = new Set((hiddenResult.data || []).map((item) => item.order_id));

  // Keep reading orders on databases that predate country and currency columns.
  const data = await runRecoverableSelects(
    ["currency,country_iso,country,", ""].flatMap((columns) =>
      PRODUCT_LIST_SELECTS.map((selectClause) => ({ columns, selectClause }))),
    ({ columns, selectClause }) =>
      supabase
        .from("marketplace_orders")
        .select(
          `
        id,business_id,product_id,status,total_amount,item_count,preview,delivery_location,created_at,${columns}
        marketplace_products (${selectClause}),
        marketplace_businesses (id,business_name,city,country,logo_url,verification_status)
      `,
        )
        .eq("buyer_id", buyerId)
        .order("created_at", { ascending: false }),
    "Unable to load orders.",
  );

  return (data || []).filter((order) => !hiddenIds.has(order.id)).map((order) => {
    const business = order.marketplace_businesses || {};
    const product = order.marketplace_products ? mapBuyerProduct(order.marketplace_products) : null;
    return {
      id: order.id,
      businessId: order.business_id,
      productId: order.product_id || "",
      product,
      sellerName: business.business_name || "UrMall seller",
      sellerLocation: [business.city, business.country].filter(Boolean).join(", "),
      sellerLogoUrl: business.logo_url || "",
      status: order.status,
      totalAmount: Number(order.total_amount || 0),
      currency: orderCurrency(order),
      itemCount: Number(order.item_count || 0),
      preview: order.preview || "",
      deliveryLocation: order.delivery_location || "",
      createdAt: order.created_at,
    };
  });
}

export async function findBuyerOrderProduct(order) {
  if (order?.product) return order.product;

  const productName = String(order?.preview || "").split(" x")[0]?.trim();
  if (!productName && !order?.businessId) return null;

  for (const selectClause of PRODUCT_LIST_SELECTS) {
    let query = supabase
      .from("marketplace_products")
      .select(selectClause)
      .eq("status", "active")
      .limit(1);

    if (order?.businessId) query = query.eq("business_id", order.businessId);
    if (productName) query = query.ilike("name", productName);

    const { data, error } = await query.maybeSingle();
    if (!error) return data ? mapBuyerProduct(data) : null;
    if (!isRecoverableSelectError(error)) return null;
  }

  return null;
}

export async function hideBuyerOrder(orderId) {
  const buyerId = await getCurrentUserId("Sign in to manage your orders.");
  const { error } = await supabase
    .from("marketplace_buyer_hidden_orders")
    .upsert({ buyer_id: buyerId, order_id: orderId }, { onConflict: "buyer_id,order_id" });

  if (error) throw new Error(error.message);
  invalidateCache("buyer-orders");
  window.dispatchEvent(new CustomEvent("marketplace-orders-updated"));
}

export async function cancelBuyerOrder(orderId) {
  const buyerId = await getCurrentUserId("Sign in to manage your orders.");
  const { error } = await supabase
    .from("marketplace_orders")
    .update({ status: "cancelled" })
    .eq("id", orderId)
    .eq("buyer_id", buyerId)
    .eq("status", "pending");

  if (error) throw new Error(error.message);
  invalidateCache("buyer-orders");
  window.dispatchEvent(new CustomEvent("marketplace-orders-updated"));
}

// The buyer's message list as last loaded on this phone, so Messages opens
// with it at once (cold start included) while a fresh copy loads.
const BUYER_MESSAGES_SNAPSHOT_KEY = "kunthai.urmall.buyerMessages";
const BUYER_MESSAGES_SNAPSHOT_MAX = 60;

// The signed-in account from the session saved on this phone: no network.
function savedSessionUserId() {
  try {
    const key = supabase.auth.storageKey;
    if (!key || typeof localStorage === "undefined") return "";
    const saved = JSON.parse(localStorage.getItem(key) || "null");
    return String(saved?.user?.id || saved?.currentSession?.user?.id || "");
  } catch {
    return "";
  }
}

export function readCachedBuyerMessages() {
  try {
    const userId = savedSessionUserId();
    if (!userId) return [];
    const snapshot = JSON.parse(localStorage.getItem(BUYER_MESSAGES_SNAPSHOT_KEY) || "null");
    return snapshot?.userId === userId && Array.isArray(snapshot.rows) ? snapshot.rows : [];
  } catch {
    return [];
  }
}

function saveBuyerMessagesSnapshot(userId, rows) {
  try {
    localStorage.setItem(BUYER_MESSAGES_SNAPSHOT_KEY, JSON.stringify({
      userId,
      rows: rows.slice(0, BUYER_MESSAGES_SNAPSHOT_MAX),
    }));
  } catch {
    // Storage full or unavailable: Messages just loads from the network.
  }
}

export async function fetchBuyerMessages() {
  // The saved session is enough to know whose messages to read (the
  // database checks the account itself); asking the auth server first
  // added a second round trip to every open.
  const buyerId = savedSessionUserId() || await getCurrentUserId("Sign in to view your messages.");
  return cachedQuery(`buyer-messages|${buyerId}`, buyerMessagesLoader(buyerId), BUYER_DASHBOARD_TTL_MS);
}

// One read at a time for everybody who asks (Messages, the badges, the
// bottom tab): a burst of changes is not a read each.
const buyerMessageLoaders = new Map();

function buyerMessagesLoader(buyerId) {
  if (!buyerMessageLoaders.has(buyerId)) {
    buyerMessageLoaders.set(buyerId, createJoinedLoader(async () => {
      const rows = await loadBuyerMessages(buyerId);
      saveBuyerMessagesSnapshot(buyerId, rows);
      return rows;
    }));
  }
  return buyerMessageLoaders.get(buyerId);
}

// Tells the badge at once: { row } a store's message just arrived, or
// { readBusinessId } the buyer opened that store's chat. The read from the
// server confirms it.
export const BUYER_MESSAGES_LIVE_EVENT = "kunthai-buyer-messages-live";

export function announceBuyerMessages(detail) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(BUYER_MESSAGES_LIVE_EVENT, { detail }));
}

function selectBuyerMessages(buyerId, withActions) {
  return supabase
    .from("marketplace_customer_messages")
    .select(
      `
        id,business_id,product_id,buyer_name,topic,preview,product_name,message_type,unread,delivered_at,support_dispute,created_at,
        conversation_key,sender_role,media_url,media_type,${withActions ? `${MESSAGE_ACTION_COLUMNS},` : ""}
        marketplace_businesses (id,business_name,city,country,logo_url)
      `,
    )
    .eq("buyer_id", buyerId)
    .order("created_at", { ascending: false });
}

async function loadBuyerMessages(buyerId) {
  // Loading the inbox means the store's replies reached this phone.
  markMarketplaceMessagesDelivered();
  const [result, hiddenIds] = await Promise.all([
    selectBuyerMessages(buyerId, true),
    fetchHiddenMarketplaceMessageIds(),
  ]);
  let { data, error } = result;
  // Before the message-actions migration: read without its columns.
  if (error && isMissingActionColumn(error)) ({ data, error } = await selectBuyerMessages(buyerId, false));

  if (error) throw new Error(error.message);
  data = (data || []).filter((message) => !hiddenIds.has(message.id));

  const grouped = (data || []).reduce((acc, message) => {
    const business = message.marketplace_businesses || {};
    const sellerName = business.business_name || "UrMall seller";
    const messageConversationKey = message.conversation_key || buildConversationKey(message.business_id, message.product_id, message.topic);
    const key = normalizeConversationLabel(sellerName) || message.business_id || messageConversationKey;
    if (!acc[key]) {
      acc[key] = {
        id: key,
        conversationKey: messageConversationKey,
        businessId: message.business_id,
        productId: message.product_id,
        sellerName,
        sellerLocation: [business.city, business.country].filter(Boolean).join(", "),
        sellerLogoUrl: business.logo_url || "",
        topic: message.topic || message.product_name || "UrMall message",
        productName: message.product_name || "",
        type: message.message_type || "message",
        unread: false,
        supportDispute: false,
        createdAt: message.created_at,
        preview: "",
        messages: [],
      };
    }

    acc[key].messages.push({
      id: message.id,
      from: message.sender_role || "buyer",
      text: message.preview || "",
      topic: message.topic || message.product_name || "UrMall message",
      productName: message.product_name || "",
      mediaUrl: message.media_url || "",
      mediaType: message.media_type || "text",
      createdAt: message.created_at,
      ...messageActionFields(message),
    });
    acc[key].unread = acc[key].unread || Boolean(message.unread && message.sender_role === "seller");
    acc[key].supportDispute = acc[key].supportDispute || Boolean(message.support_dispute);
    if (new Date(message.created_at).getTime() >= new Date(acc[key].createdAt).getTime()) {
      acc[key].createdAt = message.created_at;
      acc[key].preview = message.deleted_at
        ? t("messageActions.deleted")
        : message.preview || (message.media_type === "audio" ? t("voiceNotes.voiceNote") : "");
      acc[key].conversationKey = messageConversationKey;
      acc[key].productId = message.product_id;
      acc[key].topic = message.topic || message.product_name || "UrMall message";
      acc[key].productName = message.product_name || "";
      acc[key].type = message.message_type || "message";
    }

    return acc;
  }, {});

  return Object.values(grouped)
    .map((conversation) => ({
      ...conversation,
      messages: conversation.messages.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt)),
    }))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

export async function markBuyerMarketplaceConversationRead(conversation) {
  const buyerId = await getCurrentUserId("Sign in to update your messages.");
  const sellerMessageIds = (conversation?.messages || [])
    .filter((message) => message.from === "seller" && message.id)
    .map((message) => message.id);
  const businessId = conversation?.businessId || "";
  if (!businessId && !sellerMessageIds.length) return;

  // Opening the chat reads everything the store sent this buyer, including a
  // reply that arrived after the chat was loaded (or that only a
  // notification knew about), so the Messages badge clears wherever the chat
  // was opened.
  let query = supabase
    .from("marketplace_customer_messages")
    .update({ unread: false })
    .eq("buyer_id", buyerId)
    .eq("unread", true);
  query = businessId
    ? query.eq("business_id", businessId).eq("sender_role", "seller")
    : query.in("id", sellerMessageIds);
  const { error } = await query;

  if (error) throw new Error(error.message);
  invalidateCache("buyer-messages");
  window.dispatchEvent(new CustomEvent("marketplace-seller-messages-updated"));
}

export async function sendBuyerMarketplaceMessage({ seller, product, topic, message, messageType = "message", mediaUrl = "", mediaType = "text", replyToId = "" }) {
  const buyer = await getCurrentBuyer("Sign in to message this seller.");
  const businessId = seller?.id || product?.businessId;
  if (!businessId) throw new Error("Choose a seller to message.");
  // A business owner never messages their own business as a customer.
  await assertNotOwnBusiness(businessId, buyer.id, SELF_MESSAGE_CODE);
  const conversationTopic = topic?.trim() || product?.name || "UrMall message";
  const productId = product?.isVertical ? null : product?.id || null;
  const conversationContext = product?.isVertical ? `${product.verticalType || "listing"}:${product.id}` : productId;
  const conversationKey = buildConversationKey(businessId, conversationContext, conversationTopic);
  if (product) recordBuyerSignal("message", { item: { ...product, businessId } });
  const uploadedMediaUrl = mediaUrl ? await uploadMediaDataUrl(mediaUrl, mediaType === "audio" ? "audio" : "image", buyer.id) : "";

  const { data, error } = await supabase
    .from("marketplace_customer_messages")
    .insert({
      buyer_id: buyer.id,
      business_id: businessId,
      product_id: productId,
      product_name: product?.name || "",
      buyer_name: buyer.name,
      topic: conversationTopic,
      preview: message.trim(),
      message_type: messageType,
      conversation_key: conversationKey,
      sender_role: "buyer",
      unread: true,
      media_url: uploadedMediaUrl,
      media_type: uploadedMediaUrl ? mediaType || "image" : "text",
      ...(replyToId ? { reply_to_id: replyToId } : {}),
    })
    .select()
    .single();

  if (error) throw toSelfActionError(new Error(error.message));
  invalidateCache("buyer-messages");
  window.dispatchEvent(new CustomEvent("marketplace-message-sent", { detail: { row: data } }));
  window.dispatchEvent(new CustomEvent("marketplace-vertical-activity-updated", { detail: { businessId } }));

  return {
    id: data.id,
    from: "buyer",
    text: data.preview || "",
    topic: data.topic || data.product_name || "UrMall message",
    productName: data.product_name || "",
    mediaUrl: data.media_url || "",
    mediaType: data.media_type || "text",
    createdAt: data.created_at,
    ...messageActionFields(data),
  };
}

let buyerMessageChannelSequence = 0;

// Live INSERT feed for this buyer's marketplace messages; returns an unsubscribe
// function. options.onUpdate also hears edits and deletes for everyone.
export async function subscribeBuyerMarketplaceMessages(onMessage, options = {}) {
  const buyerId = await getCurrentUserId("Sign in to view your messages.");
  // Its own topic each time: the activity host and the Messages screen both
  // subscribe, and a shared topic made leaving Messages remove the host's
  // subscription too (supabase-js reuses a channel with the same topic).
  const channel = supabase
    .channel(`buyer-marketplace-messages-${buyerId}-${++buyerMessageChannelSequence}`)
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "marketplace_customer_messages", filter: `buyer_id=eq.${buyerId}` },
      (payload) => {
        invalidateCache("buyer-messages");
        if (payload.new?.sender_role === "seller") {
          markMarketplaceMessagesDelivered();
          announceBuyerMessages({ row: payload.new });
        }
        onMessage?.(payload.new);
      },
    );
  if (options.onUpdate) {
    channel.on(
      "postgres_changes",
      { event: "UPDATE", schema: "public", table: "marketplace_customer_messages", filter: `buyer_id=eq.${buyerId}` },
      (payload) => {
        invalidateCache("buyer-messages");
        options.onUpdate(payload.new);
      },
    );
  }
  channel.subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}

export async function fetchLinkedSeller(businessId) {
  const business = await readLinkedBusiness(supabase, businessId);
  return business ? mapBuyerProduct({ marketplace_businesses: business }).seller : null;
}

export async function fetchSellerCatalog(businessId) {
  if (!businessId) throw new Error("Choose a seller to view.");

  const data = await runProductListQuery({ businessId });
  return (data || []).map(mapBuyerProduct);
}

// Sellers can register up to 10 store locations (main store plus branches).
// Buyers use them to locate the nearest branch. Returns [] when the seller
// has no location rows so callers can fall back to the business row's pin.
export async function fetchSellerLocations(businessId) {
  if (!businessId) return [];

  const { data, error } = await supabase
    .from("marketplace_business_locations")
    .select("id,label,address,city,country,latitude,longitude,is_primary,position")
    .eq("business_id", businessId)
    .order("position", { ascending: true });

  if (error) return [];

  return (data || []).map((row) => ({
    id: row.id,
    label: row.label || (row.is_primary ? "Main store" : "Branch"),
    address: row.address || "",
    city: row.city || "",
    country: row.country || "",
    latitude: toOptionalNumber(row.latitude),
    longitude: toOptionalNumber(row.longitude),
    isPrimary: Boolean(row.is_primary),
  }));
}

function averageRating(reviews) {
  if (!reviews.length) return 0;
  return reviews.reduce((sum, review) => sum + Number(review.rating || 0), 0) / reviews.length;
}

export async function fetchBuyerReviews({ productId, businessId, reviewType }) {
  let query = supabase
    .from("marketplace_reviews")
    .select("id,buyer_name,product_name,rating,comment,review_type,created_at")
    .eq("review_type", reviewType)
    .order("created_at", { ascending: false });

  if (reviewType === "product") query = query.eq("product_id", productId);
  if (reviewType === "marketplace") query = query.eq("business_id", businessId);

  const { data, error } = await query;
  if (error) throw new Error(error.message);

  const reviews = data || [];
  return {
    rating: averageRating(reviews),
    reviewCount: reviews.length,
    reviews: reviews.map((review) => ({
      id: review.id,
      buyerName: review.buyer_name || "Buyer",
      productName: review.product_name || "",
      rating: Number(review.rating || 0),
      comment: review.comment || "",
      createdAt: review.created_at,
    })),
  };
}

export async function fetchMarketplaceReviewEligibility({ businessId, productId = null, reviewType = "marketplace" }) {
  if (!businessId) {
    return {
      eligible: false,
      orderId: null,
      reason: reviewType === "product"
        ? "Order this product and wait for the seller to respond before adding a review."
        : "Order from this store and wait for the seller to respond before adding a review.",
    };
  }

  const { data, error } = await supabase.rpc("get_marketplace_review_eligibility", {
    p_business_id: businessId,
    p_product_id: productId || null,
    p_review_type: reviewType,
  });

  if (error) throw new Error(error.message || "Unable to verify review access.");

  const result = Array.isArray(data) ? data[0] : data;
  return {
    eligible: Boolean(result?.eligible),
    orderId: result?.order_id || null,
    reason: result?.reason || "Complete a verified order before adding a review.",
  };
}

export async function submitProductReview(product, rating, comment) {
  await getCurrentUserId("Sign in to review this product.");
  if (!product?.id || !product?.businessId) throw new Error("Choose a valid product.");

  const { error } = await supabase.rpc("submit_verified_marketplace_review", {
    p_business_id: product.businessId,
    p_rating: Number(rating || 0),
    p_comment: String(comment || "").trim(),
    p_product_id: product.id,
    p_product_name: product.name || "",
    p_review_type: "product",
  });

  if (error) throw new Error(error.message);
  window.dispatchEvent(new CustomEvent("marketplace-vertical-activity-updated", { detail: { businessId: product.businessId } }));
}

export async function submitMarketplaceReview(seller, rating, comment) {
  await getCurrentUserId("Sign in to review this UrMall seller.");
  if (!seller?.id) throw new Error("Choose a valid seller.");

  const { error } = await supabase.rpc("submit_verified_marketplace_review", {
    p_business_id: seller.id,
    p_rating: Number(rating || 0),
    p_comment: String(comment || "").trim(),
    p_product_id: null,
    p_product_name: seller.name || "UrMall",
    p_review_type: "marketplace",
  });

  if (error) throw new Error(error.message);
  window.dispatchEvent(new CustomEvent("marketplace-vertical-activity-updated", { detail: { businessId: seller.id } }));
}
