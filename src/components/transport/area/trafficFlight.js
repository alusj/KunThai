// Switching live routing on: the map flies along the route with a light that
// leaves the road green, yellow or red behind it, then shows the whole trip
// (the plan and its timing: trafficFlightPlan.js).
//
// One easeTo drives it, so the camera, the line, the light and the pins all
// change in the same frame, and the map reports one movement, not hundreds.

import maplibregl from "maplibre-gl";
import { FLIGHT, TRAFFIC_COLORS, flightCamera, flightPace, nearZoomFor, pointOnLine, trafficGradient, trafficRuns } from "./trafficFlightPlan.js";
import "./trafficFlight.css";

const flying = new WeakMap();
const tags = new WeakMap();

const LINE = "route-line";
const CASE = "route-live-case";
// Recolouring the line costs more than moving the map; the light covers the
// edge, so every other frame is enough.
const RECOLOR_EVERY_MS = 30;
// Weak internet: the map stays on the whole route and only the road changes.
const STILL_RUN_MS = 2200;

/** A white edge under the line, so its traffic colours stand out on any map. */
export function setLiveCase(map, shown) {
  if (!map?.getLayer?.(LINE)) return;
  if (map.getLayer(CASE)) {
    map.setLayoutProperty(CASE, "visibility", shown ? "visible" : "none");
  } else if (shown) {
    map.addLayer({
      id: CASE,
      type: "line",
      source: "route",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": "#ffffff", "line-width": 12, "line-opacity": 0.95 },
    }, LINE);
  }
}

export function removeLiveCase(map) {
  if (map?.getLayer?.(CASE)) map.removeLayer(CASE);
}

/** "+6 min" over the heavy stretch. An empty label takes it away. */
export function setTrafficTag(map, { lngLat, label } = {}) {
  tags.get(map)?.remove();
  tags.delete(map);
  if (!map || !label || !lngLat) return;
  const element = document.createElement("div");
  element.className = "kt-traffic-tag";
  const text = document.createElement("span");
  text.textContent = label;
  element.append(text);
  tags.set(map, new maplibregl.Marker({ element, anchor: "bottom", offset: [0, -6] }).setLngLat(lngLat).addTo(map));
}

function lightElement() {
  const element = document.createElement("div");
  element.className = "kt-traffic-light";
  element.setAttribute("aria-hidden", "true");
  element.innerHTML = "<span></span>";
  return element;
}

export function isFlying(map) {
  return Boolean(map && flying.has(map));
}

/** A tap: straight to the end. */
export function skipTrafficFlight(map) {
  flying.get(map)?.skip();
}

/** The route was replaced or taken away: stop where it is. */
export function stopTrafficFlight(map) {
  flying.get(map)?.stop();
}

/**
 * Flies along the route already on the map. `camera: false` keeps the map
 * still and only colours the road. `tag` is { at, label }, `stops` are
 * [{ at, onReach }], with `at` a fraction of the line. `onSettled` is called
 * when the message and the card may show, `onDone` when the line rests.
 * Returns false when there is nothing to fly along.
 */
export function startTrafficFlight(map, { route, bounds, padding, camera = true, tag = null, stops = [], onSettled, onDone } = {}) {
  stopTrafficFlight(map);
  const runs = trafficRuns(route);
  const coordinates = route?.geometry?.coordinates || [];
  if (!runs.length || !map?.getLayer?.(LINE)) return false;

  let over = null;
  try {
    over = map.cameraForBounds(bounds, { padding, bearing: 0, pitch: 0, maxZoom: 17 });
  } catch {
    // The map is too small for the padding: the road still gets its colours.
  }
  // Across the date line (Fiji) the map would spin around the world.
  const flat = coordinates.every((point, index) => !index || Math.abs(point[0] - coordinates[index - 1][0]) < 180);
  const moves = camera && Boolean(over?.center) && flat;

  const at = pointOnLine(coordinates);
  const pace = flightPace(runs);
  const center = map.getCenter();
  const from = { center: [center.lng, center.lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
  const end = over?.center
    ? { center: [maplibregl.LngLat.convert(over.center).lng, maplibregl.LngLat.convert(over.center).lat], zoom: over.zoom }
    : from;
  const nearZoom = nearZoomFor(end.zoom);
  const runStart = moves ? FLIGHT.inMs : 250;
  const runMs = moves ? FLIGHT.runMs : STILL_RUN_MS;
  const settleAt = runStart + runMs + (moves ? FLIGHT.settleAfterMs : 100);
  const total = moves ? FLIGHT.inMs + FLIGHT.runMs + FLIGHT.outMs : settleAt + 50;

  const pending = [...stops].sort((a, b) => a.at - b.at);
  const levelAt = (fraction) => (runs.find((run) => fraction <= run.to) || runs[runs.length - 1]).level;
  let light = null;
  let lightColor = "";
  let recoloredAt = -Infinity;
  let tagged = false;
  let settled = false;
  let ended = false;
  let startedAt = 0;
  let frame = 0;
  let pose = null;

  const paint = (shown) => {
    if (map.getLayer(LINE)) map.setPaintProperty(LINE, "line-gradient", trafficGradient(runs, shown));
  };
  const settle = () => {
    if (settled) return;
    settled = true;
    onSettled?.();
  };

  function draw(ms) {
    const shown = pace((ms - runStart) / runMs);
    if (moves) pose = flightCamera(ms, { from, over: end, nearZoom, point: at(ms < FLIGHT.inMs ? 0.03 : Math.min(1, shown + 0.03)) });

    if (ms - recoloredAt >= RECOLOR_EVERY_MS) {
      recoloredAt = ms;
      paint(shown);
    }
    if (ms > runStart * 0.7 && ms < runStart + runMs + 150) {
      if (!light) light = new maplibregl.Marker({ element: lightElement(), anchor: "center", subpixelPositioning: true }).setLngLat(at(0)).addTo(map);
      light.setLngLat(at(shown));
      const color = TRAFFIC_COLORS[levelAt(shown)];
      if (color !== lightColor) {
        lightColor = color;
        light.getElement().style.setProperty("--light", color);
      }
    } else if (light && ms >= runStart + runMs) {
      const gone = light;
      light = null;
      gone.getElement().classList.add("kt-traffic-light--gone");
      window.setTimeout(() => gone.remove(), 260);
    }
    if (tag && !tagged && shown >= Math.min(1, tag.at + 0.05)) {
      tagged = true;
      setTrafficTag(map, { lngLat: at(tag.at), label: tag.label });
    }
    while (pending.length && pending[0].at <= shown + 1e-6) pending.shift().onReach?.();
    if (ms >= settleAt) settle();
  }

  function finish({ jump = false, done = true } = {}) {
    if (ended) return;
    ended = true;
    window.cancelAnimationFrame(frame);
    flying.delete(map);
    try {
      if (moves) map.transformCameraUpdate = null;
      light?.remove();
      if (done) {
        paint(1);
        if (tag && !tagged) setTrafficTag(map, { lngLat: at(tag.at), label: tag.label });
        if (jump && moves) map.easeTo({ ...end, pitch: 0, bearing: 0, padding: 0, duration: 380, essential: true });
      } else if (moves && map.isEasing?.()) {
        map.stop();
      }
    } catch {
      // The map is gone.
    }
    if (!done) return;
    pending.splice(0).forEach((stop) => stop.onReach?.());
    settle();
    onDone?.();
  }

  flying.set(map, { skip: () => finish({ jump: true }), stop: () => finish({ done: false }) });
  paint(0);

  if (moves) {
    map.transformCameraUpdate = () => (pose && !ended
      ? { center: new maplibregl.LngLat(pose.center[0], pose.center[1]), zoom: pose.zoom, pitch: pose.pitch, bearing: pose.bearing }
      : {});
    map.easeTo({
      center: end.center,
      zoom: end.zoom,
      pitch: 0,
      bearing: 0,
      padding: 0,
      duration: total,
      essential: true,
      easing: (part) => {
        if (!ended) draw(part * total);
        return part;
      },
    });
    map.once("moveend", () => {
      // Done, or the map was moved by something else meanwhile.
      if (!ended) finish();
    });
  } else {
    // Onto the whole route, where it stays.
    if (over?.center) map.easeTo({ ...end, pitch: 0, bearing: 0, padding: 0, duration: 500, essential: true });
    const step = (now) => {
      if (ended) return;
      if (!startedAt) startedAt = now;
      try {
        draw(now - startedAt);
      } catch {
        finish({ done: false });
        return;
      }
      if (now - startedAt >= total) finish();
      else frame = window.requestAnimationFrame(step);
    };
    frame = window.requestAnimationFrame(step);
  }
  return true;
}
