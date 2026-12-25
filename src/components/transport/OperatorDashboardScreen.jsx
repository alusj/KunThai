import { createElement, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatTripPickupTime } from "./shared/pickupTime";
import { useLateHourGate } from "./booking/useLateHourGate";
import {
  FiAlertTriangle,
  FiBell,
  FiBriefcase,
  FiCalendar,
  FiChevronDown,
  FiChevronRight,
  FiClock,
  FiCreditCard,
  FiEdit3,
  FiFileText,
  FiFlag,
  FiHome,
  FiLifeBuoy,
  FiMap,
  FiMapPin,
  FiMoreHorizontal,
  FiMoreVertical,
  FiNavigation,
  FiPhone,
  FiPlay,
  FiRefreshCw,
  FiRadio,
  FiShare2,
  FiShield,
  FiSliders,
  FiStar,
  FiTrash2,
  FiTruck,
  FiUser,
  FiUsers,
  FiX,
  FiLogOut,
} from "react-icons/fi";
import { HiOutlineCheckCircle } from "react-icons/hi2";
import TransportGroupSwitcher from "./TransportGroupSwitcher";
import OperatorDashboardSwitcher from "./OperatorDashboardSwitcher";
import { OperatorOutline } from "./OwnSurfaceOpeningSkeleton";
import OnlineElsewhereCard from "./OnlineElsewhereCard";
import GoingOnlineNoticeCard from "./GoingOnlineNoticeCard";
import OnlineHoursCard from "./OnlineHoursCard";
import useOnlineHours from "./useOnlineHours";
import { ONLINE_HOURS_SWITCHED_EVENT, loadOnlineHours } from "../services/operatorOnlineHoursService";
import OperatorVisibilityStatus from "./OperatorVisibilityStatus";
import OperatorTripAcceptedCard from "./live/OperatorTripAcceptedCard";
import { OPERATOR_LIVE_TRIP_STATUSES } from "./live/operatorLiveTripStatuses";
import HealthScoreCard from "../Marketplace/MarketplaceHeader/Business/MyBizDashboardHeader/HealthScoreCard";
import TrustedTag from "../shared/TrustedTag";
import { ProfileCover, ProfilePicture } from "../shared/ProfilePictureFrames";
import useProfilePictures from "../shared/useProfilePictures";
import { isTrustedSetup, isVerifiedStatus, operatorDocumentsComplete, operatorSetupChecklist, setupScore } from "../../Backend/services/setupStatus";
import useOperatorDocumentsOnFile from "./registration/useOperatorDocumentsOnFile";
import { getUrRideDocumentRequirements } from "../../data/globalDocumentRequirements";
import RequestAccountDeletionPage from "./shared/RequestAccountDeletionPage";
import AppBackTab from "../shared/AppBackTab";
import { useAiRoleContext } from "../../Backend/services/ai/aiSurfaceService";
import { useCampaignSurfaceRole } from "../../Backend/services/campaigns/campaignSurfaceStore";
import CampaignInboxSection from "../shared/campaigns/CampaignInboxSection";
import { useCampaignInbox } from "../../Backend/hooks/useCampaignInbox";
import useBodyScrollLock from "../shared/useBodyScrollLock";
import { markTransportTripOnTheWay, requestTransportTripStart, updateTransportTripProgress, updateTransportTripStatus } from "../services/bookingService";
import { isTripWorkingNow, onTheWayState, requestClash, tripPickupTime, upcomingTrips } from "./shared/tripTiming";
import useNowTick from "./shared/useNowTick";
import { collectParcel, deliverParcel, sendDropoffCode } from "../services/parcelHandoverService";
import { showToast } from "../../Backend/services/toastService";
import { haptics, sounds, stopRinging } from "../../Backend/services/feedbackService";
import {
  applySeenNotificationState,
  getUnseenNotificationCount,
  markNotificationsSeen,
  subscribeNotificationSeen,
} from "../../Backend/services/notificationSeenStore";
import { createSupportTicket } from "../../Backend/services/explore/supportService";
import { formatCountryMoney, getCountryCurrencyCode } from "../../data/globalCountryProfiles";
import {
  fetchOperatorDashboard,
  markOperatorAlertRead,
  invalidateOperatorDashboardCache,
  readOperatorOnlineFleets,
  saveOperatorPicture,
  subscribeOperatorTrips,
  updateOperatorAvailability,
  updateTripControls,
} from "../services/transportOperatorAccountService";
import { ownOperatorDashboardOptions } from "../services/operatorAlertScope";
import { updateTransportCompanyOperatorAvailability } from "../services/transportCompanyService";
import { acceptOpenBookingRequest } from "../services/broadcastBookingService";
import { acceptReasonKey, formatClock, requestChangeNoteKey, requestSecondsLeft } from "../services/broadcastBookingModels";
import {
  requestOperatorBackgroundConsent,
  startOperatorLiveLocation,
  stopOperatorLiveLocation,
  syncOperatorLiveBookedState,
} from "../services/operatorLiveLocationService";
import {
  distanceInMeters,
  formatTripDistance,
  formatTripElapsed,
  getElapsedTripSeconds,
} from "./live/liveTripMetricUtils";
import { TripCardAccuracyNote } from "./live/LiveTripMetric";
import { useI18n, t } from "../../i18n";
import { useNavigationStack } from "../../Backend/hooks/useNavigationStack";
import { useBackToClose, useBrowserBack } from "../../Backend/hooks/useBrowserBack";
import { t as i18nText } from "../../i18n/index";
import {
  AVAILABILITY_REFRESH_GRACE_MS,
  availabilityLabelKey,
  countOperatorDashboards,
  findOnlineElsewhere,
  resolveFleetAvailability,
  shouldPreserveAvailabilityOverride,
} from "./operatorAvailabilityState";
import { uiText as translateUi, useI18n as useUiLocale } from "../../i18n/index.js";
import { inlineErrorMessage, shortErrorToast } from "../../Backend/services/friendlyErrorService";
import AppPortal from "../shared/AppPortal";
import FrontPictureView from "../shared/frontPicture/FrontPictureView";
import { FRONT_PICTURE_KINDS } from "../../Backend/services/frontPictureService";
import ShareProfileSheet from "../shared/share/ShareProfileSheet";
import OperatorGrowthTips from "./OperatorGrowthTips";
import { fleetPhotoCount } from "../../Backend/services/growth/growthFigures";
import EnforcementNoticeBanner from "../shared/EnforcementNoticeBanner";
import VerificationRequestNotice from "../shared/VerificationRequestNotice";
import { useDashboardResumeHold } from "../../Backend/hooks/useDashboardResumeHold";
import { notificationDisplayText } from "../../Backend/services/notificationText";
import ExpandableText from "../shared/ExpandableText";
import TripLiveLocationControls from "./live/TripLiveLocationControls";
import { NAV_TRANSITION_MS } from "../shared/navigationMotion";

function formatOperatorMoney(value, account = null) {
  return formatCountryMoney(value, account?.form?.currency || account?.form?.countryCode || account?.form?.country || getCountryCurrencyCode());
}

// label/shortText/detail/checks are locale-aware getters (like the shared
// verificationStatus module); colorClass/panelClass stay language-independent.
function makeOperatorStatus(base, keyRoot) {
  return {
    ...base,
    get label() { return t(`${keyRoot}.label`); },
    get shortText() { return t(`${keyRoot}.shortText`); },
    get detail() { return t(`${keyRoot}.detail`); },
    get checks() { return [t(`${keyRoot}.check1`), t(`${keyRoot}.check2`), t(`${keyRoot}.check3`)]; },
  };
}

const operatorVerificationStatuses = {
  notVerified: makeOperatorStatus({ colorClass: "border-red-200 bg-red-100 text-red-700", panelClass: "border-red-200 bg-red-50 text-red-900" }, "urride.opDash.verify.notVerified"),
  pending: makeOperatorStatus({ colorClass: "border-amber-200 bg-amber-100 text-amber-800", panelClass: "border-amber-200 bg-amber-50 text-amber-950" }, "urride.opDash.verify.pending"),
  verified: makeOperatorStatus({ colorClass: "border-blue-200 bg-blue-100 text-blue-700", panelClass: "border-blue-200 bg-blue-50 text-blue-950" }, "urride.opDash.verify.verified"),
  recommended: makeOperatorStatus({ colorClass: "border-green-200 bg-green-100 text-green-700", panelClass: "border-green-200 bg-green-50 text-green-950" }, "urride.opDash.verify.recommended"),
};

const OPERATOR_DRAWER_TRANSITION_MS = NAV_TRANSITION_MS;

function isUsableAreaText(value) {
  const text = String(value || "").trim();
  return Boolean(text && !/not added|pending|unknown/i.test(text));
}

// Session-lived cache of the last-loaded dashboard per operator/fleet, keyed so
// switching fleets/companies stays correct. Re-opening the dashboard then shows
// the last-known fleet data instantly and refreshes silently, instead of
// flashing empty "Not added" cards while the fetch runs (mirrors the header).
const OPERATOR_DASHBOARD_MEMORY = new Map();

// The Trip controls card on the dashboard; the menu and the tools card scroll
// to it.
const TRIP_CONTROLS_SECTION_ID = "operator-trip-controls";
const OPERATOR_REVIEWS_SECTION_ID = "operator-reviews";
const ONLINE_HOURS_CARD_ID = "operator-online-hours";

// A company's read-only view of an operator is kept apart from the operator's
// own dashboard: only the operator's own lists their alerts.
function operatorDashboardCacheKey(account, readOnly = false) {
  return `${account?.id || ""}:${account?.fleetId || account?.companyFleetId || ""}${readOnly ? ":company-view" : ""}`;
}

export default function OperatorDashboardScreen({
  account,
  companyAccount,
  companyAccounts = [],
  companyOperationBadgeCount = 0,
  companyLoading = false,
  initialView = "dashboard",
  // { tripId, key } from a push (Accept, or a tap on an operator's trip push):
  // open the requests and bring that card into view.
  focusRequest = null,
  onBack,
  onAccountUpdate,
  onLocateArea,
  onOpenCompany,
  onSwitchCompany,
  onLeaveCompany,
  onRegisterCompany,
  onEditRegistration,
  onSwitchWorkMode,
  onStartSoloFleet,
  // { mode, companyId } while Transport reloads the account for the other dashboard.
  switching = null,
  readOnly = false,
  readOnlyReason,
}) {
  const { locale: memoLocale } = useI18n();
  useAiRoleContext("urride", "operator", { screen: "operator dashboard" });
  useCampaignSurfaceRole("transport", "operator");
  // The photo and cover passengers see: tap to look, and change them there. A
  // company looking at its operator's dashboard can only look.
  const pictures = useProfilePictures({
    subject: account?.id || "",
    name: account?.form?.name || "",
    main: "photo",
    mainUrl: account?.photoUrl,
    coverUrl: account?.coverUrl,
    onSave: readOnly || !account?.id ? null : async (field, file) => {
      const url = await saveOperatorPicture(field, file);
      onAccountUpdate?.((current) => (current ? { ...current, [field === "cover" ? "coverUrl" : "photoUrl"]: url } : current));
      return url;
    },
    canChange: { main: true, cover: Boolean(account?.canSetCover) },
    backKey: "urride-operator-pictures",
  });
  const [isActive, setIsActive] = useState(account?.activeStatus === "active");
  // The operator is now looking at their requests, so a ride request ringing
  // in the background has been answered.
  useEffect(() => {
    stopRinging();
  }, []);
  const operatorNavigation = useNavigationStack("dashboard");
  const activeView = operatorNavigation.current.screen;
  const [verificationOpen, setVerificationOpen] = useState(false);
  const [operatorMenuOpen, setOperatorMenuOpen] = useState(false);
  const [shareProfileOpen, setShareProfileOpen] = useState(false);
  const [leaveCompanyOpen, setLeaveCompanyOpen] = useState(false);
  // Going online here while online on another dashboard (OnlineElsewhereCard).
  const onlineElsewhereCardRef = useRef(null);
  // What being online means, once going online has saved (GoingOnlineNoticeCard).
  const goingOnlineNoticeRef = useRef(null);
  const dashboardSwitcherRef = useRef(null);
  const [accountDeletionOpen, setAccountDeletionOpen] = useState(false);
  const [operatorAlertsOpen, setOperatorAlertsOpen] = useState(false);
  const [operatorSafetyOpen, setOperatorSafetyOpen] = useState(false);
  const [dashboard, setDashboard] = useState(
    () => (account?.companyFleetId && !account?.fleetId
      ? null
      : OPERATOR_DASHBOARD_MEMORY.get(operatorDashboardCacheKey(account, readOnly)) || account?.dashboard || null),
  );
  const [dashboardError, setDashboardError] = useState("");
  // Short note when an open request leaves the queue (taken by someone else,
  // withdrawn or expired). A translation key; cleared after a few seconds.
  const [broadcastNote, setBroadcastNote] = useState("");
  const broadcastNoteTimerRef = useRef(null);
  const flashBroadcastNote = useCallback((key) => {
    if (!key) return;
    setBroadcastNote(key);
    window.clearTimeout(broadcastNoteTimerRef.current);
    broadcastNoteTimerRef.current = window.setTimeout(() => setBroadcastNote(""), 5000);
  }, []);
  useEffect(() => () => window.clearTimeout(broadcastNoteTimerRef.current), []);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [controlsSaving, setControlsSaving] = useState(false);
  const [availabilitySaving, setAvailabilitySaving] = useState(false);
  const [, setSeenVersion] = useState(0);
  const initialViewAppliedRef = useRef(false);
  const availabilityInFlightRef = useRef(false);
  const availabilityOverrideRef = useRef(null);
  // Which of the operator's vehicles are online elsewhere: seeded from the
  // account, then re-read in the background (on open and when the app comes
  // back), so going online never waits on the network to decide the card.
  const onlineFleetsRef = useRef({ soloActive: false, companies: [] });
  const onlineFleetsSeedKey = `${account?.id || ""}:${account?.workMode || ""}:${account?.companyActive ? 1 : 0}:${(account?.operatorCompanies || []).map((item) => `${item.companyId}${item.active ? "+" : ""}`).join(",")}`;
  useEffect(() => {
    if (readOnly || !(account?.hasCompanyFleet || account?.hasSoloFleet)) return undefined;
    onlineFleetsRef.current = {
      soloActive: account?.workMode === "solo" && account?.activeStatus === "active",
      companies: account?.operatorCompanies
        ? account.operatorCompanies.map((item) => ({ companyId: item.companyId, companyName: item.companyName, active: Boolean(item.active) }))
        : account?.companyActive && account?.assignedCompanyId ? [{ companyId: account.assignedCompanyId, active: true }] : [],
    };
    let alive = true;
    const refresh = () => {
      if (document.visibilityState === "hidden") return;
      readOperatorOnlineFleets().then((fresh) => {
        if (!alive) return;
        const names = new Map((account?.operatorCompanies || []).map((item) => [item.companyId, item.companyName]));
        onlineFleetsRef.current = {
          soloActive: fresh.soloActive,
          companies: fresh.companies.map((item) => ({ ...item, companyName: names.get(item.companyId) || "" })),
        };
      });
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
    // The seed key captures the account fields read here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onlineFleetsSeedKey, readOnly]);
  // Set when the operator switches Active on themselves: the native app may
  // then show the location permission prompts (never on launch).
  const liveLocationPromptRef = useRef(false);
  const popDashboardView = operatorNavigation.pop;
  const pushDashboardView = operatorNavigation.push;
  const navigateBackDashboardView = useBrowserBack(
    operatorNavigation.canPop,
    popDashboardView,
    `transport-operator-${operatorNavigation.entries.length}-${activeView}`,
  );

  useEffect(() => {
    if (!initialViewAppliedRef.current && initialView && initialView !== "dashboard") {
      initialViewAppliedRef.current = true;
      pushDashboardView({ screen: initialView });
    }
  }, [initialView, pushDashboardView]);

  function openDashboardView(view) {
    if (!view || view === activeView) return;
    operatorNavigation.push({ screen: view });
  }

  const [focusTripId, setFocusTripId] = useState("");
  const clearFocusTrip = useCallback(() => setFocusTripId(""), []);
  const focusHandledRef = useRef("");
  useEffect(() => {
    const key = focusRequest?.key ? String(focusRequest.key) : "";
    if (!key || !focusRequest?.tripId || focusHandledRef.current === key) return;
    focusHandledRef.current = key;
    setFocusTripId(String(focusRequest.tripId));
    if (activeView !== "waiting") operatorNavigation.push({ screen: "waiting" });
    // Read on purpose only when a new request arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest?.key]);

  function resetDashboardView() {
    operatorNavigation.reset("dashboard");
  }

  function openTripControls() {
    resetDashboardView();
    // After the menu closes and the dashboard view is back on screen.
    window.setTimeout(() => {
      document.getElementById(TRIP_CONTROLS_SECTION_ID)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 320);
  }

  function goBackDashboardView() {
    if (operatorNavigation.canPop) {
      navigateBackDashboardView();
      return;
    }
    onBack?.();
  }

  const form = useMemo(() => account?.form || {}, [account?.form]);
  // The refreshed dashboard carries the live verification state, so a review
  // decision shows while the dashboard is open, not only after reopening it.
  const documentsSkipped = dashboard?.operator
    ? Boolean(dashboard.operator.documents_skipped)
    : Boolean(account?.documentsSkipped);
  const verificationStatus = documentsSkipped
    ? "notVerified"
    : dashboard?.verificationCenter?.status || account?.verificationStatus || "pending";

  const documentsOnFile = useOperatorDocumentsOnFile(account?.savedAt || "");

  // Fleet setup completion, mirroring UrMall's store-setup widget so operators
  // can see and finish the details that improve trust and verification.
  const operatorHealth = useMemo(() => {
    // KunThai's review is not a setup step the operator can finish: it is shown
    // on its own badge (Fleet profile), so setup reaches 100% once the operator
    // has added every detail and document.
    // Documents: every item of the main list KunThai holds (a refused one has
    // to be sent again); the optional extras never count.
    const documentsComplete = !documentsSkipped
      && operatorDocumentsComplete({
        requirements: getUrRideDocumentRequirements({ country: form.country, countryCode: form.countryCode, category: form.category }),
        onFileByRequirement: documentsOnFile.byRequirement,
      });
    const checklist = operatorSetupChecklist(form, documentsComplete).map((item) => ({ ...item, label: t(`urride.opDash.health.${item.id}`) }));
    const score = setupScore(checklist);
    return {
      score,
      label: t("urride.opDash.health.label"),
      nextStep: score >= 100 ? t("urride.opDash.health.complete") : t("urride.opDash.health.nextStep"),
      missingItems: checklist.filter((item) => !item.complete).map((item) => item.label),
      // Until the documents are known, neither the setup card nor Trusted shows.
      known: !documentsOnFile.loading,
    };
  }, [form, documentsSkipped, documentsOnFile, memoLocale]);
  const verification =
    operatorVerificationStatuses[verificationStatus] || operatorVerificationStatuses.pending;
  // An operator who also drives for a company gets exactly the solo
  // dashboard while working solo; the Solo / Company switch is the only
  // addition. Company controls stay for whoever can open Fleet HQ.
  const soloModeForCompanyOperator = account?.workMode === "solo" && Boolean(account?.hasCompanyFleet)
    && !companyAccount?.access?.canViewCompanyHq;
  const shownCompanyAccount = soloModeForCompanyOperator ? null : companyAccount;
  const hasCompanyAccount = Boolean(shownCompanyAccount?.companyName || shownCompanyAccount?.id);
  const canOpenCompanyHq = Boolean(hasCompanyAccount && shownCompanyAccount?.access?.canViewCompanyHq && onOpenCompany);
  const companyBadgeCount = Number(companyOperationBadgeCount || 0);
  const isCompanySuspended = shownCompanyAccount?.access?.serviceStatus === "suspended";
  const dashboardReadOnly = readOnly || isCompanySuspended;
  // A company vehicle is edited by its company in Fleet HQ. The edit screen
  // saves the operator's own solo fleet, so it is not offered in company mode.
  const canEditOwnFleet = account?.workMode !== "company";
  // An operator with more than one dashboard (their own vehicle and a
  // company, or several companies) switches from a button in the header that
  // lists them all, like UrMall's business switcher; the menu opens the same
  // list. Basic company operators have no Fleet HQ button, so this is their
  // way to the company dashboard.
  const showDashboardSwitcher = Boolean(onSwitchWorkMode) && !readOnly
    && countOperatorDashboards(account) > 1;
  const dashboardReadOnlyReason = isCompanySuspended
    ? t("urride.opDash.suspended", { company: shownCompanyAccount?.companyName || t("urride.opDash.yourCompany") })
    : (readOnlyReason || t("urride.opDash.readOnlyReasonDefault"));
  const operatorName = form.name || t("urride.opDash.operatorNotAdded");
  const fleetName = form.fleetName || t("urride.opDash.registeredFleet");
  const operatingArea = form.operatingArea || form.city || t("urride.opDash.operatingAreaNotAdded");
  const homeBase = form.homeBaseLocation || t("urride.opDash.homeBaseNotAdded");
  // Availability only (the Active switch as saved in Supabase). Whether
  // passengers can see the operator depends on location sharing and is shown
  // separately by OperatorVisibilityStatus.
  const availabilityText = t(`urrideLiveDiscovery.${availabilityLabelKey({ active: isActive, saving: availabilitySaving })}`);
  const waitingPassengers = useMemo(() => dashboard?.waitingPassengers || [], [dashboard?.waitingPassengers]);
  const hasWaitingPassengers = waitingPassengers.length > 0;
  // Busy only while working on a trip right now. A trip accepted for later
  // is "upcoming" until the operator taps "I'm on my way" or it is 20
  // minutes from pickup (shared/tripTiming.js; the server uses the same rule).
  const now = useNowTick();
  const hasActiveTrip = useMemo(
    () => waitingPassengers.some((trip) => isTripWorkingNow(trip, now)),
    [waitingPassengers, now],
  );
  const scheduledTrips = useMemo(() => upcomingTrips(waitingPassengers, now), [waitingPassengers, now]);
  // An operator mid-trip often leaves the app for a while (driving); returning
  // must land back on the trip, not on a dashboard.
  useDashboardResumeHold(hasActiveTrip, "operator-active-trip");
  const activeTripRef = useRef(hasActiveTrip);
  activeTripRef.current = hasActiveTrip;

  // While the operator is online, their position streams into Area View so
  // passengers can watch them move, marked AVAILABLE or BOOKED. The share
  // belongs to the operator, not to this screen: opening or leaving it never
  // stops it (they may be online with their company), and a read-only
  // dashboard never touches it. Only switching off here stops it, once the
  // server has saved it (handleAvailabilityToggle).
  useEffect(() => {
    if (!isActive || dashboardReadOnly) return;
    const interactive = liveLocationPromptRef.current;
    liveLocationPromptRef.current = false;
    startOperatorLiveLocation({
      displayName: form.name || "KunThai operator",
      fleetType: form.fleetType,
      serviceCategory: form.category,
      isBooked: () => activeTripRef.current,
      interactive,
    });
    // form fields are stable per account; isActive is the real trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, dashboardReadOnly]);

  useEffect(() => {
    syncOperatorLiveBookedState();
  }, [hasActiveTrip]);
  const today = dashboard?.today || {};
  const tripControls = dashboard?.tripControls || {};
  const earnings = dashboard?.earnings || {};
  const reviews = dashboard?.reviews || {};
  const alerts = dashboard?.alerts || [];
  const alertSeenScope = `transport:${account?.id || "operator"}`;
  const alertReadScope = `${alertSeenScope}:read`;
  const alertNotificationItems = alerts.map((alert) => ({
    ...alert,
    alertId: alert.id,
    id: `operator-alert-${alert.id}`,
    unread: alert.status !== "read",
  }));
  const alertRows = applySeenNotificationState(alertReadScope, alertNotificationItems).map((alert) => ({ ...alert, read: alert.unread === false }));
  // Admin campaigns sent to operators are part of the same alert badge.
  const operatorCampaigns = useCampaignInbox("urride.operator", { enabled: !dashboardReadOnly });
  const unreadAlertCount = getUnseenNotificationCount(alertSeenScope, alertNotificationItems, { unreadOnly: true }) + operatorCampaigns.unreadCount;
  const tripHistory = dashboard?.tripHistory || [];
  const liveTrip = useMemo(
    () => waitingPassengers.find((passenger) => ["in_progress", "paused", "start_requested"].includes(passenger.status)) || null,
    [waitingPassengers],
  );
  // From acceptance until the trip is completed or cancelled: the floating
  // "Trip accepted" card. On the dashboard view the live trip header card
  // already covers a started trip, so the floating card steps aside there.
  const acceptedTrip = useMemo(
    () => waitingPassengers.find((passenger) => OPERATOR_LIVE_TRIP_STATUSES.includes(passenger.status) && isTripWorkingNow(passenger, now)) || null,
    [waitingPassengers, now],
  );
  const onDashboardView = activeView !== "waiting" && activeView !== "history";
  const showAcceptedCard = Boolean(acceptedTrip) && !dashboardReadOnly && !(onDashboardView && liveTrip);

  useEffect(() => subscribeNotificationSeen(() => setSeenVersion((version) => version + 1)), []);

  useEffect(() => {
    if (activeView !== "waiting" || !waitingPassengers.length) return;
    markNotificationsSeen(
      alertSeenScope,
      waitingPassengers.map((passenger) => ({ id: `operator-waiting-${passenger.id}` })),
    );
  }, [activeView, alertSeenScope, waitingPassengers]);

  function openOperatorArea(areaText, kind = "operating-area") {
    const cleanText = String(areaText || "").trim();
    if (!isUsableAreaText(cleanText)) return;

    onLocateArea?.(
      {
        id: `operator-${kind}-${account?.fleetId || account?.id || Date.now()}`,
        type: "transport-operator",
        name: cleanText,
        label: cleanText,
        address: cleanText,
        category: kind === "home-base" ? "Home Base" : "Operating Area",
        status: verificationStatus,
        description: i18nText("ui.literals.k3aba9ef993d5", { value0: fleetName, value1: kind === "home-base" ? "home base" : "operating area" }),
        searchQuery: cleanText,
        fleetId: account?.fleetId || null,
        operatorId: account?.id || null,
      },
      { autoRoute: true },
    );
  }

  function openOperatorEmergency(trip) {
    onLocateArea?.(null, {
      emergency: {
        open: true,
        source: "operator-live-trip",
        tripId: trip?.id || "",
        tripTitle: trip?.title || "",
      },
    });
  }

  function openPassengerTripRoute(passenger) {
    if (!passenger?.pickup || !passenger?.destination) return;

    const pickup = {
      id: `trip-${passenger.id}-pickup`,
      type: "transport-trip-pickup",
      name: "Pick up point",
      label: i18nText("ui.literals.k6883c94f9e9e"),
      address: passenger.pickup,
      searchQuery: passenger.pickup,
      ...passenger.pickupPoint,
    };
    const dropoff = {
      id: `trip-${passenger.id}-dropoff`,
      type: "transport-trip-dropoff",
      name: "Drop off point",
      label: i18nText("ui.literals.k1a49f380b563"),
      address: passenger.destination,
      searchQuery: passenger.destination,
      ...passenger.destinationPoint,
    };

    onLocateArea?.(
      {
        ...dropoff,
        id: `operator-trip-route-${passenger.id}`,
        type: "operator-trip-route",
        category: "Passenger destination",
        status: "community",
        description: i18nText("ui.literals.k2311b2d73068", { value0: passenger.name }),
        routePlan: {
          id: passenger.id,
          passengerName: passenger.name,
          pickup,
          dropoff,
        },
      },
      { autoRoute: true },
    );
  }

  const refreshDashboard = useCallback(async () => {
    if (account?.companyFleetId && !account?.fleetId) {
      // The runtime fleet is provisioned automatically on the first "Go online",
      // so an unlinked company fleet is a normal state, not an error. Show an
      // empty company dashboard: never the solo fleet's trips or earnings.
      setDashboard(null);
      setDashboardError("");
      return;
    }

    const cacheKey = operatorDashboardCacheKey(account, readOnly);
    const cachedDashboard = OPERATOR_DASHBOARD_MEMORY.get(cacheKey);

    try {
      // Only show the loading state on a genuine first load; when cached fleet
      // data exists, keep it on screen and refresh quietly underneath.
      if (cachedDashboard) {
        setDashboard(cachedDashboard);
      } else {
        setDashboardLoading(true);
      }
      setDashboardError("");
      // The operator's own dashboard lists its vehicle's alerts, as the UrRide
      // tab counts them; a company's read-only view lists none of them.
      const nextDashboard = await fetchOperatorDashboard(
        account?.id,
        account?.fleetId || null,
        readOnly ? { fleetScoped: Boolean(account?.companyFleetId) } : ownOperatorDashboardOptions(account),
      );
      setDashboard(nextDashboard);
      OPERATOR_DASHBOARD_MEMORY.set(cacheKey, nextDashboard);
      if (nextDashboard?.fleet?.active_status) {
        const reportedActive = resolveFleetAvailability(nextDashboard.fleet);
        const availabilityOverride = availabilityOverrideRef.current;
        if (shouldPreserveAvailabilityOverride(availabilityOverride, reportedActive)) {
          setIsActive(availabilityOverride.active);
        } else {
          setIsActive(reportedActive);
          if (availabilityOverride?.active === reportedActive) availabilityOverrideRef.current = null;
        }
      }
    } catch (error) {
      setDashboardError(inlineErrorMessage(error, t("urride.opDash.loadError")));
    } finally {
      setDashboardLoading(false);
    }
    // The cache key reads only these account fields, which are already listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account?.companyFleetId, account?.fleetId, account?.id, readOnly]);

  useEffect(() => {
    if (account?.id) refreshDashboard();
  }, [account?.id, refreshDashboard]);

  useEffect(() => {
    if (!account?.fleetId) return undefined;
    return subscribeOperatorTrips(account.fleetId, (payload) => {
      flashBroadcastNote(requestChangeNoteKey(payload));
      invalidateOperatorDashboardCache();
      refreshDashboard();
    });
  }, [account?.fleetId, flashBroadcastNote, refreshDashboard]);

  // Automatic hours: the drop-down at the end of the Online / Offline bar.
  const hoursVehicle = useMemo(
    () => ({ fleetId: account?.fleetId || "", companyFleetId: account?.companyFleetId || "" }),
    [account?.companyFleetId, account?.fleetId],
  );
  const canSetHours = !dashboardReadOnly && Boolean(hoursVehicle.fleetId || hoursVehicle.companyFleetId);
  const onlineHours = useOnlineHours(hoursVehicle);
  // "" (never opened: nothing is built), "open" or "closed".
  const [hoursCard, setHoursCard] = useState("");
  const hoursCardRef = useRef(null);
  const hoursOpen = hoursCard === "open" && canSetHours;
  useEffect(() => {
    if (canSetHours) loadOnlineHours().catch(() => {});
  }, [canSetHours]);

  function showHoursCard(open) {
    setHoursCard(open ? "open" : "closed");
    // Opened from the header of a scrolled dashboard: bring it into view.
    if (open) window.setTimeout(() => hoursCardRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 260);
  }

  // The automatic hours switched this vehicle (or were saved while they run).
  const followSwitchedVehicle = useCallback((active, fleetId) => {
    if (availabilityInFlightRef.current) return;
    availabilityOverrideRef.current = { active, expiresAt: Date.now() + AVAILABILITY_REFRESH_GRACE_MS };
    setIsActive(active);
    if (!active) stopOperatorLiveLocation();
    onAccountUpdate?.((current) => (current
      ? { ...current, fleetId: current.fleetId || fleetId || "", activeStatus: active ? "active" : "offline", isVisibleToPassengers: active }
      : current));
    invalidateOperatorDashboardCache();
    refreshDashboard();
  }, [onAccountUpdate, refreshDashboard]);

  useEffect(() => {
    if (dashboardReadOnly || !hoursVehicle.fleetId) return undefined;
    const onSwitched = (event) => {
      const mine = event.detail?.fleets?.find((fleet) => fleet.fleetId === hoursVehicle.fleetId);
      if (mine && mine.active !== isActive) followSwitchedVehicle(mine.active, mine.fleetId);
    };
    window.addEventListener(ONLINE_HOURS_SWITCHED_EVENT, onSwitched);
    return () => window.removeEventListener(ONLINE_HOURS_SWITCHED_EVENT, onSwitched);
  }, [dashboardReadOnly, followSwitchedVehicle, hoursVehicle.fleetId, isActive]);

  // Also handed to buttons as onClick, so only an explicit
  // { leaveCompanyConfirmed: true } skips the company check.
  async function handleAvailabilityToggle(options) {
    if (dashboardReadOnly) {
      setDashboardError(dashboardReadOnlyReason);
      return;
    }
    if (availabilityInFlightRef.current || switching) return;
    // A company member waiting for a vehicle has nothing to put online yet.
    if (!account?.fleetId && !account?.companyFleetId) {
      setDashboardError(t("urride.companyFix.noVehicleBody"));
      showToast(t("urride.companyFix.noVehicleTitle"), "warning");
      return;
    }

    // Only one dashboard is online at a time: going online here while online
    // on another one (solo or a company) asks first; the server takes the
    // other vehicle offline. Decided from what is already known (kept fresh
    // in the background), so the card opens at once.
    if (!isActive && (account?.hasCompanyFleet || account?.hasSoloFleet) && options?.leaveCompanyConfirmed !== true) {
      const known = onlineFleetsRef.current;
      const elsewhere = findOnlineElsewhere({
        current: { mode: account?.workMode === "company" ? "company" : "solo", companyId: account?.companyId || "" },
        soloActive: known.soloActive,
        companies: known.companies,
      });
      if (elsewhere) {
        const named = elsewhere.mode === "company"
          ? (account?.operatorCompanies || []).find((item) => item.companyId === elsewhere.companyId)
            || (companyAccounts || []).find((item) => item.id === elsewhere.companyId)
            || (companyAccount?.id === elsewhere.companyId ? companyAccount : null)
          : null;
        onlineElsewhereCardRef.current?.open({
          mode: elsewhere.mode,
          companyName: named?.companyName || "",
          hereMode: account?.workMode === "company" ? "company" : "solo",
        });
        return;
      }
    }

    const previousActive = isActive;
    const nextActive = !isActive;
    availabilityInFlightRef.current = true;
    if (nextActive) {
      // Native app: explain background location before the system prompt
      // ("Not now" still goes online, without prompting). Web: no sheet.
      const consent = await requestOperatorBackgroundConsent().catch(() => "skip");
      liveLocationPromptRef.current = consent !== "later";
    }
    // Nothing changes on screen (and location sharing doesn't start or stop)
    // until Supabase has saved the new state; meanwhile the control says
    // "Going online…" / "Going offline…" and ignores further taps.
    setAvailabilitySaving(true);
    try {
      const updatedFleet = account?.fleetId
        ? await updateOperatorAvailability(account.fleetId, nextActive)
        : account?.companyFleetId
          ? await updateTransportCompanyOperatorAvailability({ companyFleetId: account.companyFleetId }, nextActive)
          : await updateOperatorAvailability(account?.fleetId, nextActive);
      const updatedActive = resolveFleetAvailability(updatedFleet, nextActive);
      availabilityOverrideRef.current = {
        active: updatedActive,
        expiresAt: Date.now() + AVAILABILITY_REFRESH_GRACE_MS,
      };
      setIsActive(updatedActive);
      if (!updatedActive) stopOperatorLiveLocation();
      // The server keeps one vehicle online, so going online here took any
      // other offline.
      if (updatedActive) onlineFleetsRef.current = { soloActive: false, companies: onlineFleetsRef.current.companies.map((item) => ({ ...item, active: false })) };
      // Once the change is saved: the same sound and vibration as placing an order.
      haptics.medium("transport");
      sounds.success("transport");
      showToast(updatedActive ? t("urrideLiveDiscovery.toastOnline") : t("urride.opDash.fleetOffline"), "success");
      if (updatedActive) goingOnlineNoticeRef.current?.open();
      onAccountUpdate?.((current) => {
        if (!current) return current;

        return {
          ...current,
          fleetId: current.fleetId || updatedFleet?.id || "",
          activeStatus: updatedFleet?.active_status || (updatedActive ? "active" : "offline"),
          isVisibleToPassengers: Boolean(updatedFleet?.is_visible_to_passengers ?? true),
          savedAt: updatedFleet?.updated_at || current.savedAt,
          dashboard: current.dashboard
            ? {
                ...current.dashboard,
                fleet: {
                  ...(current.dashboard.fleet || {}),
                  ...(updatedFleet || {}),
                },
              }
            : current.dashboard,
        };
      });
      refreshDashboard();
    } catch (error) {
      availabilityOverrideRef.current = null;
      setIsActive(previousActive);
      liveLocationPromptRef.current = false;
      setDashboardError(inlineErrorMessage(error, t("urride.opDash.availabilityError")));
      showToast(shortErrorToast(error, "Availability not updated"), "danger");
    } finally {
      availabilityInFlightRef.current = false;
      setAvailabilitySaving(false);
    }
  }

  async function handleTripControlsSave(nextControls) {
    if (dashboardReadOnly) {
      setDashboardError(dashboardReadOnlyReason);
      return;
    }

    if (!account?.fleetId && account?.companyFleetId) {
      const message = t("urride.opDash.goOnlineFirst");
      setDashboardError(message);
      showToast("Go online first", "warning");
      return;
    }

    try {
      setControlsSaving(true);
      await updateTripControls(account?.fleetId, nextControls);
      showToast(t("urride.opDash.controlsSaved"), "success");
      await refreshDashboard();
    } catch (error) {
      setDashboardError(inlineErrorMessage(error, t("urride.opDash.controlsError")));
      showToast(shortErrorToast(error, "Trip controls not saved"), "danger");
    } finally {
      setControlsSaving(false);
    }
  }

  async function handleTripStatusUpdate(trip, status, patch = {}) {
    if (dashboardReadOnly) {
      setDashboardError(dashboardReadOnlyReason);
      return;
    }

    try {
      setDashboardError("");
      if (status === "accepted" && trip.raw?.open_booking_id) {
        // Open requests go through the first-accept-wins RPC; losing is not an
        // error, just one clear note (and one toast).
        const outcome = await acceptOpenBookingRequest(trip, patch);
        if (!outcome.ok) {
          flashBroadcastNote(acceptReasonKey(outcome.reason));
          if (outcome.reason === "taken" || outcome.reason === "expired") {
            showToast(outcome.reason === "taken" ? t("urrideBroadcastBooking.toastTaken") : t("urrideBroadcastBooking.toastExpired"), "warning");
          }
          invalidateOperatorDashboardCache();
          await refreshDashboard();
          return;
        }
      } else if (status === "on_the_way") await markTransportTripOnTheWay(trip.id);
      else if (status === "start_requested") await requestTransportTripStart(trip.id);
      else if (status === "parcel_collected" || status === "parcel_delivered") {
        // A wrong hand-over code is answered on the card, not as an error.
        const outcome = await (status === "parcel_collected" ? collectParcel : deliverParcel)(trip.id, patch.code);
        if (!outcome.ok) return outcome;
      } else await updateTransportTripStatus(trip.id, status, status === "cancelled" ? { ...patch, endedBy: "operator" } : patch);
      showToast(
        status === "accepted" ? "Trip has been accepted"
          : status === "on_the_way" ? t("tripReminders.op.onTheWayToast")
          : status === "arrived" ? "Marked as arrived"
            : status === "start_requested" ? "Trip start requested"
              : status === "parcel_collected" ? t("urrideParcel.collectedToast")
              : status === "parcel_delivered" ? t("urrideParcel.deliveredToast")
              : status === "completed" ? "Trip marked completed"
                : status === "cancelled" ? "Trip has been cancelled"
                  : "Trip has been updated",
        "success",
      );
      await refreshDashboard();
      return { ok: true };
    } catch (error) {
      setDashboardError(inlineErrorMessage(error, t("urride.opDash.tripUpdateError")));
      showToast(shortErrorToast(error, t("urride.opDash.tripUpdateError")), "danger");
      return { ok: false, reason: "error" };
    }
  }

  function handleDashboardBack() {
    goBackDashboardView();
  }

  return (
    <div className="kt-mobile-screen kt-safe-screen flex flex-col overflow-hidden bg-gray-50" data-back-swipe-scope>
      {switching ? (
        <div
          className="kt-mobile-viewport kt-safe-screen fixed inset-0 z-[70] flex flex-col bg-gray-50"
          role="status"
          aria-live="polite"
          aria-busy="true"
          data-loading-region="operator-dashboard-switch"
        >
          <header className="shrink-0 border-b border-gray-100 bg-white px-3 py-3 shadow-sm sm:px-4">
            <div className="flex items-center gap-3">
              <span className="inline-block h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-gray-300 border-t-gray-900" aria-hidden="true" />
              <p className="truncate text-sm font-bold text-gray-900">
                {switching.mode === "company" ? t("prelaunchFixes.switchingCompany") : t("prelaunchFixes.switchingSolo")}
              </p>
            </div>
          </header>
          <div className="min-h-0 flex-1 overflow-hidden">
            <OperatorOutline />
          </div>
        </div>
      ) : null}
      <header className="shrink-0 border-b border-gray-100 bg-white px-3 py-3 shadow-sm sm:px-4">
        <div className="flex w-full items-center gap-3">
          <AppBackTab
            onBack={handleDashboardBack}
            label={activeView === "dashboard" ? t("urride.opDash.backPrev") : t("urride.opDash.backDashboard")}
            historyKey="transport-operator-dashboard"
            className="rounded-full border border-gray-200 bg-white hover:bg-gray-50"
            transientLayer
          />

          <div className="min-w-0 flex-1">
            <h1 className="truncate text-lg font-black text-gray-950">
              {activeView === "waiting" ? t("urride.opDash.titleWaiting") : activeView === "history" ? t("urride.opDash.titleHistory") : t("urride.opDash.titleDashboard")}
            </h1>
            <p className="truncate text-xs text-gray-500">
              {account?.displayCode} - {fleetName}
            </p>
          </div>

          {dashboardReadOnly ? (
            <span className="hidden h-10 items-center gap-2 rounded-full border border-blue-100 bg-blue-50 px-3 text-sm font-black text-blue-700 sm:flex">
              <FiShield size={16} />
              {t("urride.opDash.readOnlyBadge")}
            </span>
          ) : (
            <button
              type="button"
              onClick={handleAvailabilityToggle}
              disabled={availabilitySaving}
              data-direction="urride-availability"
              aria-busy={availabilitySaving || undefined}
              className={`hidden h-10 items-center gap-2 rounded-full border px-3 text-sm font-black transition sm:flex ${
                isActive
                  ? "border-green-200 bg-green-100 text-green-700"
                  : "border-gray-200 bg-gray-100 text-gray-600"
              } disabled:cursor-wait disabled:opacity-75`}
            >
              <span className={`h-2.5 w-2.5 rounded-full ${isActive ? "bg-green-600" : "bg-gray-400"}`} />
              {isActive ? t("urride.opDash.active") : t("urride.opDash.offline")}
            </button>
          )}
          {canSetHours && activeView === "dashboard" ? (
            <span className="hidden sm:flex">
              <OnlineHoursArrow
                open={hoursOpen}
                automatic={Boolean(onlineHours?.enabled)}
                onClick={() => showHoursCard(!hoursOpen)}
                className="h-10 rounded-full border border-gray-200 bg-white px-3 text-gray-700"
              />
            </span>
          ) : null}

          {hasWaitingPassengers && (
            <button
              type="button"
              aria-label={t("urride.opDash.waitingPassengersAria")}
              title={t("urride.opDash.waitingPassengersAria")}
              onClick={() => activeView === "waiting" ? goBackDashboardView() : openDashboardView("waiting")}
              className={`relative h-10 w-10 rounded-full border flex items-center justify-center transition ${
                activeView === "waiting"
                  ? "border-green-200 bg-green-100 text-green-700"
                  : "border-gray-200 bg-white text-gray-800 hover:bg-gray-50"
              }`}
            >
              <FiUsers size={18} />
              <span className="absolute -right-1 -top-1 min-w-5 rounded-full bg-green-600 px-1 text-[10px] font-black leading-5 text-white">
                {waitingPassengers.length}
              </span>
            </button>
          )}

          {showDashboardSwitcher ? (
            <OperatorDashboardSwitcher
              ref={dashboardSwitcherRef}
              account={account}
              currentActive={isActive}
              onSwitch={(choice) => {
                // Only one dashboard is online at a time.
                if (isActive) {
                  showToast(t("urride.opDash.goOfflineToSwitch"), "warning");
                  return;
                }
                onSwitchWorkMode(choice.mode, choice.companyId);
              }}
            />
          ) : null}
          {/* Fleet HQ: owners and operators with a company responsibility. A
              basic company operator has only this dashboard. */}
          {hasCompanyAccount && (canOpenCompanyHq || (!showDashboardSwitcher && (companyAccounts || []).some((item) => item?.access?.canViewCompanyHq))) ? <TransportGroupSwitcher accounts={companyAccounts} activeAccount={shownCompanyAccount} badge={companyBadgeCount} canOpen={canOpenCompanyHq} onOpen={onOpenCompany} onSwitch={onSwitchCompany} /> : null}

          <button
            type="button"
            aria-label={t("urride.opDash.notificationsAria")}
            data-direction="urride-notifications"
            onClick={() => {
              markNotificationsSeen(alertSeenScope, alertNotificationItems);
              setSeenVersion((version) => version + 1);
              setOperatorAlertsOpen(true);
            }}
            className="kt-touchable relative h-10 w-10 rounded-full border border-gray-200 bg-white flex items-center justify-center hover:bg-gray-50"
          >
            <FiBell size={18} />
            {unreadAlertCount ? (
              <span className="absolute -right-1 -top-1 min-w-5 rounded-full bg-red-500 px-1 text-center text-[10px] font-black leading-5 text-white">
                {unreadAlertCount > 9 ? "9+" : unreadAlertCount}
              </span>
            ) : null}
          </button>

          <button
            type="button"
            aria-label={t("urride.opDash.openMenuAria")}
            onClick={() => setOperatorMenuOpen(true)}
            className="h-10 rounded-full border border-gray-200 bg-white px-3 text-sm font-black text-gray-800 flex items-center justify-center gap-2 hover:bg-gray-50"
          >
            <FiMoreVertical size={18} />
            <span>{t("urride.opDash.menu")}</span>
          </button>
        </div>
      </header>

      <main className={`min-h-0 w-full flex-1 touch-pan-y overflow-y-auto overscroll-contain px-3 py-4 sm:px-5 xl:px-8 [-webkit-overflow-scrolling:touch] ${showAcceptedCard ? "pb-[calc(var(--kt-safe-area-bottom)+15rem)]" : "pb-[calc(var(--kt-safe-area-bottom)+1rem)]"}`}>
        <EnforcementNoticeBanner targetTypes={["transport_operator"]} className="mb-4" />
        {dashboardError && (
          <div className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-800">
            {dashboardError}
          </div>
        )}

        {dashboardReadOnly ? (
          <div className="mb-4 rounded-2xl border border-blue-100 bg-blue-50 px-4 py-3 text-sm font-bold leading-6 text-blue-800">
            {dashboardReadOnlyReason}
          </div>
        ) : null}

        {isActive && !dashboardReadOnly ? (
          <OperatorVisibilityStatus
            displayName={form.name}
            fleetType={form.fleetType}
            serviceCategory={form.category}
            isBooked={() => activeTripRef.current}
          />
        ) : null}

        {activeView === "waiting" ? (
          <WaitingPassengersScreen
            passengers={waitingPassengers}
            focusTripId={focusTripId}
            onFocusShown={clearFocusTrip}
            now={now}
            fleetName={fleetName}
            isActive={isActive}
            availabilityText={availabilityText}
            account={account}
            readOnly={dashboardReadOnly}
            onBack={goBackDashboardView}
            onUpdateTrip={handleTripStatusUpdate}
            onViewRoute={openPassengerTripRoute}
            broadcastNote={broadcastNote}
          />
        ) : activeView === "history" ? (
          <TripHistoryScreen
            trips={tripHistory}
            fleetName={fleetName}
            onBack={goBackDashboardView}
          />
        ) : (
          <>
        <div className="mb-4 flex sm:hidden">
          {dashboardReadOnly ? (
            <div className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-blue-100 bg-blue-50 text-sm font-black text-blue-700">
              <FiShield size={16} />
              {isCompanySuspended ? t("urride.opDash.companySuspendedShort") : t("urride.opDash.readOnlyCompanyView")}
            </div>
          ) : (
            <div
              className={`flex h-11 w-full overflow-hidden rounded-2xl border transition ${
                isActive
                  ? "border-green-200 bg-green-100 text-green-700"
                  : "border-gray-200 bg-white text-gray-600"
              }`}
            >
              <button
                type="button"
                onClick={handleAvailabilityToggle}
                disabled={availabilitySaving}
                data-direction="urride-availability"
                aria-busy={availabilitySaving || undefined}
                className={`h-full min-w-0 flex-1 touch-manipulation text-sm font-black transition active:opacity-60 disabled:cursor-wait disabled:opacity-75 ${canSetHours ? "ps-14" : ""}`}
              >
                {availabilityText}
              </button>
              {canSetHours ? (
                <OnlineHoursArrow
                  open={hoursOpen}
                  automatic={Boolean(onlineHours?.enabled)}
                  onClick={() => showHoursCard(!hoursOpen)}
                  className={`h-full w-14 border-s ${isActive ? "border-green-200" : "border-gray-200"}`}
                />
              ) : null}
            </div>
          )}
        </div>
        {canSetHours && hoursCard ? (
          <div ref={hoursCardRef} className="kt-online-hours-drop" data-direction-quiet={hoursOpen || undefined} data-open={hoursOpen || undefined} inert={hoursOpen ? undefined : ""}>
            <div className="min-h-0 overflow-hidden">
              <OnlineHoursCard
                id={ONLINE_HOURS_CARD_ID}
                vehicle={hoursVehicle}
                online={isActive}
                onBeforeStart={async () => {
                  // As when they go online themselves: the location sheet first.
                  const consent = await requestOperatorBackgroundConsent().catch(() => "skip");
                  liveLocationPromptRef.current = consent !== "later";
                }}
                onSaved={(hours) => {
                  if (hours && hours.active !== isActive) followSwitchedVehicle(hours.active, hours.fleetId);
                }}
              />
            </div>
          </div>
        ) : null}

        {liveTrip ? (
          <OperatorLiveTripHeaderCard
            trip={liveTrip}
            fleetName={fleetName}
            onViewRoute={() => openPassengerTripRoute(liveTrip)}
            onOpenEmergency={openOperatorEmergency}
          />
        ) : null}

        {!dashboardReadOnly && canEditOwnFleet && operatorHealth.known && operatorHealth.score < 100 ? (
          <div className="mb-4">
            <HealthScoreCard health={operatorHealth} onEditProfile={onEditRegistration} />
          </div>
        ) : null}

        <section className="relative mb-4 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
          {operatorHealth.known && isTrustedSetup(operatorHealth.score >= 100, verificationStatus) ? <TrustedTag verified={isVerifiedStatus(verificationStatus)} /> : null}
          <ProfileCover
            pictures={pictures}
            className="relative -mx-4 -mt-4 h-28 w-[calc(100%+2rem)] rounded-t-[15px] bg-gradient-to-br from-green-800 via-green-700 to-emerald-600 sm:h-36"
          />
          <div className="pointer-events-none relative -mt-11 mb-3 flex">
            <span className="pointer-events-auto rounded-3xl bg-white p-1 shadow-md">
              <ProfilePicture pictures={pictures} corners="rounded-[1.25rem]" className="h-20 w-20 bg-gray-900 text-2xl font-black text-white">
                {String(operatorName || "O").slice(0, 1).toUpperCase()}
              </ProfilePicture>
            </span>
          </div>
          {pictures.viewer}
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-green-50 px-3 py-1 text-xs font-black uppercase tracking-wide text-green-700">
              {t("urride.opDash.fleetProfile")}
            </span>
            <button
              type="button"
              onClick={() => setVerificationOpen(true)}
              className={`rounded-full border px-3 py-1 text-xs font-black transition hover:brightness-95 ${verification.colorClass}`}
            >
              {translateUi(verification.label)}
            </button>
          </div>

          <h2 className="mt-4 text-3xl font-black text-gray-950">{fleetName}</h2>
          <p className="mt-1 text-sm font-black text-gray-500">
            {account?.displayCode} - {form.category || t("urride.opDash.transportFallback")} - {form.fleetType || t("urride.opDash.fleetFallback")} - {form.plateNumber || t("urride.opDash.noPlate")}
          </p>

          <div className="mt-4 grid gap-2">
            <FleetSummaryLine icon={FiUser} value={operatorName} />
            <FleetSummaryLine
              icon={FiMapPin}
              value={operatingArea}
              action={
                isUsableAreaText(operatingArea) ? (
                  <LocateAreaIconButton label={t("urride.opDash.locateOperatingArea")} onClick={() => openOperatorArea(operatingArea)} />
                ) : null
              }
            />
            <FleetSummaryLine
              icon={FiHome}
              value={homeBase}
              action={
                isUsableAreaText(homeBase) ? (
                  <LocateAreaIconButton label={t("urride.opDash.locateHomeBase")} onClick={() => openOperatorArea(homeBase, "home-base")} />
                ) : null
              }
            />
          </div>

          {!dashboardReadOnly && canEditOwnFleet ? (
            <button
              type="button"
              onClick={onEditRegistration}
              className="mt-5 h-12 w-full rounded-2xl border border-gray-200 text-sm font-black text-gray-700 hover:bg-gray-50"
            >
              <span className="flex items-center justify-center gap-2">
                <FiEdit3 size={17} />
                {t("urride.opDash.editProfile")}
              </span>
            </button>
          ) : null}
        </section>

        <VerificationRequestNotice
          sector="transport"
          resourceTypes={["transport_operator_verification", "transport_document_verification", "transport_solo_fleet_verification"]}
          actionLabel="Upload documents"
          onAction={onEditRegistration}
          className="mb-4"
        />
        {/* "Get more passengers": a company vehicle's fares and photos are
            the company's, so it shows in Fleet HQ instead. */}
        {!dashboardReadOnly && canEditOwnFleet && account?.fleetId ? (
          <OperatorGrowthTips
            kind="operator"
            className="mb-4"
            fleetIds={[account.fleetId]}
            fareFleets={[{ id: account.fleetId, pricePerKm: Number(form.pricePerKm || 0) }]}
            base={{
              isActive,
              verificationStatus,
              setupScore: operatorHealth.known ? operatorHealth.score : null,
              photoCount: dashboard?.fleet ? fleetPhotoCount(dashboard.fleet.public_fleet_photos) : null,
              rating: reviews.averageRating,
              reviewCount: dashboard ? reviews.count ?? 0 : null,
              areaName: isUsableAreaText(form.operatingArea || form.city) ? form.operatingArea || form.city : "",
            }}
            actions={{
              goOnline: () => handleAvailabilityToggle(),
              verify: onEditRegistration,
              editFares: onEditRegistration,
              addPhotos: onEditRegistration,
              completeProfile: onEditRegistration,
              changeArea: onEditRegistration,
              setHours: openTripControls,
              shareProfile: () => setShareProfileOpen(true),
              readReviews: () => document.getElementById(OPERATOR_REVIEWS_SECTION_ID)?.scrollIntoView({ behavior: "smooth", block: "start" }),
            }}
          />
        ) : null}

        {scheduledTrips.length && !dashboardReadOnly ? (
          <UpcomingTripsContainer
            trips={scheduledTrips}
            now={now}
            onOpen={() => openDashboardView("waiting")}
            onUpdateTrip={handleTripStatusUpdate}
          />
        ) : null}

        <div className="grid gap-4 xl:grid-cols-2">
          <TodaysDemandContainer
            waitingPassengers={waitingPassengers}
            today={today}
            account={account}
            isActive={isActive}
            loading={dashboardLoading}
            onRefresh={refreshDashboard}
            onOpenWaiting={hasWaitingPassengers ? () => openDashboardView("waiting") : undefined}
          />
          <OperationsContainer
            isActive={isActive}
            availabilityText={availabilityText}
            service={form.category || t("urride.opDash.transportFallback")}
            baseFare={form.baseFare || t("urride.opDash.notAdded")}
            pricePerKm={form.pricePerKm || t("urride.opDash.notAdded")}
            pricePerHour={form.pricePerHour || t("urride.opDash.notAdded")}
            waitingCount={waitingPassengers.length}
            verification={verification}
            readOnly={dashboardReadOnly}
            saving={availabilitySaving}
            onToggle={handleAvailabilityToggle}
            onShowVerification={() => setVerificationOpen(true)}
          />
          <TripControlsContainer
            controls={tripControls}
            saving={controlsSaving}
            readOnly={dashboardReadOnly}
            onSave={handleTripControlsSave}
          />
          <VerificationCenterContainer
            verification={verification}
            center={dashboard?.verificationCenter}
            onOpen={() => setVerificationOpen(true)}
          />
          <EarningsContainer earnings={earnings} account={account} />
          <ReviewsContainer reviews={reviews} />
          <OperatorAlertsContainer alerts={alertRows} />
          <OperatorToolsContainer
            hasWaitingPassengers={hasWaitingPassengers}
            readOnly={dashboardReadOnly}
            onOpenWaiting={hasWaitingPassengers ? () => openDashboardView("waiting") : undefined}
            onOpenHistory={() => openDashboardView("history")}
            onOpenTripControls={openTripControls}
          />
        </div>
          </>
        )}
      </main>

      {showAcceptedCard ? (
        <OperatorTripAcceptedCard
          trip={acceptedTrip}
          onViewTrip={() => openDashboardView("waiting")}
          onViewRoute={() => openPassengerTripRoute(acceptedTrip)}
        />
      ) : null}

      <OperatorVerificationModal
        open={verificationOpen}
        config={verification}
        fleetName={fleetName}
        onClose={() => setVerificationOpen(false)}
      />

      <OperatorAlertsDrawer
        open={operatorAlertsOpen}
        alerts={alertRows}
        showCampaigns={!dashboardReadOnly}
        fleetName={fleetName}
        operatorName={operatorName}
        onClose={() => setOperatorAlertsOpen(false)}
        onMarkAllRead={() => {
          markNotificationsSeen(alertReadScope, alertNotificationItems);
          Promise.all(alertNotificationItems.filter((alert) => alert.unread).map((alert) => markOperatorAlertRead(alert.alertId))).catch(() => {});
          setSeenVersion((version) => version + 1);
          showToast("All alerts marked read", "success");
        }}
        onRead={(alert) => {
          markNotificationsSeen(alertReadScope, [alert]);
          if (alert.alertId) markOperatorAlertRead(alert.alertId).catch(() => {});
          setSeenVersion((version) => version + 1);
        }}
        onOpenWaiting={hasWaitingPassengers ? () => {
          openDashboardView("waiting");
          setOperatorAlertsOpen(false);
        } : undefined}
        onOpenHistory={() => {
          openDashboardView("history");
          setOperatorAlertsOpen(false);
        }}
      />

      <OperatorMenuDrawer
        open={operatorMenuOpen}
        account={account}
        fleetName={fleetName}
        operatorName={operatorName}
        operatingArea={operatingArea}
        availabilityText={availabilityText}
        isActive={isActive}
        verification={verification}
        homeBase={homeBase}
        fleetType={form.fleetType || t("urride.opDash.notAdded")}
        documents={documentsSkipped ? t("urride.opDash.documentsSkipped") : t("urride.opDash.documentsSubmitted")}
        companyAccount={shownCompanyAccount}
        companyOperationBadgeCount={companyBadgeCount}
        companyLoading={companyLoading}
        readOnly={dashboardReadOnly}
        availabilitySaving={availabilitySaving}
        onClose={() => setOperatorMenuOpen(false)}
        onToggleAvailability={handleAvailabilityToggle}
        onOpenDashboard={() => {
          resetDashboardView();
          setOperatorMenuOpen(false);
        }}
        onOpenWaiting={() => {
          openDashboardView("waiting");
          setOperatorMenuOpen(false);
        }}
        onOpenHistory={() => {
          openDashboardView("history");
          setOperatorMenuOpen(false);
        }}
        onShowVerification={() => {
          setVerificationOpen(true);
          setOperatorMenuOpen(false);
        }}
        onOpenTripControls={() => {
          setOperatorMenuOpen(false);
          openTripControls();
        }}
        onOpenSafety={() => {
          setOperatorMenuOpen(false);
          setOperatorSafetyOpen(true);
        }}
        onEditProfile={canEditOwnFleet ? () => {
          setOperatorMenuOpen(false);
          onEditRegistration?.();
        } : undefined}
        onOpenCompany={() => {
          setOperatorMenuOpen(false);
          onOpenCompany?.();
        }}
        onRegisterCompany={() => {
          setOperatorMenuOpen(false);
          onRegisterCompany?.();
        }}
        onChooseDashboard={showDashboardSwitcher ? () => {
          setOperatorMenuOpen(false);
          dashboardSwitcherRef.current?.open();
        } : undefined}
        onSwitchWorkMode={onSwitchWorkMode && account?.hasSoloFleet && account?.hasCompanyFleet && !dashboardReadOnly ? (mode) => {
          // Only one fleet takes rides at a time.
          if (isActive) {
            showToast(t("urride.opDash.goOfflineToSwitch"), "warning");
            return;
          }
          setOperatorMenuOpen(false);
          onSwitchWorkMode(mode);
        } : undefined}
        onStartSoloFleet={onStartSoloFleet && account?.hasCompanyFleet && !account?.hasSoloFleet && !dashboardReadOnly ? () => {
          setOperatorMenuOpen(false);
          onStartSoloFleet();
        } : undefined}
        onLocateArea={(areaText, kind) => {
          setOperatorMenuOpen(false);
          openOperatorArea(areaText, kind);
        }}
        onRequestDeletion={() => {
          setOperatorMenuOpen(false);
          setAccountDeletionOpen(true);
        }}
        onShareProfile={account?.fleetId || account?.companyFleetId ? () => {
          setOperatorMenuOpen(false);
          window.setTimeout(() => setShareProfileOpen(true), 150);
        } : undefined}
        onLeaveCompany={onLeaveCompany && shownCompanyAccount?.id && !shownCompanyAccount?.access?.isOwner && !dashboardReadOnly ? () => {
          setOperatorMenuOpen(false);
          window.setTimeout(() => setLeaveCompanyOpen(true), 150);
        } : undefined}
      />

      <ShareProfileSheet
        open={shareProfileOpen}
        onClose={() => setShareProfileOpen(false)}
        kind="operator"
        profileId={account?.fleetId || account?.companyFleetId}
        name={fleetName}
        subtitle={operatorName}
      />

      <OnlineElsewhereCard
        ref={onlineElsewhereCardRef}
        onConfirm={() => handleAvailabilityToggle({ leaveCompanyConfirmed: true })}
      />

      <GoingOnlineNoticeCard ref={goingOnlineNoticeRef} />

      <OperatorLeaveCompanyDialog
        open={leaveCompanyOpen}
        company={companyAccount}
        onClose={() => setLeaveCompanyOpen(false)}
        onConfirm={async () => {
          await onLeaveCompany?.(companyAccount);
          setLeaveCompanyOpen(false);
        }}
      />

      <OperatorSafetyDrawer
        open={operatorSafetyOpen}
        fleetName={fleetName}
        operatorName={operatorName}
        onClose={() => setOperatorSafetyOpen(false)}
      />

      <OperatorAccountDeletionDrawer
        open={accountDeletionOpen}
        fleetName={fleetName}
        operatorName={operatorName}
        onClose={() => setAccountDeletionOpen(false)}
      />
    </div>
  );
}

function ProfileItem({ icon, label, value, action }) {
  useUiLocale();
  return (
    <div className="rounded-2xl border border-gray-100 bg-gray-50/70 p-4 transition hover:border-green-100 hover:bg-green-50/40">
      <div className="flex items-start justify-between gap-3">
        {createElement(icon, { size: 18, className: "text-green-700" })}
        {action}
      </div>
      <p className="mt-2 text-xs font-black uppercase tracking-wide text-gray-400">{translateUi(label)}</p>
      <p className="mt-1 break-words text-sm font-black text-gray-950">{value}</p>
    </div>
  );
}

function useDrawerTransition(open, duration = OPERATOR_DRAWER_TRANSITION_MS) {
  const [rendered, setRendered] = useState(open);
  const [panelOpen, setPanelOpen] = useState(open);

  useEffect(() => {
    let frameId = null;
    let timerId = null;

    if (open) {
      setRendered(true);
      if (!rendered) {
        setPanelOpen(false);
        frameId = window.requestAnimationFrame(() => setPanelOpen(true));
      } else {
        setPanelOpen(true);
      }
      return () => {
        if (frameId) window.cancelAnimationFrame(frameId);
      };
    }

    if (rendered) {
      setPanelOpen(false);
      timerId = window.setTimeout(() => setRendered(false), duration);
    }

    return () => {
      if (frameId) window.cancelAnimationFrame(frameId);
      if (timerId) window.clearTimeout(timerId);
    };
  }, [duration, open, rendered]);

  return { rendered, panelOpen };
}

function FleetSummaryLine({ icon, value, action }) {
  useUiLocale();
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-2xl bg-gray-50 px-4 py-3">
      {createElement(icon, { size: 19, className: "shrink-0 text-green-700" })}
      <span className="min-w-0 flex-1 truncate text-base font-black text-gray-700">{value}</span>
      {action}
    </div>
  );
}

function LocateAreaIconButton({ label, onClick }) {
  useUiLocale();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={translateUi(label)}
      title={translateUi(label)}
      className="kt-touchable flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-emerald-200 bg-slate-950 text-white shadow-sm transition hover:bg-slate-900"
    >
      <FiNavigation size={17} />
    </button>
  );
}

export function OperatorLiveTripHeaderCard({ trip, fleetName, onViewRoute, onOpenEmergency }) {
  useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuClosing, setMenuClosing] = useState(false);
  const menuRef = useRef(null);
  const menuButtonRef = useRef(null);
  const closeTimerRef = useRef(null);
  const passengerPhone = trip.contactPhone || trip.raw?.contact_phone || "";
  const paused = trip.status === "paused";
  const awaitingStart = trip.status === "start_requested";
  const isDelivery = (trip.tripType || trip.raw?.trip_type || trip.raw?.trip_mode) === "delivery";
  const statusLabel = awaitingStart ? t("urride.opDash.liveStatusWaiting") : paused ? t("urride.opDash.liveStatusPaused") : isDelivery ? t("urrideParcel.itemCollected") : t("urride.opDash.liveStatusInProgress");

  const clearCloseTimer = useCallback(() => {
    if (!closeTimerRef.current || typeof window === "undefined") return;
    window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = null;
  }, []);

  const closeMenu = useCallback((immediate = false) => {
    clearCloseTimer();
    if (immediate) {
      setMenuOpen(false);
      setMenuClosing(false);
      return;
    }

    setMenuOpen((wasOpen) => {
      if (wasOpen) {
        setMenuClosing(true);
        closeTimerRef.current = window.setTimeout(() => {
          setMenuClosing(false);
          closeTimerRef.current = null;
        }, 190);
      }
      return false;
    });
  }, [clearCloseTimer]);

  const openMenu = useCallback(() => {
    clearCloseTimer();
    setMenuClosing(false);
    setMenuOpen(true);
  }, [clearCloseTimer]);

  const toggleMenu = useCallback(() => {
    if (menuOpen && !menuClosing) closeMenu();
    else openMenu();
  }, [closeMenu, menuClosing, menuOpen, openMenu]);

  useEffect(() => {
    closeMenu(true);
  }, [closeMenu, trip?.id, trip?.status]);

  useEffect(() => () => clearCloseTimer(), [clearCloseTimer]);

  useEffect(() => {
    if (!menuOpen) return undefined;

    function handlePointerDown(event) {
      const target = event.target;
      if (menuRef.current?.contains(target) || menuButtonRef.current?.contains(target)) return;
      closeMenu();
    }

    function handleKeyDown(event) {
      if (event.key === "Escape") closeMenu();
    }

    document.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [closeMenu, menuOpen]);

  async function shareRouteStatus() {
    const text = [
      t("urride.opDash.shareStatusLine", { status: statusLabel }),
      t("urride.opDash.sharePassenger", { name: trip.name }),
      t("urride.opDash.shareRoute", { route: trip.route }),
      t("urride.opDash.sharePickup", { pickup: trip.pickup }),
      t("urride.opDash.shareDropoff", { destination: trip.destination }),
    ].filter(Boolean).join("\n");

    try {
      if (navigator.share) {
        await navigator.share({
          title: t("urride.opDash.shareTitle"),
          text,
        });
        closeMenu(true);
        return;
      }

      if (!navigator.clipboard) throw new Error(t("urride.opDash.clipboardUnavailable"));
      await navigator.clipboard.writeText(text);
      closeMenu(true);
      showToast(t("urride.opDash.routeCopied"), "success");
    } catch (error) {
      if (error?.name === "AbortError") return;
      showToast(shortErrorToast(error, "Couldn't share route"), "danger");
    }
  }

  async function reportConcern() {
    try {
      await createSupportTicket({
        category: "Transport",
        priority: "high",
        subject: t("urride.opDash.concernSubject", { name: trip.name }),
        message: [
          t("urride.opDash.concernTripId", { id: trip.id }),
          t("urride.opDash.concernFleet", { name: fleetName }),
          t("urride.opDash.concernPassenger", { name: trip.name }),
          t("urride.opDash.concernStatus", { status: statusLabel }),
          t("urride.opDash.concernRoute", { route: trip.route }),
          t("urride.opDash.concernPickup", { pickup: trip.pickup }),
          t("urride.opDash.concernDropoff", { destination: trip.destination }),
        ].join("\n"),
      });
      closeMenu(true);
      showToast("Concern sent to support", "success");
    } catch (error) {
      showToast(shortErrorToast(error, "Concern not sent"), "danger");
    }
  }

  return (
    <section className="relative mb-4 overflow-visible rounded-[28px] border border-emerald-100 bg-gradient-to-br from-white via-emerald-50/70 to-white p-4 shadow-[0_18px_48px_rgba(15,23,42,0.08)]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.18em] text-emerald-700">
            <FiRadio size={14} />
            {t("urride.opDash.liveUpdate")}
          </p>
          <h2 className="mt-1 break-words text-lg font-black leading-tight text-gray-950">{trip.title}</h2>
          <p className="mt-1 text-xs font-bold text-gray-500">
            {t("urride.opDash.liveStatusLine", { fleet: fleetName, name: trip.name, status: statusLabel })}
          </p>
        </div>
        <button
          ref={menuButtonRef}
          type="button"
          onClick={toggleMenu}
          className="kt-touchable flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-slate-950 text-white shadow-sm"
          aria-expanded={menuOpen}
          aria-label={t("urride.opDash.tripActionsAria")}
        >
          <FiMoreHorizontal size={18} />
        </button>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(190px,280px)] sm:items-stretch">
        <div className="rounded-2xl border border-white bg-white/80 px-3 py-3 shadow-sm">
          <p className="text-[11px] font-black uppercase tracking-[0.14em] text-gray-400">{t("urride.opDash.currentRoute")}</p>
          <p className="mt-1 break-words text-sm font-black leading-5 text-gray-950">{trip.route}</p>
          <button
            type="button"
            onClick={onViewRoute}
            disabled={!trip.pickup || !trip.destination}
            className="mt-3 inline-flex h-9 items-center gap-2 rounded-full bg-emerald-600 px-3 text-xs font-black text-white shadow-sm disabled:bg-gray-300"
          >
            <FiNavigation size={15} />
            {t("urride.opDash.viewRoute")}
          </button>
        </div>
        {awaitingStart ? (
          <div className="rounded-2xl border border-sky-100 bg-sky-50 px-3 py-3">
            <p className="text-[11px] font-black uppercase tracking-[0.14em] text-sky-700">{t("urride.opDash.passengerApproval")}</p>
            <p className="mt-1 text-xl font-black text-slate-950">{t("urride.opDash.pending")}</p>
            <p className="mt-1 text-xs font-bold leading-5 text-sky-700">{t("urride.opDash.pendingHint")}</p>
          </div>
        ) : (
          <OperatorLiveTripMetric trip={trip} />
        )}
      </div>

      {menuOpen || menuClosing ? (
        <div
          ref={menuRef}
          className={`absolute right-4 top-14 z-40 w-[min(86vw,410px)] rounded-[24px] border border-slate-100 bg-slate-950 p-3 text-white shadow-2xl shadow-slate-950/25 ${
            menuClosing ? "kt-live-actions-pop-out pointer-events-none" : "kt-live-actions-pop"
          }`}
        >
          <div className="mb-3 rounded-2xl bg-white/10 px-3 py-2">
            <p className="flex items-center gap-2 text-[11px] font-black uppercase tracking-[0.16em] text-emerald-200">
              <FiShield size={14} />
              {t("urride.opDash.operatorSafety")}
            </p>
            <p className="mt-1 text-xs font-semibold leading-5 text-slate-200">
              {t("urride.opDash.liveSafetyHint")}
            </p>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <OperatorLiveAction icon={FiNavigation} label={t("urride.opDash.viewRoute")} onClick={() => {
              closeMenu(true);
              onViewRoute?.();
            }} />
            <OperatorLiveAction icon={FiPhone} label={passengerPhone ? t("urride.opDash.callPassenger") : t("urride.opDash.passengerPhoneUnavailable")} href={passengerPhone ? `tel:${passengerPhone}` : ""} disabled={!passengerPhone} />
            <OperatorLiveAction icon={FiShare2} label={t("urride.opDash.shareRouteStatus")} onClick={shareRouteStatus} />
            {/* Same as the passenger's SOS: opens Nearby Area emergency mode,
                which shows this country's emergency numbers and nearby help. */}
            <OperatorLiveAction
              icon={FiAlertTriangle}
              label={t("urride.activeTrips.sosEmergency")}
              onClick={() => {
                closeMenu(true);
                onOpenEmergency?.(trip);
              }}
              disabled={!onOpenEmergency}
              danger
            />
            <OperatorLiveAction icon={FiFlag} label={t("urride.opDash.reportConcern")} onClick={reportConcern} />
            <OperatorLiveAction icon={paused ? FiPlay : FiClock} label={paused ? t("urride.opDash.waitingPaused") : t("urride.opDash.liveTracking")} disabled />
          </div>
        </div>
      ) : null}
    </section>
  );
}

const OPERATOR_MIN_DISTANCE_UPDATE_METERS = 8;
const OPERATOR_MIN_PROGRESS_SAVE_MS = 7000;

function OperatorLiveTripMetric({ trip }) {
  useI18n();
  const [clockNow, setClockNow] = useState(Date.now());
  const isTime = trip.bookingMethod === "time";
  const [distanceMeters, setDistanceMeters] = useState(Number(trip?.distanceCoveredMeters || 0));
  const latestDistanceRef = useRef(Number(trip?.distanceCoveredMeters || 0));
  const previousPointRef = useRef(null);
  const lastSavedAtRef = useRef(0);

  useEffect(() => {
    if (!trip?.startedAt || !["in_progress", "paused"].includes(trip.status)) return undefined;
    const timer = window.setInterval(() => setClockNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [trip?.startedAt, trip?.status]);

  // Keep the local accumulator at least as high as the server value (which is
  // monotonic across both parties), so the driver's live number never regresses.
  useEffect(() => {
    const next = Number(trip?.distanceCoveredMeters || 0);
    latestDistanceRef.current = Math.max(latestDistanceRef.current, next);
    setDistanceMeters((current) => Math.max(current, next));
  }, [trip?.distanceCoveredMeters]);

  // The driver (operator) is the reliable distance source: meter the vehicle's
  // GPS while the trip is live so distance keeps counting from the vehicle even
  // if the passenger closes the app. Writes are monotonic server-side.
  useEffect(() => {
    if (isTime || trip?.status !== "in_progress" || !trip?.id) return undefined;
    if (!navigator.geolocation) return undefined;

    const watchId = navigator.geolocation.watchPosition(
      ({ coords }) => {
        const point = { lat: coords.latitude, lng: coords.longitude };
        const moved = distanceInMeters(previousPointRef.current, point);
        previousPointRef.current = point;
        if (!moved || moved > 250) return;

        latestDistanceRef.current += moved;
        setDistanceMeters(latestDistanceRef.current);
        const now = Date.now();
        if (moved < OPERATOR_MIN_DISTANCE_UPDATE_METERS && now - lastSavedAtRef.current < OPERATOR_MIN_PROGRESS_SAVE_MS) return;

        lastSavedAtRef.current = now;
        updateTransportTripProgress(trip.id, {
          distanceCoveredMeters: latestDistanceRef.current,
          latitude: point.lat,
          longitude: point.lng,
        }).catch(() => {});
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 1500, timeout: 12000 },
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [isTime, trip?.id, trip?.status]);

  const value = isTime
    ? formatTripElapsed(getElapsedTripSeconds({ ...trip, rawStatus: trip.status }, clockNow))
    : formatTripDistance(distanceMeters);
  const label = isTime ? t("urride.opDash.liveTimeUpdate") : t("urride.opDash.liveDistanceUpdate");
  const detail = isTime
    ? trip.status === "paused" ? t("urride.opDash.timerPausedPassenger") : t("urride.opDash.countingFromStart")
    : trip.status === "paused" ? t("urride.opDash.distancePausedPassenger") : t("urride.opDash.syncedFromProgress");

  return (
    <div className="rounded-2xl border border-emerald-100 bg-emerald-50 px-3 py-3">
      <p className="text-[11px] font-black uppercase tracking-[0.14em] text-emerald-700">{translateUi(label)}</p>
      <p className="mt-1 text-2xl font-black text-slate-950">{value}</p>
      <p className="mt-1 text-xs font-bold leading-5 text-emerald-700">{translateUi(detail)}</p>
      <TripCardAccuracyNote bookingMethod={trip.bookingMethod} />
    </div>
  );
}

function OperatorLiveAction({ icon, label, href = "", danger = false, disabled = false, onClick }) {
  useUiLocale();
  const className = `kt-touchable flex h-11 items-center gap-2 rounded-2xl px-3 text-left text-xs font-black transition ${
    disabled
      ? "bg-white/5 text-slate-500"
      : danger
        ? "bg-red-500/15 text-red-100 hover:bg-red-500/25"
        : "bg-white/10 text-white hover:bg-white/15"
  }`;
  const content = (
    <>
      {createElement(icon, { size: 16 })}
      <span className="min-w-0 truncate">{translateUi(label)}</span>
    </>
  );

  if (href && !disabled) {
    return (
      <a href={href} className={className}>
        {content}
      </a>
    );
  }

  return (
    <button type="button" onClick={onClick} disabled={disabled || !onClick} className={className}>
      {content}
    </button>
  );
}

function DashboardContainer({ id, title, subtitle, icon, children, action }) {
  useUiLocale();
  return (
    <section id={id} className="scroll-mt-4 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {icon ? (
              <span className="h-9 w-9 rounded-full bg-green-50 text-green-700 flex items-center justify-center">
                {createElement(icon, { size: 18 })}
              </span>
            ) : null}
            <div className="min-w-0">
              <h3 className="truncate font-black text-gray-950">{translateUi(title)}</h3>
              {subtitle ? <p className="mt-0.5 text-xs font-semibold text-gray-500">{translateUi(subtitle)}</p> : null}
            </div>
          </div>
        </div>
        {action}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

// Trips accepted for later, soonest first. The operator stays free for other
// bookings until they tap "I'm on my way" (or 20 minutes before pickup).
function UpcomingTripsContainer({ trips, now, onOpen, onUpdateTrip }) {
  useI18n();
  const [busyId, setBusyId] = useState("");
  async function leaveNow(trip) {
    setBusyId(trip.id);
    try {
      await onUpdateTrip(trip, "on_the_way");
    } finally {
      setBusyId("");
    }
  }
  return (
    <section className="mb-4 rounded-2xl border border-indigo-100 bg-white p-4 shadow-sm" data-testid="operator-upcoming-container">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-base font-black text-gray-950">
            <FiCalendar size={17} className="text-indigo-600" />
            {t("tripReminders.op.upcomingTitle")}
            <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-black text-indigo-700">{trips.length}</span>
          </h2>
          <p className="mt-1 text-xs font-semibold leading-5 text-gray-500">{t("tripReminders.op.upcomingSub")}</p>
        </div>
        <button type="button" onClick={onOpen} className="shrink-0 rounded-full border border-gray-200 px-3 py-1.5 text-xs font-black text-gray-700 hover:bg-gray-50">
          {t("tripReminders.op.openTrips")}
        </button>
      </div>
      <ul className="mt-3 grid gap-2">
        {trips.slice(0, 3).map((trip) => {
          const state = onTheWayState(trip, now);
          return (
            <li key={trip.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-gray-50 px-3 py-2.5">
              <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-start">
                <span className="block text-sm font-black text-gray-950">{formatTripPickupTime(trip.raw?.scheduled_at)}</span>
                <span className="block truncate text-xs font-semibold text-gray-600">{trip.route}</span>
              </button>
              {state === "ready" ? (
                <button
                  type="button"
                  onClick={() => leaveNow(trip)}
                  disabled={busyId === trip.id}
                  className="flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-indigo-600 px-3 text-xs font-black text-white disabled:bg-gray-300"
                >
                  <FiNavigation size={14} />
                  {t("tripReminders.op.onTheWay")}
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function TodaysDemandContainer({ waitingPassengers, today, account, isActive, loading, onRefresh, onOpenWaiting }) {
  useUiLocale();
  return (
    <DashboardContainer
      title={t("urride.opDash.todaysDemand")}
      subtitle={isActive ? t("urride.opDash.demandLive") : t("urride.opDash.demandOffline")}
      icon={FiRadio}
      action={
        <button
          type="button"
          onClick={onRefresh}
          className="h-9 w-9 rounded-full border border-gray-200 flex items-center justify-center text-gray-600 hover:bg-gray-50"
          aria-label={t("urride.opDash.refreshDemandAria")}
        >
          <FiRefreshCw size={16} className={loading ? "animate-spin" : ""} />
        </button>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <MetricCard label={t("urride.opDash.metricWaiting")} value={waitingPassengers.length} detail={t("urride.opDash.waitingDetail")} />
        <MetricCard label={t("urride.opDash.tripsToday")} value={today.trips || 0} detail={t("urride.opDash.tripsDetail")} />
        <MetricCard label={t("urride.opDash.earningsLabel")} value={formatOperatorMoney(today.earnings || 0, account)} detail={t("urride.opDash.earningsDetail")} />
        <MetricCard label={t("urride.opDash.responseLabel")} value={formatSeconds(today.averageResponseSeconds)} detail={t("urride.opDash.responseDetail")} />
      </div>
      <button
        type="button"
        onClick={onOpenWaiting}
        disabled={!onOpenWaiting}
        className="mt-4 h-11 w-full rounded-2xl bg-green-600 px-4 text-sm font-black text-white disabled:bg-gray-200 disabled:text-gray-500"
      >
        {waitingPassengers.length ? t("urride.opDash.openWaiting") : t("urride.opDash.noWaiting")}
      </button>
    </DashboardContainer>
  );
}

function OperationsContainer({
  isActive,
  availabilityText,
  service,
  baseFare,
  pricePerKm,
  pricePerHour,
  waitingCount,
  verification,
  readOnly = false,
  saving = false,
  onToggle,
  onShowVerification,
}) {
  useUiLocale();
  return (
    <DashboardContainer title={t("urride.opDash.operations")} subtitle={translateUi(availabilityText)} icon={FiTruck}>
      <div className="flex items-center justify-between rounded-2xl border border-gray-100 px-3 py-3">
        <span className="text-sm font-semibold text-gray-500">{t("urride.opDash.availabilityLabel")}</span>
        <ToggleSwitch checked={isActive} onChange={onToggle} disabled={readOnly || saving} />
      </div>
      <div className="mt-3 grid gap-3">
        <MiniRow label={t("urride.opDash.statusRow")} value={isActive ? t("urride.opDash.online") : t("urride.opDash.offline")} />
        <MiniRow label={t("urride.opDash.service")} value={service} />
        <MiniRow label={t("urride.opDash.baseFare")} value={baseFare} />
        <MiniRow label={t("urride.opDash.pricePerKm")} value={pricePerKm} />
        <MiniRow label={t("urride.opDash.pricePerHour")} value={pricePerHour} />
        <MiniRow label={t("urride.opDash.waitingRow")} value={t("urride.opDash.waitingValue", { count: waitingCount })} />
        <button
          type="button"
          onClick={onShowVerification}
          className={`flex items-center justify-between rounded-2xl border px-3 py-3 text-left ${verification.colorClass}`}
        >
          <span className="text-sm font-semibold">{t("urride.opDash.verificationRow")}</span>
          <span className="text-sm font-black">{translateUi(verification.label)}</span>
        </button>
      </div>
    </DashboardContainer>
  );
}

function TripControlsContainer({ controls, saving, readOnly = false, onSave }) {
  useUiLocale();
  const [draft, setDraft] = useState(() => ({
    acceptsRide: Boolean(controls.acceptsRide),
    acceptsDelivery: Boolean(controls.acceptsDelivery),
    maxDistanceKm: controls.maxDistanceKm || "",
    startTime: controls.startTime || "",
    endTime: controls.endTime || "",
    pauseReason: controls.pauseReason || "",
  }));

  useEffect(() => {
    setDraft({
      acceptsRide: Boolean(controls.acceptsRide),
      acceptsDelivery: Boolean(controls.acceptsDelivery),
      maxDistanceKm: controls.maxDistanceKm || "",
      startTime: controls.startTime || "",
      endTime: controls.endTime || "",
      pauseReason: controls.pauseReason || "",
    });
  }, [controls.acceptsRide, controls.acceptsDelivery, controls.maxDistanceKm, controls.startTime, controls.endTime, controls.pauseReason]);

  const update = (field, value) => {
    if (readOnly) return;
    setDraft((current) => ({ ...current, [field]: value }));
  };

  return (
    <DashboardContainer id={TRIP_CONTROLS_SECTION_ID} title={t("urride.opDash.tripControls")} subtitle={t("urride.opDash.tripControlsSub")} icon={FiSliders}>
      <div className="grid gap-3">
        {readOnly ? (
          <div className="rounded-2xl border border-blue-100 bg-blue-50 px-4 py-3 text-sm font-bold leading-6 text-blue-800">
            {t("urride.opDash.controlsReadOnly")}
          </div>
        ) : null}
        <ToggleRow label={t("urride.opDash.acceptRides")} checked={draft.acceptsRide} disabled={readOnly} onChange={() => update("acceptsRide", !draft.acceptsRide)} />
        <ToggleRow label={t("urride.opDash.acceptDeliveries")} checked={draft.acceptsDelivery} disabled={readOnly} onChange={() => update("acceptsDelivery", !draft.acceptsDelivery)} />
        <label className="grid gap-1">
          <span className="text-xs font-black uppercase tracking-wide text-gray-400">{t("urride.opDash.maxDistance")}</span>
          <input
            type="number"
            min="0"
            value={draft.maxDistanceKm}
            onChange={(event) => update("maxDistanceKm", event.target.value)}
            disabled={readOnly}
            className="h-11 rounded-2xl border border-gray-200 px-3 text-sm font-bold outline-none focus:border-green-500"
          />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <TimeInput label={t("urride.opDash.startLabel")} value={draft.startTime} disabled={readOnly} onChange={(value) => update("startTime", value)} />
          <TimeInput label={t("urride.opDash.endLabel")} value={draft.endTime} disabled={readOnly} onChange={(value) => update("endTime", value)} />
        </div>
        <label className="grid gap-1">
          <span className="text-xs font-black uppercase tracking-wide text-gray-400">{t("urride.opDash.pauseReasonLabel")}</span>
          <input
            value={draft.pauseReason}
            onChange={(event) => update("pauseReason", event.target.value)}
            disabled={readOnly}
            className="h-11 rounded-2xl border border-gray-200 px-3 text-sm font-bold outline-none focus:border-green-500"
            placeholder={t("urride.opDash.optional")}
          />
        </label>
        {!readOnly ? (
          <button
            type="button"
            onClick={() => onSave(draft)}
            disabled={saving}
            className="h-11 rounded-2xl bg-green-600 px-4 text-sm font-black text-white disabled:opacity-60"
          >
            {saving ? t("urride.opDash.savingControls") : t("urride.opDash.saveControls")}
          </button>
        ) : null}
      </div>
    </DashboardContainer>
  );
}

function VerificationCenterContainer({ verification, center, onOpen }) {
  useUiLocale();
  const docs = center?.documents || [];
  return (
    <DashboardContainer title={t("urride.opDash.verificationCenter")} subtitle={translateUi(verification.shortText)} icon={FiShield}>
      <div className={`rounded-2xl border p-4 ${verification.panelClass}`}>
        <p className="text-sm font-bold">{translateUi(verification.detail)}</p>
      </div>
      <div className="mt-3 grid gap-2">
        {docs.length ? docs.slice(0, 3).map((doc) => (
          <MiniRow key={doc.id} label={translateUi(doc.document_type)} value={doc.status || t("urride.opDash.submittedFallback")} />
        )) : (
          <p className="rounded-2xl bg-gray-50 px-4 py-3 text-sm font-bold text-gray-500">
            {t("urride.opDash.noDocRows")}
          </p>
        )}
      </div>
      <button
        type="button"
        onClick={onOpen}
        className="mt-3 h-11 w-full rounded-2xl border border-gray-200 px-4 text-sm font-black text-gray-700 hover:bg-gray-50"
      >
        {t("urride.opDash.viewVerificationDetails")}
      </button>
    </DashboardContainer>
  );
}

function EarningsContainer({ earnings, account }) {
  useUiLocale();
  const transactions = earnings.transactions || [];
  return (
    <DashboardContainer title={t("urride.opDash.earnings")} subtitle={t("urride.opDash.earningsSub")} icon={FiCreditCard}>
      <div className="grid gap-3 sm:grid-cols-3">
        <MetricCard label={t("urride.opDash.todayLabel")} value={formatOperatorMoney(earnings.today || 0, account)} />
        <MetricCard label={t("urride.opDash.walletLabel")} value={formatOperatorMoney(earnings.walletBalance || 0, account)} />
        <MetricCard label={t("urride.opDash.pendingLabel")} value={formatOperatorMoney(earnings.pendingPayout || 0, account)} />
      </div>
      <div className="mt-3 grid gap-2">
        {transactions.length ? transactions.slice(0, 3).map((item) => (
          <MiniRow key={item.id} label={item.description || item.type} value={formatCountryMoney(item.amount, item.currency || account?.form?.currency || account?.form?.countryCode || account?.form?.country)} />
        )) : (
          <p className="rounded-2xl bg-gray-50 px-4 py-3 text-sm font-bold text-gray-500">
            {t("urride.opDash.noTransactions")}
          </p>
        )}
      </div>
    </DashboardContainer>
  );
}

function ReviewsContainer({ reviews }) {
  useUiLocale();
  const items = reviews.items || [];
  return (
    <DashboardContainer id={OPERATOR_REVIEWS_SECTION_ID} title={t("urride.opDash.reviews")} subtitle={t("urride.opDash.reviewsSub")} icon={FiStar}>
      <div className="grid gap-3 sm:grid-cols-2">
        <MetricCard label={t("urride.opDash.averageLabel")} value={Number(reviews.averageRating || 0).toFixed(1)} detail={t("urride.opDash.starsDetail")} />
        <MetricCard label={t("urride.opDash.reviewsLabel")} value={reviews.count || 0} detail={t("urride.opDash.totalDetail")} />
      </div>
      <div className="mt-3 grid gap-2">
        {items.length ? items.slice(0, 2).map((review) => (
          <div key={review.id} className="rounded-2xl bg-gray-50 px-4 py-3">
            <p className="text-sm font-black text-gray-950">{t("urride.opDash.reviewLine", { name: review.passengerName, rating: review.rating })}</p>
            <p className="mt-1 text-xs font-semibold text-gray-500">{review.reviewText || t("urride.opDash.noWrittenReview")}</p>
          </div>
        )) : (
          <p className="rounded-2xl bg-gray-50 px-4 py-3 text-sm font-bold text-gray-500">
            {t("urride.opDash.reviewsAppear")}
          </p>
        )}
      </div>
    </DashboardContainer>
  );
}

function OperatorAlertsContainer({ alerts }) {
  useUiLocale();
  return (
    <DashboardContainer title={t("urride.opDash.operatorAlerts")} subtitle={t("urride.opDash.operatorAlertsSub")} icon={FiBell}>
      <div className="grid gap-2">
        {alerts.length ? alerts.slice(0, 4).map((alert) => (
          <div key={alert.id} className={`rounded-2xl border px-4 py-3 ${alert.read ? "kt-notif-read" : "kt-notif-unread kt-notif-tone-green"}`}>
            {(() => {
              const text = notificationDisplayText(alert.title, alert.body);
              return (
                <>
                  <p className="break-words text-sm font-black text-gray-950">{translateUi(text.title)}</p>
                  {text.body ? <ExpandableText text={text.body} className="mt-1 text-xs font-semibold text-gray-500" /> : null}
                </>
              );
            })()}
          </div>
        )) : (
          <p className="rounded-2xl bg-gray-50 px-4 py-3 text-sm font-bold text-gray-500">
            {t("urride.opDash.noAlerts")}
          </p>
        )}
      </div>
    </DashboardContainer>
  );
}

function OperatorAlertsDrawer({
  open,
  alerts,
  fleetName,
  operatorName,
  onClose,
  onMarkAllRead,
  onRead,
  onOpenWaiting,
  onOpenHistory,
  showCampaigns = false,
}) {
  useI18n();
  const { rendered, panelOpen } = useDrawerTransition(open);
  useBodyScrollLock(rendered);

  useEffect(() => {
    if (!rendered) return undefined;

    function handleKeyDown(event) {
      if (event.key === "Escape") onClose?.();
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose, rendered]);

  if (!rendered) return null;

  return (
    <AppPortal><div className={`kt-mobile-screen fixed inset-0 z-[1200] overflow-hidden ${panelOpen ? "pointer-events-auto" : "pointer-events-none"}`}>
      <button
        type="button"
        aria-label={t("urride.opDash.alertsCloseOverlay")}
        onClick={onClose}
        className={`absolute inset-0 border-0 bg-slate-950/35 p-0 transition-opacity duration-300 ${
          panelOpen ? "opacity-100" : "opacity-0"
        }`}
      />

      <section
        className={`kt-urmall-screen-panel absolute right-0 top-0 flex w-full max-w-md flex-col overflow-hidden bg-white shadow-2xl ${
          panelOpen ? "kt-explore-stack-enter" : "kt-explore-stack-leave-right"
        }`}
      >
        <header className="kt-header-glass flex items-start gap-4 px-4 py-4">
          <AppBackTab
            onBack={onClose}
            label={t("urride.opDash.alertsBack")}
            historyKey="transport-operator-alerts"
            className="shrink-0 rounded-full border border-gray-200 bg-white hover:bg-gray-50"
          />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-black uppercase tracking-wide text-green-700">{t("urride.opDash.operatorAlerts")}</p>
            <h2 className="mt-1 truncate text-xl font-black text-gray-950">{t("urride.opDash.alertsTitle")}</h2>
            <p className="mt-1 text-sm font-semibold text-gray-500">
              {t("urride.opDash.alertsStatusLine", { fleet: fleetName, operator: operatorName })}
            </p>
          </div>
          <button
            type="button"
            onClick={onMarkAllRead}
            aria-label={t("urride.opDash.markAllAria")}
            title={t("urride.opDash.markAllTitle")}
            className="kt-touchable grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-green-50 text-xl text-green-700 transition hover:bg-green-100"
          >
            <HiOutlineCheckCircle />
          </button>
        </header>

        <div className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain bg-gray-50 px-4 pb-[calc(var(--kt-safe-area-bottom)+1rem)] pt-4 [-webkit-overflow-scrolling:touch]">
          {showCampaigns ? <CampaignInboxSection inbox="urride.operator" className="mb-4" onNavigate={onClose} /> : null}
          <div className="space-y-3">
            {alerts.length ? alerts.map((alert) => (
              <article
                key={alert.id}
                onClick={() => onRead?.(alert)}
                className={`rounded-2xl border p-4 shadow-sm transition ${alert.read ? "kt-notif-read" : "kt-notif-unread kt-notif-tone-green"}`}
              >
                {(() => {
                  const text = notificationDisplayText(alert.title, alert.body);
                  return (
                    <>
                      <p className="break-words text-sm font-black text-gray-950">{translateUi(text.title)}</p>
                      {text.body ? <ExpandableText text={text.body} className="mt-1 text-sm font-semibold leading-6 text-gray-600" /> : null}
                    </>
                  );
                })()}
              </article>
            )) : (
              <div className="rounded-2xl border border-dashed border-gray-200 bg-white p-6 text-center">
                <p className="text-sm font-black text-gray-950">{t("urride.opDash.noAlertsTitle")}</p>
                <p className="mt-1 text-sm font-semibold text-gray-500">{t("urride.opDash.noAlertsBody")}</p>
              </div>
            )}
          </div>

          <div className="mt-4 grid gap-2">
            <ActionRow
              icon={FiUsers}
              label={t("urride.opDash.waitingPassengers")}
              detail={onOpenWaiting ? t("urride.opDash.reviewDemand") : t("urride.opDash.noWaitingNow")}
              onClick={onOpenWaiting}
            />
            <ActionRow
              icon={FiMap}
              label={t("urride.opDash.tripHistory")}
              detail={t("urride.opDash.viewCompletedRoutes")}
              onClick={onOpenHistory}
            />
          </div>
        </div>
      </section>
    </div></AppPortal>
  );
}

function OperatorToolsContainer({ hasWaitingPassengers, readOnly = false, onOpenHistory, onOpenWaiting, onOpenTripControls }) {
  useUiLocale();
  return (
    <DashboardContainer title={t("urride.opDash.operatorTools")} subtitle={readOnly ? t("urride.opDash.toolsReadOnly") : t("urride.opDash.toolsSub")} icon={FiCalendar}>
      <div className="grid gap-2">
        <ActionRow
          icon={FiUsers}
          label={t("urride.opDash.waitingPassengers")}
          detail={hasWaitingPassengers ? t("urride.opDash.reviewRequests") : t("urride.opDash.noWaitingNow")}
          onClick={onOpenWaiting}
        />
        <ActionRow icon={FiSliders} label={t("urride.opDash.controlsRow")} detail={readOnly ? t("urride.opDash.readOnlyRules") : t("urride.opDash.faresRules")} onClick={onOpenTripControls} />
        <ActionRow icon={FiMap} label={t("urride.opDash.tripHistory")} detail={t("urride.opDash.areasWorked")} onClick={onOpenHistory} />
      </div>
    </DashboardContainer>
  );
}

function MetricCard({ label, value, detail = "" }) {
  useUiLocale();
  return (
    <div className="rounded-2xl bg-gray-50 px-4 py-3">
      <p className="text-xs font-black uppercase tracking-wide text-gray-400">{translateUi(label)}</p>
      <p className="mt-1 break-words text-lg font-black text-gray-950">{value}</p>
      {detail ? <p className="mt-0.5 text-xs font-semibold text-gray-500">{translateUi(detail)}</p> : null}
    </div>
  );
}

function ToggleRow({ label, checked, disabled = false, onChange }) {
  useUiLocale();
  return (
    <div className="flex items-center justify-between rounded-2xl border border-gray-100 px-3 py-3">
      <span className="text-sm font-bold text-gray-700">{translateUi(label)}</span>
      <ToggleSwitch checked={checked} disabled={disabled} onChange={onChange} />
    </div>
  );
}

function TimeInput({ label, value, disabled = false, onChange }) {
  useUiLocale();
  return (
    <label className="grid gap-1">
      <span className="text-xs font-black uppercase tracking-wide text-gray-400">{translateUi(label)}</span>
      <input
        type="time"
        value={value || ""}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        className="h-11 rounded-2xl border border-gray-200 px-3 text-sm font-bold outline-none focus:border-green-500 disabled:bg-gray-50 disabled:text-gray-500"
      />
    </label>
  );
}

function formatSeconds(value) {
  const seconds = Number(value || 0);
  if (!seconds) return t("urride.opDash.na");
  if (seconds < 60) return `${seconds}s`;
  return `${Math.round(seconds / 60)}m`;
}

function MiniRow({ label, value, stacked = false }) {
  useUiLocale();
  // Stacked rows carry long free text (full pickup/drop-off addresses): the
  // label sits above the value so a wrapped address never runs over it.
  if (stacked) {
    return (
      <div className="flex min-w-0 flex-col gap-1.5 rounded-2xl border border-gray-100 px-4 py-3">
        <span className="text-xs font-black uppercase tracking-wide text-gray-400">{translateUi(label)}</span>
        <span className="break-words text-sm font-black leading-6 text-gray-950">{value}</span>
      </div>
    );
  }
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl border border-gray-100 px-3 py-3">
      <span className="shrink-0 text-sm font-semibold text-gray-500">{translateUi(label)}</span>
      <span className="min-w-0 break-words text-right text-sm font-black text-gray-950">{value}</span>
    </div>
  );
}

// The arrow at the end of the Online / Offline bar. A clock beside it says that
// automatic hours are on.
function OnlineHoursArrow({ open, automatic, onClick, className = "" }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      aria-controls={open ? ONLINE_HOURS_CARD_ID : undefined}
      aria-label={t(open ? "onlineHours.close" : "onlineHours.open")}
      data-direction="urride-auto-hours"
      className={`flex shrink-0 touch-manipulation items-center justify-center gap-1 transition active:opacity-60 ${className}`}
    >
      {automatic ? <FiClock size={14} aria-hidden="true" /> : null}
      <FiChevronDown size={18} aria-hidden="true" className={`transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
    </button>
  );
}

function ToggleSwitch({ checked, disabled = false, onChange }) {
  useUiLocale();
  return (
    <button
      type="button"
      aria-pressed={checked}
      disabled={disabled}
      onClick={onChange}
      className={`relative h-8 w-14 rounded-full border transition disabled:cursor-not-allowed disabled:opacity-70 ${
        checked ? "border-green-500 bg-green-600" : "border-gray-300 bg-gray-200"
      }`}
    >
      <span
        className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition ${
          checked ? "left-7" : "left-1"
        }`}
      />
    </button>
  );
}

function ActionRow({ icon, label, detail, onClick }) {
  useUiLocale();
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      className="flex w-full items-center gap-3 rounded-2xl border border-gray-100 px-3 py-3 text-left transition hover:border-green-200 hover:bg-green-50"
    >
      <span className="h-10 w-10 rounded-full bg-gray-100 text-green-700 flex items-center justify-center">
        {createElement(icon, { size: 18 })}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-black text-gray-950">{translateUi(label)}</span>
        <span className="block truncate text-xs font-semibold text-gray-500">{translateUi(detail)}</span>
      </span>
      <FiChevronRight className="shrink-0 text-gray-400" size={17} />
    </button>
  );
}

function WaitingPassengersScreen({ passengers, focusTripId = "", onFocusShown, now, fleetName, account, isActive, availabilityText, readOnly = false, broadcastNote = "", onBack, onUpdateTrip, onViewRoute }) {
  useI18n();
  // Opened from a push: scroll to that request and ring it for a moment, once
  // it is in the list (it may still be loading).
  const [ringedTripId, setRingedTripId] = useState("");
  const focusInList = Boolean(focusTripId) && passengers.some((trip) => String(trip.id) === focusTripId);
  useEffect(() => {
    if (!focusInList) return;
    const card = document.querySelector(`[data-request-trip-id="${CSS.escape(focusTripId)}"]`);
    card?.scrollIntoView({ block: "center", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? "auto" : "smooth" });
    setRingedTripId(focusTripId);
    onFocusShown?.();
  }, [focusInList, focusTripId, onFocusShown]);
  useEffect(() => {
    if (!ringedTripId) return undefined;
    const timer = window.setTimeout(() => setRingedTripId(""), 2600);
    return () => window.clearTimeout(timer);
  }, [ringedTripId]);
  // Requests and the trip in hand first; trips booked for later below, by pickup.
  const later = upcomingTrips(passengers, now);
  const laterIds = new Set(later.map((trip) => trip.id));
  const current = passengers.filter((trip) => !laterIds.has(trip.id));
  const renderCard = (passenger) => (
    <OperatorTripRequestCard
      key={passenger.id}
      ringed={ringedTripId === String(passenger.id)}
      passenger={passenger}
      account={account}
      isActive={isActive}
      readOnly={readOnly}
      now={now}
      otherTrips={passengers}
      onUpdateTrip={onUpdateTrip}
      onViewRoute={() => onViewRoute(passenger)}
    />
  );
  return (
    <section className="mx-auto max-w-5xl">
      <div className="mb-4 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="h-10 rounded-2xl border border-gray-200 bg-white px-4 text-sm font-black text-gray-700"
        >
          {t("urride.opDash.dashboardBtn")}
        </button>
        <span
          className={`rounded-full px-3 py-1 text-xs font-black ${
            isActive ? "bg-green-100 text-green-700" : "bg-gray-200 text-gray-600"
          }`}
        >
          {availabilityText}
        </span>
      </div>

      <div className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-black uppercase tracking-wide text-green-700">{t("urride.opDash.liveDemand")}</p>
            <h2 className="mt-1 text-2xl font-black text-gray-950">{t("urride.opDash.passengerRequests")}</h2>
            <p className="mt-1 text-sm font-semibold text-gray-500">{fleetName}</p>
          </div>
          <div className="h-12 w-12 rounded-full bg-green-50 text-green-700 flex items-center justify-center">
            <FiRadio size={22} />
          </div>
        </div>

        {broadcastNote ? (
          <p role="status" className="mt-4 rounded-2xl border border-amber-100 bg-amber-50 px-4 py-2 text-sm font-bold text-amber-800" data-testid="broadcast-note">
            {t(broadcastNote)}
          </p>
        ) : null}

        <div className="mt-5 grid gap-3">
          {current.length ? current.map(renderCard) : later.length ? null : (
            <div className="rounded-2xl border border-dashed border-gray-200 bg-gray-50 p-6 text-center text-sm font-bold text-gray-500">
              {t("urride.opDash.emptyRequests")}
            </div>
          )}
        </div>

        {later.length ? (
          <div className="mt-6" data-testid="operator-upcoming-trips">
            <h3 className="flex items-center gap-2 text-sm font-black uppercase tracking-wide text-indigo-700">
              <FiCalendar size={16} />
              {t("tripReminders.op.upcomingTitle")}
            </h3>
            <p className="mt-1 text-xs font-semibold leading-5 text-gray-500">{t("tripReminders.op.upcomingSub")}</p>
            <div className="mt-3 grid gap-3">{later.map(renderCard)}</div>
          </div>
        ) : null}
      </div>
    </section>
  );
}

export function OperatorTripRequestCard({ passenger, account, isActive, readOnly = false, hideReadOnlyNote = false, ringed = false, now = null, otherTrips = [], onUpdateTrip, onViewRoute }) {
  useI18n();
  const clockNow = now ?? Date.now();
  // Booked for later and the operator hasn't left yet: no Arrived / Collected
  // steps and no live location until they tap "I'm on my way".
  const isUpcoming = (passenger.status || "requested") === "accepted" && !isTripWorkingNow(passenger, clockNow);
  const onTheWay = onTheWayState(passenger, clockNow);
  const clash = readOnly ? null : requestClash(passenger, otherTrips, clockNow);
  const clashTime = clash?.trip ? formatTripPickupTime(new Date(tripPickupTime(clash.trip)).toISOString()) : "";
  const [fareAmount, setFareAmount] = useState("");
  const [busy, setBusy] = useState(false);
  // Delivery hand-over: "pickup" (sender's code) or "dropoff" (receiver's code).
  const [codeStep, setCodeStep] = useState("");
  const [handoverCode, setHandoverCode] = useState("");
  const [codeError, setCodeError] = useState("");
  // Drop-off: the code is sent to the receiver (and the sender) when the
  // rider taps Delivered; the rider never sees it.
  const [dropoffSend, setDropoffSend] = useState(null);
  const [sendingCode, setSendingCode] = useState(false);
  const [resendAt, setResendAt] = useState(0);
  const [resendClock, setResendClock] = useState(() => Date.now());
  const { confirmLateHour, lateHourWarning } = useLateHourGate({ audience: "operator" });
  const status = passenger.status || "requested";
  const passengerPhone = passenger.contactPhone || passenger.raw?.contact_phone || "";
  const isWaiting = ["requested", "waiting_operator", "pending_confirmation"].includes(status);
  const isAccepted = status === "accepted";
  const isArrived = status === "arrived";
  const isStartRequested = status === "start_requested";
  const isInProgress = status === "in_progress";
  const isPaused = status === "paused";
  // A parcel is collected, not boarded: no arrive / start-approval steps.
  const isDelivery = (passenger.tripType || passenger.raw?.trip_type || passenger.raw?.trip_mode) === "delivery";
  const receiverPhone = isDelivery ? passenger.raw?.receiver_phone || "" : "";
  // Open (broadcast) request: first to accept wins, and it expires with its wave.
  const [clock, setClock] = useState(() => Date.now());
  const broadcastSecondsLeft = requestSecondsLeft(passenger.raw, clock);
  const isBroadcast = broadcastSecondsLeft !== null;
  const broadcastExpired = isBroadcast && broadcastSecondsLeft <= 0;
  const broadcastLive = isBroadcast && !broadcastExpired;
  useEffect(() => {
    if (!broadcastLive) return undefined;
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [broadcastLive]);
  const statusLabel = {
    requested: t("urride.opDash.reqStatusWaiting"),
    waiting_operator: t("urride.opDash.reqStatusWaiting"),
    pending_confirmation: t("urride.opDash.reqStatusWaiting"),
    accepted: t("urride.opDash.reqStatusAccepted"),
    arrived: t("urride.opDash.reqStatusArrived"),
    start_requested: t("urride.opDash.reqStatusStartRequested"),
    in_progress: isDelivery ? t("urrideParcel.itemCollected") : t("urride.opDash.reqStatusInProgress"),
    paused: t("urride.opDash.reqStatusPaused"),
    completed: t("urride.opDash.reqStatusCompleted"),
    cancelled: t("urride.opDash.reqStatusCancelled"),
  }[status] || String(status).replaceAll("_", " ");

  async function runAction(nextStatus, patch = {}) {
    setBusy(true);
    try {
      // Accepting a trip in the evening, at night or early morning (local time
      // where the pickup is) shows the operator's safety card first.
      if (nextStatus === "accepted") {
        const proceed = await confirmLateHour({
          country: passenger.raw?.country_iso || account?.form?.countryCode || account?.form?.country || "",
          longitude: passenger.raw?.pickup_longitude ?? null,
        });
        if (!proceed) return;
      }
      await onUpdateTrip(passenger, nextStatus, patch);
    } finally {
      setBusy(false);
    }
  }

  function openCodeStep(step) {
    setCodeStep(step);
    setHandoverCode("");
    setCodeError("");
    if (step === "dropoff") requestDropoffCode();
  }

  async function requestDropoffCode() {
    setSendingCode(true);
    setCodeError("");
    try {
      const outcome = await sendDropoffCode(passenger.id);
      if (!outcome.ok) {
        setCodeError(outcome.reason === "send_limit" ? t("urrideDropoffCode.sendLimit") : t("urrideDropoffCode.sendFailed"));
        return;
      }
      setDropoffSend(outcome);
      setResendAt(Date.now() + Math.max(1, outcome.retryIn || 60) * 1000);
    } catch {
      setCodeError(t("urrideDropoffCode.sendFailed"));
    } finally {
      setSendingCode(false);
    }
  }

  const resendSecondsLeft = Math.max(0, Math.ceil((resendAt - resendClock) / 1000));
  useEffect(() => {
    if (codeStep !== "dropoff" || resendAt <= Date.now()) return undefined;
    const timer = window.setInterval(() => setResendClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [codeStep, resendAt]);

  async function submitHandoverCode() {
    if (handoverCode.length !== 4) return;
    setBusy(true);
    try {
      const outcome = await onUpdateTrip(passenger, codeStep === "pickup" ? "parcel_collected" : "parcel_delivered", { code: handoverCode });
      if (outcome?.ok) {
        setCodeStep("");
        return;
      }
      if (outcome?.reason === "locked") setCodeError(t("urrideParcel.codeLocked"));
      else if (outcome?.reason === "expired") setCodeError(t("urrideDropoffCode.expired"));
      else if (outcome?.reason === "wrong_code") setCodeError(t("urrideParcel.wrongCode", { count: outcome.attemptsLeft ?? 0 }));
      setHandoverCode("");
    } finally {
      setBusy(false);
    }
  }

  const codePanel = codeStep ? (
    <div className="mt-4 rounded-2xl border border-emerald-100 bg-white p-3" data-testid="operator-handover-code">
      <p className="text-xs font-black uppercase tracking-wide text-emerald-700">
        {codeStep === "pickup" ? t("urrideParcel.itemCollected") : t("urrideParcel.delivered")}
      </p>
      <p className="mt-1 text-xs font-bold leading-5 text-gray-600" data-testid={codeStep === "dropoff" ? "operator-dropoff-code-hint" : undefined}>
        {codeStep === "pickup"
          ? t("urrideParcel.enterPickupCode")
          : sendingCode && !dropoffSend
            ? t("urrideDropoffCode.sending")
            : dropoffSend && !dropoffSend.legacy
              ? (dropoffSend.receiverNotified ? t("urrideDropoffCode.sentToReceiver") : t("urrideDropoffCode.sentToSender"))
              : t("urrideParcel.enterDropoffCode")}
      </p>
      <input
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={4}
        value={handoverCode}
        onChange={(event) => setHandoverCode(event.target.value.replace(/\D/g, "").slice(0, 4))}
        placeholder={t("urrideParcel.codePlaceholder")}
        className="mt-2 h-12 w-full rounded-2xl border border-gray-200 bg-gray-50 px-3 text-center text-xl font-black tracking-[0.5em] outline-none focus:border-emerald-500"
      />
      {codeError ? <p className="mt-2 text-xs font-bold text-red-700">{codeError}</p> : null}
      {codeStep === "dropoff" && !dropoffSend?.legacy ? (
        <button
          type="button"
          onClick={requestDropoffCode}
          disabled={busy || sendingCode || resendSecondsLeft > 0}
          data-testid="operator-resend-dropoff-code"
          className="mt-2 h-9 w-full rounded-2xl border border-emerald-200 bg-emerald-50 px-4 text-xs font-black text-emerald-800 disabled:border-gray-200 disabled:bg-gray-50 disabled:text-gray-400"
        >
          {resendSecondsLeft > 0
            ? t("urrideDropoffCode.resendIn", { count: resendSecondsLeft })
            : t("urrideDropoffCode.resend")}
        </button>
      ) : null}
      <div className="mt-2 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={submitHandoverCode}
          disabled={busy || handoverCode.length !== 4}
          className="h-10 rounded-2xl bg-green-600 px-4 text-sm font-black text-white disabled:bg-gray-300"
        >
          {t("urrideParcel.confirm")}
        </button>
        <button
          type="button"
          onClick={() => setCodeStep("")}
          disabled={busy}
          className="h-10 rounded-2xl border border-gray-200 bg-white px-4 text-sm font-black text-gray-700"
        >
          {t("urrideParcel.notNow")}
        </button>
      </div>
    </div>
  ) : null;

  return (
    <article
      data-request-trip-id={passenger.id}
      className={`rounded-2xl border bg-gray-50 px-4 py-4 transition-shadow duration-500 ${
        ringed ? "border-green-400 shadow-[0_0_0_4px_rgba(16,185,129,0.28)]" : "border-gray-100"
      }`}
    >
      {lateHourWarning}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-base font-black text-gray-950">{passenger.name}</h3>
          <p className="mt-1 text-sm font-semibold text-gray-600">{passenger.route}</p>
          <p className="mt-1 text-xs font-black uppercase tracking-wide text-green-700">{t("urride.opDash.bookByLine", { type: passenger.requestType, method: passenger.bookingMethod })}</p>
          {passenger.packageDescription ? <p className="mt-1 text-xs font-semibold text-gray-600">{t("urride.opDash.packageLine", { desc: passenger.packageDescription })}</p> : null}
          <p className="mt-1 text-xs font-semibold text-gray-500">{passenger.note}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1.5">
          <span className={`rounded-full px-3 py-1 text-xs font-black ${status === "cancelled" ? "bg-red-50 text-red-700" : isWaiting ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"}`}>
            {translateUi(statusLabel)}
          </span>
          {passenger.time ? <span className="text-[11px] font-bold text-gray-400">{passenger.time}</span> : null}
        </div>
      </div>

      {isBroadcast ? (
        <div className="mt-3 flex flex-wrap items-center gap-2" data-testid="broadcast-request-badge">
          <span className="rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-black text-emerald-800">{t("urrideBroadcastBooking.opBadge")}</span>
          <span className={`rounded-full px-3 py-1 text-[11px] font-black ${broadcastExpired ? "bg-gray-100 text-gray-500" : "bg-amber-50 text-amber-800"}`}>
            {broadcastExpired ? t("urrideBroadcastBooking.opExpired") : t("urrideBroadcastBooking.opExpiresIn", { time: formatClock(broadcastSecondsLeft) })}
          </span>
        </div>
      ) : null}

      {isUpcoming ? (
        <div className="mt-3 flex flex-wrap items-center gap-2" data-testid="operator-upcoming-badge">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-[11px] font-black text-indigo-800">
            <FiCalendar size={12} />
            {t("tripReminders.op.upcomingBadge")}
          </span>
          {!readOnly ? <span className="text-[11px] font-bold text-gray-500">{t("tripReminders.op.stillFree")}</span> : null}
        </div>
      ) : null}

      {clash ? (
        <p role="note" data-testid="operator-request-clash" data-clash={clash.kind} className="mt-3 flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold leading-5 text-amber-900">
          <FiAlertTriangle size={14} className="mt-0.5 shrink-0" />
          <span>
            {clash.kind === "onTrip"
              ? t("tripReminders.op.clashOnTrip")
              : clash.kind === "pickupSoon"
                ? t("tripReminders.op.clashPickupSoon", { time: clashTime })
                : t("tripReminders.op.clashNearPickup", { time: clashTime })}
          </span>
        </p>
      ) : null}

      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        <MiniRow stacked label={t("urride.opDash.pickup")} value={passenger.pickup} />
        <MiniRow stacked label={t("urride.opDash.dropoff")} value={passenger.destination} />
        <MiniRow stacked label={t("urride.opDash.fare")} value={passenger.fare} />
        <MiniRow stacked label={t("urride.booking.pickupTime")} value={formatTripPickupTime(passenger.raw?.scheduled_at)} />
      </div>

      {/* The passenger's optional front picture (gate / entrance). An open
          booking keeps one per booking, a direct booking one per trip. */}
      <FrontPictureView
        className="mt-3"
        sources={[
          { kind: FRONT_PICTURE_KINDS.openBooking, id: passenger.raw?.open_booking_id },
          { kind: FRONT_PICTURE_KINDS.trip, id: passenger.raw?.id || passenger.id },
        ]}
      />

      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        <button
          type="button"
          onClick={onViewRoute}
          disabled={!passenger.pickup || !passenger.destination}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-green-200 bg-white px-4 text-sm font-black text-green-700 transition hover:bg-green-50 disabled:border-gray-200 disabled:text-gray-400"
        >
          <FiNavigation size={17} />
          {t("urride.opDash.viewRoute")}
        </button>
        <a
          href={passengerPhone ? `tel:${passengerPhone}` : undefined}
          aria-disabled={!passengerPhone}
          className={`flex h-11 w-full items-center justify-center gap-2 rounded-2xl px-4 text-sm font-black transition ${
            passengerPhone
              ? "border border-slate-200 bg-slate-950 text-white hover:bg-slate-800"
              : "pointer-events-none border border-gray-200 bg-gray-100 text-gray-400"
          }`}
        >
          <FiPhone size={17} />
          {passengerPhone ? t("urride.opDash.callPassenger") : t("urride.opDash.noPassengerPhone")}
        </a>
      </div>

      {readOnly && !hideReadOnlyNote && (isWaiting || isAccepted || isArrived) ? (
        <div className="mt-4 rounded-2xl border border-blue-100 bg-blue-50 px-4 py-3 text-sm font-bold leading-6 text-blue-800">
          {t("urride.opDash.requestReadOnly")}
        </div>
      ) : null}

      {!readOnly && isWaiting && !broadcastExpired ? (
        <div className="mt-4 grid gap-2 sm:grid-cols-[1fr_auto_auto]">
          <label className="block">
            <span className="mb-1 block text-xs font-black uppercase tracking-wide text-gray-400">{t("urride.opDash.confirmedFare")}</span>
            <input
              type="number"
              min="0"
              value={fareAmount}
              onChange={(event) => setFareAmount(event.target.value)}
              placeholder={t("urride.opDash.amountPlaceholder", { currency: getCountryCurrencyCode(account?.form?.countryCode || account?.form?.country) })}
              className="h-10 w-full rounded-2xl border border-gray-200 bg-white px-3 text-sm font-bold outline-none focus:border-green-500"
            />
          </label>
          <button
            type="button"
            onClick={() => runAction("accepted", { fareAmount })}
            className="h-10 rounded-2xl bg-green-600 px-4 text-sm font-black text-white disabled:bg-gray-300"
            disabled={!isActive || busy}
          >
            {t("urride.opDash.accept")}
          </button>
          <button
            type="button"
            onClick={() => runAction("cancelled")}
            className="h-10 rounded-2xl border border-red-100 bg-red-50 px-4 text-sm font-black text-red-700 disabled:opacity-50"
            disabled={busy}
          >
            {t("urride.opDash.decline")}
          </button>
        </div>
      ) : null}

      {!readOnly && isUpcoming ? (
        <div className="mt-4" data-testid="operator-on-the-way">
          <div className="grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => runAction("on_the_way")}
              disabled={busy || onTheWay !== "ready"}
              className="flex h-10 items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-4 text-sm font-black text-white disabled:bg-gray-300"
            >
              <FiNavigation size={16} />
              {t("tripReminders.op.onTheWay")}
            </button>
            <button
              type="button"
              onClick={() => runAction("cancelled")}
              disabled={busy}
              className="h-10 rounded-2xl border border-red-100 bg-red-50 px-4 text-sm font-black text-red-700"
            >
              {t("urride.opDash.cancel")}
            </button>
          </div>
          <p className="mt-2 text-xs font-bold leading-5 text-gray-500">
            {onTheWay === "ready" ? t("tripReminders.op.onTheWayHint") : t("tripReminders.op.onTheWayFrom")}
          </p>
        </div>
      ) : null}

      {isAccepted && !isUpcoming && onTheWay === "done" ? (
        <p className="mt-4 flex items-center gap-2 rounded-2xl border border-indigo-100 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-800" data-testid="operator-on-the-way-done">
          <FiNavigation size={14} />
          {t("tripReminders.op.onTheWayDone")}
        </p>
      ) : null}

      {!readOnly && isAccepted && !isUpcoming && isDelivery ? (
        <p className="mt-4 text-xs font-bold leading-5 text-gray-600">{t("urrideParcel.collectHint")}</p>
      ) : null}

      {!readOnly && isAccepted && !isUpcoming && codeStep ? codePanel : null}

      {!readOnly && isAccepted && !isUpcoming && !codeStep ? (
        <div className={`${isDelivery ? "mt-2" : "mt-4"} grid gap-2 sm:grid-cols-2`}>
          <button
            type="button"
            onClick={() => (isDelivery ? openCodeStep("pickup") : runAction("arrived"))}
            disabled={!isActive || busy}
            data-testid={isDelivery ? "operator-item-collected" : undefined}
            className="h-10 rounded-2xl bg-green-600 px-4 text-sm font-black text-white disabled:bg-gray-300"
          >
            {isDelivery ? t("urrideParcel.itemCollected") : t("urride.opDash.markArrived")}
          </button>
          <button
            type="button"
            onClick={() => runAction("cancelled")}
            disabled={busy}
            className="h-10 rounded-2xl border border-red-100 bg-red-50 px-4 text-sm font-black text-red-700"
          >
            {t("urride.opDash.cancel")}
          </button>
        </div>
      ) : null}

      {!readOnly && isArrived ? (
        <button
          type="button"
          onClick={() => runAction("start_requested")}
          disabled={!isActive || busy}
          className="mt-4 h-10 w-full rounded-2xl bg-green-600 px-4 text-sm font-black text-white disabled:bg-gray-300"
        >
          {t("urride.opDash.requestStart")}
        </button>
      ) : null}

      {isStartRequested ? (
        <div className="mt-4 rounded-2xl border border-blue-100 bg-blue-50 px-4 py-3 text-sm font-bold text-blue-700">
          {t("urride.opDash.awaitingApproval")}
        </div>
      ) : null}

      {/* Accepted until it ends: share live location with the passenger, and
          see theirs when they share it. */}
      {!readOnly && !isUpcoming ? <TripLiveLocationControls trip={{ id: passenger.id, rawStatus: status }} role="operator" className="mt-4" /> : null}

      {isInProgress || isPaused ? (
        <div className="mt-4 rounded-2xl border border-green-100 bg-green-50 px-4 py-3 text-sm font-bold text-green-700">
          {isDelivery ? t("urrideParcel.operatorLive") : t("urride.opDash.liveTripActive")}
        </div>
      ) : null}

      {!readOnly && isDelivery && (isInProgress || isPaused) ? (
        codeStep ? codePanel : (
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => openCodeStep("dropoff")}
              disabled={busy}
              data-testid="operator-delivered"
              className="h-10 rounded-2xl bg-green-600 px-4 text-sm font-black text-white disabled:bg-gray-300"
            >
              {t("urrideParcel.delivered")}
            </button>
            {receiverPhone ? (
              <a href={`tel:${receiverPhone}`} className="flex h-10 items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 text-sm font-black text-slate-800">
                <FiPhone size={16} />
                {t("urrideParcel.callReceiver")}
              </a>
            ) : null}
          </div>
        )
      ) : null}
    </article>
  );
}

function TripHistoryScreen({ trips, fleetName, onBack }) {
  useI18n();
  return (
    <section className="space-y-4">
      <div className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
        <AppBackTab
          onBack={onBack}
          label={t("urride.opDash.historyBack")}
          historyKey="transport-operator-history"
          className="mb-4 rounded-full border border-gray-200 bg-white hover:bg-gray-50"
          useHistoryLayer={false}
        />
        <p className="text-xs font-black uppercase tracking-wide text-green-700">{t("urride.opDash.historyEyebrow")}</p>
        <h2 className="mt-1 text-2xl font-black text-gray-950">{t("urride.opDash.historyTitle")}</h2>
        <p className="mt-1 text-sm font-semibold text-gray-500">{fleetName}</p>
      </div>

      <div className="grid gap-3 xl:grid-cols-2">
        {trips.length ? trips.map((trip) => (
          <article key={trip.id} className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-black uppercase tracking-wide text-green-700">{trip.status || t("urride.opDash.completedFallback")}</p>
                <h3 className="mt-1 truncate text-base font-black text-gray-950">{trip.name}</h3>
                <p className="mt-1 text-sm font-semibold text-gray-600">{trip.route}</p>
              </div>
              <span className="rounded-full bg-gray-100 px-3 py-1 text-xs font-black text-gray-700">{trip.time}</span>
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <MiniRow label={t("urride.opDash.fare")} value={trip.fare} />
              <MiniRow label={t("urride.opDash.noteLabel")} value={trip.note} />
            </div>
          </article>
        )) : (
          <div className="rounded-2xl border border-dashed border-gray-200 bg-white p-6 text-center text-sm font-bold text-gray-500 xl:col-span-2">
            {t("urride.opDash.emptyHistory")}
          </div>
        )}
      </div>
    </section>
  );
}

function OperatorMenuDrawer({
  open,
  account,
  companyAccount,
  companyOperationBadgeCount = 0,
  companyLoading = false,
  fleetName,
  operatorName,
  operatingArea,
  availabilityText,
  isActive,
  verification,
  homeBase,
  fleetType,
  documents,
  readOnly = false,
  availabilitySaving = false,
  onClose,
  onToggleAvailability,
  onOpenDashboard,
  onOpenHistory,
  onOpenWaiting,
  onOpenCompany,
  onRegisterCompany,
  onChooseDashboard,
  onSwitchWorkMode,
  onStartSoloFleet,
  onOpenSafety,
  onShowVerification,
  onOpenTripControls,
  onEditProfile,
  onLocateArea,
  onRequestDeletion,
  onLeaveCompany,
  onShareProfile,
}) {
  useI18n();
  const { rendered, panelOpen } = useDrawerTransition(open);
  const hasCompanyAccount = Boolean(companyAccount?.companyName || companyAccount?.id);
  const canOpenCompanyHq = Boolean(hasCompanyAccount && companyAccount?.access?.canViewCompanyHq && onOpenCompany);
  const companyBadgeCount = Number(companyOperationBadgeCount || 0);
  useBodyScrollLock(rendered);

  useEffect(() => {
    if (!rendered) return undefined;

    function handleKeyDown(event) {
      if (event.key === "Escape") onClose?.();
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose, rendered]);

  if (!rendered) return null;

  const companyAction = canOpenCompanyHq
    ? {
        icon: FiBriefcase,
        label: t("urride.opDash.openFleetHq"),
        detail: t("urride.opDash.companyStatusLine", { name: companyAccount.companyName || t("urride.opDash.companyWorkspace"), status: companyAccount.verificationStatus || t("urride.opDash.pendingFallback") }),
        onClick: onOpenCompany,
        badge: companyBadgeCount,
      }
    : hasCompanyAccount
      ? {
          icon: FiBriefcase,
          label: companyAccount.companyName || t("urride.opDash.companyMembershipFallback"),
          detail: companyAccount?.access?.serviceStatus === "suspended"
            ? t("urride.opDash.companySuspendedDetail")
            : t("urride.opDash.operatorOnlyAccess"),
          badge: companyBadgeCount,
        }
      : !readOnly
      ? {
          icon: FiBriefcase,
          label: t("urride.opDash.registerCompany"),
          detail: companyLoading
            ? t("urride.opDash.checkingWorkspace")
            : t("urride.opDash.createWorkspace"),
          onClick: companyLoading ? undefined : onRegisterCompany,
        }
      : null;

  const actions = [
    {
      icon: FiNavigation,
      label: t("urride.opDash.locateArea"),
      detail: isUsableAreaText(operatingArea) ? operatingArea : t("urride.opDash.addAreaFirst"),
      onClick: isUsableAreaText(operatingArea) ? () => onLocateArea?.(operatingArea, "operating-area") : undefined,
    },
    {
      icon: FiTruck,
      label: t("urride.opDash.fleetDashboard"),
      detail: fleetName,
      onClick: onOpenDashboard,
    },
    onShareProfile
      ? {
          icon: FiShare2,
          label: t("profileShare.menuTitle"),
          detail: t("profileShare.menuDetail"),
          onClick: onShareProfile,
        }
      : null,
    companyAction,
    // Company operator (not the creator): leave and remove it from this dashboard.
    onLeaveCompany
      ? {
          icon: FiLogOut,
          label: t("urrideDeleteCompany.leaveButton"),
          detail: t("urrideDeleteCompany.leaveDetail", { name: companyAccount?.companyName || t("urride.opDash.companyMembershipFallback") }),
          onClick: onLeaveCompany,
        }
      : null,
    // Several companies: the dashboard list (solo + every company).
    onChooseDashboard
      ? {
          icon: FiRefreshCw,
          label: t("operatorDashboards.switcherAria"),
          detail: t("urride.opDash.workModeHint"),
          onClick: onChooseDashboard,
          chooser: true,
        }
    // Solo and company fleets: switch which one takes rides.
    : onSwitchWorkMode
      ? {
          icon: FiRefreshCw,
          label: account?.workMode === "company" ? t("urride.opDash.switchToSolo") : t("urride.opDash.switchToCompany"),
          detail: t("urride.opDash.workModeHint"),
          onClick: () => onSwitchWorkMode(account?.workMode === "company" ? "solo" : "company"),
        }
      : null,
    // Company-only operator: register a personal (solo) fleet as well.
    onStartSoloFleet
      ? {
          icon: FiUser,
          label: t("urride.opDash.startSolo"),
          detail: t("urride.opDash.startSoloHint"),
          onClick: onStartSoloFleet,
        }
      : null,
    {
      icon: FiLifeBuoy,
      label: t("urride.opDash.safetyEmergency"),
      detail: t("urride.opDash.safetyMenuDetail"),
      onClick: onOpenSafety,
    },
    {
      icon: FiUsers,
      label: t("urride.opDash.waitingPassengers"),
      detail: t("urride.opDash.reviewNearbyDemand"),
      onClick: onOpenWaiting,
    },
    {
      icon: FiMap,
      label: t("urride.opDash.tripHistory"),
      detail: t("urride.opDash.completedAreas"),
      onClick: onOpenHistory,
    },
    {
      icon: FiShield,
      label: verification.label,
      detail: verification.shortText,
      onClick: onShowVerification,
    },
    !readOnly && onEditProfile
      ? {
          icon: FiEdit3,
          label: t("urride.opDash.editFleetProfile"),
          detail: t("urride.opDash.editFleetDetail"),
          onClick: onEditProfile,
        }
      : null,
    // Operating hours live in Trip controls, so there is no separate
    // Schedule entry.
    {
      icon: FiSliders,
      label: t("urride.opDash.controlsRow"),
      detail: readOnly ? t("urride.opDash.readOnlyRules") : t("urride.opDash.fareHints"),
      onClick: onOpenTripControls,
    },
    !readOnly
      ? {
          icon: FiTrash2,
          label: t("urride.opDash.requestDeletion"),
          detail: t("urride.opDash.deletionDetail"),
          onClick: onRequestDeletion,
        }
      : null,
  ].filter(Boolean);

  return (
    <AppPortal><div className={`kt-mobile-screen fixed inset-0 z-[1200] overflow-hidden ${panelOpen ? "pointer-events-auto" : "pointer-events-none"}`}>
      <button
        type="button"
        aria-label={t("urride.opDash.menuCloseOverlay")}
        onClick={onClose}
        className={`absolute inset-0 border-0 bg-slate-950/30 p-0 transition-opacity duration-300 ${
          panelOpen ? "opacity-100" : "opacity-0"
        }`}
      />

      <aside
        className={`kt-urmall-screen-panel absolute right-0 top-0 flex w-full max-w-sm flex-col overflow-hidden bg-white shadow-2xl ${
          panelOpen ? "kt-explore-stack-enter" : "kt-explore-stack-leave-right"
        }`}
      >
        <div className="flex items-center gap-4 border-b border-gray-100 px-5 py-4">
          <AppBackTab
            onBack={onClose}
            label={t("urride.opDash.menuBack")}
            historyKey="transport-operator-menu"
            className="shrink-0 rounded-full border border-gray-200 bg-white hover:bg-gray-50"
          />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-black uppercase tracking-wide text-green-700">{t("urride.opDash.menuEyebrow")}</p>
            <h2 className="truncate text-lg font-black text-gray-950">{fleetName}</h2>
            <p className="truncate text-xs font-semibold text-gray-500">
              {account?.displayCode} - {operatorName}
            </p>
          </div>
        </div>

        <div className="min-h-0 flex-1 touch-pan-y space-y-5 overflow-y-auto overscroll-contain px-5 pb-[calc(var(--kt-safe-area-bottom)+1rem)] pt-5 [-webkit-overflow-scrolling:touch]">
          <section className="rounded-2xl border border-green-100 bg-green-50 p-4">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="text-sm font-black text-gray-950">{operatorName}</p>
                <p className="mt-1 truncate text-xs font-semibold text-green-800">{operatingArea}</p>
                <p className="mt-2 text-xs font-black text-green-700">{readOnly ? t("urride.opDash.readOnlyCompanyView") : availabilityText}</p>
              </div>
              <ToggleSwitch checked={isActive} disabled={readOnly || availabilitySaving} onChange={onToggleAvailability} />
            </div>
          </section>

          <section className="space-y-2">
            <h3 className="text-xs font-black uppercase tracking-wide text-gray-400">{t("urride.opDash.fleetProfileSection")}</h3>
            <div className="grid gap-3">
              <ProfileItem icon={FiUser} label={t("urride.opDash.operatorLabel")} value={operatorName} />
              <ProfileItem
                icon={FiMapPin}
                label={t("urride.opDash.operatingAreaLabel")}
                value={operatingArea}
                action={
                  isUsableAreaText(operatingArea) ? (
                    <LocateAreaIconButton label={t("urride.opDash.locateOperatingArea")} onClick={() => onLocateArea?.(operatingArea, "operating-area")} />
                  ) : null
                }
              />
              <ProfileItem
                icon={FiHome}
                label={t("urride.opDash.homeBaseLabel")}
                value={homeBase}
                action={
                  isUsableAreaText(homeBase) ? (
                    <LocateAreaIconButton label={t("urride.opDash.locateHomeBase")} onClick={() => onLocateArea?.(homeBase, "home-base")} />
                  ) : null
                }
              />
              <ProfileItem icon={FiTruck} label={t("urride.opDash.fleetTypeLabel")} value={fleetType} />
              <ProfileItem icon={FiShield} label={t("urride.opDash.verificationRow")} value={verification.label} />
              <ProfileItem icon={FiFileText} label={t("urride.opDash.documentsLabel")} value={documents} />
            </div>
          </section>

          <section className="space-y-2">
            {actions.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={item.onClick}
                disabled={!item.onClick}
                className="w-full rounded-2xl border border-gray-100 bg-white px-4 py-3 text-left transition hover:border-green-200 hover:bg-green-50 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <span className="flex items-center gap-3">
                  <span className="relative h-10 w-10 rounded-full bg-gray-100 text-green-700 flex items-center justify-center">
                    {createElement(item.icon, { size: 18 })}
                    {item.badge ? (
                      <span className="absolute -right-1 -top-1 min-w-5 rounded-full bg-green-600 px-1 text-center text-[10px] font-black leading-5 text-white ring-2 ring-white">
                        {item.badge > 9 ? "9+" : item.badge}
                      </span>
                    ) : null}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-black text-gray-950">{translateUi(item.label)}</span>
                    <span className="block truncate text-xs font-semibold text-gray-500">{translateUi(item.detail)}</span>
                  </span>
                  {item.chooser ? <FiChevronDown className="shrink-0 text-gray-400" size={17} /> : <FiChevronRight className="shrink-0 text-gray-400" size={17} />}
                </span>
              </button>
            ))}
          </section>
        </div>
      </aside>
    </div></AppPortal>
  );
}

const operatorSafetyTopics = [
  { titleKey: "urride.opDash.safety.st1Title", bodyKey: "urride.opDash.safety.st1Body" },
  { titleKey: "urride.opDash.safety.st2Title", bodyKey: "urride.opDash.safety.st2Body" },
  { titleKey: "urride.opDash.safety.st3Title", bodyKey: "urride.opDash.safety.st3Body" },
  { titleKey: "urride.opDash.safety.st4Title", bodyKey: "urride.opDash.safety.st4Body" },
  { titleKey: "urride.opDash.safety.st5Title", bodyKey: "urride.opDash.safety.st5Body" },
  { titleKey: "urride.opDash.safety.st6Title", bodyKey: "urride.opDash.safety.st6Body" },
  { titleKey: "urride.opDash.safety.st7Title", bodyKey: "urride.opDash.safety.st7Body" },
  { titleKey: "urride.opDash.safety.st8Title", bodyKey: "urride.opDash.safety.st8Body" },
  { titleKey: "urride.opDash.safety.st9Title", bodyKey: "urride.opDash.safety.st9Body" },
];

function OperatorAccountDeletionDrawer({ open, fleetName, operatorName, onClose }) {
  useI18n();
  const { rendered, panelOpen } = useDrawerTransition(open);
  useBodyScrollLock(rendered);

  useEffect(() => {
    if (!rendered) return undefined;

    function handleKeyDown(event) {
      if (event.key === "Escape") onClose?.();
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose, rendered]);

  if (!rendered) return null;

  return (
    <AppPortal><div className={`kt-mobile-screen fixed inset-0 z-[1250] overflow-hidden ${panelOpen ? "pointer-events-auto" : "pointer-events-none"}`}>
      <button
        type="button"
        aria-label={t("urride.opDash.deletionCloseOverlay")}
        onClick={onClose}
        className={`absolute inset-0 border-0 bg-slate-950/35 p-0 transition-opacity duration-300 ${
          panelOpen ? "opacity-100" : "opacity-0"
        }`}
      />

      <aside
        className={`kt-urmall-screen-panel absolute right-0 top-0 flex w-full max-w-md flex-col overflow-hidden bg-gray-50 shadow-2xl ${
          panelOpen ? "kt-explore-stack-enter" : "kt-explore-stack-leave-right"
        }`}
      >
        <header className="sticky top-0 z-20 border-b border-gray-100 bg-white px-5 py-4 shadow-sm">
          <div className="flex items-center gap-4">
            <AppBackTab
              onBack={onClose}
              label={t("urride.opDash.deletionBack")}
              historyKey="transport-operator-account-deletion"
              className="shrink-0 rounded-full border border-gray-200 bg-white hover:bg-gray-50"
            />
            <div className="min-w-0">
              <p className="text-xs font-black uppercase tracking-wide text-rose-700">{t("urride.opDash.deletionEyebrow")}</p>
              <h2 className="truncate text-lg font-black text-gray-950">{t("urride.opDash.deletionTitle")}</h2>
              <p className="truncate text-xs font-semibold text-gray-500">
                {fleetName} - {operatorName}
              </p>
            </div>
          </div>
        </header>

        <div className="kt-safe-scroll-bottom min-h-0 flex-1 overflow-y-auto px-5 pt-5">
          <RequestAccountDeletionPage />
        </div>
      </aside>
    </div></AppPortal>
  );
}

// Confirms "Leave and delete company" from the personal operator dashboard.
// Only this operator's membership ends; the company stays for its owner.
function OperatorLeaveCompanyDialog({ open, company, onClose, onConfirm }) {
  useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useBodyScrollLock(open);
  useBackToClose(open, busy ? undefined : onClose, "transport-leave-company");

  useEffect(() => {
    if (!open) {
      setBusy(false);
      setError("");
    }
  }, [open]);

  if (!open) return null;
  const name = company?.companyName || t("urride.opDash.companyMembershipFallback");

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onConfirm?.();
    } catch (leaveError) {
      setError(inlineErrorMessage(leaveError, t("urrideDeleteCompany.leaveFailed")));
      showToast(shortErrorToast(leaveError, t("urrideDeleteCompany.leaveFailed")), "danger");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppPortal>
      <div className="fixed inset-0 z-[1500] flex items-end bg-slate-950/40 p-3 backdrop-blur-sm sm:items-center sm:justify-center" onClick={busy ? undefined : onClose}>
        <section role="dialog" aria-modal="true" className="w-full max-w-lg rounded-[28px] bg-white p-5 shadow-2xl" onClick={(event) => event.stopPropagation()}>
          <div className="flex items-start gap-3">
            <span className="grid h-12 w-12 flex-none place-items-center rounded-2xl bg-rose-50 text-rose-700"><FiLogOut size={20} /></span>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-black uppercase tracking-[0.16em] text-rose-700">{t("urride.companyWs.membershipEyebrow")}</p>
              <h2 className="mt-1 text-xl font-black text-slate-950">{t("urrideDeleteCompany.leaveTitle", { name })}</h2>
            </div>
            <button type="button" disabled={busy} onClick={onClose} aria-label={t("urrideDeleteCompany.leaveStay")} className="grid h-10 w-10 flex-none place-items-center rounded-full bg-slate-100 disabled:opacity-60"><FiX size={18} /></button>
          </div>
          <p className="mt-4 rounded-2xl bg-rose-50 px-4 py-3 text-sm font-bold leading-6 text-rose-900">{t("urrideDeleteCompany.leaveWarning")}</p>
          {error ? <p role="alert" className="mt-3 text-sm font-bold leading-6 text-rose-700">{translateUi(error)}</p> : null}
          <div className="mt-4 grid grid-cols-2 gap-2">
            <button type="button" disabled={busy} onClick={onClose} className="h-12 rounded-2xl border border-slate-200 bg-white text-sm font-black text-slate-700 disabled:opacity-60">{t("urrideDeleteCompany.leaveStay")}</button>
            <button type="button" disabled={busy} onClick={confirm} className="h-12 rounded-2xl bg-rose-600 text-sm font-black text-white disabled:opacity-60">
              {busy ? t("urrideDeleteCompany.leaving") : t("urrideDeleteCompany.leaveConfirm")}
            </button>
          </div>
        </section>
      </div>
    </AppPortal>
  );
}

function OperatorSafetyDrawer({ open, fleetName, operatorName, onClose }) {
  useI18n();
  const { rendered, panelOpen } = useDrawerTransition(open);
  useBodyScrollLock(rendered);

  useEffect(() => {
    if (!rendered) return undefined;

    function handleKeyDown(event) {
      if (event.key === "Escape") onClose?.();
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose, rendered]);

  if (!rendered) return null;

  return (
    <AppPortal><div className={`kt-mobile-screen fixed inset-0 z-[1250] overflow-hidden ${panelOpen ? "pointer-events-auto" : "pointer-events-none"}`}>
      <button
        type="button"
        aria-label={t("urride.opDash.safetyCloseOverlay")}
        onClick={onClose}
        className={`absolute inset-0 border-0 bg-slate-950/35 p-0 transition-opacity duration-300 ${
          panelOpen ? "opacity-100" : "opacity-0"
        }`}
      />

      <aside
        className={`kt-urmall-screen-panel absolute right-0 top-0 flex w-full max-w-md flex-col overflow-hidden bg-gray-50 shadow-2xl ${
          panelOpen ? "kt-explore-stack-enter" : "kt-explore-stack-leave-right"
        }`}
      >
        <header className="sticky top-0 z-20 border-b border-gray-100 bg-white px-5 py-4 shadow-sm">
          <div className="flex items-center gap-4">
            <AppBackTab
              onBack={onClose}
              label={t("urride.opDash.safetyBack")}
              historyKey="transport-operator-safety"
              className="shrink-0 rounded-full border border-gray-200 bg-white hover:bg-gray-50"
            />
            <div className="min-w-0">
              <p className="text-xs font-black uppercase tracking-wide text-red-700">{t("urride.opDash.safetyEyebrow")}</p>
              <h2 className="truncate text-lg font-black text-gray-950">{t("urride.opDash.safetyTitle")}</h2>
              <p className="truncate text-xs font-semibold text-gray-500">
                {fleetName} - {operatorName}
              </p>
            </div>
          </div>
        </header>

        <div className="kt-safe-scroll-bottom min-h-0 flex-1 overflow-y-auto px-5 pt-5">
          <section className="rounded-3xl border border-red-100 bg-red-50 p-4">
            <div className="flex items-start gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white text-red-700 shadow-sm">
                <FiAlertTriangle size={22} />
              </span>
              <div>
                <h3 className="font-black text-red-900">{t("urride.opDash.emergencyFirst")}</h3>
                <p className="mt-2 text-sm font-semibold leading-6 text-red-800">
                  {t("urride.opDash.emergencyBody")}
                </p>
              </div>
            </div>
          </section>

          <section className="mt-4 grid gap-3">
            {operatorSafetyTopics.map((topic, index) => (
              <OperatorSafetyTopic key={topic.title} number={index + 1} topic={topic} />
            ))}
          </section>

          <section className="mt-4 rounded-3xl border border-gray-200 bg-white p-4 shadow-sm">
            <h3 className="font-black text-gray-950">{t("urride.opDash.incidentRecord")}</h3>
            <p className="mt-2 text-sm font-semibold leading-6 text-gray-600">
              {t("urride.opDash.incidentBody")}
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {["urride.opDash.keep1", "urride.opDash.keep2", "urride.opDash.keep3", "urride.opDash.keep4", "urride.opDash.keep5", "urride.opDash.keep6"].map((key) => (
                <span key={key} className="rounded-xl bg-gray-50 px-3 py-2 text-xs font-black text-gray-600">
                  {t(key)}
                </span>
              ))}
            </div>
          </section>
        </div>
      </aside>
    </div></AppPortal>
  );
}

function OperatorSafetyTopic({ number, topic }) {
  useI18n();
  return (
    <article className="rounded-3xl border border-gray-200 bg-white p-4 shadow-sm">
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-red-50 text-sm font-black text-red-700">
          {number}
        </span>
        <div>
          <h3 className="text-sm font-black text-gray-950">{t(topic.titleKey)}</h3>
          <p className="mt-1 text-xs font-semibold leading-5 text-gray-600">{t(topic.bodyKey)}</p>
        </div>
      </div>
    </article>
  );
}

function OperatorVerificationModal({ open, config, fleetName, onClose }) {
  useI18n();
  useBackToClose(open, onClose, "transport-operator-verification");
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
      <button
        type="button"
        aria-label={t("urride.opDash.verifyModalCloseOverlay")}
        onClick={onClose}
        className="absolute inset-0 bg-slate-950/40"
      />

      <section className="relative w-full max-w-md rounded-3xl bg-white shadow-2xl">
        <div className={`rounded-t-3xl border-b px-5 py-4 ${config.panelClass}`}>
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-xs font-black uppercase tracking-wide">{t("urride.opDash.verifyModalEyebrow")}</p>
              <h2 className="mt-1 text-xl font-black">{translateUi(config.label)}</h2>
              <p className="mt-1 text-sm font-semibold">{fleetName}</p>
            </div>
            <button
              type="button"
              aria-label={t("urride.opDash.verifyModalClose")}
              onClick={onClose}
              className="h-9 w-9 rounded-full bg-white/80 flex items-center justify-center"
            >
              <FiX size={19} />
            </button>
          </div>
        </div>

        <div className="space-y-4 px-5 py-5">
          <p className="text-sm leading-6 text-gray-700">{translateUi(config.detail)}</p>
          <div className="space-y-2">
            {config.checks.map((check) => (
              <div key={check} className="flex items-center gap-2 text-sm font-semibold text-gray-700">
                <FiShield size={16} className="text-green-700" />
                <span>{check}</span>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
