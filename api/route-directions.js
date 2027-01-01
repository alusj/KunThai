import { createClient } from "@supabase/supabase-js";

import { handleCors } from "../server/cors.js";
import { getMapboxRoute, mapboxDailyLimit } from "../server/mapboxDirections.js";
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

// Live (traffic-aware) routes: only for a session, within a daily allowance per
// person and for all of KunThai. If the count can't be checked the answer is
// no, because past the free allowance Mapbox charges per request.
async function mayUseMapbox(userId) {
  if (!process.env.MAPBOX_ACCESS_TOKEN || !userId) return false;
  const limit = await checkRateLimits([
    { bucket: "mapbox:user:day", subject: userId, windowSeconds: 86400, max: 150 },
    { bucket: "mapbox:all:day", subject: "all", windowSeconds: 86400, max: mapboxDailyLimit() },
  ], { failClosed: true });
  return limit.ok;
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

async function getOpenRouteServiceRoute(apiKey, routeStart, routeEnd) {
  if (!apiKey) throw new Error("Missing OPENROUTESERVICE_KEY.");

  const response = await timedFetch("https://api.openrouteservice.org/v2/directions/driving-car/geojson", {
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
    }),
  });

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(data?.error?.message || data?.message || "Unable to calculate route.");
  }

  const feature = data?.features?.[0];
  if (!feature) throw new Error("No route found.");
  return normalizeOpenRouteFeature(feature);
}

async function getOsrmRoute(routeStart, routeEnd) {
  const params = new URLSearchParams({
    overview: "full",
    geometries: "geojson",
    steps: "false",
  });
  const response = await timedFetch(
    `https://router.project-osrm.org/route/v1/driving/${routeStart.lng},${routeStart.lat};${routeEnd.lng},${routeEnd.lat}?${params}`,
  );
  const data = await response.json().catch(() => null);

  if (!response.ok || data?.code !== "Ok" || !data.routes?.[0]?.geometry) {
    throw new Error(data?.message || "Unable to calculate route.");
  }

  const route = data.routes[0];
  return {
    ok: true,
    geometry: route.geometry,
    distanceMeters: route.distance || 0,
    durationSeconds: route.duration || 0,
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

  const { start, end, live, heading, alternatives } = req.body || {};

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
    return json(res, 200, { ...approximateRoute(routeStart, routeEnd), limited: true });
  }

  // `liveRouting: false` tells the app that it gets no live routes now (off, or
  // the day's allowance is used), so it goes back to reusing saved routes.
  const useMapbox = live === true && await mayUseMapbox(userId);
  const liveRouting = live === true ? useMapbox : undefined;

  const attempts = [
    ...(useMapbox
      ? [() => getMapboxRoute({
          token: process.env.MAPBOX_ACCESS_TOKEN,
          start: routeStart,
          end: routeEnd,
          heading: typeof heading === "number" && Number.isFinite(heading) ? heading : null,
          alternatives: alternatives === true,
        })]
      : []),
    () => getOpenRouteServiceRoute(apiKey, routeStart, routeEnd),
    () => getOsrmRoute(routeStart, routeEnd),
  ];

  for (const attempt of attempts) {
    try {
      return json(res, 200, { ...(await attempt()), liveRouting });
    } catch (error) {
      console.warn("[KunThai Route Attempt Failed]", error);
    }
  }

  return json(res, 200, { ...approximateRoute(routeStart, routeEnd), liveRouting });
}
