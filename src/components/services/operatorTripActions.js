import { showToast } from "../../Backend/services/toastService";
import { inlineErrorMessage, shortErrorToast } from "../../Backend/services/friendlyErrorService";
import { t } from "../../i18n";
import { isLaterPickup } from "../transport/shared/tripTiming";
import { acceptOpenBookingRequest } from "./broadcastBookingService";
import { acceptReasonKey } from "./broadcastBookingModels";
import { markTransportTripOnTheWay, requestTransportTripStart, updateTransportTripStatus } from "./bookingService";
import { collectParcel, deliverParcel } from "./parcelHandoverService";
import { announceVehicleOnline } from "./operatorOnlineHoursService";
import { rememberOperatorTripStep } from "./transportOperatorAccountService";

// One tap on a trip step (Accept, Decline, Arrived, Item collected…), from the
// operator dashboard or the request card on the UrRide home. Resolves with:
//   { ok: true, trip }  saved; `trip` is the trip as it is now, to show at once
//   { ok: false, reason, noteKey, message, gone }  not saved; `gone` when the
//      request is no longer theirs to answer
// It never throws, so a button always gets its answer and stops spinning.

function sayStepSaved(step) {
  switch (step) {
    case "accepted": return showToast("Trip has been accepted", "success");
    case "on_the_way": return showToast(t("tripReminders.op.onTheWayToast"), "success");
    case "arrived": return showToast("Marked as arrived", "success");
    case "start_requested": return showToast("Trip start requested", "success");
    case "parcel_collected": return showToast(t("urrideParcel.collectedToast"), "success");
    case "parcel_delivered": return showToast(t("urrideParcel.deliveredToast"), "success");
    case "completed": return showToast("Trip marked completed", "success");
    case "cancelled": return showToast("Trip has been cancelled", "success");
    default: return showToast("Trip has been updated", "success");
  }
}

export async function saveOperatorTripStep(trip, step, patch = {}) {
  let row = null;
  try {
    if (step === "accepted" && trip.raw?.open_booking_id) {
      // Open requests go through the first-accept-wins RPC; losing is not an
      // error, just one clear note (and one toast).
      const outcome = await acceptOpenBookingRequest(trip, patch);
      if (!outcome.ok) {
        if (outcome.reason === "taken" || outcome.reason === "expired") {
          showToast(outcome.reason === "taken" ? t("urrideBroadcastBooking.toastTaken") : t("urrideBroadcastBooking.toastExpired"), "warning");
        }
        return { ok: false, reason: outcome.reason, noteKey: acceptReasonKey(outcome.reason), gone: true };
      }
      row = outcome.trip;
    } else if (step === "on_the_way") row = await markTransportTripOnTheWay(trip.id);
    else if (step === "start_requested") row = await requestTransportTripStart(trip.id);
    else if (step === "parcel_collected" || step === "parcel_delivered") {
      // A wrong hand-over code is answered on the card, not as an error.
      const outcome = await (step === "parcel_collected" ? collectParcel : deliverParcel)(trip.id, patch.code);
      if (!outcome.ok) return outcome;
    } else row = await updateTransportTripStatus(trip.id, step, step === "cancelled" ? { ...patch, endedBy: "operator" } : patch);
    const saved = rememberOperatorTripStep(trip, step, row);
    // Accepting put the vehicle online if it was not (a pickup for later leaves
    // it as it is): the dashboard and position sharing follow.
    if (step === "accepted" && !isLaterPickup(trip.raw?.scheduled_at)) announceVehicleOnline(trip.raw?.fleet_id);
    sayStepSaved(step);
    return { ok: true, trip: saved };
  } catch (error) {
    showToast(shortErrorToast(error, t("urride.opDash.tripUpdateError")), "danger");
    return { ok: false, reason: "error", message: inlineErrorMessage(error, t("urride.opDash.tripUpdateError")) };
  }
}

const LISTED = ["pending_confirmation", "waiting_operator", "requested", "accepted", "arrived", "start_requested", "in_progress", "paused"];

/** The list with one trip moved on: updated in place, or gone when it ended. */
export function withTripStep(trips, saved) {
  return trips.reduce((list, trip) => {
    if (String(trip.id) !== String(saved.id)) return [...list, trip];
    return LISTED.includes(saved.status) ? [...list, saved] : list;
  }, []);
}
