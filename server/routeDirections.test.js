import assert from "node:assert/strict";
import { test } from "node:test";

import handler from "../api/route-directions.js";

// Runs the real endpoint with every outside service faked at fetch.
const KEYS = ["MAPBOX_ACCESS_TOKEN", "SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "OPENROUTESERVICE_KEY"];
const line = { type: "LineString", coordinates: [[-13.23, 8.48], [-13.2, 8.46]] };
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// The rate limiter keeps one database client, and that client keeps the fetch
// it was made with, so one stand-in passes each call to the current fake.
let currentFetch = null;
const standInFetch = (...args) => currentFetch(...args);

async function call(body, { env = {}, signedIn = true, mapbox = () => reply({ code: "Ok", routes: [{ geometry: line, distance: 1, duration: 2, legs: [] }] }), count = () => reply(true) } = {}) {
  const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  const realFetch = globalThis.fetch;
  const warn = console.warn;
  const hosts = [];
  Object.assign(process.env, {
    SUPABASE_URL: "https://db.test", SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service", OPENROUTESERVICE_KEY: "ors",
  }, env);
  if (!env.MAPBOX_ACCESS_TOKEN) delete process.env.MAPBOX_ACCESS_TOKEN;
  console.warn = () => {};
  globalThis.fetch = standInFetch;
  currentFetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.url || String(input));
    hosts.push(url.host);
    if (url.pathname.endsWith("/auth/v1/user")) return reply({ id: "user-1", aud: "authenticated" });
    if (url.pathname.includes("/rpc/kunthai_rate_limit_hit")) return count(JSON.parse(init.body));
    if (url.host === "api.mapbox.com") return mapbox();
    if (url.host === "api.heigit.org") return reply({ features: [{ geometry: line, properties: { summary: { distance: 9, duration: 9 } } }] });
    throw new Error(`unexpected ${url.host}`);
  };
  const res = { setHeader() {}, status(code) { this.code = code; return this; }, json(payload) { this.body = payload; return this; }, end() {} };
  try {
    await handler({ method: "POST", headers: signedIn ? { authorization: "Bearer t" } : {}, body: { start: { lat: 8.48, lng: -13.23 }, end: { lat: 8.46, lng: -13.2 }, ...body } }, res);
    return { body: res.body, askedMapbox: hosts.includes("api.mapbox.com") };
  } finally {
    globalThis.fetch = realFetch;
    console.warn = warn;
    for (const key of KEYS) saved[key] === undefined ? delete process.env[key] : (process.env[key] = saved[key]);
  }
}
const on = { env: { MAPBOX_ACCESS_TOKEN: "tok" } };

test("without a Mapbox token routing is as before", async () => {
  const { body, askedMapbox } = await call({ live: true });
  assert.equal(askedMapbox, false);
  assert.equal(body.liveRouting, false);
  assert.equal(body.distanceMeters, 9);
});

test("a live request uses Mapbox; an ordinary one (fares, older apps) does not", async () => {
  const live = await call({ live: true }, on);
  assert.equal(live.body.provider, "mapbox");
  assert.equal(live.body.liveRouting, true);
  const plain = await call({}, on);
  assert.equal(plain.askedMapbox, false);
  assert.equal("liveRouting" in plain.body && plain.body.liveRouting !== undefined, false);
});

test("no session, a used-up allowance or an unreadable count never reach Mapbox", async () => {
  assert.equal((await call({ live: true }, { ...on, signedIn: false })).askedMapbox, false);
  const spent = (args) => reply(args.p_bucket !== "mapbox:all:day");
  assert.equal((await call({ live: true }, { ...on, count: spent })).askedMapbox, false);
  const broken = (args) => (args.p_bucket.startsWith("mapbox") ? reply({ message: "down" }, 500) : reply(true));
  assert.equal((await call({ live: true }, { ...on, count: broken })).askedMapbox, false);
});

test("Mapbox failing falls back to OpenRouteService", async () => {
  const { body, askedMapbox } = await call({ live: true }, { ...on, mapbox: () => reply({ message: "bad" }, 401) });
  assert.equal(askedMapbox, true);
  assert.equal(body.distanceMeters, 9);
  assert.equal(body.provider, undefined);
});

test("Find another route keeps its own services, with Mapbox on or off", async () => {
  const { body, askedMapbox } = await call({ another: true, avoid: [{ lat: 8.47, lng: -13.21 }] }, on);
  assert.equal(askedMapbox, false);
  assert.equal(body.routes.length, 1);
});
