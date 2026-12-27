import { useCallback, useEffect, useState } from "react";
import { FiMapPin, FiPhone } from "react-icons/fi";

import supabase from "../../../Backend/lib/supabaseClient";
import { shortErrorToast } from "../../../Backend/services/friendlyErrorService";
import { savedSessionUserId } from "../../../Backend/services/notificationListCache";
import { showToast } from "../../../Backend/services/toastService";
import { t, useI18n } from "../../../i18n";
import { closeEndedParcel, isEndedParcel } from "../../services/myParcelCards";
import { sayParcelNotMine } from "../../services/parcelHandoverService";
import { markUrrideCardsChanged, onUrrideCards, readUrrideCards, saveUrrideCards } from "../../services/urrideCardCache";
import { loadParcelCards } from "../../services/urrideCardLoaders";
import StepButton from "../shared/StepButton";
import TripStageLine from "../shared/TripStageLine";
import VehicleEmoji from "../shared/VehicleEmoji";

const POLL_MS = 20_000;
// The server lets go of an ended delivery after 30 minutes; asking now and then
// takes its card off a screen that stays open.
const ENDED_POLL_MS = 5 * 60_000;
const BEFORE_PICKUP = ["accepted", "arrived", "start_requested"];

/**
 * Parcels someone else booked, for the person who hands one over or receives
 * it, on their own UrRide home: who comes, in what, and their own code. The
 * booker keeps the whole delivery on PassengerLiveTripHeaderCard.
 */
export default function MyParcelCards({ onSeeRider }) {
  useI18n();
  // As last loaded on this phone: the cards show with the UrRide home (after
  // a restart too) while they load again.
  const [parcels, setParcels] = useState(() => readUrrideCards("parcels") || []);

  const refresh = useCallback((options) => {
    loadParcelCards(options).catch(() => {
      // No connection for a moment: the parcels on screen stay.
    });
  }, []);

  // Every step of a parcel sends its giver or receiver a notice, so the notice
  // is what brings the card up to date at once. Each time the live line is
  // (re)connected the cards are read once more: notices sent while it was
  // down (phone asleep, KunThai in the background) never arrive.
  useEffect(() => {
    const stopListening = onUrrideCards("parcels", "", (next) => setParcels(Array.isArray(next) ? next : []));
    // The read started while KunThai opened, if it is still on its way.
    refresh({ reuse: true });
    const userId = savedSessionUserId();
    const channel = userId
      ? supabase
        .channel(`transport-my-parcels-${userId}-${Date.now()}`)
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "transport_passenger_notifications", filter: `passenger_id=eq.${userId}` }, () => refresh())
        .subscribe((status) => {
          if (status === "SUBSCRIBED") refresh();
        })
      : null;
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopListening();
      document.removeEventListener("visibilitychange", onVisible);
      if (channel) supabase.removeChannel(channel);
    };
  }, [refresh]);

  const pollMs = parcels.some((parcel) => !isEndedParcel(parcel)) ? POLL_MS : parcels.length ? ENDED_POLL_MS : 0;
  useEffect(() => {
    if (!pollMs) return undefined;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, pollMs);
    return () => window.clearInterval(timer);
  }, [pollMs, refresh]);

  // Off the screen (and the saved copy) at once; an answer still on its way
  // is older.
  function drop(keep) {
    markUrrideCardsChanged("parcels");
    setParcels((current) => {
      const next = current.filter(keep);
      saveUrrideCards("parcels", next);
      return next;
    });
  }

  function close(parcel) {
    closeEndedParcel(savedSessionUserId(), parcel.tripId);
    drop((item) => item.tripId !== parcel.tripId);
  }

  return parcels.map((parcel) => (
    <MyParcelCard
      key={`${parcel.tripId}-${parcel.role}`}
      parcel={parcel}
      onSeeRider={onSeeRider}
      onClose={() => close(parcel)}
      onRemoved={() => {
        drop((item) => item.tripId !== parcel.tripId || item.role !== parcel.role);
        refresh();
      }}
    />
  ));
}

function parcelTitle(parcel, rider) {
  const collected = !BEFORE_PICKUP.includes(parcel.status);
  if (isEndedParcel(parcel)) return t(parcel.role === "giver" ? "urrideParcel.parcelDelivered" : "urrideDelivery.people.getDone");
  if (parcel.role === "giver") return t(collected ? "urrideDelivery.people.giveDone" : "urrideDelivery.people.giveTitle", { rider });
  return collected ? t("urrideDelivery.people.getOnWay", { rider }) : t("urrideDelivery.people.getTitle");
}

function MyParcelCard({ parcel, onSeeRider, onClose, onRemoved }) {
  useI18n();
  const [asking, setAsking] = useState(false);
  const [removing, setRemoving] = useState(false);
  const giver = parcel.role === "giver";
  const done = isEndedParcel(parcel);
  const beforePickup = BEFORE_PICKUP.includes(parcel.status);
  const rider = parcel.riderName.trim().split(/\s+/)[0] || t("urrideParcel.rider");
  const booker = parcel.bookerName || t("urrideDelivery.account");
  // The wrong person says so before it matters: the giver until the rider has
  // the parcel, the receiver until it is handed over.
  const canDecline = !done && (!giver || beforePickup);
  const position = !done && parcel.riderLat !== null && parcel.riderLng !== null
    ? { lat: parcel.riderLat, lng: parcel.riderLng, at: parcel.riderLocatedAt }
    : null;

  async function remove() {
    setRemoving(true);
    try {
      await sayParcelNotMine(parcel.tripId);
      showToast(t("urrideDelivery.people.notMineDone"), "success");
      onRemoved();
    } catch (error) {
      setRemoving(false);
      showToast(shortErrorToast(error, t("urrideDelivery.people.notMineFailed")), "danger");
    }
  }

  return (
    <section
      className="relative mx-3 mt-3 rounded-[28px] border border-amber-200 bg-white p-4 shadow-[0_18px_48px_rgba(15,23,42,0.08)] sm:mx-5"
      data-testid="my-parcel-card"
      data-role={parcel.role}
      data-status={parcel.status}
    >
      <h2 className="break-words text-base font-black leading-6 text-slate-950">{parcelTitle(parcel, rider)}</h2>
      <p className="mt-0.5 text-sm font-semibold text-slate-600">{t("urrideDelivery.people.bookedBy", { name: booker })}</p>
      <TripStageLine className="mt-4" status={parcel.status} kind="delivery" />

      <p className="mt-4 rounded-2xl bg-amber-50 px-3 py-2.5 text-sm font-bold leading-5 text-amber-900">{parcel.parcel}</p>

      {done ? null : (
        <div className="mt-3 flex items-center gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-gray-100">
            <VehicleEmoji vehicle={{ fleetType: parcel.fleetType, serviceCategory: "delivery" }} size={24} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-black text-slate-950">{parcel.riderName || t("urrideParcel.rider")}</span>
            {parcel.plateNumber ? (
              <span className="mt-1 inline-block rounded-md border border-slate-300 bg-white px-1.5 py-0.5 text-xs font-black tracking-wider text-slate-800">{parcel.plateNumber}</span>
            ) : null}
          </span>
          {parcel.riderPhone ? (
            <a href={`tel:${parcel.riderPhone}`} className="kt-touchable flex h-11 shrink-0 items-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 text-sm font-black text-slate-800">
              <FiPhone size={16} aria-hidden="true" />
              {t("urrideDelivery.people.callRider")}
            </a>
          ) : null}
        </div>
      )}

      {parcel.code ? (
        <div className="mt-3 rounded-2xl border-2 border-dashed border-amber-400 bg-white px-4 py-3 text-center" data-testid="my-parcel-code">
          <p className="text-sm font-black text-slate-700">{t(giver ? "urrideParcel.yourPickupCode" : "urrideParcel.dropoffCode")}</p>
          <p className="mt-1 ps-[0.4em] text-4xl font-black tracking-[0.4em] text-slate-950">{parcel.code}</p>
          <p className="mt-1 text-xs font-bold leading-5 text-slate-600">{t(giver ? "urrideDelivery.people.giveHint" : "urrideDelivery.people.getHint")}</p>
        </div>
      ) : !giver && !done ? (
        <p className="mt-3 text-sm font-semibold leading-5 text-slate-600">{t("urrideDelivery.people.getWait")}</p>
      ) : null}

      {done ? <StepButton tone="quiet" className="mt-3 h-11" label={t("common.close")} onClick={onClose} data-testid="my-parcel-close" /> : null}

      {position && onSeeRider ? (
        <button type="button" onClick={() => onSeeRider(parcel, position)} className="kt-touchable mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-slate-950 px-4 text-sm font-black text-white" data-testid="my-parcel-see-rider">
          <FiMapPin size={16} aria-hidden="true" />
          {t("urrideParcel.seeRider")}
        </button>
      ) : null}

      {canDecline && !asking ? (
        <button type="button" onClick={() => setAsking(true)} className="kt-touchable mt-2 h-11 w-full rounded-2xl text-sm font-black text-slate-600" data-testid="my-parcel-not-mine">
          {t("urrideDelivery.people.notMine")}
        </button>
      ) : null}
      {canDecline && asking ? (
        <div className="mt-3 rounded-2xl bg-gray-50 p-3" role="group">
          <p className="text-sm font-bold leading-5 text-slate-700">{t("urrideDelivery.people.notMineAsk", { name: booker })}</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <StepButton tone="danger" label={t("urrideDelivery.people.notMineYes")} busyLabel={t("urrideDelivery.people.removing")} busy={removing} onClick={remove} data-testid="my-parcel-not-mine-yes" />
            <StepButton tone="quiet" label={t("urrideParcel.notNow")} disabled={removing} onClick={() => setAsking(false)} />
          </div>
        </div>
      ) : null}
    </section>
  );
}
