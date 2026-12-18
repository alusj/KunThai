// Trips booked for later: when an operator counts as busy, when "I'm on my
// way" can be tapped, and which bookings clash. The same numbers live in the
// database (20261209150700_urride_scheduled_trip_reminders.sql); change both
// together.
//
// Works with raw transport_trips rows and with the app's mapped trips
// (operator dashboard: raw kept on .raw; passenger trips: scheduledAt,
// onTheWayAt, rawStatus).

/** An accepted trip for later counts as busy from this many minutes before pickup. */
export const BUSY_BEFORE_PICKUP_MINUTES = 20;
/** A booking at least this far away is "for later": an operator on a trip can still take it. */
export const LATER_PICKUP_MINUTES = 30;
/** "I'm on my way" can be tapped from this many minutes before pickup. */
export const ON_THE_WAY_FROM_MINUTES = 180;
/** Two pickups closer than this are flagged to the operator. */
export const CLASH_MINUTES = 60;
/** The passenger is warned when the operator hasn't confirmed this close to pickup. */
export const PASSENGER_WARNING_MINUTES = 10;
/** No warning within this many minutes of the operator accepting (they just saw it). */
const FRESH_MINUTES = 10;

const MINUTE = 60 * 1000;
const WORKING_STATUSES = ["arrived", "start_requested", "in_progress", "paused"];
const WAITING_STATUSES = ["requested", "waiting_operator", "pending_confirmation"];

function pick(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== "");
}

function toTime(value) {
  if (value === undefined || value === null || value === "") return null;
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
}

function nowTime(now) {
  return toTime(now ?? Date.now()) ?? Date.now();
}

export function tripStatus(trip) {
  return String(pick(trip?.raw?.status, trip?.rawStatus, trip?.status) || "");
}

/** Pickup time in ms, or null when booked for now. */
export function tripPickupTime(trip) {
  return toTime(pick(trip?.raw?.scheduled_at, trip?.scheduled_at, trip?.scheduledAt));
}

export function tripOnTheWayAt(trip) {
  return toTime(pick(trip?.raw?.operator_on_way_at, trip?.operator_on_way_at, trip?.onTheWayAt));
}

function tripAcceptedAt(trip) {
  return toTime(pick(trip?.raw?.operator_accepted_at, trip?.operator_accepted_at, trip?.operatorAcceptedAt));
}

function tripCreatedAt(trip) {
  return toTime(pick(trip?.raw?.created_at, trip?.created_at, trip?.createdAt));
}

function isOpenBooking(trip) {
  return Boolean(pick(trip?.raw?.open_booking_id, trip?.open_booking_id, trip?.openBookingId));
}

/** Whole minutes until pickup (negative once it has passed), or null for "now". */
export function minutesUntilPickup(trip, now) {
  const pickup = tripPickupTime(trip);
  if (pickup === null) return null;
  return Math.ceil((pickup - nowTime(now)) / MINUTE);
}

/** A pickup far enough away that an operator on a trip can still take it. */
export function isLaterPickup(scheduledAt, now) {
  const pickup = toTime(scheduledAt);
  return pickup !== null && pickup > nowTime(now) + LATER_PICKUP_MINUTES * MINUTE;
}

/** The operator is working on this trip right now (and so is busy). */
export function isTripWorkingNow(trip, now) {
  const status = tripStatus(trip);
  if (WORKING_STATUSES.includes(status)) return true;
  if (status !== "accepted") return false;
  const pickup = tripPickupTime(trip);
  if (pickup === null || tripOnTheWayAt(trip) !== null) return true;
  return pickup <= nowTime(now) + BUSY_BEFORE_PICKUP_MINUTES * MINUTE;
}

/** Accepted for later, and the operator hasn't left for it yet. */
export function isUpcomingTrip(trip, now) {
  return tripStatus(trip) === "accepted" && !isTripWorkingNow(trip, now);
}

export function upcomingTrips(trips, now) {
  return (trips || [])
    .filter((trip) => isUpcomingTrip(trip, now))
    .sort((a, b) => (tripPickupTime(a) ?? 0) - (tripPickupTime(b) ?? 0));
}

/** "I'm on my way": accepted, booked for later, not tapped yet, within 3 hours of pickup. */
export function onTheWayState(trip, now) {
  if (tripStatus(trip) !== "accepted" || tripPickupTime(trip) === null) return "none";
  if (tripOnTheWayAt(trip) !== null) return "done";
  return minutesUntilPickup(trip, now) <= ON_THE_WAY_FROM_MINUTES ? "ready" : "early";
}

/**
 * What the operator should know before accepting a request:
 *   { kind: "onTrip" }                    a "now" request while working on a trip;
 *   { kind: "pickupSoon", trip }          a "now" request with one of their pickups within the hour;
 *   { kind: "nearPickup", trip }          a later request less than an hour from another pickup;
 *   null                                  nothing to flag.
 */
export function requestClash(request, trips, now) {
  if (!WAITING_STATUSES.includes(tripStatus(request))) return null;
  const current = nowTime(now);
  const others = (trips || []).filter((trip) => trip && String(trip.id) !== String(request?.id));
  const requestPickup = tripPickupTime(request);
  const later = isLaterPickup(requestPickup, current);
  const accepted = others.filter((trip) => tripStatus(trip) === "accepted" || WORKING_STATUSES.includes(tripStatus(trip)));

  if (!later) {
    if (accepted.some((trip) => isTripWorkingNow(trip, current))) return { kind: "onTrip" };
    const soon = upcomingTrips(accepted, current)
      .find((trip) => tripPickupTime(trip) - current < CLASH_MINUTES * MINUTE);
    return soon ? { kind: "pickupSoon", trip: soon } : null;
  }

  const near = accepted
    .filter((trip) => tripPickupTime(trip) !== null)
    .sort((a, b) => Math.abs(tripPickupTime(a) - requestPickup) - Math.abs(tripPickupTime(b) - requestPickup))
    .find((trip) => Math.abs(tripPickupTime(trip) - requestPickup) < CLASH_MINUTES * MINUTE);
  return near ? { kind: "nearPickup", trip: near } : null;
}

/**
 * Passenger side: 10 minutes or less to a pickup booked for later and the
 * operator hasn't said they're on the way ("notConfirmed"), or hasn't
 * answered a direct booking ("notAnswered"). Otherwise null.
 */
export function passengerPickupWarning(trip, now) {
  const status = tripStatus(trip);
  const minutes = minutesUntilPickup(trip, now);
  if (minutes === null || minutes > PASSENGER_WARNING_MINUTES || minutes < -60) return null;
  if (tripOnTheWayAt(trip) !== null) return null;
  const current = nowTime(now);
  if (status === "accepted") {
    const since = tripAcceptedAt(trip) ?? tripCreatedAt(trip);
    if (since !== null && since > current - FRESH_MINUTES * MINUTE) return null;
    return { kind: "notConfirmed", minutes: Math.max(0, minutes) };
  }
  if (WAITING_STATUSES.includes(status) && !isOpenBooking(trip)) {
    return { kind: "notAnswered", minutes: Math.max(0, minutes) };
  }
  return null;
}

function pad(value) {
  return String(value).padStart(2, "0");
}

/** Earliest pickup a busy operator can be booked for, as a datetime-local value. */
export function earliestLaterPickupInput(now) {
  const date = new Date(nowTime(now) + (LATER_PICKUP_MINUTES + 1) * MINUTE);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
