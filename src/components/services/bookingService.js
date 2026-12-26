import supabase from "../../Backend/lib/supabaseClient";
import { supportTicketPriority } from "./transportSupportPriority";
import { friendlyErrorMessage } from "../../Backend/services/friendlyErrorService";
import { assertNotOwnFleets, toSelfActionError } from "../../Backend/services/selfActionGuard";
import { getActiveCountryProfile, getCountryCurrencyCode } from "../../data/globalCountryProfiles";
import { calculateFleetFare } from "./transportPricingService";
import { defaultFleetService } from "./fleetServiceOffer";
import { FRONT_PICTURE_KINDS, saveFrontPicture } from "../../Backend/services/frontPictureService";

async function getCurrentPassenger(message = "Sign in to book transport.") {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data?.user?.id) throw new Error(message);

  const meta = data.user.user_metadata || {};
  return {
    id: data.user.id,
    name: meta.full_name || meta.name || meta.username || data.user.email?.split("@")[0] || "Passenger",
  };
}

function normalizeTripType(mode, fleet) {
  if (mode === "delivery") return "delivery";
  if (mode === "ride") return "ride";
  return defaultFleetService(fleet);
}

function buildBookingTitle({ mode, fleet, passengers, packageDescription }) {
  const tripType = normalizeTripType(mode, fleet);
  const serviceName = fleet?.displayType || fleet?.fleetType || (tripType === "delivery" ? "Delivery" : "Ride");

  if (tripType === "delivery") {
    return `${serviceName} delivery request${packageDescription ? ` - ${packageDescription}` : ""}`;
  }

  return `${serviceName} ride request${passengers ? ` - ${passengers} passenger${Number(passengers) === 1 ? "" : "s"}` : ""}`;
}

function buildPassengerName(passenger, booking) {
  return String(booking.passengerName || passenger.name || "Passenger").trim();
}

function buildScheduledAt(booking) {
  if (booking.pickupTime !== "schedule" || !booking.scheduledAt) return null;
  const date = new Date(booking.scheduledAt);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function normalizeBookingFleets(booking, fallbackFleet) {
  const targetFleets = Array.isArray(booking.targetFleets) ? booking.targetFleets : [];
  const fleets = targetFleets.length ? targetFleets : [fallbackFleet].filter((fleet) => fleet?.id);
  const seen = new Set();

  return fleets.filter((fleet) => {
    if (!fleet?.id || seen.has(fleet.id)) return false;
    seen.add(fleet.id);
    return true;
  });
}

function buildTripAlert({ trip, fleet, booking, passengerName, tripType, now }) {
  const operatorId = fleet?.operatorRecordId || fleet?.operator_id || fleet?.operatorId || "";
  if (!operatorId || !trip?.id) return null;

  const pickup = String(booking.pickup || "").trim();
  const dropoff = String(booking.dropoff || booking.destination || "").trim();
  const phone = String(booking.phone || "").trim();
  const body = [
    `${passengerName} sent a ${tripType === "delivery" ? "delivery" : "ride"} request near your fleet.`,
    pickup && dropoff ? `Route: ${pickup} to ${dropoff}.` : "",
    phone ? `Passenger contact: ${phone}.` : "Passenger contact is available inside the request.",
  ].filter(Boolean).join(" ");

  return {
    operator_id: operatorId,
    alert_type: "passenger_request",
    title: tripType === "delivery" ? "New delivery request" : "New ride request",
    body,
    action_label: "Open passenger request",
    action_target: `trip:${trip.id}`,
    status: "unread",
    created_at: now,
  };
}

async function notifyOperatorsAboutTrips({ trips, fleets, booking, passengerName, tripType, now }) {
  const fleetById = new Map(fleets.map((fleet) => [String(fleet.id), fleet]));
  const alerts = trips
    .map((trip) => buildTripAlert({ trip, fleet: fleetById.get(String(trip.fleet_id)), booking, passengerName, tripType, now }))
    .filter(Boolean);

  if (!alerts.length) return;

  try {
    await supabase.from("transport_operator_alerts").insert(alerts);
  } catch {
    // Trip rows are the source of truth; alerts are an additional notification surface.
  }
}

function shouldTryLegacyTripPayload(error) {
  const message = String(error?.message || "");
  return /column|schema cache|could not find/i.test(message);
}

export async function createTransportBooking(booking) {
 
  if (!String(booking.pickup || "").trim()) {
    throw new Error("Add a pickup point before sending the booking.");
  }

  if (!String(booking.dropoff || booking.destination || "").trim()) {
    throw new Error("Add a drop-off point before sending the booking.");
  }

  const passenger = await getCurrentPassenger();
  const fleet = booking.fleet || {};
  const targetFleets = normalizeBookingFleets(booking, fleet);
  if (!targetFleets.length) {
    throw new Error("Choose at least one nearby operator before sending this booking.");
  }
  // An operator never books their own fleet.
  await assertNotOwnFleets(targetFleets.map((target) => target.id), passenger.id);

  const tripType = normalizeTripType(booking.mode, fleet);
  const passengerName = buildPassengerName(passenger, booking);
  const now = new Date().toISOString();
  const title = buildBookingTitle({ ...booking, mode: tripType, fleet });
  const bookingMethod = booking.bookingMethod === "time" ? "time" : "distance";

  const payloads = targetFleets.map((targetFleet) => {
    const fareCurrency = targetFleet.currency || getCountryCurrencyCode(targetFleet.countryCode || targetFleet.country || booking.countryCode || booking.country);
    const countryProfile = getActiveCountryProfile(targetFleet.countryCode || targetFleet.country || booking.countryCode || booking.country);
    const fare = calculateFleetFare(targetFleet, {
      bookingMethod,
      distanceKm: booking.distanceKm,
      bookedHours: booking.bookedHours,
    });

    return {
      passenger_id: passenger.id,
      passenger_name: passengerName,
      fleet_id: targetFleet.id,
      trip_type: tripType,
      trip_mode: tripType,
      title,
      pickup_label: String(booking.pickup || "").trim(),
      destination_label: String(booking.dropoff || booking.destination || "").trim(),
      contact_phone: String(booking.phone || "").trim() || null,
      package_description: tripType === "delivery" ? String(booking.packageDescription || "").trim() || null : null,
      trip_note: String(booking.note || "").trim() || null,
      country: targetFleet.country || booking.country || countryProfile.name,
      country_iso: targetFleet.countryCode || booking.countryCode || countryProfile.iso2,
      booking_method: bookingMethod,
      estimated_distance_km: booking.distanceKm ? Number(booking.distanceKm) : null,
      booked_hours: bookingMethod === "time" && booking.bookedHours ? Number(booking.bookedHours) : null,
      pickup_latitude: booking.pickupPoint?.lat ?? null,
      pickup_longitude: booking.pickupPoint?.lng ?? null,
      destination_latitude: booking.destinationPoint?.lat ?? null,
      destination_longitude: booking.destinationPoint?.lng ?? null,
      base_fare_snapshot: fare?.baseFare || null,
      rate_snapshot: fare?.rate || null,
      fare_amount: fare?.ready ? fare.amount : null,
      fare_currency: fareCurrency,
      scheduled_at: buildScheduledAt(booking),
      status: "requested",
      created_at: now,
      updated_at: now,
    };
  });

  // Optional receiver number for a delivery (column added 2026-10-22); only
  // sent when given, so a booking never fails on a database without it.
  const receiverPhone = tripType === "delivery" ? String(booking.receiverPhone || "").trim() : "";
  if (receiverPhone) payloads.forEach((payload) => { payload.receiver_phone = receiverPhone; });
  // Who receives it and who sends it (columns added 2026-12-26).
  const people = tripType === "delivery" ? {
    ...(booking.receiverName ? { receiver_name: String(booking.receiverName).trim().slice(0, 120) } : {}),
    ...(booking.senderName ? { sender_name: String(booking.senderName).trim().slice(0, 120) } : {}),
    ...(booking.senderConfirmed ? { sender_confirmed_at: now } : {}),
  } : {};
  payloads.forEach((payload) => Object.assign(payload, people));

  const legacyPayloads = payloads.map((payload) => ({
    passenger_id: passenger.id,
    fleet_id: payload.fleet_id,
    trip_mode: tripType,
    pickup_label: payload.pickup_label,
    destination_label: payload.destination_label,
    fare_amount: payload.fare_amount,
    fare_currency: payload.fare_currency,
    scheduled_at: payload.scheduled_at,
    status: "requested",
    created_at: now,
    updated_at: now,
  }));

  let { data, error } = await supabase
    .from("transport_trips")
    .insert(payloads)
    .select();

  if (error && Object.keys(people).length && /receiver_name|sender_name|sender_confirmed_at/i.test(error.message || "")) {
    payloads.forEach((payload) => Object.keys(people).forEach((key) => { delete payload[key]; }));
    ({ data, error } = await supabase.from("transport_trips").insert(payloads).select());
  }

  if (error && receiverPhone && /receiver_phone/i.test(error.message || "")) {
    payloads.forEach((payload) => { delete payload.receiver_phone; });
    ({ data, error } = await supabase.from("transport_trips").insert(payloads).select());
  }

  if (error && shouldTryLegacyTripPayload(error)) {
    const legacyResult = await supabase
      .from("transport_trips")
      .insert(legacyPayloads)
      .select();

    data = Array.isArray(legacyResult.data)
      ? legacyResult.data.map((trip) => ({
          ...trip,
          passenger_name: passengerName,
          trip_type: trip.trip_type || trip.trip_mode || tripType,
          title: trip.title || title,
        }))
      : legacyResult.data;
    error = legacyResult.error;
  }

  if (error) {
    const selfError = toSelfActionError(error);
    if (selfError !== error) throw selfError;
    throw new Error(friendlyErrorMessage(error, "Unable to send this booking to the operator."));
  }

  const trips = Array.isArray(data) ? data : [data].filter(Boolean);
  // Optional front picture: saved before operators are told, so it is there
  // when they open the request. Never fails the booking.
  if (booking.frontPictureUrl) {
    await saveFrontPicture(FRONT_PICTURE_KINDS.trip, trips.map((trip) => trip?.id), booking.frontPictureUrl);
  }
  await notifyOperatorsAboutTrips({ trips, fleets: targetFleets, booking, passengerName, tripType, now });
  const primaryTrip = trips[0] || null;

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("transport-booking-created", {
      detail: {
        booking: primaryTrip,
        trips,
        notifiedFleetCount: trips.length,
      },
    }));
  }

  return {
    ...primaryTrip,
    broadcastTrips: trips,
    notifiedFleetCount: trips.length,
  };
}

export async function updateTransportTripStatus(tripId, status, patch = {}) {
  if (!tripId) throw new Error("Choose a trip to update.");
  if (!status) throw new Error("Choose the next trip status.");

  const payload = {
    status,
    updated_at: new Date().toISOString(),
  };

  if (patch.fareAmount !== undefined && patch.fareAmount !== "") {
    payload.fare_amount = Number(patch.fareAmount);
    payload.fare_currency = patch.fareCurrency || getCountryCurrencyCode(patch.countryCode || patch.country);
  }

  if (patch.startRequestedAt !== undefined) payload.start_requested_at = patch.startRequestedAt;
  if (patch.startedAt !== undefined) payload.started_at = patch.startedAt;
  if (patch.pausedAt !== undefined) payload.paused_at = patch.pausedAt;
  if (patch.pausedSeconds !== undefined) payload.paused_seconds = Math.max(0, Number(patch.pausedSeconds || 0));
  if (patch.distanceCoveredMeters !== undefined) payload.distance_covered_meters = Math.max(0, Number(patch.distanceCoveredMeters || 0));
  if (patch.lastLocationLatitude !== undefined) payload.last_location_latitude = patch.lastLocationLatitude;
  if (patch.lastLocationLongitude !== undefined) payload.last_location_longitude = patch.lastLocationLongitude;
  if (patch.lastLocationAt !== undefined) payload.last_location_at = patch.lastLocationAt;
  if (patch.endedBy !== undefined) payload.ended_by = patch.endedBy;

  const { data, error } = await supabase
    .from("transport_trips")
    .update(payload)
    .eq("id", tripId)
    .select()
    .maybeSingle();

  if (error) {
    throw new Error(friendlyErrorMessage(error, "Unable to update this trip."));
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("transport-trip-updated", { detail: { trip: data } }));
  }

  return data;
}

export async function cancelTransportTrip(tripId) {
  return updateTransportTripStatus(tripId, "cancelled", { endedBy: "passenger" });
}

// Operator: leaving now for a trip booked for later. The passenger is told
// and the remaining reminders stop (mark_transport_trip_on_the_way).
export async function markTransportTripOnTheWay(tripId) {
  const { data, error } = await supabase.rpc("mark_transport_trip_on_the_way", { p_trip_id: tripId });
  if (error) throw error;
  return data;
}

export async function requestTransportTripStart(tripId) {
  return updateTransportTripStatus(tripId, "start_requested", {
    startRequestedAt: new Date().toISOString(),
  });
}

export async function confirmTransportTripStart(tripId) {
  return updateTransportTripStatus(tripId, "in_progress", {
    startedAt: new Date().toISOString(),
    pausedAt: null,
  });
}

// Deliveries skip the ride's arrive / start-approval steps: once the operator
// has the item, the trip goes live and the owner can track the parcel.
export async function markTransportParcelCollected(tripId) {
  return updateTransportTripStatus(tripId, "in_progress", {
    startedAt: new Date().toISOString(),
    pausedAt: null,
  });
}

export async function declineTransportTripStart(tripId) {
  return updateTransportTripStatus(tripId, "arrived", {
    startRequestedAt: null,
  });
}

export async function pauseTransportTrip(trip) {
  return updateTransportTripStatus(trip.id, "paused", {
    pausedAt: new Date().toISOString(),
  });
}

export async function continueTransportTrip(trip) {
  const pausedAt = trip.pausedAt ? new Date(trip.pausedAt).getTime() : Date.now();
  const additionalPausedSeconds = Math.max(0, Math.round((Date.now() - pausedAt) / 1000));
  return updateTransportTripStatus(trip.id, "in_progress", {
    pausedAt: null,
    pausedSeconds: Number(trip.pausedSeconds || 0) + additionalPausedSeconds,
  });
}

export async function endTransportTrip(trip) {
  const currentPausedSeconds = trip.pausedAt
    ? Number(trip.pausedSeconds || 0) + Math.max(0, Math.round((Date.now() - new Date(trip.pausedAt).getTime()) / 1000))
    : Number(trip.pausedSeconds || 0);
  const elapsedSeconds = Math.max(
    0,
    Math.round((Date.now() - new Date(trip.startedAt || Date.now()).getTime()) / 1000) - currentPausedSeconds,
  );
  const rate = Number(trip.rateSnapshot || 0);
  const baseFare = Number(trip.baseFareSnapshot || 0);
  const units = trip.bookingMethod === "time"
    ? elapsedSeconds / 3600
    : Number(trip.distanceCoveredMeters || 0) / 1000;
  const fareAmount = rate ? Math.max(baseFare, rate * units) : Number(trip.fareAmount || 0);

  return updateTransportTripStatus(trip.id, "completed", {
    fareAmount,
    pausedAt: null,
    pausedSeconds: currentPausedSeconds,
    endedBy: "passenger",
  });
}

export async function updateTransportTripProgress(tripId, progress) {
  if (!tripId) return null;

  // Monotonic, authorized progress write: distance can only increase and only
  // the passenger or the assigned operator may report it, so the driver's device
  // can track distance without a lower/stale reading ever reducing the fare.
  const { data, error } = await supabase.rpc("record_transport_trip_progress", {
    p_trip_id: tripId,
    p_distance_meters: Math.max(0, Number(progress.distanceCoveredMeters || 0)),
    p_latitude: progress.latitude != null && progress.latitude !== "" ? Number(progress.latitude) : null,
    p_longitude: progress.longitude != null && progress.longitude !== "" ? Number(progress.longitude) : null,
  });

  if (error) throw new Error(friendlyErrorMessage(error, "Unable to update live trip distance."));
  return data;
}

export async function submitTransportSupportTicket(input) {
  const passenger = await getCurrentPassenger("Sign in to prepare a support ticket.");
  const ticket = {
    id: `local-support-${Date.now()}`,
    passengerId: passenger.id,
    passengerName: passenger.name,
    tripId: input.tripId || "",
    fleetId: input.fleetId || "",
    topic: input.topic || "Trip support",
    ...supportTicketPriority(input.priority),
    body: String(input.body || "").trim(),
    createdAt: new Date().toISOString(),
  };

  if (!ticket.body) throw new Error("Add a clear support message first.");

  const { data, error } = await supabase
    .from("transport_support_tickets")
    .insert({
      passenger_id: ticket.passengerId,
      passenger_name: ticket.passengerName,
      trip_id: ticket.tripId || null,
      fleet_id: ticket.fleetId || null,
      topic: ticket.topic,
      priority: ticket.priority,
      body: ticket.safetyCritical ? `[Safety critical]\n${ticket.body}` : ticket.body,
      status: "open",
      created_at: ticket.createdAt,
    })
    .select()
    .maybeSingle();

  if (error) {
    throw new Error(friendlyErrorMessage(error, "Unable to send this request to KunThai UrRide support."));
  }
  return { synced: true, ticket: data };
}

export async function submitTransportTripReview({ trip, rating, comment }) {
  await getCurrentPassenger("Sign in to review this trip.");
  const score = Number(rating || 0);
  if (!trip?.fleet?.operatorRecordId) throw new Error("Operator review record is not available yet.");
  if (score < 1) throw new Error("Choose a rating before submitting.");

  const { error } = await supabase.rpc("submit_verified_transport_review", {
    p_operator_id: trip.fleet.operatorRecordId,
    p_rating: score,
    p_review_text: String(comment || "").trim(),
    p_trip_id: trip.id,
  });

  if (error) throw new Error(friendlyErrorMessage(error, "Unable to submit this review."));
  return updateTransportTripStatus(trip.id, "completed");
}
