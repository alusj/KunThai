import assert from "node:assert/strict";
import test from "node:test";

import { firstNameFrom, greetingKey, kaiWhereLine } from "./kaiGreeting.js";

const at = (hour) => new Date(2026, 11, 15, hour, 30);

test("KAI greets by the time of day", () => {
  assert.equal(greetingKey(at(6)), "greetMorning");
  assert.equal(greetingKey(at(11)), "greetMorning");
  assert.equal(greetingKey(at(12)), "greetAfternoon");
  assert.equal(greetingKey(at(16)), "greetAfternoon");
  assert.equal(greetingKey(at(17)), "greetEvening");
  assert.equal(greetingKey(at(2)), "greetEvening");
});

test("KAI uses only the first name from the person's own sign-in", () => {
  assert.equal(firstNameFrom({ user_metadata: { first_name: "  Ama Serwaa " } }), "Ama");
  assert.equal(firstNameFrom({ user_metadata: { display_name: "Fatmata's Provisions" } }), "");
  assert.equal(firstNameFrom(null), "");
});

test("the panel's sub line names the role and the section, once each", () => {
  const t = (key, vars) => (key === "ai.chat.where" ? `On ${vars.section}` : `${vars.role} on ${vars.section}`);
  assert.equal(kaiWhereLine(t, "UrMall", "Shopping"), "Shopping on UrMall");
  assert.equal(kaiWhereLine(t, "UrRide", ""), "On UrRide");
  assert.equal(kaiWhereLine(t, "Admin", "Admin"), "Admin");
});
