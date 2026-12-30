import { Suspense, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition } from "react";
import { flushSync } from "react-dom";
import { HiOutlineCamera, HiOutlineLightBulb, HiOutlineXMark } from "react-icons/hi2";

import { useAuth } from "./Backend/hooks/useAuth";
import { nativeLaunchWaitsForContent, notifyNativeAppReady, setNativeReturning, setNativeSignedIn } from "./Backend/services/nativeLaunch";
import { waitForLaunchContent } from "./Backend/services/launchContentWait";
import { MAIN_SCREEN_MOUNTED_EVENT, recordLifecycle, screenHasMounted } from "./Backend/services/lifecycleAudit";
import { installProfileAppLinks, openSharedProfile, parseProfileLinkHash, PROFILE_LINK_EVENT, takePendingProfileLink } from "./Backend/services/profileShareService";
import { NAV_TRANSITION_MS } from "./components/shared/navigationMotion";
import { isLikelySignedIn, urlCarriesSignIn } from "./Backend/services/startupSession";
import { markWelcomeSeen, shouldShowWelcome } from "./Backend/services/welcomeSlidesService";
import { useCountryChoiceExpiry } from "./Backend/hooks/useCountryChoiceExpiry";
import { useSessionSizeGuard } from "./Backend/hooks/useSessionSizeGuard";
import { useOnboarding } from "./Backend/hooks/useOnboarding";
import BottomTabs from "./components/BottomTabs";
import OnboardingFlow from "./components/onboarding/OnboardingFlow";
import Login from "./Login";
import WelcomeSlides from "./components/welcome/WelcomeSlides";
import { releaseBootIntro } from "./components/welcome/welcomeIntroBoot";
import { PageTransition } from "./components/shared/motion";
import { stopAllExploreMedia } from "./components/Explore/shared/singleMediaPlayback";
import { clearExploreScreenStack } from "./Backend/services/explore/navigationService";
import { setNotificationSeenUser } from "./Backend/services/notificationSeenStore";
import { getCurrentAccountControl, subscribeToAccountControl } from "./Backend/services/accountControlService";
import { consumeSignedOutEverywhere, markSessionContinuity, readSessionContinuity } from "./Backend/services/sessionService";
import { forgetNativePushDevice, ensurePushOnFirstRun, setNotificationNavigationReady } from "./Backend/services/pushService";
import { setVisibleMainPage } from "./Backend/services/notificationBannerService";
import { useExploreMessageStatus } from "./Backend/hooks/useExploreMessageStatus";
import { initNativeOAuth } from "./Backend/services/nativeOAuthService";
import { completeGoogleWebReturn } from "./Backend/services/googleDirectSignIn";
import AccountRestrictionNotice from "./components/shared/AccountRestrictionNotice";
import TwoFactorGate from "./components/auth/TwoFactorGate";
import { useTwoFactorCheck } from "./Backend/hooks/useTwoFactorCheck";
import GuestGateCard from "./components/shared/GuestGateCard";
import NotificationBannerHost from "./components/shared/NotificationBannerHost";
import VerificationCelebrationHost from "./components/Explore/shared/verification/VerificationCelebrationHost";
import VerificationInviteLinkHost from "./components/Explore/shared/verification/VerificationInviteLinkHost";
import RegistrationBackgroundHost from "./components/shared/RegistrationBackgroundHost";
import BiometricLockGate from "./components/Explore/SocialMenu/security/BiometricLockGate";
import AppTipsHost from "./components/shared/AppTipsHost";
import { DIRECTION_DONE_EVENT } from "./components/shared/directionCards/directionCardModel";
import { YOUR_VOICE_TIP, markSlideKnown } from "./components/shared/newUserTips";
import { useYourVoiceIntro } from "./components/shared/useYourVoiceIntro";
import OperatorPresenceHost from "./components/transport/OperatorPresenceHost";
import RecoveryPasswordSheet from "./components/auth/RecoveryPasswordSheet";
import CampaignPresentationHost from "./components/shared/CampaignPresentationHost";
import CrossServiceActivityHost from "./components/shared/CrossServiceActivityHost";
import LockedVoiceBar from "./components/shared/voice/LockedVoiceBar";
import ListingUploadPill from "./components/Marketplace/shared/ListingUploadPill";
import ScreenshotVoiceCard from "./components/shared/ScreenshotVoiceCard";
import AiAssistantHost from "./components/ai/AiAssistantHost";
import AiFloatingButton from "./components/ai/AiFloatingButton";
import { setAiSurface, surfaceForMainPage } from "./Backend/services/ai/aiSurfaceService";
import { endGuestVisit, isGuestMode } from "./Backend/services/guestModeService";
import {
  captureVisibilityInviteFromLocation,
  ensureVisibilityInviteCode,
  finalizeStoredVisibilityInvite,
  resumePendingMonimePurchases,
} from "./Backend/services/visibilityCreditService";
import { showToast } from "./Backend/services/toastService";
import { ensureExploreProfile } from "./Backend/services/explore/profileService";
import { recordProductOpen } from "./Backend/services/churn/productOpenService";
import { productForMainPage } from "./Backend/services/churn/productOpenRules";
import { setScreenInFront } from "./Backend/lib/requestScheduler";
import { preloadMainDashboardData } from "./Backend/services/dashboardPreloadService";
import { haptics, installSelectionHaptics } from "./Backend/services/feedbackService";
import { canStartNavigationGesture, navigationGesturesLocked } from "./Backend/services/gestureArbitration";
import { startGlobalNetworkToasts } from "./Backend/services/networkService";
import { markReturningUserActivity } from "./Backend/services/returningUserIntroService";
import {
  captureVisibleScreen,
  readClipboardScreenshot,
  resolveScreenshotAttachment,
} from "./Backend/services/screenshotCaptureService";
import { readDefaultMainPage } from "./Backend/services/mainDashboardPreference";
import { setFeedScrollTarget } from "./Backend/services/explore/feedMountHint";
import { REFRESH_ON_RETURN_AFTER_MS, resolveResumeDashboard, shouldRefreshOnReturn, shouldResetToDashboard } from "./Backend/services/dashboardResume";
import { createOwedRefresh, isPersonBusy, returnSurface, runQuietRefresh, runReturnRefresh, showsReturnSkeleton } from "./Backend/services/returnRefresh";
import { peekInitialExploreTab } from "./Backend/hooks/useExploreNavigation";
import { clearBrowserBackStack } from "./Backend/hooks/useBrowserBack";
import { lazyWithRetry } from "./Backend/utils/lazyWithRetry";
import LazyRouteBoundary from "./components/shared/LazyRouteBoundary";
import AppStartupSkeleton from "./components/shared/AppStartupSkeleton";
import MainSlidePreview from "./components/shared/MainSlidePreview";
import ReturnRefreshCover from "./components/shared/ReturnRefreshCover";
import { mainSlideTarget } from "./components/shared/mainSlideModel";
import { useMainScreenSlide } from "./components/shared/useMainScreenSlide";
import supabase from "./Backend/lib/supabaseClient";
import { t as i18nText } from "./i18n/index";
import { useI18n as useUiLocale } from "./i18n/index.js";

const PAGE_ORDER = ["explore", "marketplace", "transport"];
// Main screen switch: the next screen slides in, the current one slides out.
const MAIN_SLIDE_MS = NAV_TRANSITION_MS;
const LAST_PAGE_KEY = "kuntai-last-page";
const PAGE_VISITS_KEY = "kuntai-main-page-visits";
const MARKETPLACE_NAV_KEY = "kuntai-marketplace-nav";
const SCREENSHOT_PROMPT_AUTO_HIDE_MS = 12_000;
const SCREENSHOT_PROMPT_EXIT_MS = 280;
const NATIVE_SCREENSHOT_EVENTS = [
  "kuntai-native-screenshot",
  "nativeScreenshot",
  "screenshot",
];
const loadExplore = () => import("./components/Explore/Explore");
const loadMarketplace = () => import("./components/Marketplace/Marketplace");
const loadTransport = () => import("./components/transport/Transport");
const PAGE_LOADERS = {
  explore: loadExplore,
  marketplace: loadMarketplace,
  transport: loadTransport,
};
const PRELOADED_MAIN_PAGES = new Set();
// Main screens switch without the slide (see changePage).
const INSTANT_MAIN_SWITCH = true;

function normalizeMainPage(value) {
  const page = String(value || "").toLowerCase();
  if (page === "urmall") return "marketplace";
  return PAGE_ORDER.includes(page) ? page : "";
}

function canPreloadMainPages() {
  if (typeof navigator === "undefined" || navigator.onLine === false) return false;
  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const effectiveType = String(connection?.effectiveType || "").toLowerCase();
  return connection?.saveData !== true && effectiveType !== "slow-2g" && effectiveType !== "2g";
}

function getMainPageFromHash(hashValue = "") {
  const hash = String(hashValue || "").toLowerCase();
  if (hash.includes("swip") || hash.includes("urfeed") || hash.includes("connections")) return "explore";
  if (hash.includes("marketplace") || hash.includes("urmall")) return "marketplace";
  if (hash.includes("transport") || hash.includes("urride")) return "transport";
  return "";
}

function readLastMainPage() {
  try {
    return normalizeMainPage(localStorage.getItem(LAST_PAGE_KEY)) || "explore";
  } catch {
    return "explore";
  }
}

function pageVisitsKey(userId = "") {
  return userId ? `${PAGE_VISITS_KEY}:${userId}` : PAGE_VISITS_KEY;
}

function readPageVisitCounts(userId = "") {
  try {
    const value = JSON.parse(localStorage.getItem(pageVisitsKey(userId)) || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

function readFrequentMainPage(userId = "") {
  const counts = readPageVisitCounts(userId);
  const ranked = PAGE_ORDER
    .map((item) => ({ page: item, visits: Number(counts[item] || 0) }))
    .filter((item) => item.visits > 0)
    .sort((first, second) => second.visits - first.visits);
  return ranked[0]?.page || "";
}

function recordMainPageVisit(page, userId = "") {
  const normalized = normalizeMainPage(page);
  if (!normalized) return;

  try {
    const counts = readPageVisitCounts(userId);
    localStorage.setItem(pageVisitsKey(userId), JSON.stringify({
      ...counts,
      [normalized]: Number(counts[normalized] || 0) + 1,
    }));
    if (userId) {
      const globalCounts = readPageVisitCounts();
      localStorage.setItem(PAGE_VISITS_KEY, JSON.stringify({
        ...globalCounts,
        [normalized]: Number(globalCounts[normalized] || 0) + 1,
      }));
    }
    localStorage.setItem(LAST_PAGE_KEY, normalized);
  } catch {
    // Navigation should never depend on storage availability.
  }
}

function readPreferredMainPage(fallback = "", userId = "") {
  return readFrequentMainPage(userId) || readFrequentMainPage() || normalizeMainPage(fallback) || readLastMainPage();
}

function clearBrowserHash() {
  if (!window.location.hash) return;
  window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
}

function readStoredMarketplaceNav() {
  try {
    const value = JSON.parse(sessionStorage.getItem(MARKETPLACE_NAV_KEY) || "null");
    if (value && typeof value === "object" && value.root) {
      return { root: value.root, sub: value.sub || null };
    }
  } catch {
    // Fall through to the default landing surface.
  }
  return { root: "marketplace", sub: null };
}

// Full-screen "Signing you in…" while a sign-in from a link is checked.
function SigningInScreen() {
  useUiLocale();
  return (
    <div role="status" aria-live="polite" className="kt-mobile-viewport fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-slate-100">
      <span className="h-9 w-9 animate-spin rounded-full border-4 border-slate-300 border-t-slate-900" aria-hidden="true" />
      <p className="text-sm font-semibold text-slate-700">{i18nText("auth.signingYouIn")}</p>
    </div>
  );
}

function AppLoading({ page = "explore", marketplaceSub = "" }) {
  useUiLocale();
  const [showPatienceNotice, setShowPatienceNotice] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setShowPatienceNotice(true), 6000);
    return () => window.clearTimeout(timer);
  }, []);

  // A long wait gets the same neutral notice whatever the cause. A lost
  // connection is announced by the global network toast, so the loading
  // screen never adds a second offline message of its own.
  const notice = showPatienceNotice ? (
    <div className="kt-route-transition rounded-2xl border border-sky-200 bg-sky-50 px-4 py-4 text-center shadow-sm">
      <p className="text-sm font-semibold leading-6 text-slate-700">
        {i18nText("appLoading.slowNetwork")}
      </p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="kt-pressable mx-auto mt-3 inline-flex h-10 items-center justify-center rounded-2xl bg-slate-950 px-5 text-sm font-black text-white"
      >
        {i18nText("appLoading.refresh")}
      </button>
    </div>
  ) : null;

  return (
    <AppStartupSkeleton
      page={page}
      marketplaceSub={marketplaceSub}
      notice={notice}
    />
  );
}

export default function App() {
  useUiLocale();
  const { user, loading } = useAuth();
  // Read once at startup, before auth restores: is there a saved sign-in?
  const [startupLikelySignedIn] = useState(() => isLikelySignedIn({
    storage: typeof window !== "undefined" ? window.localStorage : null,
    location: typeof window !== "undefined" ? window.location : null,
  }));
  // Opened from a Google / Apple / email sign-in link: until the account check
  // finishes, show "Signing you in…" rather than the Explore skeleton (a new
  // account goes to onboarding next, not to Explore).
  const authReturnPendingRef = useRef(
    typeof window !== "undefined" && urlCarriesSignIn(window.location),
  );
  // First launch on this install, signed out: the welcome slides cover Login
  // until they are finished or skipped (welcomeSlidesService.js).
  const [welcomeOpen, setWelcomeOpen] = useState(() => typeof window !== "undefined" && shouldShowWelcome({
    storage: window.localStorage,
    location: window.location,
  }));
  // From "Get started" or Skip: the welcome screen moves off while sign-in
  // slides in beneath it, both at once.
  const [welcomeLeaving, setWelcomeLeaving] = useState(false);
  const {
    profile: onboardingProfile,
    loading: onboardingLoading,
    refresh: refreshOnboarding,
    checked: onboardingChecked,
    isComplete: onboardingComplete,
  } = useOnboarding(user);
  const [page, setPage] = useState(() => {
    // Order: an explicit deep link (hash) wins, then the user's chosen default
    // main dashboard, then the last dashboard they were on ("auto").
    return getMainPageFromHash(window.location.hash) || readDefaultMainPage() || readLastMainPage();
  });
  // Main screens stay alive after their first visit (hidden, inactive), so
  // moving between Explore, UrMall and UrRide is a slide, not a rebuild.
  // The screen being slid out during a switch ({ page, direction, top }).
  const [leavingPage, setLeavingPage] = useState(null);
  const leavingTimerRef = useRef(null);
  const pageScrollRef = useRef({});
  // Bumped by LazyRouteBoundary after a chunk-load failure to build fresh lazy
  // modules (React caches a failed import, so a new factory is what retries).
  const [chunkReloadKey, setChunkReloadKey] = useState(0);
  const pages = useMemo(
    () => ({
      explore: lazyWithRetry(loadExplore),
      marketplace: lazyWithRetry(loadMarketplace),
      transport: lazyWithRetry(loadTransport),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- recreate only to retry a failed chunk
    [chunkReloadKey],
  );
  // A Swip tab handoff hides or shows the global bottom tabs, which re-renders
  // App. Keep every dashboard out of that render when its own props are the
  // same; re-rendering Explore at the end of the handoff made Swip look as if
  // it had loaded a second time.
  const Explore = useMemo(() => memo(pages.explore), [pages]);
  const Marketplace = useMemo(() => memo(pages.marketplace), [pages]);
  const Transport = useMemo(() => memo(pages.transport), [pages]);
  const [mainPageDirection, setMainPageDirection] = useState("forward");
  const [exploreFullScreen, setExploreFullScreen] = useState(false);
  const [marketplaceNav, setMarketplaceNav] = useState(readStoredMarketplaceNav);
  const [marketplaceActivityOpen, setMarketplaceActivityOpen] = useState(false);
  const [transportActivityOpen, setTransportActivityOpen] = useState(false);
  const [transportAreaRequest, setTransportAreaRequest] = useState(null);
  // Shown from a tap on Locate until UrRide has opened the map over it.
  const [areaViewCover, setAreaViewCover] = useState(false);
  const [transportNavigationRequest, setTransportNavigationRequest] = useState(null);
  const [mainPageBadges, setMainPageBadges] = useState({ marketplace: 0, transport: 0 });
  const [onboardingReveal, setOnboardingReveal] = useState(null);
  // The landing surface the user picked on the last onboarding step. Held in a
  // ref so it survives the reveal effect re-running before the refreshed
  // profile metadata arrives, which otherwise fell back to Explore.
  const pendingLandingRef = useRef("");
  // True while the last screen shown was Login, so the first account check
  // after signing in keeps Login on screen instead of the startup skeleton.
  const loginShownRef = useRef(false);
  const [accountControl, setAccountControl] = useState(null);
  // Bumped when KunThai returns from a long time in the background: the main
  // dashboards remount, so inner screens (messages, settings, profiles) close.
  const [dashboardResumeKey, setDashboardResumeKey] = useState(0);
  const resetToDashboardRef = useRef(null);
  resetToDashboardRef.current = () => {
    const target = resolveResumeDashboard({
      explicitDefault: readDefaultMainPage(),
      primarySurface: onboardingProfile?.primarySurface,
    });
    clearBrowserBackStack();
    clearBrowserHash();
    setExploreFullScreen(false);
    setMarketplaceNav({ root: "marketplace", sub: null });
    setMarketplaceActivityOpen(false);
    setTransportActivityOpen(false);
    setTransportAreaRequest(null);
    setTransportNavigationRequest(null);
    setMainPageDirection("forward");
    setPage(target);
    setDashboardResumeKey((current) => current + 1);
    return target === "explore" ? peekInitialExploreTab() : target;
  };
  // The skeleton while the main screen in front refreshes, back after a few
  // minutes away (returnRefresh.js): { id, surface, leaving }.
  const [returnCover, setReturnCover] = useState(null);
  const returnCoverIdRef = useRef(0);
  const startReturnRefreshRef = useRef(null);
  const endReturnRefreshRef = useRef(null);
  // A refresh there was no internet for: made quietly once it is back.
  const [owedRefresh] = useState(() => createOwedRefresh({ afterMs: REFRESH_ON_RETURN_AFTER_MS }));
  startReturnRefreshRef.current = (openedSurface = "") => {
    const surface = openedSurface || returnSurface({ page, innerScreenOpen: bottomTabsHiddenRef.current });
    // Swip plays on at once; something is open over the screen, half typed, or
    // there is no internet to get anything new with: it stays as it was left.
    if (navigator.onLine === false) owedRefresh.owe();
    if (!showsReturnSkeleton(surface) || leavingPage || navigator.onLine === false || isPersonBusy()) return;
    owedRefresh.clear();
    returnCoverIdRef.current += 1;
    const id = returnCoverIdRef.current;
    const startedAt = Date.now();
    // Drawn now, before the old content is seen again.
    flushSync(() => setReturnCover({ id, surface }));
    window.scrollTo({ top: 0, behavior: "instant" });
    // A dashboard opened anew has to be built before it can refresh.
    window.setTimeout(async () => {
      await runReturnRefresh(surface);
      if (returnCoverIdRef.current !== id) return;
      recordLifecycle("return-refresh", surface, `${Date.now() - startedAt} ms`);
      endReturnRefreshRef.current?.();
    }, openedSurface ? 80 : 0);
  };
  endReturnRefreshRef.current = () => {
    returnCoverIdRef.current += 1;
    setReturnCover((current) => (current ? { ...current, leaving: true } : null));
  };
  useEffect(() => {
    if (!returnCover?.leaving) return undefined;
    const timer = window.setTimeout(() => setReturnCover(null), 220);
    return () => window.clearTimeout(timer);
  }, [returnCover]);
  // Another main screen chosen meanwhile: the skeleton belonged to the last.
  const returnCoverPage = returnCover
    ? ["marketplace", "transport"].includes(returnCover.surface) ? returnCover.surface : "explore"
    : "";
  useEffect(() => {
    if (returnCoverPage && returnCoverPage !== page) endReturnRefreshRef.current?.();
  }, [page, returnCoverPage]);
  const appGestureRef = useRef(null);
  const mainPanelRefs = useRef({});
  const mainSlideTokenRef = useRef(null);
  const queuedPageRef = useRef("");
  const changePageRef = useRef(null);
  // The screen the app has settled on: it becomes the active one (media,
  // scroll listeners, refreshes) only once the slide to it has finished.
  // Flipping `active` at the tap re-rendered both screens before the slide
  // could start (0.3-0.5 s on a mid-range phone); after it, nothing moves.
  const [settledPage, setSettledPage] = useState(page);
  useEffect(() => {
    if (!leavingPage) setSettledPage(page);
  }, [leavingPage, page]);
  const mainSpacerRef = useRef(null);
  // The tab last chosen. It lights up at the tap; the screen itself is built
  // as a React transition, which React does in small pieces and drops if
  // another tab is chosen first. Built in one go, each switch froze a Galaxy
  // A06 for ~0.3 s, and quick taps landed in those freezes and were lost.
  const [tabPage, setTabPage] = useState(page);
  const tabPageRef = useRef(page);
  const [pageSwitchPending, startPageSwitch] = useTransition();
  useEffect(() => {
    // Moved by something other than a tab (a link, a notification, a reset).
    if (pageSwitchPending) return;
    tabPageRef.current = page;
    setTabPage(page);
  }, [page, pageSwitchPending]);
  // Set further down, once it is known (a full-screen view hides the tabs).
  const bottomTabsHiddenRef = useRef(false);
  // The finger slide between the main screens. The tab lights up as the
  // finger lets go; the screen itself is switched once the slide has ended.
  const { previewRef: slidePreviewRef, slide: mainSlide } = useMainScreenSlide({
    contextKey: `${user?.id || ""}:${dashboardResumeKey}`,
    page,
    panelRefs: mainPanelRefs,
    onChoose: (nextPage) => {
      haptics.light();
      markSlideKnown(window.localStorage, user?.id);
      pageScrollRef.current[page] = window.scrollY || 0;
      tabPageRef.current = nextPage;
      setTabPage(nextPage);
    },
    onSwitch: (nextPage) => {
      mainSlide.remember(page);
      startPageSwitch(() => {
        setMainPageDirection(PAGE_ORDER.indexOf(nextPage) >= PAGE_ORDER.indexOf(page) ? "forward" : "backward");
        setPage(nextPage);
      });
    },
  });
  const changePage = useCallback((nextPage) => {
    // Chosen in the last moment of a finger slide: it follows the landing.
    const settlingTo = mainSlide.settlingTo();
    if (settlingTo) {
      queuedPageRef.current = nextPage === settlingTo ? "" : nextPage;
      return;
    }
    // Chosen while a slide runs: it follows once the slide has landed.
    // Cutting the slide short jumped the screens (it looked like a reload
    // when the tabs were tapped quickly one after another).
    if (leavingPage) {
      queuedPageRef.current = nextPage === page ? "" : nextPage;
      return;
    }
    if (!nextPage || (INSTANT_MAIN_SWITCH ? nextPage === tabPageRef.current : nextPage === page)) {
      return;
    }

    // A short vibration confirms every move between the three main screens
    // (Explore / UrMall / UrRide), whether by bottom tab or swipe.
    haptics.light();
    mainSlide.reset();

    const currentIndex = PAGE_ORDER.indexOf(page);
    const nextIndex = PAGE_ORDER.indexOf(nextPage);
    const direction = nextIndex >= currentIndex ? "forward" : "backward";

    // The switch is instant: the old screen is dropped and the next one shown
    // (2026-11-03). The slide kept both whole screens alive, each its own
    // full-screen layer, with the next drawn off to the side first; tapping
    // the tabs quickly, an iPhone 13 had its page ended by WebKit within a
    // minute, while the same build without the slide ran without a restart.
    // The slide code below stays unused for now.
    if (INSTANT_MAIN_SWITCH) {
      if (tabPageRef.current === page) {
        pageScrollRef.current[page] = window.scrollY || 0;
        // How it looks now, for a finger slide back to it.
        mainSlide.remember(page, !bottomTabsHiddenRef.current);
      }
      tabPageRef.current = nextPage;
      setTabPage(nextPage);
      startPageSwitch(() => {
        setMainPageDirection(direction);
        setPage(nextPage);
      });
      return;
    }
    pageScrollRef.current[page] = window.scrollY || 0;
    setMainPageDirection(direction);
    setPage(nextPage);
    // The current screen slides out (pinned where it was scrolled) while the
    // next one slides in over it.
    // A screen swiped away a moment ago and chosen again mid-slide comes back
    // without its old drag offset.
    const incoming = mainPanelRefs.current[nextPage];
    if (incoming) {
      incoming.style.transition = "";
      incoming.style.transform = "";
      incoming.style.removeProperty("--kt-drag-x");
    }
    // Mid-slide the current screen is a window with its own scroll.
    const panel = mainPanelRefs.current[page];
    const scrollY = leavingPage && panel ? panel.scrollTop : window.scrollY || 0;
    pageScrollRef.current[page] = scrollY;
    window.clearTimeout(leavingTimerRef.current);
    // "pending": the next screen is drawn once off to the side (a heavy screen
    // such as Explore needs that first frame); the slide starts after it.
    setLeavingPage({ page, to: nextPage, direction, scrollY, phase: "pending" });
    setMainPageDirection(direction);
    setPage(nextPage);
  }, [leavingPage, mainSlide, page]);
  changePageRef.current = changePage;
  // Explore is rebuilt on each return to it: tell UrFeed where it will be
  // scrolled to, so its first frame draws just the posts around there.
  if (page !== "explore") setFeedScrollTarget(pageScrollRef.current.explore || 0);
  const userId = user?.id || "";
  const guestSession = Boolean(user?.is_anonymous);
  // Does this account still owe its authenticator code? (useTwoFactorCheck)
  const { status: twoFactorStatus, pass: passTwoFactor } = useTwoFactorCheck(user?.id || "", { guest: guestSession });
  const twoFactorPassed = twoFactorStatus === "open";
  setNotificationSeenUser(userId);

  // Native uses this flag when the app resumes after a long absence.
  useEffect(() => {
    if (loading) return;
    setNativeSignedIn(Boolean(user && !guestSession));
  }, [loading, user, guestSession]);

  // Returning installs can hand off directly from the native logo to the app.
  // While the welcome is on screen this is a new user's phone: no logo at the
  // next start (the app's storage can be cleared without the native side's).
  useEffect(() => {
    setNativeReturning(!welcomeOpen || Boolean(user));
  }, [welcomeOpen, user]);

  // The start page may have drawn the welcome screen's opening already
  // (welcomeIntroBoot.js). With no welcome screen to take it over, it fades
  // away rather than cover the app.
  useEffect(() => {
    if (!welcomeOpen || user) releaseBootIntro(window);
  }, [welcomeOpen, user]);

  // Any sign-in on this device (a guest visit too) means the welcome slides
  // are never needed again.
  useEffect(() => {
    if (!user) return;
    markWelcomeSeen(window.localStorage);
    setWelcomeOpen(false);
  }, [user]);

  // Explore and UrMall already paint their layout during auth restoration.
  // UrRide's startup fallback is empty, so wait for its screen to mount.
  // On an iPhone the logo then waits (up to a few seconds) until the screen
  // shows its content rather than its skeleton (launchContentWait.js).
  useEffect(() => {
    const frames = [];
    let timer = 0;
    let done = false;
    let cancelled = false;
    const notifyAfterFrames = () => {
      if (cancelled) return;
      frames.push(window.requestAnimationFrame(() => {
        frames.push(window.requestAnimationFrame(() => notifyNativeAppReady()));
      }));
    };
    const notifyAfterPaint = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      window.removeEventListener(MAIN_SCREEN_MOUNTED_EVENT, notifyAfterPaint);
      if (nativeLaunchWaitsForContent()) waitForLaunchContent().then(notifyAfterFrames);
      else notifyAfterFrames();
    };
    if (page !== "transport" || !startupLikelySignedIn || screenHasMounted()) {
      notifyAfterPaint();
    } else {
      window.addEventListener(MAIN_SCREEN_MOUNTED_EVENT, notifyAfterPaint);
      timer = window.setTimeout(notifyAfterPaint, 3000);
    }
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener(MAIN_SCREEN_MOUNTED_EVENT, notifyAfterPaint);
      frames.forEach((frame) => window.cancelAnimationFrame(frame));
    };
    // Once per start.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Each main screen keeps its own scroll position. While a switch slides,
  // both screens are phone-sized windows (kt-main-window), each scrolled to
  // where it was. Sliding the whole page instead (Explore's feed is ~13,000px)
  // gave iOS a layer so tall that it only paints the tiles on screen, so the
  // incoming page slid in blank and the leaving one flashed blank as it was
  // pinned. The spacer keeps the page as tall as the incoming screen, so the
  // window scroll stays put and nothing moves when the slide ends.
  useLayoutEffect(() => {
    const spacer = mainSpacerRef.current;
    const target = pageScrollRef.current[page] || 0;
    if (!leavingPage) {
      if (spacer) spacer.style.height = "";
      // A screen that left by finger swipe is hidden now: drop its drag offset.
      Object.entries(mainPanelRefs.current).forEach(([panelPage, node]) => {
        if (!node || panelPage === page) return;
        node.style.transition = "";
        node.style.transform = "";
        node.style.removeProperty("--kt-drag-x");
      });
      window.scrollTo(0, target);
      return;
    }
    if (leavingPage.phase === "running") {
      // A finger-swiped screen held its drag offset inline; dropped in the
      // same commit as the leave class, so it slides on from there.
      const leaving = mainPanelRefs.current[leavingPage.page];
      if (leaving) {
        leaving.style.transition = "";
        leaving.style.transform = "";
      }
      return;
    }
    if (leavingPage.phase !== "pending") return;
    const entering = mainPanelRefs.current[page];
    const leaving = mainPanelRefs.current[leavingPage.page];
    if (entering) {
      if (spacer) spacer.style.height = `${entering.scrollHeight}px`;
      entering.scrollTop = target;
    }
    if (leaving) leaving.scrollTop = leavingPage.scrollY;
    window.scrollTo(0, target);
  }, [page, leavingPage]);

  useEffect(() => () => window.clearTimeout(leavingTimerRef.current), []);

  // Start the slide only once the incoming screen has painted off to the side,
  // so the whole slide is seen even when that screen is heavy to draw.
  useEffect(() => {
    if (leavingPage?.phase !== "pending") return undefined;
    let second = 0;
    const first = window.requestAnimationFrame(() => {
      second = window.requestAnimationFrame(() => {
        setLeavingPage((current) => (current && current.phase === "pending" ? { ...current, phase: "running" } : current));
        window.clearTimeout(leavingTimerRef.current);
        const entering = mainPanelRefs.current[leavingPage.to];
        const token = {};
        mainSlideTokenRef.current = token;
        // Land the switch when the slide (a CSS transition, index.css) has
        // really ended: a busy phone can start it late, and a fixed timer then
        // cut it short. The timer only backs up a missing event.
        const finish = () => {
          entering?.removeEventListener("transitionend", onEnd);
          // A slide replaced by a newer switch ends nothing.
          if (mainSlideTokenRef.current !== token) return;
          window.clearTimeout(leavingTimerRef.current);
          // Settle on the offset the incoming window shows now: its content
          // can change height as it becomes active, and the browser keeps
          // the view anchored inside the window while it slides.
          if (entering) pageScrollRef.current[leavingPage.to] = entering.scrollTop;
          setLeavingPage((current) => (current && current.to === leavingPage.to && current.page === leavingPage.page ? null : current));
          // A screen tapped during the slide follows: see the effect below.
        };
        const onEnd = (event) => {
          if (event.target === entering && event.propertyName === "transform") finish();
        };
        entering?.addEventListener("transitionend", onEnd);
        leavingTimerRef.current = window.setTimeout(finish, MAIN_SLIDE_MS + 500);
      });
    });
    return () => {
      window.cancelAnimationFrame(first);
      window.cancelAnimationFrame(second);
    };
    // Keyed on each switch, not on the phase: a screen chosen just after the
    // slide started (before React drew "running") arrives as "pending" again,
    // and a phase-keyed effect would not re-run, leaving it parked off-screen.
  }, [leavingPage]);

  // A screen tapped while a slide ran follows once that slide has landed and
  // committed, with this render's changePage. Called from the slide's own
  // callback it could still see the old slide on a busy phone, put the tap
  // back in the queue, and nothing ever ran it: the tab "did not respond".
  useEffect(() => {
    if (leavingPage) return;
    const queued = queuedPageRef.current;
    queuedPageRef.current = "";
    if (queued && queued !== page) changePage(queued);
  }, [leavingPage, page, changePage]);

  // UrRide takes the area request (and opens the map) as soon as it can; the
  // cover leaves two frames later, once the map has painted. Never longer
  // than 4 s, whatever happens.
  useEffect(() => {
    if (!areaViewCover) return undefined;
    const safety = window.setTimeout(() => setAreaViewCover(false), 4000);
    if (transportAreaRequest) return () => window.clearTimeout(safety);
    let second = 0;
    const first = window.requestAnimationFrame(() => {
      second = window.requestAnimationFrame(() => setAreaViewCover(false));
    });
    return () => {
      window.clearTimeout(safety);
      window.cancelAnimationFrame(first);
      window.cancelAnimationFrame(second);
    };
  }, [areaViewCover, transportAreaRequest]);

  // Switches, tabs, radios, checkboxes and pickers give one tiny tick app-wide.
  useEffect(() => installSelectionHaptics(), []);

  useLayoutEffect(() => {
    if (!userId || guestSession || !onboardingComplete || !twoFactorPassed) {
      return undefined;
    }

    const now = Date.now();
    markReturningUserActivity(userId, now);

    let backgroundedAt = 0;
    let quietTimer = 0;

    // The internet is back (or KunThai is, with it): UrFeed, Connections and
    // UrRide bring in what they missed, with no skeleton and without moving
    // what is on the screen. A moment later, so it goes after everything else
    // that listens for the connection.
    function refreshIfOwed() {
      window.clearTimeout(quietTimer);
      quietTimer = window.setTimeout(() => {
        if (!owedRefresh.collect({ online: navigator.onLine !== false, visible: !document.hidden })) return;
        recordLifecycle("quiet-refresh", "internet back");
        runQuietRefresh();
      }, 0);
    }
    if (navigator.onLine === false) owedRefresh.wentOffline();

    function markAway() {
      backgroundedAt = Date.now();
      markReturningUserActivity(userId, backgroundedAt);
    }

    function handleVisibilityChange() {
      if (document.hidden) {
        markAway();
        return;
      }

      const returnedAt = Date.now();
      const awayMs = backgroundedAt ? returnedAt - backgroundedAt : 0;
      // Away a long time (dashboardResume.js, 30 minutes): open the
      // preferred dashboard with a clean Back stack. Live trips and
      // navigation hold this off. In the iOS / Android app the native side
      // starts KunThai fresh under one splash instead (longAwayRestart.js),
      // so this is for the web only.
      if (!window.__ktNativeQuietReload && shouldResetToDashboard(awayMs)) {
        startReturnRefreshRef.current?.(resetToDashboardRef.current?.());
      } else if (shouldRefreshOnReturn(awayMs)) {
        // Away a few minutes (5): the main screen in front shows its skeleton
        // while it gets everything new. No logo. Shorter breaks carry on.
        startReturnRefreshRef.current?.();
      }
      // No logo intro on return: the KunThai splash is only for a fresh start.
      markReturningUserActivity(userId, returnedAt);
      backgroundedAt = 0;
      if (navigator.onLine === false) owedRefresh.wentOffline();
      else refreshIfOwed();
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", markAway);
    window.addEventListener("offline", owedRefresh.wentOffline);
    window.addEventListener("online", refreshIfOwed);
    return () => {
      window.clearTimeout(quietTimer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pagehide", markAway);
      window.removeEventListener("offline", owedRefresh.wentOffline);
      window.removeEventListener("online", refreshIfOwed);
    };
  }, [guestSession, onboardingComplete, owedRefresh, twoFactorPassed, userId]);

  useEffect(() => {
    captureVisibilityInviteFromLocation();
  }, []);

  // Mobile money (Monime payment codes) is collected in-app. ProfileHeaderCard
  // polls while its sheet is open, but paying means leaving for the phone
  // dialler — which suspends that poll — so a purchase can be paid with nobody
  // listening. Card payments leave for Monime's hosted checkout entirely and
  // return as a fresh load. Settle any such purchase on app open and whenever
  // the app is brought back to the front.
  useEffect(() => {
    if (guestSession || !userId) return undefined;

    let cancelled = false;
    let retryTimer = null;

    // Card payments (Monime hosted checkout) come back here as a fresh page
    // load with ?creditPayment=success|cancelled. Strip the params, and on a
    // success keep settling for a little while — Monime can take a few seconds
    // to mark the checkout session completed.
    const returnParams = new URLSearchParams(window.location.search);
    const cardReturn = returnParams.get("creditPayment");
    if (cardReturn) {
      returnParams.delete("creditPayment");
      returnParams.delete("creditPurchase");
      const query = returnParams.toString();
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`);
      if (cardReturn === "cancelled") showToast(i18nText("profile.cardPaymentCancelled"), "info");
    }
    let cardRetriesLeft = cardReturn === "success" ? 6 : 0;

    async function settlePaidPurchases() {
      const result = await resumePendingMonimePurchases();
      if (cancelled) return;
      if (!result?.granted) {
        if (cardRetriesLeft > 0 && result?.pending) {
          cardRetriesLeft -= 1;
          retryTimer = window.setTimeout(settlePaidPurchases, 4000);
        }
        return;
      }
      cardRetriesLeft = 0;

      window.dispatchEvent(new CustomEvent("kuntai-visibility-credits-updated"));
      showToast(
        `+${Number(result.credits || 0)} credits added`,
        "success",
        { title: cardReturn === "success" ? i18nText("profile.creditCard") : i18nText("ui.literals.kff0075d7f19c") },
      );
    }

    function settleOnReturn() {
      if (document.visibilityState === "visible") settlePaidPurchases();
    }

    settlePaidPurchases();
    document.addEventListener("visibilitychange", settleOnReturn);
    return () => {
      cancelled = true;
      window.clearTimeout(retryTimer);
      document.removeEventListener("visibilitychange", settleOnReturn);
    };
  }, [guestSession, userId]);

  // One network announcer for the whole app: offline, back online and slow
  // connection all arrive as the same toast, in every section.
  useEffect(() => startGlobalNetworkToasts({
    showToast,
    messages: () => ({
      title: i18nText("ui.literals.kd589e58dce1b"),
      offline: i18nText("common.offlineBanner"),
      backOnline: i18nText("common.backOnline"),
      slow: i18nText("common.networkUnstable"),
    }),
  }), []);

  // The inviter's credit is only granted once the invited account is fully
  // created and has landed on a dashboard (onboarding complete). Gating the
  // finalize call on onboardingComplete — not just sign-in — enforces that on
  // the client; the server RPC re-checks the same condition.
  useEffect(() => {
    if (!userId || guestSession || !onboardingComplete) return;

    // Warm the sharer's own invite code so every share link this session can be
    // stamped with it synchronously (see appendVisibilityReferral).
    ensureVisibilityInviteCode();

    finalizeStoredVisibilityInvite(userId)
      .then((result) => {
        if (result?.status === "credited" && Number(result.creditsAwarded || 0) > 0) {
          showToast("Invite reward granted", "success", {
            title: i18nText("ui.literals.kc4f06bac9541"),
          });
        }
      })
      .catch(() => {});
  }, [guestSession, userId, onboardingComplete]);

  // Every fully onboarded KunThai account gets one shared public identity,
  // regardless of whether its first dashboard is Explore, UrMall, or UrRide.
  // This keeps UrFeed people discovery complete for returning/legacy accounts
  // that may have reached another dashboard before Explore was initialized.
  useEffect(() => {
    if (!userId || guestSession || !onboardingComplete) return;
    ensureExploreProfile(user).catch(() => {});
  }, [guestSession, onboardingComplete, user, userId]);

  // A guest visit lives for one tab session only. When the tab was closed and
  // the visitor returns with a leftover anonymous session, the visit ends
  // automatically: the anonymous account is deleted and Login is shown.
  useEffect(() => {
    if (user?.is_anonymous && !isGuestMode()) {
      endGuestVisit();
    }
  }, [user]);

  const updateMarketplaceBadge = useCallback((count) => {
    setMainPageBadges((current) => current.marketplace === count ? current : { ...current, marketplace: count });
  }, []);

  const updateTransportBadge = useCallback((count) => {
    setMainPageBadges((current) => current.transport === count ? current : { ...current, transport: count });
  }, []);

  // Explore's tab counts new Explore messages, like UrMall's and UrRide's
  // tabs count theirs (the same count as the Messages icon in Explore).
  const exploreMessageStatus = useExploreMessageStatus(guestSession ? "" : userId);
  const tabBadges = useMemo(
    () => ({ ...mainPageBadges, explore: exploreMessageStatus.unreadCount }),
    [exploreMessageStatus.unreadCount, mainPageBadges],
  );

  useEffect(() => {
    setVisibleMainPage(page);
  }, [page]);

  useEffect(() => {
    Promise.resolve(PAGE_LOADERS[page]?.())
      .then(() => PRELOADED_MAIN_PAGES.add(page))
      .catch(() => {
        // Suspense and the root error boundary own the visible retry path.
      });
  }, [page]);

  useEffect(() => {
    if (!onboardingComplete || !twoFactorPassed || !canPreloadMainPages()) return undefined;

    let cancelled = false;
    let startTimer = null;
    let idleHandle = null;
    const pendingPages = PAGE_ORDER.filter(
      (candidate) => candidate !== page && !PRELOADED_MAIN_PAGES.has(candidate),
    );

    const scheduleNext = () => {
      if (cancelled || !pendingPages.length || !canPreloadMainPages()) return;

      const preloadNext = () => {
        if (cancelled || document.visibilityState === "hidden") return;
        const nextPage = pendingPages.shift();
        if (!nextPage) return;

        PRELOADED_MAIN_PAGES.add(nextPage);
        Promise.resolve(PAGE_LOADERS[nextPage]?.())
          .then(() => preloadMainDashboardData(nextPage, { userId }))
          .catch(() => {
            // Navigation still has its regular Suspense/loading path if a
            // speculative preload fails.
            PRELOADED_MAIN_PAGES.delete(nextPage);
          })
          .finally(scheduleNext);
      };

      if (typeof window.requestIdleCallback === "function") {
        idleHandle = window.requestIdleCallback(preloadNext, { timeout: 2200 });
      } else {
        idleHandle = window.setTimeout(preloadNext, 650);
      }
    };

    // Give the visible dashboard priority, then fetch one inactive main chunk
    // per idle period. Hidden screens are not mounted, so they cannot start
    // subscriptions, media, GPS, or other background side effects.
    startTimer = window.setTimeout(scheduleNext, 700);

    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
      if (idleHandle == null) return;
      if (typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(idleHandle);
      else window.clearTimeout(idleHandle);
    };
  }, [onboardingComplete, page, twoFactorPassed, userId]);

  // The seller dashboard's own data goes ahead of Explore's and the badges',
  // and so do the operators near the person while UrRide is in front.
  const screenInFront = page === "marketplace" && marketplaceNav.sub === "business" ? "seller" : page === "transport" ? "transport" : "";
  useLayoutEffect(() => {
    setScreenInFront(screenInFront);
  }, [screenInFront]);

  useEffect(() => {
    try {
      sessionStorage.setItem(MARKETPLACE_NAV_KEY, JSON.stringify(marketplaceNav));
    } catch {
      // Navigation should never depend on storage availability.
    }
  }, [marketplaceNav]);

  useEffect(() => {
    stopAllExploreMedia();
    setMarketplaceActivityOpen(false);
    setTransportActivityOpen(false);
    recordMainPageVisit(page, userId);
    // Keep KAI aware of which surface the person is standing in, so an
    // assistant opened from anywhere answers in the right context.
    setAiSurface({ surface: surfaceForMainPage(page), screen: "" });
    if (page !== "explore" && /#\/?(swip|urfeed|connections)/i.test(window.location.hash || "")) {
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    }
  }, [page, userId]);

  // Churn intelligence: record which sector was opened today (Explore, UrMall
  // buyer or seller side, UrRide). Also on coming back to the app, so someone
  // who leaves it open across days still counts. Throttled to once a UTC day.
  const openedProduct = productForMainPage(page, marketplaceNav.sub || "");
  useEffect(() => {
    if (!userId || !openedProduct) return undefined;
    void recordProductOpen(openedProduct, userId);
    const onVisible = () => {
      if (document.visibilityState === "visible") void recordProductOpen(openedProduct, userId);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [openedProduct, userId]);

  useEffect(() => {
    if (!userId || !onboardingComplete) return;

    // A hard refresh in the same tab keeps the continuity marker, so the
    // user stays exactly where they were. Only a fresh sign-in (or account
    // switch) resets navigation and picks a landing page.
    const sameBrowserSession = readSessionContinuity() === userId;
    markSessionContinuity(userId);
    if (sameBrowserSession) return;

    stopAllExploreMedia();
    clearExploreScreenStack();
    setExploreFullScreen(false);
    setMarketplaceNav({ root: "marketplace", sub: null });
    setMarketplaceActivityOpen(false);
    setTransportActivityOpen(false);
    setTransportAreaRequest(null);
    const hashPage = getMainPageFromHash(window.location.hash);
    // The freshly chosen landing surface wins over everything, even if the
    // refreshed profile metadata has not propagated yet.
    const pendingLanding = pendingLandingRef.current;
    // On a fresh sign-in honor the user's explicit "open first" choice
    // (primarySurface) ahead of the most-frequented-page heuristic — the first
    // app render records an Explore visit that would otherwise always win.
    // The default dashboard picked in Settings beats both of those; only a
    // just-finished onboarding choice or a deep link outranks it.
    const chosenSurface = normalizeMainPage(onboardingProfile?.primarySurface);
    const preferredPage = pendingLanding || hashPage || readDefaultMainPage() || chosenSurface || readPreferredMainPage("", userId);
    if (pendingLanding) pendingLandingRef.current = "";
    setPage(preferredPage);
    if (!hashPage) clearBrowserHash();
  }, [onboardingComplete, onboardingProfile?.primarySurface, onboardingReveal, userId]);

  useEffect(() => {
    let active = true;
    if (!userId) {
      setAccountControl(null);
      return undefined;
    }
    const unsubscribe = subscribeToAccountControl(userId, (control) => {
      if (active) setAccountControl(control);
    });
    getCurrentAccountControl(userId)
      .then((control) => { if (active) setAccountControl(control); })
      .catch(() => { if (active) setAccountControl(null); });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [userId]);

  useEffect(() => {
    if (!onboardingReveal || !onboardingComplete) return undefined;
    const timeout = window.setTimeout(() => setOnboardingReveal(null), 900);
    return () => window.clearTimeout(timeout);
  }, [onboardingComplete, onboardingReveal]);

  // A country picked in Settings resets after KunThai has been unused for a
  // while (countryChoice.js).
  useCountryChoiceExpiry({ ready: !loading, signedIn: Boolean(user) && !guestSession });

  // An oversized sign-in token (large values in the account's metadata) was
  // refused by uploads; shrink it once per sign-in (sessionSize.js).
  useSessionSizeGuard({ ready: !loading, userId: !guestSession ? user?.id || "" : "" });

  // Bind the native OAuth deep-link handlers once for the whole app session
  // (no-op on the web). Registering here — not in Login — means the callback is
  // still handled if the OS terminated the app while the provider browser was
  // open and relaunched it through app.kunthai.mobile://auth/callback.
  useEffect(() => {
    initNativeOAuth();
    // Web: finish a "Continue with Google" return even if Login is not on
    // screen yet (Login shows any failure from the same result).
    completeGoogleWebReturn(supabase);
  }, []);

  // The app reloads after "sign out everywhere"; say it worked on the way back.
  useEffect(() => {
    if (consumeSignedOutEverywhere()) showToast("Signed out everywhere", "success");
  }, []);

  useEffect(() => {
    function cleanupMedia() {
      stopAllExploreMedia();
    }

    // Leaving the app is not one of these: singleMediaPlayback pauses the
    // clips then, and they carry on where they were. (Stopping here on the
    // way back too muted and rewound the clip that was just starting again.)
    window.addEventListener("hashchange", cleanupMedia);
    window.addEventListener("popstate", cleanupMedia);
    return () => {
      window.removeEventListener("hashchange", cleanupMedia);
      window.removeEventListener("popstate", cleanupMedia);
      stopAllExploreMedia();
    };
  }, []);

  useEffect(() => {
    function handleOpenAreaView(event) {
      const detail = event.detail || {};
      if (!detail.destination && !detail.returnTo && !detail.action) return;

      // From UrMall (a store's Locate, an order's address) UrMall stays exactly
      // as it was underneath, so Back lands on that store or seller screen.
      // Closing it first flashed UrMall's home, then UrRide's, before the map.
      if (!String(detail.returnTo || "").startsWith("marketplace-")) {
        setMarketplaceNav({ root: "marketplace", sub: null });
        setMarketplaceActivityOpen(false);
        window.dispatchEvent(new CustomEvent("marketplace-close-buyer-surfaces"));
      }
      // The map's own background covers the switch to UrRide until the map
      // is up (see areaViewCover).
      setAreaViewCover(true);

      setTransportAreaRequest({
        ...detail,
        requestedAt: Date.now(),
      });

      setPage("transport");
    }

    window.addEventListener("kuntai-open-area-view", handleOpenAreaView);
    function handleReturnMainPage(event) {
      const nextPage = normalizeMainPage(event.detail?.page);
      if (!nextPage) return;
      if (nextPage === "transport" && event.detail?.target) {
        setTransportNavigationRequest({
          key: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
          target: String(event.detail.target),
        });
      }
      const currentIndex = PAGE_ORDER.indexOf(page);
      const nextIndex = PAGE_ORDER.indexOf(nextPage);
      setMainPageDirection(nextIndex >= currentIndex ? "forward" : "backward");
      setPage(nextPage);
    }

    window.addEventListener("kuntai-return-main-page", handleReturnMainPage);
    // A map opened from UrMall was left for another UrRide screen: close
    // UrMall's screens now (they were kept open for Back).
    function handleMarketplaceReset() {
      setMarketplaceNav({ root: "marketplace", sub: null });
      setMarketplaceActivityOpen(false);
      window.dispatchEvent(new CustomEvent("marketplace-close-buyer-surfaces"));
    }
    window.addEventListener("kuntai-marketplace-reset", handleMarketplaceReset);
    return () => {
      window.removeEventListener("kuntai-marketplace-reset", handleMarketplaceReset);
      window.removeEventListener("kuntai-open-area-view", handleOpenAreaView);
      window.removeEventListener("kuntai-return-main-page", handleReturnMainPage);
    };
  }, [page]);

  // A tapped push waits (pushService) until the signed-in main screens are on
  // screen: not while loading, signing in, on two-step, onboarding or a block.
  // Declared after the page-switch listener so it exists when the tap opens.
  const notificationNavigationReady = !loading
    && Boolean(user)
    && (guestSession || (onboardingChecked && !onboardingLoading))
    && twoFactorPassed
    && (guestSession || onboardingComplete || Boolean(onboardingReveal))
    && !["suspended", "banned"].includes(accountControl?.status);
  useEffect(() => {
    setNotificationNavigationReady(notificationNavigationReady);
  }, [notificationNavigationReady]);

  // A shared profile link or scanned QR code (profileShareService) opens that
  // seller, fleet or company once the main screens are up; a link pasted into
  // an open tab (hash change) opens straight away.
  useEffect(() => {
    if (!notificationNavigationReady) return undefined;
    const openLink = (link) => {
      if (!link) return;
      if (parseProfileLinkHash(window.location.hash)) clearBrowserHash();
      window.setTimeout(() => openSharedProfile(link), 250);
    };
    openLink(takePendingProfileLink());
    const handleHashChange = () => openLink(parseProfileLinkHash(window.location.hash));
    const handleAppLink = () => openLink(takePendingProfileLink());
    window.addEventListener("hashchange", handleHashChange);
    window.addEventListener(PROFILE_LINK_EVENT, handleAppLink);
    return () => {
      window.removeEventListener("hashchange", handleHashChange);
      window.removeEventListener(PROFILE_LINK_EVENT, handleAppLink);
    };
  }, [notificationNavigationReady]);

  // In the app, a kunthai.app profile link opened from the camera or another
  // app arrives here; it waits as a pending link until the effect above runs.
  useEffect(() => {
    installProfileAppLinks();
  }, []);

  // On the main screens (never during sign-up or onboarding): set push up for
  // a new account so alerts reach the phone when KunThai is closed.
  useEffect(() => {
    if (!notificationNavigationReady || guestSession) return undefined;
    const timer = window.setTimeout(() => {
      ensurePushOnFirstRun().catch(() => {});
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [guestSession, notificationNavigationReady, userId]);

  function withStartupIntro(content) {
    return (
      <>
        {content}
        {welcomeOpen && !user ? (
          <WelcomeSlides onLeave={() => setWelcomeLeaving(true)} onDone={() => setWelcomeOpen(false)} />
        ) : null}
      </>
    );
  }

  // Sign-in waits under the welcome screen until that starts to leave.
  const loginCovered = welcomeOpen && !welcomeLeaving && !user;

  // Replace the initial HTML launch mark while auth restores.
  if (loading) {
    // No saved sign-in on this device: show Login straight away instead of
    // flashing the signed-in Explore skeleton for a frame first. Same element
    // as the signed-out branch below, so Login keeps its state when auth
    // finishes.
    if (!startupLikelySignedIn) {
      loginShownRef.current = true;
      return withStartupIntro(<Login covered={loginCovered} />);
    }
    if (authReturnPendingRef.current) return <SigningInScreen />;
    return withStartupIntro(<AppLoading page={page} marketplaceSub={marketplaceNav.sub || ""} />);
  }

  // The code comes first and stays until it is right. It does not wait for the
  // account check below, which a slow connection can hold up.
  if (user && twoFactorStatus === "required") {
    loginShownRef.current = false;
    authReturnPendingRef.current = false;
    return withStartupIntro(<TwoFactorGate key={userId} userId={userId} onPassed={passTwoFactor} />);
  }

  if (user && !guestSession && (!onboardingChecked || onboardingLoading || twoFactorStatus === "checking") && !onboardingReveal) {
    // Signing in from the Login screen: keep Login in place (same tree, so its
    // state survives) while the account check runs. A new account then slides
    // straight into onboarding instead of flashing the Explore skeleton.
    if (loginShownRef.current) {
      return withStartupIntro(<Login finishingSignIn covered={loginCovered} />);
    }
    if (authReturnPendingRef.current) return <SigningInScreen />;
    // Keep a useful shell visible even when the profile check is offline. If
    // this is an incomplete account, OnboardingFlow replaces it once the local
    // account route resolves.
    return withStartupIntro(<AppLoading page={page} marketplaceSub={marketplaceNav.sub || ""} />);
  }
  if (!user) {
    loginShownRef.current = true;
    return withStartupIntro(<Login covered={loginCovered} />);
  }
  loginShownRef.current = false;
  authReturnPendingRef.current = false;

  if (!guestSession && !onboardingComplete && !onboardingReveal) {
    return withStartupIntro(
      <OnboardingFlow
        profile={onboardingProfile}
        onComplete={(origin, finishedProfile) => {
          setOnboardingReveal(origin);
          const chosenSurface = normalizeMainPage(finishedProfile?.primarySurface);
          if (chosenSurface) {
            pendingLandingRef.current = chosenSurface;
            setPage(chosenSurface);
            recordMainPageVisit(chosenSurface, userId);
          }
          refreshOnboarding();
        }}
      />,
    );
  }

  const restrictedSectors = accountControl?.restricted_sectors || ["all"];
  const blocksEverything = ["suspended", "banned"].includes(accountControl?.status);
  const blocksCurrentPage = accountControl?.status === "restricted"
    && (restrictedSectors.includes("all") || restrictedSectors.includes(page));
  if (blocksEverything || blocksCurrentPage) {
    const availablePage = blocksEverything ? "" : PAGE_ORDER.find((item) => !restrictedSectors.includes(item));
    return withStartupIntro(
      <AccountRestrictionNotice
        control={accountControl}
        availablePage={availablePage}
        onOpenAvailablePage={() => availablePage && setPage(availablePage)}
        onSignOut={async () => {
          await forgetNativePushDevice();
          await supabase.auth.signOut({ scope: "local" });
        }}
      />,
    );
  }

  const bottomTabsHidden =
    (page === "explore" && exploreFullScreen) ||
    (page === "marketplace" && (Boolean(marketplaceNav.sub) || marketplaceActivityOpen)) ||
    (page === "transport" && transportActivityOpen);
  bottomTabsHiddenRef.current = bottomTabsHidden;

  // Explore handles its own fingers (its sections slide first) and hands a
  // slide past its last section to mainSlide itself.
  function handleAppTouchStart(event) {
    mainSlide.touched();
    if (event.touches.length !== 1) {
      cancelAppSwipe();
      return;
    }

    appGestureRef.current = null;
    if (page === "explore" || bottomTabsHidden || !canStartNavigationGesture(event.target)) {
      return;
    }

    const touch = event.touches[0];
    appGestureRef.current = {
      startX: touch.clientX,
      startY: touch.clientY,
      lastX: touch.clientX,
      lastTime: event.timeStamp,
      velocity: 0,
      axis: null,
    };
  }

  function handleAppTouchMove(event) {
    const gesture = appGestureRef.current;
    if (event.touches.length !== 1 || navigationGesturesLocked()) {
      // A pinch may begin after a valid one-finger swipe start. Invalidate the
      // whole sequence so lifting either finger can never commit a page change.
      cancelAppSwipe();
      return;
    }
    if (!gesture) {
      return;
    }

    const touch = event.touches[0];
    const elapsed = event.timeStamp - gesture.lastTime;
    if (elapsed > 0) gesture.velocity = (touch.clientX - gesture.lastX) / elapsed;
    gesture.lastX = touch.clientX;
    gesture.lastTime = event.timeStamp;

    const deltaX = touch.clientX - gesture.startX;
    const deltaY = touch.clientY - gesture.startY;

    if (!gesture.axis) {
      if (Math.abs(deltaX) < 14 && Math.abs(deltaY) < 14) {
        return;
      }
      gesture.axis = Math.abs(deltaX) > Math.abs(deltaY) * 1.35 && mainSlideTarget(page, deltaX) && mainSlide.begin(deltaX)
        ? "x"
        : "y";
      return;
    }

    if (gesture.axis === "x") mainSlide.move(deltaX);
  }

  function cancelAppSwipe() {
    const gesture = appGestureRef.current;
    appGestureRef.current = null;
    if (gesture?.axis === "x") mainSlide.cancel();
  }

  function handleAppTouchEnd(event) {
    const gesture = appGestureRef.current;

    // If another finger is still touching the screen, this release belongs to
    // a multi-touch gesture—not to main navigation.
    if (event?.touches?.length || bottomTabsHidden || navigationGesturesLocked()) {
      cancelAppSwipe();
      return;
    }

    appGestureRef.current = null;
    if (gesture?.axis !== "x") return;
    // A finger held still before letting go is not a flick.
    const velocity = event.timeStamp - gesture.lastTime > 80 ? 0 : gesture.velocity;
    mainSlide.end(gesture.lastX - gesture.startX, velocity);
  }

  function pagePanelClass(targetPage) {
    const pending = leavingPage?.phase === "pending";
    if (leavingPage?.page === targetPage && page !== targetPage) {
      if (pending) return "kt-main-leave-hold kt-main-window block";
      return `${leavingPage.direction === "backward" ? "kt-main-leave-backward" : "kt-main-leave-forward"} kt-main-window block`;
    }
    // Kept laid out, collapsed and invisible (as Explore's hidden tabs):
    // display:none threw away a screen's whole layout, and coming back to
    // Explore then rebuilt all of UrFeed before the slide could start (about
    // a second after the tap on a mid-range phone).
    if (page !== targetPage) {
      return "kt-tab-hidden";
    }

    const backward = mainPageDirection === "backward";
    const motion = !leavingPage
      ? ""
      : pending
        ? (backward ? "kt-main-enter-wait-backward" : "kt-main-enter-wait-forward")
        : (backward ? "kt-main-enter-backward" : "kt-main-enter-forward");
    return `${motion} kt-main-panel block ${leavingPage ? "kt-main-window" : "min-h-screen"}`;
  }

  // Only the screen on show is built, plus the one sliding out during a
  // switch. Keeping all three (and building them in the background) held
  // Explore, UrMall and UrRide in memory at once: on an iPhone 13, opening
  // Explore from UrMall then got the page ended by iOS (memory warning, then
  // a restart), many times a day. A screen left is rebuilt on the next visit
  // from its saved content. (Keeping just the screen left last was tried on
  // 2026-11-04: it re-rendered while hidden on every switch and froze a
  // Galaxy A06 for 4.1 s over 29 quick taps, against 0.7 s without it.)
  function isPageMounted(targetPage) {
    return page === targetPage || leavingPage?.page === targetPage;
  }

  return withStartupIntro(
    <div
      className={`kt-mobile-viewport w-full max-w-full overflow-x-clip bg-slate-100 ${onboardingReveal ? "kt-main-grow-from-onboarding" : ""}`}
      style={onboardingReveal ? {
        "--kt-transition-x": onboardingReveal.x,
        "--kt-transition-y": onboardingReveal.y,
      } : undefined}
      onTouchStart={handleAppTouchStart}
      onTouchMove={handleAppTouchMove}
      onTouchEnd={handleAppTouchEnd}
      onTouchCancel={cancelAppSwipe}
    >
      <PageTransition active className="kt-mobile-viewport">
        <LazyRouteBoundary
          fallback={<AppLoading page={page} marketplaceSub={marketplaceNav.sub || ""} />}
          onRecover={() => setChunkReloadKey((key) => key + 1)}
        >
        <Suspense fallback={<AppLoading page={page} marketplaceSub={marketplaceNav.sub || ""} />}>
          {isPageMounted("explore") ? (
            <section
              ref={(node) => { mainPanelRefs.current.explore = node; }}
              className={pagePanelClass("explore")}
              aria-hidden={page !== "explore"}
              inert={page === "explore" ? undefined : "true"}
            >
              <Explore
                key={`explore-${userId}-${dashboardResumeKey}`}
                active={settledPage === "explore"}
                mainSlide={mainSlide}
                onNavigateMain={changePage}
                onScreenModeChange={setExploreFullScreen}
                user={user}
                authLoading={loading}
              />
            </section>
          ) : null}

          {isPageMounted("marketplace") ? (
            <section
              ref={(node) => { mainPanelRefs.current.marketplace = node; }}
              className={pagePanelClass("marketplace")}
              aria-hidden={page !== "marketplace"}
              inert={page === "marketplace" ? undefined : "true"}
            >
              <Marketplace
                key={`marketplace-${userId}-${dashboardResumeKey}`}
                active={settledPage === "marketplace"}
                nav={marketplaceNav}
                setNav={setMarketplaceNav}
                onActivityChange={setMarketplaceActivityOpen}
              />
            </section>
          ) : null}

          {isPageMounted("transport") ? (
            <section
              ref={(node) => { mainPanelRefs.current.transport = node; }}
              className={pagePanelClass("transport")}
              aria-hidden={page !== "transport"}
              inert={page === "transport" ? undefined : "true"}
            >
              <Transport
                key={`transport-${userId}-${dashboardResumeKey}`}
                onActivityChange={setTransportActivityOpen}
                areaViewRequest={transportAreaRequest}
                onAreaViewRequestHandled={setTransportAreaRequest}
                navigationRequest={transportNavigationRequest}
                onNavigationRequestHandled={setTransportNavigationRequest}
                userId={userId}
                active={settledPage === "transport"}
              />
            </section>
          ) : null}
          <div ref={mainSpacerRef} aria-hidden="true" />
          <MainSlidePreview ref={slidePreviewRef} marketplaceSub={marketplaceNav.sub || ""} />
          {areaViewCover ? <div className="fixed inset-0 z-[1399] bg-slate-950" aria-hidden="true" /> : null}
          {returnCover ? <ReturnRefreshCover surface={returnCover.surface} leaving={returnCover.leaving} /> : null}
          <BottomTabs badges={tabBadges} forceHidden={bottomTabsHidden} page={tabPage} setPage={changePage} />
        </Suspense>
        </LazyRouteBoundary>
      </PageTransition>

      <ScreenshotVoicePrompt page={page} userId={guestSession ? "" : userId} createdAt={user?.created_at || ""} />
      {guestSession ? <GuestGateCard /> : null}
      {!guestSession ? (
        <>
          <CrossServiceActivityHost
            onMarketplaceCountChange={updateMarketplaceBadge}
            onTransportCountChange={updateTransportBadge}
            userId={userId}
          />
          <ListingUploadPill />
        </>
      ) : null}
      {!guestSession ? <CampaignPresentationHost bottomTabsHidden={bottomTabsHidden} currentPage={page} userId={userId} /> : null}
      {/* KAI renders nothing until a screen calls openAiAssistant(). */}
      {!guestSession ? <AiAssistantHost /> : null}
      {/* KAI floats on every screen, including full-screen flows; a screen can hide it. */}
      {!guestSession ? <AiFloatingButton /> : null}
      <NotificationBannerHost userId={userId} />
      {/* A voice post kept playing with its padlock. */}
      <LockedVoiceBar />
      {userId && !guestSession ? <VerificationCelebrationHost userId={userId} currentPage={page} /> : null}
      {userId && !guestSession ? <VerificationInviteLinkHost userId={userId} /> : null}
      {/* UrMall / UrRide registrations that finish (or were cut short) away from their saving screen. */}
      {userId && !guestSession ? <RegistrationBackgroundHost userId={userId} /> : null}
      {/* Biometric unlock (Security): covers the app until the device confirms the person. */}
      {userId && !guestSession ? <BiometricLockGate userId={userId} /> : null}
      {/* One-time tips: that the screens slide (new accounts), then the key buttons. Guests get GuestGateCard instead. */}
      {userId && !guestSession ? <AppTipsHost userId={userId} createdAt={user?.created_at || ""} mainScreenInFront={!bottomTabsHidden} /> : null}
      {/* An online operator keeps sharing their position on every screen. */}
      {userId && !guestSession ? <OperatorPresenceHost userId={userId} /> : null}
      {/* After an email recovery link: offer a new password once. */}
      {userId && !guestSession ? <RecoveryPasswordSheet userId={userId} /> : null}
    </div>,
  );
}

function ScreenshotVoicePrompt({ page, userId = "", createdAt = "" }) {
  useUiLocale();
  // `intro`: brought up by itself to introduce it to a new account, without a
  // screenshot; it stays until its direction card was read.
  const [prompt, setPrompt] = useState({ open: false, closing: false, capturedAt: 0 });
  const [voiceCardOpen, setVoiceCardOpen] = useState(false);
  const [capturedScreenshot, setCapturedScreenshot] = useState(null);
  const [attachingScreenshot, setAttachingScreenshot] = useState(false);
  const hideTimerRef = useRef(null);
  const closeTimerRef = useRef(null);
  const capturePromiseRef = useRef(Promise.resolve(null));
  const preferClipboardRef = useRef(false);
  const lastRevealAtRef = useRef(0);
  const suppressUntilRef = useRef(0);

  useEffect(() => () => {
    window.clearTimeout(hideTimerRef.current);
    window.clearTimeout(closeTimerRef.current);
  }, []);

  useEffect(() => {
    function revealPrompt({ dataUrl = "", preferClipboard = false } = {}) {
      const now = Date.now();
      if (now < suppressUntilRef.current) return;
      if (now - lastRevealAtRef.current < 1_200) return;
      lastRevealAtRef.current = now;
      preferClipboardRef.current = preferClipboard;
      capturePromiseRef.current = resolveScreenshotAttachment({ capturedAt: now, dataUrl });
      window.clearTimeout(hideTimerRef.current);
      window.clearTimeout(closeTimerRef.current);
      setPrompt({ open: true, closing: false, capturedAt: now });
      hideTimerRef.current = window.setTimeout(closePrompt, SCREENSHOT_PROMPT_AUTO_HIDE_MS);
    }

    function closePrompt() {
      setPrompt((current) => {
        if (!current.open || current.closing) return current;
        return { ...current, closing: true };
      });
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = window.setTimeout(() => {
        setPrompt({ open: false, closing: false, capturedAt: 0 });
      }, SCREENSHOT_PROMPT_EXIT_MS);
    }

    function handleKeyDown(event) {
      const key = String(event.key || "").toLowerCase();
      const printScreen = key === "printscreen";
      const desktopScreenshotCombo = (event.metaKey || event.ctrlKey) && event.shiftKey && ["3", "4", "5", "s"].includes(key);
      if (printScreen || desktopScreenshotCombo) revealPrompt({ preferClipboard: true });
    }

    function handleKeyUp(event) {
      if (String(event.key || "").toLowerCase() === "printscreen") revealPrompt({ preferClipboard: true });
    }

    // Only real screenshots open the prompt: the iOS / Android app's own
    // screenshot signal and the desktop screenshot keys. Leaving and returning
    // to the app is not a screenshot (picking a photo, the camera, a
    // permission dialog and the notification shade all do that).
    function handleSuppressPrompt(event) {
      const duration = Math.max(0, Number(event.detail?.durationMs || 3_000));
      suppressUntilRef.current = Math.max(suppressUntilRef.current, Date.now() + duration);
    }

    function handleNativeScreenshot(event) {
      revealPrompt({ dataUrl: event.detail?.dataUrl || "" });
    }

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("kuntai-suppress-screenshot-prompt", handleSuppressPrompt);
    NATIVE_SCREENSHOT_EVENTS.forEach((eventName) => {
      window.addEventListener(eventName, handleNativeScreenshot);
    });

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("kuntai-suppress-screenshot-prompt", handleSuppressPrompt);
      NATIVE_SCREENSHOT_EVENTS.forEach((eventName) => {
        window.removeEventListener(eventName, handleNativeScreenshot);
      });
    };
  }, []);

  useYourVoiceIntro({
    userId,
    createdAt,
    onIntroduce: () => setPrompt((current) => (current.open ? current : { open: true, closing: false, capturedAt: 0, intro: true })),
    onSeen: () => {
      if (prompt.intro) dismiss();
    },
  });

  const category = page === "marketplace" ? "marketplace" : page === "transport" ? "transport" : "explore";
  const currentScreen = page === "marketplace" ? "UrMall" : page === "transport" ? "Transport" : "Explore";
  const motionClass = prompt.closing ? "kt-toast-collapse-out" : "kt-toast-expand-in";

  // The floating card replaces the old navigation to the Your Voice menu, so
  // the user can complain (with the screenshot) without leaving this screen.
  if (voiceCardOpen) {
    return (
      <ScreenshotVoiceCard
        category={category}
        currentScreen={currentScreen}
        initialScreenshot={capturedScreenshot}
        onClose={() => {
          setVoiceCardOpen(false);
          setCapturedScreenshot(null);
        }}
      />
    );
  }

  if (!prompt.open) return null;

  async function addToYourVoice() {
    if (attachingScreenshot) return;
    if (prompt.intro) {
      setCapturedScreenshot(null);
      setPrompt({ open: false, closing: false, capturedAt: 0 });
      setVoiceCardOpen(true);
      window.dispatchEvent(new CustomEvent(DIRECTION_DONE_EVENT, { detail: { id: YOUR_VOICE_TIP } }));
      return;
    }
    setAttachingScreenshot(true);
    window.clearTimeout(hideTimerRef.current);
    window.clearTimeout(closeTimerRef.current);
    let screenshot = null;
    if (preferClipboardRef.current) {
      screenshot = await readClipboardScreenshot(prompt.capturedAt);
    }
    screenshot = screenshot || await capturePromiseRef.current;
    screenshot = screenshot || await captureVisibleScreen(prompt.capturedAt);
    setCapturedScreenshot(screenshot);
    setPrompt({ open: false, closing: false, capturedAt: 0 });
    setVoiceCardOpen(true);
    setAttachingScreenshot(false);
  }

  function dismiss() {
    setPrompt((current) => ({ ...current, closing: true }));
    if (prompt.intro) window.dispatchEvent(new CustomEvent(DIRECTION_DONE_EVENT, { detail: { id: YOUR_VOICE_TIP } }));
    window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => {
      setPrompt({ open: false, closing: false, capturedAt: 0 });
    }, SCREENSHOT_PROMPT_EXIT_MS);
  }

  return (
    <div data-kuntai-screenshot-ignore="true" className="pointer-events-none fixed inset-0 z-[1350] flex items-center justify-center px-4">
      <div className={`${motionClass} pointer-events-auto flex w-full max-w-sm items-center gap-2 rounded-[24px] border border-sky-100 bg-white/95 p-2 shadow-2xl shadow-slate-950/18 backdrop-blur-xl`}>
        <button
          type="button"
          onClick={addToYourVoice}
          disabled={attachingScreenshot}
          aria-busy={attachingScreenshot}
          data-direction={prompt.intro ? YOUR_VOICE_TIP : undefined}
          className="kt-pressable flex min-w-0 flex-1 items-center gap-3 rounded-[20px] bg-slate-950 px-3 py-3 text-left text-white disabled:opacity-70"
        >
          <span className="grid h-10 w-10 flex-none place-items-center rounded-2xl bg-sky-400 text-slate-950">
            <HiOutlineCamera className="text-xl" />
          </span>
          <span className="min-w-0">
            <span className="flex items-center gap-1.5 text-sm font-black">
              <HiOutlineLightBulb className="text-base text-sky-200" />
              {i18nText("ui.literals.k8443fc46e9fd")}
            </span>
            {prompt.intro ? null : (
              <span className="mt-0.5 block truncate text-xs font-bold text-slate-300">
                {i18nText("ui.literals.kd47362fc1297")}
              </span>
            )}
          </span>
        </button>
        <button
          type="button"
          onClick={dismiss}
          className="grid h-11 w-11 flex-none place-items-center rounded-[18px] bg-slate-100 text-slate-600 hover:bg-slate-200"
          aria-label={i18nText("ui.literals.kd9371b9a4bd2")}
        >
          <HiOutlineXMark className="text-xl" />
        </button>
      </div>
    </div>
  );
}
