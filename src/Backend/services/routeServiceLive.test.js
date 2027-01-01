import assert from "node:assert/strict";
import test from "node:test";

import { getRouteBetweenPoints, getRouteThroughPoints, mayAskForLiveRoute, resumeLiveRoutes } from "./routeService.js";

const SESSION = "50000000-0000-4000-8000-000000000001";
const at = (n) => ({ lat: n, lng: n });

// The phone's storage and the route server, both pretend.
async function withServer(run) {
  const values = new Map();
  const realFetch = globalThis.fetch;
  const realNow = Date.now;
  const world = { values, bodies: [], answer: {}, slow: false, later: (ms) => { Date.now = () => realNow() + ms; } };
  globalThis.localStorage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) };
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    world.bodies.push(body);
    if (world.slow && body.live) await new Promise((resolve) => { world.answerNow = resolve; });
    const road = { geometry: { type: "LineString", coordinates: [[1, 1], [2, 2]] }, distanceMeters: 5, durationSeconds: 5 };
    const extra = body.live ? world.answer : {};
    return { ok: true, json: async () => ({ ...(body.via && extra.liveRouting !== true ? {} : road), ...extra }) };
  };
  resumeLiveRoutes();
  try {
    await run(world);
  } finally {
    globalThis.fetch = realFetch;
    Date.now = realNow;
    delete globalThis.localStorage;
  }
}
const ON = { provider: "mapbox", liveRouting: true };

test("only a trip with live routing on asks for a live route, and it is never saved", () => withServer(async (world) => {
  world.answer = ON;
  await getRouteBetweenPoints(at(1), at(2), { session: SESSION, heading: 90 });
  await getRouteBetweenPoints(at(1), at(2), { session: SESSION, heading: 90 });
  assert.equal(world.bodies.length, 2);
  assert.deepEqual([world.bodies[0].live, world.bodies[0].session, world.bodies[0].heading], [true, SESSION, 90]);
  assert.equal(world.values.size, 0);
  await getRouteBetweenPoints(at(1), at(2));
  assert.equal(world.bodies[2].live, undefined);
  assert.equal(world.values.size, 1);
}));

test("after a no, the app waits before asking again, and says why meanwhile", () => withServer(async (world) => {
  const heard = [];
  const ask = (to) => getRouteBetweenPoints(at(1), at(to), { session: SESSION, onLiveAnswer: (answer) => heard.push(answer) });
  world.answer = { liveRouting: false, liveReason: "no_distance" };
  await ask(2);
  await ask(3);
  assert.deepEqual(world.bodies.map((body) => Boolean(body.live)), [true, false]);
  assert.deepEqual(heard, [{ ok: false, reason: "no_distance" }, { ok: false, reason: "no_distance" }]);
  // Distance was added: asked again at once.
  resumeLiveRoutes();
  world.answer = ON;
  await ask(4);
  assert.deepEqual([world.bodies[2].live, heard[2].ok], [true, true]);
}));

test("when Mapbox fails (a 429), each wait is longer, then it is tried again", () => withServer(async (world) => {
  world.answer = { liveRouting: false, liveReason: "failed" };
  let n = 10;
  const asksLive = async () => {
    world.bodies.length = 0;
    await getRouteBetweenPoints(at(1), at(n += 1), { session: SESSION });
    return Boolean(world.bodies[0].live);
  };
  assert.equal(await asksLive(), true);
  assert.equal(await asksLive(), false);
  world.later(61_000);
  assert.equal(await asksLive(), true);
  world.later(61_000 + 90_000);
  assert.equal(await asksLive(), false, "the second wait is two minutes");
  world.later(61_000 + 125_000);
  assert.equal(await asksLive(), true);
}));

test("where the live service knows no traffic, it is left alone for an hour around there", () => withServer(async (world) => {
  const asksLive = async (from) => {
    world.bodies.length = 0;
    const heard = [];
    await getRouteBetweenPoints(from, at(Math.random() * 9 + 40), { session: SESSION, onLiveAnswer: (answer) => heard.push(answer.reason) });
    return [Boolean(world.bodies[0].live), heard[0]];
  };
  world.answer = { liveRouting: false, liveReason: "none" };
  assert.deepEqual(await asksLive(at(8)), [true, "none"]);
  assert.deepEqual(await asksLive({ lat: 8.1, lng: 8.1 }), [false, "none"]);
  assert.deepEqual([mayAskForLiveRoute(at(8)), mayAskForLiveRoute(at(9)), mayAskForLiveRoute()], [false, true, false]);
  // Another city is asked for at once, and the first one after an hour.
  world.answer = ON;
  assert.deepEqual(await asksLive(at(9)), [true, ""]);
  world.answer = { liveRouting: false, liveReason: "none" };
  await asksLive(at(8));
  world.later(61 * 60_000);
  assert.equal((await asksLive(at(8)))[0], true);
}));

test("a saved road shows at once; with live routing on, after a short wait", () => withServer(async (world) => {
  await getRouteBetweenPoints(at(3), at(4));
  const before = world.bodies.length;
  assert.equal((await getRouteBetweenPoints(at(3), at(4))).distanceMeters, 5);
  assert.equal(world.bodies.length, before);
  world.slow = true;
  world.answer = ON;
  const started = performance.now();
  const heard = [];
  const route = await getRouteBetweenPoints(at(3), at(4), { session: SESSION, onLiveAnswer: (answer) => heard.push(answer) });
  assert.equal(route.provider, undefined);
  assert.ok(performance.now() - started < 4000);
  // The live route came late: it is handed over, not lost.
  world.answerNow();
  await new Promise((resolve) => { setTimeout(resolve, 20); });
  assert.equal(heard[0].lateRoute.provider, "mapbox");
}));

test("a trip with a pickup is one live request; without a live route its parts are found as before", () => withServer(async (world) => {
  const points = [at(21), at(22), at(23)];
  world.answer = { ...ON, legs: [{ distanceMeters: 2, durationSeconds: 2 }, { distanceMeters: 3, durationSeconds: 3 }] };
  const live = await getRouteThroughPoints(points, { session: SESSION });
  assert.equal(world.bodies.length, 1);
  assert.deepEqual(world.bodies[0].via, [at(22)]);
  assert.deepEqual([live.provider, live.legs.length], ["mapbox", 2]);

  world.bodies.length = 0;
  world.answer = { liveRouting: false, liveReason: "wait" };
  const heard = [];
  const plain = await getRouteThroughPoints(points, { session: SESSION, onLiveAnswer: (answer) => heard.push(answer.reason) });
  assert.deepEqual(world.bodies.map((body) => Boolean(body.live)), [true, false, false]);
  assert.deepEqual([plain.provider, plain.legs.length, heard], [undefined, 2, ["wait"]]);
}));
