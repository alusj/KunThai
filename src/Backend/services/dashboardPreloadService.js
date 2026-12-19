import { getActiveCountryProfile } from "../../data/globalCountryProfiles";
import { SMALL_COPY_WIDTH } from "../lib/smallImageCopyModel.js";

// Photos loaded ahead for a screen not yet opened, as small copies only
// (~70 KB each): the first posts' photos and their authors' pictures, the
// first UrMall products and the first Sponsored slide. About 2 MB the first
// time, nothing after that (kept a year by the phone). Not on a slow or
// data-saving connection (App.jsx canPreloadMainPages) or with Explore's
// data saver on.
const FEED_PHOTOS_AHEAD = 8;
const FEED_AUTHOR_PICTURES_AHEAD = 6;
const PRODUCT_PHOTOS_AHEAD = 12;
const SPONSORED_PHOTOS_AHEAD = 3;
const PEOPLE_PHOTOS_AHEAD = 6;

const preloadedScopes = new Set();
const preloadPromises = new Map();

const MARKETPLACE_DEFAULT_FILTERS = {
  search: "",
  category: "all",
  location: "",
  delivery: "all",
  sort: "nearby",
  minPrice: "",
  maxPrice: "",
};

async function photosAheadAllowed() {
  try {
    const { readExploreSettings } = await import("./explore/preferencesService");
    return !readExploreSettings()?.video?.reduceData;
  } catch {
    return true;
  }
}

async function keepPhotosAheadOf(groups) {
  if (!(await photosAheadAllowed())) return;
  const { keepPhotosAhead } = await import("../lib/imageMemory");
  groups.forEach(({ urls, limit }) => keepPhotosAhead(urls, SMALL_COPY_WIDTH, { limit }));
}

function mergeFreshPosts(freshPosts, storedPosts) {
  const merged = new Map();
  [...freshPosts, ...storedPosts].forEach((post) => {
    if (post?.id && !merged.has(post.id)) merged.set(post.id, post);
  });
  return Array.from(merged.values());
}

async function preloadExploreDashboard() {
  const [{ fetchRecommendedExplorePosts }, { readStoredPosts, writeStoredPosts }] = await Promise.all([
    import("./explore/recommendationService"),
    import("./explore/cacheService"),
  ]);
  const freshPosts = await fetchRecommendedExplorePosts("feed", { limit: 24, offset: 0 });
  const posts = freshPosts.length ? mergeFreshPosts(freshPosts, readStoredPosts("feed")) : readStoredPosts("feed");
  if (freshPosts.length) writeStoredPosts("feed", posts);
  await keepPhotosAheadOf([
    { urls: posts.map((post) => post?.image_url), limit: FEED_PHOTOS_AHEAD },
    { urls: posts.map((post) => post?.author_avatar_url), limit: FEED_AUTHOR_PICTURES_AHEAD },
  ]);
}

async function preloadMarketplaceDashboard() {
  const [{ fetchBuyerMarketplaceProducts, fetchPromotedMarketplaceProducts }, { browseCatalogKey, writeBrowseCatalogSnapshot }] = await Promise.all([
    import("./marketplace/buyerMarketplaceService"),
    import("./marketplace/browseCatalogCache"),
  ]);
  const [catalog, promoted] = await Promise.all([
    fetchBuyerMarketplaceProducts(MARKETPLACE_DEFAULT_FILTERS),
    fetchPromotedMarketplaceProducts(60),
  ]);
  // The same key Browse reads (with the market), so UrMall's first visit
  // paints this catalogue instead of its loading cards.
  writeBrowseCatalogSnapshot(browseCatalogKey(MARKETPLACE_DEFAULT_FILTERS, getActiveCountryProfile().iso2), catalog);
  const people = await preloadPeopleLists().catch(() => ({ listings: [], providers: [] }));
  await keepPhotosAheadOf([
    { urls: (promoted || []).map((product) => product?.imageUrl), limit: SPONSORED_PHOTOS_AHEAD },
    { urls: (catalog?.newProducts || []).map((product) => product?.imageUrl), limit: PRODUCT_PHOTOS_AHEAD },
    { urls: people.listings.map((listing) => listing?.imageUrl), limit: PEOPLE_PHOTOS_AHEAD },
  ]);
}

// "From people" items and "Services near you", kept the way the screens keep
// them (peopleListCache.js), so they appear with the products on the first
// visit instead of a moment after.
async function preloadPeopleLists() {
  const [
    { fetchPeopleListings, fetchServicesNear },
    { keepPeopleList, peopleListKey },
    { readCachedBuyerLocation },
  ] = await Promise.all([
    import("./marketplace/peopleMarketService"),
    import("./marketplace/peopleListCache.js"),
    import("../utils/buyerLocationContext"),
  ]);
  const market = getActiveCountryProfile().iso2;
  const place = readCachedBuyerLocation();
  const [listings, providers] = await Promise.all([
    fetchPeopleListings({}).catch(() => null),
    place ? fetchServicesNear({ latitude: place.latitude, longitude: place.longitude }).catch(() => []) : Promise.resolve([]),
  ]);
  if (listings) keepPeopleList(peopleListKey("people", market, "", ""), listings);
  if (place && providers.length) keepPeopleList(peopleListKey("services", market, ""), providers, { place });
  return { listings: listings || [], providers };
}

async function preloadTransportDashboard(userId) {
  const [
    { fetchTransportFleets },
    { fetchActiveTripCount, fetchSavedOperatorCount },
    { writeTransportDashboardSnapshot },
  ] = await Promise.all([
    import("../../components/services/transportFleetService"),
    import("../../components/services/passengerTransportService"),
    import("../../components/services/transportDashboardCacheService"),
  ]);
  const [fleets, activeTripsCount, savedOperatorsCount] = await Promise.all([
    fetchTransportFleets({ mode: "topRated", fleetType: null, includeOffline: false }),
    fetchActiveTripCount(),
    fetchSavedOperatorCount(),
  ]);
  const countryIso = getActiveCountryProfile().iso2 || "";
  writeTransportDashboardSnapshot(
    { userId, countryIso },
    {
      summary: {
        topRatedCount: fleets.length,
        activeTripsCount,
        savedOperatorsCount,
      },
      operators: fleets.slice(0, 6),
    },
  );
}

/**
 * Warm the safe, read-only first-screen data for one inactive main dashboard.
 * This never mounts the screen, opens subscriptions, or requests GPS.
 */
export function preloadMainDashboardData(page, { userId = "" } = {}) {
  const scopeKey = `${page}:${userId || "guest"}`;
  if (preloadedScopes.has(scopeKey)) return Promise.resolve();
  if (preloadPromises.has(scopeKey)) return preloadPromises.get(scopeKey);

  const task = (async () => {
    if (page === "explore") await preloadExploreDashboard();
    if (page === "marketplace") await preloadMarketplaceDashboard();
    if (page === "transport") await preloadTransportDashboard(userId);
    preloadedScopes.add(scopeKey);
  })().finally(() => preloadPromises.delete(scopeKey));

  preloadPromises.set(scopeKey, task);
  return task;
}
