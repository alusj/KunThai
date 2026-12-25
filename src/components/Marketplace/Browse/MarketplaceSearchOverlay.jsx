import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BadgeCheck, Building2, Camera, ChevronDown, Clock, Hotel, Package, Search, Sparkles, Store, Tag, UtensilsCrossed, X } from "lucide-react";

import {
  fetchBuyerDiscoveryOptions,
  fetchBuyerMarketplaceProducts,
  searchMarketplaceStores,
} from "../../../Backend/services/marketplace/buyerMarketplaceService";
import { fetchMarketplaceVerticalDiscovery } from "../../../Backend/services/marketplace/marketplaceVerticalService";
import { MIN_QUERY_LENGTH, normalizeSearchQuery } from "../../../Backend/services/marketplace/productSearch";
import { rankMarketplaceSearch } from "../../../Backend/services/marketplace/verticalSearch";
import { resizedImageUrl } from "../../../Backend/lib/imageProxy";
import {
  addRecentMarketplaceSearch,
  clearRecentMarketplaceSearches,
  getRecentMarketplaceSearches,
} from "../../../Backend/services/marketplace/recentSearchesService";
import { detectPublicCodeKind, openPublicCodeResult } from "../../../Backend/services/publicCodeService";
import { usePublicCodeLookup } from "../../../Backend/hooks/usePublicCodeLookup";
import PublicCodeResultCard from "../../shared/PublicCodeResultCard";
import PhotoSearchPanel from "./PhotoSearchPanel";
import { openPeopleScreen } from "../people/peopleEvents";
import { openProductRequest } from "../requests/productRequestEvents";
import { openExploreResult } from "../../../Backend/services/ai/aiEntityNavigation";
import { useBackToClose } from "../../../Backend/hooks/useBrowserBack";
import { useI18n } from "../../../i18n";
import { useAiAvailability } from "../../../Backend/hooks/useAiTask";
import { openAiChat } from "../../../Backend/services/ai/aiSurfaceService";
import { isNaturalLanguageQuery } from "../../../Backend/services/ai/exploreAiModels";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../i18n/index.js";
import Photo from "../../shared/Photo";

const EMPTY_VERTICAL = { restaurants: [], hotels: [], properties: [] };
// Typing pauses this long before the server-side store/product lookups run, so
// a fast typist sends one request instead of one per keystroke.
const REMOTE_SEARCH_DELAY_MS = 260;
const STORE_KIND_META = {
  restaurant: { icon: UtensilsCrossed, labelKey: "urmall.biz.header.bizKindRestaurant" },
  hotel: { icon: Hotel, labelKey: "urmall.biz.header.bizKindHotel" },
  property_agent: { icon: Building2, labelKey: "urmall.biz.header.bizKindRealEstate" },
  property: { icon: Building2, labelKey: "urmall.biz.header.bizKindRealEstate" },
  retail: { icon: Store, labelKey: "urmall.biz.header.bizKindRetail" },
};

function storeKindMeta(kind) {
  return STORE_KIND_META[String(kind || "retail").toLowerCase()] || STORE_KIND_META.retail;
}

// Stores found on the server (name, UrMall ID or owner's name) lead; stores
// only seen through loaded listings follow. One row per business id, with the
// server's fields (owner match, listing count) kept over the local copy.
function mergeStores(remote = [], local = []) {
  const byId = new Map();
  local.forEach((store) => {
    if (store?.id) byId.set(store.id, store);
  });
  remote.forEach((store) => {
    if (store?.id) byId.set(store.id, { ...(byId.get(store.id) || {}), ...store });
  });
  const remoteIds = new Set(remote.map((store) => store?.id));
  return [
    ...remote.map((store) => byId.get(store?.id)).filter(Boolean),
    ...local.filter((store) => !remoteIds.has(store?.id)),
  ];
}

// ---- Vertical (restaurant / hotel / property) helpers -------------------
function verticalName(type, item) {
  if (type === "restaurant") return item.name || item.businessName || "";
  if (type === "property") return item.title || item.businessName || "";
  return item.businessName || "";
}
function verticalImage(type, item) {
  if (type === "restaurant") return item.image_url || (item.image_urls || [])[0] || "";
  if (type === "property") return (item.image_urls || [])[0] || "";
  return (item.images || [])[0] || "";
}
function verticalAddress(type, item) {
  if (type === "hotel") return [item.city, item.country].filter(Boolean).join(", ");
  return [item.address, item.city, item.country].filter(Boolean).join(", ");
}

export default function MarketplaceSearchOverlay({
  open,
  onClose,
  onOpenProduct,
  onOpenSeller,
  onOpenVertical,
  onApplySearch,
  activeCategory = "all",
  onBrowseCategory,
}) {
  const { t , locale: memoLocale } = useI18n();
  const inputRef = useRef(null);
  const photoInputRef = useRef(null);
  // A photo the shopper took or picked; while set, KAI's photo search replaces
  // the typed results.
  const [photoFile, setPhotoFile] = useState(null);
  const [query, setQuery] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [allProducts, setAllProducts] = useState([]);
  const [vertical, setVertical] = useState(EMPTY_VERTICAL);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [retailCategories, setRetailCategories] = useState([]);
  const [recent, setRecent] = useState(() => getRecentMarketplaceSearches());
  // Server-side matches for the typed query: stores (by name, UrMall ID or the
  // owner's name) and products outside the preloaded catalogue.
  const [remote, setRemote] = useState({ query: "", stores: [], products: [], loading: false });
  const codeLookup = usePublicCodeLookup(open ? query : "");
  const aiAvailability = useAiAvailability();

  const trimmed = query.trim();
  const hasQuery = trimmed.length >= MIN_QUERY_LENGTH;
  const q = normalizeSearchQuery(trimmed);

  // Everything is loaded once when the overlay opens and filtered on the client,
  // so results appear instantly as the shopper types — retail, meals, hotels and
  // property all behave the same.
  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    setRecent(getRecentMarketplaceSearches());
    setCatalogLoading(true);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 60);

    Promise.all([
      fetchBuyerMarketplaceProducts({}).then((r) => r.newProducts).catch(() => []),
      fetchMarketplaceVerticalDiscovery().then((r) => r || EMPTY_VERTICAL).catch(() => EMPTY_VERTICAL),
      fetchBuyerDiscoveryOptions().then((r) => r.categories || []).catch(() => []),
    ]).then(([products, verticalData, categories]) => {
      if (!alive) return;
      setAllProducts(products);
      setVertical(verticalData);
      setRetailCategories(categories);
      setCatalogLoading(false);
    });

    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [open]);

  const verticalEntries = useMemo(
    () => [
      ...(vertical.restaurants || []).map((item) => ({ type: "restaurant", item })),
      ...(vertical.hotels || []).map((item) => ({ type: "hotel", item })),
      ...(vertical.properties || []).map((item) => ({ type: "property", item })),
    ],
    [vertical],
  );

  useEffect(() => {
    if (!open || !hasQuery) {
      setRemote({ query: "", stores: [], products: [], loading: false });
      return undefined;
    }
    let alive = true;
    setRemote((current) => ({ ...current, loading: true }));
    const timer = window.setTimeout(() => {
      Promise.all([
        searchMarketplaceStores(trimmed, 6).catch(() => []),
        fetchBuyerMarketplaceProducts({ search: trimmed }).then((r) => r.newProducts || []).catch(() => []),
      ]).then(([stores, products]) => {
        if (alive) setRemote({ query: trimmed, stores, products, loading: false });
      });
    }, REMOTE_SEARCH_DELAY_MS);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [open, hasQuery, trimmed]);

  // The preloaded catalogue plus any product the server search recalled that
  // the catalogue did not include (other markets, older listings).
  const searchableProducts = useMemo(() => {
    if (!remote.products.length) return allProducts;
    const known = new Set(allProducts.map((product) => product.id));
    return [...allProducts, ...remote.products.filter((product) => !known.has(product.id))];
  }, [allProducts, remote.products]);

  function toRetailRow(product) {
    return {
      key: `retail-${product.id}`,
      kind: "retail",
      product,
      name: product.name,
      address: product.location || "",
      tag: product.category || t("urmall.search.filterRetail"),
      image: product.imageUrl,
    };
  }
  function toVerticalRow(entry) {
    const { type, item } = entry;
    return {
      key: `${type}-${item.id}`,
      kind: "vertical",
      type,
      item,
      name: verticalName(type, item),
      address: verticalAddress(type, item),
      tag: t(`urmall.search.type_${type}`),
      image: verticalImage(type, item),
    };
  }

  // Typed-query results only: a ranked search across retail products + meals,
  // hotels and property. Category chips do not filter here — they reorder the
  // dashboard behind the overlay (see onBrowseCategory).
  // Products (shops + vendors), meals, hotels and property share one
  // typo-tolerant ranking, so "sharwama" still finds "Shawarma".
  const rows = useMemo(() => {
    if (!hasQuery) return [];
    return rankMarketplaceSearch(searchableProducts, verticalEntries, trimmed)
      .map((row) => (row.kind === "retail" ? toRetailRow(row.product) : toVerticalRow(row)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchableProducts, verticalEntries, trimmed, hasQuery]);

  const stores = useMemo(() => {
    if (!hasQuery) return [];
    const map = new Map();
    searchableProducts.forEach((product) => {
      const seller = product.seller;
      if (seller?.id && seller?.name && !map.has(seller.id)) {
        map.set(seller.id, {
          id: seller.id,
          name: seller.name,
          logoUrl: seller.logoUrl,
          city: seller.city,
          country: seller.country,
          businessKind: seller.businessKind || "retail",
          verificationStatus: seller.verificationStatus,
        });
      }
    });
    verticalEntries.forEach(({ item }) => {
      if (item.businessId && item.businessName && !map.has(item.businessId)) {
        map.set(item.businessId, {
          id: item.businessId,
          name: item.businessName,
          logoUrl: item.logoUrl,
          city: item.city,
          country: item.country,
          businessKind: item.businessKind || "retail",
          verificationStatus: item.verificationStatus,
        });
      }
    });
    const local = Array.from(map.values()).filter((store) => normalizeSearchQuery(store.name).includes(q));
    const serverStores = remote.query === trimmed ? remote.stores : [];
    return mergeStores(serverStores, local).slice(0, 6);
  }, [searchableProducts, verticalEntries, q, hasQuery, remote, trimmed]);

  const categoryMatches = useMemo(() => {
    if (!hasQuery) return [];
    return retailCategories.filter((category) => normalizeSearchQuery(category).includes(q)).slice(0, 6);
  }, [retailCategories, q, hasQuery]);

  // Only the business verticals that actually have live inventory, so the filter
  // never lists an empty category.
  const filterOptions = useMemo(() => {
    const options = [{ id: "all", label: t("urmall.search.filterAll") }];
    if (allProducts.some((product) => (product.seller?.businessKind || "retail") === "retail")) {
      options.push({ id: "retail", label: t("urmall.search.filterRetail") });
    }
    if (allProducts.some((product) => product.seller?.businessKind === "vendor")) {
      options.push({ id: "vendor", label: t("urmall.search.filterVendor") });
    }
    if ((vertical.restaurants || []).length) options.push({ id: "restaurant", label: t("urmall.search.filterRestaurant") });
    if ((vertical.properties || []).length) options.push({ id: "property", label: t("urmall.search.filterProperty") });
    if ((vertical.hotels || []).length) options.push({ id: "hotel", label: t("urmall.search.filterHotel") });
    return options;
  }, [allProducts, vertical, t, memoLocale]);
  const activeFilterLabel = filterOptions.find((option) => option.id === activeCategory)?.label || t("urmall.search.filterAll");

  const showCode = Boolean(detectPublicCodeKind(trimmed)) && codeLookup.kind;
  const hasResults = rows.length || stores.length || categoryMatches.length || showCode;
  const searchPending = catalogLoading || remote.loading;

  // Back closes the list or the photo search first, then the search itself.
  useBackToClose(open, close, "urmall-search");
  useBackToClose(Boolean(open && photoFile), () => setPhotoFile(null), "urmall-photo-search");
  useBackToClose(Boolean(open && filterOpen), () => setFilterOpen(false), "urmall-search-filter");

  if (!open) return null;

  function close() {
    setQuery("");
    setFilterOpen(false);
    setPhotoFile(null);
    onClose?.();
  }
  function pickPhoto() {
    setFilterOpen(false);
    photoInputRef.current?.click();
  }
  function openPhotoResult(product) {
    // Meals, hotels and property carry their original listing; items people
    // sell open their UrMall page, business posts open in Explore.
    if (product?.vertical) onOpenVertical?.(product.vertical.type, product.vertical.item);
    else if (product?.peopleListing) openPeopleScreen("people-listing", { listing: product.peopleListing });
    else if (product?.peopleListingId) openPeopleScreen("people-listing", { listingId: product.peopleListingId });
    else if (product?.explorePost) openExploreResult({ type: product.explorePost.type, postId: product.explorePost.postId });
    else onOpenProduct?.(product);
    close();
  }
  function remember(term) {
    if (term && term.trim()) setRecent(addRecentMarketplaceSearch(term));
  }
  function pickResult(row) {
    remember(trimmed || row.name);
    if (row.kind === "vertical") onOpenVertical?.(row.type, row.item);
    else onOpenProduct?.(row.product);
    close();
  }
  function pickStore(store) {
    remember(trimmed || store.name);
    // businessKind decides which catalogue the profile loads: a restaurant's
    // menu, a hotel's rooms, an agent's listings or a shop's products.
    onOpenSeller?.({
      id: store.id,
      name: store.name,
      logoUrl: store.logoUrl,
      city: store.city,
      country: store.country,
      businessKind: store.businessKind || "retail",
      verificationStatus: store.verificationStatus,
    });
    close();
  }
  function pickSearchCategory(category) {
    remember(category);
    onApplySearch?.({ category });
    close();
  }
  // Category chip / dropdown → reorder the dashboard behind and close.
  function pickBrowseCategory(categoryId) {
    setQuery("");
    setFilterOpen(false);
    onBrowseCategory?.(categoryId);
  }
  // A phrase like "affordable rice meals near me" goes to the KAI
  // shopping assistant, which searches real listings and explains them.
  // Nothing is sent to AI while typing — only when this row is pressed.
  const offerAiSearch = aiAvailability.available && isNaturalLanguageQuery(trimmed);

  function askShoppingAssistant() {
    remember(trimmed);
    const message = trimmed;
    close();
    openAiChat({ surface: "urmall", role: "buyer", screen: "urmall search", message, autoSend: true });
  }

  function submitText(term = trimmed) {
    if (term.trim().length < MIN_QUERY_LENGTH) return;
    remember(term);
    onApplySearch?.({ search: term.trim() });
    close();
  }

  return createPortal(
    <>
      {/* Clear (unblurred) backdrop so the catalogue behind stays fully visible. */}
      <button type="button" aria-label={t("urmall.search.close")} onClick={close} className="fixed inset-0 z-[1190] cursor-default bg-slate-950/5" />

      {/* No overflow-hidden here, so the filter dropdown is never clipped. */}
      <div className="kt-urmall-search fixed inset-x-2 top-2 z-[1200] rounded-[24px] border border-gray-200 bg-white shadow-2xl sm:inset-x-5">
        <div className="flex items-center gap-2 p-2">
          <div className="relative flex h-11 min-w-0 flex-1 items-center gap-2 rounded-2xl bg-gray-100 px-3 text-gray-500">
            <Search className="flex-none text-gray-400" size={18} strokeWidth={2.25} />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(event) => {
                setPhotoFile(null);
                setQuery(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  if (rows[0]) pickResult(rows[0]);
                  else submitText();
                }
                if (event.key === "Escape") close();
              }}
              placeholder={t("urmall.search.placeholder")}
              className="min-w-0 flex-1 bg-transparent text-sm font-semibold text-gray-900 outline-none placeholder:text-gray-400"
            />
            {/* Arrow only: pick a category to browse it in the dashboard —
                Retail, Restaurant, Real Estate, Hotel. A dot marks an active
                category; its name is in the menu and the accessible label. */}
            <button
              type="button"
              onClick={() => setFilterOpen((value) => !value)}
              aria-label={activeCategory === "all" ? t("urmall.search.filterMenu") : `${t("urmall.search.filterMenu")}: ${translateUi(activeFilterLabel)}`}
              aria-expanded={filterOpen}
              title={activeCategory === "all" ? t("urmall.search.filterMenu") : translateUi(activeFilterLabel)}
              className={`relative grid h-8 w-8 flex-none place-items-center rounded-xl transition ${
                activeCategory === "all" ? "text-gray-500 hover:bg-gray-200" : "bg-emerald-100 text-emerald-700"
              }`}
            >
              <ChevronDown size={17} strokeWidth={2.5} className={`transition-transform ${filterOpen ? "rotate-180" : ""}`} />
              {activeCategory !== "all" ? <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-emerald-600" aria-hidden="true" /> : null}
            </button>

            {filterOpen ? (
              <div className="absolute right-0 top-[calc(100%+0.4rem)] z-30 max-h-72 w-56 overflow-y-auto rounded-2xl border border-gray-200 bg-white p-1.5 shadow-2xl">
                {/* "All categories" appears only as a reset once a category is chosen. */}
                {filterOptions.filter((option) => option.id !== "all" || activeCategory !== "all").map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => pickBrowseCategory(option.id)}
                    className={`flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-bold ${
                      activeCategory === option.id ? "bg-emerald-50 text-emerald-700" : "text-gray-700 hover:bg-gray-50"
                    }`}
                  >
                    <Tag size={14} className="flex-none text-gray-400" />
                    <span className="truncate">{translateUi(option.label)}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          {aiAvailability.available ? (
            <>
              <button
                type="button"
                onClick={pickPhoto}
                data-direction="urmall-photo-search"
                className="relative flex h-11 w-11 flex-none items-center justify-center rounded-2xl bg-gradient-to-br from-slate-900 via-slate-800 to-sky-800 text-white shadow-md shadow-slate-950/20 ring-1 ring-white/15"
                aria-label={t("ai.urmall.photoSearch")}
                title={t("ai.urmall.photoSearch")}
              >
                <Camera size={19} strokeWidth={2.25} />
                {/* Same KAI tag as the floating KAI button: this camera is KAI. */}
                <span className="pointer-events-none absolute -bottom-1 rounded-full bg-white px-1.5 text-[9px] font-black leading-4 text-slate-900 shadow">
                  KAI
                </span>
              </button>
              {/* No "capture" attribute: phones offer camera OR gallery. */}
              <input
                ref={photoInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) setPhotoFile(file);
                }}
              />
            </>
          ) : null}
          <button
            type="button"
            onClick={close}
            className="flex h-11 w-11 flex-none items-center justify-center rounded-2xl bg-gray-100 text-gray-700"
            aria-label={t("urmall.search.close")}
          >
            <X size={19} strokeWidth={2.25} />
          </button>
        </div>

        <div className="max-h-[min(70vh,540px)] overflow-y-auto rounded-b-[24px] border-t border-gray-100 p-3">
          {photoFile ? (
            <PhotoSearchPanel
              file={photoFile}
              products={allProducts}
              verticalEntries={verticalEntries}
              catalogLoading={catalogLoading}
              onOpenProduct={openPhotoResult}
              onSearchTerm={(term) => {
                setPhotoFile(null);
                setQuery(term);
              }}
              onRetake={pickPhoto}
              onClear={() => setPhotoFile(null)}
            />
          ) : !hasQuery ? (
            <EmptyState
              t={t}
              recent={recent}
              options={filterOptions}
              activeCategory={activeCategory}
              onPickRecent={(term) => setQuery(term)}
              onClearRecent={() => {
                clearRecentMarketplaceSearches();
                setRecent([]);
              }}
              onPickCategory={pickBrowseCategory}
            />
          ) : (
            <div className="space-y-4">
              {offerAiSearch ? (
                <button
                  type="button"
                  onClick={askShoppingAssistant}
                  className="flex w-full items-center gap-3 rounded-2xl border border-indigo-100 bg-indigo-50 px-3 py-2.5 text-left"
                >
                  <span className="grid h-9 w-9 flex-none place-items-center rounded-xl bg-white text-indigo-700 shadow-sm">
                    <Sparkles size={17} />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-black text-indigo-800">{t("ai.urmall.askAssistant")}</span>
                    <span className="block truncate text-xs font-semibold text-indigo-600/80">{t("ai.urmall.askAssistantHint")}</span>
                  </span>
                </button>
              ) : null}

              {showCode ? (
                <PublicCodeResultCard
                  lookup={codeLookup}
                  surface="urmall"
                  onOpen={(result) => {
                    close();
                    if (result.kind === "urmall") {
                      onOpenSeller?.({ id: result.businessId, name: result.title, logoUrl: result.avatarUrl, city: result.subtitle });
                      return;
                    }
                    openPublicCodeResult(result);
                  }}
                />
              ) : null}

              {searchPending && !hasResults ? (
                <p className="rounded-2xl bg-gray-50 px-4 py-3 text-sm font-bold text-gray-500">{t("urmall.search.searching")}</p>
              ) : null}

              {stores.length ? (
                <ResultSection title={t("urmall.search.scopeStores")}>
                  {stores.map((store) => (
                    <StoreRow key={store.id} store={store} onClick={() => pickStore(store)} />
                  ))}
                </ResultSection>
              ) : null}

              {rows.length ? (
                <ResultSection title={t("urmall.search.scopeProducts")}>
                  {rows.slice(0, 30).map((row) => (
                    <ResultRow key={row.key} row={row} onClick={() => pickResult(row)} />
                  ))}
                </ResultSection>
              ) : null}

              {categoryMatches.length ? (
                <ResultSection title={t("urmall.search.scopeCategories")}>
                  {categoryMatches.map((category) => (
                    <button
                      key={category}
                      type="button"
                      onClick={() => pickSearchCategory(category)}
                      className="kt-pressable flex w-full items-center gap-3 rounded-2xl bg-gray-50 px-3 py-2.5 text-left hover:bg-gray-100"
                    >
                      <span className="grid h-10 w-10 flex-none place-items-center rounded-xl bg-gray-200 text-gray-500">
                        <Tag size={17} />
                      </span>
                      <span className="min-w-0 flex-1 truncate text-sm font-black text-gray-950">{category}</span>
                      <TypeTag icon={Tag} label={t("urmall.search.category")} />
                    </button>
                  ))}
                </ResultSection>
              ) : null}

              {!searchPending && !hasResults ? (
                <div className="rounded-2xl bg-gray-50 px-4 py-4 text-center">
                  <p className="text-sm font-black text-gray-950">{t("urmall.search.noResultsTitle", { query: trimmed })}</p>
                  <p className="mt-1 text-sm font-semibold text-gray-500">{t("urmall.search.noResultsBody")}</p>
                  <button
                    type="button"
                    onClick={() => submitText()}
                    className="mt-3 inline-flex h-10 items-center gap-2 rounded-2xl bg-gray-950 px-4 text-sm font-black text-white"
                  >
                    <Search size={15} /> {t("urmall.search.seeAllFor", { query: trimmed })}
                  </button>
                  {/* Nothing on UrMall: ask shops nearby for it. */}
                  <div className="mt-4 border-t border-gray-200 pt-4">
                    <p className="text-sm font-black text-gray-950">{t("productRequests.cantFindTitle")}</p>
                    <p className="mt-1 text-sm font-semibold text-gray-500">{t("productRequests.cantFindBody")}</p>
                    <button
                      type="button"
                      onClick={() => {
                        const name = trimmed;
                        close();
                        window.setTimeout(() => openProductRequest("new", { prefill: { name } }), 0);
                      }}
                      className="mt-3 inline-flex h-10 items-center gap-2 rounded-2xl bg-emerald-600 px-4 text-sm font-black text-white"
                    >
                      <Package size={15} /> {t("productRequests.requestButton")}
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </>,
    document.body,
  );
}

function ResultRow({ row, onClick }) {
  useUiLocale();
  const Icon = row.kind === "vertical" ? UtensilsCrossed : Package;
  return (
    <button
      type="button"
      onClick={onClick}
      className="kt-pressable flex w-full items-center gap-3 rounded-2xl bg-gray-50 px-3 py-2.5 text-left hover:bg-gray-100"
    >
      <span className="grid h-10 w-10 flex-none place-items-center overflow-hidden rounded-xl bg-gray-200 text-gray-500">
        {row.image ? <Photo src={resizedImageUrl(row.image, { width: 96, quality: 70 })} alt="" loading="lazy" className="h-full w-full object-cover" /> : <Icon size={17} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-black text-gray-950">{row.name}</span>
        <span className="block truncate text-xs font-bold text-gray-500">{row.address || "—"}</span>
      </span>
      <TypeTag icon={Icon} label={translateUi(row.tag)} />
    </button>
  );
}

function StoreRow({ store, onClick }) {
  const { t } = useI18n();
  const meta = storeKindMeta(store.businessKind);
  const KindIcon = meta.icon;
  const place = [store.city, store.country].filter(Boolean).join(", ");
  const details = [
    store.ownerMatch && store.ownerName ? translateUi("Owner: {value0}", { value0: store.ownerName }) : "",
    place,
    store.listingCount == null
      ? ""
      : store.listingCount === 1
        ? translateUi("1 listing")
        : translateUi("{value0} listings", { value0: store.listingCount }),
  ].filter(Boolean);
  return (
    <button
      type="button"
      onClick={onClick}
      className="kt-pressable flex w-full items-center gap-3 rounded-2xl bg-gray-50 px-3 py-2.5 text-left hover:bg-gray-100"
    >
      <span className="grid h-10 w-10 flex-none place-items-center overflow-hidden rounded-full bg-gray-200 text-gray-500">
        {store.logoUrl ? <Photo src={resizedImageUrl(store.logoUrl, { width: 96, quality: 70 })} alt="" className="h-full w-full object-cover" /> : <KindIcon size={17} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1">
          <span className="truncate text-sm font-black text-gray-950">{store.name}</span>
          {["verified", "verified_recommended", "recommended"].includes(store.verificationStatus) ? <BadgeCheck size={14} className="flex-none text-sky-600" aria-hidden="true" /> : null}
        </span>
        <span className="block truncate text-xs font-bold text-gray-500">{details.join(" · ") || t("urmall.search.store")}</span>
      </span>
      <TypeTag icon={KindIcon} label={t(meta.labelKey)} />
    </button>
  );
}

function EmptyState({ t, recent, options, activeCategory, onPickRecent, onClearRecent, onPickCategory }) {
  useUiLocale();
  const categories = options.filter((option) => option.id !== "all");
  return (
    <div className="space-y-4">
      {recent.length ? (
        <section>
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-black uppercase tracking-[0.14em] text-gray-400">{t("urmall.search.recent")}</p>
            <button type="button" onClick={onClearRecent} className="text-xs font-black text-emerald-700">
              {t("urmall.search.clear")}
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {recent.map((term) => (
              <button
                key={term}
                type="button"
                onClick={() => onPickRecent(term)}
                className="inline-flex items-center gap-2 rounded-2xl bg-gray-100 px-3 py-2 text-sm font-bold text-gray-600"
              >
                <Clock size={14} className="text-gray-400" /> {term}
              </button>
            ))}
          </div>
        </section>
      ) : null}
      {categories.length ? (
        <section>
          <p className="mb-2 text-xs font-black uppercase tracking-[0.14em] text-gray-400">{t("urmall.search.filterMenu")}</p>
          <div className="flex flex-wrap gap-2">
            {activeCategory !== "all" ? (
              <button
                type="button"
                onClick={() => onPickCategory("all")}
                className="inline-flex items-center gap-2 rounded-2xl bg-gray-100 px-3 py-2 text-sm font-bold text-gray-600"
              >
                <X size={14} /> {t("urmall.search.filterAll")}
              </button>
            ) : null}
            {categories.map((category) => (
              <button
                key={category.id}
                type="button"
                onClick={() => onPickCategory(category.id)}
                className={`inline-flex items-center gap-2 rounded-2xl px-3 py-2 text-sm font-bold ${
                  activeCategory === category.id ? "bg-emerald-600 text-white" : "bg-emerald-50 text-emerald-700"
                }`}
              >
                <Tag size={14} /> {translateUi(category.label)}
              </button>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function ResultSection({ title, children }) {
  useUiLocale();
  return (
    <section className="space-y-2">
      <p className="text-xs font-black uppercase tracking-[0.14em] text-gray-400">{translateUi(title)}</p>
      {children}
    </section>
  );
}

function TypeTag({ icon: Icon, label }) {
  useUiLocale();
  return (
    <span className="flex flex-none items-center gap-1 rounded-full bg-gray-200 px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-gray-500">
      <Icon size={11} /> {translateUi(label)}
    </span>
  );
}
