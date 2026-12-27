import supabase from "../../Backend/lib/supabaseClient";
import { cachedQuery, invalidateCache } from "../../Backend/lib/queryCache";
import { formatCountryMoney, getCountryCurrencyCode } from "../../data/globalCountryProfiles";
import { fetchTransportFleetById } from "./transportFleetService";
import { collapseOpenBookingTrips } from "./openBookingModels";
import { savedSessionUserId } from "../../Backend/services/notificationListCache";

const TRANSPORT_SAVED_PLACES_KEY = "kuntai.transport.savedPlaces";
const TRANSPORT_ACTIVE_PLACE_KEY = "kuntai.transport.activePlace";
const TRANSPORT_NEXT_PICKUP_KEY = "kuntai.transport.nextPickup";
const TRANSPORT_NEXT_DROPOFF_KEY = "kuntai.transport.nextDropoff";
const TRANSPORT_SETTINGS_KEY = "kuntai.transport.passengerSettings";
let transportSavedOperatorsMemory = [];

const pendingTripStatuses = ["pending_confirmation", "waiting_operator", "requested", "accepted", "arrived", "start_requested", "in_progress", "paused"];
const previousTripStatuses = ["completed", "cancelled"];

function readLocalJson(key, fallback) {
  if (typeof window === "undefined") return fallback;

  try {
    const saved = window.localStorage.getItem(key);
    return saved ? JSON.parse(saved) : fallback;
  } catch {
    return fallback;
  }
}

// Returns false instead of throwing when the browser refuses the write (full
// quota, private mode), so a save never dies half-way through.
function writeLocalJson(key, value) {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

// Finished trips from the last load, so the history shows at once when it is
// opened again. Only for the same signed-in passenger, only until the app closes.
let tripHistoryMemory = { passengerId: "", trips: [] };

export function getTripHistory() {
  const passengerId = savedSessionUserId();
  return passengerId && tripHistoryMemory.passengerId === passengerId ? tripHistoryMemory.trips : [];
}

export function getSavedOperators() {
  return transportSavedOperatorsMemory;
}

export function getTransportSavedPlaces() {
  const saved = readLocalJson(TRANSPORT_SAVED_PLACES_KEY, []);
  return Array.isArray(saved) ? saved : [];
}

export function getActiveTransportPlace() {
  return readLocalJson(TRANSPORT_ACTIVE_PLACE_KEY, null);
}

export function getNextTransportPlace(kind = "pickup") {
  return readLocalJson(kind === "dropoff" ? TRANSPORT_NEXT_DROPOFF_KEY : TRANSPORT_NEXT_PICKUP_KEY, null);
}

export const TRANSPORT_SAVED_PLACES_EVENT = "transport-saved-places-updated";

function notifySavedPlacesChanged(places) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(TRANSPORT_SAVED_PLACES_EVENT, { detail: { places } }));
}

// A full-size photo of the front of a place used to overflow the storage quota:
// the write threw and nothing was saved. A refused write is now retried without
// pictures so the address itself is always kept.
function writeSavedPlacesLocal(places) {
  if (writeLocalJson(TRANSPORT_SAVED_PLACES_KEY, places)) return true;
  return writeLocalJson(
    TRANSPORT_SAVED_PLACES_KEY,
    places.map((place) => ({ ...place, frontPictureUrl: "" })),
  );
}

export function saveTransportSavedPlace(place, { bookmarkOnly = false } = {}) {
  const id = place.id || `local-place-${Date.now()}`;
  const savedPlace = {
    ...place,
    id,
    updatedAt: new Date().toISOString(),
  };
  const places = getTransportSavedPlaces();
  const nextPlaces = [savedPlace, ...places.filter((item) => item.id !== id)];
  // A map bookmark is just a new pin. Never discard existing photos to fit
  // one, or make it the passenger's active pickup or drop-off.
  const saved = bookmarkOnly
    ? writeLocalJson(TRANSPORT_SAVED_PLACES_KEY, nextPlaces)
    : writeSavedPlacesLocal(nextPlaces);
  if (!saved) {
    throw new Error("This device could not save the place.");
  }
  const storedPlace = getTransportSavedPlaces().find((item) => item.id === id) || savedPlace;
  if (!bookmarkOnly) {
    writeLocalJson(TRANSPORT_ACTIVE_PLACE_KEY, storedPlace);
    if (getNextTransportPlace("pickup")?.id === id) writeLocalJson(TRANSPORT_NEXT_PICKUP_KEY, storedPlace);
    if (getNextTransportPlace("dropoff")?.id === id) writeLocalJson(TRANSPORT_NEXT_DROPOFF_KEY, storedPlace);
  }
  notifySavedPlacesChanged(getTransportSavedPlaces());
  return storedPlace;
}

export function removeTransportSavedPlace(placeId) {
  const nextPlaces = getTransportSavedPlaces().filter((place) => place.id !== placeId);
  writeSavedPlacesLocal(nextPlaces);

  const activePlace = getActiveTransportPlace();
  if (activePlace?.id === placeId) {
    writeLocalJson(TRANSPORT_ACTIVE_PLACE_KEY, nextPlaces[0] || null);
  }
  if (getNextTransportPlace("pickup")?.id === placeId) writeLocalJson(TRANSPORT_NEXT_PICKUP_KEY, null);
  if (getNextTransportPlace("dropoff")?.id === placeId) writeLocalJson(TRANSPORT_NEXT_DROPOFF_KEY, null);
  notifySavedPlacesChanged(nextPlaces);

  return nextPlaces;
}

export function selectTransportSavedPlace(place, kind = "pickup") {
  const targetKind = kind === "dropoff" ? "dropoff" : "pickup";
  writeLocalJson(TRANSPORT_ACTIVE_PLACE_KEY, place || null);
  writeLocalJson(targetKind === "dropoff" ? TRANSPORT_NEXT_DROPOFF_KEY : TRANSPORT_NEXT_PICKUP_KEY, place || null);
  if (typeof window !== "undefined" && place) {
    window.dispatchEvent(new CustomEvent("transport-saved-place-selected", { detail: { place, kind: targetKind } }));
  }
  return place;
}

export function getTransportPassengerSettings() {
  return {
    tripAlerts: true,
    nearbyOperators: true,
    safetyReminders: true,
    savedPlaceSuggestions: true,
    language: "English",
    defaultRideType: "Any available",
    privacyMode: "Balanced",
    ...readLocalJson(TRANSPORT_SETTINGS_KEY, {}),
  };
}

// Fired with the new settings whenever they are saved, so screens that use a
// setting (map operators, booking suggestions, trip alerts) follow at once.
export const TRANSPORT_SETTINGS_EVENT = "kunthai-transport-settings-changed";

export function saveTransportPassengerSettings(settings) {
  const nextSettings = {
    ...getTransportPassengerSettings(),
    ...settings,
    updatedAt: new Date().toISOString(),
  };
  writeLocalJson(TRANSPORT_SETTINGS_KEY, nextSettings);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(TRANSPORT_SETTINGS_EVENT, { detail: nextSettings }));
  }
  return nextSettings;
}

function formatFare(row) {
  if (!row?.fare_amount) return "Fare pending";
  return formatCountryMoney(row.fare_amount, row.fare_currency || getCountryCurrencyCode(row.countryCode || row.country));
}

function formatTripStage(row) {
  if (row.eta_minutes) return `ETA ${row.eta_minutes} min`;
  if (row.status === "completed") return "Completed";
  if (row.status === "cancelled") return "Cancelled";
  if (row.status === "requested") return row.open_booking_id ? "Sent to nearby operators" : "Sent to operator";
  if (row.status === "accepted") return "Operator accepted";
  if (row.status === "arrived") return "Operator arrived";
  if (row.status === "start_requested") return "Confirm trip start";
  if (row.status === "pending_confirmation") return "Waiting for operator";
  if (row.status === "in_progress") return (row.trip_type || row.trip_mode) === "delivery" ? "Item collected" : "Trip in progress";
  if (row.status === "paused") return "Trip paused";
  return row.status || "Active booking";
}

function getTripStep(status) {
  const steps = {
    requested: 1,
    pending_confirmation: 1,
    waiting_operator: 1,
    accepted: 2,
    arrived: 3,
    start_requested: 3,
    in_progress: 4,
    paused: 4,
    completed: 5,
    cancelled: 0,
  };

  return steps[status] ?? 1;
}

function formatStatusLabel(status) {
  return String(status || "pending")
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function getTripGroup(status) {
  return previousTripStatuses.includes(status) ? "previous" : "pending";
}

// The signed-in passenger from the session saved on this phone. It used to be
// asked of the sign-in server first (auth.getUser: 0.1-0.6 s, more on a slow
// line) before every trip list, so each live card waited for it. Every read
// still sends the account's token, and the database only returns its trips.
async function getCurrentPassengerId() {
  const saved = savedSessionUserId();
  if (saved) return saved;
  const { data } = await supabase.auth.getSession();
  return data?.session?.user?.id || "";
}

// A trip's operator and vehicle do not change while it runs: each is asked for
// once and kept for a few minutes, so the live card reloads with one read
// (the trips) instead of four one after another.
const TRIP_FLEET_MEMORY_MS = 5 * 60_000;
const tripFleetMemory = new Map();
const tripContactMemory = new Map();

function tripFleet(fleetId) {
  const kept = tripFleetMemory.get(fleetId);
  if (kept && Date.now() - kept.at < TRIP_FLEET_MEMORY_MS) return kept.promise;
  const promise = fetchTransportFleetById(fleetId).catch(() => {
    tripFleetMemory.delete(fleetId);
    return null;
  });
  tripFleetMemory.set(fleetId, { at: Date.now(), promise });
  return promise;
}

function contactKey(trip) {
  return `${trip.id}:${trip.fleet_id || ""}`;
}

async function fetchTripOperatorContacts(trips = []) {
  const missing = trips.filter((trip) => trip.id && !tripContactMemory.has(contactKey(trip)));
  if (missing.length) {
    const { data, error } = await supabase.rpc("get_transport_trip_operator_contacts", {
      trip_ids: missing.map((trip) => trip.id),
    });
    if (!error) {
      const byTrip = new Map((data || []).map((contact) => [contact.trip_id, contact]));
      missing.forEach((trip) => {
        const contact = byTrip.get(trip.id);
        // Shown once the operator has the trip; asked again until then.
        if (contact?.operator_phone || contact?.operator_name) tripContactMemory.set(contactKey(trip), contact);
      });
    }
  }
  return new Map(trips.map((trip) => [trip.id, tripContactMemory.get(contactKey(trip))]).filter(([, contact]) => contact));
}

// Each operator is asked for once, however many trips were with them, and one
// that can't be loaded never hides the whole list.
async function mapTrips(rows = []) {
  const fleets = new Map();
  rows.forEach((row) => {
    if (row.fleet_id && !fleets.has(row.fleet_id)) fleets.set(row.fleet_id, tripFleet(row.fleet_id));
  });
  const contacts = await fetchTripOperatorContacts(rows);
  return Promise.all(rows.map(async (row) => mapTrip(row, contacts.get(row.id), await fleets.get(row.fleet_id))));
}

function mapTrip(row, operatorContact = null, fleet = null) {
  const tripType = row.trip_type || row.trip_mode;
  const operatorPhone = operatorContact?.operator_phone || fleet?.operatorPhone || "";
  const operatorName = operatorContact?.operator_name || fleet?.operatorName || "";
  return {
    id: row.id,
    tripType: tripType === "delivery" ? "delivery" : "ride",
    mode: tripType === "delivery" ? "Delivery" : "Ride",
    // A delivery is known by what is in it, not by "Bike delivery request".
    title: (tripType === "delivery" ? row.package_description || row.title || "Delivery booking" : row.title || "Ride booking"),
    fleetId: row.fleet_id,
    openBookingId: row.open_booking_id || "",
    status: formatStatusLabel(row.status),
    rawStatus: row.status || "",
    group: getTripGroup(row.status),
    stage: formatTripStage(row),
    pickup: row.pickup_label || "Pickup pending",
    destination: row.destination_label || "Destination pending",
    fare: formatFare(row),
    // Empty = booked for "Now"; otherwise the pickup time the passenger chose.
    scheduledAt: row.scheduled_at || "",
    // Booked for later: when the operator tapped "I'm on my way", and when
    // they accepted (shared/tripTiming.js decides the 10-minute warning).
    onTheWayAt: row.operator_on_way_at || "",
    operatorAcceptedAt: row.operator_accepted_at || "",
    // What "Find another operator" copies into a new booking.
    pickupPoint: Number.isFinite(Number(row.pickup_latitude)) && Number.isFinite(Number(row.pickup_longitude)) && row.pickup_latitude != null && row.pickup_longitude != null
      ? { lat: Number(row.pickup_latitude), lng: Number(row.pickup_longitude) }
      : null,
    destinationPoint: Number.isFinite(Number(row.destination_latitude)) && Number.isFinite(Number(row.destination_longitude)) && row.destination_latitude != null && row.destination_longitude != null
      ? { lat: Number(row.destination_latitude), lng: Number(row.destination_longitude) }
      : null,
    contactPhone: row.contact_phone || "",
    packageDescription: row.package_description || "",
    receiverName: row.receiver_name || "",
    receiverPhone: row.receiver_phone || "",
    tripNote: row.trip_note || "",
    priority: ["pending_confirmation", "waiting_operator", "requested"].includes(row.status) ? "pending" : "live",
    step: getTripStep(row.status),
    createdAt: row.created_at || "",
    updatedAt: row.updated_at || row.created_at || "",
    bookingMethod: row.booking_method || "distance",
    estimatedDistanceKm: Number(row.estimated_distance_km || 0),
    bookedHours: Number(row.booked_hours || 0),
    baseFareSnapshot: Number(row.base_fare_snapshot || 0),
    rateSnapshot: Number(row.rate_snapshot || 0),
    fareAmount: Number(row.fare_amount || 0),
    distanceCoveredMeters: Number(row.distance_covered_meters || 0),
    startedAt: row.started_at || "",
    startRequestedAt: row.start_requested_at || "",
    pausedAt: row.paused_at || "",
    pausedSeconds: Number(row.paused_seconds || 0),
    lastLocationLatitude: row.last_location_latitude == null ? null : Number(row.last_location_latitude),
    lastLocationLongitude: row.last_location_longitude == null ? null : Number(row.last_location_longitude),
    lastLocationAt: row.last_location_at || "",
    operatorPhone,
    operatorName,
    fleet: fleet ? { ...fleet, operatorPhone, operatorName: operatorName || fleet.operatorName } : fleet,
  };
}

/**
 * A trip as it is right after a step was saved, from the row the server sent
 * back: shown at once, while the full list loads again behind it.
 */
export function movedPassengerTrip(trip, row) {
  if (!row?.status) return trip;
  return {
    ...trip,
    status: formatStatusLabel(row.status),
    rawStatus: row.status,
    group: getTripGroup(row.status),
    stage: formatTripStage(row),
    step: getTripStep(row.status),
    startedAt: row.started_at || trip.startedAt,
    pausedAt: row.paused_at || "",
    pausedSeconds: Number(row.paused_seconds || 0),
  };
}

export async function fetchActiveTrips() {
  const passengerId = await getCurrentPassengerId();
  if (!passengerId) return [];

  const { data, error } = await supabase
    .from("transport_trips")
    .select("*")
    .eq("passenger_id", passengerId)
    .in("status", pendingTripStatuses)
    .order("created_at", { ascending: false });

  if (error) {
    throw error;
  }

  const trips = collapseOpenBookingTrips(data || []);
  return mapTrips(trips);
}

// A delivery the operator just closed ("Delivered") stays on the sender's
// trips and live card for a while, with Review, Save operator and Report,
// until the sender reviews or dismisses it.
const DELIVERED_PARCEL_WINDOW_MS = 12 * 60 * 60 * 1000;
const DISMISSED_PARCELS_KEY = "kunthai-dismissed-delivered-parcels";

export function dismissDeliveredParcel(tripId) {
  if (!tripId) return;
  const dismissed = readLocalJson(DISMISSED_PARCELS_KEY, []);
  const next = [String(tripId), ...(Array.isArray(dismissed) ? dismissed : []).filter((id) => id !== String(tripId))].slice(0, 50);
  writeLocalJson(DISMISSED_PARCELS_KEY, next);
}

export async function fetchRecentDeliveredParcels() {
  const passengerId = await getCurrentPassengerId();
  if (!passengerId) return [];

  const since = new Date(Date.now() - DELIVERED_PARCEL_WINDOW_MS).toISOString();
  const { data, error } = await supabase
    .from("transport_trips")
    .select("*")
    .eq("passenger_id", passengerId)
    .eq("status", "completed")
    .eq("ended_by", "operator")
    .gte("updated_at", since)
    .order("updated_at", { ascending: false })
    .limit(5);

  if (error) return [];
  const dismissed = new Set(readLocalJson(DISMISSED_PARCELS_KEY, []));
  const rows = (data || []).filter((row) => (row.trip_type || row.trip_mode) === "delivery" && !dismissed.has(String(row.id)));
  return mapTrips(rows);
}

export async function fetchActiveTripCount({ force = false } = {}) {
  const passengerId = await getCurrentPassengerId();
  if (!passengerId) return 0;

  return cachedQuery(
    `transport-dashboard:active-trip-count:${passengerId}`,
    async () => {
      // One open booking is several request rows but counts as one trip.
      const { data, error } = await supabase
        .from("transport_trips")
        .select("id, status, open_booking_id")
        .eq("passenger_id", passengerId)
        .in("status", pendingTripStatuses);

      if (error && /open_booking_id/i.test(error.message || "")) {
        const legacy = await supabase
          .from("transport_trips")
          .select("id", { count: "exact", head: true })
          .eq("passenger_id", passengerId)
          .in("status", pendingTripStatuses);
        if (legacy.error) throw legacy.error;
        return Number(legacy.count || 0);
      }
      if (error) throw error;
      return collapseOpenBookingTrips(data || []).length;
    },
    20_000,
    { force },
  );
}

export async function fetchPassengerTrips() {
  const passengerId = await getCurrentPassengerId();
  if (!passengerId) return [];

  const { data, error } = await supabase
    .from("transport_trips")
    .select("*")
    .eq("passenger_id", passengerId)
    .in("status", [...pendingTripStatuses, ...previousTripStatuses])
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    throw error;
  }

  const trips = collapseOpenBookingTrips(data || []);
  const mapped = await mapTrips(trips);
  tripHistoryMemory = { passengerId, trips: mapped.filter((trip) => trip.group === "previous") };
  return mapped;
}

// `onJoined`: called each time the live line is (re)connected. Changes made
// while it was down (the phone asleep, KunThai in the background, a weak
// signal) are never sent again, so a card reads once to catch up.
export function subscribePassengerTrips(onChange, { onJoined = null } = {}) {
  if (typeof onChange !== "function") return () => {};

  // Only this passenger's trips: the channel used to listen to every trip in
  // KunThai, so any booking anywhere made every passenger's phone reload.
  let channel = null;
  let closed = false;
  const passengerId = savedSessionUserId();
  const open = (id) => {
    if (closed || !id) return;
    channel = supabase
      .channel(`transport-passenger-trips-${id}-${Date.now()}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "transport_trips", filter: `passenger_id=eq.${id}` }, onChange)
      .subscribe((status) => {
        if (status === "SUBSCRIBED" && typeof onJoined === "function") onJoined();
      });
  };
  if (passengerId) open(passengerId);
  else getCurrentPassengerId().then(open).catch(() => {});

  return () => {
    closed = true;
    if (channel) supabase.removeChannel(channel);
  };
}

export async function fetchSavedOperators() {
  const passengerId = await getCurrentPassengerId();
  if (!passengerId) {
    transportSavedOperatorsMemory = [];
    return [];
  }

  const { data, error } = await supabase
    .from("transport_saved_operators")
    .select("*")
    .eq("passenger_id", passengerId)
    .order("created_at", { ascending: false });

  if (error) {
    throw error;
  }

  const savedRows = data || [];
  // A saved fleet the passenger can no longer see (removed or hidden) stays in
  // the list as "no longer available" so it can be removed and the badge
  // count always matches what the list shows.
  const fleets = await Promise.all(savedRows.map((row) => fetchTransportFleetById(row.fleet_id).catch(() => null)));

  const savedOperators = savedRows.map((row, index) => {
    const fleet = fleets[index];

    return {
      id: row.id,
      fleetId: row.fleet_id,
      savedAs: row.saved_as || row.label || (fleet?.serviceCategory === "Delivery" ? "Saved delivery operator" : "Saved ride operator"),
      lastUsed: row.updated_at ? `Saved ${new Date(row.updated_at).toLocaleDateString()}` : "Saved operator",
      fleet,
      unavailable: !fleet,
    };
  });
  transportSavedOperatorsMemory = savedOperators;
  return savedOperators;
}

// The fleet ids this passenger has saved. One shared, briefly cached query
// serves every Save button on a list.
export async function fetchSavedOperatorFleetIds({ force = false } = {}) {
  const passengerId = await getCurrentPassengerId();
  if (!passengerId) return new Set();
  const ids = await cachedQuery(
    `transport-dashboard:saved-operator-ids:${passengerId}`,
    async () => {
      const { data, error } = await supabase
        .from("transport_saved_operators")
        .select("fleet_id")
        .eq("passenger_id", passengerId);
      if (error) throw error;
      return (data || []).map((row) => row.fleet_id);
    },
    30_000,
    { force },
  );
  return new Set(ids);
}

function notifySavedOperatorChange(detail = {}) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("transport-saved-operator-updated", { detail }));
}

export async function saveTransportOperator(fleet, savedAs = "Saved operator") {
  const passengerId = await getCurrentPassengerId();
  if (!passengerId) throw new Error("Sign in before saving an operator.");
  if (!fleet?.id) throw new Error("This operator profile is unavailable.");

  // Saving again keeps the existing entry and the name it was saved as.
  const { error } = await supabase
    .from("transport_saved_operators")
    .upsert({
      passenger_id: passengerId,
      fleet_id: fleet.id,
      saved_as: savedAs,
      updated_at: new Date().toISOString(),
    }, { onConflict: "passenger_id,fleet_id", ignoreDuplicates: true });

  if (error) throw error;
  invalidateTransportPassengerDashboardCache();
  const items = await fetchSavedOperators();
  notifySavedOperatorChange({ action: "saved", fleetId: fleet.id });
  return items.find((item) => item.fleetId === fleet.id) || null;
}

export async function removeSavedTransportOperator(savedId) {
  const passengerId = await getCurrentPassengerId();
  if (!passengerId) throw new Error("Sign in before changing saved operators.");
  if (!savedId) throw new Error("Saved operator record is unavailable.");

  const { error } = await supabase
    .from("transport_saved_operators")
    .delete()
    .eq("id", savedId)
    .eq("passenger_id", passengerId);
  if (error) throw error;

  const next = getSavedOperators().filter((item) => item.id !== savedId);
  transportSavedOperatorsMemory = next;
  invalidateTransportPassengerDashboardCache();
  notifySavedOperatorChange({ action: "removed", savedId });
  return next;
}

export async function fetchSavedOperatorCount({ force = false } = {}) {
  const passengerId = await getCurrentPassengerId();
  if (!passengerId) return 0;

  return cachedQuery(
    `transport-dashboard:saved-operator-count:${passengerId}`,
    async () => {
      const { count, error } = await supabase
        .from("transport_saved_operators")
        .select("id", { count: "exact", head: true })
        .eq("passenger_id", passengerId);

      if (error) throw error;
      return Number(count || 0);
    },
    30_000,
    { force },
  );
}

export function invalidateTransportPassengerDashboardCache() {
  invalidateCache("transport-dashboard:");
}
