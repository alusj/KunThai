import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

import { defaultFleetService, fleetOffersService } from "./fleetServiceOffer.js";

const src = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, src), "utf8");

test("every fleet lookup names which link to the operator it means", () => {
  // Fleets and operators are linked twice in the database; without the name,
  // every fleet list and profile was refused ("more than one relationship").
  const service = read("components/services/transportFleetService.js");
  assert.match(service, /transport_operators!transport_fleets_operator_id_fkey\(/);
  readdirSync(src, { recursive: true })
    .filter((path) => /\.jsx?$/.test(path) && !path.includes(".test."))
    .forEach((path) => {
      assert.doesNotMatch(read(path), /["'`,]\s*transport_operators\s*\(/, path);
    });
});

test("an operator who changed from rides to deliveries is only there for deliveries", () => {
  const changed = { serviceCategory: "Delivery", acceptsRide: false, acceptsDelivery: true };
  assert.equal(fleetOffersService(changed, "ride"), false);
  assert.equal(fleetOffersService(changed, "delivery"), true);
  assert.equal(defaultFleetService(changed), "delivery");
  // Registered for rides, deliveries switched on and rides off since.
  assert.equal(defaultFleetService({ serviceCategory: "Transport", acceptsRide: false, acceptsDelivery: true }), "delivery");
  assert.equal(defaultFleetService({ serviceCategory: "Both", acceptsRide: true, acceptsDelivery: true }), "ride");
});

test("no Book button decides ride or delivery from the old category", () => {
  [
    "components/transport/Body/NearbyOperators.jsx",
    "components/transport/SavedOperatorsScreen.jsx",
    "components/transport/booking/TransportBookingDrawer.jsx",
    "Backend/services/ai/tripBookingFlow.js",
  ].forEach((path) => {
    const code = read(path);
    assert.doesNotMatch(code, /serviceCategory === "Delivery" \? "delivery"/, path);
  });
  // The buttons say nothing about it; the booking form reads what the fleet
  // offers, and asks when it does both.
  assert.match(read("components/transport/Body/NearbyOperators.jsx"), /mode: "",/);
  assert.match(read("components/transport/SavedOperatorsScreen.jsx"), /mode: "",/);
  assert.match(read("components/transport/booking/TransportBookingDrawer.jsx"), /import \{[^}]*\bfleetServices\b[^}]*\} from "\.\.\/\.\.\/services\/fleetServiceOffer"/);
  // KAI asks "a ride or a parcel?" first, and turns down an operator whose own
  // answers do not offer that.
  const kai = read("Backend/services/ai/tripBookingFlow.js");
  assert.match(kai, /import \{[^}]*\bfleetOffersService\b[^}]*\} from "[./]+components\/services\/fleetServiceOffer"/);
  assert.match(kai, /if \(!fleetOffersService\(fleet, mode\)\)/);
});
