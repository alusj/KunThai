import { useCallback, useEffect, useRef, useState } from "react";
import Browse from "./Browse/Browse";
import MarketplaceSearchOverlay from "./Browse/MarketplaceSearchOverlay";
import MarketplaceHeader from "./MarketplaceHeader/MarketplaceHeader";
import Business from "./MarketplaceHeader/Business/Business";
import Messages from "./Messages";
import Orders from "./Orders";
import ParentTabs from "./ParentTabs";
import MarketplaceParentNav from "./MarketplaceParentNav";
import VerticalMarketplace, { VerticalListingDetail } from "./VerticalMarketplace";
import { listenForMarketplaceOpens } from "./marketplaceNavigation";
import PeopleHub from "./people/PeopleHub";
import ProductRequestHub from "./requests/ProductRequestHub";
import { openProductRequest } from "./requests/productRequestEvents";
import PeopleMarketplace from "./people/PeopleMarketplace";
import ServicesMarketplace from "./people/ServicesMarketplace";
import { PEOPLE_DEEP_LINK_SCREENS, openPeopleScreen, peopleScreenFromDeepLink } from "./people/peopleEvents";
import { usePeopleParentAvailability } from "./people/peopleHooks";
import AppBackTab from "../shared/AppBackTab";
import AppPortal from "../shared/AppPortal";
import { MainScreenSkeleton } from "../shared/AppStartupSkeleton";
import useBodyScrollLock from "../shared/useBodyScrollLock";
import { useI18n } from "../../i18n";
import { useSellerHeader } from "../../Backend/hooks/useSellerHeader";
import { peekSellerOrdersAreaViewReturn } from "../../Backend/services/marketplace/navigationHandoffService";
import {
  fetchMarketplaceParentAvailability,
  MARKETPLACE_PARENT_TAB_MIN_ITEMS,
} from "../../Backend/services/marketplace/marketplaceVerticalService";
import {
  consumePendingMarketplaceScreen,
  OPEN_MARKETPLACE_SCREEN_EVENT,
} from "../../Backend/services/notificationBannerService";
import { uiText as translateUi } from "../../i18n/index.js";
import { NAV_TRANSITION_MS } from "../shared/navigationMotion";
import { swipedAway, useBuyerScreenBehind } from "./useBuyerScreenBehind";

import { useLifecycleAudit } from "../../Backend/services/lifecycleAudit";
import { KAI_ORDER_EVENT } from "../../Backend/services/ai/aiEntityNavigation";
const MARKETPLACE_TAB_ORDER = ["new", "discounted", "high-demand", "top-rated"];

// Auto-hide the header cluster on downward scroll (revealing more products) and
// bring it back on any upward scroll — the same feel as the Explore feed. Near
// the top of the page the header always stays visible.
function useAutoHideOnScroll(disabled) {
  const [hidden, setHidden] = useState(false);
  const lastYRef = useRef(0);

  useEffect(() => {
    if (disabled) {
      setHidden(false);
      return undefined;
    }

    lastYRef.current = window.scrollY || 0;
    let ticking = false;

    function onScroll() {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(() => {
        const y = window.scrollY || 0;
        const delta = y - lastYRef.current;
        if (y < 80) setHidden(false);
        else if (delta > 6) setHidden(true);
        else if (delta < -6) setHidden(false);
        lastYRef.current = y;
        ticking = false;
      });
    }

    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [disabled]);

  return hidden;
}

// Seller workspace screens a notification or another page can ask for.
const BUSINESS_DEEP_LINK_SCREENS = Object.freeze({
  business: "",
  "business-messages": "messages",
  "business-orders": "orders",
  "business-requests": "productRequests",
  "business-notifications": "notifications",
  "business-register": "addBusiness",
});

export default function Marketplace({ active = true, nav, setNav, onActivityChange, onNotificationCountChange }) {
  useLifecycleAudit("screen", "UrMall");
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState("new");
  const [activeParent, setActiveParent] = useState("all");
  const [dashboardPriority, setDashboardPriority] = useState(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [verticalDetail, setVerticalDetail] = useState(null);
  const verticalDetailOpen = Boolean(verticalDetail);
  const [browseRequest, setBrowseRequest] = useState(null);
  const [tabSlideDirection, setTabSlideDirection] = useState("forward");
  const [activeUtility, setActiveUtility] = useState(null);
  const [messageConversationId, setMessageConversationId] = useState("");
  const [requestedMenuScreen, setRequestedMenuScreen] = useState("");
  const [businessInitialScreen, setBusinessInitialScreen] = useState("");
  // The seller chat a notification asked for ({ businessId, buyerId }).
  const [businessInitialChat, setBusinessInitialChat] = useState(null);
  // The product request a notification asked for ({ businessId, requestId }).
  const [businessInitialRequest, setBusinessInitialRequest] = useState(null);

  // The buyer's screen, as it stood, behind the seller's dashboard.
  const businessStageRef = useRef(null);
  const { buyerRef, copyRef, hostRef, outline, behind } = useBuyerScreenBehind(nav.sub === "business");

  // Cross-service deep-links switch to UrMall and open the requested buyer or
  // seller workspace. Consume pending requests on mount and also honor them
  // while Marketplace is already mounted.
  useEffect(() => {
    function openRequestedScreen(request) {
      const detail = typeof request === "string" ? { screen: request } : request || {};
      const screen = detail.screen || "";
      if (screen === "messages" || screen === "orders") {
        setMessageConversationId(screen === "messages" ? String(detail.conversationId || "") : "");
        setActiveUtility(screen);
        return;
      }
      if (screen === "search") {
        setActiveUtility(null);
        setVerticalDetail(null);
        setNav({ root: "marketplace", sub: null });
        setActiveParent((current) => (current === "shop" ? "shop" : "all"));
        setSearchOpen(true);
        return;
      }
      if (PEOPLE_DEEP_LINK_SCREENS.has(screen)) {
        // "From people" and Services screens open over UrMall's feed.
        setActiveUtility(null);
        setNav({ root: "marketplace", sub: null });
        const people = peopleScreenFromDeepLink(detail);
        window.setTimeout(() => openPeopleScreen(people.screen, people), 60);
        return;
      }
      if (screen === "product-requests") {
        // A shop said "I have it": the buyer's requests open over UrMall's feed.
        setActiveUtility(null);
        setNav({ root: "marketplace", sub: null });
        window.setTimeout(() => openProductRequest("mine", { requestId: detail.requestId || "" }), 60);
        return;
      }
      if (screen === "admin-roles") {
        setActiveUtility(null);
        setRequestedMenuScreen("adminRoles");
        return;
      }
      if (Object.hasOwn(BUSINESS_DEEP_LINK_SCREENS, screen)) {
        setActiveUtility(null);
        // "business-register": reopen "Add business" after a registration
        // that could not finish in the background.
        setBusinessInitialScreen(BUSINESS_DEEP_LINK_SCREENS[screen]);
        setBusinessInitialChat(screen === "business-messages" && detail.chat?.buyerId ? detail.chat : null);
        setBusinessInitialRequest(screen === "business-requests" ? detail.request || {} : null);
        behind.remember();
        setNav({ root: "marketplace", sub: "business" });
      }
    }

    openRequestedScreen(consumePendingMarketplaceScreen());
    function handleOpenMarketplaceScreen(event) {
      openRequestedScreen(consumePendingMarketplaceScreen() || event.detail);
    }
    window.addEventListener(OPEN_MARKETPLACE_SCREEN_EVENT, handleOpenMarketplaceScreen);
    return () => window.removeEventListener(OPEN_MARKETPLACE_SCREEN_EVENT, handleOpenMarketplaceScreen);
  }, [behind, setNav]);
  const [productMode, setProductMode] = useState(false);
  const [headerActivityOpen, setHeaderActivityOpen] = useState(false);
  const [businessClosing, setBusinessClosing] = useState(false);
  const [buyerNotificationState, setBuyerNotificationState] = useState({
    orderCount: 0,
    messageCount: 0,
    totalCount: 0,
  });
  const [parentAvailability, setParentAvailability] = useState(null);
  const sellerHeader = useSellerHeader();
  // Search only has an inline surface on the retail feeds ("all"/"shop"); on the
  // vertical parents there is no discovery bar, so the header must stay put or
  // the shopper would have no way back.
  const searchSurfaceActive = activeParent === "all" || activeParent === "shop";
  const searchTakingOver = searchOpen && searchSurfaceActive;
  // The header retracts on scroll only while browsing; opening search or a
  // product screen keeps it out of the way in its own dedicated fashion.
  // Only while UrMall is on screen: the window scroll then belongs to Explore
  // or UrRide, and reacting to it re-rendered all of UrMall in the background
  // (in the middle of Explore's tab slides, too).
  const headerHidden = useAutoHideOnScroll(!active || productMode || searchTakingOver || Boolean(activeUtility) || Boolean(nav.sub));
  const sellerNotificationCount = sellerHeader.orderCount + sellerHeader.messageCount + sellerHeader.notificationCount;
  const totalNotificationCount = buyerNotificationState.totalCount + sellerNotificationCount;
  const businessCloseTimer = useRef(null);
  const headerStackRef = useRef(null);
  const [headerStackHeight, setHeaderStackHeight] = useState(0);
  // A vertical earns its own tab at MARKETPLACE_PARENT_TAB_MIN_ITEMS live items;
  // the whole row stays hidden (everything mixed under "All") until at least
  // two verticals qualify.
  // "From people" follows the same item rule; Services follows its own area
  // rule (enough providers nearby, see peopleMarketRules.servicesTabVisible).
  const peopleAvailability = usePeopleParentAvailability();
  const qualifiedParents = Object.entries({ ...(parentAvailability || {}), people: peopleAvailability.people })
    .filter(([, count]) => Number(count || 0) >= MARKETPLACE_PARENT_TAB_MIN_ITEMS)
    .map(([id]) => id)
    .concat(peopleAvailability.services ? ["services"] : []);
  // Services alone is enough to show the row: its tab only exists once the
  // area has enough providers.
  const parentNavVisible = qualifiedParents.length >= 2 || qualifiedParents.includes("services");
  const servicesTabShown = parentNavVisible && qualifiedParents.includes("services");

  // Coming back from an order-address Area View: Marketplace remounts when
  // the page returns from transport, so a mount-time check reopens the
  // business workspace; the workspace itself consumes the flag and opens its
  // orders screen.
  useEffect(() => {
    if (!peekSellerOrdersAreaViewReturn()) return;
    behind.remember();
    setNav({ root: "marketplace", sub: "business" });
    // Runs only on mount: the flag is only ever set right before this
    // component unmounts for the Area View.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const headerStack = headerStackRef.current;
    if (!headerStack) {
      setHeaderStackHeight(0);
      return undefined;
    }

    const measure = () => setHeaderStackHeight(Math.ceil(headerStack.getBoundingClientRect().height));
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(headerStack);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [parentNavVisible, activeParent, productMode]);

  useEffect(() => {
    let alive = true;
    fetchMarketplaceParentAvailability()
      .then((counts) => {
        if (alive) setParentAvailability(counts);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (activeParent === "all") return;
    if (!parentNavVisible || !qualifiedParents.includes(activeParent)) {
      setActiveParent("all");
    }
    // qualifiedParents is derived from parentAvailability; activeParent guard keeps this stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeParent, parentNavVisible, parentAvailability]);

  useEffect(() => {
    onNotificationCountChange?.(totalNotificationCount);
  }, [onNotificationCountChange, totalNotificationCount]);

  // The cart and orders are visible even when the current tab has no retail
  // grid. Hand the selection to Browse as a prop so a slow mount cannot lose it.
  const openBrowse = useCallback((request, showAll = false) => {
    setActiveUtility(null);
    setVerticalDetail(null);
    setNav((current) => current.sub === "business" ? { root: "marketplace", sub: null } : current);
    setActiveParent((current) => !showAll && current === "shop" ? "shop" : "all");
    setBrowseRequest(request);
  }, [setNav]);
  const clearBrowseRequest = useCallback(() => setBrowseRequest(null), []);

  const openListing = useCallback((listing) => {
    setActiveUtility(null);
    setBrowseRequest(null);
    setNav((current) => current.sub === "business" ? { root: "marketplace", sub: null } : current);
    setVerticalDetail(listing);
  }, [setNav]);
  useEffect(() => listenForMarketplaceOpens(window, openBrowse, openListing), [openBrowse, openListing]);

  // KAI's filled order opens on the product screen, which Browse shows (a
  // restaurant meal: the meals view). When nothing took it (another tab, a
  // utility or the seller workspace is showing), go to the shop or the Food
  // tab; KAI sends it again until the order is taken.
  useEffect(() => {
    function handleKaiOrder(event) {
      if (event.detail?.handled) return;
      setActiveUtility(null);
      setNav({ root: "marketplace", sub: null });
      setActiveParent(event.detail?.product?.isVertical ? "food" : "all");
    }
    window.addEventListener(KAI_ORDER_EVENT, handleKaiOrder);
    return () => window.removeEventListener(KAI_ORDER_EVENT, handleKaiOrder);
  }, [setNav]);

  const setMarketplaceScreenMode = useCallback((enabled) => {
    setProductMode(enabled);
    setNav((current) => {
      if (enabled) return { root: "marketplace", sub: "buyer-screen" };
      if (current.sub === "buyer-screen") return { root: "marketplace", sub: null };
      return current;
    });
  }, [setNav]);

  function openProductFromUtility(product) {
    if (product?.id) openBrowse({ product });
  }

  function switchMarketplaceTab(tab) {
    if (!tab || tab === activeTab) return;
    const currentIndex = MARKETPLACE_TAB_ORDER.indexOf(activeTab);
    const nextIndex = MARKETPLACE_TAB_ORDER.indexOf(tab);
    setTabSlideDirection(nextIndex >= currentIndex ? "forward" : "backward");
    setActiveTab(tab);
  }

  function handleSearchOpenProduct(product) {
    openBrowse({ product }, true);
  }

  function handleSearchOpenSeller(seller) {
    openBrowse({ seller }, true);
  }

  function handleSearchOpenVertical(type, item) {
    openListing({ type, item });
  }

  function handleSearchApply(payload) {
    openBrowse({ filters: payload }, true);
  }

  // Choosing a category in the search overlay reorders the "all" dashboard so
  // that category leads, with the other categories following — and closes the
  // overlay. "All categories" clears it back to the default order.
  function handleBrowseCategory(categoryId) {
    setActiveParent("all");
    setDashboardPriority(categoryId && categoryId !== "all" ? categoryId : null);
    setSearchOpen(false);
  }

  function openMyBiz() {
    if (businessCloseTimer.current) {
      window.clearTimeout(businessCloseTimer.current);
      businessCloseTimer.current = null;
    }

    setBusinessClosing(false);
    // Orders and messages badges follow live counts. The notifications bell is
    // left alone: it keeps its badge inside the dashboard until the seller opens it.
    sellerHeader.markSellerSectionSeen("orders");
    sellerHeader.markSellerSectionSeen("messages");
    behind.remember();
    setNav({
      root: "marketplace",
      sub: "business",
    });
  }

  function closeMyBiz() {
    if (businessCloseTimer.current) {
      window.clearTimeout(businessCloseTimer.current);
    }

    const finish = () => {
      setNav({
        root: "marketplace",
        sub: null,
      });
      setBusinessClosing(false);
      businessCloseTimer.current = null;
    };
    // The buyer's screen stands behind the dashboard as it goes.
    behind.leaving();
    // A finger already pulled it off the screen: nothing left to slide.
    if (swipedAway(businessStageRef.current)) {
      finish();
      return;
    }
    setBusinessClosing(true);
    businessCloseTimer.current = window.setTimeout(finish, NAV_TRANSITION_MS);
  }

  useEffect(() => {
    return () => {
      if (businessCloseTimer.current) {
        window.clearTimeout(businessCloseTimer.current);
      }
    };
  }, []);

  useEffect(() => {
    onActivityChange?.(Boolean(activeUtility) || headerActivityOpen || productMode || verticalDetailOpen || Boolean(nav.sub));
    return () => onActivityChange?.(false);
  }, [activeUtility, headerActivityOpen, nav.sub, onActivityChange, productMode, verticalDetailOpen]);

  const { markSellerSectionSeen } = sellerHeader;
  useEffect(() => {
    if (nav.sub !== "business" || !sellerNotificationCount) return;
    // Depend on the stable callback, never on the sellerHeader object itself:
    // the hook returns a fresh object each render, and marking sections seen
    // triggers a re-render, so an object dep loops this effect infinitely.
    markSellerSectionSeen("orders");
    markSellerSectionSeen("messages");
    // Not "notifications": a notice that arrives (or was waiting) while the
    // seller is in the dashboard must show on the dashboard's bell, and only
    // opening that bell clears it.
  }, [nav.sub, markSellerSectionSeen, sellerNotificationCount]);

  const buyerCopy = (
    <div key="buyer-copy" ref={copyRef} className="kt-buyer-screen-behind" aria-hidden="true" inert="true">
      <div ref={hostRef} className="kt-main-slide-copy" />
      {outline ? <div className="absolute inset-0 overflow-hidden"><MainScreenSkeleton page="marketplace" /></div> : null}
    </div>
  );

  if (nav.sub === "business") {
    return (
      <>
        {buyerCopy}
        <div
          key="business"
          ref={businessStageRef}
          onTouchStart={behind.touched}
          onTouchMove={behind.pulled}
          onTouchEnd={businessClosing ? undefined : behind.released}
          onTouchCancel={businessClosing ? undefined : behind.released}
          className={`${businessClosing ? "kt-explore-stack-leave-right" : "kt-explore-stack-enter"} kt-mobile-viewport relative z-[1]`}
        >
          <Business
            initialScreen={businessInitialScreen}
            initialChat={businessInitialChat}
            initialRequest={businessInitialRequest}
            onInitialScreenHandled={() => setBusinessInitialScreen("")}
            onBack={closeMyBiz}
          />
        </div>
      </>
    );
  }

  return (
    <>
    {buyerCopy}
    <div key="buyer" ref={buyerRef}>
    <div
      className="w-full"
      // UrMall opens on this first view again; a copy of another one would
      // change under the person's eyes as a finger slide lands.
      data-main-snapshot={activeParent === "all" && activeTab === "new" && !searchTakingOver ? undefined : "off"}
      style={{ "--urmall-sticky-header-height": `${headerHidden ? 0 : headerStackHeight}px` }}
    >
      {!productMode && (
        <div
          ref={headerStackRef}
          className={`sticky top-0 z-30 transition-transform duration-300 ease-out ${
            headerHidden ? "-translate-y-full" : "translate-y-0"
          }`}
        >
          <MarketplaceHeader
            activeUtility={activeUtility}
            onActivityChange={setHeaderActivityOpen}
            onSearchClick={() => setSearchOpen((current) => !current)}
            searchOpen={searchOpen}
            onMessagesClick={() => setActiveUtility((current) => (current === "messages" ? null : "messages"))}
            onOrdersClick={() => setActiveUtility("orders")}
            onMyBizClick={openMyBiz}
            onSellChoiceClick={() => openPeopleScreen("choice")}
            onNotificationStateChange={setBuyerNotificationState}
            sellerNotificationCount={sellerNotificationCount}
            requestedMenuScreen={requestedMenuScreen}
            onRequestedMenuScreenHandled={() => setRequestedMenuScreen("")}
          />
          {parentNavVisible ? (
            <MarketplaceParentNav
              active={activeParent}
              enabledParents={qualifiedParents}
              onChange={(parent) => {
                setActiveParent(parent);
                setActiveUtility(null);
                setVerticalDetail(null);
              }}
            />
          ) : null}
          {activeParent === "all" || activeParent === "shop" ? (
            <ParentTabs
              activeTab={activeTab}
              setActiveTab={(tab) => {
                switchMarketplaceTab(tab);
                setActiveUtility(null);
              }}
            />
          ) : null}
        </div>
      )}

      <MarketplaceSearchOverlay
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onOpenProduct={handleSearchOpenProduct}
        onOpenSeller={handleSearchOpenSeller}
        onOpenVertical={handleSearchOpenVertical}
        onApplySearch={handleSearchApply}
        activeCategory={dashboardPriority || "all"}
        onBrowseCategory={handleBrowseCategory}
      />

      <div
        key={`${activeParent}-${activeTab}`}
        className={`${productMode ? "" : "px-4 pb-28 pt-4 sm:px-6 lg:px-8"} ${
          tabSlideDirection === "backward" ? "kt-parent-tab-slide-backward" : "kt-parent-tab-slide-forward"
        }`}
      >
        {activeParent === "all" ? (
          <Browse
            activeTab={activeTab}
            request={browseRequest}
            onRequestHandled={clearBrowseRequest}
            searchOpen={false}
            onProductModeChange={setMarketplaceScreenMode}
            priorityCategory={dashboardPriority}
            onClearPriority={() => setDashboardPriority(null)}
            supplementalContent={(
              <>
                <VerticalMarketplace mode="mixed" priorityType={dashboardPriority} onSelect={setVerticalDetail} />
                {servicesTabShown ? null : <ServicesMarketplace mode="row" />}
                <PeopleMarketplace mode="mixed" />
              </>
            )}
          />
        ) : null}
        {activeParent === "shop" ? <Browse activeTab={activeTab} request={browseRequest} onRequestHandled={clearBrowseRequest} searchOpen={false} onProductModeChange={setMarketplaceScreenMode} /> : null}
        {activeParent === "food" ? <VerticalMarketplace mode="food" onSelect={setVerticalDetail} /> : null}
        {activeParent === "hotels" ? <VerticalMarketplace mode="hotels" onSelect={setVerticalDetail} /> : null}
        {activeParent === "property" ? <VerticalMarketplace mode="property" onSelect={setVerticalDetail} /> : null}
        {activeParent === "people" ? <PeopleMarketplace mode="people" /> : null}
        {activeParent === "services" ? <ServicesMarketplace mode="tab" /> : null}
      </div>

      {verticalDetail ? <VerticalListingDetail selected={verticalDetail} setSelected={setVerticalDetail} /> : null}

      <UtilityScreen
        open={activeUtility === "messages"}
        title={t("urmall.shell.messagesTitle")}
        subtitle={t("urmall.shell.messagesSubtitle")}
        onClose={() => setActiveUtility(null)}
        hideHeader
      >
        <Messages
          active={activeUtility === "messages"}
          initialConversationId={messageConversationId}
          onInitialConversationHandled={() => setMessageConversationId("")}
          onBack={() => setActiveUtility(null)}
          onProductOpen={openProductFromUtility}
        />
      </UtilityScreen>

      <UtilityScreen
        open={activeUtility === "orders"}
        title={t("urmall.orders.title")}
        subtitle={t("urmall.orders.subtitle")}
        onClose={() => setActiveUtility(null)}
        hideHeader
      >
        <Orders active={activeUtility === "orders"} onBack={() => setActiveUtility(null)} onProductOpen={openProductFromUtility} />
      </UtilityScreen>

      <PeopleHub onRegisterBusiness={openMyBiz} />
      <ProductRequestHub />
    </div>
    </div>
    </>
  );
}

function UtilityScreen({ children, hideHeader = false, open, onClose, subtitle, title }) {
  const { t } = useI18n();
  useBodyScrollLock(open);

  useEffect(() => {
    if (!open) return undefined;

    function handleKeyDown(event) {
      if (event.key === "Escape") onClose?.();
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose, open]);

  return (
    <AppPortal>
      <aside
        aria-hidden={!open}
        inert={open ? undefined : "true"}
        className={`kt-urmall-screen-panel fixed inset-0 z-[1200] flex w-screen transform flex-col overflow-hidden bg-gray-50 shadow-2xl ${
          open ? "translate-x-0" : "translate-x-full"
        }`}
      >
        {!hideHeader ? (
          <header className="kt-header-glass flex h-16 items-center gap-3 px-3 sm:px-4">
            <AppBackTab onBack={onClose} label={t("urmall.shell.backToUrMall")} historyKey={`urmall-${title}`} useHistoryLayer={false} />
            <div className="min-w-0">
              <p className="text-xs font-black uppercase text-emerald-700">UrMall</p>
              <h2 className="truncate text-lg font-black text-gray-950">{translateUi(title)}</h2>
              {subtitle ? <p className="truncate text-xs font-bold text-gray-500">{translateUi(subtitle)}</p> : null}
            </div>
          </header>
        ) : null}
        <div className={`min-h-0 flex-1 ${hideHeader ? "overflow-hidden" : "overflow-y-auto"}`}>{children}</div>
      </aside>
    </AppPortal>
  );
}
