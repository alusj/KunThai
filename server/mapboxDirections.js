// Mapbox Directions (traffic-aware driving routes) for /api/route-directions.
//
// Off until MAPBOX_ACCESS_TOKEN is set on the server. The token never reaches
// the app. Mapbox's terms do not allow its results to be cached or stored, so
// nothing here (or in routeService.js) keeps them.

const PROFILE = "mapbox/driving-traffic";
const TIMEOUT_MS = 6000;
const LEVELS = new Set(["low", "moderate", "heavy", "severe"]);

// A Mapbox account without a card has 10,000 requests a month, and going over
// stops everything Mapbox: 31 days stay under that. With a card (100,000 free
// a month), set MAPBOX_DAILY_REQUEST_LIMIT to 3000.
export const DEFAULT_DAILY_REQUESTS = 300;

export function mapboxDailyLimit(env = process.env) {
  const raw = String(env.MAPBOX_DAILY_REQUEST_LIMIT ?? "").trim();
  const value = Number(raw);
  return raw && Number.isFinite(value) && value >= 1 ? Math.floor(value) : DEFAULT_DAILY_REQUESTS;
}

// `via`: places to pass on the way, in order (a passenger's pickup).
export function buildMapboxUrl({ token, start, via = [], end, heading = null, alternatives = false }) {
  const params = new URLSearchParams({
    access_token: token,
    geometries: "geojson",
    overview: "full",
    annotations: "congestion,duration",
    // Mapbox offers other roads only between two places.
    alternatives: alternatives && !via.length ? "true" : "false",
  });
  // Already driving: the route sets off the way the vehicle is facing.
  // An empty entry leaves the other places free.
  const bearing = typeof heading === "number" && Number.isFinite(heading) ? ((Math.round(heading) % 360) + 360) % 360 : null;
  if (bearing !== null) params.set("bearings", `${bearing},60;${";".repeat(via.length)}`);
  const places = [start, ...via, end].map(({ lat, lng }) => `${lng},${lat}`).join(";");
  return `https://api.mapbox.com/directions/v5/${PROFILE}/${places}?${params}`;
}

export function normalizeMapboxRoute(route) {
  const coordinates = route?.geometry?.coordinates;
  if (!Array.isArray(coordinates) || coordinates.length < 2) return null;
  const legs = Array.isArray(route.legs) ? route.legs : [];
  const congestion = legs.flatMap((leg) => leg?.annotation?.congestion || []);
  const seconds = legs.flatMap((leg) => leg?.annotation?.duration || []);
  const segments = coordinates.length - 1;
  return {
    ok: true,
    provider: "mapbox",
    geometry: { type: "LineString", coordinates },
    distanceMeters: Number(route.distance) || 0,
    durationSeconds: Number(route.duration) || 0,
    ...(legs.length > 1 ? { legs: legs.map((leg) => ({ distanceMeters: Number(leg?.distance) || 0, durationSeconds: Number(leg?.duration) || 0 })) } : {}),
    // One entry per stretch between two route points, or left out entirely.
    ...(congestion.length === segments ? { congestion: congestion.map((level) => (LEVELS.has(level) ? level : "unknown")) } : {}),
    ...(seconds.length === segments ? { segmentSeconds: seconds.map((value) => Math.round((Number(value) || 0) * 10) / 10) } : {}),
  };
}

export async function getMapboxRoute({ token, start, via = [], end, heading = null, alternatives = false, fetchImpl = fetch }) {
  const request = async (withHeading) => {
    const response = await fetchImpl(
      buildMapboxUrl({ token, start, via, end, heading: withHeading ? heading : null, alternatives }),
      { signal: AbortSignal.timeout(TIMEOUT_MS) },
    );
    const data = await response.json().catch(() => null);
    // Never put the request URL in an error: it holds the token.
    if (!response.ok) throw new Error(`Mapbox answered ${response.status}`);
    return data;
  };

  let data = await request(true);
  // No road faces that way (a bad compass reading): ask again without it.
  if (data?.code !== "Ok" && heading !== null) data = await request(false);
  if (data?.code !== "Ok") throw new Error(`Mapbox found no route (${data?.code || "no answer"})`);

  const [best, ...others] = (data.routes || []).map(normalizeMapboxRoute).filter(Boolean);
  if (!best) throw new Error("Mapbox sent no usable route");
  return others.length ? { ...best, alternatives: others } : best;
}
