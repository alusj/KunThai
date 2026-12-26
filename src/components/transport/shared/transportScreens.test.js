import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { screenBehind, transportScreenKey } from "./transportScreens.js";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const transport = read("../Transport.jsx");
const stage = read("./ScreenStage.jsx");

test("each screen has its own name, and the home is what is left", () => {
  assert.equal(transportScreenKey({}), "home");
  assert.equal(transportScreenKey({ fleetList: "ride:Motorcycle" }), "fleets:ride:Motorcycle");
  assert.equal(transportScreenKey({ fleetList: "ride", fleetId: "a" }), "fleet:a");
  assert.notEqual(transportScreenKey({ fleetId: "a" }), transportScreenKey({ fleetId: "b" }));
  assert.equal(transportScreenKey({ operatorDashboard: true, companyWorkspace: true }), "company");
});

test("the opening outline and the dashboard it becomes are one screen", () => {
  assert.equal(transportScreenKey({ opening: "operator" }), transportScreenKey({ operatorDashboard: true }));
  assert.equal(transportScreenKey({ opening: "company" }), transportScreenKey({ companyWorkspace: true }));
});

test("Back leads to the screen that is really drawn next", () => {
  const behind = (state) => screenBehind(state);
  assert.equal(behind({ operatorDashboard: true }), "home");
  assert.equal(behind({ opening: "operator" }), "home");
  assert.equal(behind({ companyWorkspace: true, operatorDashboard: true }), "operator");
  assert.equal(behind({ companyOperatorDashboard: true }), "company");
  assert.equal(behind({ fleetEdit: true }), "operator");
  assert.equal(behind({ fleetId: "a", fleetList: "ride" }), "fleets:ride");
  assert.equal(behind({ fleetId: "a", fleetReturnCompanyId: "c" }), "company-profile:c");
  assert.equal(behind({ companyId: "c", companyReturnRentalId: "r" }), "rental:r");
  assert.equal(behind({ rentalId: "r", rentalReturnCompanyId: "c" }), "company-profile:c");
  // Booked from a fleet: the list and the profile are closed by then.
  assert.equal(behind({ trips: true }), "home");
  assert.equal(behind({ trips: true, savedOperators: true }), "saved");
  assert.equal(behind({ registration: true, registrationType: "solo", registrationSource: "transport-chooser" }), "registration");
  assert.equal(behind({ registration: true, registrationType: "company", registrationSource: "company-workspace" }), "company");
  assert.equal(behind({ registration: true }), "home");
});

test("the names follow the order in which Transport.jsx draws its screens", () => {
  const drawn = [
    /\n {2}if \(rentalTarget\) \{/,
    /\n {2}if \(registrationAreaPreviewOpen && !\(registrationOpen && registrationType\)\) \{/,
    /\n {2}if \(operatorInviteDocumentsInvite\) \{/,
    /\n {2}if \(registrationOpen\) \{/,
    /\n {2}if \(companyOperatorDashboardOpen && companyOperatorAccount\) \{/,
    /\n {2}if \(companyWorkspaceOpen && !companyHqDenied\) \{/,
    /\n {2}if \(fleetEditOpen && operatorAccount\) \{/,
    /\n {2}if \(operatorDashboardOpen && operatorAccount\) \{/,
    /\n {2}if \(activeCompanyId && !guest\) \{/,
    /\n {2}if \(activeFleetId && !guest\) \{/,
    /\n {2}if \(activeTripsOpen\) \{/,
    /\n {2}if \(savedOperatorsOpen\) \{/,
    /\n {2}if \(fleetSelection\) \{/,
    /\n {2}if \(pendingOwnSurface\) \{/,
  ].map((block) => transport.search(block));
  assert.ok(drawn.every((at) => at > 0), String(drawn));
  assert.deepEqual(drawn, [...drawn].sort((a, b) => a - b));

  // Everything open at once, taken away from the top: the same order.
  const all = {
    rentalId: "r", areaPreview: true, inviteDocuments: true, registration: true, companyOperatorDashboard: true,
    companyWorkspace: true, fleetEdit: true, operatorDashboard: true, companyId: "c", fleetId: "f", trips: true,
    savedOperators: true, fleetList: "l", opening: "operator",
  };
  const names = Object.keys(all).map((flag) => {
    const name = transportScreenKey(all);
    delete all[flag];
    return name;
  });
  assert.deepEqual(names, [
    "rental:r", "area-preview", "invite-documents", "registration", "company-operator", "company", "fleet-edit",
    "operator", "company-profile:c", "fleet:f", "trips", "saved", "fleets:l", "operator",
  ]);
});

test("no UrRide screen is left without the one before it in sight", () => {
  // Drawn off the stage, or with an entrance of its own, leaving it would
  // uncover an empty screen.
  const drawing = transport.slice(transport.indexOf("  const screenKey = transportScreenKey(screens);"), transport.indexOf("// getOperatorAccount's \"not signed in\" refusal"));
  const returns = drawing.match(/\n {2,6}return (?!\()[^\n]*/g) || [];
  assert.ok(returns.length >= 14);
  returns.forEach((line) => assert.match(line, /return (renderWithAreaView|renderOnStage)\(/));
  assert.doesNotMatch(transport, /kt-explore-stack-(enter|leave)|navMotionClass\.(backIn|pop)/);
  // The arrow, Back and the finger all leave the same way.
  const backs = drawing.match(/\n {8,12}onBack=\{[^\n]*/g) || [];
  assert.ok(backs.length >= 12);
  backs.filter((line) => !/leaveScreen\(|closeOperatorDashboard/.test(line)).forEach((line) => assert.match(line, /onBack=\{\(\) => \{$/));
  assert.equal((drawing.match(/The map covers everything at once/g) || []).length, 2);
});

test("the copy never stays over a screen in use, and nothing shows on a touch alone", () => {
  assert.match(stage, /const COVER_MAX_MS = 900;/);
  assert.match(stage, /maxWaitMs: COVER_MAX_MS/);
  assert.match(stage, /addEventListener\("pointerdown", this\.used/);
  // iOS sends no click when something hidden comes into view between the
  // finger's touch and its lift.
  const touched = stage.slice(stage.indexOf("  touched = "), stage.indexOf("  // The finger is pulling"));
  assert.doesNotMatch(touched, /show\(|mount|setState|style/);
  assert.match(stage, /if \(!fingerPulls\(this\.pull, touch\)\) return;[\s\S]*this\.show\("behind"\)/);
});

test("the operator's dashboard follows the finger, a page inside it does not", () => {
  assert.match(read("../OperatorDashboardScreen.jsx"), /data-swipe-follow=\{operatorNavigation\.canPop \? undefined : ""\}/);
  for (const screen of ["FleetListScreen", "SavedOperatorsScreen", "ActiveTripsScreen", "FleetProfileScreen", "PublicCompanyProfileScreen", "CompanyWorkspaceScreen"]) {
    assert.match(read(`../${screen}.jsx`), /data-back-swipe-scope data-swipe-follow>/, screen);
  }
});
