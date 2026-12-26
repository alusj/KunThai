import { useEffect, useState } from "react";
import { FiAlertTriangle, FiCalendar, FiCheck, FiNavigation, FiPackage, FiPhone, FiShield } from "react-icons/fi";

import { FRONT_PICTURE_KINDS } from "../../../Backend/services/frontPictureService";
import { getCountryCurrencyCode } from "../../../data/globalCountryProfiles";
import { t, uiText as translateUi, useI18n } from "../../../i18n/index.js";
import FrontPictureView from "../../shared/frontPicture/FrontPictureView";
import { formatClock, requestSecondsLeft } from "../../services/broadcastBookingModels";
import { sendDropoffCode } from "../../services/parcelHandoverService";
import { useLateHourGate } from "../booking/useLateHourGate";
import TripLiveLocationControls from "../live/TripLiveLocationControls";
import { formatTripPickupTime } from "../shared/pickupTime";
import StepButton from "../shared/StepButton";
import TripStageLine from "../shared/TripStageLine";
import { isLaterPickup, isTripWorkingNow, onTheWayState, requestClash, tripPickupTime } from "../shared/tripTiming";
import MiniRow from "./MiniRow";

// One booking as the operator answers it: accept or decline, then each step of
// the trip. Shown in the dashboard's requests, on the UrRide home (`compact`)
// and, read-only, to a company. A tapped step answers at once: the trip line
// moves, the button spins, and if saving fails both go back.
export default function OperatorTripRequestCard({ passenger, account, isActive, readOnly = false, hideReadOnlyNote = false, ringed = false, compact = false, now = null, otherTrips = [], onUpdateTrip, onViewRoute }) {
  useI18n();
  const clockNow = now ?? Date.now();
  // Booked for later and the operator hasn't left yet: no Arrived / Collected
  // steps and no live location until they tap "I'm on my way".
  const isUpcoming = (passenger.status || "requested") === "accepted" && !isTripWorkingNow(passenger, clockNow);
  const onTheWay = onTheWayState(passenger, clockNow);
  const clash = readOnly ? null : requestClash(passenger, otherTrips, clockNow);
  const clashTime = clash?.trip ? formatTripPickupTime(new Date(tripPickupTime(clash.trip)).toISOString()) : "";
  const [fareAmount, setFareAmount] = useState("");
  // The step being saved ("" when none).
  const [pending, setPending] = useState("");
  const busy = Boolean(pending);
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
  const receiverName = isDelivery ? passenger.raw?.receiver_name || "" : "";
  // Someone else hands the parcel over at the pickup.
  const handoverName = isDelivery && passenger.raw?.sender_name && passenger.raw?.passenger_name !== passenger.raw.sender_name
    ? passenger.raw.passenger_name || ""
    : "";
  const stepTone = isDelivery ? "parcel" : "primary";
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
    if (busy) return;
    setPending(nextStatus);
    try {
      // Accepting a trip in the evening, at night or early morning (local time
      // where the pickup is) shows the operator's safety card first.
      if (nextStatus === "accepted") {
        const proceed = await confirmLateHour({
          country: passenger.raw?.country_iso || account?.form?.countryCode || account?.form?.country || "",
          longitude: passenger.raw?.pickup_longitude ?? null,
          delivery: isDelivery,
        });
        if (!proceed) return;
      }
      await onUpdateTrip(passenger, nextStatus, patch);
    } finally {
      setPending("");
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
      setResendClock(Date.now());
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
    if (handoverCode.length !== 4 || busy) return;
    const step = codeStep === "pickup" ? "parcel_collected" : "parcel_delivered";
    setPending(step);
    setCodeError("");
    try {
      const outcome = await onUpdateTrip(passenger, step, { code: handoverCode });
      if (outcome?.ok) {
        setCodeStep("");
        return;
      }
      if (outcome?.reason === "locked") setCodeError(t("urrideParcel.codeLocked"));
      else if (outcome?.reason === "expired") setCodeError(t("urrideDropoffCode.expired"));
      else if (outcome?.reason === "wrong_code") setCodeError(t("urrideParcel.wrongCode", { count: outcome.attemptsLeft ?? 0 }));
      setHandoverCode("");
    } finally {
      setPending("");
    }
  }

  const codePanel = codeStep ? (
    <div className="mt-4 rounded-2xl border border-emerald-100 bg-white p-3" data-testid="operator-handover-code">
      <p className="text-xs font-black uppercase tracking-wide text-emerald-700">
        {codeStep === "pickup" ? t("urrideParcel.itemCollected") : t("urrideParcel.delivered")}
      </p>
      <p className="mt-1 text-xs font-bold leading-5 text-gray-600" data-testid={codeStep === "dropoff" ? "operator-dropoff-code-hint" : undefined}>
        {codeStep === "pickup"
          ? (handoverName ? t("urrideDelivery.people.askPickup", { name: handoverName }) : t("urrideParcel.enterPickupCode"))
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
        <StepButton
          onClick={submitHandoverCode}
          busy={busy}
          disabled={handoverCode.length !== 4}
          tone="parcel"
          label={t("urrideParcel.confirm")}
          busyLabel={t("urrideDelivery.doing.checkingCode")}
          data-testid="operator-confirm-code"
        />
        <button
          type="button"
          onClick={() => setCodeStep("")}
          disabled={busy}
          className="h-11 rounded-2xl border border-gray-200 bg-white px-4 text-sm font-black text-gray-700"
        >
          {t("urrideParcel.notNow")}
        </button>
      </div>
    </div>
  ) : null;

  // The short card offers one call: the sender until the parcel is collected,
  // then the receiver.
  const shortReceiverCall = compact && Boolean(receiverPhone) && (isInProgress || isPaused);
  const contactButtons = (
    <div className={`grid gap-2 ${compact ? "mt-2 grid-cols-2" : "mt-4 sm:grid-cols-2"}`}>
      <button
        type="button"
        onClick={onViewRoute}
        disabled={!passenger.pickup || !passenger.destination}
        className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-green-200 bg-white px-4 text-sm font-black text-green-700 transition hover:bg-green-50 disabled:border-gray-200 disabled:text-gray-400"
      >
        <FiNavigation size={17} />
        {t("urride.opDash.viewRoute")}
      </button>
      {shortReceiverCall ? null : <a
        href={passengerPhone ? `tel:${passengerPhone}` : undefined}
        aria-disabled={!passengerPhone}
        className={`flex h-11 w-full items-center justify-center gap-2 rounded-2xl text-center text-sm font-black leading-4 transition ${compact ? "px-2" : "px-4"} ${
          passengerPhone
            ? compact ? "border border-slate-200 bg-white text-slate-800" : "border border-slate-200 bg-slate-950 text-white hover:bg-slate-800"
            : "pointer-events-none border border-gray-200 bg-gray-100 text-gray-400"
        }`}
      >
        <FiPhone size={17} className="shrink-0" />
        {isDelivery && passengerPhone ? t("urrideDelivery.op.callSender") : passengerPhone ? t("urride.opDash.callPassenger") : t("urride.opDash.noPassengerPhone")}
      </a>}
      {receiverPhone && !isWaiting && (!compact || shortReceiverCall) ? (
        <a href={`tel:${receiverPhone}`} data-testid="operator-call-receiver" className={`flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 text-sm font-black text-slate-800 ${compact ? "" : "sm:col-span-2"}`}>
          <FiPhone size={16} />
          {t("urrideParcel.callReceiver")}
        </a>
      ) : null}
    </div>
  );

  return (
    <article
      data-request-trip-id={passenger.id}
      className={compact ? "px-1 pb-1" : `rounded-2xl border bg-gray-50 px-4 py-4 transition-shadow duration-500 ${
        ringed ? "border-green-400 shadow-[0_0_0_4px_rgba(16,185,129,0.28)]" : "border-gray-100"
      }`}
    >
      {lateHourWarning}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-base font-black text-gray-950">{passenger.name}</h3>
          {isDelivery ? (
            <>
              <p className="mt-0.5 text-sm font-bold text-gray-600">{t("urrideDelivery.op.sends")}</p>
              {passenger.raw?.sender_confirmed_at && !(compact && !isWaiting) ? (
                <p className="mt-1 flex items-start gap-1.5 text-xs font-bold leading-5 text-emerald-700" data-testid="operator-sender-confirmed">
                  <FiShield size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                  {t("urrideDelivery.op.senderConfirmed")}
                </p>
              ) : null}
            </>
          ) : compact ? null : (
            <>
              <p className="mt-1 text-sm font-semibold text-gray-600">{passenger.route}</p>
              <p className="mt-1 text-xs font-black uppercase tracking-wide text-green-700">{t("urride.opDash.bookByLine", { type: passenger.requestType, method: passenger.bookingMethod })}</p>
            </>
          )}
        </div>
        {compact ? (
          <span className="shrink-0 text-end">
            <span className="block text-base font-black text-gray-950">{passenger.fare}</span>
            <span className="mt-0.5 block text-xs font-bold text-gray-600">{formatTripPickupTime(passenger.raw?.scheduled_at)}</span>
          </span>
        ) : <div className="flex shrink-0 flex-col items-end gap-1.5">
          <span className={`rounded-full px-3 py-1 text-xs font-black ${status === "cancelled" ? "bg-red-50 text-red-700" : isWaiting ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"}`}>
            {translateUi(statusLabel)}
          </span>
          {passenger.time ? <span className="text-[11px] font-bold text-gray-400">{passenger.time}</span> : null}
        </div>}
      </div>

      {/* On the home a request shows only what decides it: Accept stays on
          the first screen. */}
      {status === "cancelled" || broadcastExpired || (compact && isWaiting) ? null : (
        <TripStageLine className="mt-4" status={status} kind={isDelivery ? "delivery" : "ride"} pending={pending} />
      )}

      {isDelivery && passenger.packageDescription ? (
        <p className="mt-3 flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm font-bold leading-5 text-gray-900" data-testid="operator-parcel-line">
          <FiPackage size={17} className="mt-0.5 shrink-0 text-amber-700" aria-hidden="true" />
          <span className="min-w-0 break-words">{passenger.packageDescription}</span>
        </p>
      ) : null}
      {isDelivery && passenger.raw?.trip_note ? <p className="mt-2 text-xs font-semibold leading-5 text-gray-600">{passenger.raw.trip_note}</p> : null}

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

      {compact ? (
        <ol className="mt-3 grid gap-2">
          <RouteStop label={t(isDelivery ? "urrideDelivery.op.collectFrom" : "urride.opDash.pickup")} name={handoverName} place={passenger.pickup} />
          <RouteStop end label={t(isDelivery ? "urrideDelivery.op.deliverTo" : "urride.opDash.dropoff")} name={receiverName} place={passenger.destination} />
        </ol>
      ) : <div className="mt-4 grid gap-2 sm:grid-cols-2">
        <MiniRow stacked label={isDelivery ? t("urrideDelivery.op.collectFrom") : t("urride.opDash.pickup")} value={handoverName ? `${handoverName}, ${passenger.pickup}` : passenger.pickup} />
        <MiniRow stacked label={isDelivery ? t("urrideDelivery.op.deliverTo") : t("urride.opDash.dropoff")} value={receiverName ? `${receiverName}, ${passenger.destination}` : passenger.destination} />
        <MiniRow stacked label={t("urride.opDash.fare")} value={passenger.fare} />
        <MiniRow stacked label={t("urride.booking.pickupTime")} value={formatTripPickupTime(passenger.raw?.scheduled_at)} />
      </div>}

      {/* The passenger's optional front picture (gate / entrance). An open
          booking keeps one per booking, a direct booking one per trip. */}
      {compact && isWaiting ? null : <FrontPictureView
        className="mt-3"
        sources={[
          { kind: FRONT_PICTURE_KINDS.openBooking, id: passenger.raw?.open_booking_id },
          { kind: FRONT_PICTURE_KINDS.trip, id: passenger.raw?.id || passenger.id },
        ]}
      />}

      {compact ? null : contactButtons}

      {readOnly && !hideReadOnlyNote && (isWaiting || isAccepted || isArrived) ? (
        <div className="mt-4 rounded-2xl border border-blue-100 bg-blue-50 px-4 py-3 text-sm font-bold leading-6 text-blue-800">
          {t("urride.opDash.requestReadOnly")}
        </div>
      ) : null}

      {!readOnly && isWaiting && !broadcastExpired ? (
        <div className={`mt-4 grid gap-2 ${compact ? "grid-cols-[1fr_auto]" : "sm:grid-cols-[1fr_auto_auto]"}`}>
          {compact ? null : <label className="block">
            <span className="mb-1 block text-xs font-black uppercase tracking-wide text-gray-400">{t("urride.opDash.confirmedFare")}</span>
            <input
              type="number"
              min="0"
              value={fareAmount}
              onChange={(event) => setFareAmount(event.target.value)}
              placeholder={t("urride.opDash.amountPlaceholder", { currency: getCountryCurrencyCode(account?.form?.countryCode || account?.form?.country) })}
              disabled={busy}
              className="h-11 w-full rounded-2xl border border-gray-200 bg-white px-3 text-sm font-bold outline-none focus:border-green-500"
            />
          </label>}
          <StepButton
            onClick={() => runAction("accepted", { fareAmount })}
            busy={pending === "accepted"}
            disabled={busy}
            tone={stepTone}
            icon={FiCheck}
            label={t("urride.opDash.accept")}
            busyLabel={t("urrideDelivery.doing.accepting")}
            data-testid="operator-accept"
            className={compact ? "h-12" : "h-12 self-end sm:h-11 sm:px-6"}
          />
          <StepButton
            onClick={() => runAction("cancelled")}
            busy={pending === "cancelled"}
            disabled={busy}
            tone="danger"
            label={t("urride.opDash.decline")}
            busyLabel={t("urrideDelivery.doing.declining")}
            data-testid="operator-decline"
            className={compact ? "h-12 px-5" : "h-11 self-end"}
          />
          {/* Offline: the server puts the vehicle online with the same tap. */}
          {!isActive && !isLaterPickup(passenger.raw?.scheduled_at) ? <p className={`text-xs font-bold leading-5 text-gray-600 ${compact ? "col-span-2" : "sm:col-span-3"}`}>{t("urrideReach.acceptGoesOnline")}</p> : null}
        </div>
      ) : null}

      {!readOnly && isUpcoming ? (
        <div className="mt-4" data-testid="operator-on-the-way">
          <div className="grid gap-2 sm:grid-cols-2">
            <StepButton
              onClick={() => runAction("on_the_way")}
              busy={pending === "on_the_way"}
              disabled={busy || onTheWay !== "ready"}
              tone="later"
              icon={FiNavigation}
              label={t("tripReminders.op.onTheWay")}
              busyLabel={t("urrideDelivery.doing.saving")}
            />
            <StepButton
              onClick={() => runAction("cancelled")}
              busy={pending === "cancelled"}
              disabled={busy}
              tone="danger"
              label={t("urride.opDash.cancel")}
              busyLabel={t("urrideDelivery.doing.cancelling")}
            />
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

      {!compact && !readOnly && isAccepted && !isUpcoming && isDelivery ? (
        <p className="mt-4 text-xs font-bold leading-5 text-gray-600">{t("urrideParcel.collectHint")}</p>
      ) : null}

      {!readOnly && isAccepted && !isUpcoming && codeStep ? codePanel : null}

      {!readOnly && isAccepted && !isUpcoming && !codeStep ? (
        <div className={compact ? "mt-4 grid grid-cols-[1fr_auto] gap-2" : `${isDelivery ? "mt-2" : "mt-4"} grid gap-2 sm:grid-cols-2`}>
          <StepButton
            onClick={() => (isDelivery ? openCodeStep("pickup") : runAction("arrived"))}
            busy={pending === "arrived"}
            disabled={busy}
            tone={stepTone}
            icon={isDelivery ? FiPackage : FiCheck}
            label={isDelivery ? t("urrideParcel.itemCollected") : t("urride.opDash.markArrived")}
            busyLabel={t("urrideDelivery.doing.saving")}
            data-testid={isDelivery ? "operator-item-collected" : "operator-arrived"}
            className={compact ? "h-12" : "h-11"}
          />
          <StepButton
            onClick={() => runAction("cancelled")}
            busy={pending === "cancelled"}
            disabled={busy}
            tone="danger"
            label={t("urride.opDash.cancel")}
            busyLabel={t("urrideDelivery.doing.cancelling")}
            className={compact ? "h-12 px-5" : "h-11"}
          />
        </div>
      ) : null}

      {!readOnly && isArrived ? (
        <StepButton
          onClick={() => runAction("start_requested")}
          busy={pending === "start_requested"}
          disabled={busy}
          label={t("urride.opDash.requestStart")}
          busyLabel={t("urrideDelivery.doing.asking")}
          data-testid="operator-request-start"
          className="mt-4 h-11"
        />
      ) : null}

      {isStartRequested ? (
        <div className="mt-4 rounded-2xl border border-blue-100 bg-blue-50 px-4 py-3 text-sm font-bold text-blue-700">
          {t("urride.opDash.awaitingApproval")}
        </div>
      ) : null}

      {/* Accepted until it ends: share live location with the passenger, and
          see theirs when they share it. */}
      {!compact && !readOnly && !isUpcoming ? <TripLiveLocationControls trip={{ id: passenger.id, rawStatus: status }} role="operator" className="mt-4" /> : null}

      {!compact && (isInProgress || isPaused) ? (
        <div className="mt-4 rounded-2xl border border-green-100 bg-green-50 px-4 py-3 text-sm font-bold text-green-700">
          {isDelivery ? t("urrideParcel.operatorLive") : t("urride.opDash.liveTripActive")}
        </div>
      ) : null}

      {!readOnly && isDelivery && (isInProgress || isPaused) ? (
        codeStep ? codePanel : (
          <StepButton
            onClick={() => openCodeStep("dropoff")}
            disabled={busy}
            tone="parcel"
            icon={FiCheck}
            label={t("urrideParcel.delivered")}
            data-testid="operator-delivered"
            className={compact ? "mt-4 h-12" : "mt-2 h-12"}
          />
        )
      ) : null}

      {compact ? contactButtons : null}
    </article>
  );
}

// Pickup or drop-off on the short card: one line, with who to meet there.
function RouteStop({ label, name = "", place, end = false }) {
  return (
    <li className="flex items-start gap-2.5">
      <span aria-hidden="true" className={`mt-1 h-3 w-3 shrink-0 border-2 border-slate-900 ${end ? "rounded-sm bg-slate-900" : "rounded-full"}`} />
      <span className="min-w-0">
        <span className="block text-xs font-bold leading-4 text-gray-600">{label}</span>
        <span className="line-clamp-2 text-sm font-black leading-5 text-gray-950">{name ? `${name}, ${place}` : place}</span>
      </span>
    </li>
  );
}

