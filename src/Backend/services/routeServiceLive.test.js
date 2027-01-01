import assert from "node:assert/strict";
import test from "node:test";

import { getRouteBetweenPoints } from "./routeService.js";

test("Mapbox routes are never saved; once live routes are off, saved ones are reused", async () => {
  const values = new Map();
  globalThis.localStorage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) };
  const realFetch = globalThis.fetch;
  const bodies = [];
  let extra = { provider: "mapbox", liveRouting: true };
  globalThis.fetch = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return { ok: true, json: async () => ({ geometry: { type: "LineString", coordinates: [[1, 1], [2, 2]] }, distanceMeters: 5, durationSeconds: 5, ...extra }) };
  };
  const ask = () => getRouteBetweenPoints({ lat: 1, lng: 1 }, { lat: 2, lng: 2 }, { live: true, heading: 90 });
  try {
    await ask();
    await ask();
    assert.equal(bodies.length, 2);
    assert.equal(bodies[0].heading, 90);
    assert.equal(values.size, 0);
    extra = { liveRouting: false };
    await ask();
    await ask();
    assert.equal(bodies.length, 3);
    assert.equal(values.size, 1);
  } finally {
    globalThis.fetch = realFetch;
    delete globalThis.localStorage;
  }
});

test("a saved road shows at once on slow internet; with live routes on, after a short wait", async () => {
  const values = new Map();
  globalThis.localStorage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) };
  const realFetch = globalThis.fetch;
  let asked = 0;
  let answer = { liveRouting: false };
  let slow = false;
  globalThis.fetch = (_url, init) => {
    asked += 1;
    const reply = { ok: true, json: async () => ({ geometry: { type: "LineString", coordinates: [[3, 3], [4, 4]] }, distanceMeters: 9, durationSeconds: 9, ...answer }) };
    return slow && JSON.parse(init.body).live ? new Promise(() => {}) : Promise.resolve(reply);
  };
  const ask = (live = true) => getRouteBetweenPoints({ lat: 3, lng: 3 }, { lat: 4, lng: 4 }, { live });
  try {
    await ask(false); // saved by an ordinary request
    slow = true;
    const before = asked;
    assert.equal((await ask()).distanceMeters, 9);
    assert.equal(asked, before, "the server was not waited for");

    // Another trip tells the app that live routes are on.
    slow = false;
    answer = { provider: "mapbox", liveRouting: true };
    const now = Date.now;
    Date.now = () => now() + 11 * 60 * 1000;
    try {
      await getRouteBetweenPoints({ lat: 5, lng: 5 }, { lat: 6, lng: 6 }, { live: true });
      assert.equal((await ask()).provider, "mapbox", "live first once it is on");
      slow = true;
      const started = performance.now();
      const route = await ask();
      assert.equal(route.provider, undefined);
      assert.ok(performance.now() - started < 4000);
    } finally {
      Date.now = now;
    }
  } finally {
    globalThis.fetch = realFetch;
    delete globalThis.localStorage;
  }
});
