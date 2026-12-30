import assert from "node:assert/strict";
import test from "node:test";

import { contactsPlan, readContactsAnswer, saveContactsAnswer } from "./contactsConsent.js";

function memory() {
  const kept = new Map();
  return { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) };
}

test("the card comes once, only in the app and only where the phone can still ask", () => {
  assert.equal(contactsPlan({ source: "phone", access: "prompt", answer: "" }), "ask");
  assert.equal(contactsPlan({ source: "phone", access: "denied", answer: "" }), "");
  assert.equal(contactsPlan({ source: "none", access: "unsupported", answer: "" }), "");
  assert.equal(contactsPlan({ source: "picker", access: "unsupported", answer: "" }), "");
  assert.equal(contactsPlan({ source: "phone", access: "prompt", answer: "", guest: true }), "");
  for (const answer of ["yes", "no"]) assert.equal(contactsPlan({ source: "phone", access: "prompt", answer }), "");
});

test("a second account on an allowed phone is asked first", () => {
  assert.equal(contactsPlan({ source: "phone", access: "granted", answer: "" }), "offer");
  assert.equal(contactsPlan({ source: "phone", access: "granted", answer: "no" }), "");
});

test("after a yes the contacts are checked quietly while the phone allows it", () => {
  assert.equal(contactsPlan({ source: "phone", access: "granted", answer: "yes" }), "check");
  assert.equal(contactsPlan({ source: "phone", access: "limited", answer: "yes" }), "check");
  assert.equal(contactsPlan({ source: "phone", access: "denied", answer: "yes" }), "");
});

test("the answer is kept per account, and blocked storage never asks", () => {
  const storage = memory();
  saveContactsAnswer(storage, "a", "yes");
  assert.equal(readContactsAnswer(storage, "a"), "yes");
  assert.equal(readContactsAnswer(storage, "b"), "");
  assert.equal(readContactsAnswer({ getItem() { throw new Error("blocked"); } }, "a"), "no");
});
