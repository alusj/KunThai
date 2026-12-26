import { useCallback, useEffect, useMemo, useState } from "react";
import { FiChevronRight } from "react-icons/fi";

import { stopRinging } from "../../../Backend/services/feedbackService";
import { t, useI18n } from "../../../i18n";
import { requestChangeNoteKey, requestSecondsLeft } from "../../services/broadcastBookingModels";
import { saveOperatorTripStep, withTripStep } from "../../services/operatorTripActions";
import { setRequestCard } from "../../services/requestCardPresence";
import { fetchOperatorLiveTrips, subscribeOperatorTrips } from "../../services/transportOperatorAccountService";
import OperatorTripRequestCard from "../operator/OperatorTripRequestCard";
import { isTripWorkingNow } from "../shared/tripTiming";
import useNowTick from "../shared/useNowTick";

const WAITING = ["requested", "waiting_operator", "pending_confirmation"];

// The last list of each vehicle: coming back to the home shows it at once.
const LAST_TRIPS = new Map();

/**
 * An operator's bookings on the UrRide home: the newest request, to accept or
 * decline right here, and the trip in hand with its next step. Everything else
 * stays in the dashboard, one tap away.
 */
export default function OperatorHomeRequests({ account, readOnly = false, onOpenRequests }) {
  useI18n();
  const fleetId = account?.fleetId || "";
  const [trips, setTrips] = useState(() => LAST_TRIPS.get(fleetId) || []);
  const [note, setNote] = useState("");
  // The vehicle's state as the server has it (automatic hours can switch it).
  const [online, setOnline] = useState(null);
  const now = useNowTick(10000);

  const keep = useCallback((next) => {
    setTrips((current) => {
      const list = typeof next === "function" ? next(current) : next;
      LAST_TRIPS.set(fleetId, list);
      return list;
    });
  }, [fleetId]);

  const refresh = useCallback(() => {
    fetchOperatorLiveTrips(fleetId).then(({ trips: next, active }) => {
      keep(next);
      setOnline(active);
    }, () => {
      // No connection for a moment: what is on screen stays.
    });
  }, [fleetId, keep]);

  useEffect(() => {
    if (!fleetId) return undefined;
    setTrips(LAST_TRIPS.get(fleetId) || []);
    refresh();
    const stop = subscribeOperatorTrips(fleetId, (payload) => {
      const key = requestChangeNoteKey(payload);
      if (key) setNote(t(key));
      refresh();
    });
    // Live updates stop while the phone sleeps: look again on coming back.
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [fleetId, refresh]);

  useEffect(() => {
    if (!note) return undefined;
    const timer = window.setTimeout(() => setNote(""), 6000);
    return () => window.clearTimeout(timer);
  }, [note]);

  const { shown, more } = useMemo(() => {
    const waiting = trips.filter((trip) => {
      if (!WAITING.includes(trip.status)) return false;
      const left = requestSecondsLeft(trip.raw, now);
      return left === null || left > 0;
    });
    const inHand = trips.filter((trip) => !WAITING.includes(trip.status) && isTripWorkingNow(trip, now));
    // The trip in hand stays on top: a new request never takes the place of
    // the button the operator is about to tap.
    return { shown: [inHand[0], waiting[0]].filter(Boolean), more: Math.max(0, waiting.length - 1) };
  }, [trips, now]);

  async function updateTrip(trip, step, patch) {
    if (WAITING.includes(trip.status)) stopRinging();
    const outcome = await saveOperatorTripStep(trip, step, patch);
    if (outcome.ok) keep((current) => withTripStep(current, outcome.trip));
    // A failed save has its own toast; only a request that is gone needs a note.
    setNote(outcome.noteKey ? t(outcome.noteKey) : "");
    if (outcome.gone) keep((current) => current.filter((item) => item.id !== trip.id));
    refresh();
    return outcome;
  }

  if (!shown.length && !note) return null;

  return (
    <section className="mx-3 mt-3 grid gap-3 sm:mx-5" data-testid="operator-home-requests" aria-label={t("urrideDelivery.home.yourBookings")}>
      {note ? <p role="status" className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-900">{note}</p> : null}
      {shown.map((trip) => {
        const waiting = WAITING.includes(trip.status);
        return (
          <div key={trip.id} ref={waiting ? setRequestCard : undefined} className="rounded-[28px] border border-gray-200 bg-white p-3 shadow-[0_18px_48px_rgba(15,23,42,0.08)]">
            <div className="flex items-center justify-between gap-3 px-1 pb-3 pt-1">
              <h2 className="min-w-0 text-base font-black text-gray-950">
                {waiting ? t(trip.tripType === "delivery" ? "urrideDelivery.home.newDelivery" : "urrideDelivery.home.newRide") : t(trip.tripType === "delivery" ? "urrideDelivery.home.deliveryInHand" : "urrideDelivery.home.rideInHand")}
              </h2>
              {waiting && more ? (
                <button type="button" onClick={() => onOpenRequests?.("")} className="kt-touchable inline-flex h-9 shrink-0 items-center gap-1 rounded-full bg-gray-100 px-3 text-xs font-black text-gray-800" data-testid="operator-home-more">
                  {t("urrideDelivery.home.moreRequests", { count: more })}
                  <FiChevronRight size={14} aria-hidden="true" className="rtl:rotate-180" />
                </button>
              ) : null}
            </div>
            <OperatorTripRequestCard
              compact
              passenger={trip}
              account={account}
              isActive={online ?? account?.activeStatus === "active"}
              readOnly={readOnly}
              now={now}
              otherTrips={trips}
              onUpdateTrip={updateTrip}
              onViewRoute={() => onOpenRequests?.(trip.id)}
            />
          </div>
        );
      })}
    </section>
  );
}
