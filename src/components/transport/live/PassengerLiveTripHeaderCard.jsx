import { createElement, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useBackToClose } from "../../../Backend/hooks/useBrowserBack";
import {
  FiAlertTriangle,
  FiCheckCircle,
  FiMapPin,
  FiFlag,
  FiMoreHorizontal,
  FiNavigation,
  FiPackage,
  FiPause,
  FiPhone,
  FiPlay,
  FiShare2,
  FiShield,
  FiX,
  FiXCircle,
} from "react-icons/fi";

import { showToast } from "../../../Backend/services/toastService";
import {
  confirmTransportTripStart,
  declineTransportTripStart,
} from "../../services/bookingService";
import {
  dismissDeliveredParcel,
  movedPassengerTrip,
  subscribePassengerTrips,
} from "../../services/passengerTransportService";
import { markUrrideCardsChanged, onUrrideCards, readUrrideCards } from "../../services/urrideCardCache";
import { loadPassengerCards } from "../../services/urrideCardLoaders";
import LiveTripMetric from "./LiveTripMetric";
import SaveOperatorButton from "../SaveOperatorButton";
import { isParcelPickupPhase, useParcelTracking } from "./useParcelTracking";
import ParcelPersonLine from "./ParcelPersonLine";
import { useTransportPassengerSetting } from "../shared/useTransportPassengerSetting";
import useNowTick from "../shared/useNowTick";
import StepButton from "../shared/StepButton";
import TripStageLine from "../shared/TripStageLine";
import { isTripWorkingNow } from "../shared/tripTiming";
import { useI18n, t } from "../../../i18n";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../i18n/index.js";
import { shortErrorToast } from "../../../Backend/services/friendlyErrorService";
import { useDashboardResumeHold } from "../../../Backend/hooks/useDashboardResumeHold";

function isHeaderTrip(trip, now) {
  // A delivery shows from acceptance (for one booked for later, once the
  // rider is working on it): the rider is on the way to pick up.
  return ["start_requested", "in_progress", "paused"].includes(trip.rawStatus) || isParcelPickupPhase(trip, now);
}

// A booking just sent, or accepted and on its way: on the home from the first
// moment, so nobody wonders whether it went out.
function isWaitingTrip(trip, now) {
  if (["requested", "waiting_operator", "pending_confirmation"].includes(trip.rawStatus)) return true;
  return ["accepted", "arrived"].includes(trip.rawStatus) && isTripWorkingNow(trip, now);
}

export default function PassengerLiveTripHeaderCard({ onOpenTrips }) {
  useI18n();
  // The trips as last loaded on this phone: the card is there with the first
  // picture of the UrRide home (after a restart too) while they load again.
  const [trips, setTrips] = useState(() => readUrrideCards("passenger") || []);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuClosing, setMenuClosing] = useState(false);
  // The answer being saved: "in_progress" (start) or "arrived" (not yet).
  const [pending, setPending] = useState("");
  const safetyReminders = useTransportPassengerSetting("safetyReminders");
  const menuRef = useRef(null);
  const menuButtonRef = useRef(null);
  const closeTimerRef = useRef(null);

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

  useBackToClose(menuOpen, () => closeMenu(), "transport-live-trip-menu");

  const openMenu = useCallback(() => {
    clearCloseTimer();
    setMenuClosing(false);
    setMenuOpen(true);
  }, [clearCloseTimer]);

  const toggleMenu = useCallback(() => {
    if (menuOpen && !menuClosing) closeMenu();
    else openMenu();
  }, [closeMenu, menuClosing, menuOpen, openMenu]);

  // Live trips, then deliveries the operator just closed (shown only when
  // nothing is live). Each newer answer reaches the card through
  // onUrrideCards below; an older one is dropped (urrideCardCache.js).
  const refresh = useCallback((options) => {
    loadPassengerCards(options).catch(() => {
      // No connection for a moment: the trip on screen stays.
    });
  }, []);

  useEffect(() => {
    const stopListening = onUrrideCards("passenger", "", (next) => setTrips(Array.isArray(next) ? next : []));
    // The read started while KunThai opened, if it is still on its way.
    refresh({ reuse: true });
    const stopLive = subscribePassengerTrips(() => refresh(), { onJoined: () => refresh() });
    // Live updates stop while the phone sleeps: look again on coming back.
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const onBooked = () => refresh();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("transport-booking-created", onBooked);
    window.addEventListener("transport-trip-updated", onBooked);
    return () => {
      stopListening();
      stopLive();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("transport-booking-created", onBooked);
      window.removeEventListener("transport-trip-updated", onBooked);
    };
  }, [refresh]);

  const now = useNowTick();
  const trip = useMemo(
    () => trips.find((item) => isHeaderTrip(item, now)) || trips.find((item) => isWaitingTrip(item, now)) || trips.find((item) => item.tripType === "delivery" && item.rawStatus === "completed") || null,
    [trips, now],
  );
  const parcelMoving = trip?.tripType === "delivery" && ["in_progress", "paused"].includes(trip.rawStatus);
  const { tracking } = useParcelTracking(parcelMoving || isParcelPickupPhase(trip, now) ? trip : null);
  // A passenger on a live trip is never sent back to a dashboard on return.
  useDashboardResumeHold(Boolean(trip) && isHeaderTrip(trip, now), "passenger-live-trip");

  useEffect(() => {
    closeMenu(true);
  }, [closeMenu, trip?.id, trip?.rawStatus]);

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

  async function run(action, step) {
    setPending(step);
    try {
      const row = await action(trip.id);
      // The answer shows at once; lists asked for before it are older.
      markUrrideCardsChanged("passenger");
      setTrips((current) => current.map((item) => (item.id === trip.id ? movedPassengerTrip(item, row) : item)));
      showToast(step === "in_progress" ? "Your trip has started" : "Trip start cancelled", "success");
      refresh();
    } catch (error) {
      showToast(shortErrorToast(error, "Couldn't update trip"), "danger");
    } finally {
      setPending("");
    }
  }

  function openAction(type) {
    closeMenu(true);
    onOpenTrips?.({ tripId: trip.id, type });
  }

  if (!trip) return null;

  const operatorName = trip.fleet?.operatorName || trip.fleet?.fleetName || t("urride.liveTrip.operatorFallback");
  const paused = trip.rawStatus === "paused";
  // A delivery goes live when the operator collects the item.
  const isDelivery = trip.tripType === "delivery";

  if (isDelivery && trip.rawStatus === "completed") {
    return (
      <section className="relative mx-3 mt-3 rounded-[28px] border border-emerald-100 bg-white p-4 shadow-[0_18px_48px_rgba(15,23,42,0.08)] sm:mx-5" data-testid="header-parcel-delivered">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.18em] text-emerald-700"><FiCheckCircle size={14} />{t("urrideParcel.parcelDelivered")}</p>
            <h2 className="mt-1 break-words text-base font-black text-slate-950">{trip.title}</h2>
            <p className="mt-1 text-xs font-bold leading-5 text-slate-500">{t("urrideParcel.deliveredBody")}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              dismissDeliveredParcel(trip.id);
              setTrips((current) => current.filter((item) => item.id !== trip.id));
              refresh();
            }}
            className="kt-touchable flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600"
            aria-label={t("urrideParcel.notNow")}
          >
            <FiX size={16} />
          </button>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          <button type="button" onClick={() => openAction("review")} className="kt-touchable h-11 rounded-xl bg-emerald-600 px-2 text-xs font-black text-white">{t("urride.activeTrips.ratePerformance")}</button>
          <SaveOperatorButton fleet={trip.fleet} className="flex h-11 items-center justify-center gap-1 rounded-xl border border-rose-200 bg-white px-2 text-xs font-black text-rose-700 disabled:border-emerald-200 disabled:bg-emerald-50 disabled:text-emerald-700" />
          <button type="button" onClick={() => openAction("report")} className="kt-touchable h-11 rounded-xl border border-red-100 bg-red-50 px-2 text-xs font-black text-red-700">{t("urride.activeTrips.reportOperator")}</button>
        </div>
      </section>
    );
  }

  if (isParcelPickupPhase(trip, now)) {
    return (
      <section className="relative mx-3 mt-3 rounded-[28px] border border-emerald-100 bg-white p-4 shadow-[0_18px_48px_rgba(15,23,42,0.08)] sm:mx-5" data-testid="header-parcel-pickup">
        <p className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.18em] text-emerald-700"><FiPackage size={14} />{t("urrideParcel.riderOnTheWay")}</p>
        <h2 className="mt-1 break-words text-base font-black text-slate-950">{t("urrideParcel.riderOnTheWayBody", { operator: operatorName })}</h2>
        <TripStageLine className="mt-3" status={trip.rawStatus} kind="delivery" />
        {tracking?.pickupCode ? (
          <p className="mt-2 text-xs font-bold text-slate-600">
            {t("urrideParcel.yourPickupCode")}: <span className="text-lg font-black tracking-[0.3em] text-slate-950">{tracking.pickupCode}</span>
          </p>
        ) : null}
        <ParcelPersonLine className="mt-2" trip={trip} tracking={tracking} role="giver" operatorName={operatorName} />
        <button
          type="button"
          onClick={() => openAction("track")}
          className="kt-touchable mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-black text-white"
        >
          <FiMapPin size={16} />
          {t("urrideParcel.seeRider")}
        </button>
      </section>
    );
  }

  if (isWaitingTrip(trip, now)) {
    const waiting = !["accepted", "arrived"].includes(trip.rawStatus);
    const operatorPhone = waiting ? "" : trip.operatorPhone || trip.fleet?.operatorPhone || "";
    return (
      <section className="relative mx-3 mt-3 rounded-[28px] border border-gray-200 bg-white p-4 shadow-[0_18px_48px_rgba(15,23,42,0.08)] sm:mx-5" data-testid="header-booking-waiting" data-status={trip.rawStatus}>
        <h2 className="break-words text-base font-black text-slate-950">
          {waiting
            ? t(isDelivery ? "urrideDelivery.home.parcelSent" : "urrideDelivery.home.rideSent")
            : t(trip.rawStatus === "arrived" ? "urrideDelivery.home.operatorArrived" : "urrideDelivery.home.operatorComing", { operator: operatorName })}
        </h2>
        <p className="mt-0.5 truncate text-sm font-semibold text-slate-600">{t("urrideDelivery.home.toPlace", { place: trip.destination })}</p>
        <TripStageLine className="mt-4" status={trip.rawStatus} kind={trip.tripType} />
        <div className={`mt-4 grid gap-2 ${operatorPhone ? "grid-cols-2" : ""}`}>
          <button type="button" onClick={() => openAction("hub")} className="kt-touchable h-11 rounded-xl bg-slate-950 px-3 text-sm font-black text-white" data-testid="header-open-booking">
            {t("urrideDelivery.home.openBooking")}
          </button>
          {operatorPhone ? (
            <a href={`tel:${operatorPhone}`} className="kt-touchable flex h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm font-black text-slate-800">
              <FiPhone size={16} aria-hidden="true" />
              {t("urrideDelivery.home.callOperator")}
            </a>
          ) : null}
        </div>
      </section>
    );
  }

  return (
    <section className="relative mx-3 mt-3 overflow-visible rounded-[28px] border border-emerald-100 bg-white p-4 shadow-[0_18px_48px_rgba(15,23,42,0.08)] sm:mx-5">
      {trip.rawStatus === "start_requested" ? (
        <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-center">
          <div>
            <p className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.18em] text-emerald-700">
              <FiShield size={14} />
              {t("urride.liveTrip.startApproval")}
            </p>
            <h2 className="mt-1 text-base font-black text-slate-950">{t("urride.liveTrip.wantsToStart", { operator: operatorName })}</h2>
            <p className="mt-1 text-xs font-bold text-slate-500">{t("urride.liveTrip.confirmHint")}</p>
            <TripStageLine className="mt-3" status={trip.rawStatus} kind={trip.tripType} pending={pending} />
            {/* Settings → UrRide → Safety reminders. */}
            {safetyReminders ? (
              <div className="mt-3 rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2.5">
                <p className="text-[11px] font-black uppercase tracking-[0.14em] text-amber-800">{t("urride.liveTrip.reminderTitle")}</p>
                <ul className="mt-1.5 grid gap-1 text-xs font-bold leading-5 text-amber-900">
                  <li>• {t("urride.liveTrip.reminderPlate")}</li>
                  <li>• {t("urride.liveTrip.reminderFare")}</li>
                  <li>• {t("urride.liveTrip.reminderProof")}</li>
                </ul>
              </div>
            ) : null}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <StepButton
              onClick={() => run(confirmTransportTripStart, "in_progress")}
              busy={pending === "in_progress"}
              disabled={Boolean(pending)}
              icon={FiPlay}
              label={t("urride.liveTrip.start")}
              busyLabel={t("urrideDelivery.doing.starting")}
              data-testid="header-start"
            />
            <StepButton
              onClick={() => run(declineTransportTripStart, "arrived")}
              busy={pending === "arrived"}
              disabled={Boolean(pending)}
              tone="danger"
              icon={FiX}
              label={t("urride.liveTrip.cancel")}
              busyLabel={t("urrideDelivery.doing.cancelling")}
            />
          </div>
        </div>
      ) : (
        <>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.18em] text-emerald-700">
                <FiNavigation size={14} />
                {t("urride.liveTrip.tripUpdated")}
              </p>
              <h2 className="mt-1 break-words text-lg font-black leading-tight text-slate-950">{trip.title}</h2>
              <p className="mt-1 text-xs font-bold text-slate-500">
                {t("urride.liveTrip.statusLine", { operator: operatorName, status: paused ? t("urride.liveTrip.paused") : isDelivery ? t("urrideParcel.itemCollected") : t("urride.liveTrip.inProgress") })}
              </p>
            </div>

            <button
              ref={menuButtonRef}
              type="button"
              onClick={toggleMenu}
              className="kt-touchable flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-slate-950 text-white shadow-sm"
              aria-expanded={menuOpen}
              aria-label={t("urride.liveTrip.safetyActionsAria")}
            >
              <FiMoreHorizontal size={18} />
            </button>
          </div>

          <div className="mt-3">
            <LiveTripMetric trip={trip} compact />
          </div>

          {isDelivery && tracking?.dropoffCode ? (
            <p className="mt-3 text-xs font-bold text-slate-600">
              {t("urrideParcel.dropoffCode")}: <span className="text-lg font-black tracking-[0.3em] text-slate-950">{tracking.dropoffCode}</span>
            </p>
          ) : null}
          {isDelivery ? (
            <button
              type="button"
              onClick={() => openAction("track")}
              data-testid="header-track-parcel"
              className="kt-touchable mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-black text-white"
            >
              <FiPackage size={16} />
              {t("urrideParcel.trackParcel")}
            </button>
          ) : null}

          {menuOpen || menuClosing ? (
            <div
              ref={menuRef}
              className={`absolute right-4 top-14 z-40 w-[min(86vw,390px)] rounded-[24px] border border-slate-100 bg-slate-950 p-3 text-white shadow-2xl shadow-slate-950/25 ${
                menuClosing ? "kt-live-actions-pop-out pointer-events-none" : "kt-live-actions-pop"
              }`}
            >
              <div className="mb-3 rounded-2xl bg-white/10 px-3 py-2">
                <p className="text-[11px] font-black uppercase tracking-[0.16em] text-emerald-200">{t("urride.liveTrip.safetyReady")}</p>
                <p className="mt-1 text-xs font-semibold leading-5 text-slate-200">
                  {t("urride.liveTrip.chooseAction")}
                </p>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {isDelivery ? null : <PassengerAction icon={paused ? FiPlay : FiPause} label={paused ? t("urride.liveTrip.continueTrip") : t("urride.liveTrip.pauseTrip")} onClick={() => openAction("pause")} />}
                <PassengerAction icon={FiShare2} label={t("urride.liveTrip.shareLocation")} onClick={() => openAction("share")} />
                <PassengerAction icon={FiPhone} label={t("urride.liveTrip.contactOperator")} onClick={() => openAction("contact")} />
                <PassengerAction icon={FiAlertTriangle} label={t("urride.liveTrip.emergency")} danger onClick={() => openAction("emergency")} />
                <PassengerAction icon={FiFlag} label={t("urride.liveTrip.report")} onClick={() => openAction("report")} />
                {isDelivery ? null : <PassengerAction icon={FiXCircle} label={t("urride.liveTrip.endTrip")} danger onClick={() => openAction("end")} />}
              </div>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

function PassengerAction({ icon, label, danger = false, onClick }) {
  useUiLocale();
  return (
    <button
      type="button"
      onClick={onClick}
      className={`kt-touchable flex h-11 items-center gap-2 rounded-2xl px-3 text-left text-xs font-black transition ${
        danger ? "bg-red-500/15 text-red-100 hover:bg-red-500/25" : "bg-white/10 text-white hover:bg-white/15"
      }`}
    >
      {createElement(icon, { size: 16 })}
      <span className="min-w-0 truncate">{translateUi(label)}</span>
    </button>
  );
}
