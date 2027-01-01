import { apiUrl } from "../lib/apiUrl.js";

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
let liveRoutingOffAt = 0;

function mayAskForLiveRoute() {
  return !liveRoutingOffAt || Date.now() - liveRoutingOffAt > LIVE_ROUTING_RECHECK_MS;
}

async function getRouteFromServer(start, end, options = {}) {
  const response = await fetch(apiUrl(ROUTE_API_PATH), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(await sessionHeaders()),
    },
    body: JSON.stringify({ start, end, ...options }),
  });

  const route = await parseRouteResponse(response);
  if (options.live && typeof route.liveRouting === "boolean") liveRoutingOffAt = route.liveRouting ? 0 : Date.now();
  return route;
}

async function getRouteFromOsrm(start, end) {
  const params = new URLSearchParams({
    overview: "full",
    geometries: "geojson",
    steps: "false",
  });
  const response = await fetch(
    `https://router.project-osrm.org/route/v1/driving/${start.lng},${start.lat};${end.lng},${end.lat}?${params}`,
  );
  const data = await response.json().catch(() => null);

  if (!response.ok || data?.code !== "Ok" || !data.routes?.[0]?.geometry) {
    throw new Error(data?.message || "Unable to calculate route");
  }

  const route = data.routes[0];

  return {
    geometry: route.geometry,
    distanceMeters: route.distance || 0,
    durationSeconds: route.duration || 0,
  };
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
  const askLive = live && mayAskForLiveRoute();
  if (askLive) {
    try {
      const route = await getRouteFromServer(normalizedStart, normalizedEnd, {
        live: true,
        ...(typeof heading === "number" && Number.isFinite(heading) ? { heading } : {}),
        ...(alternatives ? { alternatives: true } : {}),
      });
      return route.provider === "mapbox" ? route : storeCachedRoute(cacheKey, route);
    } catch (error) {
      console.warn("[KunThai Route Attempt Failed]", error);
    }
  }

  const cachedRoute = readCachedRoute(cacheKey);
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
