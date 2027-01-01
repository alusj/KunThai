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
