import { createClient } from "@supabase/supabase-js";

import { handleCors } from "../server/cors.js";
import { admitLiveRoute, recordLiveAnswer } from "../server/liveRouting.js";
import { hasLiveTraffic } from "../src/components/transport/area/liveRouteUpdates.js";
import { getMapboxRoute } from "../server/mapboxDirections.js";
import { checkRateLimits, requestIp } from "../server/rateLimit.js";

// Each route costs the OpenRouteService quota, so callers are limited. A
// signed-in (or guest) session gets the normal allowance; a request with no
// session (older app builds) gets a smaller one per IP. Over the limit, the
// person still gets a straight-line route instead of an error.
const ROUTE_TIMEOUT_MS = 8000;

async function sessionUserId(req) {
  const header = String(req.headers?.authorization || "");
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!token || !url || !key) return "";
  try {
    const { data, error } = await createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }).auth.getUser(token);
    return error ? "" : String(data?.user?.id || "");
  } catch {
    return "";
  }
}

function routeLimitRules(userId, ip) {
  if (userId) {
    return [
      { bucket: "route:user:min", subject: userId, windowSeconds: 60, max: 30 },
      { bucket: "route:user:day", subject: userId, windowSeconds: 86400, max: 400 },
      { bucket: "route:ip:min", subject: ip, windowSeconds: 60, max: 90 },
    ];
  }
  return [
    { bucket: "route:anon-ip:min", subject: ip, windowSeconds: 60, max: 20 },
    { bucket: "route:anon-ip:day", subject: ip, windowSeconds: 86400, max: 300 },
  ];
}

function timedFetch(url, options = {}) {
  return fetch(url, { ...options, signal: AbortSignal.timeout(ROUTE_TIMEOUT_MS) });
}

function json(res, status, payload) {
  return res.status(status).json(payload);
}

function hasValidPoint(point) {
  if (point?.lat === null || point?.lat === undefined || point?.lng === null || point?.lng === undefined) return false;
  if (point.lat === "" || point.lng === "") return false;
  const lat = Number(point.lat);
  const lng = Number(point.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}

function normalizePoint(point) {
  return {
    lat: Number(point.lat),
    lng: Number(point.lng),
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

function approximateRoute(start, end) {
  const distanceMeters = distanceInMeters(start, end);
  return {
    ok: true,
    approximate: true,
    geometry: {
      type: "LineString",
      coordinates: [
        [start.lng, start.lat],
        [end.lng, end.lat],
      ],
    },
    distanceMeters,
    durationSeconds: Math.max(60, distanceMeters / 8),
  };
}

function normalizeOpenRouteFeature(feature) {
  return {
    ok: true,
    geometry: feature.geometry,
    distanceMeters: feature.properties?.summary?.distance || 0,
    durationSeconds: feature.properties?.summary?.duration || 0,
  };
}

function normalizeOsrmRoute(route) {
  return {
    ok: true,
    geometry: route.geometry,
    distanceMeters: route.distance || 0,
    durationSeconds: route.duration || 0,
  };
}

// openrouteservice moved here in 2026; api.openrouteservice.org answers 410.
const OPENROUTESERVICE_URL = "https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson";

async function getOpenRouteServiceRoutes(apiKey, routeStart, routeEnd, options = {}) {
  if (!apiKey) throw new Error("Missing OPENROUTESERVICE_KEY.");

  const response = await timedFetch(OPENROUTESERVICE_URL, {
    method: "POST",
    headers: {
      Authorization: apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      coordinates: [
        [routeStart.lng, routeStart.lat],
        [routeEnd.lng, routeEnd.lat],
      ],
      instructions: false,
      ...options,
    }),
  });

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    const error = new Error(data?.error?.message || data?.message || `Unable to calculate route (${response.status}).`);
    // 400 and 404 are real answers ("no such road", "too far"); anything else
    // (the 40-a-minute limit, an outage) means the service could not look.
    error.noRoad = response.status === 400 || response.status === 404;
    throw error;
  }

  const routes = (data?.features || []).filter((feature) => feature?.geometry?.coordinates?.length >= 2);
  if (!routes.length) throw new Error("No route found.");
  return routes.map(normalizeOpenRouteFeature);
}

async function getOsrmRoutes(routeStart, routeEnd, { alternatives = false } = {}) {
  const params = new URLSearchParams({
    overview: "full",
    geometries: "geojson",
    steps: "false",
    ...(alternatives ? { alternatives: "3" } : {}),
  });
  const response = await timedFetch(
    `https://router.project-osrm.org/route/v1/driving/${routeStart.lng},${routeStart.lat};${routeEnd.lng},${routeEnd.lat}?${params}`,
  );
  const data = await response.json().catch(() => null);

  if (!response.ok || data?.code !== "Ok" || !data.routes?.[0]?.geometry) {
    throw new Error(data?.message || "Unable to calculate route.");
  }

  return data.routes.filter((route) => route.geometry).map(normalizeOsrmRoute);
}

// Once in a while openrouteservice sends people far around (57 km for a 17 km
// trip inside Mumbai). When its route is much longer than the straight line,
// the second service is asked too, and a far shorter answer wins.
async function getBestRoute(apiKey, routeStart, routeEnd) {
  const [route] = await getOpenRouteServiceRoutes(apiKey, routeStart, routeEnd);
  const straight = distanceInMeters(routeStart, routeEnd);
  if (route.distanceMeters < 5000 || route.distanceMeters < straight * 2.5) return route;
  const [second] = await getOsrmRoutes(routeStart, routeEnd).catch(() => []);
  return second && second.distanceMeters < route.distanceMeters * 0.6 ? second : route;
}

// A closed square around a place the route must not use.
function avoidSquare({ lat, lng, radiusMeters }) {
  const dLat = radiusMeters / 111195;
  const dLng = dLat / Math.max(0.05, Math.cos(toRadians(lat)));
  return [[
    [lng - dLng, lat - dLat],
    [lng + dLng, lat - dLat],
    [lng + dLng, lat + dLat],
    [lng - dLng, lat + dLat],
    [lng - dLng, lat - dLat],
  ]];
}

function readAvoidSpots(value) {
  return (Array.isArray(value) ? value : [])
    .filter(hasValidPoint)
    .slice(0, 6)
    .map((spot) => ({
      ...normalizePoint(spot),
      radiusMeters: Math.min(500, Math.max(30, Number(spot.radiusMeters) || 100)),
    }));
}

// Every road the services know for "Find another route". The app picks the
// one that differs from the road already shown (src/Backend/services/
// anotherRoute.js). `main` marks a service's own first choice.
async function getOtherRoutes(apiKey, routeStart, routeEnd, avoid) {
  const tagged = (engine, main) => (routes) => routes.map(({ geometry, distanceMeters, durationSeconds }, index) => ({
    engine,
    main: main && index === 0,
    geometry,
    distanceMeters,
    durationSeconds,
  }));
  const requests = avoid.length
    ? [getOpenRouteServiceRoutes(apiKey, routeStart, routeEnd, {
      options: { avoid_polygons: { type: "MultiPolygon", coordinates: avoid.map(avoidSquare) } },
    }).then(tagged("ors", false))]
    : [
      getOpenRouteServiceRoutes(apiKey, routeStart, routeEnd, {
        alternative_routes: { target_count: 3, share_factor: 0.6, weight_factor: 1.8 },
      }).then(tagged("ors", true)),
      getOsrmRoutes(routeStart, routeEnd, { alternatives: true }).then(tagged("osrm", true)),
    ];
  const answers = await Promise.allSettled(requests);
  const failed = answers.filter(({ status }) => status === "rejected").map(({ reason }) => reason);
  failed.forEach((reason) => console.warn("[KunThai Other Route Failed]", reason?.message || reason));
  return {
    routes: answers.flatMap((answer) => answer.value || []),
    // False when a service could not look: "none found" then proves nothing.
    complete: failed.every((reason) => reason?.noRoad),
  };
}

export default async function handler(req, res) {
  if (handleCors(req, res)) return undefined;
  if (req.method !== "POST") {
    return json(res, 405, {
      ok: false,
      reason: "Method not allowed.",
    });
  }

  const apiKey = process.env.OPENROUTESERVICE_KEY;

  const { start, end, via, live, session, heading, alternatives, another, avoid } = req.body || {};

  if (!hasValidPoint(start) || !hasValidPoint(end)) {
    return json(res, 400, {
      ok: false,
      reason: "Start and destination are required.",
    });
  }

  const routeStart = normalizePoint(start);
  const routeEnd = normalizePoint(end);

  const userId = await sessionUserId(req);
  const limit = await checkRateLimits(routeLimitRules(userId, requestIp(req)));
  if (!limit.ok) {
    res.setHeader("Retry-After", String(limit.retryAfterSeconds || 60));
    if (another) return json(res, 200, { ok: true, limited: true, complete: false, routes: [] });
    return json(res, 200, { ...approximateRoute(routeStart, routeEnd), limited: true });
  }

  if (another) {
    return json(res, 200, { ok: true, ...(await getOtherRoutes(apiKey, routeStart, routeEnd, readAvoidSpots(avoid))) });
  }

  // `liveRouting: false` tells the app that it gets no live route now, and
  // `liveReason` why (server/liveRouting.js), so it shows a normal route.
  const places = (Array.isArray(via) ? via : []).filter(hasValidPoint).slice(0, 2).map(normalizePoint);
  const admitted = live === true ? await admitLiveRoute(userId, session) : null;
  const useMapbox = admitted?.ok === true;
  const answer = live === true ? { liveRouting: useMapbox, liveReason: admitted.reason } : {};

  if (useMapbox) {
    try {
      const route = await getMapboxRoute({
        token: process.env.MAPBOX_ACCESS_TOKEN,
        start: routeStart,
        via: places,
        end: routeEnd,
        heading: typeof heading === "number" && Number.isFinite(heading) ? heading : null,
        alternatives: alternatives === true,
      });
      await recordLiveAnswer(session, route);
      if (hasLiveTraffic(route)) return json(res, 200, { ...route, ...answer });
      // No traffic is known there: the road is found as usual below, and the
      // app puts KunThai's own traffic on it. That never goes on a route of
      // the live service.
      Object.assign(answer, { liveRouting: false, liveReason: "none" });
    } catch (error) {
      console.warn("[KunThai Live Route Failed]", error?.message || error);
      // The road is found as usual below; the app waits before asking again.
      Object.assign(answer, { liveRouting: false, liveReason: "failed" });
    }
  }
  // Only a live route passes other places in one answer; the app asks for the
  // parts one by one instead.
  if (places.length) return json(res, 200, { ok: true, ...answer });

  const attempts = [
    () => getBestRoute(apiKey, routeStart, routeEnd),
    async () => (await getOsrmRoutes(routeStart, routeEnd))[0],
  ];

  for (const attempt of attempts) {
    try {
      return json(res, 200, { ...(await attempt()), ...answer });
    } catch (error) {
      console.warn("[KunThai Route Attempt Failed]", error);
    }
  }

  return json(res, 200, { ...approximateRoute(routeStart, routeEnd), ...answer });
}
