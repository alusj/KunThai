// The operator's road on the passenger's map (LiveLocationViewer.jsx): the
// line, its traffic when it is a live route, and a marker that glides between
// the places it hears instead of jumping.

import { TRAFFIC_COLORS, trafficFeatures } from "../../transport/area/trafficFlightPlan";

const LINE = "trip-route";
const TRAFFIC = "trip-route-traffic";
const ROUND = { "line-join": "round", "line-cap": "round" };
const nothing = { type: "FeatureCollection", features: [] };

/** Draws the route, or takes it away with null. The style must be loaded. */
export function drawTripRoute(map, route) {
  const line = route ? { type: "Feature", properties: {}, geometry: route.geometry } : nothing;
  const traffic = route ? trafficFeatures(route) : nothing;
  if (map.getSource(LINE)) {
    map.getSource(LINE).setData(line);
    map.getSource(TRAFFIC).setData(traffic);
    return;
  }
  if (!route) return;
  map.addSource(LINE, { type: "geojson", data: line });
  map.addSource(TRAFFIC, { type: "geojson", data: traffic });
  map.addLayer({ id: `${LINE}-case`, type: "line", source: LINE, layout: ROUND, paint: { "line-color": "#ffffff", "line-width": 11 } });
  map.addLayer({ id: LINE, type: "line", source: LINE, layout: ROUND, paint: { "line-color": TRAFFIC_COLORS.clear, "line-width": 6 } });
  map.addLayer({
    id: TRAFFIC,
    type: "line",
    source: TRAFFIC,
    layout: { "line-join": "round" },
    paint: {
      "line-color": ["match", ["get", "level"], "heavy", TRAFFIC_COLORS.heavy, "slow", TRAFFIC_COLORS.slow, TRAFFIC_COLORS.unknown],
      "line-width": 6,
    },
  });
}

const glides = new WeakMap();
const GLIDE_MS = 900;
// Further than this is a new place, not a drive: go there at once.
const JUMP_DEGREES = 0.02;

export function stopGlide(marker) {
  if (marker) window.cancelAnimationFrame(glides.get(marker));
}

/** Moves a marker to `[lng, lat]` over a moment. */
export function glideMarker(marker, [lng, lat]) {
  window.cancelAnimationFrame(glides.get(marker));
  const from = marker.getLngLat();
  const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  if (still || document.visibilityState !== "visible" || Math.abs(from.lng - lng) > JUMP_DEGREES || Math.abs(from.lat - lat) > JUMP_DEGREES) {
    marker.setLngLat([lng, lat]);
    return;
  }
  const startedAt = performance.now();
  const step = (now) => {
    const part = Math.min(1, Math.max(0, (now - startedAt) / GLIDE_MS));
    marker.setLngLat([from.lng + (lng - from.lng) * part, from.lat + (lat - from.lat) * part]);
    if (part < 1) glides.set(marker, window.requestAnimationFrame(step));
  };
  glides.set(marker, window.requestAnimationFrame(step));
}
