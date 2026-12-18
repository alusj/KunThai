// After Route there, the route line draws itself from where you are to where
// you are going (through the pickup, for a passenger's trip), led by a glowing
// dot, and each pin gives a small bounce as the line reaches it. Only the first
// drawing of a new destination does this; a redrawn route appears at once.
//
// The whole route is on the map from the start, hidden; a line-gradient over
// its length uncovers it. A paint change shows in the very frame the dot moves,
// where cutting the line anew each frame (setData) waits on MapLibre's worker,
// which is busy with tiles while the camera moves, and the dot ran ahead.

import maplibregl from "maplibre-gl";
import { cumulativeMeters, easeInOut, lineUpTo, metersAlongTo } from "./routeRevealPath.js";
import "./routeReveal.css";

const running = new WeakMap();
const waiting = new WeakMap();

const ROUTE_LAYERS = ["route-line-glow", "route-line"];
const CLEAR = "rgba(0, 0, 0, 0)";

/**
 * Shows the route line up to `fraction` of its length (0 hides it all, 1 or
 * more shows it whole). The route source needs lineMetrics.
 */
export function setRouteLineShown(map, fraction) {
  const whole = !(fraction < 1);
  for (const id of ROUTE_LAYERS) {
    if (!map?.getLayer?.(id)) continue;
    if (whole) {
      if (map.getPaintProperty(id, "line-gradient") != null) map.setPaintProperty(id, "line-gradient", null);
      continue;
    }
    const color = map.getPaintProperty(id, "line-color") || "#16a34a";
    map.setPaintProperty(
      id,
      "line-gradient",
      fraction > 0
        ? ["step", ["line-progress"], color, fraction, CLEAR]
        : ["step", ["line-progress"], CLEAR, 0.5, CLEAR],
    );
  }
}

export function prefersReducedMotion() {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

/** Stops a line still drawing on this map (a new route replaced it). */
export function stopRouteReveal(map) {
  if (map) running.get(map)?.();
}

/** The small bounce a pin gives when the line reaches it. */
export function arrivePin(element) {
  if (!element) return;
  element.classList.remove("kt-route-pin-arrive");
  void element.offsetWidth;
  element.classList.add("kt-route-pin-arrive");
  window.setTimeout(() => element.classList.remove("kt-route-pin-arrive"), 900);
}

function tipElement() {
  const element = document.createElement("div");
  element.className = "kt-route-tip";
  element.setAttribute("aria-hidden", "true");
  element.innerHTML = '<span class="kt-route-tip__glow"></span><span class="kt-route-tip__core"></span>';
  return element;
}

function fadeAway(tip) {
  tip.getElement().classList.add("kt-route-tip--gone");
  window.setTimeout(() => tip.remove(), 280);
}

/** While the route is being found, the dot glows where the line will start. */
export function showRouteWaiting(map, point) {
  clearRouteWaiting(map);
  const lngLat = [Number(point?.lng), Number(point?.lat)];
  if (!map || !Number.isFinite(lngLat[0]) || !Number.isFinite(lngLat[1])) return;
  try {
    const tip = new maplibregl.Marker({ element: tipElement(), anchor: "center" }).setLngLat(lngLat).addTo(map);
    waiting.set(map, tip);
  } catch {
    // The map is gone or not ready: the wait simply shows no dot.
  }
}

export function clearRouteWaiting(map) {
  const tip = map ? waiting.get(map) : null;
  if (!tip) return;
  waiting.delete(map);
  fadeAway(tip);
}

/**
 * Uncovers the route already on the map (`coordinates`, drawn hidden) over
 * `durationMs`. Each of `stops` ({ point } or { atEnd: true }, with onReach)
 * is called as the line gets there. Returns false when there is no route line
 * to uncover.
 */
export function startRouteReveal(map, { coordinates = [], durationMs = 1800, stops = [] } = {}) {
  stopRouteReveal(map);
  if (!map?.getSource?.("route") || !map.getLayer?.("route-line") || coordinates.length < 2) return false;

  const along = cumulativeMeters(coordinates);
  const total = along[along.length - 1];
  const pending = stops
    .map((stop) => ({ ...stop, meters: stop.atEnd ? total : metersAlongTo(coordinates, along, stop.point) }))
    .sort((a, b) => a.meters - b.meters);
  // The dot that glowed while the route was found sets off with the line.
  let tip = waiting.get(map);
  if (tip) {
    waiting.delete(map);
    tip.setLngLat(coordinates[0]);
  } else {
    tip = new maplibregl.Marker({ element: tipElement(), anchor: "center" }).setLngLat(coordinates[0]).addTo(map);
  }

  let frame = 0;
  let startedAt = 0;
  let stopped = false;

  function finish() {
    if (stopped) return;
    stopped = true;
    window.cancelAnimationFrame(frame);
    if (running.get(map) === finish) running.delete(map);
    // Stopped early or done, the line is shown whole.
    try {
      setRouteLineShown(map, 1);
    } catch {
      // The map is gone.
    }
    fadeAway(tip);
  }

  function step(now) {
    if (stopped) return;
    if (!startedAt) startedAt = now;
    const progress = durationMs > 0 ? Math.min(1, (now - startedAt) / durationMs) : 1;
    const meters = easeInOut(progress) * total;
    const line = lineUpTo(coordinates, along, meters);
    try {
      if (!map.getLayer("route-line")) {
        finish();
        return;
      }
      setRouteLineShown(map, total > 0 ? meters / total : 1);
    } catch {
      // The map went away mid-drawing.
      finish();
      return;
    }
    tip.setLngLat(line[line.length - 1]);
    while (pending.length && pending[0].meters <= meters + 0.5) pending.shift().onReach?.();
    if (progress >= 1) {
      finish();
      return;
    }
    frame = window.requestAnimationFrame(step);
  }

  running.set(map, finish);
  frame = window.requestAnimationFrame(step);
  return true;
}
