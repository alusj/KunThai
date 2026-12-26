import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const migration = read("supabase/migrations/20270104093700_urride_requests_reach_offline_operators.sql");

// The text of one "create or replace function" in the migration.
function sqlFunction(name) {
  const start = migration.search(new RegExp(`create or replace function (public\\.)?${name}\\s*\\(`, "i"));
  assert.notEqual(start, -1, `${name} is in the migration`);
  const next = migration.slice(start + 10).search(/create or replace function/i);
  return migration.slice(start, next === -1 ? undefined : start + 10 + next);
}

test("an open booking asks operators whose app is closed or who are offline", () => {
  const candidates = sqlFunction("transport_broadcast_candidates");
  assert.match(candidates, /left join/i, "an operator without a known position is asked too");
  assert.doesNotMatch(candidates, /interval '2 minutes'/i, "being in the app is not a condition");
  assert.match(sqlFunction("transport_open_booking_eligible_fleets"), /transport_company_fleet_takes_requests/i);
});

test("the category stays the rule: rides to ride operators, parcels to delivery operators", () => {
  const eligible = sqlFunction("transport_open_booking_eligible_fleets");
  assert.match(eligible, /accepts_ride/i);
  assert.match(eligible, /accepts_delivery/i);
});

test("booking waits for one answer from the server, not for pictures, clocks or lists", () => {
  const direct = read("src/components/services/bookingService.js");
  assert.doesNotMatch(direct, /auth\.getUser\(/, "the sign-in kept on the phone is enough");
  assert.doesNotMatch(direct, /await saveFrontPicture/);
  assert.doesNotMatch(read("src/components/services/broadcastBookingService.js"), /await saveFrontPicture/);
  assert.match(read("src/components/services/openBookingService.js"), /announceBookingCreated/);
});

test("no Book button or Accept button is blocked because someone is offline", () => {
  for (const path of [
    "src/components/transport/FleetListScreen.jsx",
    "src/components/transport/SavedOperatorsScreen.jsx",
    "src/components/transport/Body/NearbyOperators.jsx",
    "src/components/transport/operator/OperatorTripRequestCard.jsx",
  ]) {
    assert.doesNotMatch(read(path), /disabled=\{!isActive/, path);
  }
});
