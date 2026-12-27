import { savedSessionUserId } from "../../Backend/services/notificationListCache";
import { parcelCardsToShow } from "./myParcelCards";
import { fetchMyParcels } from "./parcelHandoverService";
import { fetchActiveTrips, fetchRecentDeliveredParcels } from "./passengerTransportService";
import { fetchOperatorLiveTrips, getLegacyOperatorAccount } from "./transportOperatorAccountService";
import { loadUrrideCards, readUrrideCards } from "./urrideCardCache";

// What each UrRide card on the home reads, shared by the card itself and the
// read made while KunThai starts (warmUrrideCards), so both use one answer.

/** The booker's trips: live ones, then deliveries just closed (for a review). */
export function loadPassengerCards({ reuse = false } = {}) {
  return loadUrrideCards("passenger", "", async () => {
    const [active, delivered] = await Promise.all([fetchActiveTrips(), fetchRecentDeliveredParcels()]);
    return [...active, ...delivered];
  }, { reuse });
}

/** Parcels someone else booked that this person hands over or receives. */
export function loadParcelCards({ reuse = false } = {}) {
  return loadUrrideCards("parcels", "", fetchMyParcels, {
    reuse,
    keep: (parcels) => parcelCardsToShow(parcels, savedSessionUserId()),
  });
}

/** An operator's bookings on one vehicle: { trips, active }. */
export function loadOperatorCards(fleetId, { reuse = false } = {}) {
  if (!fleetId) return Promise.resolve({ trips: [], active: false });
  return loadUrrideCards("operator", fleetId, () => fetchOperatorLiveTrips(fleetId), { reuse });
}

let warmed = false;

/**
 * Called once as KunThai starts (main.jsx), while its loading screen is up:
 * the cards of someone who used UrRide in the last hours are read again
 * straight away, so the UrRide home shows them as it appears, already up to
 * date. Nothing is read for someone who has not opened UrRide lately.
 */
export function warmUrrideCards() {
  if (warmed || typeof window === "undefined") return;
  warmed = true;
  if (!savedSessionUserId()) return;
  if (readUrrideCards("passenger") !== null) loadPassengerCards().catch(() => {});
  if (readUrrideCards("parcels") !== null) loadParcelCards().catch(() => {});
  const fleetId = getLegacyOperatorAccount()?.fleetId || "";
  if (fleetId) loadOperatorCards(fleetId).catch(() => {});
}
