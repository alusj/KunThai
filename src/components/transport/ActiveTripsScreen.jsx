import { createElement, useCallback, useEffect, useRef, useState } from "react";
import { useBackToClose } from "../../Backend/hooks/useBrowserBack";
import { formatTripPickupTime } from "./shared/pickupTime";
import { passengerPickupWarning, tripOnTheWayAt } from "./shared/tripTiming";
import useNowTick from "./shared/useNowTick";
import StepButton from "./shared/StepButton";
import TripStageLine from "./shared/TripStageLine";
import {
  FiAlertTriangle,
  FiCheckCircle,
  FiClock,
  FiFlag,
  FiMapPin,
  FiMoreHorizontal,
  FiNavigation,
  FiPause,
  FiPackage,
  FiPhone,
  FiPlay,
  FiRefreshCw,
  FiShare2,
  FiShield,
  FiStar,
  FiTruck,
  FiXCircle,
  FiUser,
} from "react-icons/fi";

import {
  cancelTransportTrip,
  confirmTransportTripStart,
  continueTransportTrip,
  declineTransportTripStart,
  endTransportTrip,
  pauseTransportTrip,
  submitTransportSupportTicket,
  submitTransportTripReview,
} from "../services/bookingService";
import {
  dismissDeliveredParcel,
  fetchActiveTrips,
  fetchPassengerTrips,
  fetchRecentDeliveredParcels,
  getTripHistory,
  movedPassengerTrip,
  subscribePassengerTrips,
} from "../services/passengerTransportService";
import { showToast } from "../../Backend/services/toastService";
import AppBackTab from "../shared/AppBackTab";
import LiveTripMetric from "./live/LiveTripMetric";
import TripLiveLocationControls from "./live/TripLiveLocationControls";
import { isParcelPickupPhase, useParcelTracking } from "./live/useParcelTracking";
import ParcelPersonLine from "./live/ParcelPersonLine";
import VerificationBadge from "./verification/VerificationBadge";
import { useI18n, t } from "../../i18n";
import SaveOperatorButton from "./SaveOperatorButton";
import AiAssistButton from "../ai/AiAssistButton";
import { tripFactsForAi } from "../../Backend/services/ai/urrideAiModels";
import { uiText as translateUi, useI18n as useUiLocale } from "../../i18n/index.js";
import { inlineErrorMessage, shortErrorToast } from "../../Backend/services/friendlyErrorService";

function isLiveParcel(trip) {
  return trip?.tripType === "delivery" && ["in_progress", "paused"].includes(trip.rawStatus);
}

function formatLastSeen(timestamp, now) {
  const time = timestamp ? new Date(timestamp).getTime() : NaN;
  if (!Number.isFinite(time)) return "";
  const minutes = Math.floor(Math.max(0, now - time) / 60000);
  return minutes < 1 ? t("urrideParcel.justNow") : t("urrideParcel.minutesAgo", { count: minutes });
}

const NO_TRIPS = [];

export default function ActiveTripsScreen({ onBack, onViewFleet, onShowVerification, onOpenEmergencyArea, onOpenParcelMap, onFindAnotherOperator, initialActionRequest = null }) {
  useI18n();
  const now = useNowTick();
  const [activeTab, setActiveTab] = useState("active");
  // Each tab keeps its own list (null = not loaded yet), so switching never
  // shows one tab's trips, or its loading card, under the other.
  const [lists, setLists] = useState(() => {
    const history = getTripHistory();
    return { active: null, history: history.length ? history : null };
  });
  const [refreshing, setRefreshing] = useState(false);
  const [errors, setErrors] = useState({ active: "", history: "" });
  const [actionMessage, setActionMessage] = useState("");
  const [actionScreen, setActionScreen] = useState(null);
  const [completedTrip, setCompletedTrip] = useState(null);
  // The step being saved from a trip card: { tripId, step }.
  const [pendingStep, setPendingStep] = useState(null);
  const handledInitialActionRef = useRef("");
  const latestLoadRef = useRef({ active: 0, history: 0 });
  const shownLoadRef = useRef({ active: 0, history: 0 });
  const trips = lists[activeTab] || NO_TRIPS;
  const activeTrips = lists.active || NO_TRIPS;
  const loading = lists[activeTab] === null;
  const error = loading ? errors[activeTab] : "";

  const loadTrips = useCallback(async () => {
    const tab = activeTab;
    const load = latestLoadRef.current[tab] + 1;
    latestLoadRef.current[tab] = load;
    const isLatest = () => latestLoadRef.current[tab] === load;

    setRefreshing(true);
    setErrors((current) => ({ ...current, [tab]: "" }));
    try {
      // Active tab: live trips plus deliveries the operator has just closed,
      // which wait there for the sender's review.
      const next = tab === "history"
        ? (await fetchPassengerTrips()).filter((trip) => trip.group === "previous")
        : await Promise.all([fetchRecentDeliveredParcels(), fetchActiveTrips()]).then(([delivered, active]) => [...delivered, ...active]);
      // Every answer newer than the one on screen counts: during a live trip a
      // new load starts often, and waiting for the last one could never end.
      if (load > shownLoadRef.current[tab]) {
        shownLoadRef.current[tab] = load;
        setLists((current) => ({ ...current, [tab]: next }));
      }
    } catch (err) {
      // A list already on screen stays; the error only shows when there is none.
      if (isLatest()) setErrors((current) => ({ ...current, [tab]: inlineErrorMessage(err, t("urride.activeTrips.loadError")) }));
    } finally {
      if (isLatest()) setRefreshing(false);
    }
  }, [activeTab]);

  useEffect(() => {
    loadTrips();
    // Also each time the live line is (re)connected: a step the operator took
    // while it was down (phone asleep, KunThai in the background) is read now.
    const unsubscribe = subscribePassengerTrips(loadTrips, { onJoined: loadTrips });
    // Also when the request was still going out as this screen opened and the
    // live line has not said so yet.
    window.addEventListener("transport-booking-created", loadTrips);
    return () => {
      unsubscribe();
      window.removeEventListener("transport-booking-created", loadTrips);
    };
  }, [loadTrips]);

  // A trip opened from its live card or an alert is on the Active tab. Once
  // per request: never when the lists refresh, or the history tab the
  // passenger chose would close again as soon as it loaded.
  useEffect(() => {
    if (initialActionRequest?.tripId) setActiveTab("active");
  }, [initialActionRequest]);

  useEffect(() => {
    const requestedTripId = initialActionRequest?.tripId;
    if (!requestedTripId || !activeTrips.length) return;

    const key = `${requestedTripId}:${initialActionRequest.type || "hub"}`;
    if (handledInitialActionRef.current === key) return;

    const trip = activeTrips.find((item) => String(item.id) === String(requestedTripId));
    if (!trip) return;
    const type = initialActionRequest.type || "hub";

    // Deliveries: a delivered parcel opens its review buttons, a live one its
    // tracking (also while the rider is on the way to pick up).
    if (trip.tripType === "delivery") {
      if (trip.rawStatus === "completed") {
        handledInitialActionRef.current = key;
        setCompletedTrip(trip);
        if (type === "review" || type === "report") setActionScreen({ type, trip });
        return;
      }
      if (!["accepted", "arrived", "start_requested", "in_progress", "paused"].includes(trip.rawStatus)) return;
      handledInitialActionRef.current = key;
      setActionScreen({ type: type === "hub" ? "track" : type, trip });
      return;
    }

    if (!["in_progress", "paused"].includes(trip.rawStatus)) return;

    handledInitialActionRef.current = key;
    setActionScreen({
      type,
      trip,
    });
  }, [initialActionRequest, activeTrips]);

  // The saved step shows at once, from the server's own answer. A list that
  // was asked for before it is older, so it is no longer waited for.
  function showSavedStep(row) {
    if (!row?.id || !row.status) return;
    shownLoadRef.current.active = latestLoadRef.current.active;
    setLists((current) => (current.active
      ? {
          ...current,
          active: current.active
            .map((trip) => (String(trip.id) === String(row.id) ? movedPassengerTrip(trip, row) : trip))
            .filter((trip) => String(trip.id) !== String(row.id) || trip.group !== "previous"),
        }
      : current));
  }

  async function runTripAction(action, successMessage, options = {}) {
    try {
      setActionMessage("");
      if (options.step) setPendingStep({ tripId: options.tripId, step: options.step });
      showSavedStep(await action());
      if (successMessage) {
        setActionMessage(successMessage);
        // The toast gets its own short text; the full message stays inline.
        showToast(options.toast || successMessage, "success");
      }
      if (options.completeTrip) setCompletedTrip(options.completeTrip);
      setActionScreen(null);
      // "Find another operator": the cancelled trip's details open a new booking.
      if (options.afterSuccess) {
        options.afterSuccess();
        return;
      }
      loadTrips();
    } catch (err) {
      const message = err.message || t("urride.activeTrips.updateError");
      setActionMessage(message);
      showToast(shortErrorToast(err, "Couldn't update trip"), "danger");
    } finally {
      setPendingStep(null);
    }
  }

  async function submitSupport(payload) {
    await submitTransportSupportTicket(payload);
    const message = t("urride.activeTrips.supportSent");
    setActionMessage(message);
    showToast(message, "success");
    setActionScreen(null);
  }

  async function submitReview(payload) {
    await submitTransportTripReview(payload);
    dismissDeliveredParcel(payload?.trip?.id);
    const message = t("urride.activeTrips.reviewThanks");
    setActionMessage(message);
    showToast("Thanks for your review", "success");
    setCompletedTrip(null);
    setActionScreen(null);
    await loadTrips();
  }

  if (actionScreen) {
    // Live updates (the parcel's location, the trip status) reach the open
    // action screen through the refreshed trip list.
    const screenTrip = trips.find((item) => String(item.id) === String(actionScreen.trip?.id)) || actionScreen.trip;
    return (
      <TripActionScreen
        screen={{ ...actionScreen, trip: screenTrip }}
        onBack={() => setActionScreen(null)}
        onOpen={(nextScreen) => setActionScreen({ ...nextScreen, trip: nextScreen.trip || actionScreen.trip })}
        onRun={runTripAction}
        onFindAnotherOperator={onFindAnotherOperator}
        onSubmitSupport={submitSupport}
        onSubmitReview={submitReview}
        onOpenEmergencyArea={onOpenEmergencyArea}
        onOpenParcelMap={onOpenParcelMap}
      />
    );
  }

  return (
    <div className="kt-mobile-viewport kt-safe-screen bg-gray-50" data-back-swipe-scope data-swipe-follow>
      <ScreenHeader
        refreshing={refreshing}
        onRefresh={() => loadTrips()}
        onBack={onBack}
      />

      <main className="w-full px-3 py-4 sm:px-5 xl:px-8">
        <TripTabs activeTab={activeTab} onChange={setActiveTab} />

        {actionMessage ? (
          <p className="mb-4 rounded-2xl border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-700">
            {actionMessage}
          </p>
        ) : null}

        {completedTrip ? (
          <CompletionNotice
            trip={completedTrip}
            onReport={() => setActionScreen({ type: "report", trip: completedTrip })}
            onReview={() => setActionScreen({ type: "review", trip: completedTrip })}
          />
        ) : null}

        {error ? (
          <EmptyState title={t("urride.activeTrips.errorTitle")} body={error} />
        ) : loading ? (
          <EmptyState title={activeTab === "history" ? t("urride.activeTrips.loadingHistoryTitle") : t("urride.activeTrips.loadingTitle")} body={activeTab === "history" ? t("urride.activeTrips.loadingHistoryBody") : t("urride.activeTrips.loadingBody")} />
        ) : trips.length === 0 ? (
          <EmptyState title={activeTab === "history" ? t("urride.activeTrips.emptyHistoryTitle") : t("urride.activeTrips.emptyTitle")} body={activeTab === "history" ? t("urride.activeTrips.emptyHistoryBody") : t("urride.activeTrips.emptyBody")} />
        ) : (
          <div className="grid gap-3 xl:grid-cols-2">
            {trips.map((trip) => (
              <TripCard
                key={trip.id}
                trip={trip}
                now={now}
                pending={pendingStep?.tripId === trip.id ? pendingStep.step : ""}
                onFindAnother={onFindAnotherOperator ? () => setActionScreen({ type: "rebook", trip }) : undefined}
                onOpenActions={() => setActionScreen({ type: "hub", trip })}
                onTrackParcel={() => setActionScreen({ type: "track", trip })}
                onCancel={() => setActionScreen({ type: "cancel", trip })}
                onConfirmStart={() => runTripAction(
                  () => confirmTransportTripStart(trip.id),
                  t("urride.activeTrips.tripStarted"),
                  { toast: "Your trip has started", tripId: trip.id, step: "in_progress" },
                )}
                onDeclineStart={() => runTripAction(
                  () => declineTransportTripStart(trip.id),
                  t("urride.activeTrips.startCancelled"),
                  { toast: "Trip start cancelled", tripId: trip.id, step: "arrived" },
                )}
                onViewFleet={() => trip.fleetId && onViewFleet(trip.fleetId)}
                onShowVerification={() => trip.fleet && onShowVerification(trip.fleet)}
                onReport={() => setActionScreen({ type: "report", trip })}
                onReview={() => setActionScreen({ type: "review", trip })}
              />
            ))}
          </div>
        )}
      </main>
    </div>
  );
}

function ScreenHeader({ refreshing, onRefresh, onBack }) {
  useI18n();
  return (
    <header className="sticky top-0 z-30 border-b border-gray-100 bg-white px-3 py-3 shadow-sm sm:px-4">
      <div className="flex w-full items-center gap-3">
        <AppBackTab
          onBack={onBack}
          label={t("urride.activeTrips.back")}
          historyKey="transport-active-trips"
          className="rounded-full border border-gray-200 bg-white hover:bg-gray-50"
        />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-black text-gray-950">{t("urride.activeTrips.tripsTitle")}</h1>
          <p className="truncate text-xs text-gray-500">{t("urride.activeTrips.tripsSubtitle")}</p>
        </div>
        <button type="button" onClick={onRefresh} className="flex h-10 w-10 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-700" aria-label={t("urride.activeTrips.refresh")}>
          <FiRefreshCw size={17} className={refreshing ? "animate-spin" : ""} />
        </button>
      </div>
    </header>
  );
}

function TripTabs({ activeTab, onChange }) {
  useUiLocale();
  return (
    <div className="mb-4 flex w-full gap-2 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm" role="tablist" aria-label={t("urride.activeTrips.tripsTitle")}>
      {[
        ["active", t("urride.activeTrips.activeTab")],
        ["history", t("urride.activeTrips.historyTab")],
      ].map(([key, label]) => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={activeTab === key}
          onClick={() => onChange(key)}
          className={`h-11 min-w-[148px] flex-1 whitespace-nowrap rounded-xl px-4 text-sm font-black transition ${activeTab === key ? "bg-slate-950 text-white shadow-sm" : "text-slate-600 hover:bg-slate-50"}`}
        >
          {translateUi(label)}
        </button>
      ))}
    </div>
  );
}

function TripCard({ trip, now, pending = "", onOpenActions, onTrackParcel, onCancel, onFindAnother, onConfirmStart, onDeclineStart, onViewFleet, onShowVerification, onReport, onReview }) {
  useI18n();
  // Booked for later: whether the operator said they're on the way, or, 10
  // minutes before pickup, that they haven't.
  const pickupWarning = passengerPickupWarning(trip, now);
  const onTheWay = trip.rawStatus === "accepted" && tripOnTheWayAt(trip) !== null;
  const isLive = ["in_progress", "paused"].includes(trip.rawStatus);
  const liveParcel = isLiveParcel(trip);
  const parcelPickup = isParcelPickupPhase(trip, now);
  const parcelDelivered = trip.tripType === "delivery" && trip.rawStatus === "completed";
  const stageLabel = liveParcel && trip.rawStatus === "in_progress" ? t("urrideParcel.itemCollected") : translateUi(trip.stage);
  const canCancel = ["requested", "waiting_operator", "pending_confirmation", "accepted", "arrived"].includes(trip.rawStatus);
  const operatorName = trip.fleet?.operatorName || trip.fleet?.fleetName || t("urride.activeTrips.operatorFallback");
  const operatorPhone = trip.operatorPhone || trip.fleet?.operatorPhone || "";
  const statusTone = isLive ? "bg-green-100 text-green-700" : trip.rawStatus === "start_requested" ? "bg-blue-100 text-blue-700" : "bg-amber-100 text-amber-800";

  return (
    <article className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold uppercase tracking-wide text-green-700">{trip.tripType === "delivery" ? t("urride.booking.modeNounDelivery") : t("urride.activeTrips.bookByLine", { mode: trip.mode, method: trip.bookingMethod })}</p>
          <h2 className="mt-1 text-lg font-black text-gray-950">{trip.title}</h2>
          {/* A delivery's step line right below says the same. */}
          {trip.tripType === "delivery" ? null : (
            <p className="mt-1 text-sm font-semibold text-gray-600">{t("urride.activeTrips.statusStage", { status: trip.status, stage: stageLabel })}</p>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2 sm:flex-row-reverse sm:items-center">
          <span className={`order-2 shrink-0 rounded-full px-3 py-1 text-xs font-bold sm:order-none ${statusTone}`}>{stageLabel}</span>
          <TripCardMenu
            trip={trip}
            operatorPhone={operatorPhone}
            completed={trip.rawStatus === "completed"}
            onViewFleet={onViewFleet}
            onReport={onReport}
            onReview={onReview}
          />
        </div>
      </div>

      <TripProgress trip={trip} pending={pending} />

      {onTheWay ? (
        <p className="mt-4 flex items-center gap-2 rounded-2xl border border-indigo-100 bg-indigo-50 px-4 py-3 text-sm font-black text-indigo-800" data-testid="passenger-operator-on-the-way">
          <FiNavigation size={16} />
          {t("tripReminders.pa.onTheWay")}
        </p>
      ) : null}

      {pickupWarning ? (
        <section className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4" data-testid="passenger-pickup-warning" data-warning={pickupWarning.kind}>
          <p className="flex items-center gap-2 text-sm font-black text-amber-900">
            <FiAlertTriangle size={16} className="shrink-0" />
            {pickupWarning.kind === "notAnswered" ? t("tripReminders.pa.notAnsweredTitle") : t("tripReminders.pa.notConfirmedTitle")}
          </p>
          <p className="mt-1 text-xs font-bold leading-5 text-amber-900/80">
            {t("tripReminders.pa.warningBody", { minutes: pickupWarning.minutes })}
          </p>
          {onFindAnother ? (
            <button type="button" onClick={onFindAnother} className="kt-touchable mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-amber-600 px-4 text-sm font-black text-white">
              <FiRefreshCw size={16} />
              {t("tripReminders.pa.findAnother")}
            </button>
          ) : null}
        </section>
      ) : null}

      {trip.rawStatus === "start_requested" ? (
        <section className="mt-4 rounded-2xl border border-blue-100 bg-blue-50 p-4">
          <p className="text-xs font-black uppercase tracking-[0.16em] text-blue-700">{t("urride.activeTrips.startApproval")}</p>
          <h3 className="mt-1 text-base font-black text-slate-950">{t("urride.activeTrips.wantsToStart", { operator: operatorName })}</h3>
          <p className="mt-1 text-xs font-bold leading-5 text-slate-600">{t("urride.activeTrips.startHint")}</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <StepButton label={t("urride.activeTrips.start")} busyLabel={t("urrideDelivery.doing.starting")} busy={pending === "in_progress"} disabled={Boolean(pending)} icon={FiPlay} onClick={onConfirmStart} data-testid="passenger-start" />
            <StepButton label={t("urride.activeTrips.cancel")} busyLabel={t("urrideDelivery.doing.cancelling")} busy={pending === "arrived"} disabled={Boolean(pending)} icon={FiXCircle} tone="danger" onClick={onDeclineStart} />
          </div>
        </section>
      ) : null}

      {parcelPickup ? <ParcelPickupCard trip={trip} onOpen={onTrackParcel} /> : null}

      {parcelDelivered ? (
        <section className="mt-4 rounded-2xl border border-emerald-100 bg-emerald-50 p-4" data-testid="parcel-delivered">
          <p className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.16em] text-emerald-700"><FiCheckCircle size={14} />{t("urrideParcel.parcelDelivered")}</p>
          <p className="mt-1 text-sm font-semibold leading-6 text-slate-700">{t("urrideParcel.deliveredBody")}</p>
        </section>
      ) : null}

      {liveParcel ? (
        <button type="button" onClick={onTrackParcel} data-testid="track-parcel" className="kt-touchable mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-4 text-sm font-black text-white">
          <FiPackage size={18} />
          {t("urrideParcel.trackParcel")}
        </button>
      ) : null}

      {/* Accepted until it ends: Track operator, Share live location, and
          the operator's live location when they share it. */}
      <TripLiveLocationControls trip={trip} role="passenger" className="mt-4" />

      {isLive ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-center">
          <LiveTripMetric trip={trip} />
          <button type="button" onClick={onOpenActions} className="kt-touchable flex h-12 items-center justify-center gap-2 rounded-2xl bg-slate-950 px-4 text-sm font-black text-white">
            <FiMoreHorizontal size={20} />
            {t("urride.activeTrips.tripActions")}
          </button>
        </div>
      ) : null}

      <div className="mt-4 grid gap-2 text-sm text-gray-600 md:grid-cols-2">
        <InfoLine icon={FiMapPin} label={t("urride.activeTrips.linePickup")} text={trip.pickup} />
        <InfoLine icon={FiNavigation} label={t("urride.activeTrips.lineDropoff")} text={trip.destination} />
        {trip.receiverName ? <InfoLine icon={FiUser} label={t("urrideDelivery.to")} text={trip.receiverName} /> : null}
        <InfoLine icon={FiTruck} label={t("urride.activeTrips.lineOperator")} text={trip.fleet ? t("urride.activeTrips.fleetLine", { name: trip.fleet.fleetName, code: trip.fleet.operatorId }) : t("urride.activeTrips.fleetUnavailable")} />
        <InfoLine icon={FiClock} label={t("urride.activeTrips.lineFare")} text={trip.fare} />
        <InfoLine icon={FiClock} label={t("urride.booking.pickupTime")} text={formatTripPickupTime(trip.scheduledAt)} />
      </div>

      {/* One full-width button per line. */}
      <div className="mt-4 grid gap-2">
        <VerificationBadge
          status={trip.fleet?.verificationStatus}
          onClick={onShowVerification}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl px-4 text-sm"
        />
        <button type="button" onClick={onShowVerification} disabled={!trip.fleet} className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-gray-200 bg-white px-4 text-sm font-black text-gray-700 disabled:opacity-50">
          <FiShield size={16} />
          {t("urride.activeTrips.safetyDetails")}
        </button>
        {canCancel ? (
          <ActionButton label={t("urride.activeTrips.cancelBooking")} icon={FiXCircle} danger onClick={onCancel} fullWidth />
        ) : null}
      </div>

    </article>
  );
}

// The trip card's "⋯" menu: fleet profile, call, and once the trip is done,
// report, rate & review and save operator. Verification and safety details
// stay on the card itself.
function TripCardMenu({ trip, operatorPhone, completed, onViewFleet, onReport, onReview }) {
  useI18n();
  const [open, setOpen] = useState(false);
  useBackToClose(open, () => setOpen(false), "transport-trip-card-menu");
  const rootRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    const onKey = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const item = "flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-black transition hover:bg-gray-50 disabled:opacity-50";
  const run = (action) => () => {
    setOpen(false);
    action?.();
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-label={t("urride.activeTrips.tripActions")}
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid="trip-card-menu"
        className="kt-touchable grid h-10 w-10 place-items-center rounded-full border border-gray-200 bg-white text-gray-700 shadow-sm"
      >
        <FiMoreHorizontal size={20} />
      </button>
      {open ? (
        <div role="menu" className="absolute right-0 top-12 z-30 w-64 rounded-2xl border border-gray-100 bg-white p-2 shadow-xl">
          <button type="button" role="menuitem" onClick={run(onViewFleet)} disabled={!trip.fleetId} className={`${item} text-gray-800`}>
            <FiTruck size={17} className="shrink-0 text-gray-500" />
            {t("urride.activeTrips.fleetProfile")}
          </button>
          <a
            role="menuitem"
            href={operatorPhone ? `tel:${operatorPhone}` : undefined}
            aria-disabled={!operatorPhone}
            onClick={() => setOpen(false)}
            className={`${item} ${operatorPhone ? "text-emerald-700" : "pointer-events-none text-gray-400"}`}
          >
            <FiPhone size={17} className="shrink-0" />
            {t("urride.activeTrips.call")}
          </a>
          {completed ? (
            <>
              <div className="my-1 h-px bg-gray-100" aria-hidden="true" />
              <button type="button" role="menuitem" onClick={run(onReview)} className={`${item} text-emerald-700`}>
                <FiStar size={17} className="shrink-0" />
                {t("urride.activeTrips.ratePerformance")}
              </button>
              <SaveOperatorButton
                fleet={trip.fleet}
                className={`${item} text-rose-700 disabled:opacity-100 disabled:text-emerald-700`}
              />
              <button type="button" role="menuitem" onClick={run(onReport)} className={`${item} text-red-700`}>
                <FiFlag size={17} className="shrink-0" />
                {t("urride.activeTrips.reportOperator")}
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function TripActionScreen({ screen, onBack, onOpen, onRun, onFindAnotherOperator, onSubmitSupport, onSubmitReview, onOpenEmergencyArea, onOpenParcelMap }) {
  useI18n();
  const trip = screen.trip;
  const title = {
    hub: t("urride.activeTrips.actionTitleHub"),
    track: t("urrideParcel.trackParcel"),
    pause: trip.rawStatus === "paused" ? t("urride.activeTrips.actionTitleContinue") : t("urride.activeTrips.actionTitlePause"),
    share: t("urride.activeTrips.actionTitleShare"),
    emergency: t("urride.activeTrips.actionTitleEmergency"),
    contact: t("urride.activeTrips.actionTitleContact"),
    report: t("urride.activeTrips.actionTitleReport"),
    end: t("urride.activeTrips.actionTitleEnd"),
    cancel: t("urride.activeTrips.actionTitleCancel"),
    rebook: t("tripReminders.pa.findAnother"),
    review: t("urride.activeTrips.actionTitleReview"),
  }[screen.type] || t("urride.activeTrips.actionTitleDefault");

  return (
    <div className="kt-route-transition min-h-screen bg-gray-50">
      <header className="sticky top-0 z-30 border-b border-gray-100 bg-white px-3 py-3 shadow-sm sm:px-4">
        <div className="flex items-center gap-3">
          <AppBackTab onBack={onBack} label={t("urride.activeTrips.backToTrip")} historyKey={`transport-trip-${screen.type}`} className="rounded-full border border-gray-200 bg-white" />
          <div>
            <p className="text-xs font-black uppercase tracking-[0.16em] text-emerald-700">{t("urride.activeTrips.liveTrip")}</p>
            <h1 className="text-lg font-black text-gray-950">{translateUi(title)}</h1>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl px-3 py-4 sm:px-5">
        {screen.type === "hub" ? <ActionHub trip={trip} onOpen={onOpen} onOpenEmergencyArea={onOpenEmergencyArea} /> : null}
        {screen.type === "track" ? <ParcelTrackScreen trip={trip} onOpen={onOpen} onOpenParcelMap={onOpenParcelMap} /> : null}
        {screen.type === "pause" ? <PauseScreen trip={trip} onRun={onRun} /> : null}
        {screen.type === "share" ? <ShareLocationScreen trip={trip} /> : null}
        {screen.type === "emergency" ? <EmergencyScreen trip={trip} onOpen={onOpen} onOpenEmergencyArea={onOpenEmergencyArea} /> : null}
        {screen.type === "contact" ? <ContactOperatorScreen trip={trip} /> : null}
        {screen.type === "report" ? <ReportScreen trip={trip} priority={screen.priority || "high"} onSubmit={onSubmitSupport} /> : null}
        {screen.type === "end" ? <EndTripScreen trip={trip} onRun={onRun} /> : null}
        {screen.type === "cancel" ? <CancelTripScreen trip={trip} onRun={onRun} /> : null}
        {screen.type === "rebook" ? <FindAnotherOperatorScreen trip={trip} onRun={onRun} onFindAnotherOperator={onFindAnotherOperator} /> : null}
        {screen.type === "review" ? <ReviewScreen trip={trip} onSubmit={onSubmitReview} /> : null}
      </main>
    </div>
  );
}

function ActionHub({ trip, onOpen, onOpenEmergencyArea }) {
  useI18n();
  const paused = trip.rawStatus === "paused";
  const openEmergency = () => {
    if (onOpenEmergencyArea) {
      onOpenEmergencyArea(trip);
      return;
    }
    onOpen({ type: "emergency" });
  };

  return (
    <div className="grid gap-4">
      <LiveTripMetric trip={trip} />
      <section className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
        <h2 className="text-lg font-black text-slate-950">{t("urride.activeTrips.manageTrip")}</h2>
        <p className="mt-1 text-sm font-semibold text-slate-500">{t("urride.activeTrips.manageHint")}</p>
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          {trip.tripType === "delivery" ? null : <ActionRow icon={paused ? FiPlay : FiPause} label={paused ? t("urride.activeTrips.continueTrip") : t("urride.activeTrips.pauseTrip")} detail={paused ? t("urride.activeTrips.resumeDetail") : t("urride.activeTrips.pauseDetail")} onClick={() => onOpen({ type: "pause" })} />}
          <ActionRow icon={FiShare2} label={t("urride.activeTrips.shareLive")} detail={t("urride.activeTrips.shareDetail")} onClick={() => onOpen({ type: "share" })} />
          <ActionRow icon={FiPhone} label={t("urride.activeTrips.contactOperator")} detail={t("urride.activeTrips.contactDetail")} onClick={() => onOpen({ type: "contact" })} />
          <ActionRow icon={FiAlertTriangle} label={t("urride.activeTrips.sosEmergency")} detail={t("urride.activeTrips.sosDetail")} onClick={openEmergency} danger />
          <ActionRow icon={FiFlag} label={t("urride.activeTrips.report")} detail={t("urride.activeTrips.reportDetail")} onClick={() => onOpen({ type: "report" })} />
          {/* A delivery is closed by the rider's Delivered (receiver's code). */}
          {trip.tripType === "delivery" ? null : <ActionRow icon={FiXCircle} label={t("urride.activeTrips.endTrip")} detail={t("urride.activeTrips.endDetail")} onClick={() => onOpen({ type: "end" })} danger />}
        </div>
      </section>
    </div>
  );
}

function PauseScreen({ trip, onRun }) {
  useI18n();
  const paused = trip.rawStatus === "paused";
  return (
    <ConfirmPanel
      icon={paused ? FiPlay : FiPause}
      title={paused ? t("urride.activeTrips.continueQ") : t("urride.activeTrips.pauseQ")}
      body={paused ? t("urride.activeTrips.continueBody") : t("urride.activeTrips.pauseBody")}
      actionLabel={paused ? t("urride.activeTrips.continueTrip") : t("urride.activeTrips.pauseTrip")}
      onConfirm={() => onRun(
        () => paused ? continueTransportTrip(trip) : pauseTransportTrip(trip),
        paused ? t("urride.activeTrips.tripContinued") : t("urride.activeTrips.tripPaused"),
        { toast: paused ? "Trip has resumed" : "Trip has been paused" },
      )}
    />
  );
}

function EndTripScreen({ trip, onRun }) {
  useI18n();
  return (
    <ConfirmPanel
      icon={FiCheckCircle}
      title={t("urride.activeTrips.endQ")}
      body={t("urride.activeTrips.endBody")}
      actionLabel={t("urride.activeTrips.endTrip")}
      onConfirm={() => onRun(
        () => endTransportTrip(trip),
        t("urride.activeTrips.tripEnded"),
        { completeTrip: trip },
      )}
    />
  );
}

function CancelTripScreen({ trip, onRun }) {
  useI18n();
  return (
    <ConfirmPanel
      icon={FiXCircle}
      title={t("urride.activeTrips.cancelQ")}
      body={t("urride.activeTrips.cancelBody")}
      actionLabel={t("urride.activeTrips.cancelBooking")}
      danger
      onConfirm={() => onRun(() => cancelTransportTrip(trip.id), t("urride.activeTrips.bookingCancelled"))}
    />
  );
}

// The same pickup, drop-off and contact, for a new open booking right away.
function rebookDraft(trip) {
  return {
    mode: trip.tripType === "delivery" ? "delivery" : "ride",
    fleetType: trip.fleet?.fleetType || "",
    form: {
      pickup: trip.pickup || "",
      dropoff: trip.destination || "",
      pickupPoint: trip.pickupPoint || null,
      dropoffPoint: trip.destinationPoint || null,
      phone: trip.contactPhone || "",
      note: trip.tripNote || "",
      packageDescription: trip.packageDescription || "",
      ...(trip.tripType === "delivery" ? { receiverName: trip.receiverName || "", receiverPhone: trip.receiverPhone || "" } : {}),
      pickupTime: "now",
      scheduledAt: "",
    },
  };
}

function FindAnotherOperatorScreen({ trip, onRun, onFindAnotherOperator }) {
  useI18n();
  return (
    <ConfirmPanel
      icon={FiRefreshCw}
      title={t("tripReminders.pa.findAnotherQ")}
      body={t("tripReminders.pa.findAnotherBody")}
      actionLabel={t("tripReminders.pa.findAnotherConfirm")}
      danger
      onConfirm={() => onRun(
        () => cancelTransportTrip(trip.id),
        t("urride.activeTrips.bookingCancelled"),
        { toast: t("tripReminders.pa.rebookToast"), afterSuccess: () => onFindAnotherOperator?.(rebookDraft(trip)) },
      )}
    />
  );
}

function ConfirmPanel({ icon, title, body, actionLabel, onConfirm, danger = false }) {
  useI18n();
  const [busy, setBusy] = useState(false);
  return (
    <section className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
      <span className={`flex h-12 w-12 items-center justify-center rounded-2xl ${danger ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-700"}`}>{createElement(icon, { size: 22 })}</span>
      <h2 className="mt-4 text-xl font-black text-slate-950">{translateUi(title)}</h2>
      <p className="mt-2 text-sm font-semibold leading-6 text-slate-600">{body}</p>
      <StepButton
        busy={busy}
        onClick={async () => { setBusy(true); await onConfirm(); setBusy(false); }}
        tone={danger ? "stop" : "primary"}
        label={actionLabel}
        busyLabel={t("urride.activeTrips.updating")}
        className="mt-5 h-12"
      />
    </section>
  );
}

function ShareLocationScreen({ trip }) {
  useI18n();
  const [status, setStatus] = useState(t("urride.activeTrips.shareTapPrompt"));
  const [shareUrl, setShareUrl] = useState("");
  const [busy, setBusy] = useState(false);

  async function shareLocation() {
    setBusy(true);
    setStatus(t("urride.activeTrips.shareGetting"));
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      const url = `https://www.google.com/maps?q=${coords.latitude},${coords.longitude}`;
      setShareUrl(url);
      try {
        if (navigator.share) await navigator.share({ title: t("urride.activeTrips.shareTitle"), text: t("urride.activeTrips.shareText"), url });
        else await navigator.clipboard.writeText(url);
        setStatus(navigator.share ? t("urride.activeTrips.shareShared") : t("urride.activeTrips.shareCopied"));
      } catch {
        setStatus(t("urride.activeTrips.shareReady"));
      } finally {
        setBusy(false);
      }
    }, () => {
      setStatus(t("urride.activeTrips.shareAllow"));
      setBusy(false);
    }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 12000 });
  }

  return (
    <section className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
      <FiShare2 className="text-emerald-700" size={24} />
      <h2 className="mt-3 text-xl font-black text-slate-950">{t("urride.activeTrips.shareHeading")}</h2>
      <p className="mt-2 text-sm font-semibold leading-6 text-slate-600">{translateUi(status)}</p>
      {/* Live, for a set time, to everyone on this trip. */}
      <TripLiveLocationControls trip={trip} role="passenger" className="mt-4" />
      {/* Or a one-off map link to anyone outside KunThai. */}
      <p className="mt-5 text-xs font-black uppercase tracking-[0.14em] text-slate-500">{t("liveSharing.orSendLink")}</p>
      {shareUrl ? <a href={shareUrl} target="_blank" rel="noreferrer" className="mt-3 block break-all rounded-xl bg-slate-50 p-3 text-xs font-bold text-emerald-700">{shareUrl}</a> : null}
      <button type="button" onClick={shareLocation} disabled={busy || !navigator.geolocation} className="mt-3 h-12 w-full rounded-2xl border border-gray-200 bg-white text-sm font-black text-slate-800 disabled:bg-gray-100">
        {busy ? t("urride.activeTrips.locating") : t("liveSharing.sendMapLink")}
      </button>
    </section>
  );
}

function EmergencyScreen({ trip, onOpen, onOpenEmergencyArea }) {
  useI18n();
  return (
    <section className="rounded-2xl border border-red-100 bg-white p-5 shadow-sm">
      <FiAlertTriangle className="text-red-700" size={25} />
      <h2 className="mt-3 text-xl font-black text-slate-950">{t("urride.activeTrips.urgentHelp")}</h2>
      <p className="mt-2 text-sm font-semibold leading-6 text-slate-600">{t("urride.activeTrips.urgentBody")}</p>
      <div className="mt-5 grid gap-2">
        <button type="button" onClick={() => onOpenEmergencyArea?.(trip)} disabled={!onOpenEmergencyArea} className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-red-600 text-sm font-black text-white disabled:bg-gray-300"><FiAlertTriangle size={17} /> {t("urride.activeTrips.openSos")}</button>
        <button type="button" onClick={() => onOpen({ type: "contact", trip })} className="h-12 rounded-2xl border border-gray-200 text-sm font-black text-slate-700">{t("urride.activeTrips.contactOperator")}</button>
        <button type="button" onClick={() => onOpen({ type: "report", trip, priority: "urgent" })} className="h-12 rounded-2xl border border-red-100 bg-red-50 text-sm font-black text-red-700">{t("urride.activeTrips.sendUrgentReport")}</button>
      </div>
    </section>
  );
}

function ParcelPickupCard({ trip, onOpen }) {
  useI18n();
  const { tracking, position } = useParcelTracking(trip);
  const operatorName = trip.fleet?.operatorName || trip.fleet?.fleetName || t("urride.activeTrips.operatorFallback");
  return (
    <section className="mt-4 rounded-2xl border border-emerald-100 bg-emerald-50 p-4" data-testid="parcel-pickup">
      <p className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.16em] text-emerald-700"><FiTruck size={14} />{t("urrideParcel.riderOnTheWay")}</p>
      <p className="mt-1 text-sm font-semibold text-slate-700">{t("urrideParcel.riderOnTheWayBody", { operator: operatorName })}</p>
      {tracking?.pickupCode ? <HandoverCode label={t("urrideParcel.yourPickupCode")} code={tracking.pickupCode} hint={t(tracking.giverIsMe ? "urrideParcel.pickupCodeHint" : "urrideDelivery.people.giveHint")} /> : null}
      <ParcelPersonLine className="mt-3" trip={trip} tracking={tracking} role="giver" operatorName={operatorName} />
      <button type="button" onClick={onOpen} className="kt-touchable mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-4 text-sm font-black text-white">
        <FiMapPin size={17} />
        {t("urrideParcel.seeRider")}
      </button>
      {!position ? <p className="mt-2 text-xs font-bold text-slate-500">{t("urrideParcel.noLocationYet")}</p> : null}
    </section>
  );
}

function HandoverCode({ label, code, hint }) {
  useI18n();
  return (
    <div className="mt-3 rounded-2xl border border-dashed border-emerald-300 bg-white px-4 py-3" data-testid="parcel-handover-code">
      <p className="text-[11px] font-black uppercase tracking-[0.16em] text-emerald-700">{label}</p>
      <p className="mt-1 text-3xl font-black tracking-[0.4em] text-slate-950">{code}</p>
      <p className="mt-1 text-xs font-semibold leading-5 text-slate-600">{hint}</p>
    </div>
  );
}

function ParcelTrackScreen({ trip, onOpen, onOpenParcelMap }) {
  useI18n();
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  const { tracking, position } = useParcelTracking(trip);
  const operatorName = trip.fleet?.operatorName || trip.fleet?.fleetName || t("urride.activeTrips.operatorFallback");
  const pickupPhase = isParcelPickupPhase(trip, clock);
  const delivered = trip.rawStatus === "completed";
  const lastSeen = position ? formatLastSeen(position.at, clock) : "";

  if (delivered) {
    return (
      <div className="grid gap-4" data-testid="parcel-track-screen">
        <section className="rounded-2xl border border-emerald-100 bg-emerald-50 p-4 shadow-sm">
          <p className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.16em] text-emerald-700"><FiCheckCircle size={14} />{t("urrideParcel.parcelDelivered")}</p>
          <h2 className="mt-1 text-lg font-black text-slate-950">{trip.title}</h2>
          <p className="mt-1 text-sm font-semibold leading-6 text-slate-700">{t("urrideParcel.deliveredBody")}</p>
          <TripProgress trip={trip} />
          <div className="mt-3 grid gap-2 sm:grid-cols-3">
            <button type="button" onClick={() => onOpen({ type: "report" })} className="h-11 rounded-xl border border-red-100 bg-white text-sm font-black text-red-700">{t("urride.activeTrips.reportOperator")}</button>
            <button type="button" onClick={() => onOpen({ type: "review" })} className="h-11 rounded-xl bg-emerald-600 text-sm font-black text-white">{t("urride.activeTrips.ratePerformance")}</button>
            <SaveOperatorButton fleet={trip.fleet} className="flex h-11 items-center justify-center gap-2 rounded-xl border border-rose-200 bg-white px-3 text-sm font-black text-rose-700 disabled:border-emerald-200 disabled:bg-emerald-50 disabled:text-emerald-700" />
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="grid gap-4" data-testid="parcel-track-screen">
      <section className="rounded-2xl border border-emerald-100 bg-white p-4 shadow-sm">
        <p className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.16em] text-emerald-700">
          <FiPackage size={14} />
          {pickupPhase ? t("urrideParcel.riderOnTheWay") : trip.rawStatus === "paused" ? t("urride.liveTrip.paused") : t("urrideParcel.itemCollected")}
        </p>
        <h2 className="mt-1 text-lg font-black text-slate-950">
          {pickupPhase ? t("urrideParcel.riderOnTheWayBody", { operator: operatorName }) : t("urrideParcel.onTheWay", { operator: operatorName })}
        </h2>
        <TripProgress trip={trip} />
        <p className="mt-3 flex items-center gap-2 text-xs font-bold text-slate-500">
          <FiClock size={14} />
          {lastSeen ? t("urrideParcel.lastSeen", { time: lastSeen }) : t("urrideParcel.noLocationYet")}
        </p>
        {pickupPhase && tracking?.pickupCode ? <HandoverCode label={t("urrideParcel.yourPickupCode")} code={tracking.pickupCode} hint={t(tracking.giverIsMe ? "urrideParcel.pickupCodeHint" : "urrideDelivery.people.giveHint")} /> : null}
        {!pickupPhase && tracking?.dropoffCode ? <HandoverCode label={t("urrideParcel.dropoffCode")} code={tracking.dropoffCode} hint={t("urrideParcel.dropoffCodeHint")} /> : null}
      </section>
      {pickupPhase ? null : <LiveTripMetric trip={trip} />}
      <div className="grid gap-2 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => onOpenParcelMap?.(trip, position)}
          disabled={!position || !onOpenParcelMap}
          className="kt-touchable flex h-12 items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-4 text-sm font-black text-white disabled:bg-gray-300"
        >
          <FiMapPin size={17} />
          {pickupPhase ? t("urrideParcel.seeRider") : t("urrideParcel.viewOnMap")}
        </button>
        <button type="button" onClick={() => onOpen({ type: "contact" })} className="kt-touchable flex h-12 items-center justify-center gap-2 rounded-2xl border border-gray-200 bg-white px-4 text-sm font-black text-slate-700">
          <FiPhone size={17} />
          {t("urride.activeTrips.contactOperator")}
        </button>
      </div>
      <div className="grid gap-2">
        {pickupPhase ? <ParcelPersonLine trip={trip} tracking={tracking} role="giver" operatorName={operatorName} /> : null}
        <ParcelPersonLine trip={trip} tracking={tracking} role="receiver" operatorName={operatorName} />
      </div>
      <div className="grid gap-2 text-sm text-gray-600 md:grid-cols-2">
        <InfoLine icon={FiMapPin} label={t("urride.activeTrips.linePickup")} text={trip.pickup} />
        <InfoLine icon={FiNavigation} label={t("urride.activeTrips.lineDropoff")} text={trip.destination} />
        {trip.receiverName ? <InfoLine icon={FiUser} label={t("urrideDelivery.to")} text={trip.receiverName} /> : null}
      </div>
    </div>
  );
}

function ContactOperatorScreen({ trip }) {
  useI18n();
  const phone = trip.fleet?.operatorPhone;
  return (
    <section className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
      <FiPhone className="text-emerald-700" size={24} />
      <h2 className="mt-3 text-xl font-black text-slate-950">{t("urride.activeTrips.contactOperator")}</h2>
      <p className="mt-2 text-sm font-semibold text-slate-600">{trip.fleet?.operatorName || trip.fleet?.fleetName || t("urride.activeTrips.assignedOperator")}</p>
      <div className="mt-3">
        <AiAssistButton
          size="md"
          label={t("ai.urride.draftMessage")}
          getRequest={() => ({
            surface: "urride",
            screen: "passenger contact operator",
            title: t("ai.urride.messageTitle"),
            askTask: "urride.message_draft",
            askPlaceholder: t("ai.urride.messagePlaceholder"),
            buildAskInput: (situation) => ({ situation, from: "passenger", trip: tripFactsForAi(trip) }),
            prompts: [t("ai.urride.passengerPrompt1"), t("ai.urride.passengerPrompt2"), t("ai.urride.passengerPrompt3")],
          })}
        />
      </div>
      {phone ? <a href={`tel:${phone}`} className="mt-5 flex h-12 items-center justify-center gap-2 rounded-2xl bg-emerald-600 text-sm font-black text-white"><FiPhone size={17} /> {t("urride.activeTrips.callPhone", { phone })}</a> : <p className="mt-5 rounded-xl bg-amber-50 p-3 text-sm font-bold text-amber-700">{t("urride.activeTrips.noPhone")}</p>}
    </section>
  );
}

function ReportScreen({ trip, priority = "high", onSubmit }) {
  useI18n();
  const [body, setBody] = useState(t("urride.activeTrips.reportSeed", { title: trip.title, pickup: trip.pickup, destination: trip.destination }));
  const [busy, setBusy] = useState(false);
  return (
    <section className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
      <FiFlag className="text-red-700" size={24} />
      <h2 className="mt-3 text-xl font-black text-slate-950">{t("urride.activeTrips.reportThis")}</h2>
      <p className="mt-2 text-sm font-semibold leading-6 text-slate-600">{t("urride.activeTrips.reportHint")}</p>
      <div className="mt-3">
        <AiAssistButton
          size="md"
          label={t("ai.urride.helpWriteReport")}
          getRequest={() => ({
            surface: "urride",
            screen: "passenger trip report",
            title: t("ai.urride.reportTitle"),
            sourceLabel: t("ai.urride.yourReport"),
            text: body,
            hidePrompts: true,
            hideAsk: true,
            actions: ["urride.support_draft", "urride.lost_item_draft", "text.improve", "text.translate"],
            buildInput: (task) =>
              task === "urride.support_draft" || task === "urride.lost_item_draft"
                ? { notes: body, trip: tripFactsForAi(trip), kind: task === "urride.lost_item_draft" ? "lost_item" : "report" }
                : {},
            onInsert: (text) => setBody(String(text || "")),
          })}
        />
      </div>
      <textarea value={body} onChange={(event) => setBody(event.target.value)} rows={6} className="mt-4 w-full resize-none rounded-2xl border border-gray-200 bg-gray-50 px-3 py-3 text-sm font-semibold outline-none focus:border-emerald-500" />
      <button type="button" disabled={busy} onClick={async () => { setBusy(true); await onSubmit({ tripId: trip.id, fleetId: trip.fleetId, topic: priority === "urgent" ? "Urgent trip report" : "Trip report", priority, body }); setBusy(false); }} className="mt-4 h-12 w-full rounded-2xl bg-red-600 text-sm font-black text-white disabled:opacity-50">
        {busy ? t("urride.activeTrips.sending") : t("urride.activeTrips.sendReport")}
      </button>
    </section>
  );
}

function ReviewScreen({ trip, onSubmit }) {
  useI18n();
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <section className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
      <FiStar className="text-yellow-500" size={24} />
      <h2 className="mt-3 text-xl font-black text-slate-950">{t("urride.activeTrips.ratePerformance")}</h2>
      <div className="mt-4 grid grid-cols-5 gap-2">
        {[1, 2, 3, 4, 5].map((score) => <button key={score} type="button" onClick={() => setRating(score)} className={`h-11 rounded-2xl border ${rating >= score ? "border-yellow-200 bg-yellow-50 text-yellow-700" : "border-gray-200 text-gray-400"}`}><FiStar className="mx-auto" size={18} /></button>)}
      </div>
      <textarea value={comment} onChange={(event) => setComment(event.target.value)} rows={5} placeholder={t("urride.activeTrips.reviewPlaceholder")} className="mt-4 w-full resize-none rounded-2xl border border-gray-200 bg-gray-50 px-3 py-3 text-sm font-semibold outline-none focus:border-emerald-500" />
      <button type="button" disabled={busy} onClick={async () => { setBusy(true); await onSubmit({ trip, rating, comment }); setBusy(false); }} className="mt-4 h-12 w-full rounded-2xl bg-emerald-600 text-sm font-black text-white disabled:opacity-50">
        {busy ? t("urride.activeTrips.submitting") : t("urride.activeTrips.submitReview")}
      </button>
    </section>
  );
}

function CompletionNotice({ trip, onReport, onReview }) {
  useI18n();
  return (
    <section className="mb-4 rounded-2xl border border-emerald-100 bg-emerald-50 p-4 shadow-sm">
      <p className="text-xs font-black uppercase tracking-[0.16em] text-emerald-700">{t("urride.activeTrips.tripEndedNotice")}</p>
      <h2 className="mt-1 text-base font-black text-slate-950">{trip.title}</h2>
      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        <button type="button" onClick={onReport} className="h-11 rounded-xl border border-red-100 bg-white text-sm font-black text-red-700">{t("urride.activeTrips.reportOperator")}</button>
        <button type="button" onClick={onReview} className="h-11 rounded-xl bg-emerald-600 text-sm font-black text-white">{t("urride.activeTrips.ratePerformance")}</button>
        <SaveOperatorButton fleet={trip.fleet} className="flex h-11 items-center justify-center gap-2 rounded-xl border border-rose-200 bg-white px-3 text-sm font-black text-rose-700 disabled:border-emerald-200 disabled:bg-emerald-50 disabled:text-emerald-700" />
      </div>
    </section>
  );
}

function TripProgress({ trip, pending = "" }) {
  return <TripStageLine className="mt-4" status={trip.rawStatus} kind={trip.tripType} pending={pending} />;
}

function InfoLine({ icon, label, text }) {
  useUiLocale();
  return <div className="flex min-w-0 items-center gap-2 rounded-xl bg-gray-50 px-3 py-2">{createElement(icon, { size: 15, className: "shrink-0 text-gray-500" })}<span className="min-w-0"><span className="mr-1 text-xs font-black uppercase text-gray-400">{translateUi(label)}:</span><span className="break-words font-semibold text-gray-700">{translateUi(text)}</span></span></div>;
}

function ActionButton({ label, icon, primary, danger, onClick, fullWidth = false }) {
  useUiLocale();
  return <button type="button" onClick={onClick} className={`${fullWidth ? "h-11 w-full" : "h-10"} rounded-2xl px-3 text-sm font-bold ${primary ? "bg-green-600 text-white" : danger ? "border border-red-100 bg-red-50 text-red-700" : "border border-gray-200 text-gray-700"}`}><span className="flex items-center justify-center gap-2">{icon ? createElement(icon, { size: 16 }) : null}{translateUi(label)}</span></button>;
}

function ActionRow({ icon, label, detail, onClick, danger = false }) {
  useUiLocale();
  return <button type="button" onClick={onClick} className={`kt-touchable flex items-center gap-3 rounded-2xl border p-3 text-left ${danger ? "border-red-100 bg-red-50" : "border-gray-100 bg-gray-50 hover:border-emerald-200 hover:bg-emerald-50"}`}><span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white ${danger ? "text-red-700" : "text-emerald-700"}`}>{createElement(icon, { size: 18 })}</span><span><span className="block text-sm font-black text-slate-950">{translateUi(label)}</span><span className="mt-0.5 block text-xs font-semibold text-slate-500">{translateUi(detail)}</span></span></button>;
}

function EmptyState({ title, body }) {
  useUiLocale();
  return <div className="rounded-2xl border border-gray-100 bg-white p-6 text-center shadow-sm"><FiCheckCircle className="mx-auto text-gray-400" size={34} /><h2 className="mt-3 text-base font-black text-gray-950">{translateUi(title)}</h2><p className="mt-2 text-sm font-semibold text-gray-500">{body}</p></div>;
}
