/* eslint-disable react-refresh/only-export-components -- application entry point owns the root boundary and route split. */
// First of all: another account's copies are dropped before anything reads them.
import "./Backend/services/deviceAccountStart.js";
import { Component, Suspense } from 'react'
// First: counts this page load and every resume (lifecycleAudit.js).
import { recordLifecycle } from "./Backend/services/lifecycleAudit.js";
import { claimAutoRestart, restartApp } from "./Backend/services/appRestart.js";
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import "./styles/bankTheme.css";
import "./styles/appearance.css";
import "./styles/glass.css";
import ToastProvider from "./components/Explore/shared/ToastProvider.jsx";
import { AppearanceProvider } from "./components/AppearanceProvider.jsx";
import { initNativePushNotifications, registerKunThaiServiceWorker } from "./Backend/services/pushService.js";
import { initAppleCreditPurchases } from "./Backend/services/appleIapService.js";
import { initGooglePlayCreditPurchases } from "./Backend/services/googlePlayBillingService.js";
import { initCountryConfig } from "./Backend/services/countryConfigService.js";
import { t as i18nText } from "./i18n/index";
import { installMobileViewportVariables } from "./Backend/services/mobileViewportService";
import { installKeyboardFieldVisibility } from "./Backend/services/keyboardFieldVisibility";
import { installChatKeyboardGuard } from "./Backend/services/chatKeyboardGlide";
import { installTypingLayers } from "./Backend/services/typingLayers";
import { installOverlayScrollLock } from "./Backend/services/overlayScrollLock";
import { installNativeShare } from "./Backend/services/nativeShare";
import { installNativeGeolocation } from "./Backend/services/nativeGeolocation";
import { lazyWithRetry } from "./Backend/utils/lazyWithRetry";
import { useI18n as useUiLocale } from "./i18n/index.js";
import { startSwipStartupPrefetch } from "./Backend/services/explore/swipStartupPrefetch";
import { Capacitor } from "@capacitor/core";
import { consumeFreshStart, installQuietReload } from "./Backend/services/quietReload";
import { installLongAwayRestart } from "./Backend/services/longAwayRestart";
import { installNativeBackButton, resetBrowserBackState } from "./Backend/hooks/useBrowserBack";
import { installMediaReleaseOnHide } from "./components/Explore/shared/singleMediaPlayback";
import { installButtonFeedback } from "./Backend/services/buttonFeedback";
import { glassKind, installGlassPress } from "./Backend/services/glassPress";
import { installSmallCopyFallback } from "./Backend/lib/smallImageCopy";
import { installImageMemory } from "./Backend/lib/imageMemory";
import "./Backend/lib/photoPreviewsKept";
import { installNativeMediaPicker } from "./Backend/services/media/nativeMediaPicker";
import { releaseBootIntro } from "./components/welcome/welcomeIntroBoot";
import { installFacebookProfilePhotoSync } from "./Backend/services/facebookProfilePhoto";

// Before anything reads sessionStorage: a fresh start after a long time away
// (quietReload.js) forgets the old session's screens.
consumeFreshStart();
// Platform-specific CSS (index.css): "android", "ios" or "web".
try {
  document.documentElement.dataset.ktPlatform = Capacitor.getPlatform();
  // Liquid glass on iPhone, solid glass everywhere else (styles/glass.css).
  document.documentElement.dataset.ktGlass = glassKind(Capacitor.getPlatform(), navigator);
} catch {
  // Unknown platform: the shared rules apply.
}
// History entries left from an earlier page load must not count as open
// screens, and Android's Back button must never step into them.
resetBrowserBackState();
installNativeBackButton();
// Leaving the screen lets go of video and audio: no lock-screen player.
installMediaReleaseOnHide();
registerKunThaiServiceWorker();
// First, before any screen asks for location (iOS: one prompt, not two).
installNativeGeolocation();
initNativePushNotifications();
initAppleCreditPurchases();
initGooglePlayCreditPurchases();
initCountryConfig();
installMobileViewportVariables();
// The field being typed in always glides clear of the keyboard.
installKeyboardFieldVisibility();
// The page always makes room for the keyboard outside a chat.
installChatKeyboardGuard();
installTypingLayers();
installOverlayScrollLock();
// In the iOS / Android app, Share buttons open the phone's share sheet and
// share kunthai.app links rather than the app's on-device address.
installNativeShare();
// Actions in the UrMall and UrRide business admin screens: a spinner on the button
// while it runs, then a success or error haptic (buttonFeedback.js).
installButtonFeedback();
// Glass buttons swell and wobble (iPhone) or dip and snap back (Android).
installGlassPress();
// A photo's small copy that cannot be loaded falls back to the original.
installSmallCopyFallback();
// Photos already shown are drawn at once when a screen is built again, and
// the latest small copies stay in memory between screens (imageMemory.js).
installImageMemory();
installNativeMediaPicker();
// After "Continue with Facebook", the Facebook profile photo is copied into
// KunThai's storage, since Facebook's own photo addresses expire.
installFacebookProfilePhotoSync();
// Swip's first page downloads while the splash is still up, so Swip has its
// list at once (not on the admin or public pages).
if (!/^\/(admin|policy-center|privacy|terms|support|track)(\/|$)/.test(window.location.pathname)) {
  startSwipStartupPrefetch();
  // UrRide's live trip, parcel and booking cards are read again while the
  // splash is up, so they are there the moment the UrRide home shows.
  import("./components/services/urrideCardLoaders.js")
    .then(({ warmUrrideCards }) => warmUrrideCards())
    .catch(() => {});
  // In the phone apps the native side handles a return to KunThai: after a
  // long time away one splash and one fresh start (longAwayRestart.js);
  // after a short break none (quietReload.js).
  installQuietReload();
  installLongAwayRestart();
}

const AdminApp = lazyWithRetry(() => import("./admin/AdminApp.jsx"));
const PublicPolicyPage = lazyWithRetry(() => import("./components/public/PublicPolicyPage.jsx"));
const PublicSupportPage = lazyWithRetry(() => import("./components/public/PublicSupportPage.jsx"));
const PublicParcelTrackingPage = lazyWithRetry(() => import("./components/public/PublicParcelTrackingPage.jsx"));

function RootApplication() {
  useUiLocale();
  const pathname = window.location.pathname;
  const isAdminPath = pathname === "/admin" || pathname.startsWith("/admin/");
  const isPolicyCenterPath = pathname === "/policy-center" || pathname.startsWith("/policy-center/");
  const policyCenterSlug = isPolicyCenterPath ? decodeURIComponent(pathname.replace(/^\/policy-center\/?/, "")) : "";
  const publicPolicyId = pathname === "/privacy" ? "privacy" : pathname === "/terms" ? "terms" : policyCenterSlug;

  if (isAdminPath) {
    return (
      // No admin wording while loading: non-admins are sent back to the app.
      <Suspense fallback={<div className="min-h-screen bg-white" aria-busy="true" />}>
        <AdminApp />
      </Suspense>
    );
  }

  // A parcel receiver's tracking link (/track/<token>); no sign-in required.
  const parcelTrackingToken = (pathname.match(/^\/track\/([0-9a-f]{16,64})\/?$/i) || [])[1] || "";
  if (parcelTrackingToken) {
    return (
      <Suspense fallback={<div className="min-h-screen bg-slate-50" aria-busy="true" />}>
        <PublicParcelTrackingPage token={parcelTrackingToken} />
      </Suspense>
    );
  }

  // Public support page (App Store Support URL); no sign-in required.
  if (pathname === "/support" || pathname === "/support/") {
    return (
      <Suspense fallback={<div className="flex min-h-screen items-center justify-center bg-slate-100 text-sm font-bold text-slate-600">{i18nText("ui.literals.kde99f5ae7e28")}</div>}>
        <PublicSupportPage />
      </Suspense>
    );
  }

  if (publicPolicyId || isPolicyCenterPath) {
    return (
      <Suspense fallback={<div className="flex min-h-screen items-center justify-center bg-slate-100 text-sm font-bold text-slate-600">{i18nText("ui.literals.kde99f5ae7e28")}</div>}>
        <PublicPolicyPage initialPolicyId={publicPolicyId} />
      </Suspense>
    );
  }

  return <App />;
}

class AppErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false, message: "", restarting: false };
  }

  static getDerivedStateFromError(error) {
    return { failed: true, message: error?.message || "" };
  }

  componentDidCatch(error) {
    console.error("[KunThai] App render failed", error);
    // Kept on the phone (lifecycleAudit.js), to find out later what failed.
    recordLifecycle("crash", "app", String(error?.message || error || "").slice(0, 200));
    // Never hidden behind the welcome opening the start page drew.
    releaseBootIntro(window);
    // KunThai starts again by itself; the card is only for when that did not
    // help (or a part of the app could not be downloaded).
    if (!this.isChunkLoadFailure() && this.canLoadPage() && claimAutoRestart({ pathname: window.location.pathname })) {
      this.setState({ restarting: true });
      restartApp();
    }
  }

  // The phone apps carry their own pages; a browser needs a connection.
  canLoadPage() {
    return Capacitor.isNativePlatform() || navigator.onLine !== false;
  }

  componentDidMount() {
    window.addEventListener("online", this.handleOnline);
  }

  componentWillUnmount() {
    window.removeEventListener("online", this.handleOnline);
  }

  handleOnline = () => {
    if (this.state.failed && !this.state.restarting && !this.isChunkLoadFailure()) {
      this.setState({ failed: false, message: "" });
    }
  };

  isChunkLoadFailure() {
    return /chunk|dynamically imported module|failed to fetch|load failed|loading css chunk/i.test(this.state.message || "");
  }

  retry = () => {
    this.setState({ failed: false, message: "" });
  };

  reload = () => {
    this.setState({ restarting: true });
    restartApp();
  };

  render() {
    if (this.state.restarting) {
      return <div className="min-h-screen bg-slate-100" aria-busy="true" />;
    }
    if (this.state.failed) {
      const chunkFailure = this.isChunkLoadFailure();
      return (
        <div className="flex min-h-screen items-center justify-center bg-slate-100 p-5">
          <div className="max-w-sm rounded-2xl border border-slate-200 bg-white p-5 text-center shadow-sm">
            <h1 className="text-base font-black text-slate-950">{i18nText("ui.literals.kc1e191c89198")}</h1>
            <p className="mt-2 text-sm font-semibold leading-6 text-slate-600">
              {chunkFailure
                ? i18nText("ui.literals.k17269be9c941")
                : i18nText("ui.literals.k3c98c95829ee")}
            </p>
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              <button type="button" onClick={this.retry} className="h-11 rounded-xl border border-slate-200 px-4 text-sm font-black text-slate-700 hover:bg-slate-50">
                {i18nText("ui.literals.k042c862e4467")}
              </button>
              <button type="button" onClick={this.reload} className="h-11 rounded-xl bg-slate-950 px-4 text-sm font-black text-white hover:bg-slate-800">
                {i18nText("ui.literals.kb33983286b20")}
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

createRoot(document.getElementById('root')).render(
  <AppErrorBoundary>
    <AppearanceProvider>
      <ToastProvider>
        <RootApplication />
      </ToastProvider>
    </AppearanceProvider>
  </AppErrorBoundary>

)
 
