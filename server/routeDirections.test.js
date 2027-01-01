import assert from "node:assert/strict";
import { test } from "node:test";

import handler from "../api/route-directions.js";

// Runs the real endpoint with every outside service faked at fetch.
const KEYS = ["MAPBOX_ACCESS_TOKEN", "SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "OPENROUTESERVICE_KEY"];
const SESSION = "50000000-0000-4000-8000-000000000001";
const line = { type: "LineString", coordinates: [[-13.23, 8.48], [-13.2, 8.46]] };
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// The rate limiter keeps one database client, and that client keeps the fetch
// it was made with, so one stand-in passes each call to the current fake.
let currentFetch = null;
const standInFetch = (...args) => currentFetch(...args);

async function call(body, { env = {}, signedIn = true, mapbox = () => reply({ code: "Ok", routes: [{ geometry: line, distance: 1, duration: 2, legs: [{ annotation: { congestion: ["low"], duration: [2] } }] }] }), count = () => reply(true), admit = () => reply({ ok: true }) } = {}) {
  const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  const realFetch = globalThis.fetch;
  const warn = console.warn;
  const hosts = [];
  const mapboxPaths = [];
  const answered = [];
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
    if (url.pathname.endsWith("/rpc/live_route_admit")) return admit(JSON.parse(init.body));
    if (url.pathname.endsWith("/rpc/live_route_answered")) return answered.push(JSON.parse(init.body)) && reply(null);
    if (url.host === "api.mapbox.com") return mapboxPaths.push(url.pathname) && mapbox();
    if (url.host === "api.heigit.org") return reply({ features: [{ geometry: line, properties: { summary: { distance: 9, duration: 9 } } }] });
    throw new Error(`unexpected ${url.host}`);
  };
  const res = { setHeader() {}, status(code) { this.code = code; return this; }, json(payload) { this.body = payload; return this; }, end() {} };
  try {
    await handler({ method: "POST", headers: signedIn ? { authorization: "Bearer t" } : {}, body: { start: { lat: 8.48, lng: -13.23 }, end: { lat: 8.46, lng: -13.2 }, ...body } }, res);
    return { body: res.body, askedMapbox: hosts.includes("api.mapbox.com"), mapboxPaths, answered };
  } finally {
    globalThis.fetch = realFetch;
    console.warn = warn;
    for (const key of KEYS) saved[key] === undefined ? delete process.env[key] : (process.env[key] = saved[key]);
  }
}
const on = { env: { MAPBOX_ACCESS_TOKEN: "tok" } };

test("without a Mapbox token routing is as before", async () => {
  const { body, askedMapbox } = await call({ live: true, session: SESSION });
  assert.equal(askedMapbox, false);
  assert.equal(body.liveRouting, false);
  assert.equal(body.distanceMeters, 9);
});

test("a live request uses Mapbox; an ordinary one (fares, older apps) does not", async () => {
  const live = await call({ live: true, session: SESSION }, on);
  assert.equal(live.body.provider, "mapbox");
  assert.equal(live.body.liveRouting, true);
  const plain = await call({}, on);
  assert.equal(plain.askedMapbox, false);
  assert.equal("liveRouting" in plain.body && plain.body.liveRouting !== undefined, false);
});

test("no session, a used-up allowance or an unreadable count never reach Mapbox", async () => {
  assert.equal((await call({ live: true, session: SESSION }, { ...on, signedIn: false })).askedMapbox, false);
  const spent = (args) => reply(args.p_bucket !== "mapbox:all:day");
  assert.equal((await call({ live: true, session: SESSION }, { ...on, count: spent })).askedMapbox, false);
  const broken = (args) => (args.p_bucket.startsWith("mapbox") ? reply({ message: "down" }, 500) : reply(true));
  assert.equal((await call({ live: true, session: SESSION }, { ...on, count: broken })).askedMapbox, false);
});

test("Mapbox failing falls back to OpenRouteService", async () => {
  const { body, askedMapbox } = await call({ live: true, session: SESSION }, { ...on, mapbox: () => reply({ message: "bad" }, 401) });
  assert.equal(askedMapbox, true);
  assert.equal(body.distanceMeters, 9);
  assert.equal(body.provider, undefined);
});

test("Find another route keeps its own services, with Mapbox on or off", async () => {
  const { body, askedMapbox } = await call({ another: true, avoid: [{ lat: 8.47, lng: -13.21 }] }, on);
  assert.equal(askedMapbox, false);
  assert.equal(body.routes.length, 1);
});

test("only a route the person's distance allows reaches Mapbox, and the app is told why not", async () => {
  const seen = [];
  const allowed = await call({ live: true, session: SESSION }, { ...on, admit: (args) => seen.push(args) && reply({ ok: true }) });
  assert.equal(allowed.askedMapbox, true);
  assert.deepEqual(seen, [{ p_user: "user-1", p_session: SESSION }]);
  for (const reason of ["off", "no_distance", "wait", "resting"]) {
    const refused = await call({ live: true, session: SESSION }, { ...on, admit: () => reply({ ok: false, reason }) });
    assert.equal(refused.askedMapbox, false);
    assert.deepEqual([refused.body.liveRouting, refused.body.liveReason, refused.body.distanceMeters], [false, reason, 9]);
  }
  // The database file not applied yet, or the database down: no live route.
  assert.equal((await call({ live: true, session: SESSION }, { ...on, admit: () => reply({ message: "no function" }, 404) })).askedMapbox, false);
  // Older app builds ask without a route of their own.
  const older = await call({ live: true }, on);
  assert.deepEqual([older.askedMapbox, older.body.liveRouting, older.body.distanceMeters], [false, false, 9]);
  assert.equal((await call({ live: true, session: "x" }, on)).askedMapbox, false);
});

test("distance counts only when the answer knew the traffic", async () => {
  const route = (level) => () => reply({ code: "Ok", routes: [{ geometry: line, distance: 1, duration: 2, legs: [{ annotation: { congestion: [level], duration: [2] } }] }] });
  for (const [level, known] of [["low", true], ["unknown", false]]) {
    const { answered, body } = await call({ live: true, session: SESSION }, { ...on, mapbox: route(level) });
    assert.deepEqual(answered, [{ p_session: SESSION, p_traffic: known }]);
    // Where the live service knows no traffic the road is KunThai's own, so
    // KunThai's own traffic can go on it.
    assert.deepEqual([body.provider, body.liveRouting, body.liveReason, body.distanceMeters], known ? ["mapbox", true, undefined, 1] : [undefined, false, "none", 9]);
  }
  const failed = await call({ live: true, session: SESSION }, { ...on, mapbox: () => reply({}, 429) });
  assert.deepEqual(failed.answered, []);
  assert.deepEqual([failed.body.liveRouting, failed.body.liveReason], [false, "failed"]);
});

test("a trip with a pickup is one request; without a live route the app asks for its parts", async () => {
  const via = [{ lat: 8.47, lng: -13.21 }];
  const live = await call({ live: true, session: SESSION, via }, on);
  assert.deepEqual(live.mapboxPaths, ["/directions/v5/mapbox/driving-traffic/-13.23,8.48;-13.21,8.47;-13.2,8.46"]);
  const plain = await call({ live: true, session: SESSION, via }, { ...on, admit: () => reply({ ok: false, reason: "wait" }) });
  assert.equal(plain.body.geometry, undefined);
  assert.equal(plain.body.liveRouting, false);
});
