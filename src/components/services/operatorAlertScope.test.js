import assert from "node:assert/strict";
import test from "node:test";

import { operatorAlertQuery, ownOperatorDashboardOptions } from "./operatorAlertScope.js";

const VEHICLE = "645d1727-29fc-4354-b918-4ad1d3381928";

test("the operator's own vehicle lists every alert, as before", () => {
  assert.deepEqual(operatorAlertQuery({ fleetScoped: false, fleetId: VEHICLE }), { load: true, orFilter: "" });
  assert.deepEqual(operatorAlertQuery(), { load: true, orFilter: "" });
});

test("a company vehicle opened by its operator lists its alerts and the ones tied to no vehicle", () => {
  assert.deepEqual(
    operatorAlertQuery({ fleetScoped: true, ownAlerts: true, fleetId: VEHICLE }),
    { load: true, orFilter: `fleet_id.eq.${VEHICLE},fleet_id.is.null` },
  );
});

test("a company vehicle not linked yet lists only the alerts tied to no vehicle", () => {
  assert.deepEqual(
    operatorAlertQuery({ fleetScoped: true, ownAlerts: true, fleetId: "" }),
    { load: true, orFilter: "fleet_id.is.null" },
  );
});

test("a company's read-only view of an operator lists none of the operator's alerts", () => {
  assert.deepEqual(operatorAlertQuery({ fleetScoped: true, fleetId: VEHICLE }), { load: false, orFilter: "" });
  assert.deepEqual(operatorAlertQuery({ fleetScoped: true, ownAlerts: false, fleetId: VEHICLE }), { load: false, orFilter: "" });
});

test("the operator's own dashboard is the company vehicle's while they work for a company", () => {
  assert.deepEqual(ownOperatorDashboardOptions({ companyFleetId: "52d9a254" }), { fleetScoped: true, ownAlerts: true });
  assert.deepEqual(ownOperatorDashboardOptions({ companyFleetId: "" }), { fleetScoped: false, ownAlerts: true });
  assert.deepEqual(ownOperatorDashboardOptions(null), { fleetScoped: false, ownAlerts: true });
});
