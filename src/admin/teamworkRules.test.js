import assert from "node:assert/strict";
import test from "node:test";

import { decisionTextReady, formatMoney, groupActivity, teamAlertTarget, teamName, viewProgress } from "./teamworkRules.js";

test("activity is grouped by the team that owns it, unknown areas are left out", () => {
  const groups = groupActivity([
    { area: "rides_taken", team: "transport" }, { area: "posts", team: "explore" }, { area: "messages", team: "explore" }, { area: "orders_bought", team: "marketplace" },
  ]);
  assert.deepEqual(groups.map((group) => [group.team, group.areas.map((area) => area.area)]), [["explore", ["posts"]], ["marketplace", ["orders_bought"]], ["transport", ["rides_taken"]]]);
  assert.deepEqual(groupActivity(null), []);
});

test("team names and money", () => {
  assert.equal(teamName("transport"), "UrRide");
  assert.equal(teamName("platform"), "KunThai");
  assert.equal(formatMoney(1250.5, "SLE"), "SLE 1,250.5");
  assert.equal(formatMoney(0, "SLE"), "SLE 0");
  assert.equal(formatMoney(null, "SLE"), "");
});

test("progress names the teams that have not answered", () => {
  assert.deepEqual(viewProgress([{ team: "explore", answeredAt: "x" }, { team: "marketplace" }]), { total: 2, answered: 1, waiting: ["UrMall"] });
});

test("agreeing needs a message for the person, declining a reason", () => {
  assert.equal(decisionTextReady("approve", "too short"), false);
  assert.equal(decisionTextReady("approve", "long enough now"), true);
  assert.equal(decisionTextReady("decline", " no "), false);
  assert.equal(decisionTextReady("decline", "Not proven"), true);
});

test("an alert opens its case, or the team requests page", () => {
  assert.deepEqual(teamAlertTarget({ notification_type: "case_mention", metadata: { caseId: "c1" } }), { caseId: "c1" });
  assert.deepEqual(teamAlertTarget({ notification_type: "joint_decision", metadata: { decisionId: "d1" } }), { page: "team-requests" });
  assert.equal(teamAlertTarget({ notification_type: "admin_action", metadata: { caseId: "c1" } }), null);
});

test("every proposal of a joint decision has a name", async () => {
  const { verifiedActionParts } = await import("./exploreVerificationRules.js");
  assert.deepEqual(verifiedActionParts({ status: "warned", sectors: ["all"] }), ["Warn", "whole account"]);
  assert.deepEqual(verifiedActionParts({ status: "restricted", sectors: ["explore"] }), ["Restrict", "Explore"]);
});
