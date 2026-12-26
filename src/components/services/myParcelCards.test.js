import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { closeEndedParcel, parcelCardsToShow } from "./myParcelCards.js";

const read = (path) => fs.readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

function useStorage(setItem) {
  const saved = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (key) => saved.get(key) ?? null, setItem: setItem || ((key, value) => saved.set(key, value)) },
  });
}

const giver = { tripId: "t1", role: "giver", status: "completed" };
const receiver = { tripId: "t1", role: "receiver", status: "completed" };

test("someone who gave and received the parcel sees its ending once", () => {
  useStorage();
  assert.deepEqual(parcelCardsToShow([giver, receiver], "me"), [receiver]);
  assert.deepEqual(parcelCardsToShow([receiver, giver], "me"), [receiver]);
  assert.deepEqual(parcelCardsToShow([giver], "me"), [giver], "only the giver: the giver's card");
});

test("while the parcel is moving both cards stay, each with its own code", () => {
  useStorage();
  const moving = [{ ...giver, status: "in_progress" }, { ...receiver, status: "in_progress" }];
  closeEndedParcel("me", "t1");
  assert.deepEqual(parcelCardsToShow(moving, "me"), moving);
});

test("a closed card stays away, for this account and this delivery only", () => {
  useStorage();
  closeEndedParcel("me", "t1");
  const other = { ...receiver, tripId: "t2" };
  assert.deepEqual(parcelCardsToShow([giver, receiver, other], "me"), [other]);
  assert.deepEqual(parcelCardsToShow([giver], "someone-else"), [giver], "another account on the same phone still sees it");
});

test("the list of closed cards doesn't grow forever, and blocked storage never throws", () => {
  useStorage();
  for (let index = 0; index < 70; index += 1) closeEndedParcel("me", `trip-${index}`);
  assert.equal(JSON.parse(localStorage.getItem("kunthai-closed-parcel-cards")).length, 50);
  useStorage(() => { throw new Error("full"); });
  assert.doesNotThrow(() => closeEndedParcel("me", "t1"));
});

test("an ended parcel has a Close button and also leaves an open screen by itself", () => {
  const card = read("src/components/transport/live/MyParcelCards.jsx");
  assert.match(card, /\{done \? <StepButton[^>]*t\("common\.close"\)[^>]*onClick=\{onClose\}/);
  assert.match(card, /parcels\.length \? ENDED_POLL_MS : 0/);
  // The person who booked: the card goes with the tap, not after the lists have loaded.
  const booker = read("src/components/transport/live/PassengerLiveTripHeaderCard.jsx");
  assert.match(booker, /dismissDeliveredParcel\(trip\.id\);\s*setTrips\(/);
});
