import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { chooseAnotherRoute, lineAhead, lineLength, sharedRoad, splitLine, spotsToAvoid } from "./anotherRoute.js";
import { findAnotherRoute, findAnotherRouteThroughPoints } from "./routeService.js";

// A small grid town: A (west) to B (east), about 4.4 km apart, with a main
// street straight across, a north road and a south road.
const A = [10, 5];
const B = [10.04, 5];
const main = [A, [10.01, 5], [10.03, 5], B];
const north = [A, [10, 5.01], [10.04, 5.01], B];
const south = [A, [10, 4.985], [10.04, 4.985], B];
const point = ([lng, lat]) => ({ lng, lat });
const route = (line, minutes, extra = {}) => ({
  geometry: { type: "LineString", coordinates: line },
  distanceMeters: lineLength(line),
  durationSeconds: minutes * 60,
  ...extra,
});
const candidate = (line, minutes, extra = {}) => ({ engine: "ors", main: false, line, ...route(line, minutes), ...extra });

const realFetch = globalThis.fetch;
const realWarn = console.warn;
afterEach(() => {
  globalThis.fetch = realFetch;
  console.warn = realWarn;
});

// A pretend route server: answers in turn, and remembers what it was asked.
function pretendServer(answers) {
  const asked = [];
  console.warn = () => {};
  globalThis.fetch = async (url, options) => {
    if (!String(url).includes("/api/route-directions")) throw new Error("offline");
    asked.push(JSON.parse(options.body));
    const answer = answers[Math.min(asked.length, answers.length) - 1];
    if (answer instanceof Error) throw answer;
    return { ok: true, json: async () => answer };
  };
  return asked;
}
const served = (...routes) => ({ ok: true, complete: true, routes });

test("the same road is recognised even when it is drawn a little differently", () => {
  const redrawn = main.map(([lng, lat]) => [lng, lat + 0.0001]); // 11 m beside it
  assert.ok(sharedRoad(redrawn, [main]) > 0.98);
  assert.ok(sharedRoad(north, [main]) < 0.1);
  assert.equal(sharedRoad(main, []), 0);
});

test("only the part still ahead counts, and a line can be split", () => {
  const ahead = lineAhead(main, { lng: 10.02, lat: 5.0002 });
  assert.ok(Math.abs(lineLength(ahead) - lineLength(main) / 2) < 30);
  const [first, rest] = splitLine(main, 1000);
  assert.ok(Math.abs(lineLength(first) - 1000) < 1);
  assert.ok(Math.abs(lineLength(first) + lineLength(rest) - lineLength(main)) < 1);
});

test("the quickest really different road wins; the same road and wild detours never do", () => {
  const current = { line: main, distanceMeters: lineLength(main), durationSeconds: 600 };
  const pool = [
    candidate(main, 10, { main: true }),
    candidate(south, 14),
    candidate(north, 12),
    candidate([A, [10, 5.3], [10.04, 5.3], B], 90),
  ];
  const pick = chooseAnotherRoute(pool, { current, known: [main] });
  assert.deepEqual(pick.line, north);
  assert.equal(pick.extraSeconds, 120);
  // Pressed again: the next one, then nothing.
  assert.deepEqual(chooseAnotherRoute(pool, { current, known: [main, north] }).line, south);
  assert.equal(chooseAnotherRoute(pool, { current, known: [main, north, south] }), null);
});

test("two services that count time differently are compared on one clock", () => {
  const current = { line: main, distanceMeters: lineLength(main), durationSeconds: 600 };
  const pick = chooseAnotherRoute([
    candidate(main, 20, { main: true }), // this service calls the same road 20 minutes
    candidate(north, 22),
  ], { current, known: [main] });
  assert.equal(Math.round(pick.durationSeconds / 60), 11);
  assert.equal(Math.round(pick.extraSeconds), 60);
});

test("a road past the reported problem is offered only when nothing else is left", () => {
  const current = { line: main, distanceMeters: lineLength(main), durationSeconds: 600 };
  const hasIssue = (line) => line === north;
  const both = [candidate(main, 10, { main: true }), candidate(north, 11), candidate(south, 15)];
  assert.deepEqual(chooseAnotherRoute(both, { current, known: [main], hasIssue }).line, south);
  const only = both.slice(0, 2);
  assert.equal(chooseAnotherRoute(only, { current, known: [main], hasIssue }), null);
  assert.equal(chooseAnotherRoute(only, { current, known: [main], hasIssue, lastChance: true }).passesIssue, true);
});

test("closed places never cover the traveller or the destination", () => {
  const [middle] = spotsToAvoid([main]);
  assert.ok(Math.abs(middle.lng - 10.02) < 0.0001);
  assert.equal(spotsToAvoid([main], { round: 1 }).length, 2);
  assert.equal(spotsToAvoid([main], { issues: [point(A), { lat: 5, lng: 10.012 }] }).length, 2); // the far issue + the middle
  assert.deepEqual(spotsToAvoid([[A, [10.0005, 5]]]), []); // 55 m: nothing left to close
});

test("one question is enough when the services know another road", async () => {
  const asked = pretendServer([served(candidate(main, 10, { main: true }), candidate(north, 12))]);
  const other = await findAnotherRoute({ start: point(A), end: point(B), current: route(main, 10) });
  assert.deepEqual(other.geometry.coordinates, north);
  assert.equal(Math.round(other.extraSeconds), 120);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].another, true);
});

test("when they repeat the same road, that road is closed in the middle and asked again", async () => {
  const asked = pretendServer([served(candidate(main, 10, { main: true })), served(candidate(south, 15))]);
  const other = await findAnotherRoute({ start: point(A), end: point(B), current: route(main, 10) });
  assert.deepEqual(other.geometry.coordinates, south);
  assert.equal(asked[1].avoid.length, 1);
  assert.ok(Math.abs(asked[1].avoid[0].lng - 10.02) < 0.0001);
});

test("none means none: a busy or unreachable service is an error instead", async () => {
  pretendServer([served(candidate(main, 10, { main: true }))]);
  const ask = () => findAnotherRoute({ start: point(A), end: point(B), current: route(main, 10) });
  assert.equal(await ask(), null);
  pretendServer([{ ...served(candidate(main, 10, { main: true })), complete: false }]);
  await assert.rejects(ask());
  pretendServer([new Error("offline")]);
  await assert.rejects(ask());
});

test("a passenger's trip keeps the part that has no other road", async () => {
  const C = [10.08, 5];
  const second = [B, C];
  const current = { legs: [route(main, 10), route(second, 9)] };
  console.warn = () => {};
  globalThis.fetch = async (url, options) => {
    if (!String(url).includes("/api/route-directions")) throw new Error("offline");
    const { start } = JSON.parse(options.body);
    const answer = start.lng === 10
      ? served(candidate(main, 10, { main: true }), candidate(north, 12))
      : served(candidate(second, 9, { main: true }));
    return { ok: true, json: async () => answer };
  };
  const other = await findAnotherRouteThroughPoints({ points: [point(A), point(B), point(C)], current });
  assert.deepEqual(other.legs[0].geometry.coordinates, north);
  assert.deepEqual(other.legs[1].geometry.coordinates, second);
  assert.equal(Math.round(other.durationSeconds / 60), 21);
  assert.equal(Math.round(other.extraSeconds), 120);
});
