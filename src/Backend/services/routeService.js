import { apiUrl } from "../lib/apiUrl.js";
import { chooseAnotherRoute, lineAhead, lineLength, splitLine, spotsToAvoid } from "./anotherRoute.js";

const ROUTE_API_PATH = "/api/route-directions";
const ROUTE_CACHE_KEY = "kunthai.areaView.routes.v1";
const ROUTE_CACHE_TTL_MS = 30 * 60 * 1000;
const APPROXIMATE_ROUTE_CACHE_TTL_MS = 3 * 60 * 1000;
const ROUTE_CACHE_LIMIT = 16;
const ROUTE_MEMORY = new Map();

function hasValidPoint(point) {
  return Number.isFinite(Number(point?.lat)) && Number.isFinite(Number(point?.lng));
}

function normalizePoint(point) {
  return {
    lat: Number(point.lat),
    lng: Number(point.lng),
  };
}

function routeCacheKey(start, end) {
  const pointKey = (point) => `${Number(point.lat).toFixed(4)},${Number(point.lng).toFixed(4)}`;
  return `${pointKey(start)}>${pointKey(end)}`;
}

function readStoredRoutes() {
  if (typeof localStorage === "undefined") return [];
  try {
    const value = JSON.parse(localStorage.getItem(ROUTE_CACHE_KEY) || "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function readCachedRoute(key) {
  const memory = ROUTE_MEMORY.get(key);
  if (memory && Date.now() - memory.savedAt <= memory.ttlMs) return memory.route;

  const stored = readStoredRoutes().find((entry) => entry.key === key);
  if (!stored || Date.now() - Number(stored.savedAt || 0) > Number(stored.ttlMs || ROUTE_CACHE_TTL_MS)) return null;
  ROUTE_MEMORY.set(key, stored);
  return stored.route || null;
}

function storeCachedRoute(key, route) {
  if (!route?.geometry?.coordinates?.length) return route;
  const entry = {
    key,
    route,
    savedAt: Date.now(),
    ttlMs: route.approximate ? APPROXIMATE_ROUTE_CACHE_TTL_MS : ROUTE_CACHE_TTL_MS,
  };
  ROUTE_MEMORY.set(key, entry);

  if (typeof localStorage !== "undefined") {
    try {
      const next = [entry, ...readStoredRoutes().filter((item) => item.key !== key)]
        .filter((item) => Date.now() - Number(item.savedAt || 0) <= Number(item.ttlMs || ROUTE_CACHE_TTL_MS))
        .slice(0, ROUTE_CACHE_LIMIT);
      localStorage.setItem(ROUTE_CACHE_KEY, JSON.stringify(next));
    } catch {
      // Routing still works through the network and in-memory cache.
    }
  }

  return route;
}

function normalizeRouteFeature(feature) {
  return {
    geometry: feature.geometry,
    distanceMeters: feature.properties?.summary?.distance || 0,
    durationSeconds: feature.properties?.summary?.duration || 0,
  };
}

function toRadians(value) {
  return (value * Math.PI) / 180;
}

function distanceInMeters(start, end) {
  const earthRadius = 6371000;
  const lat1 = toRadians(start.lat);
  const lat2 = toRadians(end.lat);
  const deltaLat = toRadians(end.lat - start.lat);
  const deltaLng = toRadians(end.lng - start.lng);

  const a =
    Math.sin(deltaLat / 2) * Math.sin(deltaLat / 2) +
    Math.cos(lat1) *
      Math.cos(lat2) *
      Math.sin(deltaLng / 2) *
      Math.sin(deltaLng / 2);

  return earthRadius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function getApproximateRoute(start, end) {
  const distanceMeters = distanceInMeters(start, end);

  return {
    geometry: {
      type: "LineString",
      coordinates: [
        [start.lng, start.lat],
        [end.lng, end.lat],
      ],
    },
    distanceMeters,
    durationSeconds: Math.max(60, distanceMeters / 8),
    approximate: true,
  };
}

async function parseRouteResponse(response) {
  const data = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(data?.reason || data?.error || "Unable to calculate route");
  }

  if (data?.geometry) {
    return data;
  }

  const feature = data?.features?.[0];

  if (!feature) {
    throw new Error("No route found");
  }

  return normalizeRouteFeature(feature);
}

// The route server limits callers by session, so send the session when there
// is one (signed in or guest). Loaded lazily so this module stays usable in
// plain Node tests.
async function sessionHeaders() {
  try {
    const { default: supabase } = await import("../lib/supabaseClient");
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

// Whether the server has live (traffic-aware) routes. Unknown until it says;
// after a "no" the app reuses saved routes as usual and asks again later.
const LIVE_ROUTING_RECHECK_MS = 10 * 60 * 1000;
// With live routes on, a slow connection gets this long before a road already
// saved on the phone is shown instead.
const LIVE_WAIT_WITH_SAVED_MS = 2500;
let liveRoutingOffAt = 0;
let liveRoutingOn = false;

function mayAskForLiveRoute() {
  return !liveRoutingOffAt || Date.now() - liveRoutingOffAt > LIVE_ROUTING_RECHECK_MS;
}

async function postRouteRequest(body) {
  return fetch(apiUrl(ROUTE_API_PATH), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(await sessionHeaders()),
    },
    body: JSON.stringify(body),
  });
}

async function getRouteFromServer(start, end, options = {}) {
  const route = await parseRouteResponse(await postRouteRequest({ start, end, ...options }));
  if (options.live && typeof route.liveRouting === "boolean") {
    liveRoutingOn = route.liveRouting;
    liveRoutingOffAt = route.liveRouting ? 0 : Date.now();
  }
  return route;
}

async function getRoutesFromOsrm(start, end, { alternatives = false } = {}) {
  const params = new URLSearchParams({
    overview: "full",
    geometries: "geojson",
    steps: "false",
    ...(alternatives ? { alternatives: "3" } : {}),
  });
  const response = await fetch(
    `https://router.project-osrm.org/route/v1/driving/${start.lng},${start.lat};${end.lng},${end.lat}?${params}`,
  );
  const data = await response.json().catch(() => null);

  if (!response.ok || data?.code !== "Ok" || !data.routes?.[0]?.geometry) {
    throw new Error(data?.message || "Unable to calculate route");
  }

  return data.routes.filter((route) => route.geometry).map((route) => ({
    geometry: route.geometry,
    distanceMeters: route.distance || 0,
    durationSeconds: route.duration || 0,
  }));
}

async function getRouteFromOsrm(start, end) {
  return (await getRoutesFromOsrm(start, end))[0];
}

// The answer, or null when it takes longer than `ms`.
function answerWithin(promise, ms) {
  let timer;
  const tooLong = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  return Promise.race([promise, tooLong]).finally(() => clearTimeout(timer));
}

// `live: true` asks for a route that knows the traffic right now (Mapbox, when
// the server has it). Mapbox does not allow its routes to be cached or stored,
// so those are never saved on the phone; every other route still is.
// `heading` (degrees) is the way the vehicle is facing; `alternatives` also
// returns the next best road.
export async function getRouteBetweenPoints(start, end, { live = false, heading = null, alternatives = false } = {}) {
  if (!hasValidPoint(start) || !hasValidPoint(end)) {
    throw new Error("Start and destination are required");
  }

  const normalizedStart = normalizePoint(start);
  const normalizedEnd = normalizePoint(end);
  const cacheKey = routeCacheKey(normalizedStart, normalizedEnd);
  const cachedRoute = readCachedRoute(cacheKey);
  // A saved road shows at once, as long as the server has not said that live
  // routes are on: waiting for it would only slow down a poor connection.
  if (cachedRoute && !(live && liveRoutingOn)) return cachedRoute;

  const askLive = live && mayAskForLiveRoute();
  if (askLive) {
    const asking = getRouteFromServer(normalizedStart, normalizedEnd, {
      live: true,
      ...(typeof heading === "number" && Number.isFinite(heading) ? { heading } : {}),
      ...(alternatives ? { alternatives: true } : {}),
    })
      .then((route) => (route.provider === "mapbox" ? route : storeCachedRoute(cacheKey, route)))
      .catch((error) => {
        console.warn("[KunThai Route Attempt Failed]", error);
        return null;
      });
    const route = await (cachedRoute ? answerWithin(asking, LIVE_WAIT_WITH_SAVED_MS) : asking);
    if (route) return route;
  }
  if (cachedRoute) return cachedRoute;

  // The server was just tried above for a live route.
  const routeAttempts = askLive ? [getRouteFromOsrm] : [getRouteFromServer, getRouteFromOsrm];

  for (const attempt of routeAttempts) {
    try {
      return storeCachedRoute(cacheKey, await attempt(normalizedStart, normalizedEnd));
    } catch (error) {
      console.warn("[KunThai Route Attempt Failed]", error);
    }
  }

  return storeCachedRoute(cacheKey, getApproximateRoute(normalizedStart, normalizedEnd));
}

export async function getRouteThroughPoints(points = [], options = {}) {
  if (
    points.length < 2 ||
    points.some((point) => !hasValidPoint(point))
  ) {
    throw new Error("At least two valid route points are required");
  }

  const normalizedPoints = points.map(normalizePoint);

  const legs = await Promise.all(
    normalizedPoints.slice(0, -1).map(async (point, index) => {
      const route = await getRouteBetweenPoints(point, normalizedPoints[index + 1], options);
      return {
        ...route,
        from: normalizedPoints[index],
        to: normalizedPoints[index + 1],
      };
    }),
  );

  return joinLegs(legs);
}

function joinLegs(legs) {
  const coordinates = legs.flatMap((leg, index) => {
    const legCoordinates = leg.geometry?.coordinates || [];
    return index === 0 ? legCoordinates : legCoordinates.slice(1);
  });

  // Live traffic covers the trip only when every leg has it.
  const live = legs.every((leg) => leg.provider === "mapbox" && leg.congestion && leg.segmentSeconds);

  return {
    ...(live
      ? {
          provider: "mapbox",
          congestion: legs.flatMap((leg) => leg.congestion),
          segmentSeconds: legs.flatMap((leg) => leg.segmentSeconds),
        }
      : {}),
    geometry: {
      type: "LineString",
      coordinates,
    },
    distanceMeters: legs.reduce((total, leg) => total + leg.distanceMeters, 0),
    durationSeconds: legs.reduce((total, leg) => total + leg.durationSeconds, 0),
    approximate: legs.some((leg) => leg.approximate),
    legs,
  };
}

// --- Find another route --------------------------------------------------------

// Past this the service that closes off roads gives no answer, so a long trip
// gets another road for its next part and keeps the rest.
const CLOSING_LIMIT_M = 140_000;
const NEXT_PART_M = 90_000;

// Every road the route services offer, with the service's name on each, and
// whether all of them could look. An older server knows only one route: then
// the public service is asked directly.
async function getOtherRoutes(start, end, avoid = []) {
  const withLine = (route) => ({ ...route, line: route.geometry?.coordinates || [] });
  try {
    const response = await postRouteRequest({ start, end, another: true, ...(avoid.length ? { avoid } : {}) });
    const data = await response.json().catch(() => null);
    if (response.ok && data?.ok && Array.isArray(data.routes) && (data.routes.length || avoid.length || !data.limited)) {
      return { routes: data.routes.map(withLine), complete: data.complete !== false };
    }
  } catch (error) {
    console.warn("[KunThai Other Route Failed]", error);
  }
  if (avoid.length) throw new Error("No route avoiding these places");
  const routes = await getRoutesFromOsrm(start, end, { alternatives: true });
  return { routes: routes.map((route, index) => withLine({ ...route, engine: "osrm", main: index === 0 })), complete: false };
}

// A really different road to the same place, or null when there is none.
// `current` is the route on the map, `shown` the other ones already offered;
// `issues` are reported problems to stay away from and `hasIssue(line)` tells
// whether a line still meets one. Throws when the services could not look, so
// "none" always means none.
export async function findAnotherRoute({ start, end, current, shown = [], issues = [], hasIssue } = {}) {
  if (!hasValidPoint(start) || !hasValidPoint(end)) throw new Error("Start and destination are required");
  const from = normalizePoint(start);
  const to = normalizePoint(end);
  const drawn = current?.geometry?.coordinates || [];
  const ahead = lineAhead(drawn, from);
  const aheadMeters = lineLength(ahead);
  const now = {
    line: ahead,
    distanceMeters: aheadMeters,
    durationSeconds: (current?.durationSeconds || 0) * (aheadMeters / (lineLength(drawn) || 1)),
  };
  // A straight line stands for "no road found yet": any real road is another.
  const known = [
    ...(current?.approximate ? [] : [ahead]),
    ...shown.map((route) => lineAhead(route?.geometry?.coordinates || [], from)),
  ].filter((line) => line.length >= 2);

  const pool = [];
  let failure = null;
  const look = async (target, avoid) => {
    try {
      const { routes, complete } = await getOtherRoutes(from, target, avoid);
      pool.push(...routes);
      if (!complete) failure ||= new Error("A route service could not look");
    } catch (error) {
      failure ||= error;
    }
  };
  const offer = (pick) => (pick ? {
    geometry: pick.geometry,
    distanceMeters: pick.distanceMeters,
    durationSeconds: pick.durationSeconds,
    extraSeconds: pick.extraSeconds,
    passesIssue: pick.passesIssue,
  } : null);

  await look(to);
  let pick = chooseAnotherRoute(pool, { current: now, known, hasIssue });
  if (pick) return offer(pick);

  if (aheadMeters > CLOSING_LIMIT_M) {
    const [next, rest] = splitLine(ahead, NEXT_PART_M);
    const [lng, lat] = next[next.length - 1];
    const share = NEXT_PART_M / aheadMeters;
    const part = await findAnotherRoute({
      start: from,
      end: { lat, lng },
      current: { geometry: { coordinates: next }, durationSeconds: now.durationSeconds * share },
      shown: shown.map((route) => ({ geometry: { coordinates: splitLine(lineAhead(route.geometry.coordinates, from), NEXT_PART_M)[0] } })),
      issues,
      hasIssue,
    }).catch((error) => {
      failure ||= error;
      return null;
    });
    if (part) {
      return {
        ...part,
        geometry: { type: "LineString", coordinates: [...part.geometry.coordinates, ...rest.slice(1)] },
        distanceMeters: part.distanceMeters + aheadMeters - NEXT_PART_M,
        durationSeconds: part.durationSeconds + now.durationSeconds * (1 - share),
      };
    }
  } else {
    for (const round of [0, 1]) {
      const avoid = spotsToAvoid(known, { round, issues });
      if (!avoid.length) break;
      await look(to, avoid);
      pick = chooseAnotherRoute(pool, { current: now, known, hasIssue });
      if (pick) return offer(pick);
    }
  }

  pick = chooseAnotherRoute(pool, { current: now, known, hasIssue, lastChance: true });
  if (!pick && failure) throw failure;
  return offer(pick);
}

// The same for an operator's trip through the pickup: each part gets another
// road where there is one and keeps its own where there is not.
export async function findAnotherRouteThroughPoints({ points = [], current, shown = [], issues = [], hasIssue } = {}) {
  if (points.length < 2 || points.some((point) => !hasValidPoint(point))) {
    throw new Error("At least two valid route points are required");
  }
  const stops = points.map(normalizePoint);
  const answers = await Promise.allSettled(stops.slice(0, -1).map((start, index) => findAnotherRoute({
    start,
    end: stops[index + 1],
    current: current?.legs?.[index],
    shown: shown.map((route) => route?.legs?.[index]).filter(Boolean),
    issues,
    hasIssue,
  })));
  if (answers.every(({ status }) => status === "rejected")) throw answers[0].reason;
  if (!answers.some(({ value }) => value)) return null;

  const legs = answers.map(({ value }, index) => ({
    ...(value || current?.legs?.[index]),
    from: stops[index],
    to: stops[index + 1],
  }));
  return {
    ...joinLegs(legs),
    extraSeconds: answers.reduce((total, { value }) => total + (value?.extraSeconds || 0), 0),
    passesIssue: legs.some((leg) => hasIssue?.(leg.geometry?.coordinates || [])),
  };
}

export function formatDistance(meters) {
  if (!meters) return "0 km";
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export function formatDuration(seconds) {
  if (!seconds) return "0 min";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;
  return `${hours}h ${remaining}m`;
}

// --- Road distances for many destinations at once ------------------------------

const ROAD_DISTANCE_MEMORY = new Map();
const ROAD_DISTANCE_TTL_MS = 10 * 60 * 1000;

function roadDistanceKey(origin, point) {
  return `${Number(origin.lat).toFixed(3)},${Number(origin.lng).toFixed(3)}>${Number(point.lat).toFixed(4)},${Number(point.lng).toFixed(4)}`;
}

// Driving distance (metres) from `origin` to each point, in the same order;
// null where the road network gives no answer. One request to the OSRM table
// service, the same engine as the route fallback, so a search result and its
// route agree. Resolves to all-null instead of throwing.
export async function getRoadDistancesFrom(origin, points = [], { timeoutMs = 6000 } = {}) {
  if (!hasValidPoint(origin) || !points.length) return points.map(() => null);
  const start = normalizePoint(origin);
  const results = points.map((point) => {
    if (!hasValidPoint(point)) return null;
    const cached = ROAD_DISTANCE_MEMORY.get(roadDistanceKey(start, point));
    return cached && Date.now() - cached.savedAt < ROAD_DISTANCE_TTL_MS ? cached.meters : undefined;
  });
  const missing = points.map((point, index) => ({ point, index })).filter(({ point, index }) => results[index] === undefined && hasValidPoint(point));
  if (!missing.length) return results.map((value) => value ?? null);

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const coordinates = [start, ...missing.map(({ point }) => normalizePoint(point))]
      .map((point) => `${point.lng},${point.lat}`)
      .join(";");
    const response = await fetch(
      `https://router.project-osrm.org/table/v1/driving/${coordinates}?sources=0&annotations=distance`,
      controller ? { signal: controller.signal } : undefined,
    );
    const data = await response.json().catch(() => null);
    const row = response.ok && data?.code === "Ok" ? data.distances?.[0] : null;
    missing.forEach(({ point, index }, position) => {
      const raw = row?.[position + 1];
      const meters = raw == null ? Number.NaN : Number(raw); // null = no road route
      const value = Number.isFinite(meters) && meters >= 0 ? meters : null;
      results[index] = value;
      if (value !== null) ROAD_DISTANCE_MEMORY.set(roadDistanceKey(start, point), { meters: value, savedAt: Date.now() });
    });
  } catch {
    missing.forEach(({ index }) => { results[index] = null; });
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (ROAD_DISTANCE_MEMORY.size > 500) ROAD_DISTANCE_MEMORY.clear();
  return results.map((value) => value ?? null);
}
