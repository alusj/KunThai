import assert from "node:assert/strict";
import test from "node:test";
import {
  earliestLaterPickupInput,
  isLaterPickup,
  isTripWorkingNow,
  isUpcomingTrip,
  minutesUntilPickup,
  onTheWayState,
  passengerPickupWarning,
  requestClash,
  upcomingTrips,
} from "./tripTiming.js";

const NOW = new Date("2026-12-09T12:00:00Z").getTime();
const at = (minutes) => new Date(NOW + minutes * 60 * 1000).toISOString();
// Operator dashboard trips keep the database row on .raw.
const opTrip = (id, status, pickupMinutes, extra = {}) => ({
  id,
  status,
  raw: { id, status, scheduled_at: pickupMinutes === null ? null : at(pickupMinutes), ...extra },
});

test("busy: a trip for now is busy from acceptance", () => {
  assert.equal(isTripWorkingNow(opTrip("a", "accepted", null), NOW), true);
  assert.equal(isTripWorkingNow(opTrip("a", "in_progress", 600), NOW), true);
  assert.equal(isTripWorkingNow(opTrip("a", "requested", null), NOW), false);
});

test("busy: a trip for later is not busy until 20 minutes before, or once on the way", () => {
  assert.equal(isTripWorkingNow(opTrip("a", "accepted", 2 * 24 * 60), NOW), false);
  assert.equal(isTripWorkingNow(opTrip("a", "accepted", 21), NOW), false);
  assert.equal(isTripWorkingNow(opTrip("a", "accepted", 20), NOW), true);
  assert.equal(isTripWorkingNow(opTrip("a", "accepted", 90, { operator_on_way_at: at(-1) }), NOW), true);
  assert.equal(isUpcomingTrip(opTrip("a", "accepted", 90), NOW), true);
  assert.equal(isUpcomingTrip(opTrip("a", "arrived", 90), NOW), false);
});

test("upcoming trips are sorted by pickup", () => {
  const list = upcomingTrips([opTrip("late", "accepted", 300), opTrip("now", "accepted", null), opTrip("soon", "accepted", 60)], NOW);
  assert.deepEqual(list.map((trip) => trip.id), ["soon", "late"]);
});

test("later means more than 30 minutes away", () => {
  assert.equal(isLaterPickup(null, NOW), false);
  assert.equal(isLaterPickup(at(30), NOW), false);
  assert.equal(isLaterPickup(at(31), NOW), true);
  assert.equal(minutesUntilPickup(opTrip("a", "accepted", 45), NOW), 45);
  assert.equal(minutesUntilPickup(opTrip("a", "accepted", null), NOW), null);
});

test("I'm on my way: from 3 hours before pickup, once", () => {
  assert.equal(onTheWayState(opTrip("a", "accepted", 181), NOW), "early");
  assert.equal(onTheWayState(opTrip("a", "accepted", 180), NOW), "ready");
  assert.equal(onTheWayState(opTrip("a", "accepted", 30, { operator_on_way_at: at(-5) }), NOW), "done");
  assert.equal(onTheWayState(opTrip("a", "accepted", null), NOW), "none");
  assert.equal(onTheWayState(opTrip("a", "arrived", 30), NOW), "none");
});

test("clash: a now request while on a trip, or with a pickup within the hour", () => {
  const request = opTrip("r", "requested", null);
  assert.deepEqual(requestClash(request, [request, opTrip("t", "in_progress", null)], NOW), { kind: "onTrip" });
  const upcoming = opTrip("u", "accepted", 50);
  assert.equal(requestClash(request, [upcoming], NOW).kind, "pickupSoon");
  assert.equal(requestClash(request, [upcoming], NOW).trip.id, "u");
  assert.equal(requestClash(request, [opTrip("u", "accepted", 90)], NOW), null);
});

test("clash: a later request less than an hour from another pickup", () => {
  const request = opTrip("r", "requested", 240);
  assert.equal(requestClash(request, [opTrip("u", "accepted", 200)], NOW).kind, "nearPickup");
  assert.equal(requestClash(request, [opTrip("u", "accepted", 120)], NOW), null);
  // Being on a trip now does not matter for a booking hours away.
  assert.equal(requestClash(request, [opTrip("t", "in_progress", null)], NOW), null);
  // Accepted trips only; another waiting request is not a clash.
  assert.equal(requestClash(request, [opTrip("w", "requested", 230)], NOW), null);
});

test("passenger warning: 10 minutes to go and the operator hasn't confirmed", () => {
  const trip = { id: "p", rawStatus: "accepted", scheduledAt: at(10), operatorAcceptedAt: at(-120) };
  assert.deepEqual(passengerPickupWarning(trip, NOW), { kind: "notConfirmed", minutes: 10 });
  assert.equal(passengerPickupWarning({ ...trip, scheduledAt: at(11) }, NOW), null);
  assert.equal(passengerPickupWarning({ ...trip, onTheWayAt: at(-3) }, NOW), null);
  // Accepted a moment ago: no warning yet.
  assert.equal(passengerPickupWarning({ ...trip, operatorAcceptedAt: at(-2) }, NOW), null);
  // Booked for now: never.
  assert.equal(passengerPickupWarning({ ...trip, scheduledAt: "" }, NOW), null);
});

test("passenger warning: a direct booking not answered; open bookings are left alone", () => {
  const trip = { id: "p", rawStatus: "requested", scheduledAt: at(5), createdAt: at(-600) };
  assert.deepEqual(passengerPickupWarning(trip, NOW), { kind: "notAnswered", minutes: 5 });
  assert.equal(passengerPickupWarning({ ...trip, openBookingId: "g" }, NOW), null);
  assert.equal(passengerPickupWarning({ ...trip, rawStatus: "arrived" }, NOW), null);
});

test("earliest pickup for a busy operator is 31 minutes ahead, local time", () => {
  const value = earliestLaterPickupInput(NOW);
  assert.match(value, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  const minutes = Math.round((new Date(value).getTime() - NOW) / 60000);
  assert.equal(minutes, 31);
});
