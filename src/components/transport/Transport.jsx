import { useCallback, useEffect, useRef, useState } from "react";
import { useBackToClose } from "../../Backend/hooks/useBrowserBack";
import { createPortal } from "react-dom";
import { FiBriefcase, FiCheckCircle, FiFileText, FiShield, FiX } from "react-icons/fi";
import InviteLocationNotice from "./InviteLocationNotice";
import { recordProductOpen } from "../../Backend/services/churn/productOpenService";

import Body from "./Body/Body";
import ActiveTripsScreen from "./ActiveTripsScreen";
import FleetListScreen from "./FleetListScreen";
import FleetProfileScreen from "./FleetProfileScreen";
import NearbyAreaScreen from "./NearbyAreaScreen";
import OperatorDashboardScreen from "./OperatorDashboardScreen";
import OwnSurfaceOpeningSkeleton from "./OwnSurfaceOpeningSkeleton";
import SavedOperatorsScreen from "./SavedOperatorsScreen";
import TransportBookingDrawer from "./booking/TransportBookingDrawer";
import CompanyWorkspaceScreen from "./CompanyWorkspaceScreen";
import PublicCompanyProfileScreen from "./PublicCompanyProfileScreen";
import RentalDetailsScreen from "./rentals/RentalDetailsScreen";
import CompanyOperatorAccessModal from "./CompanyOperatorAccessModal";
import { getOperatorCompanyAccessQuote } from "../services/operatorCompanyAccessService";
import Header from "./header/Header";
import CompanyRegistrationScreen from "./registration/CompanyRegistrationScreen";
import FleetRegistrationDrawer from "./registration/FleetRegistrationDrawer";
import FleetEditDrawer from "./registration/FleetEditDrawer";
import TransportRegistrationTypeScreen from "./registration/TransportRegistrationTypeScreen";
import { latestSavedRegistration } from "../services/transportRegistrationResume";
import { getOperatorDraft } from "../services/transportOperatorAccountService";
import { getTransportCompanyDraft } from "../services/transportCompanyService";
import { transportEarlyUploads } from "../services/transportPublicMediaService";
import { useEarlyUploads } from "../../Backend/hooks/useEarlyUploads";
import VerificationDetailsModal from "./verification/VerificationDetailsModal";
import PassengerLiveTripHeaderCard from "./live/PassengerLiveTripHeaderCard";
import OperatorHomeRequests from "./live/OperatorHomeRequests";
import MyParcelCards from "./live/MyParcelCards";
import AppBackTab from "../shared/AppBackTab";
import { fetchOperatorDashboard, getLegacyOperatorAccount, getOperatorAccount, getOperatorDocumentsOnFile, writeOperatorWorkMode } from "../services/transportOperatorAccountService";
import { LICENCE_REQUIREMENT_KEY, NO_DOCUMENTS_ON_FILE } from "../services/operatorDocumentsOnFile";
import { stopOperatorLiveLocation } from "../services/operatorLiveLocationService";
import {
  getInvitedOperatorDefaultPhone,
  getOperatorCompanyInvites,
  getTransportCompanyAccounts,
  getTransportCompanyAccountState,
  leaveTransportCompany,
  setActiveTransportCompanyId,
  subscribeTransportCompanyUpdates,
  submitOperatorCompanyInviteDocuments,
  updateOperatorCompanyInvite,
} from "../services/transportCompanyService";
import { fetchTransportOperationBadgeState } from "../services/transportHeaderService";
import { PLATFORM_NOTIFICATIONS_CHANGED_EVENT } from "../../Backend/services/surfaceNotificationModels";
import { submitTransportSupportTicket } from "../services/bookingService";
import { guardGuestAction, isGuestMode } from "../../Backend/services/guestModeService";
import { useAccountType } from "../../Backend/services/accountTypeService";
import { haptics } from "../../Backend/services/feedbackService";
import OpenBookingSheet from "./booking/OpenBookingSheet";
import { subscribeNotificationSeen } from "../../Backend/services/notificationSeenStore";
import { getNetworkStatus } from "../../Backend/services/networkService";
import { KAI_TRIP_BOOKING_EVENT } from "../../Backend/services/ai/aiEntityNavigation";
import { REGISTRATION_KINDS } from "../../Backend/services/registration/registrationTaskCore";
import { subscribeRegistrationTasks } from "../../Backend/services/registration/registrationTaskRunner";
import { showToast } from "../../Backend/services/toastService";
import { fetchOperatorRequestState } from "../../Backend/services/pushAnswerButtons";
import { useI18n, t } from "../../i18n";
import { uiText as translateUi } from "../../i18n/index.js";
import { inlineErrorMessage, isConnectionFailure, shortErrorToast } from "../../Backend/services/friendlyErrorService";
import AppPortal from "../shared/AppPortal";
import useBodyScrollLock from "../shared/useBodyScrollLock";
import PhoneCountryField from "../shared/PhoneCountryField";
import {
  constrainCountryPhoneInput,
  getCountryPhoneHint,
  getCountryProfile,
  validateCountryPhone,
} from "../../data/globalCountryProfiles";
import { navMotionClass } from "../shared/navigationMotion";
import ScreenStage from "./shared/ScreenStage";
import { screenBehind, transportScreenKey } from "./shared/transportScreens";

import { useLifecycleAudit } from "../../Backend/services/lifecycleAudit";
// Session-lived cache of the operator/company accounts, mirroring UrMall's
// SELLER_HEADER_MEMORY. Re-entering UrRide then paints the header from this
// immediately (no loading placeholder on the icon) and refreshes silently,
// instead of showing a spinner every time.
const TRANSPORT_ACCOUNT_MEMORY = {
  userId: "",
  operatorLoaded: false,
  operatorAccount: null,
  companyLoaded: false,
  companyAccount: null,
  companyAccounts: [],
};

// The memory belongs to one signed-in account.
function claimTransportMemory(userId) {
  if (TRANSPORT_ACCOUNT_MEMORY.userId === userId) return;
  Object.assign(TRANSPORT_ACCOUNT_MEMORY, {
    userId,
    operatorLoaded: false,
    operatorAccount: null,
    companyLoaded: false,
    companyAccount: null,
    companyAccounts: [],
  });
}

// What this account had last time (an operator account, a company), kept on
// the device for the next fresh start: UrRide's header then shows the right
// entrance together with the passenger screen instead of a loading
// placeholder. Tied to the account id; the live check still decides, and a tap
// before it finishes waits for it (Header.jsx).
const ACCOUNT_HINT_KEY = "kunthai.urride.account-hint.v1";

function readAccountHint(userId) {
  if (!userId) return null;
  try {
    const hint = JSON.parse(localStorage.getItem(ACCOUNT_HINT_KEY) || "null");
    if (!hint || hint.userId !== userId || (!hint.operator && !hint.company)) return null;
    return { operator: Boolean(hint.operator), company: Boolean(hint.company) };
  } catch {
    return null;
  }
}

function writeAccountHint(userId, operator, company) {
  try {
    if (userId && (operator || company)) {
      localStorage.setItem(ACCOUNT_HINT_KEY, JSON.stringify({ userId, operator: Boolean(operator), company: Boolean(company) }));
    } else {
      localStorage.removeItem(ACCOUNT_HINT_KEY);
    }
  } catch {
    // Storage blocked: the next fresh start just waits for the check.
  }
}

function sameJsonValue(a, b) {
  if (a === b) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

export default function Transport({
  active = false,
  areaViewRequest = null,
  navigationRequest = null,
  onActivityChange,
  onAreaViewRequestHandled,
  onNavigationRequestHandled,
  onNotificationCountChange,
  userId = "",
}) {
  useLifecycleAudit("screen", "UrRide");
  useI18n();
  // Personal accounts cannot register fleets/companies; their header slot
  // holds the Open booking button instead (Business/Both get it in the middle
  // of the dashboard cards).
  const { canRegister, loading: accountTypeLoading } = useAccountType();
  const [openBookingOpen, setOpenBookingOpen] = useState(false);
  const [openBookingDraft, setOpenBookingDraft] = useState(null);
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const [registrationType, setRegistrationType] = useState(null);
  // Something was already chosen on the registration chooser this time.
  const [registrationChosen, setRegistrationChosen] = useState(false);
  const [companyRegistrationMode, setCompanyRegistrationMode] = useState("full");
  // Fleet HQ > Edit fleet: the one vehicle being edited (mode "editFleet").
  const [companyRegistrationFleetId, setCompanyRegistrationFleetId] = useState("");
  const [registrationSource, setRegistrationSource] = useState(null);
  const [registrationAreaPreviewOpen, setRegistrationAreaPreviewOpen] = useState(false);
  useState(() => claimTransportMemory(userId));
  const [operatorAccount, setOperatorAccount] = useState(
    () => (TRANSPORT_ACCOUNT_MEMORY.operatorLoaded ? TRANSPORT_ACCOUNT_MEMORY.operatorAccount : getLegacyOperatorAccount()),
  );
  const [operatorLoading, setOperatorLoading] = useState(() => !TRANSPORT_ACCOUNT_MEMORY.operatorLoaded);
  // { mode, companyId } while the operator switches between solo and company dashboards.
  const [operatorSwitching, setOperatorSwitching] = useState(null);
  const [companyAccount, setCompanyAccount] = useState(() => TRANSPORT_ACCOUNT_MEMORY.companyAccount);
  const [companyAccounts, setCompanyAccounts] = useState(() => TRANSPORT_ACCOUNT_MEMORY.companyAccounts);
  const [companyOperationBadgeCount, setCompanyOperationBadgeCount] = useState(0);
  const companyAccountRef = useRef(companyAccount);
  companyAccountRef.current = companyAccount;
  const [companyLoading, setCompanyLoading] = useState(() => !TRANSPORT_ACCOUNT_MEMORY.companyLoaded);
  const [companyWorkspaceOpen, setCompanyWorkspaceOpen] = useState(false);
  const [companyWorkspaceInitialTab, setCompanyWorkspaceInitialTab] = useState("Overview");
  const [companyWorkspaceStatus, setCompanyWorkspaceStatus] = useState("");
  const [rentalTarget, setRentalTarget] = useState("");
  const [rentalReturnCompanyId, setRentalReturnCompanyId] = useState("");
  const [companyReturnRentalId, setCompanyReturnRentalId] = useState("");
  const [companyOperatorDashboardOpen, setCompanyOperatorDashboardOpen] = useState(false);
  const [companyOperatorAccount, setCompanyOperatorAccount] = useState(null);
  const [operatorDashboardOpen, setOperatorDashboardOpen] = useState(false);
  // Read by the account load, which runs outside renders.
  const operatorDashboardOpenRef = useRef(false);
  useEffect(() => {
    operatorDashboardOpenRef.current = operatorDashboardOpen;
  }, [operatorDashboardOpen]);
  const [operatorDashboardView, setOperatorDashboardView] = useState("dashboard");
  // A push opened one of the operator's trips (Accept, or a tap): { tripId, key }.
  const [operatorFocusRequest, setOperatorFocusRequest] = useState(null);
  const [fleetEditOpen, setFleetEditOpen] = useState(false);
  const [fleetSelection, setFleetSelection] = useState(null);
  const [activeFleetId, setActiveFleetId] = useState(null);
  const [activeCompanyId, setActiveCompanyId] = useState("");
  const [fleetReturnCompanyId, setFleetReturnCompanyId] = useState("");
  // A profile opened from an operator on the Nearby Area map: back shows the
  // map again (it stays mounted underneath, so it keeps its place).
  const [profileReturnToArea, setProfileReturnToArea] = useState(false);
  const [activeTripsOpen, setActiveTripsOpen] = useState(false);
  const [activeTripsActionRequest, setActiveTripsActionRequest] = useState(null);
  const [notificationOpenRequest, setNotificationOpenRequest] = useState(0);
  const [nearbyAreaOpen, setNearbyAreaOpen] = useState(false);
  const [nearbyAreaMounted, setNearbyAreaMounted] = useState(false);
  const [nearbyAreaRequest, setNearbyAreaRequest] = useState(null);
  const [savedOperatorsOpen, setSavedOperatorsOpen] = useState(false);
  const [verificationFleet, setVerificationFleet] = useState(null);
  const [bookingTarget, setBookingTarget] = useState(null);
  const [headerActivityOpen, setHeaderActivityOpen] = useState(false);
  const [operatorCompanyInvites, setOperatorCompanyInvites] = useState([]);
  const [operatorInviteLoading, setOperatorInviteLoading] = useState(false);
  const [operatorInviteStatus, setOperatorInviteStatus] = useState("");
  const [documentReuseInvite, setDocumentReuseInvite] = useState(null);
  const [companyAccessDecision, setCompanyAccessDecision] = useState(null);
  const [operatorInviteDocumentsInvite, setOperatorInviteDocumentsInvite] = useState(null);
  // The documents KunThai already holds for this person's operator profile
  // (kept when they leave a company), so an invitation never asks again.
  const [operatorDocsOnFile, setOperatorDocsOnFile] = useState(NO_DOCUMENTS_ON_FILE);
  const [registrationInvite, setRegistrationInvite] = useState(null);
  const [routeDirection, setRouteDirection] = useState("forward");
  const [registrationReveal, setRegistrationReveal] = useState(null);
  const stageRef = useRef(null);
  const operatorCompanyInvitesRef = useRef([]);
  const activeRef = useRef(active);

  // How screens change (ScreenStage.jsx). Forward: push in from the right.
  // Back by the arrow, Back or a finger (leaveScreen): the screen slides out to
  // the right over the one before it. Back in any other way: the previous
  // screen eases in from just left of centre.
  function leaveScreen(change) {
    const finish = () => {
      change();
      // It already stands there, uncovered: no entrance of its own.
      setRouteDirection("");
    };
    if (stageRef.current) stageRef.current.leave(finish);
    else finish();
  }

  useEffect(() => {
    operatorCompanyInvitesRef.current = operatorCompanyInvites;
  }, [operatorCompanyInvites]);

  // Churn intelligence: an operator dashboard open (own or company) is UrRide
  // operator activity, once a UTC day.
  const operatorSideOpen = Boolean(
    (operatorDashboardOpen && operatorAccount) || (companyOperatorDashboardOpen && companyOperatorAccount),
  );
  useEffect(() => {
    if (operatorSideOpen && userId) void recordProductOpen("urride_operator", userId);
  }, [operatorSideOpen, userId]);

  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  useEffect(() => {
    if (!registrationReveal) return undefined;

    const timer = window.setTimeout(() => setRegistrationReveal(null), 620);
    return () => window.clearTimeout(timer);
  }, [registrationReveal]);

  function registrationRevealClass(target) {
    return registrationReveal?.target === target ? "kt-main-grow-from-onboarding" : "";
  }

  function registrationRevealStyle(target) {
    if (registrationReveal?.target !== target) return undefined;
    return {
      "--kt-transition-x": registrationReveal.origin?.x || "50%",
      "--kt-transition-y": registrationReveal.origin?.y || "70%",
    };
  }

  function handleBookingCreated() {
    setBookingTarget(null);
    setFleetSelection(null);
    setActiveFleetId(null);
    setActiveCompanyId("");
    setFleetReturnCompanyId("");
    setRentalReturnCompanyId("");
    setCompanyReturnRentalId("");
    setActiveTripsActionRequest(null);
    setNearbyAreaOpen(false);
    setSavedOperatorsOpen(false);
    setVerificationFleet(null);
    setRouteDirection("forward");
    setActiveTripsOpen(true);
  }

  // The operator's own surface: their operator dashboard, else the company
  // workspace, else registration. Decided only on loaded accounts.
  // Why the fleet account could not be read, with Retry where that can help.
  // A lost connection is said once, by the app's own network notice.
  function showOperatorLoadToast(error, retry) {
    if (!getNetworkStatus().online || isConnectionFailure(error)) return;
    const signIn = isOperatorSignInError(error);
    showToast(
      signIn ? t("urride.transport.accountSignIn") : t("urride.transport.accountLoadFailed"),
      "warning",
      {
        title: t("urride.transport.accountTitle"),
        duration: 5000,
        ...(signIn || !retry ? {} : { actionLabel: t("urride.transport.retry"), onAction: retry }),
      },
    );
  }

  function routeOwnSurface() {
    if (operatorAccount) {
      openOperatorDashboard("dashboard");
      return;
    }

    if (companyAccount?.access?.canViewCompanyHq) {
      setRouteDirection("forward");
      setCompanyWorkspaceInitialTab("Overview");
      setCompanyWorkspaceOpen(true);
      return;
    }

    // An operator who joined a company (no solo account of their own) may
    // have been loaded before they joined: read the account again before
    // offering registration, so they land on their operator dashboard. Every
    // operator has that one dashboard; Fleet HQ has no operator page.
    const check = ownSurfaceRecheckRef.current + 1;
    ownSurfaceRecheckRef.current = check;
    setRouteDirection("forward");
    setOwnSurfaceRechecking(true);
    // Registration opens at once, its entrance on screen while this is
    // checked: a new operator never sees a dashboard outline that is not
    // theirs. Found an account after all: straight to its dashboard.
    const early = canRegister;
    if (early) showRegistrationChooser();
    // Backed out, or already past the first screen, meanwhile: go nowhere.
    const finish = () => {
      if (ownSurfaceRecheckRef.current !== check) return false;
      ownSurfaceRecheckRef.current = check + 1;
      setOwnSurfaceRechecking(false);
      return true;
    };
    Promise.all([getOperatorAccount(), early ? savedRegistrationDraft() : ""]).then(([account, saved]) => {
      if (!finish()) return;
      if (account) {
        setOperatorAccount(account);
        setRegistrationOpen(false);
        setRegistrationSource(null);
        openOperatorDashboard("dashboard");
      } else if (!early) registrationBlocked("transport-chooser");
      else if (saved) openSavedRegistration(saved);
    }, (error) => {
      // A read that failed is not "no account": registration was offered to
      // operators whose account simply did not load. Say why, and go back.
      if (!finish()) return;
      if (early) {
        setRouteDirection("backward");
        setRegistrationOpen(false);
        setRegistrationSource(null);
      }
      showOperatorLoadToast(error, () => routeOwnSurface());
    });
  }

  // Header "My fleet" / "Fleet HQ". Always answers the tap at once: the
  // dashboard when the accounts are known (or the operator account saved on
  // this phone is already here), otherwise an opening screen that turns into
  // the right place when they arrive. Never routes on a guess.
  function openOwnSurface(kind = "") {
    if (guardGuestAction("register", "transport account")) return;
    if (!operatorLoading && !companyLoading) {
      routeOwnSurface();
      return;
    }
    if (operatorAccount && kind !== "company") {
      openOperatorDashboard("dashboard");
      return;
    }
    setRouteDirection("forward");
    setPendingOwnSurface(kind || "operator");
  }

  function openOperatorDashboard(view = "dashboard") {
    stageRef.current?.stay();
    setOperatorDashboardView(view);
    setRouteDirection("forward");
    setCompanyOperatorDashboardOpen(false);
    setCompanyOperatorAccount(null);
    setOperatorDashboardOpen(true);
  }

  // An operator's trip push (ride request Accept / tap, or another trip alert):
  // their requests, on that card. A request that was taken, cancelled or has
  // expired meanwhile says so ("This request is no longer available").
  // Without a trip: all their requests.
  function openOperatorTrip(tripId = "", { request = false } = {}) {
    const open = () => {
      setOperatorFocusRequest({ tripId, key: `${Date.now()}-${tripId}` });
      openOperatorDashboard("dashboard");
    };
    if (request) {
      fetchOperatorRequestState(tripId).then((state) => {
        if (state === "gone") showToast(t("pushActions.requestGone"), "warning");
      });
    }
    if (operatorAccount) {
      open();
      return;
    }
    getOperatorAccount()
      .then((account) => {
        if (!account) return;
        setOperatorAccount(account);
        open();
      })
      .catch(() => {});
  }

  // Registration of anything new needs a Business/Both account. Changes to a
  // company that already exists (company workspace) are not registration.
  function registrationBlocked(source = "") {
    if (canRegister || source === "company-workspace") return false;
    haptics.doubleShake("transport");
    showToast("Business account needed", "info");
    return true;
  }

  function openOpenBooking() {
    if (guardGuestAction("book", "trip")) return;
    setOpenBookingDraft(null);
    setOpenBookingOpen(true);
  }

  // KAI's guided booking hands over its answers here: the chosen operator's
  // booking drawer, or the open-booking sheet, opens already filled in and the
  // passenger checks it and presses Send. UrRide first returns to the
  // passenger view (a registration in progress is never thrown away).
  const kaiTripBookingRef = useRef(null);
  kaiTripBookingRef.current = (booking) => {
    if (registrationOpen || fleetEditOpen || registrationAreaPreviewOpen || operatorInviteDocumentsInvite) {
      showToast(t("urride.transport.toast.closeScreenFirst"), "info");
      return;
    }
    if (guardGuestAction("book", "trip")) return;
    setRentalTarget("");
    setCompanyOperatorDashboardOpen(false);
    setCompanyWorkspaceOpen(false);
    setOperatorDashboardOpen(false);
    setActiveCompanyId("");
    setActiveFleetId(null);
    setActiveTripsOpen(false);
    setSavedOperatorsOpen(false);
    setFleetSelection(null);
    setNearbyAreaOpen(false);
    if (booking.kind === "operator" && booking.fleet) {
      setOpenBookingOpen(false);
      setBookingTarget({ fleet: booking.fleet, selection: { mode: booking.mode || "" }, draftForm: booking.draftForm || null, fromKai: true });
    } else if (booking.kind === "open") {
      setBookingTarget(null);
      setOpenBookingDraft(booking.draft || null);
      setOpenBookingOpen(true);
    }
  };
  useEffect(() => {
    function handleKaiTripBooking(event) {
      const booking = event.detail?.booking;
      if (!booking) return;
      event.detail.handled = true;
      kaiTripBookingRef.current?.(booking);
    }
    window.addEventListener(KAI_TRIP_BOOKING_EVENT, handleKaiTripBooking);
    return () => window.removeEventListener(KAI_TRIP_BOOKING_EVENT, handleKaiTripBooking);
  }, []);

  // A saved registration reopens directly, on the step it was saved at: no
  // caution card, no solo/company choice.
  // The registration this person left unfinished, if any ("solo", "company").
  async function savedRegistrationDraft() {
    const [soloDraft, companyDraft] = await Promise.all([
      getOperatorDraft().catch(() => null),
      getTransportCompanyDraft().catch(() => null),
    ]);
    return latestSavedRegistration(soloDraft, companyDraft) || "";
  }

  function openSavedRegistration(saved) {
    if (saved === "company") openCompanyRegistration("saved-draft");
    else openSoloRegistration("saved-draft");
  }

  function showRegistrationChooser() {
    setRegistrationChosen(false);
    setRegistrationSource("transport-chooser");
    setRegistrationType(null);
    setRegistrationOpen(true);
    setCompanyWorkspaceOpen(false);
    setCompanyOperatorDashboardOpen(false);
    setCompanyOperatorAccount(null);
    setRouteDirection("forward");
  }

  function openSoloRegistration(source = "transport-chooser") {
    if (registrationBlocked(source)) return;
    setRegistrationSource(source);
    setRegistrationType("solo");
    setRegistrationOpen(true);
    setCompanyWorkspaceOpen(false);
    setCompanyOperatorDashboardOpen(false);
    setCompanyOperatorAccount(null);
    setRouteDirection("forward");
  }

  function openCompanyRegistration(source = "transport-chooser", mode = "full") {
    if (registrationBlocked(source)) return;
    setRegistrationSource(source);
    setCompanyRegistrationMode(mode);
    setRegistrationType("company");
    setRegistrationOpen(true);
    setCompanyWorkspaceOpen(false);
    setCompanyOperatorDashboardOpen(false);
    setCompanyOperatorAccount(null);
    setRouteDirection("forward");
  }

  function closeRegistrationFlow() {
    setRouteDirection("backward");

    if (registrationSource === "transport-chooser" && registrationType) {
      setRegistrationType(null);
      return;
    }

    setRegistrationOpen(false);
    setRegistrationType(null);
    setCompanyRegistrationMode("full");
    setCompanyRegistrationFleetId("");

    if (registrationSource === "operator-dashboard") {
      setOperatorDashboardOpen(true);
    }

    if (registrationSource === "company-workspace") {
      setCompanyWorkspaceOpen(true);
    }

    if (registrationSource === "company-invite") {
      setRegistrationInvite(null);
    }

    setRegistrationSource(null);
  }

  function exitRegistrationFlow() {
    setRouteDirection("backward");
    setRegistrationOpen(false);
    setRegistrationType(null);
    setCompanyRegistrationMode("full");
    setCompanyRegistrationFleetId("");

    if (registrationSource === "operator-dashboard") {
      setOperatorDashboardOpen(true);
    }

    if (registrationSource === "company-workspace") {
      setCompanyWorkspaceOpen(true);
    }

    if (registrationSource === "company-invite") {
      setRegistrationInvite(null);
    }

    setRegistrationSource(null);
  }

  // "Cancel and start afresh": the saved draft is already gone. A registration
  // begun from the UrRide home goes back to its first screen.
  function restartRegistrationFlow() {
    if (registrationSource === "transport-chooser" || registrationSource === "saved-draft") {
      setRouteDirection("backward");
      setRegistrationChosen(false);
      setRegistrationSource("transport-chooser");
      setRegistrationType(null);
      setCompanyRegistrationMode("full");
      setCompanyRegistrationFleetId("");
      return;
    }
    exitRegistrationFlow();
  }

  function closeOperatorDashboard() {
    leaveScreen(() => setOperatorDashboardOpen(false));
  }

  function openNearbyAreaRoute(destination = null, options = {}) {
    stageRef.current?.stay();
    setRouteDirection("forward");
    setRegistrationAreaPreviewOpen(false);
    setRegistrationOpen(false);
    setRegistrationType(null);
    setRegistrationSource(null);
    setCompanyWorkspaceOpen(false);
    setCompanyOperatorDashboardOpen(false);
    setCompanyOperatorAccount(null);
    setOperatorDashboardOpen(false);
    setFleetEditOpen(false);
    setFleetSelection(null);
    setActiveFleetId(null);
    setProfileReturnToArea(false);
    setActiveTripsOpen(false);
    setSavedOperatorsOpen(false);
    setVerificationFleet(null);
    const returnToBooking = options.returnTo === "booking";
    const returnToExploreMessages = options.returnTo === "explore-messages";
    const returnToActiveTrips = options.returnTo === "active-trips";
    const bookingSnapshot = returnToBooking ? options.bookingTarget || bookingTarget : null;
    setBookingTarget(null);
    setNearbyAreaRequest(
      destination || Object.keys(options).length
        ? {
            destination,
            autoRoute: options.autoRoute ?? Boolean(destination),
            returnTo: returnToBooking ? "booking" : returnToExploreMessages ? "explore-messages" : returnToActiveTrips ? "active-trips" : "",
            bookingTarget: bookingSnapshot,
            emergency: options.emergency || null,
            // Active trips screen to reopen on the way back (Track parcel).
            tripAction: options.tripAction || null,
          }
        : null,
    );
    setNearbyAreaMounted(true);
    setNearbyAreaOpen(true);
  }

  function openRegistrationOneKmPreview() {
    setRouteDirection("forward");
    setRegistrationAreaPreviewOpen(true);
  }

  function closeRegistrationOneKmPreview() {
    setRouteDirection("backward");
    setRegistrationAreaPreviewOpen(false);
  }

  function renderBookingDrawer() {
    return (
      <TransportBookingDrawer
        open={Boolean(bookingTarget)}
        target={bookingTarget}
        onClose={() => setBookingTarget(null)}
        onCreated={handleBookingCreated}
        onLocateArea={openNearbyAreaRoute}
      />
    );
  }

  function handleViewVerificationProfile() {
    if (!verificationFleet?.id) return;
    setRouteDirection("forward");
    setActiveFleetId(verificationFleet.id);
    setFleetSelection(null);
    setActiveTripsOpen(false);
    setSavedOperatorsOpen(false);
  }

  function handleChooseVerifiedOperators() {
    setVerificationFleet(null);
    setActiveFleetId(null);
    setActiveTripsOpen(false);
    setSavedOperatorsOpen(false);
    setRouteDirection("forward");
    setFleetSelection({
      mode: "topRated",
      fleetType: null,
      label: t("urride.transport.verifiedOperators"),
      verifiedOnly: true,
    });
  }

  function handleContinueWithVerification() {
    setVerificationFleet(null);
  }

  function openBookingTarget(target) {
    if (!target) {
      setBookingTarget(null);
      return;
    }
    if (guardGuestAction("book", "trip")) return;
    setBookingTarget(target);
  }

  // "Book Ride" or "Send Delivery", whichever list the person is in; empty when
  // they came another way.
  const chosenService = ["ride", "delivery"].includes(fleetSelection?.mode) ? fleetSelection.mode : "";

  function handleBookVerificationFleet() {
    if (!verificationFleet) return;
    openBookingTarget({ fleet: verificationFleet, selection: { mode: chosenService } });
  }

  async function handleReportVerificationConcern(fleetOrPayload, maybePayload) {
    const fleet = maybePayload ? fleetOrPayload : verificationFleet;
    const payload = maybePayload || fleetOrPayload || {};

    if (!fleet) {
      throw new Error(t("urride.transport.report.selectAgain"));
    }

    const reason = payload.reason || "Verification concern";
    const message = String(payload.message || "").trim();
    const unavailable = t("urride.transport.report.unavailable");
    const supportBody = [
      t("urride.transport.report.reasonPrefix", { reason }),
      t("urride.transport.report.operatorPrefix", { name: fleet.operatorName || fleet.fleetName || t("urride.transport.report.operatorFallback") }),
      t("urride.transport.report.fleetPrefix", { name: fleet.fleetName || t("urride.transport.report.fleetNameUnavailable") }),
      t("urride.transport.report.fleetIdPrefix", { id: fleet.id || unavailable }),
      t("urride.transport.report.operatorRecordPrefix", { id: fleet.operatorRecordId || unavailable }),
      t("urride.transport.report.displayCodePrefix", { code: fleet.operatorId || unavailable }),
      t("urride.transport.report.platePrefix", { plate: fleet.plateNumber || unavailable }),
      t("urride.transport.report.statusPrefix", { status: fleet.verificationStatus || t("urride.transport.report.unknown") }),
      "",
      message,
    ].join("\n");

    return submitTransportSupportTicket({
      fleetId: fleet.id || fleet.operatorRecordId || "",
      topic: "Operator verification concern",
      priority: reason === "Safety concern" ? "high" : "normal",
      body: supportBody,
    });
  }

  const refreshOperatorCompanyInvites = useCallback(async (account = operatorAccount) => {
    try {
      const hasCachedInvites = operatorCompanyInvitesRef.current.length > 0;
      if (!hasCachedInvites) setOperatorInviteLoading(true);
      const invites = await getOperatorCompanyInvites(account);
      setOperatorCompanyInvites((current) => {
        const next = invites.length || !current.length ? invites : current;
        operatorCompanyInvitesRef.current = next;
        return next;
      });
      setOperatorInviteStatus("");
    } catch (error) {
      if (!/sign in/i.test(error.message || "")) {
        setOperatorInviteStatus(inlineErrorMessage(error, t("urride.transport.status.invitesLoadError")));
      }
    } finally {
      setOperatorInviteLoading(false);
    }
  }, [operatorAccount]);

  async function respondToOperatorInvite(invite, patch) {
    const updatedInvite = await updateOperatorCompanyInvite(invite, {
      operatorId: operatorAccount?.id || invite.operatorId,
      userId: operatorAccount?.userId || invite.userId,
      verificationStatus: operatorAccount?.verificationStatus || invite.verificationStatus,
      ...patch,
    });
    setOperatorCompanyInvites((items) => {
      const next = items.map((item) => (item.requestId === updatedInvite.requestId && item.companyId === updatedInvite.companyId ? updatedInvite : item));
      operatorCompanyInvitesRef.current = next;
      return next;
    });
    return updatedInvite;
  }

  function removeOperatorInvite(invite) {
    if (!invite) return;
    setOperatorCompanyInvites((items) => {
      const next = items.filter((item) => {
        const sameId = invite.id && item.id === invite.id;
        const sameRequest = item.requestId === invite.requestId && item.companyId === invite.companyId;
        return !(sameId || sameRequest);
      });
      operatorCompanyInvitesRef.current = next;
      return next;
    });
  }

  async function recoverCompanyAccessPrompt(invite, error) {
    if (!/Visibility Credits|company access fee/i.test(error?.message || "")) return;
    const quote = await getOperatorCompanyAccessQuote().catch(() => null);
    if (!quote?.feeRequired) return;
    setDocumentReuseInvite(null);
    setCompanyAccessDecision({ invite, quote });
  }

  async function acceptOperatorCompanyInvite(invite, feeConfirmed = false) {
    setOperatorInviteStatus("");
    // A registered (solo) operator whose account had not loaded yet when the
    // card was tapped is still a registered operator: read it first, so they
    // only accept and are never sent to the new operator's screen.
    let currentOperator = operatorAccount;
    if (!currentOperator?.id) {
      currentOperator = await getOperatorAccount().catch(() => null);
      if (currentOperator?.id) setOperatorAccount(currentOperator);
    }
    // Someone who left their only company has no dashboard but still has
    // their operator profile and the documents on it.
    let onFile = NO_DOCUMENTS_ON_FILE;
    if (!currentOperator?.id) {
      onFile = await getOperatorDocumentsOnFile();
      setOperatorDocsOnFile(onFile);
    }
    // Joining as a new operator is registering one: Business accounts only.
    if (!currentOperator?.id && !onFile.operatorId && registrationBlocked()) return;
    if (!feeConfirmed && invite.status !== "accepted") {
      try {
        const quote = await getOperatorCompanyAccessQuote();
        if (quote.feeRequired) {
          setCompanyAccessDecision({ invite, quote });
          return;
        }
      } catch (error) {
        setOperatorInviteStatus(inlineErrorMessage(error, "Unable to check company access. Please try again."));
        return;
      }
    }
    invite = { ...invite, companyAccessFeeConfirmed: feeConfirmed };
    // Already a registered operator: accepting is one tap (plus the one-time
    // company access fee). Existing documents are reused and no documents
    // screen follows. Someone new to UrRide (any business account) gets the
    // documents screen first, with a phone number if their profile has none:
    // submitting it creates their operator profile and joins the company.
    // A returning operator whose licence is on file is not asked for it again.
    const returningOperator = !currentOperator?.id && Boolean(onFile.operatorId && onFile.licenceOnFile);
    const alreadyOperator = Boolean(currentOperator?.id) || returningOperator;
    if (!alreadyOperator) {
      setCompanyAccessDecision(null);
      setRouteDirection("forward");
      setOperatorInviteDocumentsInvite({ ...invite, joining: true });
      return;
    }
    const reuseDocuments = returningOperator || hasSubmittedOperatorDocuments(currentOperator);

    try {
      const now = new Date().toISOString();
      await respondToOperatorInvite(invite, {
        status: "accepted",
        operatorId: currentOperator?.id || onFile.operatorId || invite.operatorId,
        userId: currentOperator?.userId || onFile.userId || invite.userId,
        documents: reuseDocuments
          ? { reuseNotice: t("urride.transport.status.reuseNotice"), reusedExistingDocuments: true, reusedAt: now }
          : {
            operatorDocumentsRequired: false,
            operatorDocumentsOptional: true,
            operatorDocumentsRequestedAt: now,
            registrationRequired: false,
          },
      });
      // The fee dialog (if any) closes only once the request is really accepted.
      setCompanyAccessDecision(null);
      const refreshedAccount = await getOperatorAccount().catch(() => null);
      if (refreshedAccount) setOperatorAccount(refreshedAccount);
      await refreshOperatorCompanyInvites(refreshedAccount || currentOperator).catch(() => {});
      showToast("Request accepted", "success");
      // Back in a company with nothing else to operate: their dashboard opens.
      if (returningOperator && refreshedAccount) openOperatorDashboard("dashboard");
    } catch (error) {
      setOperatorInviteStatus(inlineErrorMessage(error, t("urride.transport.status.acceptError")));
      showToast(shortErrorToast(error, t("urride.transport.status.acceptToast")), "danger");
      await recoverCompanyAccessPrompt(invite, error);
      // From the fee dialog: keep it open and show the reason there too.
      if (feeConfirmed) throw error;
    }
  }

  async function skipOperatorInviteDocuments(invite) {
    setOperatorInviteDocumentsInvite(null);
    await refreshOperatorCompanyInvites(operatorAccount).catch(() => {});
    setOperatorInviteStatus(
      t("urride.transport.status.skipDocs", { company: invite?.companyName || t("urride.transport.status.companyFallback") }),
    );
    showToast("Request accepted", "success");
  }

  async function continueWithExistingOperatorDocuments() {
    if (!documentReuseInvite) return;
    try {
      const reuseNotice = t("urride.transport.status.reuseNotice");
      await respondToOperatorInvite(documentReuseInvite, {
        status: "accepted",
        documents: {
          reuseNotice,
          reusedExistingDocuments: true,
          reusedAt: new Date().toISOString(),
        },
      });
      setDocumentReuseInvite(null);
      await refreshOperatorCompanyInvites(operatorAccount);
      setOperatorInviteStatus(t("urride.transport.status.reuseAccepted"));
    } catch (error) {
      setOperatorInviteStatus(inlineErrorMessage(error, t("urride.transport.status.continueDocsError")));
      await recoverCompanyAccessPrompt(documentReuseInvite, error);
    }
  }

  async function rejectOperatorCompanyInvite(invite = documentReuseInvite) {
    if (!invite) return;
    try {
      setOperatorInviteStatus("");
      const rejectedInvite = await respondToOperatorInvite(invite, {
        // Database status value; never translate it.
        status: "rejected",
        documents: {
          rejectedAt: new Date().toISOString(),
        },
      });
      removeOperatorInvite(rejectedInvite);
      setDocumentReuseInvite(null);
      showToast("Request rejected", "success");
      await refreshOperatorCompanyInvites(operatorAccount);
    } catch (error) {
      setOperatorInviteStatus(inlineErrorMessage(error, t("urride.transport.status.declineError")));
    }
  }

  async function dismissCompletedOperatorInvite(invite) {
    if (!invite) return;
    try {
      const completedInvite = await respondToOperatorInvite(invite, {
        status: "accepted",
        documents: {
          operatorAcknowledgedAt: new Date().toISOString(),
        },
      });
      removeOperatorInvite(completedInvite);
      setOperatorInviteStatus("");
    } catch (error) {
      setOperatorInviteStatus(inlineErrorMessage(error, t("urride.transport.status.dismissError")));
    }
  }

  function completeRegistrationForInvite(invite) {
    setOperatorInviteDocumentsInvite(invite);
  }

  async function submitOperatorInviteDocuments(invite, documents) {
    if (!invite) return;
    try {
      const savedSubmission = await submitOperatorCompanyInviteDocuments(invite, documents);
      const refreshedAccount = await getOperatorAccount().catch(() => null);
      if (refreshedAccount) setOperatorAccount(refreshedAccount);

      const updatedInvite = await respondToOperatorInvite(invite, {
        status: "accepted",
        operatorId: savedSubmission.operator?.id || refreshedAccount?.id || operatorAccount?.id || invite.operatorId,
        userId: savedSubmission.operator?.user_id || refreshedAccount?.userId || operatorAccount?.userId || invite.userId,
        verificationStatus: refreshedAccount?.verificationStatus || savedSubmission.operator?.verification_status || operatorAccount?.verificationStatus || "pending",
        documents: {
          operatorDocuments: savedSubmission.documents || documents,
          operatorDocumentsSubmitted: true,
          operatorDocumentsSubmittedAt: new Date().toISOString(),
          operatorDocumentsSaved: savedSubmission.documents?.length || Object.keys(documents || {}).length,
          operatorDocumentsStorage: savedSubmission.storageMode || "cloud",
          operatorDocumentsWarning: savedSubmission.warning || "",
          operatorProfileId: savedSubmission.operator?.id || refreshedAccount?.id || operatorAccount?.id || "",
          operatorDocumentsRequired: false,
          registrationRequired: false,
        },
      });
      setOperatorInviteDocumentsInvite(null);
      // Joined: the operator profile and the company vehicle now exist, so the
      // account is read again (the one read above predates the acceptance) and
      // their operator dashboard for the company opens straight away.
      const joinedAccount = await getOperatorAccount().catch(() => null);
      if (joinedAccount) setOperatorAccount(joinedAccount);
      await refreshOperatorCompanyInvites(joinedAccount || refreshedAccount || operatorAccount).catch(() => {});
      setOperatorInviteStatus(t("urride.transport.status.submitDocs", { company: updatedInvite.companyName || t("urride.transport.status.companyFallback") }));
      if (joinedAccount) openOperatorDashboard("dashboard");
    } catch (error) {
      throw new Error(error.message || t("urride.transport.docs.submitError"));
    }
  }

  async function finishOperatorRegistration(account, origin) {
    setOperatorAccount(account);
    if (registrationInvite) {
      try {
        await updateOperatorCompanyInvite(registrationInvite, {
          status: "accepted",
          operatorId: account?.id,
          userId: account?.userId,
          verificationStatus: account?.verificationStatus || "pending",
          documents: {
            registrationRequired: false,
            registrationCompleted: true,
            registrationCompletedAt: new Date().toISOString(),
          },
        });
        const invites = await getOperatorCompanyInvites(account).catch(() => []);
        setOperatorCompanyInvites(invites);
      } catch (error) {
        setOperatorInviteStatus(inlineErrorMessage(error, t("urride.transport.status.registerUpdateError")));
      } finally {
        setRegistrationInvite(null);
      }
    }

    setRegistrationOpen(false);
    setRegistrationType(null);
    setRegistrationSource(null);
    setRouteDirection("forward");
    setRegistrationReveal({ target: "operator", origin: origin || { x: "50%", y: "70%" } });
    setOperatorDashboardOpen(true);
  }

  async function openCompanyOperatorDashboard(operator) {
    if (!operator?.operatorId) {
      setCompanyWorkspaceStatus(t("urride.transport.status.operatorNotRegistered"));
      return;
    }

    try {
      setCompanyWorkspaceStatus(t("urride.transport.status.openingDashboard"));
      const dashboard = operator.transportFleetId
        ? await fetchOperatorDashboard(operator.operatorId, operator.transportFleetId, { fleetScoped: true })
        : null;
      const account = buildReadOnlyOperatorAccount(operator, dashboard);
      setCompanyOperatorAccount(account);
      setCompanyOperatorDashboardOpen(true);
      setCompanyWorkspaceOpen(false);
      setRouteDirection("forward");
      setCompanyWorkspaceStatus("");
    } catch (error) {
      setCompanyWorkspaceStatus(inlineErrorMessage(error, t("urride.transport.status.openDashboardError")));
    }
  }

  // A failed account load is announced the same way as every other KunThai
  // problem — one toast with a retry — rather than a card wedged into the
  // dashboard. The global network toast already covers a missing connection.
  const [operatorLoadKey, setOperatorLoadKey] = useState(0);
  const [pendingOwnSurface, setPendingOwnSurface] = useState("");
  // The operator account is being read again before registration is offered.
  const [ownSurfaceRechecking, setOwnSurfaceRechecking] = useState(false);
  const ownSurfaceRecheckRef = useRef(0);

  // Fleet HQ is for the owner and operators with a company responsibility. If
  // it is open for anyone else (a role or membership changed meanwhile), they
  // go to their operator dashboard instead.
  const companyHqDenied = Boolean(companyWorkspaceOpen && companyAccount && !companyAccount.access?.canViewCompanyHq);
  useEffect(() => {
    if (!companyHqDenied) return;
    setCompanyWorkspaceOpen(false);
    if (operatorAccount) openOperatorDashboard("dashboard");
    // Only the denied state triggers this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyHqDenied]);

  // Read once there is an invitation to answer (and again when the operator
  // account changes), so the card can say the licence is already on file.
  const hasOperatorInvites = operatorCompanyInvites.length > 0;
  useEffect(() => {
    if (!hasOperatorInvites) return undefined;
    let alive = true;
    getOperatorDocumentsOnFile().then((onFile) => {
      if (alive) setOperatorDocsOnFile(onFile);
    });
    return () => {
      alive = false;
    };
  }, [hasOperatorInvites, operatorAccount?.id]);

  useEffect(() => {
    if (!pendingOwnSurface || operatorLoading || companyLoading) return;
    setPendingOwnSurface("");
    routeOwnSurface();
    // routeOwnSurface reads this render's loaded accounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyLoading, operatorLoading, pendingOwnSurface]);

  useEffect(() => {
    let alive = true;

    async function loadOperatorAccount() {
      try {
        let account;
        try {
          account = await getOperatorAccount();
        } catch (firstError) {
          // One quiet second try: a request cut off for a moment (the server
          // busy or briefly restarting) is not worth a warning.
          if (!alive || !getNetworkStatus().online || isOperatorSignInError(firstError)) throw firstError;
          await new Promise((resolve) => window.setTimeout(resolve, 1500));
          if (!alive) return;
          account = await getOperatorAccount();
        }
        if (alive) setOperatorAccount(account);
      } catch (error) {
        if (!alive) return;
        // Having no vehicle or company is not an error (the account is
        // simply empty, no warning). A failed read is said only where the
        // fleet account is in use: on an operator's own dashboard. UrRide is
        // also opened for a passenger's ride or a route to a UrMall store,
        // where a fleet message means nothing; there it is said if they then
        // open My fleet (routeOwnSurface).
        if (operatorDashboardOpenRef.current) showOperatorLoadToast(error, () => setOperatorLoadKey((value) => value + 1));
      } finally {
        if (alive) setOperatorLoading(false);
      }
    }

    loadOperatorAccount();

    return () => {
      alive = false;
    };
  }, [operatorLoadKey]);

  // Mirror account state into the session cache so the next entry into UrRide
  // paints the header immediately instead of showing a loading placeholder.
  useEffect(() => {
    TRANSPORT_ACCOUNT_MEMORY.operatorAccount = operatorAccount;
    if (!operatorLoading) TRANSPORT_ACCOUNT_MEMORY.operatorLoaded = true;
  }, [operatorAccount, operatorLoading]);

  // Remember what this account has for the next fresh start (see
  // readAccountHint), once both checks have answered.
  useEffect(() => {
    if (operatorLoading || companyLoading || !userId) return;
    writeAccountHint(
      userId,
      Boolean(operatorAccount),
      Boolean(companyAccount?.id || companyAccount?.companyName || companyAccount?.companyCode),
    );
  }, [companyAccount, companyLoading, operatorAccount, operatorLoading, userId]);

  useEffect(() => {
    TRANSPORT_ACCOUNT_MEMORY.companyAccount = companyAccount;
    TRANSPORT_ACCOUNT_MEMORY.companyAccounts = companyAccounts;
    if (!companyLoading) TRANSPORT_ACCOUNT_MEMORY.companyLoaded = true;
  }, [companyAccount, companyAccounts, companyLoading]);

  useEffect(() => {
    refreshOperatorCompanyInvites();
  }, [refreshOperatorCompanyInvites]);

  useEffect(() => {
    let accountReloadTimer = 0;
    const operatorId = operatorAccount?.id || "";
    // A company can take its vehicle back from this operator or remove them
    // from the team. Reload the operator account when such a change names
    // them, so the dashboard stops offering that vehicle (and Go online).
    const concernsThisOperator = (payload) => {
      const table = payload?.table || "";
      if (!["transport_company_operator_invites", "transport_company_members", "transport_company_fleets"].includes(table)) return false;
      return [payload?.new, payload?.old].some((row) => row && (
        (operatorId && row.operator_id === operatorId)
        || (userId && (row.operator_user_id === userId || row.user_id === userId))
      ));
    };
    const refreshInvites = (payload) => {
      refreshOperatorCompanyInvites(operatorAccount);
      if (operatorId && concernsThisOperator(payload)) {
        window.clearTimeout(accountReloadTimer);
        accountReloadTimer = window.setTimeout(() => setOperatorLoadKey((value) => value + 1), 800);
      }
    };

    const unsubscribe = subscribeTransportCompanyUpdates(refreshInvites);
    window.addEventListener("storage", refreshInvites);
    return () => {
      window.clearTimeout(accountReloadTimer);
      unsubscribe?.();
      window.removeEventListener("storage", refreshInvites);
    };
  }, [operatorAccount, refreshOperatorCompanyInvites, userId]);

  useEffect(() => {
    let alive = true;

    async function loadCompanyAccount() {
      try {
        const { account, accounts } = await getTransportCompanyAccountState();
        if (alive) {
          setCompanyAccount(account);
          setCompanyAccounts(accounts);
        }
      } catch {
        if (alive) setCompanyAccount(null);
      } finally {
        if (alive) setCompanyLoading(false);
      }
    }

    loadCompanyAccount();
    const unsubscribe = subscribeTransportCompanyUpdates(async (account) => {
      if (!alive) return;
      if (account?.companyName || account?.company_name || account?.companyCode || account?.company_code) {
        setCompanyAccount(account || null);
        setCompanyAccounts((current) => current.some((company) => company.id === account.id)
          ? current.map((company) => company.id === account.id ? account : company)
          : [...current, account]);
        return;
      }

      // The invitation's status before this change, from the company already on
      // screen. Saving the company re-saves its invitations unchanged; only a
      // real change (an operator accepting or declining) is announced.
      const changedInvite = account?.table === "transport_company_operator_invites" ? account.new : null;
      const previousInviteStatus = changedInvite?.id
        ? String(
            account?.old?.status
              || (companyAccountRef.current?.invites || []).find((invite) => invite.id === changedInvite.id)?.status
              || (companyAccountRef.current?.fleets || []).flatMap((fleet) => fleet.operators || []).find((invite) => invite.id === changedInvite.id)?.status
              || "",
          ).toLowerCase()
        : "";

      const { account: nextAccount, accounts: nextAccounts } = await getTransportCompanyAccountState()
        .catch(() => ({ account: null, accounts: [] }));
      if (!alive) return;
      // This feed fires for trip/fleet changes platform-wide; most re-fetches
      // return the same company, so keep the old reference and skip the
      // re-render that made the company dashboards look like they reloaded.
      setCompanyAccount((current) => (sameJsonValue(current, nextAccount) ? current : nextAccount));
      setCompanyAccounts((current) => (sameJsonValue(current, nextAccounts) ? current : nextAccounts));

      const inviteUpdate = account?.table === "transport_company_operator_invites" ? account.new : null;
      if (nextAccount?.id && inviteUpdate?.company_id === nextAccount.id) {
        const inviteStatus = String(inviteUpdate.status || "").toLowerCase();
        const statusChanged = account?.eventType === "INSERT" || !previousInviteStatus || previousInviteStatus !== inviteStatus;
        const inviteDocuments = inviteUpdate.documents || {};
        const operatorName = inviteUpdate.operator_name || t("urride.transport.status.operatorFallback");
        const message = inviteStatus === "rejected"
          ? t("urride.transport.status.inviteDeclined", { operator: operatorName })
          : inviteStatus === "accepted" && inviteDocuments.operatorDocumentsSubmitted
            ? t("urride.transport.status.inviteAcceptedSubmitted", { operator: operatorName })
            : inviteStatus === "accepted"
              ? t("urride.transport.status.inviteAccepted", { operator: operatorName })
              : "";

        if (message && statusChanged) {
          setCompanyWorkspaceStatus(message);
          if (activeRef.current) {
            showToast(inviteStatus === "rejected" ? "Invite was declined" : "Operator accepted invite", inviteStatus === "rejected" ? "info" : "success");
          }
        }
      }
    });

    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    let alive = true;
    let intervalId = null;

    async function refreshCompanyOperationBadge() {
      const currentCompany = companyAccountRef.current;
      if (!currentCompany?.id) {
        if (alive) setCompanyOperationBadgeCount(0);
        return;
      }

      try {
        const state = await fetchTransportOperationBadgeState(null, currentCompany);
        if (alive) setCompanyOperationBadgeCount(state.totalCount);
      } catch {
        if (alive) setCompanyOperationBadgeCount(0);
      }
    }

    refreshCompanyOperationBadge();
    // Realtime subscriptions + events (below) drive live updates; this interval is
    // only a missed-event backstop, so it can run infrequently to save Egress.
    intervalId = window.setInterval(refreshCompanyOperationBadge, 60000);
    const unsubscribe = subscribeTransportCompanyUpdates(refreshCompanyOperationBadge);
    const unsubscribeSeen = subscribeNotificationSeen(refreshCompanyOperationBadge);
    window.addEventListener("transport-trip-updated", refreshCompanyOperationBadge);
    window.addEventListener("transport-booking-created", refreshCompanyOperationBadge);
    window.addEventListener(PLATFORM_NOTIFICATIONS_CHANGED_EVENT, refreshCompanyOperationBadge);

    return () => {
      alive = false;
      window.removeEventListener(PLATFORM_NOTIFICATIONS_CHANGED_EVENT, refreshCompanyOperationBadge);
      if (intervalId) window.clearInterval(intervalId);
      unsubscribe?.();
      unsubscribeSeen?.();
      window.removeEventListener("transport-trip-updated", refreshCompanyOperationBadge);
      window.removeEventListener("transport-booking-created", refreshCompanyOperationBadge);
    };
    // Keyed on the id (latest object read via ref) so a company re-fetch no
    // longer tears down and rebuilds this 7-table realtime channel.
  }, [companyAccount?.id]);

  useEffect(() => {
    if (!areaViewRequest) return;

    stageRef.current?.stay();
    setRegistrationOpen(false);
    setRegistrationType(null);
    setRegistrationSource(null);
    setRegistrationAreaPreviewOpen(false);
    setRouteDirection("forward");
    setCompanyWorkspaceOpen(false);
    setCompanyOperatorDashboardOpen(false);
    setCompanyOperatorAccount(null);
    setOperatorDashboardOpen(false);
    setFleetEditOpen(false);
    setFleetSelection(null);
    setActiveFleetId(null);
    setActiveTripsOpen(false);
    setSavedOperatorsOpen(false);
    setVerificationFleet(null);
    setBookingTarget(null);
    setNearbyAreaRequest(areaViewRequest);
    setNearbyAreaMounted(true);
    setNearbyAreaOpen(true);
    onAreaViewRequestHandled?.(null);
  }, [areaViewRequest, onAreaViewRequestHandled]);

  // Area View covers UrRide: the screen under it keeps its place (hiding the
  // page's overflow sent it back to the top on iPhone).
  useBodyScrollLock(nearbyAreaOpen);

  useEffect(() => {
    const target = String(navigationRequest?.target || "");
    if (!target) return;

    const parts = target.split(":");
    const destination = parts[1] || "notifications";
    const targetId = parts.slice(2).join(":");
    setRouteDirection("forward");
    if (destination === "rental" && targetId) {
      setRentalTarget(targetId);
    } else if (destination === "trip" && targetId) {
      setActiveTripsActionRequest({ tripId: targetId, type: "hub" });
      setActiveTripsOpen(true);
    } else if (destination === "fleet" && targetId) {
      setActiveFleetId(targetId);
    } else if (destination === "company" && targetId) {
      // A shared company profile link or QR code.
      setCompanyReturnRentalId("");
      setActiveCompanyId(targetId);
    } else if (destination === "bookings" || destination === "trips") {
      setActiveTripsActionRequest(null);
      setActiveTripsOpen(true);
    } else if ((destination === "operator-request" || destination === "operator-trip") && targetId) {
      openOperatorTrip(targetId, { request: destination === "operator-request" });
    } else if (destination === "operator-requests") {
      openOperatorTrip();
    } else if (destination === "book") {
      kaiTripBookingRef.current?.({ kind: "open" });
    } else if (destination === "operator-dashboard" && operatorAccount) {
      openOperatorDashboard("dashboard");
    } else if (destination === "operator-dashboard") {
      // Just registered (e.g. in the background): load the new account first.
      getOperatorAccount()
        .then((account) => {
          if (!account) return;
          setOperatorAccount(account);
          openOperatorDashboard("dashboard");
        })
        .catch(() => {});
    } else if (destination === "company-dashboard" && companyAccount && !companyAccount.access?.canViewCompanyHq && operatorAccount) {
      // A basic company operator has no Fleet HQ: their operator dashboard.
      openOperatorDashboard("dashboard");
    } else if (destination === "company-dashboard" && companyAccount && !companyAccount.access?.canViewCompanyHq) {
      // No Fleet HQ and no operator account loaded yet: their own surface.
      openOwnSurface("operator");
    } else if (destination === "company-dashboard" && companyAccount && (!targetId || companyAccount.id === targetId)) {
      setCompanyWorkspaceInitialTab("Overview");
      setCompanyWorkspaceOpen(true);
    } else if (destination === "company-dashboard") {
      // A specific (just registered) company, or none loaded yet.
      const openCompany = (account) => {
        setCompanyAccount(account);
        if (!account.access?.canViewCompanyHq) return;
        setCompanyWorkspaceInitialTab("Overview");
        setCompanyWorkspaceOpen(true);
      };
      const known = targetId ? companyAccounts.find((company) => company.id === targetId) : null;
      if (known) {
        openCompany(known);
      } else {
        getTransportCompanyAccounts()
          .then((accounts) => {
            setCompanyAccounts(accounts);
            const found = (targetId && accounts.find((company) => company.id === targetId)) || accounts[0];
            if (found) openCompany(found);
          })
          .catch(() => {});
      }
    } else if (destination === "register-solo" || destination === "register-company") {
      // "Review" after a registration could not be finished; opened once the
      // account type is known (UrRide may only just have opened).
      setRegistrationReviewRequest(destination);
    } else if (destination === "nearby-area") {
      openNearbyAreaRoute();
    } else if (destination === "home") {
      setActiveTripsOpen(false);
    } else {
      setNotificationOpenRequest((value) => value + 1);
    }
    onNavigationRequestHandled?.(null);
    // Account state is read at the moment a request arrives; re-running on
    // account changes would replay an already handled request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigationRequest, onNavigationRequestHandled]);

  const [registrationReviewRequest, setRegistrationReviewRequest] = useState("");
  useEffect(() => {
    if (!registrationReviewRequest || accountTypeLoading) return;
    setRegistrationReviewRequest("");
    if (registrationReviewRequest === "register-solo") openSoloRegistration("background-review");
    else openCompanyRegistration("background-review", "full");
    // Runs when a request arrives or the account type finishes loading.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registrationReviewRequest, accountTypeLoading]);

  // An operator registration that finished after the user left its screen:
  // the header and dashboard switch to the new account straight away.
  // (Companies arrive through subscribeTransportCompanyUpdates.)
  useEffect(() => subscribeRegistrationTasks((task, change) => {
    if (change !== "settled" || task.handledBy !== "background" || task.status !== "succeeded") return;
    if (task.kind === REGISTRATION_KINDS.URRIDE_SOLO && task.result) setOperatorAccount(task.result);
  }), []);

  useEffect(() => {
    const openRental = (event) => {
      if (event.detail?.rentalId) {
        setRentalReturnCompanyId("");
        setRentalTarget(event.detail.rentalId);
      }
    };
    window.addEventListener("kunthai-open-rental", openRental);
    return () => window.removeEventListener("kunthai-open-rental", openRental);
  }, []);

  useEffect(() => {
    onActivityChange?.(
      registrationOpen ||
        Boolean(rentalTarget) ||
        Boolean(activeCompanyId) ||
        companyWorkspaceOpen ||
        companyOperatorDashboardOpen ||
        operatorDashboardOpen ||
        fleetEditOpen ||
        Boolean(fleetSelection) ||
        Boolean(activeFleetId) ||
        activeTripsOpen ||
        registrationAreaPreviewOpen ||
        nearbyAreaOpen ||
        savedOperatorsOpen ||
        Boolean(verificationFleet) ||
        Boolean(bookingTarget) ||
        headerActivityOpen ||
        Boolean(documentReuseInvite) ||
        Boolean(operatorInviteDocumentsInvite),
    );

    return () => onActivityChange?.(false);
  }, [
    rentalTarget,
    activeCompanyId,
    activeFleetId,
    activeTripsOpen,
    bookingTarget,
    companyWorkspaceOpen,
    companyOperatorDashboardOpen,
    documentReuseInvite,
    fleetEditOpen,
    fleetSelection,
    headerActivityOpen,
    nearbyAreaOpen,
    onActivityChange,
    operatorInviteDocumentsInvite,
    operatorDashboardOpen,
    registrationOpen,
    registrationAreaPreviewOpen,
    savedOperatorsOpen,
    verificationFleet,
  ]);

  function openOperatorProfileFromArea({ fleetId, companyId } = {}) {
    if (!fleetId && !companyId) return;
    // Guests stay on the map: operator and company profiles need an account.
    if (guardGuestAction("view", fleetId ? "operator profile" : "company profile")) return;
    setRouteDirection("forward");
    setNearbyAreaOpen(false);
    setProfileReturnToArea(true);
    setFleetReturnCompanyId("");
    setCompanyReturnRentalId("");
    if (fleetId) setActiveFleetId(fleetId);
    else setActiveCompanyId(companyId);
  }

  function returnToAreaFromProfile() {
    setProfileReturnToArea(false);
    setNearbyAreaOpen(true);
  }

  // Every other way into an operator or company profile (links, search,
  // bookings, saved operators) is closed to guests too: the gate card shows
  // and the profile never opens.
  useEffect(() => {
    if (!activeCompanyId && !activeFleetId) return;
    if (!guardGuestAction("view", activeFleetId ? "operator profile" : "company profile")) return;
    setActiveCompanyId("");
    setActiveFleetId(null);
    setFleetReturnCompanyId("");
    setCompanyReturnRentalId("");
    if (profileReturnToArea) returnToAreaFromProfile();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCompanyId, activeFleetId]);

  // Leaving the profile any other way (booking, another tab) forgets the return.
  useEffect(() => {
    if (profileReturnToArea && !activeFleetId && !activeCompanyId && !nearbyAreaOpen) setProfileReturnToArea(false);
  }, [activeCompanyId, activeFleetId, nearbyAreaOpen, profileReturnToArea]);

  // A map opened from UrMall leaves UrMall's screens open underneath, so Back
  // returns to them. Left any other way (a booking, active trips, an
  // operator's profile), those screens must close, or they would float over
  // UrRide: App closes them on this event.
  const nearbyAreaReturningRef = useRef(false);
  const nearbyAreaWasOpenRef = useRef(false);
  useEffect(() => {
    const wasOpen = nearbyAreaWasOpenRef.current;
    nearbyAreaWasOpenRef.current = nearbyAreaOpen;
    if (!wasOpen || nearbyAreaOpen) return;
    const returning = nearbyAreaReturningRef.current;
    nearbyAreaReturningRef.current = false;
    if (returning) return;
    if (String(nearbyAreaRequest?.returnTo || "").startsWith("marketplace-")) {
      window.dispatchEvent(new CustomEvent("kuntai-marketplace-reset"));
    }
  }, [nearbyAreaOpen, nearbyAreaRequest]);

  function closeNearbyAreaView() {
    const returnToBooking = nearbyAreaRequest?.returnTo === "booking" && nearbyAreaRequest?.bookingTarget;
    const returnToExplore = String(nearbyAreaRequest?.returnTo || "").startsWith("explore-");
    const returnToMarketplace = String(nearbyAreaRequest?.returnTo || "").startsWith("marketplace-");
    const returnToActiveTrips = nearbyAreaRequest?.returnTo === "active-trips";
    nearbyAreaReturningRef.current = true;
    setRouteDirection("backward");
    setNearbyAreaOpen(false);
    if (returnToBooking) setBookingTarget(nearbyAreaRequest.bookingTarget);
    if (returnToActiveTrips) {
      setActiveTripsActionRequest(nearbyAreaRequest?.tripAction || null);
      setActiveTripsOpen(true);
    }
    setNearbyAreaRequest(null);
    if (returnToExplore) {
      window.dispatchEvent(new CustomEvent("kuntai-return-main-page", { detail: { page: "explore" } }));
    } else if (returnToMarketplace) {
      window.dispatchEvent(new CustomEvent("kuntai-return-main-page", { detail: { page: "marketplace" } }));
    }
  }

  async function acceptNearbyAreaLocation(location) {
    const request = nearbyAreaRequest;
    const returnToExplore = String(request?.returnTo || "").startsWith("explore-");
    const returnToMarketplace = String(request?.returnTo || "").startsWith("marketplace-");
    try {
      if (typeof request?.onLocationPicked === "function") {
        await request.onLocationPicked(location);
      }
    } finally {
      nearbyAreaReturningRef.current = true;
      setRouteDirection("backward");
      setNearbyAreaOpen(false);
      setNearbyAreaRequest(null);
      if (returnToExplore) {
        window.dispatchEvent(new CustomEvent("kuntai-return-main-page", { detail: { page: "explore" } }));
      } else if (returnToMarketplace) {
        window.dispatchEvent(new CustomEvent("kuntai-return-main-page", { detail: { page: "marketplace" } }));
      }
    }
  }

  function getNearbyAreaBackLabel() {
    if (nearbyAreaRequest?.returnTo === "booking") return t("urride.transport.back.bookingForm");
    if (nearbyAreaRequest?.returnTo === "active-trips") return t("urride.transport.back.activeTrips");
    if (nearbyAreaRequest?.returnTo === "explore-messages") return t("urride.transport.back.messages");
    if (nearbyAreaRequest?.returnTo === "marketplace-seller") return t("urride.transport.back.sellerProfile");
    if (nearbyAreaRequest?.returnTo === "marketplace-seller-orders") return t("urride.transport.back.sellerOrders");
    return t("urride.transport.back.transport");
  }

  function renderWithAreaView(content) {
    const areaViewLayer = nearbyAreaMounted && typeof document !== "undefined"
      ? createPortal(
          <div
            key="persistent-area-view"
            aria-hidden={!nearbyAreaOpen}
            inert={nearbyAreaOpen ? undefined : "true"}
            className={`fixed inset-0 z-[1400] overflow-hidden bg-slate-950 ${nearbyAreaOpen ? "block" : "hidden"}`}
          >
            <NearbyAreaScreen
              active={Boolean(active && nearbyAreaOpen)}
              onBack={closeNearbyAreaView}
              initialDestination={nearbyAreaRequest?.destination}
              autoRoute={Boolean(nearbyAreaRequest?.autoRoute)}
              mode={nearbyAreaRequest?.mode || "standard"}
              pickerStart={nearbyAreaRequest?.pickerStart || "current"}
              pickerLabels={nearbyAreaRequest?.pickerLabels || null}
              initialEmergencyRequest={nearbyAreaRequest?.emergency || null}
              onLocationPicked={acceptNearbyAreaLocation}
              instantPick={Boolean(nearbyAreaRequest?.instantPick)}
              backLabel={getNearbyAreaBackLabel()}
              onOpenOperatorProfile={openOperatorProfileFromArea}
            />
          </div>,
          document.body,
        )
      : null;

    return renderOnStage(content, areaViewLayer);
  }

  // What is open, in the order the screens below are drawn (transportScreens.js).
  const guest = isGuestMode();
  const screens = {
    rentalId: rentalTarget,
    rentalReturnCompanyId,
    areaPreview: registrationAreaPreviewOpen,
    inviteDocuments: Boolean(operatorInviteDocumentsInvite),
    registration: registrationOpen,
    registrationType,
    registrationSource,
    companyOperatorDashboard: Boolean(companyOperatorDashboardOpen && companyOperatorAccount),
    companyWorkspace: Boolean(companyWorkspaceOpen && !companyHqDenied),
    fleetEdit: Boolean(fleetEditOpen && operatorAccount),
    operatorDashboard: Boolean(operatorDashboardOpen && operatorAccount),
    companyId: guest ? "" : activeCompanyId,
    companyReturnRentalId,
    fleetId: guest ? "" : activeFleetId,
    fleetReturnCompanyId,
    trips: activeTripsOpen,
    savedOperators: savedOperatorsOpen,
    fleetList: fleetSelection ? [fleetSelection.mode, fleetSelection.fleetType, fleetSelection.label].filter(Boolean).join(":") || "all" : "",
    opening: pendingOwnSurface,
  };
  const screenKey = transportScreenKey(screens);

  // Every screen stands on the same stage, so the one that was left can be
  // seen behind the one that leaves.
  function renderOnStage(content, layer = null) {
    return (
      <>
        <ScreenStage
          ref={stageRef}
          screenKey={screenKey}
          behindKey={screenBehind(screens)}
          // A registration that just finished grows into its dashboard.
          entrance={registrationReveal ? "" : routeDirection}
          home={screenKey === "home"}
        >
          {content}
        </ScreenStage>
        {layer}
      </>
    );
  }

  if (rentalTarget) {
    return renderOnStage(
      <RentalDetailsScreen
        key={rentalTarget}
        rentalId={rentalTarget}
        onBack={() => leaveScreen(() => {
          setRentalTarget("");
          if (rentalReturnCompanyId) {
            setActiveCompanyId(rentalReturnCompanyId);
            setRentalReturnCompanyId("");
          }
        })}
        onOpenCompany={(companyId) => {
          setRouteDirection("forward");
          setCompanyReturnRentalId(rentalTarget);
          setRentalTarget("");
          setActiveCompanyId(companyId);
        }}
      />
    );
  }

  const registrationOneKmPreview = (
    <NearbyAreaScreen
      onBack={closeRegistrationOneKmPreview}
      onDone={closeRegistrationOneKmPreview}
      mode="oneKmPreview"
      backLabel={t("urride.transport.back.priceForm")}
    />
  );

  // The 1 km preview opens over the registration form, which stays mounted
  // underneath: the chosen fleet type, the open cards and the typed prices
  // are exactly as they were when the person comes back.
  // The wrapper is always rendered (same tree whether the preview is open or
  // not), so React never remounts the form.
  function withRegistrationOneKmPreview(form) {
    return (
      <>
        <div
          aria-hidden={registrationAreaPreviewOpen ? "true" : undefined}
          inert={registrationAreaPreviewOpen ? "true" : undefined}
          className="contents"
        >
          {form}
        </div>
        {registrationAreaPreviewOpen ? (
          // Rendered at the top of the page: inside the sliding registration
          // panel, a fixed full-screen layer is placed against that panel.
          <AppPortal>
            <div className={`${navMotionClass.push} kt-mobile-viewport fixed inset-0 z-[1300] overflow-hidden bg-white`}>
              {registrationOneKmPreview}
            </div>
          </AppPortal>
        ) : null}
      </>
    );
  }

  if (registrationAreaPreviewOpen && !(registrationOpen && registrationType)) {
    return renderWithAreaView(
      <div className="kt-mobile-viewport">
        {registrationOneKmPreview}
      </div>
    );
  }

  if (operatorInviteDocumentsInvite) {
    return renderWithAreaView(
      <div className="kt-mobile-viewport">
        <OperatorInviteDocumentsScreen
          invite={operatorInviteDocumentsInvite}
          onFile={operatorDocsOnFile}
          onBack={() => leaveScreen(() => setOperatorInviteDocumentsInvite(null))}
          // Someone joining as a new operator gives their documents now.
          onSkip={operatorInviteDocumentsInvite.joining ? undefined : skipOperatorInviteDocuments}
          onSubmit={submitOperatorInviteDocuments}
        />
      </div>
    );
  }

  if (registrationOpen) {
    if (!registrationType) {
      return renderWithAreaView(
        <div className="kt-mobile-viewport">
          <TransportRegistrationTypeScreen
            checking={ownSurfaceRechecking}
            onBack={() => leaveScreen(() => {
              ownSurfaceRecheckRef.current += 1;
              setOwnSurfaceRechecking(false);
              setRegistrationOpen(false);
              setRegistrationType(null);
              setRegistrationSource(null);
            })}
            returning={registrationChosen}
            onSelect={(type) => {
              ownSurfaceRecheckRef.current += 1;
              setOwnSurfaceRechecking(false);
              setRegistrationChosen(true);
              if (type === "company") {
                openCompanyRegistration("transport-chooser");
                return;
              }

              openSoloRegistration("transport-chooser");
            }}
          />
        </div>
      );
    }

    if (registrationType === "company") {
      return renderWithAreaView(withRegistrationOneKmPreview(
        <div className="kt-mobile-viewport">
          <CompanyRegistrationScreen
            // A new registration never edits a company this person only works
            // for: only its owner (or a manager adding vehicles) gets it here.
            existingCompany={companyRegistrationMode === "full" && companyAccount && !companyAccount.access?.isOwner ? null : companyAccount}
            focusFleetId={companyRegistrationFleetId}
            mode={companyRegistrationMode}
            onBack={() => leaveScreen(closeRegistrationFlow)}
            onCancelRegistration={restartRegistrationFlow}
            onSaved={setCompanyAccount}
            onSaveExit={() => leaveScreen(exitRegistrationFlow)}
            onViewOneKmPreview={openRegistrationOneKmPreview}
            onComplete={(account, origin, result) => {
              const completedMode = companyRegistrationMode;
              setCompanyAccount(account);
              setRegistrationOpen(false);
              setRegistrationType(null);
              setCompanyRegistrationMode("full");
              setRegistrationSource(null);
              setRouteDirection("forward");
              setRegistrationReveal({ target: "company", origin: origin || { x: "50%", y: "70%" } });
              setCompanyWorkspaceInitialTab(completedMode === "addRental" || result?.actionMode === "add_rental" ? "Rentals" : "Overview");
              setCompanyWorkspaceOpen(true);
            }}
          />
        </div>
      ));
    }

    return renderWithAreaView(withRegistrationOneKmPreview(
      <div className="kt-mobile-viewport">
        <FleetRegistrationDrawer
          // Accepting a company invite finishes on this screen (the invite
          // is updated afterwards), so that save cannot move to the background.
          backgroundAllowed={registrationSource !== "company-invite"}
          onClose={() => leaveScreen(closeRegistrationFlow)}
          onCancelRegistration={registrationSource === "company-invite" ? undefined : restartRegistrationFlow}
          onSaveExit={() => leaveScreen(exitRegistrationFlow)}
          onViewOneKmPreview={openRegistrationOneKmPreview}
          onComplete={finishOperatorRegistration}
        />
      </div>
    ));
  }

  if (companyOperatorDashboardOpen && companyOperatorAccount) {
    return renderWithAreaView(
      <div className="kt-mobile-screen overflow-hidden">
        <OperatorDashboardScreen
          account={companyOperatorAccount}
          companyAccount={companyAccount}
          companyAccounts={companyAccounts}
          companyOperationBadgeCount={companyOperationBadgeCount}
          companyLoading={companyLoading}
          initialView="dashboard"
          readOnly
          readOnlyReason={t("urride.transport.readOnlyReason")}
          onBack={() => leaveScreen(() => {
            setCompanyOperatorDashboardOpen(false);
            setCompanyWorkspaceOpen(true);
          })}
          onAccountUpdate={setCompanyOperatorAccount}
          onLocateArea={openNearbyAreaRoute}
          onOpenCompany={() => {
            setRouteDirection("backward");
            setCompanyOperatorDashboardOpen(false);
            setCompanyWorkspaceOpen(true);
          }}
          onSwitchCompany={async (company) => {
            await setActiveTransportCompanyId(company.id);
            setCompanyAccount(company);
            setCompanyWorkspaceStatus(t("urride.transport.status.switchedTo", { company: company.companyName }));
          }}
        />
      </div>
    );
  }

  if (companyWorkspaceOpen && !companyHqDenied) {
    return renderWithAreaView(
      <div
        className={`${registrationRevealClass("company")} kt-mobile-viewport`}
        style={registrationRevealStyle("company")}
      >
        <CompanyWorkspaceScreen
          key={companyAccount?.id || "no-company"}
          company={companyAccount}
          initialTab={companyWorkspaceInitialTab}
          operatorAccount={operatorAccount}
          statusMessage={companyWorkspaceStatus}
          onCompanyUpdate={setCompanyAccount}
          onLocateArea={openNearbyAreaRoute}
          onOperatorAccountUpdate={setOperatorAccount}
          onCompanyLeft={async () => {
            setRouteDirection("backward");
            const remaining = await getTransportCompanyAccounts().catch(() => []);
            setCompanyAccounts(remaining);
            if (remaining.length) {
              await setActiveTransportCompanyId(remaining[0].id);
              setCompanyAccount(remaining[0]);
            } else {
              setCompanyAccount(null);
            }
            setCompanyWorkspaceOpen(false);
          }}
          onBack={() => leaveScreen(() => setCompanyWorkspaceOpen(false))}
          onOpenOperatorDashboard={openCompanyOperatorDashboard}
          onAddFleet={() => openCompanyRegistration("company-workspace", "addFleet")}
          onAddRentalFleet={() => openCompanyRegistration("company-workspace", "addRental")}
          onEditCompany={() => openCompanyRegistration("company-workspace", "full")}
          onEditFleetDetails={(fleet) => {
            setCompanyRegistrationFleetId(fleet.id);
            openCompanyRegistration("company-workspace", "editFleet");
          }}
          onRegisterCompany={() => openCompanyRegistration("company-workspace", "addOperator")}
        />
      </div>
    );
  }

  if (fleetEditOpen && operatorAccount) {
    return renderWithAreaView(
      <div className="kt-mobile-viewport">
        <FleetEditDrawer
          account={operatorAccount}
          // A save returns the fleet itself; keep the account's work-mode
          // details so the Solo/Company switch stays available.
          onSaved={(updated) => setOperatorAccount((current) => ({
            ...current,
            ...updated,
            workMode: current?.workMode || updated?.workMode,
            hasSoloFleet: true,
            hasCompanyFleet: current?.hasCompanyFleet ?? updated?.hasCompanyFleet,
            companyFleetId: current?.companyFleetId ?? updated?.companyFleetId,
          }))}
          onBack={() => leaveScreen(() => {
            setFleetEditOpen(false);
            setOperatorDashboardOpen(true);
          })}
        />
      </div>
    );
  }

  if (operatorDashboardOpen && operatorAccount) {
    return renderWithAreaView(
      <div
        className={`${registrationRevealClass("operator")} kt-mobile-screen overflow-hidden`}
        style={registrationRevealStyle("operator")}
      >
        <OperatorDashboardScreen
          account={operatorAccount}
          companyAccount={companyAccount}
          companyAccounts={companyAccounts}
          companyOperationBadgeCount={companyOperationBadgeCount}
          companyLoading={companyLoading}
          initialView={operatorDashboardView}
          focusRequest={operatorFocusRequest}
          onBack={closeOperatorDashboard}
          onAccountUpdate={setOperatorAccount}
          onLocateArea={openNearbyAreaRoute}
          onOpenCompany={companyAccount?.access?.canViewCompanyHq ? () => {
            setRouteDirection("forward");
            setCompanyWorkspaceInitialTab("Overview");
            setCompanyWorkspaceOpen(true);
          } : undefined}
          onSwitchCompany={async (company) => {
            await setActiveTransportCompanyId(company.id);
            setCompanyAccount(company);
            setCompanyOperationBadgeCount(0);
            showToast("Transport group switched", "success");
          }}
          onLeaveCompany={async (company) => {
            await leaveTransportCompany(company);
            const remaining = await getTransportCompanyAccounts().catch(() => []);
            setCompanyAccounts(remaining);
            if (remaining.length) {
              await setActiveTransportCompanyId(remaining[0].id);
              setCompanyAccount(remaining[0]);
            } else {
              setCompanyAccount(null);
            }
            setCompanyOperationBadgeCount(0);
            // undefined: the account could not be read, so keep what is shown.
            const nextAccount = await getOperatorAccount().catch(() => undefined);
            if (nextAccount) {
              setOperatorAccount(nextAccount);
            } else if (nextAccount === null) {
              // They drove only for that company: nothing is left to operate,
              // so they are back on UrRide as a passenger.
              stopOperatorLiveLocation();
              setOperatorAccount(null);
              setOperatorDashboardOpen(false);
                        setRouteDirection("backward");
            }
            showToast(t("urrideDeleteCompany.leaveDone"), "success");
          }}
          onRegisterCompany={() => openCompanyRegistration("operator-dashboard")}
          switching={operatorSwitching}
          onSwitchWorkMode={async (mode, companyId = "") => {
            if (operatorSwitching) return;
            // Remembered on this device (company included) until they switch again.
            writeOperatorWorkMode(userId, mode, companyId);
            // Show the switch at once (skeleton over the old dashboard) instead
            // of leaving the previous dashboard on screen while it reloads.
            setOperatorSwitching({ mode, companyId });
            try {
              const nextAccount = await getOperatorAccount();
              if (nextAccount) setOperatorAccount(nextAccount);
              showToast(mode === "company" ? t("urride.opDash.switchedCompany") : t("urride.opDash.switchedSolo"), "success");
            } catch (error) {
              showToast(shortErrorToast(error, t("urride.transport.switchFailed")), "warning", { title: t("urride.transport.switchTitle") });
            } finally {
              setOperatorSwitching(null);
            }
          }}
          onStartSoloFleet={() => {
            setOperatorDashboardOpen(false);
            openSoloRegistration("operator-dashboard");
          }}
          onEditRegistration={() => {
            setRouteDirection("forward");
            setOperatorDashboardOpen(false);
            setFleetEditOpen(true);
          }}
        />
      </div>
    );
  }

  if (activeCompanyId && !guest) {
    return renderWithAreaView(
      <div className="kt-mobile-viewport">
        <PublicCompanyProfileScreen
          companyId={activeCompanyId}
          onBack={() => {
            // The map covers everything at once.
            if (!companyReturnRentalId && profileReturnToArea && !activeFleetId) {
              setRouteDirection("backward");
              setActiveCompanyId("");
              returnToAreaFromProfile();
              return;
            }
            leaveScreen(() => {
              setActiveCompanyId("");
              if (companyReturnRentalId) {
                setRentalTarget(companyReturnRentalId);
                setCompanyReturnRentalId("");
              }
            });
          }}
          onViewFleet={(fleetId, companyId) => {
            if (!fleetId) return;
            setRouteDirection("forward");
            setFleetReturnCompanyId(companyId || activeCompanyId);
            setActiveCompanyId("");
            setActiveFleetId(fleetId);
          }}
          onViewRental={(rentalId, companyId) => {
            setRouteDirection("forward");
            setRentalReturnCompanyId(companyId || activeCompanyId);
            setActiveCompanyId("");
            setRentalTarget(rentalId);
          }}
        />
      </div>
    );
  }

  if (activeFleetId && !guest) {
    return renderWithAreaView(
      <div className="kt-mobile-viewport">
        <FleetProfileScreen
          fleetId={activeFleetId}
          service={chosenService}
          onBack={() => {
            // The map covers everything at once.
            if (!fleetReturnCompanyId && profileReturnToArea) {
              setRouteDirection("backward");
              setActiveFleetId(null);
              returnToAreaFromProfile();
              return;
            }
            leaveScreen(() => {
              setActiveFleetId(null);
              if (fleetReturnCompanyId) {
                setActiveCompanyId(fleetReturnCompanyId);
                setFleetReturnCompanyId("");
              }
            });
          }}
          onOpenCompany={(companyId) => {
            setRouteDirection("forward");
            setCompanyReturnRentalId("");
            setActiveCompanyId(companyId);
          }}
          onShowVerification={setVerificationFleet}
          onOpenBooking={openBookingTarget}
          onLocateArea={openNearbyAreaRoute}
        />
        <VerificationDetailsModal
          status={verificationFleet?.verificationStatus}
          operatorName={verificationFleet?.fleetName}
          onClose={() => setVerificationFleet(null)}
          onViewProfile={handleViewVerificationProfile}
          onContinue={handleContinueWithVerification}
          onChooseVerified={handleChooseVerifiedOperators}
          onBookOperator={handleBookVerificationFleet}
          onReportConcern={handleReportVerificationConcern}
        />
        {renderBookingDrawer()}
      </div>
    );
  }

  if (activeTripsOpen) {
    return renderWithAreaView(
      <div className="kt-mobile-viewport">
        <ActiveTripsScreen
          initialActionRequest={activeTripsActionRequest}
          onFindAnotherOperator={(draft) => {
            // The trip was cancelled; a new open booking opens with its
            // pickup, drop-off and contact already filled in.
            setActiveTripsOpen(false);
            setBookingTarget(null);
            setOpenBookingDraft(draft || null);
            setOpenBookingOpen(true);
          }}
          onOpenEmergencyArea={(trip) => {
            openNearbyAreaRoute(null, {
              returnTo: "active-trips",
              emergency: {
                open: true,
                source: "active-trip-actions",
                tripId: trip.id,
                tripTitle: trip.title,
              },
            });
          }}
          onOpenParcelMap={(trip, position) => {
            if (!position) return;
            openNearbyAreaRoute(
              {
                id: `parcel-${trip.id}-${position.at || "live"}`,
                type: "parcel-tracking",
                name: t("urrideParcel.yourParcel"),
                category: "Parcel",
                address: trip.destination,
                distance: t("urrideParcel.trackParcel"),
                status: "verified",
                description: t("urrideParcel.onTheWay", { operator: trip.fleet?.operatorName || trip.fleet?.fleetName || "" }),
                lat: position.lat,
                lng: position.lng,
              },
              // Back from the map lands on Track parcel again.
              { autoRoute: false, returnTo: "active-trips", tripAction: { tripId: trip.id, type: "track" } },
            );
          }}
          onBack={() => leaveScreen(() => {
            setActiveTripsOpen(false);
            setActiveTripsActionRequest(null);
          })}
          onViewFleet={(fleetId) => {
            setRouteDirection("forward");
            setActiveFleetId(fleetId);
          }}
          onShowVerification={setVerificationFleet}
        />
        <VerificationDetailsModal
          status={verificationFleet?.verificationStatus}
          operatorName={verificationFleet?.fleetName}
          onClose={() => setVerificationFleet(null)}
          onViewProfile={handleViewVerificationProfile}
          onContinue={handleContinueWithVerification}
          onChooseVerified={handleChooseVerifiedOperators}
          onBookOperator={handleBookVerificationFleet}
          onReportConcern={handleReportVerificationConcern}
        />
        {renderBookingDrawer()}
      </div>
    );
  }

  if (savedOperatorsOpen) {
    return renderWithAreaView(
      <div className="kt-mobile-viewport">
        <SavedOperatorsScreen
          onBack={() => leaveScreen(() => setSavedOperatorsOpen(false))}
          onViewFleet={(fleetId) => {
            setRouteDirection("forward");
            setActiveFleetId(fleetId);
          }}
          onShowVerification={setVerificationFleet}
          onOpenBooking={openBookingTarget}
        />
        <VerificationDetailsModal
          status={verificationFleet?.verificationStatus}
          operatorName={verificationFleet?.fleetName}
          onClose={() => setVerificationFleet(null)}
          onViewProfile={handleViewVerificationProfile}
          onContinue={handleContinueWithVerification}
          onChooseVerified={handleChooseVerifiedOperators}
          onBookOperator={handleBookVerificationFleet}
          onReportConcern={handleReportVerificationConcern}
        />
        {renderBookingDrawer()}
      </div>
    );
  }

  if (fleetSelection) {
    return renderWithAreaView(
      <div className="kt-mobile-viewport">
        <FleetListScreen
          selection={fleetSelection}
          onBack={() => leaveScreen(() => setFleetSelection(null))}
          onViewFleet={(fleetId) => {
            setRouteDirection("forward");
            setActiveFleetId(fleetId);
          }}
          onViewCompany={(companyId) => {
            setRouteDirection("forward");
            setActiveCompanyId(companyId);
          }}
          onShowVerification={setVerificationFleet}
          onOpenBooking={openBookingTarget}
        />
        <VerificationDetailsModal
          status={verificationFleet?.verificationStatus}
          operatorName={verificationFleet?.fleetName}
          onClose={() => setVerificationFleet(null)}
          onViewProfile={handleViewVerificationProfile}
          onContinue={handleContinueWithVerification}
          onChooseVerified={handleChooseVerifiedOperators}
          onBookOperator={handleBookVerificationFleet}
          onReportConcern={handleReportVerificationConcern}
        />
        {renderBookingDrawer()}
      </div>
    );
  }

  // Where the Open booking button sits: in the header's registration slot for
  // a Personal account without fleets or companies; otherwise in the middle of
  // the dashboard cards. Nothing is shown until the accounts are known.
  // A tap on "My fleet" / "Fleet HQ" before the accounts have loaded opens
  // this screen at once (like UrMall's seller entrance) and becomes the
  // dashboard as soon as the account is known.
  // Only for someone who has an account here (the header offered it from the
  // last visit). A recheck before registration keeps the current screen.
  if (pendingOwnSurface) {
    return renderWithAreaView(
      <div>
        <OwnSurfaceOpeningSkeleton
          kind={pendingOwnSurface || "operator"}
          onBack={() => leaveScreen(() => {
            setPendingOwnSurface("");
            ownSurfaceRecheckRef.current += 1;
            setOwnSurfaceRechecking(false);
          })}
        />
      </div>,
    );
  }

  const hasTransportCompany = Boolean(companyAccount?.id || companyAccount?.companyName || companyAccount?.companyCode);
  const transportAccountsLoading = operatorLoading || companyLoading || accountTypeLoading;
  const accountHint = operatorLoading || companyLoading ? readAccountHint(userId) : null;
  const openBookingInHeader = !transportAccountsLoading && !canRegister && !operatorAccount && !hasTransportCompany;
  const openBookingInBody = !transportAccountsLoading && !openBookingInHeader;

  return renderWithAreaView(
    <div className="kt-mobile-viewport bg-gray-50 relative">
      <Header
        active={active}
        accountTypeLoading={accountTypeLoading}
        accountHint={accountHint}
        openBookingInHeader={openBookingInHeader}
        onOpenBooking={openOpenBooking}
        companyAccount={companyAccount}
        companyLoading={companyLoading}
        operatorAccount={operatorAccount}
        operatorLoading={operatorLoading}
        onNotificationCountChange={onNotificationCountChange}
        notificationOpenRequest={notificationOpenRequest}
        onActivityChange={setHeaderActivityOpen}
        onViewCompany={(companyId) => {
          setRouteDirection("forward");
          setCompanyReturnRentalId("");
          setActiveCompanyId(companyId);
        }}
        onViewFleet={setActiveFleetId}
        onViewTrip={(tripId) => {
          setRouteDirection("forward");
          setActiveTripsActionRequest(tripId ? { tripId, type: "hub" } : null);
          setActiveTripsOpen(true);
        }}
        onOpenEmergencyArea={(searchType = "") => {
          openNearbyAreaRoute(null, {
            emergency: {
              open: !searchType,
              source: "passenger-safety-menu",
              searchType,
            },
          });
        }}
        onRegisterFleet={openOwnSurface}
      />
      {operatorAccount?.fleetId ? (
        <OperatorHomeRequests
          account={operatorAccount}
          readOnly={operatorAccount.workMode === "company" && companyAccount?.access?.serviceStatus === "suspended"}
          onOpenRequests={(tripId) => {
            if (tripId) openOperatorTrip(tripId);
            else openOperatorDashboard("waiting");
          }}
        />
      ) : null}
      <PassengerLiveTripHeaderCard
        onOpenTrips={(request) => {
          setActiveTripsActionRequest(request || null);
          setRouteDirection("forward");
          setActiveTripsOpen(true);
        }}
      />
      <MyParcelCards
        onSeeRider={(parcel, position) => {
          openNearbyAreaRoute(
            {
              id: `parcel-${parcel.tripId}-${position.at || "live"}`,
              type: "parcel-tracking",
              name: t("urrideParcel.rider"),
              category: "Parcel",
              address: parcel.place,
              distance: t("urrideParcel.trackParcel"),
              status: "verified",
              description: parcel.riderName,
              lat: position.lat,
              lng: position.lng,
            },
            { autoRoute: false },
          );
        }}
      />
      <CompanyOperatorInvitePanel
        invites={operatorCompanyInvites}
        operatorHasDocuments={hasSubmittedOperatorDocuments(operatorAccount) || operatorDocsOnFile.licenceOnFile}
        loading={operatorInviteLoading}
        status={operatorInviteStatus}
        onAccept={acceptOperatorCompanyInvite}
        onCompleteRegistration={completeRegistrationForInvite}
        onDone={dismissCompletedOperatorInvite}
        onReject={rejectOperatorCompanyInvite}
      />
      <Body
        userId={userId}
        showOpenBooking={openBookingInBody}
        onOpenOpenBooking={openOpenBooking}
        onSelectFleetType={(mode, fleetType, label) => {
          setRouteDirection("forward");
          setFleetSelection({ mode, fleetType, label, includeOffline: true });
        }}
        onOpenTopRated={() => {
          setRouteDirection("forward");
          setFleetSelection({ mode: "topRated", fleetType: null, label: t("urride.transport.topRatedFleets"), includeOffline: false });
        }}
        onOpenNearbyArea={() => {
          openNearbyAreaRoute();
        }}
        onOpenActiveTrips={() => {
          setActiveTripsActionRequest(null);
          setRouteDirection("forward");
          setActiveTripsOpen(true);
        }}
        onOpenSavedOperators={() => {
          setRouteDirection("forward");
          setSavedOperatorsOpen(true);
        }}
        onViewFleet={(fleetId) => {
          setRouteDirection("forward");
          setActiveFleetId(fleetId);
        }}
        onViewCompany={(companyId) => {
          setRouteDirection("forward");
          setCompanyReturnRentalId("");
          setActiveCompanyId(companyId);
        }}
        onOpenBooking={openBookingTarget}
        onLocateArea={openNearbyAreaRoute}
        onReportConcern={handleReportVerificationConcern}
      />
      <DocumentReuseDecisionModal
        invite={documentReuseInvite}
        onClose={() => setDocumentReuseInvite(null)}
        onContinue={continueWithExistingOperatorDocuments}
        onDeny={() => rejectOperatorCompanyInvite(documentReuseInvite)}
      />
      {companyAccessDecision ? (
        <CompanyOperatorAccessModal
          key={companyAccessDecision.invite.id || companyAccessDecision.invite.requestId}
          invite={companyAccessDecision.invite}
          quote={companyAccessDecision.quote}
          existingOperator={Boolean(operatorAccount?.id || operatorDocsOnFile.operatorId)}
          onClose={() => setCompanyAccessDecision(null)}
          onConfirm={(invite) => acceptOperatorCompanyInvite(invite, true)}
        />
      ) : null}
      {renderBookingDrawer()}
      <OpenBookingSheet
        open={openBookingOpen}
        draft={openBookingDraft}
        onClose={() => {
          setOpenBookingOpen(false);
          setOpenBookingDraft(null);
        }}
        onOpenTrips={() => {
          setActiveTripsActionRequest(null);
          setRouteDirection("forward");
          setActiveTripsOpen(true);
        }}
      />
    </div>
  );
}

// getOperatorAccount's "not signed in" refusal (getCurrentUserId).
function isOperatorSignInError(error) {
  return /^sign in\b/i.test(String(error?.message || ""));
}

function hasSubmittedOperatorDocuments(account) {
  if (!account || account.documentsSkipped) return false;
  const documents = account.dashboard?.verificationCenter?.documents || [];
  const status = account.verificationStatus || account.dashboard?.verificationCenter?.status || "";
  const uploads = account.uploads && typeof account.uploads === "object" ? Object.values(account.uploads).filter(Boolean) : [];
  return documents.length > 0 || uploads.length > 0 || ["verified", "recommended"].includes(status);
}

// A new operator joining a company only adds their driving licence: the
// fleet, its photos and documents come from the company.
const operatorInviteDocumentFields = [
  { key: "license", requirementKey: LICENCE_REQUIREMENT_KEY, labelKey: "urride.transport.docs.licenseLabel", detailKey: "urride.transport.docs.licenseDetail" },
];

function OperatorInviteDocumentsScreen({ invite, onBack, onFile = NO_DOCUMENTS_ON_FILE, onSkip, onSubmit }) {
  useI18n();
  const [documents, setDocuments] = useState({});
  // A new operator needs a phone number on their operator profile. It starts
  // from the one saved at onboarding, in that number's country (else the
  // person's KunThai country); the country picker holds the dial code and the
  // field takes only that country's number of digits, as in onboarding.
  const askPhone = Boolean(invite?.joining);
  const [phone, setPhone] = useState("");
  const [phoneCountry, setPhoneCountry] = useState(null);
  useEffect(() => {
    if (!askPhone) return undefined;
    let alive = true;
    getInvitedOperatorDefaultPhone()
      .then(({ phone: saved, countryIso }) => {
        if (!alive) return;
        const country = getCountryProfile(countryIso);
        if (!country) return;
        setPhoneCountry((current) => current || country);
        if (saved) setPhone((current) => current || constrainCountryPhoneInput(saved, country, { international: true }));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [askPhone]);
  const phoneCheck = phoneCountry ? validateCountryPhone(phone, phoneCountry) : null;
  const [status, setStatus] = useState("");
  const [submitting, setSubmitting] = useState(false);
  // A document KunThai already holds is shown as received and not asked for.
  const receivedField = (field) => Boolean(onFile.byRequirement?.[field.requirementKey]);
  const requiredDocuments = operatorInviteDocumentFields.filter((field) => !field.optional && !receivedField(field));

  // Sent as soon as they are picked, so Submit has little left to wait for.
  useEarlyUploads(transportEarlyUploads(documents, (key) => key === "operatorPhoto"));

  function markDocument(field, file) {
    setDocuments((current) => ({
      ...current,
      [field.key]: {
        label: t(field.labelKey),
        fileName: file?.name || t("urride.transport.docs.selectedFallback"),
        file: file || null,
        uploadedAt: new Date().toISOString(),
      },
    }));
    setStatus("");
  }

  async function submitDocuments() {
    const missing = requiredDocuments.filter((field) => !documents[field.key]?.fileName);
    if (askPhone && !phoneCheck?.valid) {
      setStatus(phone && phoneCheck ? translateUi(phoneCheck.message) : t("urride.transport.docs.phoneMissing"));
      return;
    }
    if (missing.length) {
      setStatus(t("urride.transport.docs.uploadMissing", { docs: missing.map((field) => t(field.labelKey).toLowerCase()).join(", ") }));
      return;
    }

    try {
      setSubmitting(true);
      setStatus("");
      await onSubmit?.(askPhone ? { ...invite, phone: phone.trim() } : invite, documents);
    } catch (error) {
      setStatus(inlineErrorMessage(error, t("urride.transport.docs.submitError")));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="kt-mobile-viewport kt-safe-screen bg-slate-50" data-back-swipe-scope>
      <header className="sticky top-0 z-30 border-b border-slate-100 bg-white/95 px-3 py-3 shadow-sm backdrop-blur sm:px-5">
        <div className="flex items-center gap-3">
          <AppBackTab
            onBack={onBack}
            label={t("urride.transport.docs.back")}
            historyKey="transport-company-invite-documents"
            className="rounded-full border border-slate-200 bg-white hover:bg-slate-50"
          />
          <div className="min-w-0">
            <p className="text-xs font-black uppercase tracking-wide text-blue-700">{t("urride.transport.docs.eyebrow")}</p>
            <h1 className="truncate text-xl font-black text-slate-950">{t("urride.transport.docs.heading")}</h1>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-5 pb-8">
        <section className="rounded-[28px] border border-blue-100 bg-white p-5 shadow-sm">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50 text-blue-700">
            <FiFileText size={23} />
          </span>
          <p className="mt-4 text-xs font-black uppercase tracking-wide text-blue-700">{t("urride.transport.docs.inviteEyebrow")}</p>
          <h2 className="mt-1 text-2xl font-black leading-tight text-slate-950">
            {t("urride.transport.docs.uploadTitle")}
          </h2>
          <p className="mt-3 text-sm font-semibold leading-6 text-slate-600">
            {t("urride.transport.docs.inviteBody", { company: invite?.companyName || t("urride.transport.docs.companyFallback"), fleet: invite?.fleetName || invite?.fleetType || t("urride.transport.docs.fleetFallback") })}
          </p>
          {onSkip ? (
            <p className="mt-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-bold leading-5 text-emerald-800">
              {t("urride.transport.docs.skipNotice")}
            </p>
          ) : null}
        </section>

        <section className="mt-4 grid gap-3">
          {askPhone ? (
            <div className="block rounded-[24px] border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-sm font-black text-slate-950">{t("urride.transport.docs.phoneLabel")}</p>
              <p className="mt-1 text-xs font-semibold leading-5 text-slate-500">{t("urride.transport.docs.phoneDetail")}</p>
              <div className="mt-3">
                <PhoneCountryField
                  country={phoneCountry}
                  phone={phone}
                  onCountryChange={(selected) => {
                    // A new dial country clears the digits, as in onboarding.
                    setPhoneCountry(getCountryProfile(selected.iso2) || selected);
                    setPhone("");
                    setStatus("");
                  }}
                  onPhoneChange={(value) => {
                    if (!phoneCountry) return;
                    setPhone(constrainCountryPhoneInput(value, phoneCountry, { international: true }));
                    setStatus("");
                  }}
                  placeholder={phoneCountry ? getCountryPhoneHint(phoneCountry) : ""}
                  invalid={Boolean(phone && phoneCheck && !phoneCheck.valid)}
                />
              </div>
            </div>
          ) : null}
          {operatorInviteDocumentFields.map((field) => {
            const selected = documents[field.key]?.fileName;
            if (receivedField(field) && !selected) {
              return (
                <div key={field.key} className="rounded-[24px] border border-emerald-200 bg-emerald-50 p-4 shadow-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-black text-slate-950">{t(field.labelKey)}</p>
                      <p className="mt-1 text-xs font-semibold leading-5 text-emerald-800">{t("urrideDocsOnFile.onFileHint")}</p>
                    </div>
                    <span className="flex h-8 flex-none items-center gap-1.5 rounded-full bg-emerald-600 px-3 text-xs font-black text-white">
                      <FiCheckCircle size={14} />
                      {t("urrideDocsOnFile.received")}
                    </span>
                  </div>
                </div>
              );
            }
            return (
              <label key={field.key} className="block rounded-[24px] border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-black text-slate-950">
                      {t(field.labelKey)} {field.optional ? <span className="text-slate-400">{t("urride.transport.docs.optional")}</span> : null}
                    </p>
                    <p className="mt-1 text-xs font-semibold leading-5 text-slate-500">{t(field.detailKey)}</p>
                    {selected ? <p className="mt-2 text-xs font-black text-blue-700">{selected}</p> : null}
                  </div>
                  <span className={`flex h-10 w-10 flex-none items-center justify-center rounded-2xl ${selected ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>
                    {selected ? <FiCheckCircle /> : <FiFileText />}
                  </span>
                </div>
                <input
                  type="file"
                  accept="image/*,.pdf"
                  className="sr-only"
                  onChange={(event) => markDocument(field, event.target.files?.[0])}
                />
                <span className="mt-3 inline-flex h-10 items-center rounded-2xl border border-blue-200 bg-blue-50 px-4 text-xs font-black text-blue-800">
                  {selected ? t("urride.transport.docs.replace") : t("urride.transport.docs.choose")}
                </span>
              </label>
            );
          })}
        </section>

        {status ? (
          <p className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-800">
            {translateUi(status)}
          </p>
        ) : null}

        <div className="mt-5 grid gap-2 sm:grid-cols-[auto_auto_1fr]">
          <button
            type="button"
            onClick={onBack}
            className="h-12 rounded-2xl border border-slate-200 bg-white px-5 text-sm font-black text-slate-700"
          >
            {t("urride.transport.docs.backBtn")}
          </button>
          {onSkip ? (
            <button
              type="button"
              onClick={() => onSkip(invite)}
              disabled={submitting}
              className="h-12 rounded-2xl border border-emerald-200 bg-emerald-50 px-5 text-sm font-black text-emerald-800 disabled:opacity-60"
            >
              {t("urride.transport.docs.skipForNow")}
            </button>
          ) : null}
          <button
            type="button"
            onClick={submitDocuments}
            disabled={submitting}
            className="h-12 rounded-2xl bg-blue-600 px-5 text-sm font-black text-white shadow-lg shadow-blue-600/20 disabled:opacity-60"
          >
            {submitting ? t("urride.transport.docs.submitting") : t("urride.transport.docs.submit")}
          </button>
        </div>
      </main>
    </section>
  );
}

function normalizeDashboardVerification(value = "pending") {
  const map = {
    not_verified: "notVerified",
    verification_pending: "pending",
    verified_recommended: "recommended",
  };
  return map[value] || value || "pending";
}

function titleCaseTransportValue(value = "", fallback = t("urride.transport.notAdded")) {
  const text = String(value || "").replace(/[_-]+/g, " ").trim();
  if (!text) return fallback;
  return text.replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function buildReadOnlyOperatorAccount(invite, dashboard = null) {
  const operator = dashboard?.operator || {};
  const fleet = dashboard?.fleet || {};
  return {
    id: operator.id || invite.operatorId,
    userId: operator.user_id || invite.userId,
    fleetId: fleet.id || invite.transportFleetId || "",
    companyFleetId: invite.companyFleetId || fleet.company_fleet_id || "",
    operatorId: operator.operator_code || "",
    displayCode: invite.publicId || operator.display_code,
    form: {
      name: invite.name || t("urride.transport.registeredOperator"),
      phone: "",
      country: invite.companyCountry || fleet.country || "",
      countryCode: fleet.country_iso || "",
      currency: fleet.currency || operator.currency || "",
      city: invite.city || invite.companyCity || "",
      category: invite.serviceCategory || titleCaseTransportValue(fleet.service_category, t("urride.transport.transportFallback")),
      fleetType: invite.fleetType || titleCaseTransportValue(fleet.fleet_type, t("urride.transport.fleetFallback")),
      fleetName: invite.fleetName || fleet.fleet_name || t("urride.transport.registeredFleet"),
      plateNumber: invite.plateNumber || fleet.plate_number || "",
      make: invite.make || fleet.make || "",
      model: invite.model || fleet.model || "",
      year: invite.year ? String(invite.year) : fleet.manufacture_year ? String(fleet.manufacture_year) : "",
      color: invite.color || fleet.color || "",
      operatingArea: invite.operatingArea || invite.companyCity || fleet.operating_area || "",
      availability: fleet.availability || "",
      homeBaseLocation: invite.homeBase || fleet.home_base_location || "",
      baseFare: fleet.base_fare ? String(fleet.base_fare) : "",
      pricePerKm: fleet.price_per_km ? String(fleet.price_per_km) : "",
      pricePerHour: fleet.price_per_hour ? String(fleet.price_per_hour) : "",
    },
    answers: fleet.safety_answers || {},
    uploads: {},
    documentsSkipped: Boolean(operator.documents_skipped),
    verificationStatus: normalizeDashboardVerification(invite.fleetVerificationStatus || fleet.verification_status || invite.verificationStatus),
    activeStatus: fleet.active_status || invite.fleetActiveStatus || "offline",
    isVisibleToPassengers: Boolean(fleet.is_visible_to_passengers ?? invite.fleetVisibleToPassengers ?? false),
    walletBalance: 0,
    pendingPayout: 0,
    status: operator.account_status || "submitted",
    savedAt: operator.updated_at || fleet.updated_at || invite.updatedAt,
    dashboard,
  };
}

function CompanyOperatorInvitePanel({ invites, loading, status, operatorHasDocuments = false, onAccept, onCompleteRegistration, onDone, onReject }) {
  useI18n();
  const visibleInvites = invites.filter((invite) =>
    !invite.documents?.operatorAcknowledgedAt &&
      !["archived", "cancelled", "canceled", "declined", "rejected", "revoked"].includes(String(invite.status || "").toLowerCase()),
  );
  if (!visibleInvites.length && !status) return null;

  return (
    <section className="mx-4 mt-3 rounded-[28px] border border-blue-100 bg-white p-4 shadow-sm">
      <div className="flex items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-blue-50 text-blue-700">
          <FiBriefcase size={21} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-black uppercase tracking-wide text-blue-700">{t("urride.transport.invitePanel.eyebrow")}</p>
          <h2 className="mt-1 text-lg font-black leading-tight text-slate-950">{t("urride.transport.invitePanel.heading")}</h2>
          <p className="mt-1 text-sm font-semibold leading-6 text-slate-600">
            {t("urride.transport.invitePanel.body")}
          </p>
        </div>
      </div>

      {status ? (
        <div className="mt-3 rounded-2xl border border-blue-100 bg-blue-50 px-4 py-3 text-sm font-bold leading-6 text-blue-800">
          {translateUi(status)}
        </div>
      ) : null}

      <div className="mt-4 grid gap-3">
        {loading && visibleInvites.length ? (
          <div className="rounded-2xl border border-blue-100 bg-blue-50 px-4 py-3 text-xs font-black text-blue-700">
            {t("urride.transport.invitePanel.refreshing")}
          </div>
        ) : null}
        {visibleInvites.map((invite) => (
          <CompanyOperatorInviteCard
            key={`${invite.companyId || invite.companyName}-${invite.requestId}`}
            invite={invite}
            onAccept={onAccept}
            onCompleteRegistration={onCompleteRegistration}
            operatorHasDocuments={operatorHasDocuments}
            onDone={onDone}
            onReject={onReject}
          />
        ))}
      </div>
    </section>
  );
}

function CompanyOperatorInviteCard({ invite, operatorHasDocuments = false, onAccept, onCompleteRegistration, onDone, onReject }) {
  useI18n();
  // Which button is working ("accept" / "reject"): it shows a spinner, both
  // buttons wait, and the phone gives a short buzz on the tap.
  const [busyAction, setBusyAction] = useState("");
  const mountedRef = useRef(true);
  useEffect(() => () => { mountedRef.current = false; }, []);
  async function runAction(kind, action) {
    if (busyAction) return;
    haptics.medium("transport");
    setBusyAction(kind);
    try {
      await action();
    } catch {
      haptics.error("transport");
    } finally {
      if (mountedRef.current) setBusyAction("");
    }
  }
  // An operator already verified (or with documents on file) is never asked
  // for documents again: accepting is all a company invitation needs.
  const needsDocuments = !operatorHasDocuments
    && (invite.status === "accepted_pending_documents" || invite.documents?.operatorDocumentsRequired);
  const accepted = invite.status === "accepted" && !needsDocuments;
  const rejected = invite.status === "rejected";
  const expired = Boolean(invite.expired) && !accepted && !needsDocuments;
  // Still to answer, and the licence is already with KunThai: say so, and
  // offer only Accept or Decline.
  const licenceOnFile = operatorHasDocuments && !accepted && !rejected && !expired;
  const statusLabel = needsDocuments ? t("urride.transport.inviteCard.statusAccepted") : accepted ? t("urride.transport.inviteCard.statusAccepted") : rejected ? t("urride.transport.inviteCard.statusDeclined") : expired ? t("urride.companyFix.inviteExpired") : t("urride.transport.inviteCard.statusPending");
  const statusTone = needsDocuments || accepted
    ? "bg-blue-100 text-blue-700"
    : rejected
      ? "bg-rose-100 text-rose-700"
      : expired
        ? "bg-slate-200 text-slate-600"
        : "bg-amber-100 text-amber-800";
  return (
    <article className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="text-xs font-black uppercase tracking-wide text-slate-400">
            {needsDocuments ? t("urride.transport.inviteCard.docsNeeded") : t("urride.transport.inviteCard.newRequest")}
          </p>
          <h3 className="mt-1 break-words text-base font-black text-slate-950">{invite.companyName || t("urride.transport.inviteCard.companyFallback")}</h3>
          <p className="mt-1 text-sm font-semibold leading-6 text-slate-600">
            {invite.fleetName || invite.fleetType || t("urride.transport.inviteCard.fleetFallback")} {invite.plateNumber ? `- ${invite.plateNumber}` : ""}
          </p>
        </div>
        <span className={`inline-flex h-8 items-center rounded-full px-3 text-xs font-black ${statusTone}`}>
          {translateUi(statusLabel)}
        </span>
      </div>
      <p className="mt-3 text-sm font-semibold leading-6 text-slate-600">
        {needsDocuments
          ? t("urride.transport.inviteCard.bodyDocsNeeded")
          : accepted
            ? invite.documents?.reuseNotice || invite.documents?.reusedExistingDocuments
              ? t("urride.transport.inviteCard.bodyReuse")
              : t("urride.transport.inviteCard.bodyAccepted")
            : rejected
              ? t("urride.transport.inviteCard.bodyRejected")
              : expired
                ? t("urride.companyFix.inviteExpiredBody")
                : licenceOnFile
                  ? t("urrideDocsOnFile.inviteBody", { company: invite.companyName || t("urride.transport.inviteCard.companyFallback") })
                  : t("urride.transport.inviteCard.bodyPending")}
      </p>
      {licenceOnFile ? (
        <div className="mt-3 flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3">
          <div className="min-w-0">
            <p className="text-xs font-black uppercase tracking-wide text-emerald-700">{t("urrideDocsOnFile.inviteTitle")}</p>
            <p className="mt-0.5 text-sm font-black text-slate-950">{t("urrideDocsOnFile.licenceLabel")}</p>
          </div>
          <span className="flex h-8 flex-none items-center gap-1.5 rounded-full bg-emerald-600 px-3 text-xs font-black text-white">
            <FiCheckCircle size={14} />
            {t("urrideDocsOnFile.received")}
          </span>
        </div>
      ) : null}
      {!accepted && !rejected && !expired ? (
        <InviteLocationNotice companyName={invite.companyName} />
      ) : null}
      {!accepted && !rejected && !expired ? (
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
        <button
          type="button"
          disabled={Boolean(busyAction)}
          aria-busy={busyAction === "accept" || undefined}
          onClick={() => runAction("accept", () => (needsDocuments ? onCompleteRegistration(invite) : onAccept(invite)))}
          className="kt-pressable flex h-11 items-center justify-center gap-2 rounded-2xl bg-blue-600 px-4 text-sm font-black text-white transition active:scale-[0.97] disabled:opacity-70"
        >
          {busyAction === "accept"
            ? <span aria-hidden="true" className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
            : needsDocuments ? <FiFileText size={17} /> : <FiCheckCircle size={17} />}
          {needsDocuments ? t("urride.transport.inviteCard.uploadDocs") : t("urride.transport.inviteCard.accept")}
        </button>
        <button
          type="button"
          disabled={Boolean(busyAction)}
          aria-busy={busyAction === "reject" || undefined}
          onClick={() => runAction("reject", () => onReject(invite))}
          className="kt-pressable flex h-11 items-center justify-center gap-2 rounded-2xl border border-rose-200 bg-white px-4 text-sm font-black text-rose-700 transition active:scale-[0.97] disabled:opacity-70"
        >
          {busyAction === "reject"
            ? <span aria-hidden="true" className="h-4 w-4 animate-spin rounded-full border-2 border-rose-600 border-t-transparent" />
            : <FiX size={17} />}
          {licenceOnFile ? t("urrideDocsOnFile.decline") : t("urride.transport.inviteCard.reject")}
        </button>
        </div>
      ) : accepted ? (
        <button
          type="button"
          onClick={() => onDone?.(invite)}
          className="kt-pressable mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-4 text-sm font-black text-white shadow-lg shadow-emerald-700/15 transition hover:bg-emerald-700"
        >
          <FiCheckCircle size={17} />
          {t("urride.transport.inviteCard.done")}
        </button>
      ) : (
        <div className="mt-4 rounded-2xl border border-white bg-white px-4 py-3 text-xs font-black text-slate-600">
          {t("urride.transport.inviteCard.noAction")}
        </div>
      )}
    </article>
  );
}

function DocumentReuseDecisionModal({ invite, onClose, onContinue, onDeny }) {
  useI18n();
  useBackToClose(invite, onClose, "transport-document-reuse");
  if (!invite) return null;

  return (
    <AppPortal><div className="fixed inset-0 z-[1300] flex items-end justify-center bg-slate-950/45 px-4 py-5 backdrop-blur-sm sm:items-center">
      <section className="kt-modal-enter relative w-full max-w-lg rounded-[28px] bg-white p-5 shadow-2xl">
        <button
          type="button"
          onClick={onClose}
          className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700"
          aria-label={t("urride.transport.reuse.close")}
        >
          <FiX />
        </button>
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700">
          <FiShield size={23} />
        </span>
        <p className="mt-4 text-xs font-black uppercase tracking-wide text-emerald-700">{t("urride.transport.reuse.eyebrow")}</p>
        <h2 className="mt-1 pr-10 text-2xl font-black leading-tight text-slate-950">{t("urride.transport.reuse.heading")}</h2>
        <p className="mt-3 text-sm font-semibold leading-6 text-slate-600">
          {t("urride.transport.reuse.body", { company: invite.companyName || t("urride.transport.reuse.companyFallback"), fleet: invite.fleetName || invite.fleetType || t("urride.transport.reuse.fleetFallback") })}
        </p>
        <div className="mt-5 grid gap-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={onContinue}
            className="h-11 rounded-2xl bg-emerald-600 px-4 text-sm font-black text-white"
          >
            {t("urride.transport.reuse.continue")}
          </button>
          <button
            type="button"
            onClick={onDeny}
            className="h-11 rounded-2xl border border-slate-200 bg-white px-4 text-sm font-black text-slate-700"
          >
            {t("urride.transport.reuse.deny")}
          </button>
        </div>
      </section>
    </div></AppPortal>
  );
}
