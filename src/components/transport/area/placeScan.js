// Looking around the person on the map: a circle grows from them to the edge of
// the search (5 km), then the nearest place drops as a pin with a dotted line
// and its distance. Nothing found: the circle stays, marked with its distance.
//
// The circle is a circle layer whose size is a paint value, so it grows in the
// very frame it is asked to (a redrawn shape would wait on MapLibre's worker).

import maplibregl from "maplibre-gl";
import { easeInOut } from "./routeRevealPath.js";
import { prefersReducedMotion } from "./routeReveal.js";
import "./placeScan.css";

const AREA_SOURCE = "place-scan";
const LINE_SOURCE = "place-scan-line";
const AREA_LAYERS = ["place-scan-fill", "place-scan-ring"];
const LINE_LAYER = "place-scan-line";
export const SCAN_START_MS = 300;
export const SCAN_GROW_MS = 950;

const running = new WeakMap();

/** The on-screen size of `meters` on the ground, at every zoom. */
export function groundRadius(meters, lat) {
  const atZoom0 = (meters * 512) / (40075016.686 * Math.max(0.01, Math.cos((lat * Math.PI) / 180)));
  return ["interpolate", ["exponential", 2], ["zoom"], 0, atZoom0, 22, atZoom0 * 2 ** 22];
}

function usable(map) {
  return Boolean(map && !map._removed && !map.__ktRemoved);
}

function attempt(run) {
  try {
    return run();
  } catch {
    // The map's style is not in yet, or the map is gone: the cards still work.
    return undefined;
  }
}

function clearLayers(map) {
  if (!usable(map)) return;
  for (const id of [...AREA_LAYERS, LINE_LAYER]) attempt(() => map.getLayer(id) && map.removeLayer(id));
  for (const id of [AREA_SOURCE, LINE_SOURCE]) attempt(() => map.getSource(id) && map.removeSource(id));
}

function label(text, offset) {
  const element = document.createElement("div");
  element.className = "kt-scan-label";
  const inner = document.createElement("span");
  inner.textContent = text;
  element.append(inner);
  return new maplibregl.Marker({ element, anchor: offset ? "top" : "center", offset: offset || [0, 0] });
}

export function stopPlaceScan(map) {
  if (map) running.get(map)?.stop();
}

/**
 * Starts looking around `center` ({ lat, lng }). Returns
 *   grown            resolves when the circle has reached its edge
 *   showPlace(place, { iconSvg, label, name, onTap })
 *   showEdge(text)   nothing found: the circle stays, marked with `text`
 *   fade()           the circle goes, nothing takes its place
 *   stop()           takes everything off the map
 */
export function startPlaceScan(map, { center, radiusM, color }) {
  stopPlaceScan(map);
  const still = prefersReducedMotion();
  const markers = [];
  let frame = 0;
  let stopped = false;
  let finishGrowing;
  const grown = new Promise((resolve) => {
    finishGrowing = resolve;
  });

  const setArea = (meters, opacity = 1) => attempt(() => {
    if (!map.getLayer(AREA_LAYERS[0])) return;
    const size = groundRadius(Math.max(1, meters), center.lat);
    map.setPaintProperty(AREA_LAYERS[0], "circle-radius", size);
    map.setPaintProperty(AREA_LAYERS[1], "circle-radius", size);
    map.setPaintProperty(AREA_LAYERS[0], "circle-opacity", 0.1 * opacity);
    map.setPaintProperty(AREA_LAYERS[1], "circle-stroke-opacity", 0.9 * opacity);
  });

  clearLayers(map);
  attempt(() => {
    map.addSource(AREA_SOURCE, { type: "geojson", data: { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [center.lng, center.lat] } } });
    const shared = { type: "circle", source: AREA_SOURCE };
    const size = groundRadius(1, center.lat);
    map.addLayer({ ...shared, id: AREA_LAYERS[0], paint: { "circle-color": color, "circle-opacity": 0, "circle-radius": size, "circle-pitch-alignment": "map" } });
    map.addLayer({
      ...shared,
      id: AREA_LAYERS[1],
      paint: {
        "circle-color": "rgba(0, 0, 0, 0)", "circle-radius": size, "circle-pitch-alignment": "map",
        "circle-stroke-color": color, "circle-stroke-width": 2.5, "circle-stroke-opacity": 0,
      },
    });
  });

  let startedAt = 0;
  let found = false;
  function grow(now) {
    if (stopped) return;
    if (!startedAt) startedAt = now;
    const passed = now - startedAt - SCAN_START_MS;
    const progress = Math.max(0, Math.min(1, passed / SCAN_GROW_MS));
    // Quick away from the person, easing out towards the edge.
    setArea(radiusM * (1 - (1 - progress) ** 2.2));
    if (progress >= 1) {
      finishGrowing();
      // Still waiting for the answer: the edge breathes, so it never looks stuck.
      if (found || passed > 12_000) return;
      setArea(radiusM, 0.65 + 0.35 * Math.cos((passed - SCAN_GROW_MS) / 260));
    }
    frame = window.requestAnimationFrame(grow);
  }

  function fadeArea(durationMs = 420) {
    found = true;
    window.cancelAnimationFrame(frame);
    if (still) {
      setArea(radiusM, 0);
      return;
    }
    let from = 0;
    const step = (now) => {
      if (stopped) return;
      if (!from) from = now;
      const progress = Math.min(1, (now - from) / durationMs);
      setArea(radiusM, 1 - easeInOut(progress));
      if (progress < 1) frame = window.requestAnimationFrame(step);
    };
    frame = window.requestAnimationFrame(step);
  }

  const scan = {
    grown,
    showPlace(place, { iconSvg = "", label: text = "", name = "", onTap } = {}) {
      if (stopped || !usable(map)) return;
      fadeArea();
      const lngLat = [Number(place.lng), Number(place.lat)];
      attempt(() => {
        map.addSource(LINE_SOURCE, {
          type: "geojson",
          data: { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: [[center.lng, center.lat], lngLat] } },
        });
        map.addLayer({
          id: LINE_LAYER,
          type: "line",
          source: LINE_SOURCE,
          layout: { "line-cap": "round" },
          paint: { "line-color": "#14231b", "line-width": 4, "line-dasharray": [0.1, 2.3] },
        });
      });
      attempt(() => {
        const element = document.createElement("button");
        element.type = "button";
        element.className = "kt-scan-pin";
        element.style.setProperty("--scan-color", color);
        element.setAttribute("aria-label", name);
        element.innerHTML = `<span class="kt-scan-pin__drop"><span class="kt-scan-pin__body">${iconSvg}</span></span>`;
        element.addEventListener("click", () => onTap?.());
        markers.push(new maplibregl.Marker({ element, anchor: "bottom" }).setLngLat(lngLat).addTo(map));
        if (text) markers.push(label(text, [0, 8]).setLngLat(lngLat).addTo(map));
      });
    },
    showEdge(text) {
      if (stopped || !usable(map)) return;
      found = true;
      window.cancelAnimationFrame(frame);
      setArea(radiusM);
      attempt(() => {
        markers.push(label(text).setLngLat([center.lng, center.lat + radiusM / 111195]).addTo(map));
      });
    },
    fade: fadeArea,
    stop() {
      if (stopped) return;
      stopped = true;
      window.cancelAnimationFrame(frame);
      finishGrowing();
      markers.forEach((marker) => attempt(() => marker.remove()));
      clearLayers(map);
      if (running.get(map) === scan) running.delete(map);
    },
  };
  running.set(map, scan);

  if (still) {
    setArea(radiusM);
    finishGrowing();
  } else {
    frame = window.requestAnimationFrame(grow);
  }
  return scan;
}
