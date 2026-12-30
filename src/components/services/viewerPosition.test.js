import assert from "node:assert/strict";
import test from "node:test";

import { lastKnownPosition, watchViewerPosition } from "./viewerPosition.js";

const FREETOWN = { coords: { latitude: 8.4657, longitude: -13.2317, accuracy: 12 }, timestamp: 1 };

function phone() {
  const calls = { quick: [], watch: [], cleared: [] };
  return {
    calls,
    getCurrentPosition: (ok, failed, options) => calls.quick.push({ ok, failed, options }),
    watchPosition: (ok, failed) => calls.watch.push({ ok, failed }),
    clearWatch: (id) => calls.cleared.push(id),
  };
}

function open(geolocation, lastKnown = null) {
  const seen = [];
  const problems = [];
  const kept = [];
  const watcher = watchViewerPosition({
    geolocation,
    lastKnown,
    keep: (point) => kept.push(point),
    onPosition: ({ lat, lng, live }) => seen.push({ lat, lng, live }),
    onProblem: (problem) => problems.push(problem),
  });
  return { kept, problems, seen, watcher };
}

test("the person's pin comes up at once from the last known place", () => {
  const geolocation = phone();
  const old = open(geolocation, { lat: 8.4, lng: -13.2, at: Date.now() - 60 * 60 * 1000 });
  assert.deepEqual(old.seen, [{ lat: 8.4, lng: -13.2, live: false }]);
  old.watcher.stop();
  const recent = open(geolocation, { lat: 8.4, lng: -13.2, at: Date.now() - 30_000 });
  assert.equal(recent.seen[0].live, true);
  recent.watcher.stop();
});

test("a silent GPS watch does not keep the pin away: the phone's quick answer is used", () => {
  const geolocation = phone();
  const { kept, seen, watcher } = open(geolocation);
  assert.deepEqual(seen, []);
  assert.ok(geolocation.calls.quick[0].options.maximumAge > 0);
  geolocation.calls.quick[0].ok(FREETOWN);
  assert.deepEqual(seen, [{ lat: 8.4657, lng: -13.2317, live: true }]);
  // Kept, so the next map opens with both pins straight away.
  assert.equal(kept.length, 1);
  watcher.stop();
});

test("a quick answer that comes after GPS never moves the pin back", () => {
  const geolocation = phone();
  const { seen, watcher } = open(geolocation);
  geolocation.calls.watch[0].ok(FREETOWN);
  geolocation.calls.quick[0].ok({ coords: { latitude: 1, longitude: 1 } });
  assert.equal(seen.length, 1);
  watcher.stop();
});

test("location off is said, and looking again works once it is on", () => {
  const geolocation = phone();
  const { problems, seen, watcher } = open(geolocation);
  geolocation.calls.watch[0].failed({ code: 1 });
  assert.deepEqual(problems, ["denied"]);
  watcher.retry();
  geolocation.calls.watch[1].ok(FREETOWN);
  assert.equal(seen.length, 1);
  assert.equal(problems.at(-1), "");
  watcher.stop();
});

test("a failed watch starts again by itself, and nothing runs after closing", (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const geolocation = phone();
  const { problems, seen, watcher } = open(geolocation);
  geolocation.calls.watch[0].failed({ code: 3 });
  assert.deepEqual(problems, ["unavailable"]);
  context.mock.timers.tick(4000);
  assert.equal(geolocation.calls.watch.length, 2);
  watcher.stop();
  context.mock.timers.tick(60_000);
  assert.equal(geolocation.calls.watch.length, 2);
  geolocation.calls.watch[1].ok(FREETOWN);
  assert.deepEqual(seen, []);
});

test("the newest known place wins", () => {
  const area = { position: { lat: 1, lng: 1 }, positionSavedAt: 100 };
  const buyer = { latitude: 2, longitude: 2, ts: 200 };
  assert.deepEqual(lastKnownPosition({ area, buyer }), { lat: 2, lng: 2, at: 200 });
  assert.deepEqual(lastKnownPosition({ area, buyer: null }), { lat: 1, lng: 1, at: 100 });
  assert.equal(lastKnownPosition({ area: { position: null }, buyer: null }), null);
});
