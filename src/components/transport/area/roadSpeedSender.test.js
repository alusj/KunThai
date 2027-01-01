import assert from "node:assert/strict";
import test from "node:test";

import { createRoadSpeedSender } from "./roadSpeedSender.js";

const NORTH = 1 / 110574;

function phone({ fail = () => false, on = () => true } = {}) {
  let clock = 1_800_000_000_000;
  let meters = 0;
  const sent = [];
  const timers = [];
  const sender = createRoadSpeedSender({
    send: async (numbers) => {
      if (fail()) throw new Error("offline");
      sent.push(numbers);
    },
    isOn: on,
    now: () => clock,
    later: (run, ms) => {
      timers.push({ run, ms });
      return 0;
    },
  });
  const ride = async (seconds, from = "map") => {
    for (let n = 0; n < seconds; n += 1) {
      clock += 1000;
      meters += 12;
      for (const source of [from].flat()) sender.note(source, { lat: 8.48 + meters * NORTH, lng: -13.23, accuracy: 6, at: clock - 300 });
      await null;
    }
  };
  return { sender, sent, timers, ride };
}

test("squares go out a few at a time, as whole numbers and nothing else", async () => {
  const { sent, ride, sender, timers } = phone();
  await ride(160);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].length, 40);
  assert.ok(sent[0].every(Number.isInteger));
  for (let n = 0; n < 40; n += 5) {
    const [, , dir, speed, ago] = sent[0].slice(n, n + 5);
    assert.equal(dir, 0);
    assert.ok(Math.abs(speed - 120) < 6, String(speed));
    assert.ok(ago >= 0 && ago < 150, String(ago));
  }
  assert.ok(timers.every(({ ms }) => ms === 60_000));
  await sender.flush();
  assert.equal(sent.length, 2);
  await sender.flush();
  assert.equal(sent.length, 2, "nothing left, nothing sent");
});

test("the map and a driver's sharing at the same time are one phone", async () => {
  const both = phone();
  await both.ride(160, ["map", "driver"]);
  const one = phone();
  await one.ride(160);
  assert.deepEqual(both.sent, one.sent);
});

test("without internet they wait and go with the next ones", async () => {
  let offline = true;
  const { sent, ride, sender } = phone({ fail: () => offline });
  await ride(160);
  assert.equal(sent.length, 0);
  offline = false;
  await sender.flush();
  assert.ok(sent[0].length >= 40);
});

test("turned off, nothing is measured or sent", async () => {
  let on = true;
  const { sent, ride, sender } = phone({ on: () => on });
  await ride(60);
  on = false;
  await ride(160);
  await sender.flush();
  assert.deepEqual(sent, []);
});
