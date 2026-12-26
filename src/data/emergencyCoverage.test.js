import test from "node:test";
import assert from "node:assert/strict";
import { getEmergencyContacts } from "./emergencyContacts.js";

test("emergency calls use verified local services, including leading zeros", () => {
  assert.deepEqual(getEmergencyContacts("dz").ambulance, ["1021"]);
  assert.deepEqual(getEmergencyContacts("HU").national, ["112"]);
  assert.deepEqual(getEmergencyContacts("TM").police, ["002"]);
  assert.deepEqual(getEmergencyContacts("TA").police, ["5111"]);
  assert.deepEqual(getEmergencyContacts("AC").national, ["999"]);
  for (const code of ["CC", "CX", "NF"]) assert.deepEqual(getEmergencyContacts(code).national, ["000"]);
  assert.deepEqual(getEmergencyContacts("AM").national, ["112"]);
  assert.deepEqual(getEmergencyContacts("PS").ambulance, ["101"]);
  assert.deepEqual(getEmergencyContacts("SJ").police, ["112"]);
});

test("partial coverage never substitutes a neighbouring country's number", () => {
  assert.deepEqual(getEmergencyContacts("AF").police, ["119"]);
  assert.deepEqual(getEmergencyContacts("AF").ambulance, []);
  for (const code of ["", "unknown", "SS", "AQ"]) {
    for (const role of ["national", "police", "fire", "ambulance"]) {
      assert.deepEqual(getEmergencyContacts(code)[role], [], code);
    }
  }
});
