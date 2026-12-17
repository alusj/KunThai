// src/components/Marketplace/Browse/Browse.jsx

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Globe, Search, Store, X } from "lucide-react";
import {
  addBuyerCartItem,
  createBuyerProductOrder,
  fetchBuyerDiscoveryOptions,
  fetchBuyerMarketplaceProducts,
  fetchBuyerProductDetail,
  fetchSavedBuyerProductIds,
  fetchSavedBuyerSellerIds,
  sendBuyerMarketplaceMessage,
  subscribeBuyerMarketplaceProducts,
  toggleSavedBuyerProduct,
  toggleSavedBuyerSeller,
} from "../../../Backend/services/marketplace/buyerMarketplaceService";
import { guardGuestAction } from "../../../Backend/services/guestModeService";
import { getActiveCountryProfile } from "../../../data/globalCountryProfiles";
import { readBrowseCatalogSnapshot, writeBrowseCatalogSnapshot } from "../../../Backend/services/marketplace/browseCatalogCache";
import { showToast } from "../../../Backend/services/toastService";
import { useI18n } from "../../../i18n";
import { consumeSellerAreaViewReturn } from "../../../Backend/services/marketplace/navigationHandoffService";
import { useSilentRefresh } from "../../../Backend/hooks/useSilentRefresh";
import { openPublicCodeResult } from "../../../Backend/services/publicCodeService";
import PullToRefresh from "../../shared/PullToRefresh";
import PublicCodeResultCard from "../../shared/PublicCodeResultCard";
import { usePublicCodeLookup } from "../../../Backend/hooks/usePublicCodeLookup";
import { rankSimilarMarketplaceProducts } from "../../../Backend/services/marketplace/marketplaceDiscovery";
import { BUYER_ADDRESS_SELECTED_EVENT } from "../shared/buyerAddressPreferences";
import { KAI_ORDER_EVENT } from "../../../Backend/services/ai/aiEntityNavigation";

import BuyerDiscoveryBar from "./BuyerDiscoveryBar";
import PromotedAdsCarousel from "./PromotedAdsCarousel";
import ProductDetailDrawer from "./ProductDetailDrawer";
import SellerProfileDrawer from "./SellerProfileDrawer";

/* =========================
   Child tab screens
========================= */
import New from "./tabs/New";
import Discounted from "./tabs/Discounted";
import HighDemand from "./tabs/HighDemand";
import TopRated from "./tabs/TopRated";
import { uiText as translateUi } from "../../../i18n/index.js";
import { inlineErrorMessage, shortErrorToast } from "../../../Backend/services/friendlyErrorService";
import GrowLocalShareCard from "../../shared/GrowLocalShareCard";

const DEFAULT_FILTERS = {
  search: "",
  category: "all",
  location: "",
  delivery: "all",
  sort: "nearby",
  minPrice: "",
  maxPrice: "",
};

const RECENT_PRODUCTS_KEY = "marketplace-recent-products";
const DEFAULT_OPTIONS = { categories: [], locations: [] };
const DEFAULT_CATALOG = {
  newProducts: [],
  discountedProducts: [],
  highDemandProducts: [],
  topRatedProducts: [],
};
const BROWSE_CATALOG_MEMORY = new Map();
const BROWSE_MEMORY = {
  filters: DEFAULT_FILTERS,
  queryFilters: DEFAULT_FILTERS,
  options: DEFAULT_OPTIONS,
  catalog: DEFAULT_CATALOG,
  savedIds: new Set(),
  savedSellerIds: new Set(),
};

function cloneFilters(filters) {
  return { ...DEFAULT_FILTERS, ...(filters || {}) };
}

function cloneSet(value) {
  return new Set(value instanceof Set ? Array.from(value) : Array.isArray(value) ? value : []);
}

function normalizeCatalog(catalog) {
  return { ...DEFAULT_CATALOG, ...(catalog || {}) };
}

function catalogHasProducts(catalog) {
  return Object.values(catalog || {}).some((items) => Array.isArray(items) && items.length > 0);
}

function buildCatalogKey(filters) {
  // The market is part of the key: after a country change the saved
  // catalogue of the previous country must not paint.
  const normalized = { ...cloneFilters(filters), market: getActiveCountryProfile().iso2 };
  return JSON.stringify(
    Object.keys(normalized)
      .sort()
      .reduce((result, key) => {
        result[key] = normalized[key];
        return result;
      }, {}),
  );
}

// A full product (with its seller), not an id-only reference from a
// notification or link: only those can be shown again from recent views.
function isFullProduct(product) {
  return Boolean(product?.id && product.seller && product.name);
}

function rememberRecentProduct(product) {
  if (!isFullProduct(product)) return;
  try {
    const current = JSON.parse(localStorage.getItem(RECENT_PRODUCTS_KEY) || "[]");
    const next = [
      product,
      ...current.filter((item) => item.id !== product.id && isFullProduct(item)),
    ].slice(0, 12);
    localStorage.setItem(RECENT_PRODUCTS_KEY, JSON.stringify(next));
  } catch {
    // Recent views are a convenience only.
  }
}

export default function Browse({ activeTab = "new", onProductModeChange, onCloseSearch, searchOpen = false, supplementalContent = null, priorityCategory = null, onClearPriority }) {
  const { t } = useI18n();
  const initialQueryFilters = cloneFilters(BROWSE_MEMORY.queryFilters);
  const initialCatalogKey = buildCatalogKey(initialQueryFilters);
  const initialMemoryCatalog = BROWSE_CATALOG_MEMORY.get(initialCatalogKey)?.catalog || BROWSE_MEMORY.catalog;
  // In-memory cache first (survives tab switches); on a cold reload it is empty,
  // so fall back to the persisted snapshot for instant paint.
  const initialCatalog = normalizeCatalog(
    catalogHasProducts(initialMemoryCatalog) ? initialMemoryCatalog : (readBrowseCatalogSnapshot(initialCatalogKey) || initialMemoryCatalog),
  );
  const [filters, setFilters] = useState(() => cloneFilters(BROWSE_MEMORY.filters));
  const [queryFilters, setQueryFilters] = useState(() => initialQueryFilters);
  const [options, setOptions] = useState(() => ({ ...DEFAULT_OPTIONS, ...BROWSE_MEMORY.options }));
  const [catalog, setCatalog] = useState(() => initialCatalog);
  const [loading, setLoading] = useState(() => !catalogHasProducts(initialCatalog));
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [savedIds, setSavedIds] = useState(() => cloneSet(BROWSE_MEMORY.savedIds));
  const [savedSellerIds, setSavedSellerIds] = useState(() => cloneSet(BROWSE_MEMORY.savedSellerIds));
  const [selectedProduct, setSelectedProduct] = useState(null);
  const [selectedSeller, setSelectedSeller] = useState(null);
  const [detailOpen, setDetailOpen] = useState(false);
  // KAI's guided order, waiting for its product to open ({ key, productId, order }).
  const [kaiOrder, setKaiOrder] = useState(null);
  const [sellerOpen, setSellerOpen] = useState(false);
  const noticeTimerRef = useRef(null);
  const catalogRef = useRef(catalog);
  const loadProductsRef = useRef(null);
  const codeLookup = usePublicCodeLookup(filters.search);
  const relatedProducts = useMemo(
    () => rankSimilarMarketplaceProducts(selectedProduct, catalog.newProducts, 8),
    [catalog.newProducts, selectedProduct],
  );

  useSilentRefresh(() => loadProductsRef.current?.(), { intervalMs: 60000 });

  function openCodeResult(result) {
    if (result.kind === "urmall") {
      setDetailOpen(false);
      setSelectedSeller({ id: result.businessId, name: result.title, logoUrl: result.avatarUrl, city: result.subtitle });
      setSellerOpen(true);
      return;
    }
    openPublicCodeResult(result);
  }

  useEffect(() => {
    const sellerReturn = consumeSellerAreaViewReturn();
    if (!sellerReturn) return;
    setSelectedSeller(sellerReturn);
    setSellerOpen(true);
  }, []);

  useEffect(() => {
    BROWSE_MEMORY.filters = cloneFilters(filters);
  }, [filters]);

  // Closing the header search hides the discovery bar, so drop its filters or
  // the grid would stay silently filtered with no visible controls.
  const prevSearchOpenRef = useRef(searchOpen);
  useEffect(() => {
    if (prevSearchOpenRef.current && !searchOpen) {
      setFilters(cloneFilters(DEFAULT_FILTERS));
    }
    prevSearchOpenRef.current = searchOpen;
  }, [searchOpen]);

  useEffect(() => {
    BROWSE_MEMORY.queryFilters = cloneFilters(queryFilters);
  }, [queryFilters]);

  useEffect(() => {
    catalogRef.current = catalog;
    BROWSE_MEMORY.catalog = normalizeCatalog(catalog);
  }, [catalog]);

  useEffect(() => {
    BROWSE_MEMORY.options = { ...DEFAULT_OPTIONS, ...options };
  }, [options]);

  useEffect(() => {
    BROWSE_MEMORY.savedIds = cloneSet(savedIds);
  }, [savedIds]);

  useEffect(() => {
    BROWSE_MEMORY.savedSellerIds = cloneSet(savedSellerIds);
  }, [savedSellerIds]);

  const showNotice = useCallback((message, tone = "success") => {
    showToast(message, tone);
    setNotice(message);
    window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(""), 2500);
  }, []);

  const openProduct = useCallback(async (product) => {
    // An id-only product (e.g. "View product" on a notification) opens once
    // its details load; a full one opens at once and refreshes behind.
    const full = isFullProduct(product);
    if (full) {
      setSelectedProduct(product);
      setDetailOpen(true);
      rememberRecentProduct(product);
    }

    try {
      const detail = await fetchBuyerProductDetail(product.id);
      setSelectedProduct(detail);
      if (!full) setDetailOpen(true);
      rememberRecentProduct(detail);
    } catch (err) {
      showNotice(shortErrorToast(err, "Couldn't open product"), "danger");
    }
  }, [showNotice, t]);

  // Sponsored slider taps: retail products open the product drawer; promoted
  // meals / properties open their vertical detail via the shared event that the
  // mounted VerticalMarketplace listens for.
  const openPromotedAd = useCallback((ad) => {
    if (ad?.listingType === "meal" || ad?.listingType === "property") {
      const type = ad.listingType === "meal" ? "restaurant" : "property";
      window.dispatchEvent(new CustomEvent("marketplace-open-vertical", { detail: { type, item: ad.item } }));
      return;
    }
    openProduct(ad);
  }, [openProduct]);

  useEffect(() => {
    onProductModeChange?.(detailOpen || sellerOpen);

    return () => {
      onProductModeChange?.(false);
    };
  }, [detailOpen, sellerOpen, onProductModeChange]);

  useEffect(() => {
    return () => window.clearTimeout(noticeTimerRef.current);
  }, []);

  useEffect(() => {
    function handleCloseBuyerSurfaces() {
      setDetailOpen(false);
      setSellerOpen(false);
    }

    window.addEventListener("marketplace-close-buyer-surfaces", handleCloseBuyerSurfaces);
    return () => window.removeEventListener("marketplace-close-buyer-surfaces", handleCloseBuyerSurfaces);
  }, []);

  useEffect(() => {
    let alive = true;

    async function loadProducts() {
      const cacheKey = buildCatalogKey(queryFilters);
      const cachedCatalog = normalizeCatalog(BROWSE_CATALOG_MEMORY.get(cacheKey)?.catalog);
      const hasCachedCatalog = catalogHasProducts(cachedCatalog);
      const hasExistingCatalog = hasCachedCatalog || catalogHasProducts(catalogRef.current);

      if (hasCachedCatalog) {
        setCatalog(cachedCatalog);
      }

      if (hasExistingCatalog) {
        setLoading(false);
      } else {
        setLoading(true);
      }

      setError("");

      try {
        const products = normalizeCatalog(await fetchBuyerMarketplaceProducts(queryFilters));
        BROWSE_CATALOG_MEMORY.set(cacheKey, { catalog: products, savedAt: Date.now() });
        writeBrowseCatalogSnapshot(cacheKey, products);
        if (alive) setCatalog(products);
      } catch (err) {
        if (alive) setError(hasExistingCatalog ? "" : inlineErrorMessage(err, t("urmall.browse.loadProductsFailed")));
      } finally {
        if (alive) {
          setLoading(false);
        }
      }
    }

    loadProductsRef.current = loadProducts;
    loadProducts();
    let refreshTimer;
    const refreshSilently = () => {
      window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(loadProducts, 120);
    };
    const unsubscribe = subscribeBuyerMarketplaceProducts(refreshSilently);
    const refreshRetention = () => {
      BROWSE_CATALOG_MEMORY.clear();
      BROWSE_MEMORY.catalog = DEFAULT_CATALOG;
      refreshSilently();
    };
    window.addEventListener("marketplace-products-updated", refreshSilently);
    window.addEventListener("kunthai-urmall-retention-updated", refreshRetention);
    window.addEventListener(BUYER_ADDRESS_SELECTED_EVENT, refreshSilently);
    window.addEventListener("focus", refreshSilently);

    return () => {
      alive = false;
      window.clearTimeout(refreshTimer);
      unsubscribe?.();
      window.removeEventListener("marketplace-products-updated", refreshSilently);
      window.removeEventListener("kunthai-urmall-retention-updated", refreshRetention);
      window.removeEventListener(BUYER_ADDRESS_SELECTED_EVENT, refreshSilently);
      window.removeEventListener("focus", refreshSilently);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryFilters]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQueryFilters(filters);
    }, filters.search ? 320 : 0);

    return () => window.clearTimeout(timer);
  }, [filters]);

  useEffect(() => {
    let alive = true;

    async function loadOptions() {
      try {
        const [discoveryOptions, saved, savedStores] = await Promise.all([
          fetchBuyerDiscoveryOptions(),
          fetchSavedBuyerProductIds().catch(() => new Set()),
          fetchSavedBuyerSellerIds().catch(() => new Set()),
        ]);
        if (alive) {
          setOptions(discoveryOptions);
          setSavedIds(saved);
          setSavedSellerIds(savedStores);
        }
      } catch {
        if (alive) {
          setOptions((current) =>
            current.categories.length || current.locations.length ? current : DEFAULT_OPTIONS,
          );
        }
      }
    }

    loadOptions();

    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    function handleExternalProductOpen(event) {
      const product = event.detail?.product;
      if (!product) return;
      // Lets a sender that switched to UrMall first (e.g. KAI) know the
      // open landed, so it can stop re-sending.
      if (event.detail) event.detail.handled = true;
      setSellerOpen(false);
      openProduct(product);
    }

    window.addEventListener("marketplace-open-product", handleExternalProductOpen);
    return () => window.removeEventListener("marketplace-open-product", handleExternalProductOpen);
  }, [openProduct]);

  // KAI's guided order: the product opens, then its order form opens filled
  // in with the buyer's answers (see ProductDetailDrawer). Nothing is sent.
  useEffect(() => {
    function handleKaiOrder(event) {
      const { product, order } = event.detail || {};
      if (!product?.id || !order || product.isVertical) return;
      event.detail.handled = true;
      setSellerOpen(false);
      setKaiOrder({ key: `${product.id}-${Date.now()}`, productId: product.id, order });
      openProduct(product);
    }

    window.addEventListener(KAI_ORDER_EVENT, handleKaiOrder);
    return () => window.removeEventListener(KAI_ORDER_EVENT, handleKaiOrder);
  }, [openProduct]);

  useEffect(() => {
    function handleExternalSellerOpen(event) {
      const seller = event.detail?.seller;
      if (!seller?.id) return;
      if (event.detail) event.detail.handled = true;
      setDetailOpen(false);
      setSelectedSeller(seller);
      setSellerOpen(true);
    }

    window.addEventListener("marketplace-open-seller", handleExternalSellerOpen);
    return () => window.removeEventListener("marketplace-open-seller", handleExternalSellerOpen);
  }, []);

  // The header search overlay dispatches a chosen text/category query here; the
  // grid then shows the filtered, relevance-ranked results.
  useEffect(() => {
    function handleApplySearch(event) {
      const detail = event.detail || {};
      setDetailOpen(false);
      setSellerOpen(false);
      setFilters({ ...DEFAULT_FILTERS, search: detail.search || "", category: detail.category || "all" });
    }

    window.addEventListener("marketplace-apply-search", handleApplySearch);
    return () => window.removeEventListener("marketplace-apply-search", handleApplySearch);
  }, []);

  useEffect(() => {
    let alive = true;

    async function openProductFromHash() {
      const match = String(window.location.hash || "").match(/marketplace-product-([^/?#]+)/i);
      if (!match) return;

      try {
        const detail = await fetchBuyerProductDetail(decodeURIComponent(match[1]));
        if (!alive) return;
        setSellerOpen(false);
        setSelectedProduct(detail);
        setDetailOpen(true);
        rememberRecentProduct(detail);
      } catch (err) {
        showNotice(shortErrorToast(err, "Couldn't open product"), "danger");
      }
    }

    openProductFromHash();
    window.addEventListener("hashchange", openProductFromHash);
    return () => {
      alive = false;
      window.removeEventListener("hashchange", openProductFromHash);
    };
  }, [showNotice, t]);

  async function addToCart(product) {
    if (guardGuestAction("add", "product to the cart")) return;
    try {
      const result = await addBuyerCartItem(product);
      showNotice(result?.status === "alreadyInCart" ? "Already in your cart" : t("urmall.browse.addedToCart"));
    } catch (err) {
      showNotice(shortErrorToast(err, "Couldn't add to cart"), "danger");
    }
  }

  async function orderProduct(product, orderInput) {
    if (guardGuestAction("order", "product")) return;
    try {
      await createBuyerProductOrder(product, orderInput);
      showNotice("Order sent to seller");
    } catch (err) {
      showNotice(shortErrorToast(err, t("urmall.browse.orderFailed")), "danger");
      throw err;
    }
  }

  async function toggleSaved(product) {
    if (guardGuestAction("save", "product")) return;
    const currentlySaved = savedIds.has(product.id);
    setSavedIds((current) => {
      const next = new Set(current);
      if (currentlySaved) next.delete(product.id);
      else next.add(product.id);
      return next;
    });

    try {
      await toggleSavedBuyerProduct(product.id, currentlySaved);
      showNotice(currentlySaved ? "Removed from saved" : "Product saved for later");
    } catch (err) {
      setSavedIds((current) => {
        const next = new Set(current);
        if (currentlySaved) next.add(product.id);
        else next.delete(product.id);
        return next;
      });
      showNotice(shortErrorToast(err, "Saved list not updated"), "danger");
    }
  }

  async function toggleSavedSeller(seller) {
    if (guardGuestAction("save", "store")) return;
    if (!seller?.id) {
      showNotice("Store can't be saved yet", "danger");
      return;
    }
    const currentlySaved = savedSellerIds.has(seller.id);
    setSavedSellerIds((current) => {
      const next = new Set(current);
      if (currentlySaved) next.delete(seller.id);
      else next.add(seller.id);
      return next;
    });

    try {
      await toggleSavedBuyerSeller(seller.id, currentlySaved);
      showNotice(currentlySaved ? "Removed from favorites" : t("urmall.browse.storeFavorited"));
    } catch (err) {
      setSavedSellerIds((current) => {
        const next = new Set(current);
        if (currentlySaved) next.add(seller.id);
        else next.delete(seller.id);
        return next;
      });
      showNotice(shortErrorToast(err, "Favorites not updated"), "danger");
    }
  }

  async function messageSeller(product, options = {}) {
    if (guardGuestAction("message", "seller")) return;
    try {
      await sendBuyerMarketplaceMessage({
        seller: product.seller,
        product,
        topic: product.name,
        message: options.message || t("urmall.browse.messageGreeting", { name: product.name }),
        messageType: options.messageType || (product.allowNegotiation ? "negotiation" : "question"),
      });
      showNotice("Message sent to seller");
    } catch (err) {
      showNotice(shortErrorToast(err, t("urmall.browse.messageFailed")), "danger");
      throw err;
    }
  }

  const tabProps = {
    loading,
    error,
    savedIds,
    onProductSelect: openProduct,
    onAddToCart: addToCart,
    onToggleSaved: toggleSaved,
    supplementalContent,
    priorityCategory,
  };
  const PRIORITY_LABEL_KEYS = {
    retail: "urmall.search.filterRetail",
    vendor: "urmall.search.filterVendor",
    restaurant: "urmall.search.filterRestaurant",
    property: "urmall.search.filterProperty",
    hotel: "urmall.search.filterHotel",
  };
  return (
    <div className="space-y-4">
      {searchOpen ? (
        <div className="sticky top-0 z-40 -mt-4 bg-gray-50/95 pb-3 pt-[calc(env(safe-area-inset-top)+0.75rem)] backdrop-blur">
          <div className="mb-2 flex items-center gap-2">
            <button
              type="button"
              onClick={() => onCloseSearch?.()}
              aria-label={t("urmall.header.closeSearch")}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-700 shadow-sm"
            >
              <ArrowLeft size={18} />
            </button>
            <p className="text-sm font-black text-gray-950">{t("urmall.header.searchProducts")}</p>
          </div>
          <BuyerDiscoveryBar
            filters={filters}
            setFilters={setFilters}
            categories={options.categories}
            locations={options.locations}
            products={catalog.newProducts}
            onProductSelect={openProduct}
            onStoreSelect={(seller) => {
              setDetailOpen(false);
              setSelectedSeller(seller);
              setSellerOpen(true);
            }}
            onClear={() => setFilters(DEFAULT_FILTERS)}
            autoFocus
          />
        </div>
      ) : null}

      <PullToRefresh className="space-y-4" onRefresh={() => loadProductsRef.current?.()} disabled={detailOpen || sellerOpen}>
      {/* The advert slider stays in the flow; the search/filter card now drops
          from the header search icon as an attached popover (below). */}
      <PromotedAdsCarousel onProductSelect={openPromotedAd} />

      {priorityCategory ? (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3">
          <p className="flex min-w-0 items-center gap-2 text-sm font-black text-emerald-800">
            <Search size={16} className="shrink-0 text-emerald-700" />
            <span className="min-w-0 truncate">
              {t("urmall.browse.showingCategory", { category: t(PRIORITY_LABEL_KEYS[priorityCategory] || "urmall.search.filterAll") })}
            </span>
          </p>
          <button
            type="button"
            onClick={() => onClearPriority?.()}
            className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-black text-white"
          >
            <ArrowLeft size={14} /> {t("urmall.browse.showAll")}
          </button>
        </div>
      ) : null}

      <MarketCoverageBanner
        catalog={catalog}
        visible={!filters.search && filters.category === "all" && !priorityCategory}
      />

      {notice && (
        <div className="rounded-lg border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm font-black text-emerald-800">
          {translateUi(notice)}
        </div>
      )}

      {filters.search || filters.category !== "all" ? (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 bg-white px-4 py-3">
          <p className="flex min-w-0 items-center gap-2 text-sm font-black text-gray-900">
            <Search size={16} className="shrink-0 text-emerald-700" />
            <span className="min-w-0 truncate">
              {filters.search
                ? t("urmall.browse.resultsFor", { query: filters.search })
                : t("urmall.browse.resultsInCategory", { category: String(filters.category).replace(/^vertical:/, "") })}
            </span>
          </p>
          <button
            type="button"
            onClick={() => setFilters(DEFAULT_FILTERS)}
            className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg bg-gray-950 px-3 text-xs font-black text-white"
          >
            <X size={14} /> {t("urmall.browse.clear")}
          </button>
        </div>
      ) : null}

      {codeLookup.kind ? (
        <PublicCodeResultCard lookup={codeLookup} surface="urmall" onOpen={openCodeResult} />
      ) : null}

      {/* =========================
          Browse content
      ========================= */}
      {activeTab === "new" && <New products={catalog.newProducts} {...tabProps} />}
      {activeTab === "discounted" && (
        <Discounted products={catalog.discountedProducts} {...tabProps} />
      )}
      {activeTab === "high-demand" && (
        <HighDemand products={catalog.highDemandProducts} {...tabProps} />
      )}
      {activeTab === "top-rated" && <TopRated products={catalog.topRatedProducts} {...tabProps} />}
      </PullToRefresh>

      <ProductDetailDrawer
        product={selectedProduct}
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        onAddToCart={addToCart}
        onOrderProduct={orderProduct}
        onToggleSaved={toggleSaved}
        onMessageSeller={messageSeller}
        onOpenSeller={(seller) => {
          setSelectedSeller(seller);
          setSellerOpen(true);
        }}
        onNotice={showNotice}
        saved={selectedProduct ? savedIds.has(selectedProduct.id) : false}
        relatedProducts={relatedProducts}
        relatedSavedIds={savedIds}
        onRelatedProductSelect={openProduct}
        kaiOrder={kaiOrder}
        onKaiOrderUsed={() => setKaiOrder(null)}
      />

      <SellerProfileDrawer
        seller={selectedSeller}
        open={sellerOpen}
        onClose={() => setSellerOpen(false)}
        onProductSelect={(product) => {
          setSellerOpen(false);
          openProduct(product);
        }}
        onAddToCart={addToCart}
        onToggleSaved={toggleSaved}
        onToggleSavedSeller={toggleSavedSeller}
        onNotice={showNotice}
        savedIds={savedIds}
        sellerSaved={selectedSeller ? savedSellerIds.has(selectedSeller.id) : false}
      />

    </div>
  );
}

// Explains what the buyer sees when their country has no UrMall sellers yet:
// products from neighbouring countries (currency and delivery may differ), or
// nothing at all.
function MarketCoverageBanner({ catalog, visible }) {
  const { t } = useI18n();
  const scope = catalog?.countryScope;
  if (!visible || !["nearby", "no-country-data", "empty"].includes(scope)) return null;

  const country = catalog.country?.name || getActiveCountryProfile().name;
  if (scope === "nearby") {
    const countries = (catalog.fallbackCountries || []).map((profile) => profile?.name).filter(Boolean).slice(0, 3).join(", ");
    return (
      <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-950">
        <Globe size={18} className="mt-0.5 shrink-0 text-amber-700" />
        <div className="min-w-0">
          <p className="text-sm font-black">{t("urmall.browse.marketNearbyTitle", { country })}</p>
          <p className="mt-0.5 text-xs font-semibold leading-5 text-amber-900">{t("urmall.browse.marketNearbyBody", { countries })}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-3">
      <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-950">
        <Store size={18} className="mt-0.5 shrink-0 text-emerald-700" />
        <div className="min-w-0">
          <p className="text-sm font-black">{t("urmall.browse.marketNewTitle", { country })}</p>
          <p className="mt-0.5 text-xs font-semibold leading-5 text-emerald-900">{t("urmall.browse.marketNewBody")}</p>
        </div>
      </div>
      {/* No sellers here yet: invite people, earn credits. */}
      <GrowLocalShareCard service="urmall" country={country} />
    </div>
  );
}
