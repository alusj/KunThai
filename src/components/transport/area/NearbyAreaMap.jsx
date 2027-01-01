import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { placeDisplayLabel, reverseGeocodeLabel } from "../../../Backend/services/locationSearchService";
import { FiChevronDown, FiChevronUp, FiCrosshair } from "react-icons/fi";
import {
  findAnotherRoute,
  findAnotherRouteThroughPoints,
  formatDistance,
  formatDuration,
  getRouteBetweenPoints,
  getRouteThroughPoints,
  mayAskForLiveRoute,
} from "../../../Backend/services/routeService";
import { showToast } from "../../../Backend/services/toastService";
import { getNetworkStatus, subscribeToNetworkStatus } from "../../../Backend/services/networkService";
import { subscribeToNetworkQuality } from "../../../Backend/services/networkQuality";
import { cacheAreaViewPosition, readAreaViewCache } from "../../../Backend/services/areaViewCacheService";
import {
  getAreaLocationMotionDuration,
  isImplausibleAreaLocationJump,
  isPointOutsideSafeBox,
  normalizeBearing,
  shouldAllowTravellerCameraRecovery,
  shouldAutoCenterInitialAreaLocation,
  shortestBearingDelta,
  shouldAcceptAreaLocationAccuracy,
  smoothBearing,
  displayedRouteStatus,
  isSustainedMovement,
  AREA_ROUTE_MOTION,
  advanceAlongRoute,
  pointAlongPath,
  fixAgeMs,
  fixSpeedMps,
  motionLeadMeters,
  pointAhead,
  routePathBetween,
  nextMovingStreak,
  shouldReleaseRoutePreview,
} from "./areaLocationTracking";
import { DEFAULT_COUNTRY_ISO, getActiveCountryProfile, getCountryProfile, getDefaultCountryProfile } from "../../../data/globalCountryProfiles";
import { boundsAroundPoints, toLngLatArray, toMapBounds, toMapPoint, withMapPoint } from "./mapCoordinates";
import { useI18n, t } from "../../../i18n";
import { t as i18nText } from "../../../i18n/index";
import { inlineErrorMessage } from "../../../Backend/services/friendlyErrorService";
import { useDashboardResumeHold } from "../../../Backend/hooks/useDashboardResumeHold";
import { registerOfflineMapProtocol, saveAreaAround, toOfflineUrl } from "./mapOfflineCache";
import { placeIconSvg, placeTypeForLocation } from "../../../Backend/services/nearbyPlaceTypes";
import { mirrorForHeading, vehicleEmojiHtml, vehicleKindFor } from "../shared/vehiclePictures";
import { arrivePin, clearRouteWaiting, prefersReducedMotion, setRouteLineShown, showRouteWaiting, startRouteReveal, stopRouteReveal } from "./routeReveal";
import { cumulativeMeters, metersAlongTo, revealDurationMs } from "./routeRevealPath";
import {
  LIVE_ROUTE_SETTINGS,
  chooseFreshRoute,
  hasLiveTraffic,
  isLiveRoute,
  knowsTravelTime,
  liveEtaSeconds,
  shouldRefreshLiveRoute,
  trafficOnRoute,
  trafficSecondsLeft,
} from "./liveRouteUpdates";
import NetworkSignal from "./NetworkSignal";
import LiveRouteCredit from "./LiveRouteCredit";
import { shareTripRoute } from "../../services/tripRouteShare";
import { leftToNextStop } from "../../services/tripRoutePacket";
import { LiveRouteMessage, TrafficKey, TrafficStrip } from "./LiveRouteParts";
import { describeTraffic, trafficNews } from "./liveRouteMessages";
import { createRouteMeter, tripNeedsMore } from "./liveRoutingModel";
import { removeLiveCase, setLiveCase, setTrafficTag, skipTrafficFlight, startTrafficFlight, stopTrafficFlight } from "./trafficFlight";
import { TRAFFIC_COLORS, pointOnLine, trafficFeatures } from "./trafficFlightPlan";
import { getRoadTraffic, noteRoadPosition } from "../../../Backend/services/roadTrafficService";
import { sameOwnTraffic, segmentAtSamePlace, squaresOnRoute, trafficWindowStart, withOwnTraffic, withoutOwnTraffic } from "./ownTraffic";
import { asRoadSignals, reportOnRoute } from "./roadReportsModel";
import { createRoadReportPin, paintRoadReportPin } from "./roadReportIcons";

// Map data is kept on the phone (mapOfflineCache.js): the map opens at once
// after a restart and keeps working without a connection where it was used.
const offlineMaps = registerOfflineMapProtocol();

const ROUTE_STATUS_LABEL_KEYS = {
  correct: "urride.areaMap.rsCorrectLabel",
  warning: "urride.areaMap.rsWarningLabel",
  checking: "urride.areaMap.rsCheckingLabel",
  wrong: "urride.areaMap.rsWrongLabel",
};

const ROUTE_STATUS_MSG_KEYS = {
  correct: "urride.areaMap.rsCorrectMsg",
  warning: "urride.areaMap.rsWarningMsg",
  checking: "urride.areaMap.rsCheckingMsg",
  wrong: "urride.areaMap.rsWrongMsg",
};

const ROUTE_STATUS_PILL_KEYS = {
  correct: "urride.areaMap.pillCorrect",
  warning: "urride.areaMap.pillWarning",
  checking: "urride.areaMap.pillChecking",
  wrong: "urride.areaMap.pillWrong",
};

// Only the curated country profiles carry a map centre; the generic ones (most
// of the world) have `mapCenter: null`. Reading `.label`/`.lng` from that null
// crashed Area View on open for every account outside the curated countries,
// so fall back through the device's country and the global default.
function resolveDefaultCenter() {
  const candidates = [
    () => getActiveCountryProfile()?.mapCenter,
    () => getDefaultCountryProfile()?.mapCenter,
    () => getCountryProfile(DEFAULT_COUNTRY_ISO)?.mapCenter,
  ];
  for (const read of candidates) {
    try {
      const center = read();
      const point = toMapPoint(center);
      if (point) return { ...center, ...point, label: center.label || "" };
    } catch {
      // Try the next source.
    }
  }
  return { lat: 40.7128, lng: -74.006, label: "New York, United States" };
}

const DEFAULT_CENTER = resolveDefaultCenter();

// The cached area position seeds the first camera and the user marker, so a
// stored point MapLibre cannot place (out of range, or written by an older
// build) is dropped instead of throwing in the map constructor.
function readPlaceableAreaCache() {
  try {
    const cache = readAreaViewCache({ allowStale: true });
    return { ...cache, position: withMapPoint(cache.position) };
  } catch {
    return { position: null };
  }
}

// After Route there the camera starts moving first, then the line sets off.
const ROUTE_REVEAL_DELAY_MS = 300;
// The route card waits for the line to finish; on a slow connection it shows
// "Finding route" after this long rather than leave the map silent.
const ROUTE_CARD_WAIT_LIMIT_MS = 4000;
// On the move, how long the map shows another road before it follows again.
const OTHER_ROUTE_LOOK_MS = 6000;

// The route card's entrance when it is let through: it rises into place with
// a small settle. A transition rather than keyframes, which WebKit can skip
// when they start while the page is busy.
function popRouteCardIn(element) {
  if (!element || element.dataset.ktPopped) return;
  element.dataset.ktPopped = "true";
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  element.style.transition = "none";
  element.style.opacity = "0";
  element.style.transform = "translate3d(0, 28px, 0) scale(0.96)";
  void element.getBoundingClientRect();
  element.style.transition = "opacity 240ms ease, transform 460ms cubic-bezier(0.34, 1.3, 0.64, 1)";
  element.style.opacity = "";
  element.style.transform = "";
  window.setTimeout(() => {
    element.style.transition = "";
  }, 480);
}

const ROUTE_STATUS = {
  correct: {
    color: "#16a34a",
    className: "bg-green-100 text-green-700",
  },
  warning: {
    color: "#eab308",
    className: "bg-yellow-100 text-yellow-700",
  },
  // Off the drawn route while another route is worked out in the background.
  checking: {
    color: "#0284c7",
    className: "bg-sky-100 text-sky-700",
  },
  wrong: {
    color: "#dc2626",
    className: "bg-red-100 text-red-700",
  },
};

const GPS_SETTINGS = {
  rescueAccuracyMaxMeters: 140,
  lowAccuracyWarningMeters: 75,
  correctRouteMeters: 45,
  warningRouteMeters: 120,
  rerouteRouteMeters: 165,
  arrivalMeters: 34,
  // A pickup pin is often on the building, not on the road it stands by.
  pickupMeters: 80,
  rerouteCooldownMs: 7000,
  // Off the drawn route for this long (not one noisy fix) before a new route
  // is worked out in the background from where the traveller is.
  rerouteConfirmMs: 3000,
  // While no route can be found, keep trying quietly at this pace.
  rerouteRetryMs: 20000,
  cameraThrottleMs: 500,
  progressBacktrackSegments: 4,
  ignoreTinyMoveMeters: 0.8,
  jumpDistanceMeters: 90,
  maxRoadSpeedMetersPerSecond: 55,
  parentPublishMeters: 12,
  parentPublishMaxMs: 3000,
  gpsUiThrottleMs: 1800,
  gpsUiAccuracyDeltaMeters: 8,
  headingUiThrottleMs: 700,
  headingUiDeltaDegrees: 6,
};

// Course-up camera tuning. The map should turn with the traveller — through a
// bend, around a corner, or when the phone itself is turned — without spinning
// on GPS noise while standing still.
const HEADING_SETTINGS = {
  // Below this speed a direction derived from GPS is noise, so the last
  // confident heading is kept instead of the map spinning on the spot.
  movingSpeedMps: 0.8,
  // Minimum movement between fixes before a travel direction is trusted.
  minTravelMeters: 2.5,
  // Circular smoothing weight for the travel bearing (0 = frozen, 1 = raw).
  smoothing: 0.4,
  // How long a travel bearing stays usable after the traveller stops moving.
  travelBearingMaxAgeMs: 12_000,
  // Camera rotations smaller than this are skipped so the view does not
  // shimmer between near-identical bearings.
  minCameraDeltaDegrees: 2.5,
  // Look-ahead used for the road-ahead bearing, measured in metres along the
  // route rather than in vertices: a straight road has few, far-apart points
  // while a bend has many close ones, so a fixed vertex count either points
  // across a curve or under-reads a straight.
  routeLookAheadMeters: 38,
  // Standing still with a GPS fix rougher than this, the map keeps its
  // direction: early fixes jump tens of metres and would swing it around.
  steadyAccuracyMeters: 20,
};

// The live-location icon must never wander off screen. When it crosses out of
// the safe box (the viewport inset by this ratio on each side) the camera
// re-centres on it and follow resumes.
const EDGE_RECENTER_SETTINGS = {
  insetRatio: 0.2,
  checkThrottleMs: 220,
  minIntervalMs: 900,
  // Grace period after the traveller finishes a manual pan, so a quick look
  // around is possible before the camera pulls back to the traveller.
  settleAfterPanMs: 1_800,
  duration: 520,
};

// KunThai's own traffic on the drawn road: looked up again this often, and how
// long the road waits for its colours the first time.
const OWN_TRAFFIC_SETTINGS = { refreshMs: 120_000, retryMs: 20_000, waitMs: 2_000, keepMs: 300_000 };
// Nearer than the first, the question "Still there?" comes instead.
const REPORT_SAY_BEFORE_M = 100;
const REPORT_SAY_WITHIN_M = 3000;

const TRAFFIC_AHEAD_SETTINGS = {
  checkThrottleMs: 12000,
  routeDistanceMeters: 150,
  minUserDistanceMeters: 35,
  affectedSegmentsBefore: 2,
  affectedSegmentsAfter: 8,
};

// Live ETA/distance tuning. The route ETA is not shown from the routing
// engine's static guess; it only appears once the traveller actually starts
// moving, then it (and the remaining distance) count down from live GPS.
const NAV_MOVEMENT_SETTINGS = {
  // ~2.2 km/h. Above this we treat the traveller as genuinely moving rather
  // than GPS drift, which is what unlocks the ETA.
  movingSpeedMps: 0.6,
  // Speed floor used only for the ETA division so a brief slow crawl can't
  // balloon the ETA to an unrealistic number.
  minEtaSpeedMps: 0.9,
  // Exponential smoothing weight for the live speed estimate.
  speedSmoothing: 0.4,
  // Throttle how often the live distance/ETA text is rewritten.
  progressUiThrottleMs: 1400,
  etaPlaceholder: "Move to start ETA",
};

// Route-snapping keeps the moving icon riding the drawn route line instead of
// jittering beside it. When the traveller is within this tolerance of the
// route (after discounting GPS uncertainty), the marker is displayed on the
// nearest point of the line.
const NAV_SNAP_SETTINGS = {
  // Engage the snap when this close to the route line...
  snapMeters: 42,
  // ...and only release it once this far off, so a fix hovering near the
  // boundary doesn't flip the marker back and forth.
  snapReleaseMeters: 78,
  accuracyDiscount: 0.5,
};

// Nearest point ON a route segment to the traveller, plus the perpendicular
// distance to it. Used both to snap the marker and to judge "on route".
function projectPointOntoRouteSegment(position, startCoord, endCoord) {
  const start = normalizeRoutePoint(startCoord);
  const end = normalizeRoutePoint(endCoord);
  const p = projectToMeters(position, position);
  const a = projectToMeters(start, position);
  const b = projectToMeters(end, position);

  const segmentX = b.x - a.x;
  const segmentY = b.y - a.y;
  const lengthSquared = segmentX * segmentX + segmentY * segmentY;

  if (!lengthSquared) return { point: start, distance: distanceInMeters(position, start) };

  const rawProjection = ((p.x - a.x) * segmentX + (p.y - a.y) * segmentY) / lengthSquared;
  const t = Math.max(0, Math.min(1, rawProjection));
  const point = { lat: lerp(start.lat, end.lat, t), lng: lerp(start.lng, end.lng, t) };
  return { point, distance: distanceInMeters(position, point) };
}

function getNearestPointOnRoute(position, coordinates = [], preferredSegmentIndex = null) {
  if (!position || coordinates.length < 2) return null;

  let best = null;
  const hasPreferredSegment = Number.isInteger(preferredSegmentIndex);
  const startIndex = hasPreferredSegment ? Math.max(0, preferredSegmentIndex - 8) : 0;
  const endIndex = hasPreferredSegment ? Math.min(coordinates.length - 2, preferredSegmentIndex + 80) : coordinates.length - 2;
  for (let index = startIndex; index <= endIndex; index += 1) {
    const projection = projectPointOntoRouteSegment(position, coordinates[index], coordinates[index + 1]);
    if (!best || projection.distance < best.distance) {
      best = { ...projection, segmentIndex: index };
    }
  }

  return best;
}

// Remaining route distance from the traveller's live position to the
// destination, following the drawn route rather than a straight line. This is
// what makes the direction card count down as the user progresses.
function getRemainingRouteMeters(position, coordinates = [], segmentIndex = 0) {
  if (!position || coordinates.length < 2) return null;

  const safeIndex = Math.max(0, Math.min(segmentIndex, coordinates.length - 2));
  const segmentEnd = normalizeRoutePoint(coordinates[safeIndex + 1]);
  let remaining = distanceInMeters(position, segmentEnd);

  for (let index = safeIndex + 1; index < coordinates.length - 1; index += 1) {
    const from = normalizeRoutePoint(coordinates[index]);
    const to = normalizeRoutePoint(coordinates[index + 1]);
    const segmentMeters = distanceInMeters(from, to);
    if (Number.isFinite(segmentMeters)) remaining += segmentMeters;
  }

  return Number.isFinite(remaining) ? remaining : null;
}

function isTileNetworkError(event) {
  const message = String(event?.error?.message || "").toLowerCase();
  const status = Number(event?.error?.status || event?.error?.statusCode || 0);
  const url = String(event?.error?.url || event?.sourceId || "");
  if (/failed to fetch|networkerror|load failed|err_internet|err_network|err_timed_out/.test(message)) {
    return true;
  }
  // 5xx or gateway errors from a tile host also mean the base map cannot draw.
  if (status >= 500) return true;
  return /tile|\/maps\/|openstreetmap|maptiler/i.test(url) && (status === 0 || status >= 400);
}

const MAPTILER_KEY = import.meta.env.VITE_MAPTILER_KEY;
const MAPTILER_STYLE_ID = import.meta.env.VITE_MAPTILER_STYLE_ID || "streets-v2";

const osmRasterStyle = {
  version: 8,
  sources: {
    "osm-tiles": {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      attribution: "© OpenStreetMap contributors",
    },
  },
  layers: [
    {
      id: "osm-tiles-layer",
      type: "raster",
      source: "osm-tiles",
      minzoom: 0,
      maxzoom: 19,
    },
  ],
};

function getMapTilerStyleUrl(styleId = MAPTILER_STYLE_ID) {
  if (!MAPTILER_KEY) return null;
  const url = `https://api.maptiler.com/maps/${styleId}/style.json?key=${MAPTILER_KEY}`;
  return offlineMaps ? toOfflineUrl(url) : url;
}

// The free OpenStreetMap backup, its tiles saved on the phone too.
function getOsmRasterStyle() {
  if (!offlineMaps) return osmRasterStyle;
  return {
    ...osmRasterStyle,
    sources: {
      "osm-tiles": {
        ...osmRasterStyle.sources["osm-tiles"],
        tiles: osmRasterStyle.sources["osm-tiles"].tiles.map(toOfflineUrl),
      },
    },
  };
}

function getInitialMapStyle() {
  // With saved map data the full map opens even offline; without it, offline
  // falls back to the OpenStreetMap backup (also saved once seen).
  if (!getNetworkStatus().online && !offlineMaps) return getOsmRasterStyle();
  return getMapTilerStyleUrl() || getOsmRasterStyle();
}

function isMapTilerRequestError(event) {
  const url = event?.error?.url || event?.sourceId || "";
  const status = event?.error?.status || event?.error?.statusCode;
  return String(url).includes("api.maptiler.com") || status === 401 || status === 403;
}

// Pins for the map. Their own element must keep the map's absolute position:
// with any other, every pin pushes the next one down the page and it stands
// beside its real place.
function createLabeledMarker(label, bgColor) {
  const wrapper = document.createElement("div");
  wrapper.style.width = "78px";
  // Twice the dot's centre (27 + 15), so the dot is exactly on the place.
  wrapper.style.height = "84px";
  wrapper.style.display = "flex";
  wrapper.style.alignItems = "center";
  wrapper.style.justifyContent = "center";
  wrapper.style.pointerEvents = "auto";

  const badge = document.createElement("div");
  badge.textContent = label;
  badge.style.position = "absolute";
  badge.style.top = "0";
  badge.style.left = "50%";
  badge.style.transform = "translateX(-50%)";
  badge.style.background = bgColor;
  badge.style.color = "white";
  badge.style.fontSize = "11px";
  badge.style.fontWeight = "900";
  badge.style.padding = "4px 9px";
  badge.style.borderRadius = "999px";
  badge.style.whiteSpace = "nowrap";
  badge.style.boxShadow = "0 8px 18px rgba(0,0,0,0.35)";
  badge.style.zIndex = "2";

  const pin = document.createElement("div");
  pin.style.position = "absolute";
  pin.style.top = "27px";
  pin.style.left = "50%";
  pin.style.transform = "translateX(-50%)";
  pin.style.width = "30px";
  pin.style.height = "30px";
  pin.style.borderRadius = "999px";
  pin.style.background = bgColor;
  pin.style.border = "4px solid white";
  pin.style.boxShadow = "0 8px 18px rgba(0,0,0,0.35)";
  pin.style.zIndex = "1";

  wrapper.appendChild(badge);
  wrapper.appendChild(pin);

  return wrapper;
}

function createMeasurementLabel(label) {
  const wrapper = document.createElement("div");
  wrapper.textContent = label;
  wrapper.style.background = "#16a34a";
  wrapper.style.color = "white";
  wrapper.style.fontSize = "13px";
  wrapper.style.fontWeight = "900";
  wrapper.style.padding = "6px 12px";
  wrapper.style.borderRadius = "999px";
  wrapper.style.border = "3px solid white";
  wrapper.style.boxShadow = "0 10px 24px rgba(0,0,0,0.35)";
  wrapper.style.whiteSpace = "nowrap";
  return wrapper;
}

function normalizeRoutePreviewPoint(point) {
  const placeable = toMapPoint(point);
  return placeable ? { ...point, ...placeable } : null;
}

function normalizeLineStringCoordinates(geometry) {
  if (geometry?.type !== "LineString" || !Array.isArray(geometry.coordinates)) return [];

  return geometry.coordinates.map(toLngLatArray).filter(Boolean);
}

function coordinateToPoint(coordinate) {
  return toMapPoint(coordinate);
}

function getMeasurementPreviewCoordinates(origin, destination, geometry) {
  const routeCoordinates = normalizeLineStringCoordinates(geometry);
  if (routeCoordinates.length >= 2) return routeCoordinates;
  return [
    [origin.lng, origin.lat],
    [destination.lng, destination.lat],
  ];
}

function getCoordinateMidpoint(coordinates, fallback) {
  if (!Array.isArray(coordinates) || coordinates.length < 2) return fallback;

  const points = coordinates.map(coordinateToPoint).filter(Boolean);
  if (points.length < 2) return fallback;

  const segmentLengths = [];
  let totalMeters = 0;

  for (let index = 1; index < points.length; index += 1) {
    const segmentMeters = distanceInMeters(points[index - 1], points[index]);
    segmentLengths.push(segmentMeters);
    if (Number.isFinite(segmentMeters)) totalMeters += segmentMeters;
  }

  if (!Number.isFinite(totalMeters) || totalMeters <= 0) return fallback;

  const targetMeters = totalMeters / 2;
  let travelledMeters = 0;

  for (let index = 1; index < points.length; index += 1) {
    const segmentMeters = segmentLengths[index - 1];
    if (!Number.isFinite(segmentMeters) || segmentMeters <= 0) continue;

    if (travelledMeters + segmentMeters >= targetMeters) {
      const amount = (targetMeters - travelledMeters) / segmentMeters;
      return {
        lat: lerp(points[index - 1].lat, points[index].lat, amount),
        lng: lerp(points[index - 1].lng, points[index].lng, amount),
      };
    }

    travelledMeters += segmentMeters;
  }

  return points[Math.floor(points.length / 2)] || fallback;
}

function createLiveUserMarker() {
  const wrapper = document.createElement("div");
  wrapper.style.width = "74px";
  wrapper.style.height = "74px";
  wrapper.style.display = "grid";
  wrapper.style.placeItems = "center";
  wrapper.style.pointerEvents = "auto";

  const pulse = document.createElement("div");
  pulse.style.position = "absolute";
  pulse.style.width = "58px";
  pulse.style.height = "58px";
  pulse.style.borderRadius = "999px";
  pulse.style.background = "rgba(22, 163, 74, 0.18)";
  pulse.style.border = "2px solid rgba(22, 163, 74, 0.24)";

  const dot = document.createElement("div");
  dot.style.width = "24px";
  dot.style.height = "24px";
  dot.style.borderRadius = "999px";
  dot.style.background = "#16a34a";
  dot.style.border = "4px solid white";
  dot.style.boxShadow = "0 10px 24px rgba(0,0,0,0.35)";
  dot.style.zIndex = "2";

  const label = document.createElement("div");
  label.textContent = "CURRENT\nLOCATION";
  label.style.textAlign = "center";
  label.style.lineHeight = "1.15";
  label.style.position = "absolute";
  label.style.top = "-2px";
  label.style.left = "50%";
  label.style.transform = "translateX(-50%)";
  label.style.background = "#16a34a";
  label.style.color = "white";
  label.style.fontSize = "10px";
  label.style.fontWeight = "900";
  label.style.padding = "3px 8px";
  label.style.borderRadius = "999px";
  label.style.boxShadow = "0 8px 18px rgba(0,0,0,0.30)";
  label.style.zIndex = "3";

  wrapper.appendChild(pulse);
  wrapper.appendChild(dot);
  wrapper.appendChild(label);

  return wrapper;
}


function createAreaLocationMarker(location) {
  const wrapper = document.createElement("button");
  wrapper.type = "button";
  wrapper.style.width = "44px";
  wrapper.style.height = "44px";
  wrapper.style.borderRadius = "999px";
  wrapper.style.display = "grid";
  wrapper.style.placeItems = "center";
  // Each kind of place has its own icon and colour.
  const place = placeTypeForLocation(location);
  wrapper.style.background = place.color;
  wrapper.style.border = "3px solid white";
  wrapper.style.boxShadow = "0 10px 24px rgba(0,0,0,0.35)";
  wrapper.style.color = "white";
  wrapper.style.cursor = "pointer";
  wrapper.title = location?.name || t("urride.areaMap.tNearbyLocation");
  wrapper.setAttribute("aria-label", wrapper.title);
  wrapper.innerHTML = placeIconSvg(place, 20);
  return wrapper;
}

function LegacyReportMarker(report) {
  const wrapper = document.createElement("button");
  wrapper.type = "button";
  wrapper.style.width = "42px";
  wrapper.style.height = "42px";
  wrapper.style.borderRadius = "999px";
  wrapper.style.display = "grid";
  wrapper.style.placeItems = "center";
  wrapper.style.background = report?.severity === "critical" || report?.severity === "high" ? "#dc2626" : "#f97316";
  wrapper.style.border = "3px solid white";
  wrapper.style.boxShadow = "0 10px 24px rgba(0,0,0,0.35)";
  wrapper.style.color = "white";
  wrapper.style.fontSize = "18px";
  wrapper.style.cursor = "pointer";
  wrapper.title = report?.title || t("urride.areaMap.tRoadReport");
  wrapper.textContent = "⚠️";
  return wrapper;
}

function createTrafficMarker(snapshot) {
  const wrapper = document.createElement("div");
  const color = snapshot?.status === "red" ? "#dc2626" : snapshot?.status === "yellow" ? "#eab308" : "#16a34a";
  wrapper.style.width = "38px";
  wrapper.style.height = "38px";
  wrapper.style.borderRadius = "999px";
  wrapper.style.display = "grid";
  wrapper.style.placeItems = "center";
  wrapper.style.background = color;
  wrapper.style.border = "3px solid white";
  wrapper.style.boxShadow = "0 10px 24px rgba(0,0,0,0.35)";
  wrapper.style.color = "white";
  wrapper.style.fontSize = "16px";
  wrapper.title = snapshot?.message || t("urride.areaMap.tTrafficUpdate");
  wrapper.textContent = "●";
  return wrapper;
}

function createSmartReportMarker(report) {
  const wrapper = document.createElement("button");
  const isDanger = ["critical", "high"].includes(report?.severity);
  const icon = {
    accident: "!",
    road_block: "X",
    flooding: "~",
    police_checkpoint: "P",
    traffic: "!",
    bad_road: "!",
    danger: "!",
    emergency: "!",
  }[report?.type || "traffic"] || "!";

  wrapper.type = "button";
  wrapper.style.width = "42px";
  wrapper.style.height = "42px";
  wrapper.style.borderRadius = "999px";
  wrapper.style.display = "grid";
  wrapper.style.placeItems = "center";
  wrapper.style.background = isDanger ? "#dc2626" : "#f97316";
  wrapper.style.border = "3px solid white";
  wrapper.style.boxShadow = "0 10px 24px rgba(0,0,0,0.35)";
  wrapper.style.color = "white";
  wrapper.style.fontSize = "17px";
  wrapper.style.fontWeight = "900";
  wrapper.style.cursor = "pointer";
  wrapper.title = report?.title || t("urride.areaMap.tRoadReport");
  wrapper.textContent = icon;
  return wrapper;
}

// Each vehicle's ring colour and name; the picture is the shared vehicle
// emoji (vehiclePictures.js), the same one the lists and Book a ride use.
function getLiveFleetMarkerConfig(operator) {
  const booked = Boolean(operator?.booked || String(operator?.status || "").toLowerCase() === "busy");
  const type = String(operator?.type || "bike").toLowerCase();
  const fallback = {
    label: i18nText("ui.literals.ke1991511907c"),
    bg: booked ? "#f97316" : "#0f172a",
  };

  const byType = {
    bike: {
      label: i18nText("ui.literals.k3a12a2c6c506"),
      bg: booked ? "#f97316" : "#16a34a",
    },
    keke: {
      label: "Tricycle",
      bg: booked ? "#f97316" : "#2563eb",
    },
    car: {
      label: "Taxi",
      bg: booked ? "#f97316" : "#0f172a",
    },
    van: {
      label: "Van",
      bg: booked ? "#f97316" : "#7c3aed",
    },
  };

  return { ...(byType[type] || fallback), booked };
}

// Same line as UrRide's lists (ROUGH_POSITION_METERS in liveDiscovery.js).
const ROUGH_OPERATOR_MARKER_METERS = 100;

function createLiveFleetOperatorMarker(operator) {
  const wrapper = document.createElement("div");
  wrapper.style.width = "78px";
  wrapper.style.height = "78px";
  wrapper.style.display = "grid";
  wrapper.style.placeItems = "center";
  wrapper.style.pointerEvents = "auto";
  wrapper.style.cursor = "pointer";

  const shell = document.createElement("div");
  shell.dataset.liveFleetShell = "true";
  shell.style.width = "48px";
  shell.style.height = "48px";
  shell.style.borderRadius = "999px";
  shell.style.display = "grid";
  shell.style.placeItems = "center";
  shell.style.background = "white";
  shell.style.border = "3px solid white";
  shell.style.boxShadow = "0 12px 26px rgba(15,23,42,0.38)";

  const icon = document.createElement("span");
  icon.dataset.liveFleetIcon = "true";
  icon.style.display = "grid";
  icon.style.placeItems = "center";
  icon.style.width = "30px";
  icon.style.height = "30px";
  icon.style.transformOrigin = "center";

  const liveDot = document.createElement("span");
  liveDot.dataset.liveFleetDot = "true";
  liveDot.style.position = "absolute";
  liveDot.style.right = "17px";
  liveDot.style.top = "13px";
  liveDot.style.width = "10px";
  liveDot.style.height = "10px";
  liveDot.style.borderRadius = "999px";
  liveDot.style.border = "2px solid white";

  const bookedBadge = document.createElement("span");
  bookedBadge.dataset.liveFleetBooked = "true";
  bookedBadge.style.position = "absolute";
  bookedBadge.style.left = "50%";
  bookedBadge.style.bottom = "2px";
  bookedBadge.style.transform = "translateX(-50%)";
  bookedBadge.style.borderRadius = "999px";
  bookedBadge.style.background = "#f97316";
  bookedBadge.style.color = "white";
  bookedBadge.style.fontSize = "9px";
  bookedBadge.style.fontWeight = "900";
  bookedBadge.style.letterSpacing = "0";
  bookedBadge.style.padding = "3px 7px";
  bookedBadge.style.boxShadow = "0 8px 18px rgba(15,23,42,0.28)";
  bookedBadge.style.whiteSpace = "nowrap";

  shell.appendChild(icon);
  wrapper.appendChild(shell);
  wrapper.appendChild(liveDot);
  wrapper.appendChild(bookedBadge);
  updateLiveFleetOperatorMarkerElement(wrapper, operator);
  return wrapper;
}

function updateLiveFleetOperatorMarkerElement(element, operator) {
  if (!element) return;

  const config = getLiveFleetMarkerConfig(operator);
  const shell = element.querySelector("[data-live-fleet-shell='true']");
  const icon = element.querySelector("[data-live-fleet-icon='true']");
  const liveDot = element.querySelector("[data-live-fleet-dot='true']");
  const bookedBadge = element.querySelector("[data-live-fleet-booked='true']");

  element.title = [operator?.name || t("urride.areaMap.tActiveOperator"), config.label, config.booked ? t("urride.areaMap.tBooked") : t("urride.areaMap.tAvailable")]
    .filter(Boolean)
    .join(" - ");

  // A rough position (no GPS indoors: a phone-network fix, often hundreds of
  // metres off) must not look like an exact spot: dashed, faded pin and
  // "≈ 300 m" on its badge.
  const roughMeters = Number(operator?.accuracyMeters) > ROUGH_OPERATOR_MARKER_METERS
    ? Math.round(Number(operator.accuracyMeters) / 10) * 10
    : 0;
  if (shell) {
    shell.style.border = `3px ${roughMeters ? "dashed" : "solid"} ${config.bg}`;
    shell.style.opacity = roughMeters ? "0.72" : "1";
  }

  // The picture stays upright (a side view turned upside down reads as a
  // crash) and is mirrored to face east or west the way the vehicle drives.
  if (icon) {
    const kind = vehicleKindFor({ type: operator?.type || "bike", serviceCategory: operator?.serviceCategory });
    if (icon.dataset.vehicleKind !== kind) {
      icon.innerHTML = vehicleEmojiHtml(kind, 28);
      icon.dataset.vehicleKind = kind;
    }
    const mirrored = mirrorForHeading(operator?.heading, icon.dataset.mirrored === "true");
    icon.dataset.mirrored = String(mirrored);
    icon.style.transform = mirrored ? "scaleX(-1)" : "none";
  }

  if (liveDot) {
    liveDot.style.background = config.booked ? "#fb923c" : "#22c55e";
    liveDot.style.boxShadow = config.booked
      ? "0 0 0 3px rgba(251,146,60,0.2)"
      : "0 0 0 3px rgba(34,197,94,0.2)";
  }

  // Every operator says whether it can take a trip: BOOKED or EMPTY.
  if (bookedBadge) {
    const state = config.booked ? t("urride.areaMap.markerBooked") : t("urride.areaMap.markerEmpty");
    bookedBadge.textContent = roughMeters ? `${state} · ≈${roughMeters} m` : state;
    bookedBadge.style.background = config.booked ? "#f97316" : "#16a34a";
    bookedBadge.style.display = "inline-flex";
  }
}

function toRadians(value) {
  return (value * Math.PI) / 180;
}

function distanceInMeters(pointA, pointB) {
  const earthRadius = 6371000;
  const lat1 = toRadians(pointA.lat);
  const lat2 = toRadians(pointB.lat);
  const deltaLat = toRadians(pointB.lat - pointA.lat);
  const deltaLng = toRadians(pointB.lng - pointA.lng);

  const a =
    Math.sin(deltaLat / 2) * Math.sin(deltaLat / 2) +
    Math.cos(lat1) *
      Math.cos(lat2) *
      Math.sin(deltaLng / 2) *
      Math.sin(deltaLng / 2);

  return earthRadius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function lerp(start, end, amount) {
  return start + (end - start) * amount;
}

function easeOutCubic(value) {
  return 1 - Math.pow(1 - value, 3);
}

function easeInOutSine(value) {
  return -(Math.cos(Math.PI * value) - 1) / 2;
}

// Constant velocity. Used for the live-tracking marker and its follow camera so
// that when one GPS fix's animation is cancelled and re-targeted by the next,
// speed stays continuous across the seam. Eased curves decelerate to a stop at
// every fix, which reads as the marker "jumping" once per second instead of
// gliding.
function linear(value) {
  return value;
}


function bearingBetweenPoints(from, to) {
  if (!from || !to) return 0;
  const startLat = toRadians(from.lat);
  const endLat = toRadians(to.lat);
  const deltaLng = toRadians(to.lng - from.lng);
  const y = Math.sin(deltaLng) * Math.cos(endLat);
  const x =
    Math.cos(startLat) * Math.sin(endLat) -
    Math.sin(startLat) * Math.cos(endLat) * Math.cos(deltaLng);

  return normalizeBearing((Math.atan2(y, x) * 180) / Math.PI) || 0;
}

function getNextRouteBearing(
  position,
  coordinates = [],
  segmentIndex = 0,
  lookAheadMeters = HEADING_SETTINGS.routeLookAheadMeters,
) {
  if (!position || coordinates.length < 2) return null;

  const safeIndex = Math.max(0, Math.min(segmentIndex, coordinates.length - 2));
  let travelled = 0;
  let target = normalizeRoutePoint(coordinates[safeIndex + 1]);

  // Walk the route forward until roughly `lookAheadMeters` of road has been
  // covered, so the camera points along the piece of road actually being
  // driven — the tangent through a bend, not the chord across it.
  for (let index = safeIndex; index < coordinates.length - 1; index += 1) {
    const from = normalizeRoutePoint(coordinates[index]);
    const to = normalizeRoutePoint(coordinates[index + 1]);
    if (!from || !to) continue;
    travelled += distanceInMeters(from, to);
    target = to;
    if (travelled >= lookAheadMeters) break;
  }

  // The road's own direction (from this segment's start to the look-ahead
  // point), not the direction from the traveller's dot: with the target only
  // ~38 m away, a dot jumping a few metres on rough GPS swung the map by tens
  // of degrees.
  const start = normalizeRoutePoint(coordinates[safeIndex]);
  if (start && target && distanceInMeters(start, target) >= 3) return bearingBetweenPoints(start, target);
  return target ? bearingBetweenPoints(position, target) : null;
}

function getSmartCameraCenter(position) {
  // The traveller stays at the viewport centre; the map (and the road ahead)
  // moves underneath. The look-ahead is still used for the camera *bearing*,
  // just not to offset the centre away from the marker.
  return position || null;
}

function getTrafficLevel(route, routeStatusKey) {
  if (!route?.distanceMeters || !route?.durationSeconds) {
    return { label: t("urride.areaMap.tlChecking"), detail: t("urride.areaMap.tlCheckingDetail"), className: "bg-slate-100 text-slate-600" };
  }

  const speedKmh = (route.distanceMeters / Math.max(route.durationSeconds, 1)) * 3.6;
  const hour = new Date().getHours();
  const isPeakTime = (hour >= 7 && hour <= 10) || (hour >= 16 && hour <= 20);

  if (routeStatusKey === "wrong") {
    return { label: t("urride.areaMap.tlRiskHigh"), detail: t("urride.areaMap.tlRiskHighDetail"), className: "bg-red-100 text-red-700" };
  }

  // Real traffic on this route beats guessing from the hour and the speed.
  const measuredTraffic = trafficOnRoute(route);
  const looksSlow = measuredTraffic ? measuredTraffic === "slow" : speedKmh < 13 || isPeakTime;
  if (routeStatusKey === "warning" || looksSlow) {
    return { label: t("urride.areaMap.tlSlow"), detail: t("urride.areaMap.tlSlowDetail"), className: "bg-yellow-100 text-yellow-700" };
  }

  return { label: t("urride.areaMap.tlNormal"), detail: t("urride.areaMap.tlNormalDetail"), className: "bg-green-100 text-green-700" };
}

function getLiveTrafficInsight(trafficSnapshots = [], route, routeStatusKey) {
  const activeSnapshots = trafficSnapshots.filter((snapshot) => snapshot?.status && snapshot.status !== "green");
  const redSnapshot = activeSnapshots.find((snapshot) => snapshot.status === "red");
  const yellowSnapshot = activeSnapshots.find((snapshot) => snapshot.status === "yellow");

  if (redSnapshot) {
    return {
      label: t("urride.areaMap.ltDanger"),
      detail: redSnapshot.message || redSnapshot.roadName || t("urride.areaMap.ltDangerDetail"),
      className: "bg-red-100 text-red-700",
    };
  }

  if (yellowSnapshot) {
    return {
      label: t("urride.areaMap.ltCaution"),
      detail: yellowSnapshot.message || yellowSnapshot.roadName || t("urride.areaMap.ltCautionDetail"),
      className: "bg-yellow-100 text-yellow-700",
    };
  }

  return getTrafficLevel(route, routeStatusKey);
}

function LegacyWeatherMessage(currentWeather) {
  if (!currentWeather) {
    return { label: i18nText("ui.literals.ka9ca9bc45ff5"), detail: i18nText("ui.literals.kec9c9e54e919"), className: "bg-slate-100 text-slate-600" };
  }

  const code = Number(currentWeather.weather_code ?? currentWeather.weathercode ?? 0);
  const temperature = Math.round(currentWeather.temperature_2m ?? currentWeather.temperature ?? 0);
  const wind = Math.round(currentWeather.wind_speed_10m ?? currentWeather.windspeed ?? 0);
  const isRain = [51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99].includes(code);
  const isFog = [45, 48].includes(code);

  if (isRain) {
    return { label: i18nText("ui.literals.k70777836253d", { value0: temperature }), detail: i18nText("ui.literals.k0cca300c1dc1", { value0: wind }), className: "bg-blue-100 text-blue-700" };
  }

  if (isFog) {
    return { label: i18nText("ui.literals.k952da1b8c612", { value0: temperature }), detail: i18nText("ui.literals.kc39c99da1caa", { value0: wind }), className: "bg-yellow-100 text-yellow-700" };
  }

  return { label: i18nText("ui.literals.kbb29b730f2fc", { value0: temperature }), detail: i18nText("ui.literals.k3b16e375b09e", { value0: wind }), className: "bg-sky-100 text-sky-700" };
}

function getSmartWeatherMessage(currentWeather) {
  if (!currentWeather) {
    return {
      label: t("urride.areaMap.wChecking"),
      detail: t("urride.areaMap.wCheckingDetail"),
      className: "bg-slate-100 text-slate-600",
      relevant: false,
    };
  }

  const code = Number(currentWeather.weather_code ?? currentWeather.weathercode ?? 0);
  const temperature = Math.round(
    currentWeather.temperatureC ??
      currentWeather.temperature_c ??
      currentWeather.temperature_2m ??
      currentWeather.temperature ??
      0,
  );
  const windMps = Number(currentWeather.windSpeedMps ?? currentWeather.wind_speed_mps ?? 0);
  const wind = Math.round(currentWeather.wind_speed_10m ?? currentWeather.windspeed ?? windMps * 3.6);
  const rainMm = Number(currentWeather.rain1hMm ?? currentWeather.rain_1h_mm ?? 0);
  const visibility = Number(currentWeather.visibilityMeters ?? currentWeather.visibility_meters ?? 0);
  const riskLevel = String(currentWeather.riskLevel ?? currentWeather.risk_level ?? "normal").toLowerCase();
  const message = currentWeather.message || currentWeather.description || "";
  const isRain = [51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99].includes(code);
  const isFog = [45, 48].includes(code);
  const hasRainRisk = isRain || rainMm > 0.4 || ["risky", "danger"].includes(riskLevel);
  const hasVisibilityRisk = isFog || (visibility > 0 && visibility < 2500);

  if (riskLevel === "danger") {
    return {
      label: t("urride.areaMap.wDanger", { temp: temperature }),
      detail: message || t("urride.areaMap.wDangerDetail"),
      className: "bg-red-100 text-red-700",
      relevant: true,
    };
  }

  if (hasRainRisk) {
    return {
      label: t("urride.areaMap.wRain", { temp: temperature }),
      detail: message || t("urride.areaMap.wRainDetail", { wind }),
      className: "bg-blue-100 text-blue-700",
      relevant: true,
    };
  }

  if (hasVisibilityRisk || riskLevel === "caution") {
    return {
      label: t("urride.areaMap.wVisibility", { temp: temperature }),
      detail: message || t("urride.areaMap.wVisibilityDetail", { wind }),
      className: "bg-yellow-100 text-yellow-700",
      relevant: true,
    };
  }

  return {
    label: t("urride.areaMap.wClear", { temp: temperature }),
    detail: message || t("urride.areaMap.wClearDetail", { wind }),
    className: "bg-sky-100 text-sky-700",
    relevant: false,
  };
}

function normalizeRoutePoint(coord) {
  return { lng: coord[0], lat: coord[1] };
}

function projectToMeters(point, origin) {
  const metersPerDegreeLat = 111320;
  const metersPerDegreeLng = 111320 * Math.cos(toRadians(origin.lat));

  return {
    x: (point.lng - origin.lng) * metersPerDegreeLng,
    y: (point.lat - origin.lat) * metersPerDegreeLat,
  };
}

function distanceToRouteSegment(position, startCoord, endCoord) {
  const start = normalizeRoutePoint(startCoord);
  const end = normalizeRoutePoint(endCoord);
  const origin = position;

  const p = projectToMeters(position, origin);
  const a = projectToMeters(start, origin);
  const b = projectToMeters(end, origin);

  const segmentX = b.x - a.x;
  const segmentY = b.y - a.y;
  const segmentLengthSquared = segmentX * segmentX + segmentY * segmentY;

  if (!segmentLengthSquared) return distanceInMeters(position, start);

  const projection = ((p.x - a.x) * segmentX + (p.y - a.y) * segmentY) / segmentLengthSquared;
  const clampedProjection = Math.max(0, Math.min(1, projection));

  const nearest = {
    x: a.x + clampedProjection * segmentX,
    y: a.y + clampedProjection * segmentY,
  };

  const deltaX = p.x - nearest.x;
  const deltaY = p.y - nearest.y;

  return Math.sqrt(deltaX * deltaX + deltaY * deltaY);
}

function getNearestRouteInfo(position, coordinates = []) {
  if (!position || coordinates.length < 2) {
    return { distance: Infinity, segmentIndex: 0 };
  }

  let nearestDistance = Infinity;
  let nearestSegmentIndex = 0;

  for (let index = 0; index < coordinates.length - 1; index += 1) {
    const distance = distanceToRouteSegment(position, coordinates[index], coordinates[index + 1]);

    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearestSegmentIndex = index;
    }
  }

  return { distance: nearestDistance, segmentIndex: nearestSegmentIndex };
}

function getSignalStatus(signal) {
  const status = String(signal?.status || "").toLowerCase();
  const severity = String(signal?.severity || "").toLowerCase();

  if (status === "red" || ["critical", "high", "danger", "red"].includes(severity)) return "red";
  if (status === "yellow" || ["medium", "moderate", "warning", "yellow"].includes(severity)) return "yellow";
  return "green";
}

function getTrafficSignalPoint(signal) {
  const lat = Number(signal?.lat);
  const lng = Number(signal?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

function getAffectedRouteGeometry(coordinates = [], segmentIndex = 0) {
  if (coordinates.length < 2) return null;
  const start = Math.max(0, segmentIndex - TRAFFIC_AHEAD_SETTINGS.affectedSegmentsBefore);
  const end = Math.min(coordinates.length - 1, segmentIndex + TRAFFIC_AHEAD_SETTINGS.affectedSegmentsAfter);
  const slice = coordinates.slice(start, end + 1);
  if (slice.length < 2) return null;

  return {
    type: "LineString",
    coordinates: slice,
  };
}

function detectTrafficAhead({
  position,
  routeCoordinates = [],
  currentSegmentIndex = 0,
  reports = [],
  trafficSnapshots = [],
  traveledMeters = 0,
}) {
  if (!position || routeCoordinates.length < 2) return null;

  const signals = [
    ...trafficSnapshots.map((snapshot) => ({
      ...snapshot,
      signalKind: "traffic",
      status: getSignalStatus(snapshot),
      label: snapshot.message || snapshot.roadName || snapshot.areaName || t("urride.areaMap.taSnapshotFallback"),
    })),
    ...reports.map((report) => ({
      ...report,
      signalKind: "report",
      status: getSignalStatus(report),
      label: report.title || report.description || t("urride.areaMap.taReportFallback"),
    })),
  ];

  const candidates = signals
    .map((signal) => {
      const point = getTrafficSignalPoint(signal);
      const status = getSignalStatus(signal);
      if (!point || !["yellow", "red"].includes(status)) return null;

      // A person's report (useRoadReports.js) knows its side of the road.
      if (signal.roadReport) {
        const place = reportOnRoute(signal.roadReport, routeCoordinates, traveledMeters);
        return place ? {
          id: signal.id,
          status,
          label: signal.label,
          detail: signal.label,
          roadName: t("urride.areaMap.taRoadFallback"),
          distanceMeters: place.aheadMeters,
          routeDistanceMeters: 0,
          segmentIndex: place.segment,
          geometry: place.geometry,
          point,
          source: "report",
          roadReport: signal.roadReport,
        } : null;
      }

      const nearest = getNearestRouteInfo(point, routeCoordinates);
      const routeDistanceLimit = Math.min(
        TRAFFIC_AHEAD_SETTINGS.routeDistanceMeters,
        Math.max(80, Number(signal.radiusMeters || 120)),
      );

      if (nearest.distance > routeDistanceLimit) return null;
      if (nearest.segmentIndex + 1 < currentSegmentIndex) return null;

      const userDistance = distanceInMeters(position, point);
      if (userDistance < TRAFFIC_AHEAD_SETTINGS.minUserDistanceMeters && nearest.segmentIndex <= currentSegmentIndex) {
        return null;
      }

      return {
        id: signal.id,
        status,
        label: t("urride.areaMap.taLabel"),
        detail: signal.label || signal.message || signal.description || t("urride.areaMap.taDetailFallback"),
        roadName: signal.roadName || signal.areaName || t("urride.areaMap.taRoadFallback"),
        distanceMeters: userDistance,
        routeDistanceMeters: nearest.distance,
        segmentIndex: nearest.segmentIndex,
        geometry: getAffectedRouteGeometry(routeCoordinates, nearest.segmentIndex),
        point,
        source: signal.signalKind || signal.source || "live",
      };
    })
    .filter(Boolean)
    .sort((a, b) => {
      const severityDelta = (b.status === "red" ? 2 : 1) - (a.status === "red" ? 2 : 1);
      if (severityDelta) return severityDelta;
      return a.segmentIndex - b.segmentIndex || a.distanceMeters - b.distanceMeters;
    });

  return candidates[0] || null;
}

function getRouteStatus(distanceFromRoute, isMovingBackward) {
  if (isMovingBackward) return "wrong";
  if (distanceFromRoute <= GPS_SETTINGS.correctRouteMeters) return "correct";
  if (distanceFromRoute <= GPS_SETTINGS.warningRouteMeters) return "warning";
  return "wrong";
}

function setRouteLineColor(map, color) {
  if (isMapGone(map) || !map.style) return;
  try {
    if (map.getLayer("route-line-glow")) {
      map.setPaintProperty("route-line-glow", "line-color", color);
    }

    if (map.getLayer("route-line")) {
      map.setPaintProperty("route-line", "line-color", color);
    }
  } catch (error) {
    console.warn("[KunThai] Route colour skipped", error);
  }
}

function getAccuracyWeight(accuracy) {
  if (!accuracy) return 0.36;
  if (accuracy <= 15) return 0.58;
  if (accuracy <= 30) return 0.46;
  if (accuracy <= 60) return 0.32;
  if (accuracy <= 100) return 0.22;
  return 0.14;
}

function clampPositionToward(previousPosition, nextPosition, maxMeters) {
  const distance = distanceInMeters(previousPosition, nextPosition);

  if (!distance || distance <= maxMeters) return nextPosition;

  const ratio = maxMeters / distance;

  return {
    ...nextPosition,
    lat: lerp(previousPosition.lat, nextPosition.lat, ratio),
    lng: lerp(previousPosition.lng, nextPosition.lng, ratio),
  };
}

function getSmoothedPosition(previousPosition, nextPosition, elapsedMs = 1000) {
  if (!previousPosition) return nextPosition;

  const distance = distanceInMeters(previousPosition, nextPosition);

  if (distance <= GPS_SETTINGS.ignoreTinyMoveMeters) return previousPosition;

  const elapsedSeconds = Math.max(elapsedMs / 1000, 0.2);
  const accuracy = Number(nextPosition.accuracy || 0);
  const maxTrustedMove = Math.max(16, elapsedSeconds * 24 + accuracy * 0.55);
  const stableTarget = clampPositionToward(previousPosition, nextPosition, maxTrustedMove);
  const stableDistance = distanceInMeters(previousPosition, stableTarget);
  const accuracyWeight = getAccuracyWeight(accuracy);
  const timeWeight = 1 - Math.exp(-elapsedMs / 420);
  const movementWeight = stableDistance > 45 ? 0.92 : stableDistance > 18 ? 0.84 : stableDistance > 5 ? 0.72 : accuracyWeight + 0.22;
  const smoothingPower = Math.min(0.94, Math.max(0.48, Math.max(timeWeight, movementWeight)));

  return {
    ...nextPosition,
    lat: lerp(previousPosition.lat, stableTarget.lat, smoothingPower),
    lng: lerp(previousPosition.lng, stableTarget.lng, smoothingPower),
  };
}

function requestHighAccuracyRescuePosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("Location is not available on this device."));
      return;
    }

    let bestPosition = null;
    let settled = false;
    let watchId = null;
    let timeoutId = null;
    const finish = (position, error = null) => {
      if (settled) return;
      settled = true;
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      if (position) resolve(position);
      else reject(error || new Error("Unable to confirm your current location."));
    };

    timeoutId = window.setTimeout(() => finish(bestPosition), 7000);
    watchId = navigator.geolocation.watchPosition(
      (position) => {
        const accuracy = Number(position.coords.accuracy || Infinity);
        if (!bestPosition || accuracy < Number(bestPosition.coords.accuracy || Infinity)) bestPosition = position;
        if (accuracy <= 25) finish(position);
      },
      (error) => finish(bestPosition, error),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 6500 },
    );
  });
}

function getMarkerPosition(marker, fallback) {
  const lngLat = marker?.getLngLat?.();

  if (!lngLat) return fallback || null;

  return {
    lat: lngLat.lat,
    lng: lngLat.lng,
  };
}

// A removed map has no style: getSource/getLayer/addLayer throw on it, and its
// queued work must be dropped rather than run.
function isMapGone(map) {
  return !map || Boolean(map._removed || map.__ktRemoved);
}

function isMapStyleReady(map) {
  if (isMapGone(map)) return false;
  try {
    return Boolean(map.isStyleLoaded());
  } catch {
    return false;
  }
}

// Camera moves (flyTo/easeTo/fitBounds/jumpTo) throw on a target MapLibre
// cannot place; a bad target must never take the screen down.
function safeMapCall(map, method, ...args) {
  if (isMapGone(map) || typeof map[method] !== "function") return false;
  try {
    map[method](...args);
    return true;
  } catch (error) {
    console.warn(`[KunThai] Map ${method} skipped`, error);
    return false;
  }
}

function safeFitBounds(map, bounds, options) {
  const box = toMapBounds(bounds);
  if (!box) return false;
  return safeMapCall(map, "fitBounds", box, options);
}

function waitForMapStyle(map) {
  // A removed map never becomes ready; callers are cancelled by then.
  if (isMapGone(map)) return new Promise(() => {});
  if (isMapStyleReady(map)) return Promise.resolve();

  // "load" fires once per map; after a style swap (MapTiler -> OSM fallback)
  // only "styledata"/"idle" follow, so listen for those as well.
  return new Promise((resolve) => {
    const done = () => {
      if (!isMapStyleReady(map)) return;
      map.off("load", done);
      map.off("styledata", done);
      map.off("idle", done);
      resolve();
    };
    map.on("load", done);
    map.on("styledata", done);
    map.on("idle", done);
  });
}

// Sources and layers can only change once the style has loaded. Opening the
// area view right after launch (or during a style swap) used to call
// addSource/addLayer too early, which throws and took down the whole app.
// Returns true when the change was queued; the newest change per group wins.
function deferUntilStyleReady(map, group, apply) {
  // A removed map is skipped outright: there is nothing left to draw on.
  if (isMapGone(map)) return true;
  if (isMapStyleReady(map)) return false;
  if (!map.__ktStylePending) map.__ktStylePending = new Map();
  map.__ktStylePending.set(group, apply);
  if (!map.__ktStyleFlushBound) {
    map.__ktStyleFlushBound = true;
    const flush = () => {
      if (!map.__ktStylePending?.size || !isMapStyleReady(map)) return;
      const pending = map.__ktStylePending;
      map.__ktStylePending = new Map();
      pending.forEach((run) => {
        try {
          run();
        } catch (error) {
          console.warn("[KunThai] Map layer update skipped", error);
        }
      });
    };
    map.on("styledata", flush);
    map.on("idle", flush);
    map.on("load", flush);
  }
  return true;
}

function clearRouteLayers(map) {
  if (!map) return;
  if (map && deferUntilStyleReady(map, "route", () => clearRouteLayers(map))) return;
  stopRouteReveal(map);
  stopTrafficFlight(map);
  upsertCongestionLayer(map, null);
  setTrafficTag(map);

  removeLiveCase(map);
  if (map.getLayer("route-line")) map.removeLayer("route-line");
  if (map.getLayer("route-line-glow")) map.removeLayer("route-line-glow");
  if (map.getSource("route")) map.removeSource("route");
}

function clearMeasurementPreviewLayer(map) {
  if (map && deferUntilStyleReady(map, "measurement", () => clearMeasurementPreviewLayer(map))) return;
  if (!map) return;

  try {
    if (map.getLayer("measurement-preview-line")) map.removeLayer("measurement-preview-line");
    if (map.getLayer("measurement-preview-glow")) map.removeLayer("measurement-preview-glow");
    if (map.getSource("measurement-preview")) map.removeSource("measurement-preview");
  } catch {
    // The map style can already be gone during teardown.
  }
}

function upsertMeasurementPreviewLayer(map, coordinates) {
  if (map && deferUntilStyleReady(map, "measurement", () => upsertMeasurementPreviewLayer(map, coordinates))) return;
  if (!map || !Array.isArray(coordinates) || coordinates.length < 2) return;

  const data = {
    type: "Feature",
    geometry: {
      type: "LineString",
      coordinates,
    },
  };

  if (map.getSource("measurement-preview")) {
    map.getSource("measurement-preview").setData(data);
    return;
  }

  map.addSource("measurement-preview", {
    type: "geojson",
    data,
  });

  map.addLayer({
    id: "measurement-preview-glow",
    type: "line",
    source: "measurement-preview",
    layout: {
      "line-join": "round",
      "line-cap": "round",
    },
    paint: {
      "line-color": "#16a34a",
      "line-width": 18,
      "line-opacity": 0.22,
    },
  });

  map.addLayer({
    id: "measurement-preview-line",
    type: "line",
    source: "measurement-preview",
    layout: {
      "line-join": "round",
      "line-cap": "round",
    },
    paint: {
      "line-color": "#16a34a",
      "line-width": 6,
      "line-opacity": 0.94,
    },
  });
}

// The traffic on a live route, painted over its line: slow, heavy, not known.
// Null clears it.
function upsertCongestionLayer(map, route) {
  if (!map) return;
  if (deferUntilStyleReady(map, "congestion", () => upsertCongestionLayer(map, route))) return;
  const data = trafficFeatures(route);
  setLiveCase(map, hasLiveTraffic(route));
  if (map.getSource("route-congestion")) {
    map.getSource("route-congestion").setData(data);
    return;
  }
  if (!data.features.length) return;
  map.addSource("route-congestion", { type: "geojson", data });
  map.addLayer({
    id: "route-congestion-line",
    type: "line",
    source: "route-congestion",
    layout: { "line-join": "round", "line-cap": "round" },
    paint: {
      "line-color": ["match", ["get", "level"], "heavy", TRAFFIC_COLORS.heavy, "slow", TRAFFIC_COLORS.slow, TRAFFIC_COLORS.unknown],
      "line-width": 7,
    },
  }, map.getLayer("route-traffic-ahead-glow") ? "route-traffic-ahead-glow" : undefined);
}

// `hidden`: the line goes on the map unseen, for routeReveal.js to uncover.
function upsertRouteLayers(map, geometry, color = ROUTE_STATUS.correct.color, { hidden = false } = {}) {
  if (!map || !geometry) return;
  if (map && deferUntilStyleReady(map, "route", () => upsertRouteLayers(map, geometry, color, { hidden }))) return;
  stopRouteReveal(map);
  stopTrafficFlight(map);
  // The old line's traffic goes with it; the caller paints the new one.
  upsertCongestionLayer(map, null);

  const data = {
    type: "Feature",
    geometry,
  };

  if (map.getSource("route")) {
    map.getSource("route").setData(data);
    setRouteLineColor(map, color);
    setRouteLineShown(map, hidden ? 0 : 1);
    return;
  }

  map.addSource("route", {
    type: "geojson",
    data,
    // Lets the line be uncovered along its length (line-gradient).
    lineMetrics: true,
  });
  // A report or traffic can be on the map before the road: it stays on top.
  const above = ["route-congestion-line", "route-traffic-ahead-glow"].find((id) => map.getLayer(id));

  map.addLayer({
    id: "route-line-glow",
    type: "line",
    source: "route",
    layout: {
      "line-join": "round",
      "line-cap": "round",
    },
    paint: {
      "line-color": color,
      "line-width": 15,
      "line-opacity": 0.22,
    },
  }, above);

  map.addLayer({
    id: "route-line",
    type: "line",
    source: "route",
    layout: {
      "line-join": "round",
      "line-cap": "round",
    },
    paint: {
      "line-color": color,
      "line-width": 7,
      "line-opacity": 0.95,
    },
  }, above);
  if (hidden) setRouteLineShown(map, 0);
}

function buildTrafficOverlayGeoJson(trafficSnapshots = []) {
  return {
    type: "FeatureCollection",
    features: trafficSnapshots
      .filter((snapshot) => toMapPoint(snapshot) && snapshot.status !== "green")
      .map((snapshot) => ({
        type: "Feature",
        properties: {
          id: snapshot.id,
          status: snapshot.status,
          message: snapshot.message || "",
          pixelRadius: Math.max(26, Math.min(86, Number(snapshot.radiusMeters || 500) / 10)),
        },
        geometry: {
          type: "Point",
          coordinates: toLngLatArray(snapshot),
        },
      })),
  };
}

function upsertTrafficOverlayLayers(map, trafficSnapshots = []) {
  if (map && deferUntilStyleReady(map, "traffic", () => upsertTrafficOverlayLayers(map, trafficSnapshots))) return;
  if (!map) return;

  const data = buildTrafficOverlayGeoJson(trafficSnapshots);

  if (map.getSource("traffic-zones")) {
    map.getSource("traffic-zones").setData(data);
    return;
  }

  map.addSource("traffic-zones", {
    type: "geojson",
    data,
  });

  map.addLayer({
    id: "traffic-zone-fill",
    type: "circle",
    source: "traffic-zones",
    paint: {
      "circle-radius": ["get", "pixelRadius"],
      "circle-color": [
        "match",
        ["get", "status"],
        "red",
        "#dc2626",
        "yellow",
        "#eab308",
        "#16a34a",
      ],
      "circle-opacity": 0.12,
    },
  });

  map.addLayer({
    id: "traffic-zone-ring",
    type: "circle",
    source: "traffic-zones",
    paint: {
      "circle-radius": ["get", "pixelRadius"],
      "circle-color": "rgba(255,255,255,0)",
      "circle-stroke-width": 2,
      "circle-stroke-color": [
        "match",
        ["get", "status"],
        "red",
        "#dc2626",
        "yellow",
        "#eab308",
        "#16a34a",
      ],
      "circle-stroke-opacity": 0.28,
    },
  });
}

function clearTrafficOverlayLayers(map) {
  if (map && deferUntilStyleReady(map, "traffic", () => clearTrafficOverlayLayers(map))) return;
  if (!map) return;
  if (map.getLayer("traffic-zone-ring")) map.removeLayer("traffic-zone-ring");
  if (map.getLayer("traffic-zone-fill")) map.removeLayer("traffic-zone-fill");
  if (map.getSource("traffic-zones")) map.removeSource("traffic-zones");
}

function upsertTrafficAheadRouteLayer(map, geometry, status = "yellow") {
  if (map && deferUntilStyleReady(map, "trafficAhead", () => upsertTrafficAheadRouteLayer(map, geometry, status))) return;
  if (!map) return;

  const data = {
    type: "Feature",
    geometry: geometry || {
      type: "LineString",
      coordinates: [],
    },
  };
  const color = status === "red" ? "#dc2626" : "#eab308";

  if (map.getSource("route-traffic-ahead")) {
    map.getSource("route-traffic-ahead").setData(data);
    if (map.getLayer("route-traffic-ahead-line")) {
      map.setPaintProperty("route-traffic-ahead-line", "line-color", color);
    }
    if (map.getLayer("route-traffic-ahead-glow")) {
      map.setPaintProperty("route-traffic-ahead-glow", "line-color", color);
    }
    return;
  }

  map.addSource("route-traffic-ahead", {
    type: "geojson",
    data,
  });

  map.addLayer({
    id: "route-traffic-ahead-glow",
    type: "line",
    source: "route-traffic-ahead",
    layout: {
      "line-join": "round",
      "line-cap": "round",
    },
    paint: {
      "line-color": color,
      "line-width": 20,
      "line-opacity": 0.22,
    },
  });

  map.addLayer({
    id: "route-traffic-ahead-line",
    type: "line",
    source: "route-traffic-ahead",
    layout: {
      "line-join": "round",
      "line-cap": "round",
    },
    paint: {
      "line-color": color,
      "line-width": 8,
      "line-opacity": 0.94,
      "line-dasharray": [1.4, 1.2],
    },
  });
}

function clearTrafficAheadRouteLayer(map) {
  if (map && deferUntilStyleReady(map, "trafficAhead", () => clearTrafficAheadRouteLayer(map))) return;
  if (!map) return;
  if (map.getLayer("route-traffic-ahead-line")) map.removeLayer("route-traffic-ahead-line");
  if (map.getLayer("route-traffic-ahead-glow")) map.removeLayer("route-traffic-ahead-glow");
  if (map.getSource("route-traffic-ahead")) map.removeSource("route-traffic-ahead");
}

// Another road on offer: a solid blue line with a white edge, under the current
// route, so only the part that really differs is seen.
const ALTERNATIVE_ROUTE_LAYERS = [
  { id: "route-alternative-edge", color: "#ffffff", width: 10 },
  { id: "route-alternative-line", color: "#2563eb", width: 6 },
];

function upsertAlternativeRouteLayer(map, geometry) {
  if (map && deferUntilStyleReady(map, "alternative", () => upsertAlternativeRouteLayer(map, geometry))) return;
  if (!map || !geometry) return;

  const data = {
    type: "Feature",
    geometry,
  };

  if (map.getSource("route-alternative")) {
    map.getSource("route-alternative").setData(data);
    return;
  }

  map.addSource("route-alternative", {
    type: "geojson",
    data,
  });

  const below = map.getLayer("route-line-glow") ? "route-line-glow" : undefined;
  ALTERNATIVE_ROUTE_LAYERS.forEach(({ id, color, width }) => map.addLayer({
    id,
    type: "line",
    source: "route-alternative",
    layout: {
      "line-join": "round",
      "line-cap": "round",
    },
    paint: {
      "line-color": color,
      "line-width": width,
      "line-opacity": 0.95,
    },
  }, below));
}

function clearAlternativeRouteLayer(map) {
  if (map && deferUntilStyleReady(map, "alternative", () => clearAlternativeRouteLayer(map))) return;
  if (!map) return;
  ALTERNATIVE_ROUTE_LAYERS.forEach(({ id }) => {
    if (map.getLayer(id)) map.removeLayer(id);
  });
  if (map.getSource("route-alternative")) map.removeSource("route-alternative");
}

// "About 4 min longer", told simply; under a minute is the same time.
function otherRouteTimeLabel(extraSeconds) {
  const time = formatDuration(Math.abs(extraSeconds));
  if (Math.abs(extraSeconds) < 60) return t("anotherRoute.same");
  return extraSeconds > 0 ? t("anotherRoute.longer", { time }) : t("anotherRoute.shorter", { time });
}

function removeMarkerById(markers, id) {
  if (id == null || !markers?.has(id)) return;
  markers.get(id)?.remove();
  markers.delete(id);
}

const NO_ITEMS = [];

function listOrEmpty(value) {
  return Array.isArray(value) ? value : NO_ITEMS;
}

// Glides the marker along a path (the route's own corners) at constant speed,
// so on a bend it follows the road instead of cutting across it.
function animateMarkerAlongPath(marker, path, duration = 280, onFrame) {
  if (!marker || !Array.isArray(path) || !path.length) return null;
  const startedAt = performance.now();
  let frameId = null;

  function step(now) {
    frameId = null;
    const progress = Math.min((now - startedAt) / duration, 1);
    const renderedPosition = pointAlongPath(path, progress);
    if (!renderedPosition) return;
    try {
      marker.setLngLat([renderedPosition.lng, renderedPosition.lat]);
      onFrame?.(renderedPosition);
    } catch (error) {
      console.warn("[KunThai] Marker animation stopped", error);
      return;
    }
    if (progress < 1) frameId = requestAnimationFrame(step);
  }

  frameId = requestAnimationFrame(step);
  return () => {
    if (frameId) cancelAnimationFrame(frameId);
  };
}

function animateMarkerTo(marker, fromPosition, toPosition, duration = 280, onFrame, easing = easeOutCubic) {
  if (!marker || !toMapPoint(toPosition)) return null;
  // An unplaceable start (a marker that was never positioned) jumps straight
  // to the target instead of interpolating through NaN.
  const from = toMapPoint(fromPosition) || toMapPoint(toPosition);
  const to = toMapPoint(toPosition);

  const startedAt = performance.now();
  let frameId = null;

  function step(now) {
    frameId = null;
    const progress = Math.min((now - startedAt) / duration, 1);
    const easedProgress = easing(progress);

    const nextLng = lerp(from.lng, to.lng, easedProgress);
    const nextLat = lerp(from.lat, to.lat, easedProgress);
    const renderedPosition = { lng: nextLng, lat: nextLat };

    try {
      marker.setLngLat([renderedPosition.lng, renderedPosition.lat]);
      onFrame?.(renderedPosition);
    } catch (error) {
      console.warn("[KunThai] Marker animation stopped", error);
      return;
    }

    if (progress < 1) frameId = requestAnimationFrame(step);
  }

  frameId = requestAnimationFrame(step);

  return () => {
    if (frameId) cancelAnimationFrame(frameId);
  };
}

export default function NearbyAreaMap({
  active = true,
  children,
  onLocationResolved,
  onMapReady,
  selectedLocation,
  routePlan = null,
  focusMode = false,
  operatorLocations: operatorLocationsProp,
  nearbyMapLocations: nearbyMapLocationsProp,
  reportLocations: reportLocationsProp,
  trafficSnapshots: trafficSnapshotsProp,
  weatherCache = null,
  onMapLocationSelect,
  onReportSelect,
  onOperatorSelect,
  onMapInteractionStart,
  onMapInteractionEnd,
  recenterSignal = 0,
  measurementPreview = null,
  viewTarget = null,
  pinSelectionActive = false,
  // { key, bounds: [[w, s], [e, n]], duration, options }: show this area (the
  // place buttons) and stop following the traveller until they move or tap
  // locate. `options` go to MapLibre's fitBounds.
  focusBoundsRequest = null,
  // Live routing (useLiveRouting.js), and who to tell when this trip is longer
  // than the distance left.
  liveRouting = null,
  onLiveNeedsMore,
  // People's road reports (useRoadReports.js): the pins, a tap on one, every
  // good position, and whether their own card is where messages would be.
  roadReports: roadReportsProp,
  onRoadReportSelect,
  onRoadPosition,
  messagesHidden = false,
}) {
  useI18n();
  // Cached or half-loaded data can arrive as null instead of a list.
  const operatorLocations = listOrEmpty(operatorLocationsProp);
  const nearbyMapLocations = listOrEmpty(nearbyMapLocationsProp);
  const reportLocations = listOrEmpty(reportLocationsProp);
  const trafficSnapshots = listOrEmpty(trafficSnapshotsProp);
  const roadReports = listOrEmpty(roadReportsProp);
  const initialAreaCacheRef = useRef(readPlaceableAreaCache());
  const initialCachedPosition = initialAreaCacheRef.current.position || DEFAULT_CENTER;
  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const userMarkerRef = useRef(null);
  const pickupMarkerRef = useRef(null);
  const destinationMarkerRef = useRef(null);
  const measurementStartMarkerRef = useRef(null);
  const measurementEndMarkerRef = useRef(null);
  const measurementLabelMarkerRef = useRef(null);
  const watchIdRef = useRef(null);
  const routeCoordinatesRef = useRef([]);
  const smoothedPositionRef = useRef(initialCachedPosition);
  const markerRenderedPositionRef = useRef(initialCachedPosition);
  // True while the icon was last sent ahead of its fix (motionLeadMeters), so
  // the first fix after stopping still brings it back onto the real spot.
  const markerLedRef = useRef(false);
  const markerAnimationCancelRef = useRef(null);
  const lastRouteSegmentIndexRef = useRef(0);
  const operatorMarkersRef = useRef(new Map());
  const operatorAnimationCancelRef = useRef(new Map());
  const areaLocationMarkersRef = useRef(new Map());
  const reportMarkersRef = useRef(new Map());
  const trafficMarkersRef = useRef(new Map());
  const trafficSnapshotsRef = useRef([]);
  const reportLocationsRef = useRef([]);
  const trafficAheadRef = useRef(null);
  const trafficAheadCheckAtRef = useRef(0);
  const routeStatusRef = useRef("correct");
  const routeInfoRef = useRef(null);
  const routeStartOverrideRef = useRef(null);
  const originalRouteRef = useRef(null);
  const alternativeRouteRef = useRef(null);
  const alternativeRouteRequestRef = useRef(0);
  // Every other road offered for this route: pressing again looks further.
  const offeredRoutesRef = useRef([]);
  const showOtherRouteUntilRef = useRef(0);
  const otherRouteCardRef = useRef(null);
  const rerouteTimerRef = useRef(null);
  const lastRerouteAtRef = useRef(0);
  // Live route updates: when and where the drawn route was last worked out,
  // the distance left, and the trip's top speed (a vehicle or a walker).
  const liveRouteFetchRef = useRef({ at: 0, position: null });
  const remainingMetersRef = useRef(0);
  // KunThai's own traffic: when it was last looked up and what came, and the
  // reports already said on this trip.
  const ownLookedAtRef = useRef(0);
  const ownAnswerRef = useRef(null);
  const refreshOwnTrafficRef = useRef(null);
  const roadSignalsRef = useRef([]);
  const routeAnnouncedRef = useRef(false);
  const saidReportsRef = useRef(new Set());
  const topSpeedRef = useRef(0);
  const refreshLiveRouteRef = useRef(null);
  const liveRoutingRef = useRef(liveRouting);
  liveRoutingRef.current = liveRouting;
  const onLiveNeedsMoreRef = useRef(onLiveNeedsMore);
  onLiveNeedsMoreRef.current = onLiveNeedsMore;
  const onRoadPositionRef = useRef(onRoadPosition);
  onRoadPositionRef.current = onRoadPosition;
  const onRoadReportSelectRef = useRef(onRoadReportSelect);
  onRoadReportSelectRef.current = onRoadReportSelect;
  const roadReportPinsRef = useRef(new Map());
  const routeMeterRef = useRef(null);
  routeMeterRef.current ||= createRouteMeter();
  // The traffic last spoken of, the live route kept while live routing is off
  // for a moment, and whether the person chose this road themselves.
  const lastTrafficRef = useRef(null);
  const pausedLiveRouteRef = useRef(null);
  const ownRoadRef = useRef(false);
  const pickupPassedRef = useRef(false);
  // The passenger's view of this trip's route (tripRouteShare.js).
  const tripShareRef = useRef(null);
  const etaSecondsRef = useRef(null);
  const networkLevelRef = useRef("checking");
  const flightTimersRef = useRef([]);
  const flownDestinationRef = useRef("");
  const arrivalReachedRef = useRef(false);
  const lastCameraMoveRef = useRef(0);
  const userLocationRef = useRef(initialCachedPosition);
  const lastRawPositionRef = useRef(initialCachedPosition);
  const lastRawTimestampRef = useRef(initialAreaCacheRef.current.position ? Date.now() : null);
  const hasLiveDeviceFixRef = useRef(false);
  const headingRef = useRef(null);
  // Direction of travel derived from consecutive GPS fixes. Many devices never
  // report coords.heading, so this is what keeps the map turning with the
  // traveller through bends and corners.
  const travelBearingRef = useRef(null);
  // Accuracy (m) of the last accepted GPS fix, and the route the camera last
  // turned for (the bearing is held on that route while standing on rough GPS).
  const liveAccuracyRef = useRef(Infinity);
  const cameraTurnedForRouteRef = useRef(null);
  const travelBearingAtRef = useRef(0);
  const isTravellerMovingRef = useRef(false);
  // Edge auto-recentre bookkeeping.
  const lastEdgeCheckAtRef = useRef(0);
  const lastEdgeRecenterAtRef = useRef(0);
  const lastUserPanAtRef = useRef(0);
  const edgeRecenterTimerRef = useRef(null);
  const hasOperatorRoutePlanRef = useRef(false);
  const smartCameraRef = useRef(true);
  const weatherCacheRef = useRef(weatherCache);
  const onMapInteractionStartRef = useRef(onMapInteractionStart);
  // Operator markers outlive renders, so their tap reads the current handler.
  const onOperatorSelectRef = useRef(onOperatorSelect);
  onOperatorSelectRef.current = onOperatorSelect;
  const onMapInteractionEndRef = useRef(onMapInteractionEnd);
  const isUserInteractingRef = useRef(false);
  const userInteractionIdleTimerRef = useRef(null);
  const lastParentLocationRef = useRef(null);
  const lastParentLocationAtRef = useRef(0);
  const lastPositionCacheAtRef = useRef(0);
  const rescueActiveRef = useRef(false);
  const gpsUiRef = useRef({ status: i18nText("ui.literals.kae9f5265e65f", { value0: DEFAULT_CENTER.label }), accuracy: null, time: 0 });
  const headingUiRef = useRef({ heading: null, time: 0 });
  const navigationDragRef = useRef(null);
  // Live-ETA state kept in refs so the GPS watcher can update the direction
  // card without re-subscribing the watch on every render.
  const liveSpeedRef = useRef(0);
  const lastMovingSpeedRef = useRef(0);
  const hasStartedMovingRef = useRef(false);
  const lastProgressUiAtRef = useRef(0);
  const mapEverLoadedRef = useRef(false);
  // When true, the camera keeps the traveller pinned to the viewport centre and
  // the map slides underneath. A manual pan releases the lock; the recenter
  // button (recenterSignal) re-engages it.
  const followLockRef = useRef(true);
  // Consecutive GPS fixes at moving speed. The camera only follows (or pulls
  // the traveller back on screen) once this shows real movement.
  const movingStreakRef = useRef(0);
  // A destination picked while standing still is shown as a preview; the
  // camera stays on it until the traveller leaves `routePreviewAnchorRef`.
  const routePreviewHoldRef = useRef(false);
  const routePreviewAnchorRef = useRef(null);
  const lastDrawnDestinationKeyRef = useRef("");
  // Background reroute when the traveller leaves the drawn route.
  const routeRequestIdRef = useRef(0);
  const backgroundRerouteBusyRef = useRef(false);
  const rerouteFailedRef = useRef(false);
  // "Place view" mode: the map is centred on a tapped location (e.g. a UrFeed
  // post's location) rather than following the viewer. While active, the
  // viewer's own GPS must not steal the camera.
  const viewTargetActiveRef = useRef(false);
  // What the place view's camera has taken in: { at, mine, live }.
  const viewTargetFrameRef = useRef({ at: 0, mine: false, live: false });
  // When a finger last moved the map. (lastUserPanAtRef also counts the
  // camera's own moves, at their end.)
  const mapTouchedAtRef = useRef(0);
  const pinSelectionActiveRef = useRef(pinSelectionActive);
  const viewTargetMarkerRef = useRef(null);
  // Tracks whether the marker is currently snapped to the route line, so the
  // snap can be released with hysteresis rather than flickering.
  const routeSnappedRef = useRef(false);

  const [locationStatus, setLocationStatus] = useState(() => initialAreaCacheRef.current.position ? t("urride.areaMap.cachedAreaReady") : t("urride.areaMap.gpsShowing", { area: DEFAULT_CENTER.label }));
  const [deviceLocationState, setDeviceLocationState] = useState("checking");
  const [userLocation, setUserLocation] = useState(() => initialAreaCacheRef.current.position);
  const [routeInfo, setRouteInfo] = useState(null);
  const [liveMessage, setLiveMessage] = useState(null);
  const nextMessageRef = useRef(null);
  // The map is flying along the route: a tap goes straight to the end.
  const [flying, setFlyingState] = useState(false);
  const flyingRef = useRef(false);
  function setFlying(value) {
    flyingRef.current = value;
    setFlyingState(value);
  }
  // The street the person is on ("Wilkinson Road, Freetown"), shown as the
  // route start instead of a generic "current location". Looked up when a
  // route is shown, then again only after moving ~150 m (at most every 30 s).
  const [livePlaceLabel, setLivePlaceLabel] = useState("");
  const livePlaceLabelPointRef = useRef(null);
  const routeVisible = Boolean(routeInfo);
  // Live navigation survives any time in the background.
  useDashboardResumeHold(routeVisible, "area-view-navigation");
  useEffect(() => {
    if (!routeVisible) return undefined;
    let cancelled = false;
    async function refreshLivePlaceLabel() {
      const point = smoothedPositionRef.current || userLocationRef.current;
      if (!Number.isFinite(Number(point?.lat)) || !Number.isFinite(Number(point?.lng))) return;
      const last = livePlaceLabelPointRef.current;
      if (last) {
        const metersPerDegree = 111_320;
        const dLat = (Number(point.lat) - last.lat) * metersPerDegree;
        const dLng = (Number(point.lng) - last.lng) * metersPerDegree * Math.cos((Number(point.lat) * Math.PI) / 180);
        if (Math.hypot(dLat, dLng) < 150) return;
      }
      livePlaceLabelPointRef.current = { lat: Number(point.lat), lng: Number(point.lng) };
      const label = await reverseGeocodeLabel(point);
      if (!cancelled && label) setLivePlaceLabel(label);
    }
    refreshLivePlaceLabel();
    const timer = window.setInterval(refreshLivePlaceLabel, 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [routeVisible]);
  const [routeError, setRouteError] = useState("");
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeStatusKey, setRouteStatusKey] = useState("correct");
  const [gpsAccuracy, setGpsAccuracy] = useState(null);
  const [navigationSnap, setNavigationSnap] = useState("half");
  const [headingMode, setHeadingMode] = useState("smart");
  const [heading, setHeading] = useState(null);
  const [weather, setWeather] = useState(null);
  const [weatherError, setWeatherError] = useState("");
  const [trafficInsight, setTrafficInsight] = useState(() => getTrafficLevel(null, "correct"));
  const [trafficAhead, setTrafficAhead] = useState(null);
  const [alternativeRoute, setAlternativeRoute] = useState(null);
  const [alternativeLoading, setAlternativeLoading] = useState(false);
  const [alternativeError, setAlternativeError] = useState("");
  const [rerouteKey, setRerouteKey] = useState(0);
  const [locationWatchRevision, setLocationWatchRevision] = useState(0);
  // Base-map render state. `mapTilesLoading` covers the normal "still fetching
  // tiles" case, and is also the state a map waits in while offline;
  // `mapBlocked` is "slow" when the base map cannot draw with the connection
  // up, so the overlay can explain it and offer a retry.
  const [mapTilesLoading, setMapTilesLoading] = useState(true);
  const [mapBlocked, setMapBlocked] = useState("");
  const [mapReloadKey, setMapReloadKey] = useState(0);
  const mapWaitingForConnectionRef = useRef(false);

  // The base map cannot draw. Offline, it stays in its normal loading state —
  // the global network toast is the offline notice — and reloads on reconnect.
  // With the connection up, the network is too slow for the tiles, which the
  // overlay explains with a retry. Only uses setters and refs, so the stale
  // copies captured by map event handlers behave the same.
  function holdBaseMapForConnection() {
    if (getNetworkStatus().online) {
      setMapTilesLoading(false);
      setMapBlocked("slow");
      return;
    }
    mapWaitingForConnectionRef.current = true;
    setMapBlocked("");
    setMapTilesLoading(true);
  }
  const [rescueLoading, setRescueLoading] = useState(false);
  const [rescueMessage, setRescueMessage] = useState("");

  const routeStatus = {
    ...ROUTE_STATUS[routeStatusKey],
    label: t(ROUTE_STATUS_LABEL_KEYS[routeStatusKey] || ROUTE_STATUS_LABEL_KEYS.correct),
    message: t(ROUTE_STATUS_MSG_KEYS[routeStatusKey] || ROUTE_STATUS_MSG_KEYS.correct),
  };
  const routeStatusPill = t(ROUTE_STATUS_PILL_KEYS[routeStatusKey] || ROUTE_STATUS_PILL_KEYS.correct);
  // A new route's card waits until its line has drawn itself (routeReveal.js).
  const [routeCardHeld, setRouteCardHeld] = useState(false);
  const showNavigationCard = Boolean((routeLoading || routeInfo || routeError) && (!routeCardHeld || routeError));
  const routeRecoveryNeeded = Boolean((routeStatusKey === "wrong" || routeError) && !arrivalReachedRef.current);
  const navigationCollapsed = navigationSnap === "collapsed";
  // A route problem keeps its colour on the card even while collapsed.
  const routeProblemTone = routeError || routeStatusKey === "wrong"
    ? "wrong"
    : routeStatusKey === "warning"
      ? "warning"
      : "";
  // On a live route the colours mean traffic; off the route, the route's state.
  const liveTrafficShown = Boolean(routeInfo?.raw && !routeLoading && !routeError && routeStatusKey === "correct" && hasLiveTraffic(routeInfo.raw));
  const smallLiveCard = navigationCollapsed && liveTrafficShown;
  const mapboxShown = Boolean(routeInfo?.raw?.provider === "mapbox" && !routeLoading && !routeError);
  const routeDistanceLabel = routeInfo?.distance || (routeLoading ? t("urride.areaMap.findingRoute") : t("urride.areaMap.routeWord"));
  const routeDurationLabel = routeInfo?.duration || (routeError ? t("urride.areaMap.checkRoute") : "");
  const routeSummaryLabel = routeDurationLabel ? `${routeDistanceLabel} - ${routeDurationLabel}` : routeDistanceLabel;
  const routeFromLabel = (routeInfo?.from === t("urride.areaMap.fromCurrentLocation") && livePlaceLabel)
    || routeInfo?.from
    || t("urride.areaMap.currentLocation");
  const routePickupLabel = routeInfo?.pickup || routePlan?.pickup?.address || routePlan?.pickup?.name || "";
  const routeToLabel = routeInfo?.to || routePlan?.dropoff?.address || placeDisplayLabel(selectedLocation) || t("urride.areaMap.selectedLocationLc");
  const operatorPickup = normalizeRoutePreviewPoint(routePlan?.pickup);
  const operatorDropoff = normalizeRoutePreviewPoint(routePlan?.dropoff);
  const hasOperatorRoutePlan = Boolean(operatorPickup && operatorDropoff);
  const canUseHeading = headingMode !== "north";
  const weatherInsight = getSmartWeatherMessage(weather);
  const showWeatherBadge = Boolean(weatherError || weatherInsight.relevant);

  useEffect(() => {
    hasOperatorRoutePlanRef.current = hasOperatorRoutePlan;
  }, [hasOperatorRoutePlan]);

  useEffect(() => {
    pinSelectionActiveRef.current = pinSelectionActive;
    if (!pinSelectionActive || !edgeRecenterTimerRef.current) return;

    window.clearTimeout(edgeRecenterTimerRef.current);
    edgeRecenterTimerRef.current = null;
  }, [pinSelectionActive]);

  // The map is created once, so its listeners reach the edge-recentre helpers
  // through refs that always hold the current render's versions.
  const keepTravellerOnScreenRef = useRef(null);
  const scheduleEdgeRecenterCheckRef = useRef(null);
  const applySmartCameraRef = useRef(null);

  useEffect(() => {
    onMapInteractionStartRef.current = onMapInteractionStart;
  }, [onMapInteractionStart]);

  useEffect(() => {
    onMapInteractionEndRef.current = onMapInteractionEnd;
  }, [onMapInteractionEnd]);

  // Picking a search result should not cover the map: the direction card
  // opens collapsed to its summary pill, and the user expands it when needed.
  // The ref keeps that intent alive while the route loads and resolves, since
  // those steps normally snap the card to half-open. Operator route previews
  // (routePlan) keep the regular half-open behavior.
  const collapseForSearchSelectionRef = useRef(false);
  useEffect(() => {
    cardOpenedByHandRef.current = false;
    if (selectedLocation && !routePlan) {
      collapseForSearchSelectionRef.current = true;
      setNavigationSnap("collapsed");
    } else {
      collapseForSearchSelectionRef.current = false;
    }
    // routePlan presence only decides whether the collapse intent applies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLocation]);

  // When the person collapses the card during a route problem (warning or
  // wrong route), it stays collapsed: GPS updates no longer pop it back open.
  // The route line and the collapsed card keep the problem colour. Cleared
  // once they are back on route, or when a new route is drawn.
  const problemCardDismissedRef = useRef(false);
  // A card the person opened stays open until they close it (or take the road
  // it offers). Every GPS update on the right road used to close it, about
  // once a second while driving, so its buttons could not be used.
  const cardOpenedByHandRef = useRef(false);

  function snapForRouteUpdate() {
    problemCardDismissedRef.current = false;
    return collapseForSearchSelectionRef.current ? "collapsed" : "half";
  }

  function openNavigationForProblem() {
    if (problemCardDismissedRef.current) return;
    setNavigationSnap("half");
  }

  function collapseNavigationOnRoute() {
    problemCardDismissedRef.current = false;
    if (cardOpenedByHandRef.current) return;
    setNavigationSnap("collapsed");
  }

  function setNextNavigationSnap(direction) {
    // A manual snap change means the user chose a size; stop forcing the
    // search-selection collapse on later route updates.
    collapseForSearchSelectionRef.current = false;
    const snaps = ["collapsed", "half", "expanded"];
    const index = Math.max(0, snaps.indexOf(navigationSnap));
    const nextIndex = direction === "up"
      ? Math.min(snaps.length - 1, index + 1)
      : Math.max(0, index - 1);
    const nextSnap = snaps[nextIndex];
    cardOpenedByHandRef.current = nextSnap !== "collapsed";
    if (nextSnap === "collapsed") {
      const status = routeStatusRef.current;
      problemCardDismissedRef.current = Boolean(routeError || status === "warning" || status === "wrong");
    } else {
      problemCardDismissedRef.current = false;
    }
    setNavigationSnap(nextSnap);
  }

  function handleNavigationDragStart(event) {
    if (!showNavigationCard) return;
    navigationDragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function handleNavigationDragEnd(event) {
    const drag = navigationDragRef.current;
    navigationDragRef.current = null;
    if (!drag) return;

    event.currentTarget.releasePointerCapture?.(drag.pointerId);
    const deltaY = event.clientY - drag.startY;
    if (Math.abs(deltaY) < 34) return;

    setNextNavigationSnap(deltaY < 0 ? "up" : "down");
  }

  function publishGpsUi(status, accuracy, options = {}) {
    const now = performance.now();
    const previous = gpsUiRef.current;
    const nextAccuracy = accuracy == null ? null : Math.round(accuracy);
    const statusChanged = Boolean(status && status !== previous.status);
    const accuracyChanged =
      nextAccuracy !== previous.accuracy &&
      Math.abs(Number(nextAccuracy || 0) - Number(previous.accuracy || 0)) >= GPS_SETTINGS.gpsUiAccuracyDeltaMeters;

    if (!options.force && !statusChanged && !accuracyChanged && now - previous.time < GPS_SETTINGS.gpsUiThrottleMs) {
      return;
    }

    gpsUiRef.current = {
      status: status || previous.status,
      accuracy: nextAccuracy,
      time: now,
    };

    if (status && status !== previous.status) setLocationStatus(status);
    if (nextAccuracy !== previous.accuracy) setGpsAccuracy(nextAccuracy);
  }

  function publishHeadingUi(nextHeading) {
    const normalizedHeading = normalizeBearing(nextHeading);
    if (normalizedHeading == null) return;

    const now = performance.now();
    const previous = headingUiRef.current;
    const changedEnough =
      previous.heading == null ||
      Math.abs(normalizedHeading - previous.heading) >= GPS_SETTINGS.headingUiDeltaDegrees;

    headingRef.current = normalizedHeading;

    if (!changedEnough && now - previous.time < GPS_SETTINGS.headingUiThrottleMs) return;

    headingUiRef.current = { heading: normalizedHeading, time: now };
    setHeading(Math.round(normalizedHeading));
  }

  function publishLocationToParent(position, options = {}) {
    if (!position?.lat || !position?.lng) return;

    const now = Date.now();
    const previous = lastParentLocationRef.current;
    const movedMeters = previous ? distanceInMeters(previous, position) : Infinity;
    const waitedTooLong = now - lastParentLocationAtRef.current >= GPS_SETTINGS.parentPublishMaxMs;

    if (!options.force && previous && movedMeters < GPS_SETTINGS.parentPublishMeters && !waitedTooLong) return;

    lastParentLocationRef.current = position;
    lastParentLocationAtRef.current = now;
    onLocationResolved?.(position);
  }

  // Rewrites the direction card's distance + ETA as the traveller moves. The
  // ETA only appears once movement has been detected, and both values count
  // down toward the destination. Throttled so the card is not rewritten on
  // every GPS tick.
  function publishLiveRouteProgress(remainingMeters) {
    if (arrivalReachedRef.current || !Number.isFinite(remainingMeters)) return;
    remainingMetersRef.current = remainingMeters;
    countLiveDistance(remainingMeters);

    const now = performance.now();
    if (now - lastProgressUiAtRef.current < NAV_MOVEMENT_SETTINGS.progressUiThrottleMs) return;
    lastProgressUiAtRef.current = now;

    const moving = liveSpeedRef.current >= NAV_MOVEMENT_SETTINGS.movingSpeedMps;
    if (moving) hasStartedMovingRef.current = true;
    topSpeedRef.current = Math.max(topSpeedRef.current, liveSpeedRef.current);

    // Once the trip is underway, use the last confident moving speed so the ETA
    // stays steady through short stops (traffic lights, junctions) instead of
    // jumping around.
    const etaSpeed = Math.max(lastMovingSpeedRef.current, NAV_MOVEMENT_SETTINGS.minEtaSpeedMps);
    const etaSeconds = liveEtaSeconds({
      // With live traffic the time is known before setting off, too.
      trafficSeconds: trafficSecondsLeft(originalRouteRef.current, lastRouteSegmentIndexRef.current, smoothedPositionRef.current),
      measuredSeconds: hasStartedMovingRef.current ? remainingMeters / etaSpeed : null,
      started: hasStartedMovingRef.current,
      topSpeedMps: topSpeedRef.current,
    });
    etaSecondsRef.current = etaSeconds;
    const nextDistance = formatDistance(Math.max(0, remainingMeters));
    const nextDuration = etaSeconds != null ? formatDuration(etaSeconds) : t("urride.areaMap.etaPlaceholder");

    setRouteInfo((current) => {
      if (!current || current.routePlan) return current;
      if (current.distance === nextDistance && current.duration === nextDuration) return current;
      return { ...current, distance: nextDistance, duration: nextDuration, remainingMeters };
    });
  }

  // The driver's place on the route and the time left, for the passenger.
  function shareTripPosition(position, remainingMeters) {
    const share = tripShareRef.current;
    const route = originalRouteRef.current;
    if (!share || !route || !position) return;
    const planned = route.distanceMeters > 0 ? (route.durationSeconds * Math.min(1, remainingMeters / route.distanceMeters)) : null;
    share.setPosition({
      lat: Math.round(position.lat * 1e5) / 1e5,
      lng: Math.round(position.lng * 1e5) / 1e5,
      heading: getUsableTravelBearing(),
      left: Math.round(remainingMeters),
      next: leftToNextStop({
        meters: remainingMeters,
        seconds: etaSecondsRef.current ?? planned,
        legs: route.legs,
        pickupAhead: !pickupPassedRef.current,
      }),
    });
  }

  function shareDrawnTripRoute() {
    const route = originalRouteRef.current;
    // A straight line is not a road to show anyone.
    const road = route && !route.approximate ? route : null;
    tripShareRef.current?.setRoute(road, {
      pickup: pickupPassedRef.current ? null : operatorPickup,
      dropoff: operatorDropoff,
    });
    // Standing still, the next place could be a while: this one goes with it.
    const left = hasStartedMovingRef.current ? remainingMetersRef.current : road?.distanceMeters;
    if (road) shareTripPosition(lastRawPositionRef.current || userLocationRef.current, left);
  }

  // The travel bearing is only trusted while the traveller is actually moving,
  // and for a short while after they stop, so a parked marker keeps the last
  // real direction instead of snapping to a stale one.
  function getUsableTravelBearing() {
    if (travelBearingRef.current == null) return null;
    if (isTravellerMovingRef.current) return travelBearingRef.current;
    const age = Date.now() - travelBearingAtRef.current;
    return age <= HEADING_SETTINGS.travelBearingMaxAgeMs ? travelBearingRef.current : null;
  }

  function getCameraBearing(position, destination, routeSegmentIndex = lastRouteSegmentIndexRef.current) {
    if (headingMode === "north") return 0;

    if (headingMode === "compass" && headingRef.current != null) {
      return headingRef.current;
    }

    const routeBearing = getNextRouteBearing(position, routeCoordinatesRef.current, routeSegmentIndex);
    if (routeBearing != null) return routeBearing;
    // Off-route (or no route at all): face the way the traveller is actually
    // going, so entering a bend turns the map without anyone touching it.
    const travelBearing = getUsableTravelBearing();
    if (travelBearing != null) return travelBearing;
    if (destination) return bearingBetweenPoints(position, destination);
    return headingRef.current || mapRef.current?.getBearing?.() || 0;
  }

  // How much of the map's bottom the open route card covers (0 when it is
  // collapsed, or beside the map on a wide screen). Read from the page, as the
  // GPS watcher keeps an older render's values.
  function openCardHeight() {
    const area = mapContainerRef.current?.parentElement;
    const card = area?.querySelector(".area-route-sheet");
    if (!card || card.dataset.snap === "collapsed" || card.offsetWidth < area.clientWidth * 0.6) return 0;
    return card.offsetHeight;
  }

  function applySmartCamera(position, destination = selectedLocation, routeSegmentIndex, options = {}) {
    const map = mapRef.current;
    if (isMapGone(map) || !toMapPoint(position) || !smartCameraRef.current) return;
    if (!options.force && isUserInteractingRef.current) return;

    const now = performance.now();
    if (
      !options.force &&
      !options.syncWithMarker &&
      now - lastCameraMoveRef.current < GPS_SETTINGS.cameraThrottleMs
    ) return;
    lastCameraMoveRef.current = now;

    const hasDestination = Boolean(destination?.lat && destination?.lng);
    const nextBearing = getCameraBearing(position, destination, routeSegmentIndex);
    // Skip hair-thin rotations so the view does not shimmer between two nearly
    // identical bearings on every fix.
    const currentBearing = normalizeBearing(map.getBearing?.());
    // Standing still on a rough fix (the first seconds of a route, indoors):
    // keep the direction already set for this route instead of swinging it
    // on every jump of the dot. Starting a route and Recenter still turn it.
    const holdOnRoughFix =
      !options.turn &&
      headingMode === "smart" &&
      currentBearing != null &&
      cameraTurnedForRouteRef.current === routeCoordinatesRef.current &&
      !isTravellerMovingRef.current &&
      liveAccuracyRef.current > HEADING_SETTINGS.steadyAccuracyMeters;
    const bearing =
      holdOnRoughFix ||
      (currentBearing != null &&
        Math.abs(shortestBearingDelta(currentBearing, nextBearing)) < HEADING_SETTINGS.minCameraDeltaDegrees)
        ? currentBearing
        : nextBearing;
    cameraTurnedForRouteRef.current = routeCoordinatesRef.current;
    const cameraCenter = getSmartCameraCenter(
      position,
      destination,
      routeCoordinatesRef.current,
      routeSegmentIndex,
      headingMode,
    );
    const center = toLngLatArray(cameraCenter) || toLngLatArray(position);
    if (!center) return;

    safeMapCall(map, "easeTo", {
      center,
      zoom: Math.max(map.getZoom(), hasDestination ? 16.2 : 15.2),
      pitch: hasDestination || canUseHeading ? 58 : 35,
      bearing: Number.isFinite(bearing) ? bearing : (currentBearing ?? 0),
      // Route previews use asymmetric fitBounds padding. Reset it when live
      // follow resumes so the coordinate is the actual viewport centre.
      padding: 0,
      // With the card open the traveller stays in the part still visible.
      offset: [0, -Math.min(openCardHeight() / 2, (map.getContainer?.().clientHeight || 0) * 0.22)],
      duration: options.duration ?? (options.force ? 420 : 480),
      easing: options.easing || easeOutCubic,
      essential: true,
    });
  }

  // Keeps the traveller centred while moving. Camera and marker use the same
  // target, duration, and easing curve on every accepted GPS fix, so the map
  // slides underneath the icon without the two animations drifting apart.
  function followTravellerCamera(target, routeSegmentIndex, duration) {
    if (!followLockRef.current || hasOperatorRoutePlan) return;
    if (performance.now() < showOtherRouteUntilRef.current) return;
    applySmartCamera(target, selectedLocation, routeSegmentIndex, {
      duration,
      // Same linear curve and duration as the marker animation below so the
      // viewport slides underneath the icon at a matched, constant speed and
      // the traveller stays pinned to the centre instead of drifting as the
      // two animations decelerate out of sync.
      easing: linear,
      syncWithMarker: true,
    });
  }

  // True when the traveller's icon has drifted out of the safe box — the
  // viewport inset on every side — including when it is fully off screen.
  function isTravellerOutsideSafeBox(map, point) {
    const lngLat = toLngLatArray(point);
    if (isMapGone(map) || !lngLat) return false;
    const canvas = map.getCanvas?.();
    const width = canvas?.clientWidth || 0;
    const height = canvas?.clientHeight || 0;
    if (!width || !height) return false;

    let screenPoint;
    try {
      screenPoint = map.project(lngLat);
    } catch {
      return false;
    }

    return isPointOutsideSafeBox(
      screenPoint,
      { width, height },
      EDGE_RECENTER_SETTINGS.insetRatio,
    );
  }

  // Pulls the camera back to the traveller as soon as their icon reaches the
  // edge of the screen, whether it drifted there while moving or was pushed
  // there by a manual pan. Place view and operator route previews are camera
  // modes of their own, so they are left alone.
  function keepTravellerOnScreen(point, options = {}) {
    const map = mapRef.current;
    if (!map || !Number.isFinite(Number(point?.lat)) || !Number.isFinite(Number(point?.lng))) return;
    if (!shouldAllowTravellerCameraRecovery({
      pinSelectionActive: pinSelectionActiveRef.current,
      viewTargetActive: viewTargetActiveRef.current,
      hasOperatorRoutePlan: hasOperatorRoutePlanRef.current,
      smartCameraEnabled: smartCameraRef.current,
      userInteracting: isUserInteractingRef.current,
      travellerMoving: isSustainedMovement(movingStreakRef.current) && !routePreviewHoldRef.current,
    })) return;

    const now = performance.now();
    if (now < showOtherRouteUntilRef.current) return;
    if (!options.force && now - lastEdgeCheckAtRef.current < EDGE_RECENTER_SETTINGS.checkThrottleMs) return;
    lastEdgeCheckAtRef.current = now;

    if (now - lastEdgeRecenterAtRef.current < EDGE_RECENTER_SETTINGS.minIntervalMs) return;
    if (now - lastUserPanAtRef.current < EDGE_RECENTER_SETTINGS.settleAfterPanMs) return;
    if (!isTravellerOutsideSafeBox(map, point)) return;

    lastEdgeRecenterAtRef.current = now;
    followLockRef.current = true;
    applySmartCamera(point, selectedLocation, lastRouteSegmentIndexRef.current, {
      force: true,
      duration: EDGE_RECENTER_SETTINGS.duration,
    });
  }

  function scheduleEdgeRecenterCheck(delay = EDGE_RECENTER_SETTINGS.settleAfterPanMs + 120) {
    if (edgeRecenterTimerRef.current) window.clearTimeout(edgeRecenterTimerRef.current);
    if (pinSelectionActiveRef.current) {
      edgeRecenterTimerRef.current = null;
      return;
    }
    edgeRecenterTimerRef.current = window.setTimeout(() => {
      edgeRecenterTimerRef.current = null;
      keepTravellerOnScreen(
        markerRenderedPositionRef.current || smoothedPositionRef.current || userLocationRef.current,
        { force: true },
      );
    }, delay);
  }

  keepTravellerOnScreenRef.current = keepTravellerOnScreen;
  scheduleEdgeRecenterCheckRef.current = scheduleEdgeRecenterCheck;
  applySmartCameraRef.current = applySmartCamera;

  async function requestCompassPermissionIfNeeded() {
    try {
      const orientation = window.DeviceOrientationEvent;
      if (orientation?.requestPermission) {
        await orientation.requestPermission();
      }
    } catch (error) {
      console.warn("Compass permission request failed", error);
    }
  }

  // Forgets the road on offer, also one still being looked for: it belongs to
  // the route that was on the map when it was asked.
  function forgetAlternativeRoute() {
    alternativeRouteRequestRef.current += 1;
    alternativeRouteRef.current = null;
    offeredRoutesRef.current = [];
    setAlternativeRoute(null);
    setAlternativeError("");
    setAlternativeLoading(false);
    clearAlternativeRouteLayer(mapRef.current);
  }

  function clearPendingReroute() {
    if (rerouteTimerRef.current) {
      window.clearTimeout(rerouteTimerRef.current);
      rerouteTimerRef.current = null;
    }
  }

  function scheduleRerouteFrom(position, distanceFromRoute) {
    if (!selectedLocation?.lat || !selectedLocation?.lng || routeLoading || arrivalReachedRef.current) return;
    if (backgroundRerouteBusyRef.current) return;

    const now = Date.now();
    const waitMs = rerouteFailedRef.current ? GPS_SETTINGS.rerouteRetryMs : GPS_SETTINGS.rerouteCooldownMs;
    if (rerouteTimerRef.current || now - lastRerouteAtRef.current < waitMs) return;

    setLocationStatus(i18nText("ui.literals.k45a626c3d212", { value0: Math.round(distanceFromRoute) }));

    rerouteTimerRef.current = window.setTimeout(() => {
      rerouteTimerRef.current = null;
      // Use the freshest fix, not the one that started the timer.
      rerouteInBackground(lastRawPositionRef.current || position);
    }, GPS_SETTINGS.rerouteConfirmMs);
  }

  function liveHeading() {
    return isTravellerMovingRef.current ? getUsableTravelBearing() : null;
  }

  function noteRouteFetched(position) {
    liveRouteFetchRef.current = { at: Date.now(), position: position ? { lat: position.lat, lng: position.lng } : null };
  }

  // --- Live routing --------------------------------------------------------

  const liveOn = Boolean(liveRouting?.on);

  function standingStill() {
    return !isSustainedMovement(movingStreakRef.current);
  }

  // A route from `position` to the destination (through a passenger's pickup
  // until it has been reached), live when live routing is on.
  // { route, live, reason }: `live` when it knows the traffic.
  async function askForRoute(position, { alternatives = false, live = true, ownTraffic = true } = {}) {
    const target = operatorDropoff || selectedLocation;
    const pickup = hasOperatorRoutePlan && !pickupPassedRef.current ? operatorPickup : null;
    const trip = liveRoutingRef.current?.trip;
    const key = `${target.lat},${target.lng}`;
    // Never while the app is out of sight: nobody is looking at the traffic.
    const session = live && document.visibilityState === "visible" ? trip?.session(key) || "" : "";
    let answer = null;
    const options = session
      ? {
          session,
          heading: liveHeading(),
          onLiveAnswer: (heard) => {
            trip.answered(heard);
            if (heard.lateRoute) showLateLiveRoute(heard.lateRoute, key);
            else answer = heard;
          },
        }
      : {};
    const found = pickup
      ? await getRouteThroughPoints([position, pickup, target], options)
      : await getRouteBetweenPoints(position, target, { ...options, alternatives });
    // Where the live service has no traffic, KunThai's own goes on the road.
    const route = session && ownTraffic && !isLiveRoute(found) ? await withTrafficNow(found, position) : found;
    return { route, live: hasLiveTraffic(route), reason: answer?.ok ? "none" : answer?.reason || "" };
  }

  // --- KunThai's own traffic (ownTraffic.js) --------------------------------

  // The look-up's speeds stay with the road they were asked for, so a new
  // report can colour it without asking again.
  async function lookUpOwnTraffic(plain, position, traveledMeters) {
    const fromMeters = trafficWindowStart(plain.distanceMeters, traveledMeters);
    ownLookedAtRef.current = Date.now();
    const answer = await getRoadTraffic(position, squaresOnRoute(plain, { fromMeters }));
    if (answer) ownAnswerRef.current = { ...answer, line: plain.geometry.coordinates, fromMeters, at: Date.now() };
    return answer ? ownAnswerRef.current : null;
  }

  async function withTrafficNow(route, position) {
    if (!route?.geometry?.coordinates?.length || route.approximate) return route;
    let timer = 0;
    // The road is not kept waiting for its colours: late ones come with the
    // next look-up, a few seconds later.
    const tooLong = new Promise((resolve) => {
      timer = window.setTimeout(() => resolve(null), OWN_TRAFFIC_SETTINGS.waitMs);
    });
    const answer = await Promise.race([lookUpOwnTraffic(route, position, 0), tooLong]);
    window.clearTimeout(timer);
    if (!answer) {
      ownLookedAtRef.current = Date.now() - OWN_TRAFFIC_SETTINGS.refreshMs + OWN_TRAFFIC_SETTINGS.retryMs;
      return route;
    }
    return withOwnTraffic(route, answer, { fromMeters: answer.fromMeters });
  }

  function ownTrafficRoute() {
    const drawn = originalRouteRef.current;
    if (
      !liveRoutingRef.current?.on || !mapRef.current || !drawn || drawn.approximate || isLiveRoute(drawn)
      || arrivalReachedRef.current || flyingRef.current || document.visibilityState !== "visible"
    ) return null;
    return drawn;
  }

  // The same road with other traffic on it: only its colours and its time
  // change, and the traveller keeps their place on it.
  function showOwnTraffic(drawn, next) {
    if (sameOwnTraffic(drawn, next)) return;
    const index = segmentAtSamePlace(routeCoordinatesRef.current, lastRouteSegmentIndexRef.current, next.geometry.coordinates);
    routeCoordinatesRef.current = next.geometry.coordinates;
    lastRouteSegmentIndexRef.current = index;
    originalRouteRef.current = next;
    paintTraffic(next);
    setRouteInfo((current) => current
      ? {
          ...current,
          ...(!hasStartedMovingRef.current && knowsTravelTime(next) ? { duration: formatDuration(next.durationSeconds) } : {}),
          raw: next,
        }
      : current);
    setTrafficInsight(getLiveTrafficInsight(trafficSnapshotsRef.current, next, routeStatusRef.current));
    const before = lastTrafficRef.current;
    const traffic = describeTraffic(next, { traveledMeters: traveledOnRoute() });
    lastTrafficRef.current = traffic;
    if (trafficNews(before, traffic)) showLiveMessage({ ...traffic, run: undefined });
  }

  async function refreshOwnTraffic({ now = false } = {}) {
    const drawn = ownTrafficRoute();
    const position = lastRawPositionRef.current || userLocationRef.current;
    if (!drawn || !position || getNetworkStatus().online === false) return;
    if (!now && Date.now() - ownLookedAtRef.current < OWN_TRAFFIC_SETTINGS.refreshMs) return;
    const plain = withoutOwnTraffic(drawn);
    const answer = await lookUpOwnTraffic(plain, position, traveledOnRoute());
    if (!answer) {
      ownLookedAtRef.current = Date.now() - OWN_TRAFFIC_SETTINGS.refreshMs + OWN_TRAFFIC_SETTINGS.retryMs;
      return;
    }
    // Another route, or turned off, meanwhile.
    if (ownTrafficRoute() !== drawn) return;
    showOwnTraffic(drawn, withOwnTraffic(plain, answer, { fromMeters: answer.fromMeters }));
  }
  refreshOwnTrafficRef.current = refreshOwnTraffic;

  function traveledOnRoute() {
    const total = originalRouteRef.current?.distanceMeters || 0;
    return hasStartedMovingRef.current ? Math.max(0, total - remainingMetersRef.current) : 0;
  }

  function showLiveMessage(message) {
    nextMessageRef.current = null;
    setLiveMessage(message ? { ...message, key: `${Date.now()}-${Math.random()}` } : null);
  }

  // What to say once the road is on the map: too little distance for this
  // trip, or the traffic on the way.
  function announceRoute({ route, live, reason }) {
    routeAnnouncedRef.current = true;
    const routing = liveRoutingRef.current;
    const reported = sayReportAhead({ asRouteStarts: true });
    if (!routing?.on) return;
    if (!live) {
      const kind = { none: "none", resting: "resting", failed: "paused", wait: "paused" }[reason];
      if (kind && !reported) showLiveMessage({ kind });
      return;
    }
    const traffic = describeTraffic(route);
    lastTrafficRef.current = traffic;
    // KunThai's own traffic uses no distance, and says nothing about other roads.
    if (!isLiveRoute(route)) {
      sayTraffic({ ...traffic, run: undefined }, reported);
      return;
    }
    if (tripNeedsMore(routing.status, route.distanceMeters)) {
      if (routing.status.buying && standingStill()) {
        onLiveNeedsMoreRef.current?.(route.distanceMeters);
        return;
      }
      showLiveMessage({ kind: "short", meters: routing.status.metersLeft });
      return;
    }
    sayTraffic({ ...traffic, run: undefined, quickest: true }, reported);
  }

  // After a report ahead, the traffic waits for its turn, if it is slow at all.
  function sayTraffic(message, afterReport) {
    if (!afterReport) showLiveMessage(message);
    else if (message.kind === "heavy" || message.kind === "slow") nextMessageRef.current = message;
  }

  // An accident or a closed road on the way is said once, when it is near
  // enough to matter; traffic is part of what live routing says itself.
  function sayReportAhead({ asRouteStarts = false } = {}) {
    if (!routeAnnouncedRef.current || (flyingRef.current && !asRouteStarts) || arrivalReachedRef.current) return false;
    const trafficShown = liveRoutingRef.current?.on && hasLiveTraffic(originalRouteRef.current);
    const traveled = traveledOnRoute();
    const next = roadSignalsRef.current
      .map(({ roadReport }) => ({ report: roadReport, place: reportOnRoute(roadReport, routeCoordinatesRef.current, traveled) }))
      .filter(({ report, place }) => place && place.aheadMeters >= REPORT_SAY_BEFORE_M && place.aheadMeters <= REPORT_SAY_WITHIN_M
        && !saidReportsRef.current.has(report.id) && !report.mine && !(report.kind === "traffic" && trafficShown))
      .sort((a, b) => a.place.aheadMeters - b.place.aheadMeters)[0];
    if (!next) return false;
    saidReportsRef.current.add(next.report.id);
    showLiveMessage({ kind: "reported", report: next.report.kind, aheadMeters: next.place.aheadMeters });
    return true;
  }

  function trafficTagFor(route, traffic = describeTraffic(route)) {
    if (traffic.kind !== "heavy" || !(traffic.addsMinutes >= 1)) return null;
    return { at: (traffic.run.from + traffic.run.to) / 2, label: t("liveRouting.tag", { minutes: traffic.addsMinutes }) };
  }

  function paintTraffic(route) {
    upsertCongestionLayer(mapRef.current, route);
    const tag = trafficTagFor(route);
    setTrafficTag(mapRef.current, tag ? { lngLat: pointOnLine(route.geometry.coordinates)(tag.at), label: tag.label } : {});
  }

  function afterFlight(callback, delayMs) {
    flightTimersRef.current.push(window.setTimeout(callback, delayMs));
  }

  function dropFlight() {
    flightTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    flightTimersRef.current = [];
    stopTrafficFlight(mapRef.current);
    setFlying(false);
  }

  // The switch-on animation along the route on the map (trafficFlight.js). On
  // weak internet the map stays still and only the road takes its colours.
  function flyAlongRoute(asked, { camera = true } = {}) {
    const map = mapRef.current;
    const { route } = asked;
    const coordinates = route.geometry.coordinates;
    const start = coordinates[0];
    dropFlight();
    setFlying(true);
    setRouteCardHeld(true);
    // The small card says it all, and leaves the road in view.
    setNavigationSnap("collapsed");
    showLiveMessage(null);
    followLockRef.current = false;
    routePreviewHoldRef.current = true;
    routePreviewAnchorRef.current ||= { lat: start[1], lng: start[0] };

    const steady = camera && !["offline", "poor", "slow"].includes(networkLevelRef.current);
    const along = cumulativeMeters(coordinates);
    const whole = along[along.length - 1] || 1;
    const settle = () => {
      setRouteCardHeld(false);
      announceRoute(asked);
    };
    const bounds = boundsAroundPoints([...coordinates.map(([lng, lat]) => ({ lng, lat })), operatorPickup]);
    // Room for the message above and the card below.
    const padding = { top: 225, bottom: 205, left: 60, right: 76 };
    let tries = 0;
    const begin = () => {
      if (originalRouteRef.current !== route || isMapGone(mapRef.current)) return;
      const started = startTrafficFlight(map, {
        route,
        bounds,
        padding,
        camera: steady,
        tag: trafficTagFor(route),
        stops: [
          ...(operatorPickup && !pickupPassedRef.current
            ? [{ at: metersAlongTo(coordinates, along, operatorPickup) / whole, onReach: () => arrivePin(pickupMarkerRef.current?.getElement()) }]
            : []),
          { at: 1, onReach: () => arrivePin(destinationMarkerRef.current?.getElement()) },
        ],
        onSettled: settle,
        onDone: () => {
          setFlying(false);
          if (originalRouteRef.current !== route) return;
          paintTraffic(route);
          // The line goes back to its own colour once the traffic lies over it.
          afterFlight(() => {
            if (originalRouteRef.current === route) setRouteLineShown(mapRef.current, 1);
          }, 400);
        },
      });
      if (started) {
        clearRouteWaiting(map);
        return;
      }
      // On a map still loading, the line is not there yet.
      tries += 1;
      if (tries < 100) {
        afterFlight(begin, 80);
        return;
      }
      clearRouteWaiting(map);
      setFlying(false);
      upsertRouteLayers(map, route.geometry, ROUTE_STATUS.correct.color);
      paintTraffic(route);
      safeFitBounds(map, bounds, { padding, bearing: 0, pitch: 0, maxZoom: 17, duration: 600, essential: true });
      settle();
    };
    begin();
  }

  // Puts a new route in the place of the drawn one, for the same trip.
  function replaceDrawnRoute(route, position, { hidden = false } = {}) {
    routeCoordinatesRef.current = route.geometry.coordinates;
    originalRouteRef.current = route;
    lastRouteSegmentIndexRef.current = 0;
    noteRouteFetched(position);
    if (hidden) setTrafficTag(mapRef.current);
    upsertRouteLayers(mapRef.current, route.geometry, ROUTE_STATUS.correct.color, { hidden });
    if (!hidden) paintTraffic(route);
    setRouteInfo((current) => current
      ? {
          ...current,
          distance: formatDistance(route.distanceMeters),
          duration: hasOperatorRoutePlan || knowsTravelTime(route) ? formatDuration(route.durationSeconds) : current.duration,
          legs: route.legs || (hasOperatorRoutePlan ? [] : current.legs) || [],
          totalMeters: route.distanceMeters,
          remainingMeters: route.distanceMeters,
          raw: route,
        }
      : current);
    setTrafficInsight(getLiveTrafficInsight(trafficSnapshotsRef.current, route, "correct"));
    evaluateTrafficAhead({ force: true });
  }

  function presentLiveRoute(asked, position, { camera = true } = {}) {
    const fly = standingStill() && !prefersReducedMotion();
    replaceDrawnRoute(asked.route, position, { hidden: fly });
    if (fly) flyAlongRoute(asked, { camera });
    else announceRoute(asked);
  }

  // Live routing was just turned on. With a route on the map it becomes a live
  // one; without one, the animation waits for a destination.
  async function goLive() {
    const position = smoothedPositionRef.current || userLocationRef.current;
    const drawn = originalRouteRef.current;
    if (!mapRef.current || !drawn || !position || arrivalReachedRef.current || !(operatorDropoff || selectedLocation)?.lat) {
      // A route on its way without live traffic is asked for again with it.
      if (routeLoading) setRerouteKey((value) => value + 1);
      else showLiveMessage({ kind: "ready" });
      return;
    }
    ownRoadRef.current = false;
    const paused = pausedLiveRouteRef.current;
    pausedLiveRouteRef.current = null;
    if (
      paused?.drawn === drawn && Date.now() - paused.at < LIVE_ROUTE_SETTINGS.refreshMs
      && distanceInMeters(paused.position, position) < 100
    ) {
      presentLiveRoute({ route: paused.route, live: true, reason: "" }, paused.position);
      return;
    }

    const requestId = routeRequestIdRef.current;
    if (standingStill()) showRouteWaiting(mapRef.current, position);
    const asked = await askForRoute(position).catch(() => ({ route: null, live: false, reason: "failed" }));
    clearRouteWaiting(mapRef.current);
    if (requestId !== routeRequestIdRef.current || originalRouteRef.current !== drawn || !mapRef.current || !liveRoutingRef.current?.on) return;
    if (asked.live) presentLiveRoute(asked, position);
    else announceRoute(asked);
  }

  // A live route that came after a saved road was already shown.
  function showLateLiveRoute(route, key) {
    if (
      !hasLiveTraffic(route) || !mapRef.current || !liveRoutingRef.current?.on || arrivalReachedRef.current
      || lastDrawnDestinationKeyRef.current !== key || ownRoadRef.current || !originalRouteRef.current
    ) return;
    const position = smoothedPositionRef.current || userLocationRef.current;
    presentLiveRoute({ route, live: true, reason: "" }, position, { camera: false });
  }

  // Turned off, or the distance ran out: the road stays, its traffic goes.
  function dropLiveTraffic() {
    const route = originalRouteRef.current;
    dropFlight();
    setRouteCardHeld(false);
    lastTrafficRef.current = null;
    if (!hasLiveTraffic(route)) return;
    let plain = { ...route, congestion: undefined, segmentSeconds: undefined };
    if (isLiveRoute(route)) {
      pausedLiveRouteRef.current = { route, drawn: plain, at: liveRouteFetchRef.current.at, position: liveRouteFetchRef.current.position };
    } else {
      plain = withoutOwnTraffic(route);
      lastRouteSegmentIndexRef.current = segmentAtSamePlace(routeCoordinatesRef.current, lastRouteSegmentIndexRef.current, plain.geometry.coordinates);
      routeCoordinatesRef.current = plain.geometry.coordinates;
    }
    originalRouteRef.current = plain;
    upsertCongestionLayer(mapRef.current, null);
    setTrafficTag(mapRef.current);
    if (mapRef.current?.getLayer?.("route-line")) setRouteLineShown(mapRef.current, 1);
    setRouteInfo((current) => (current ? { ...current, raw: plain } : current));
    setTrafficInsight(getLiveTrafficInsight(trafficSnapshotsRef.current, plain, routeStatusRef.current));
  }

  function countLiveDistance(remainingMeters) {
    const routing = liveRoutingRef.current;
    const route = originalRouteRef.current;
    // Only the live service's traffic uses distance, never KunThai's own.
    if (!routing?.on || !isLiveRoute(route) || !hasLiveTraffic(route) || routeStatusRef.current !== "correct") return;
    routing.trip.moved(routeMeterRef.current(route, remainingMeters, Date.now()));
  }

  // Still on the route: every few minutes ask again with the traffic as it is
  // now. Usually only the time and the colours change; the line moves to
  // another road only when that is clearly quicker.
  async function refreshLiveRoute() {
    const position = lastRawPositionRef.current;
    const drawn = originalRouteRef.current;
    const { at, position: fetchedFrom } = liveRouteFetchRef.current;
    if (!mapRef.current || !position || !drawn || !selectedLocation?.lat || !selectedLocation?.lng) return;
    if (!shouldRefreshLiveRoute({
      route: drawn,
      live: Boolean(liveRoutingRef.current?.on),
      now: Date.now(),
      lastFetchedAt: at,
      movedMeters: fetchedFrom ? distanceInMeters(fetchedFrom, position) : Infinity,
      remainingMeters: hasStartedMovingRef.current ? remainingMetersRef.current : drawn.distanceMeters,
      visible: document.visibilityState === "visible",
      moving: hasStartedMovingRef.current,
      arrived: arrivalReachedRef.current,
      // Never while the person is looking for, or looking at, another road.
      busy: routeLoading || flying || alternativeLoading || performance.now() < showOtherRouteUntilRef.current
        || backgroundRerouteBusyRef.current || Boolean(rerouteTimerRef.current) || rescueActiveRef.current,
      onRoute: routeStatusRef.current === "correct",
      ownRoad: ownRoadRef.current,
      mayRetry: mayAskForLiveRoute(position),
    })) return;

    backgroundRerouteBusyRef.current = true;
    noteRouteFetched(position);
    const requestId = routeRequestIdRef.current;
    const searchId = alternativeRouteRequestRef.current;
    try {
      const asked = await askForRoute(position, { alternatives: true, ownTraffic: false });
      // Arrived, left the route, or another route was picked meanwhile.
      if (
        requestId !== routeRequestIdRef.current || originalRouteRef.current !== drawn || !mapRef.current
        || arrivalReachedRef.current || routeStatusRef.current !== "correct" || !liveRoutingRef.current?.on
      ) return;
      // No live answer this time: the drawn route stays as it is.
      if (!asked.live) {
        if (asked.reason === "failed" && lastTrafficRef.current?.kind !== "paused") {
          lastTrafficRef.current = { kind: "paused" };
          showLiveMessage({ kind: "paused" });
        }
        return;
      }
      // Still no live service here: KunThai's own traffic has its own look-up.
      if (!isLiveRoute(asked.route)) return;
      // Live at last, on a route that came without it.
      if (!isLiveRoute(drawn)) {
        presentLiveRoute(asked, position);
        return;
      }
      // "Find another route" was pressed meanwhile, or the road it found is
      // still on the open card: that answer is the person's to use or leave.
      const cardOpen = mapContainerRef.current?.parentElement?.querySelector(".area-route-sheet")?.dataset.snap !== "collapsed";
      const choosing = alternativeRouteRequestRef.current !== searchId || Boolean(alternativeRouteRef.current && cardOpen);
      const choice = chooseFreshRoute(asked.route, routeCoordinatesRef.current, { mayChangeRoad: !choosing });
      if (!choice) return;

      // On the same road, another road on offer stays on offer.
      if (choice.changedRoad) forgetAlternativeRoute();
      replaceDrawnRoute(choice.route, position);
      const before = lastTrafficRef.current;
      const traffic = describeTraffic(choice.route);
      lastTrafficRef.current = traffic;
      if (choice.changedRoad) {
        showLiveMessage({ kind: "faster", minutes: choice.savedSeconds ? Math.max(1, Math.round(choice.savedSeconds / 60)) : 0 });
      } else if (trafficNews(before, traffic)) {
        showLiveMessage({ ...traffic, run: undefined, quickest: choice.route === asked.route });
      }
    } catch {
      // The drawn route still works; the next refresh tries again.
    } finally {
      backgroundRerouteBusyRef.current = false;
    }
  }
  refreshLiveRouteRef.current = refreshLiveRoute;

  useEffect(() => {
    if (!active || !routeVisible) return undefined;
    const timer = window.setInterval(() => {
      refreshLiveRouteRef.current?.();
      refreshOwnTrafficRef.current?.();
    }, LIVE_ROUTE_SETTINGS.checkEveryMs);
    return () => window.clearInterval(timer);
  }, [active, routeVisible]);

  // People's reports: on the way (also without live routing), and on the
  // colours of a road KunThai found itself.
  useEffect(() => {
    roadSignalsRef.current = asRoadSignals(roadReports, (kind) => t(`roadReports.kinds.${kind}`));
    if (routeCoordinatesRef.current.length) evaluateTrafficAhead({ force: true });
    const drawn = ownTrafficRoute();
    if (!drawn) return;
    const plain = withoutOwnTraffic(drawn);
    const known = ownAnswerRef.current;
    const fresh = known?.line === plain.geometry.coordinates && Date.now() - known.at < OWN_TRAFFIC_SETTINGS.keepMs;
    if (!fresh && !roadReports.length && !drawn.ownTraffic) return;
    showOwnTraffic(drawn, withOwnTraffic(plain, { speeds: fresh ? known.speeds : [], reports: roadReports }, { fromMeters: fresh ? known.fromMeters : 0 }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- answers new reports only; the helpers read live refs.
  }, [roadReports]);

  // How good the internet is decides whether the map may fly.
  useEffect(() => {
    if (!active || !liveOn) return undefined;
    return subscribeToNetworkQuality(({ level }) => {
      networkLevelRef.current = level;
    });
  }, [active, liveOn]);

  // The button: turned on by hand, turned off, or used up.
  const turnedOnCount = liveRouting?.turnedOn || 0;
  const usedUpCount = liveRouting?.usedUp || 0;
  const liveSeenRef = useRef({ turnedOn: turnedOnCount, usedUp: usedUpCount, on: liveOn });
  useEffect(() => {
    const seen = liveSeenRef.current;
    liveSeenRef.current = { turnedOn: turnedOnCount, usedUp: usedUpCount, on: liveOn };
    if (seen.on && !liveOn) {
      dropLiveTraffic();
      showLiveMessage(usedUpCount !== seen.usedUp ? { kind: "usedUp" } : null);
    } else if (liveOn && turnedOnCount !== seen.turnedOn) {
      goLive();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- answers the button only; the helpers read live refs.
  }, [turnedOnCount, usedUpCount, liveOn]);

  // A driver on a trip: the passenger's map shows this route too.
  const sharedTripId = active && routePlan?.shareWithPassenger ? routePlan.id : "";
  useEffect(() => {
    if (!sharedTripId) return undefined;
    const share = shareTripRoute(sharedTripId);
    tripShareRef.current = share;
    shareDrawnTripRoute();
    return () => {
      tripShareRef.current = null;
      share?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one channel for each trip; the route is sent below.
  }, [sharedTripId]);

  const drawnRoute = routeInfo?.raw;
  useEffect(() => {
    if (sharedTripId && drawnRoute) shareDrawnTripRoute();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- each new route, once.
  }, [sharedTripId, drawnRoute]);

  // The traveller left the drawn route, maybe on purpose: another road can
  // lead to the same place. Work out the route from where they are, quietly,
  // without moving the camera or resetting the trip. The "wrong route" card
  // only appears when no route could be found at all.
  async function rerouteInBackground(position) {
    const map = mapRef.current;
    const routeTarget = operatorDropoff || selectedLocation;
    if (!map || !position || !routeTarget?.lat || !routeTarget?.lng || arrivalReachedRef.current) return;
    if (backgroundRerouteBusyRef.current) return;

    backgroundRerouteBusyRef.current = true;
    lastRerouteAtRef.current = Date.now();
    const requestId = routeRequestIdRef.current;

    try {
      const asked = await askForRoute(position);
      const { route } = asked;
      // A new destination (or a full redraw) started meanwhile.
      if (requestId !== routeRequestIdRef.current || !mapRef.current || arrivalReachedRef.current) return;
      const coordinates = route?.geometry?.coordinates || [];
      if (coordinates.length < 2) throw new Error("No route");

      routeCoordinatesRef.current = coordinates;
      originalRouteRef.current = route;
      lastRouteSegmentIndexRef.current = 0;
      routeSnappedRef.current = false;
      rerouteFailedRef.current = false;
      ownRoadRef.current = false;
      noteRouteFetched(position);
      upsertRouteLayers(mapRef.current, route.geometry, ROUTE_STATUS.correct.color);
      paintTraffic(route);
      forgetAlternativeRoute();
      if (asked.live) {
        const before = lastTrafficRef.current;
        const traffic = describeTraffic(route);
        lastTrafficRef.current = traffic;
        if (trafficNews(before, traffic)) showLiveMessage({ ...traffic, run: undefined, quickest: true });
      }

      routeStatusRef.current = "correct";
      setRouteStatusKey("correct");
      setRouteLineColor(mapRef.current, ROUTE_STATUS.correct.color);
      setRouteError("");
      setRescueMessage("");
      collapseNavigationOnRoute();
      setLocationStatus(t("urride.areaMap.routeUpdated"));
      setRouteInfo((current) =>
        current
          ? {
              ...current,
              distance: formatDistance(route.distanceMeters),
              duration: hasOperatorRoutePlan ? formatDuration(route.durationSeconds) : current.duration,
              legs: route.legs || current.legs || [],
              totalMeters: route.distanceMeters,
              remainingMeters: route.distanceMeters,
              raw: route,
            }
          : current,
      );
      setTrafficInsight(getLiveTrafficInsight(trafficSnapshotsRef.current, route, "correct"));
      evaluateTrafficAhead({ force: true });
    } catch {
      if (requestId !== routeRequestIdRef.current || arrivalReachedRef.current) return;
      // No other known way from here: now it is worth interrupting.
      rerouteFailedRef.current = true;
      routeStatusRef.current = "wrong";
      setRouteStatusKey("wrong");
      setRouteLineColor(mapRef.current, ROUTE_STATUS.wrong.color);
      openNavigationForProblem();
    } finally {
      backgroundRerouteBusyRef.current = false;
    }
  }

  async function handleSaveMe() {
    if (rescueLoading) return;
    rescueActiveRef.current = true;
    routePreviewHoldRef.current = false;
    setRescueLoading(true);
    setRescueMessage(t("urride.areaMap.saveMeLocating"));
    clearPendingReroute();

    try {
      const position = await requestHighAccuracyRescuePosition();
      const accuracy = Math.round(position.coords.accuracy || 0);
      if (accuracy > GPS_SETTINGS.rescueAccuracyMaxMeters) {
        throw new Error(t("urride.areaMap.saveMeWeakGps", { m: accuracy }));
      }

      const freshPosition = {
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        label: t("urride.areaMap.liveCurrentLocation"),
        accuracy,
        heading: position.coords.heading,
        speed: position.coords.speed,
      };
      const nearest = getNearestPointOnRoute(freshPosition, routeCoordinatesRef.current);
      const effectiveDistance = nearest
        ? Math.max(0, nearest.distance - accuracy * NAV_SNAP_SETTINGS.accuracyDiscount)
        : Infinity;
      const recoveredOnRoute = nearest && effectiveDistance <= GPS_SETTINGS.warningRouteMeters;
      const markerTarget = recoveredOnRoute
        ? { ...freshPosition, lat: nearest.point.lat, lng: nearest.point.lng }
        : freshPosition;

      cacheAreaViewPosition(freshPosition);
      userLocationRef.current = freshPosition;
      smoothedPositionRef.current = freshPosition;
      lastRawPositionRef.current = freshPosition;
      lastRawTimestampRef.current = Date.now();
      hasLiveDeviceFixRef.current = true;
      markerRenderedPositionRef.current = markerTarget;
      routeSnappedRef.current = Boolean(recoveredOnRoute);
      userMarkerRef.current?.setLngLat([markerTarget.lng, markerTarget.lat]);
      setUserLocation(freshPosition);
      publishLocationToParent(freshPosition, { force: true });
      publishGpsUi(t("urride.areaMap.gpsLive"), accuracy, { force: true });
      followLockRef.current = true;
      applySmartCamera(markerTarget, selectedLocation, nearest?.segmentIndex, { force: true, duration: 360 });

      if (recoveredOnRoute) {
        routeStatusRef.current = "correct";
        setRouteStatusKey("correct");
        setRouteLineColor(mapRef.current, ROUTE_STATUS.correct.color);
        collapseNavigationOnRoute();
        setRescueMessage(t("urride.areaMap.saveMeRecovered"));
      } else if (selectedLocation?.lat && selectedLocation?.lng) {
        routeStatusRef.current = "wrong";
        setRouteStatusKey("wrong");
        setNavigationSnap("half");
        setRescueMessage(t("urride.areaMap.saveMeRerouting"));
        routeStartOverrideRef.current = freshPosition;
        lastRerouteAtRef.current = Date.now();
        setRerouteKey((value) => value + 1);
      }
    } catch (error) {
      setRescueMessage(inlineErrorMessage(error, t("urride.areaMap.saveMeFailed")));
    } finally {
      rescueActiveRef.current = false;
      setRescueLoading(false);
    }
  }

  const routeCardStatus = routeError
    ? {
        label: t("urride.areaMap.routeNeedsAttention"),
        message: routeError,
        className: "bg-red-100 text-red-700",
      }
    : routeLoading
      ? {
          label: t("urride.areaMap.calculatingRoute"),
          message: t("urride.areaMap.calculatingMsg"),
          className: "bg-blue-100 text-blue-700",
        }
      : routeStatus;
  const reportAhead = trafficAhead?.roadReport;
  const activeTrafficInsight = reportAhead
    ? {
        label: trafficAhead.label,
        detail: reportAhead.mine ? t("roadReports.mine") : reportAhead.confirmed ? t("roadReports.confirmed") : t("roadReports.onePerson"),
        className: trafficAhead.status === "red" ? "bg-red-100 text-red-700" : "bg-yellow-100 text-yellow-700",
      }
    : trafficAhead
      ? {
          label: trafficAhead.label || t("urride.areaMap.taLabel"),
          detail: `${trafficAhead.roadName || t("urride.areaMap.taAffectedRoad")} - ${trafficAhead.detail}`,
          className: trafficAhead.status === "red" ? "bg-red-100 text-red-700" : "bg-yellow-100 text-yellow-700",
        }
      : trafficInsight;

  function publishTrafficAhead(nextTrafficAhead, options = {}) {
    const previous = trafficAheadRef.current;
    const same =
      previous?.id === nextTrafficAhead?.id &&
      previous?.status === nextTrafficAhead?.status &&
      previous?.segmentIndex === nextTrafficAhead?.segmentIndex;

    if (!options.force && same) return;

    trafficAheadRef.current = nextTrafficAhead;
    setTrafficAhead(nextTrafficAhead);

    if (nextTrafficAhead?.geometry) {
      upsertTrafficAheadRouteLayer(mapRef.current, nextTrafficAhead.geometry, nextTrafficAhead.status);
    } else if (!isMapGone(mapRef.current) && mapRef.current.style && mapRef.current.getSource("route-traffic-ahead")) {
      upsertTrafficAheadRouteLayer(mapRef.current, null);
    }
  }

  function evaluateTrafficAhead(options = {}) {
    const now = Date.now();
    if (!options.force && now - trafficAheadCheckAtRef.current < TRAFFIC_AHEAD_SETTINGS.checkThrottleMs) {
      return trafficAheadRef.current;
    }

    trafficAheadCheckAtRef.current = now;
    const position = smoothedPositionRef.current || userLocationRef.current || markerRenderedPositionRef.current;
    const nextTrafficAhead = detectTrafficAhead({
      position,
      routeCoordinates: routeCoordinatesRef.current,
      currentSegmentIndex: lastRouteSegmentIndexRef.current,
      reports: [...roadSignalsRef.current, ...reportLocationsRef.current],
      trafficSnapshots: trafficSnapshotsRef.current,
      traveledMeters: traveledOnRoute(),
    });

    publishTrafficAhead(nextTrafficAhead, options);
    sayReportAhead();
    return nextTrafficAhead;
  }

  async function handleFindAlternativeRoute() {
    const destination = operatorDropoff || selectedLocation;
    const current = originalRouteRef.current;
    if (!destination?.lat || !destination?.lng || !current || !mapRef.current) return;

    const requestId = alternativeRouteRequestRef.current + 1;
    alternativeRouteRequestRef.current = requestId;
    const start = smoothedPositionRef.current || userLocationRef.current || markerRenderedPositionRef.current || DEFAULT_CENTER;
    const issueOn = (line, from = start, segmentIndex = 0, traveledMeters = 0) => detectTrafficAhead({
      position: from,
      routeCoordinates: line,
      currentSegmentIndex: segmentIndex,
      reports: [...roadSignalsRef.current, ...reportLocationsRef.current],
      trafficSnapshots: trafficSnapshotsRef.current,
      traveledMeters,
    });
    const issueAhead = issueOn(routeCoordinatesRef.current, start, lastRouteSegmentIndexRef.current, traveledOnRoute());

    setAlternativeLoading(true);
    setAlternativeError("");

    try {
      const question = {
        current,
        shown: offeredRoutesRef.current,
        issues: issueAhead?.point ? [issueAhead.point] : [],
        hasIssue: (line) => Boolean(issueOn(line)),
      };
      const route = hasOperatorRoutePlan
        ? await findAnotherRouteThroughPoints({ ...question, points: [start, operatorPickup, destination] })
        : await findAnotherRoute({ ...question, start, end: destination });
      if (alternativeRouteRequestRef.current !== requestId) return;
      if (!route) {
        setAlternativeError(t("anotherRoute.none"));
        return;
      }

      offeredRoutesRef.current = [...offeredRoutesRef.current, route];
      const nextAlternative = {
        route,
        distance: formatDistance(route.distanceMeters),
        time: otherRouteTimeLabel(route.extraSeconds),
        note: route.passesIssue ? "passes" : issueAhead ? "avoids" : "",
      };
      alternativeRouteRef.current = nextAlternative;
      setAlternativeRoute(nextAlternative);
      await waitForMapStyle(mapRef.current);
      if (alternativeRouteRequestRef.current !== requestId) return;
      upsertAlternativeRouteLayer(mapRef.current, route.geometry);
      showBothRoutes(route, start);
    } catch (error) {
      if (alternativeRouteRequestRef.current !== requestId) return;
      console.warn("[KunThai] Another route not found", error);
      setAlternativeError(t("anotherRoute.failed"));
    } finally {
      if (alternativeRouteRequestRef.current === requestId) {
        setAlternativeLoading(false);
      }
    }
  }

  // The answer (and its button) comes into view in the card by itself.
  useEffect(() => {
    if (!alternativeRoute && !alternativeError) return;
    otherRouteCardRef.current?.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [alternativeRoute, alternativeError]);

  // Both roads on the map, above the card. Standing still it stays; on the
  // move it is a short look before the map follows the traveller again.
  function showBothRoutes(route, start) {
    if (isSustainedMovement(movingStreakRef.current)) {
      showOtherRouteUntilRef.current = performance.now() + OTHER_ROUTE_LOOK_MS;
    } else {
      followLockRef.current = false;
      routePreviewHoldRef.current = true;
      routePreviewAnchorRef.current = { lat: start.lat, lng: start.lng };
    }
    const sheetHeight = mapContainerRef.current?.parentElement?.querySelector(".area-route-sheet")?.offsetHeight || 0;
    const mapHeight = mapRef.current?.getContainer?.().clientHeight || 0;
    safeFitBounds(mapRef.current, boundsAroundPoints([
      ...(route.geometry?.coordinates || []),
      ...routeCoordinatesRef.current,
    ]), {
      padding: { top: 170, bottom: Math.min(sheetHeight + 50, Math.max(120, mapHeight - 270)), left: 50, right: 60 },
      // Straight down: a tilted map would slide part of the roads under the card.
      pitch: 0,
      bearing: 0,
      duration: 800,
    });
  }

  function handleUseAlternativeRoute() {
    const route = (alternativeRouteRef.current || alternativeRoute)?.route;
    if (!route?.geometry || !mapRef.current) return;

    routeCoordinatesRef.current = route.geometry.coordinates || [];
    originalRouteRef.current = route;
    lastRouteSegmentIndexRef.current = 0;
    routeSnappedRef.current = false;
    rerouteFailedRef.current = false;
    showOtherRouteUntilRef.current = 0;
    routeStatusRef.current = "correct";
    setRouteStatusKey("correct");
    ownRoadRef.current = true;
    upsertRouteLayers(mapRef.current, route.geometry, ROUTE_STATUS.correct.color);
    paintTraffic(route);
    forgetAlternativeRoute();
    lastTrafficRef.current = null;
    refreshOwnTraffic({ now: true }).then(() => {
      if (liveRoutingRef.current?.on && originalRouteRef.current && !hasLiveTraffic(originalRouteRef.current)) showLiveMessage({ kind: "none" });
    });
    setRouteInfo((info) => ({
      ...info,
      distance: formatDistance(route.distanceMeters),
      duration: hasOperatorRoutePlan ? formatDuration(route.durationSeconds) : info?.duration,
      legs: route.legs || [],
      totalMeters: route.distanceMeters,
      remainingMeters: route.distanceMeters,
      raw: route,
    }));
    cardOpenedByHandRef.current = false;
    setNavigationSnap(snapForRouteUpdate());
    setTrafficInsight(getLiveTrafficInsight(trafficSnapshotsRef.current, route, "correct"));
    evaluateTrafficAhead({ force: true });
  }

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: getInitialMapStyle(),
      center: [initialCachedPosition.lng, initialCachedPosition.lat],
      zoom: 13,
      pitch: 35,
      bearing: 0,
      // Added below as the compact (i) button, without the "MapLibre" line.
      attributionControl: false,
      maxZoom: 20,
      fadeDuration: 0,
    });

    // Map credits (MapTiler and OpenStreetMap ask for them) behind the small
    // (i) button: shown only when tapped. MapLibre's own name is left out.
    map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
    map.once("load", () => {
      map.getContainer?.().querySelectorAll(".maplibregl-ctrl-attrib.maplibregl-compact-show")
        .forEach((node) => node.classList.remove("maplibregl-compact-show"));
    });
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "bottom-right");

    // Save the streets around the shown area for offline use, once the map
    // has settled (and again after moving far); quiet and in the background.
    let offlineSaveTimer = null;
    map.on("idle", () => {
      if (!offlineMaps) return;
      window.clearTimeout(offlineSaveTimer);
      offlineSaveTimer = window.setTimeout(() => {
        if (isMapGone(map)) return;
        const center = map.getCenter?.();
        if (center) saveAreaAround(map, { lat: center.lat, lng: center.lng }).catch(() => {});
      }, 2500);
    });
    map.addControl(new maplibregl.ScaleControl({ maxWidth: 110, unit: "metric" }), "bottom-left");

    const markUserInteractionStart = (event) => {
      if (!event?.originalEvent) return;
      if (userInteractionIdleTimerRef.current) window.clearTimeout(userInteractionIdleTimerRef.current);
      isUserInteractingRef.current = true;
      mapTouchedAtRef.current = performance.now();
      // A manual pan means the traveller wants to look around: release the
      // centre-lock until they tap recenter. Zoom/rotate/pitch keep following.
      if (event.type === "dragstart") followLockRef.current = false;
      lastUserPanAtRef.current = performance.now();
      if (edgeRecenterTimerRef.current) {
        window.clearTimeout(edgeRecenterTimerRef.current);
        edgeRecenterTimerRef.current = null;
      }
      onMapInteractionStartRef.current?.({ type: event.type });
    };

    const markUserInteractionEnd = (event) => {
      if (userInteractionIdleTimerRef.current) window.clearTimeout(userInteractionIdleTimerRef.current);
      const center = map.getCenter?.();
      if (center) {
        onMapInteractionEndRef.current?.({
          center: { lat: center.lat, lng: center.lng },
          type: event?.type || "interactionend",
        });
      }
      userInteractionIdleTimerRef.current = window.setTimeout(() => {
        isUserInteractingRef.current = false;
        userInteractionIdleTimerRef.current = null;
      }, 750);
      // After a manual pan settles, pull the traveller back on screen if the
      // gesture pushed their icon out to the edge.
      lastUserPanAtRef.current = performance.now();
      scheduleEdgeRecenterCheckRef.current?.();
    };

    map.on("dragstart", markUserInteractionStart);
    map.on("zoomstart", markUserInteractionStart);
    map.on("rotatestart", markUserInteractionStart);
    map.on("pitchstart", markUserInteractionStart);
    map.on("dragend", markUserInteractionEnd);
    map.on("zoomend", markUserInteractionEnd);
    map.on("rotateend", markUserInteractionEnd);
    map.on("pitchend", markUserInteractionEnd);

    const handleMapLoad = () => {
      mapEverLoadedRef.current = true;
      if (map.areTilesLoaded?.()) {
        setMapTilesLoading(false);
        setMapBlocked("");
      }
    };

    // `idle` fires once every visible tile for the current view has finished
    // loading and no animations are running - the reliable "map is fully
    // drawn" signal we use to clear the loading overlay.
    const handleMapIdle = () => {
      if (map.areTilesLoaded?.()) {
        mapEverLoadedRef.current = true;
        setMapTilesLoading(false);
        setMapBlocked("");
      }
    };

    const handleMapError = (event) => {
      // First choice: silently fall back from a failed MapTiler style to the
      // free OpenStreetMap raster tiles.
      if (isMapGone(map)) return;
      let hasOsmFallback = true;
      try {
        hasOsmFallback = Boolean(map.getSource("osm-tiles"));
      } catch {
        hasOsmFallback = true;
      }
      if (MAPTILER_KEY && isMapTilerRequestError(event) && !hasOsmFallback) {
        console.warn("MapTiler style could not load. Falling back to OpenStreetMap raster tiles.", event?.error);
        safeMapCall(map, "setStyle", getOsmRasterStyle());
        return;
      }

      // Otherwise, if tiles are failing because of the connection and the base
      // map has never managed to draw, surface a recoverable overlay. A map
      // that has already drawn keeps its partial view (MapLibre retries tiles
      // on the next move) rather than being hidden behind a full overlay.
      if (isTileNetworkError(event) && !mapEverLoadedRef.current) {
        holdBaseMapForConnection();
      }
    };

    map.on("load", handleMapLoad);
    map.on("idle", handleMapIdle);
    map.on("error", handleMapError);

    mapRef.current = map;
    onMapReady?.(map);

    userMarkerRef.current = new maplibregl.Marker({
      element: createLiveUserMarker(),
      anchor: "center",
    })
      .setLngLat([initialCachedPosition.lng, initialCachedPosition.lat])
      .addTo(map);
    markerRenderedPositionRef.current = initialCachedPosition;

    const operatorAnimations = operatorAnimationCancelRef.current;
    const operatorMarkers = operatorMarkersRef.current;
    const areaLocationMarkers = areaLocationMarkersRef.current;
    const reportMarkers = reportMarkersRef.current;
    const roadReportPins = roadReportPinsRef.current;
    const trafficMarkers = trafficMarkersRef.current;

    return () => {
      map.off("dragstart", markUserInteractionStart);
      map.off("zoomstart", markUserInteractionStart);
      map.off("rotatestart", markUserInteractionStart);
      map.off("pitchstart", markUserInteractionStart);
      map.off("dragend", markUserInteractionEnd);
      map.off("zoomend", markUserInteractionEnd);
      map.off("rotateend", markUserInteractionEnd);
      map.off("pitchend", markUserInteractionEnd);
      map.off("load", handleMapLoad);
      map.off("idle", handleMapIdle);
      map.off("error", handleMapError);
      if (userInteractionIdleTimerRef.current) window.clearTimeout(userInteractionIdleTimerRef.current);
      if (edgeRecenterTimerRef.current) window.clearTimeout(edgeRecenterTimerRef.current);
      markerAnimationCancelRef.current?.();
      operatorAnimations.forEach((cancel) => cancel?.());
      operatorAnimations.clear();
      if (rerouteTimerRef.current) window.clearTimeout(rerouteTimerRef.current);

      if (watchIdRef.current !== null) navigator.geolocation.clearWatch(watchIdRef.current);

      operatorMarkers.forEach((marker) => marker.remove());
      operatorMarkers.clear();
      areaLocationMarkers.forEach((marker) => marker.remove());
      areaLocationMarkers.clear();
      reportMarkers.forEach((marker) => marker.remove());
      reportMarkers.clear();
      roadReportPins.forEach((pin) => pin.marker.remove());
      roadReportPins.clear();
      trafficMarkers.forEach((marker) => marker.remove());
      trafficMarkers.clear();

      userMarkerRef.current?.remove();
      pickupMarkerRef.current?.remove();
      destinationMarkerRef.current?.remove();
      measurementStartMarkerRef.current?.remove();
      measurementEndMarkerRef.current?.remove();
      measurementLabelMarkerRef.current?.remove();

      stopTrafficFlight(map);
      setTrafficTag(map);
      // Nothing here may stop map.remove() from running: a map left alive keeps
      // its WebGL context, and iOS Safari refuses new contexts once a few are
      // leaked, so every later open would fail with "Failed to initialize WebGL".
      try {
        clearRouteLayers(map);
        clearMeasurementPreviewLayer(map);
        clearTrafficOverlayLayers(map);
        clearTrafficAheadRouteLayer(map);
        clearAlternativeRouteLayer(map);
      } catch (error) {
        console.warn("[KunThai] Map layer cleanup skipped", error);
      }
      map.__ktStylePending?.clear?.();

      try {
        map.remove();
      } catch (error) {
        console.warn("[KunThai] Map removal failed", error);
      }
      map.__ktRemoved = true;
      if (mapRef.current === map) mapRef.current = null;
      // The parent must not keep calling flyTo/getCenter on a removed map.
      onMapReady?.(null);
      userMarkerRef.current = null;
      pickupMarkerRef.current = null;
      destinationMarkerRef.current = null;
      measurementStartMarkerRef.current = null;
      measurementEndMarkerRef.current = null;
      measurementLabelMarkerRef.current = null;
      watchIdRef.current = null;
      markerRenderedPositionRef.current = null;
    };
  }, [initialCachedPosition, onMapReady]);

  // Manual/automatic base-map recovery: re-applies the map style so tiles are
  // re-fetched. Runs when the user taps "Retry map" or when the connection is
  // restored while the map was blocked.
  useEffect(() => {
    if (mapReloadKey === 0) return;
    const map = mapRef.current;
    if (!map) return;

    setMapBlocked("");
    setMapTilesLoading(true);
    try {
      map.setStyle(getInitialMapStyle());
    } catch (error) {
      console.warn("Map reload failed", error);
    }
    // A safety net: if tiles still have not drawn shortly after a reload, keep
    // the overlay honest about the connection instead of spinning forever.
    const timer = window.setTimeout(() => {
      if (!isMapGone(map) && !map.areTilesLoaded?.()) holdBaseMapForConnection();
    }, 9000);
    return () => window.clearTimeout(timer);
  }, [mapReloadKey]);

  // Keep the base map in step with the live connection: a map that has not
  // drawn yet waits in its loading state while offline, and reloads by itself
  // once the connection is back (as does a map showing the slow overlay).
  useEffect(() => {
    return subscribeToNetworkStatus((status) => {
      if (!status.online) {
        if (!mapEverLoadedRef.current) holdBaseMapForConnection();
        return;
      }
      const waiting = mapWaitingForConnectionRef.current;
      mapWaitingForConnectionRef.current = false;
      setMapBlocked((current) => {
        if (current || waiting) setMapReloadKey((value) => value + 1);
        return current;
      });
    });
  }, []);

  useEffect(() => {
    function handleOrientation(event) {
      const rawHeading =
        typeof event.webkitCompassHeading === "number"
          ? event.webkitCompassHeading
          : typeof event.alpha === "number"
            ? 360 - event.alpha
            : null;

      const nextHeading = normalizeBearing(rawHeading);
      if (nextHeading == null) return;

      publishHeadingUi(nextHeading);

      // Compass mode is unchanged: the map always faces the way the phone
      // faces. Smart mode normally follows the course being travelled, but
      // while the traveller is standing still there is no course to follow, so
      // the phone's own facing becomes the best direction to show — turning on
      // the spot turns the map with you.
      const cameraFollowsCompass =
        headingMode === "compass" ||
        (headingMode === "smart" &&
          !isTravellerMovingRef.current &&
          followLockRef.current &&
          !isUserInteractingRef.current &&
          !hasOperatorRoutePlanRef.current);

      if (
        cameraFollowsCompass &&
        userLocationRef.current &&
        !routeCoordinatesRef.current.length &&
        !viewTargetActiveRef.current
      ) {
        applySmartCamera(userLocationRef.current, null);
      }
    }

    async function startCompass() {
      try {
        const orientation = window.DeviceOrientationEvent;
        if (orientation?.requestPermission) {
          const permission = await orientation.requestPermission();
          if (permission !== "granted") return;
        }

        window.addEventListener("deviceorientation", handleOrientation, true);
      } catch (error) {
        console.warn("Compass heading is not available on this device.", error);
      }
    }

    if (headingMode !== "north") startCompass();

    return () => {
      window.removeEventListener("deviceorientation", handleOrientation, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- camera helpers read live refs so compass listeners do not churn while dragging.
  }, [headingMode]);

  useEffect(() => {
    if (!navigator.geolocation) {
      setDeviceLocationState("unavailable");
      publishGpsUi(i18nText("ui.literals.kae9f5265e65f", { value0: DEFAULT_CENTER.label }), null, { force: true });
      setUserLocation(DEFAULT_CENTER);
      userLocationRef.current = DEFAULT_CENTER;
      smoothedPositionRef.current = DEFAULT_CENTER;
      markerRenderedPositionRef.current = DEFAULT_CENTER;
      lastRawPositionRef.current = DEFAULT_CENTER;
      lastRawTimestampRef.current = Date.now();
      return;
    }

    publishGpsUi(t("urride.areaMap.gpsChecking"), null, { force: true });

    navigator.geolocation.getCurrentPosition(
      (position) => {
        // The high-accuracy watcher may have already delivered a newer fix
        // while this fast first-paint request was resolving.
        if (hasLiveDeviceFixRef.current) return;

        setDeviceLocationState("ready");
        const accuracy = Math.round(position.coords.accuracy || 0);
        const nextCenter = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          label: t("urride.areaMap.gpsYourArea"),
          accuracy,
        };

        cacheAreaViewPosition(nextCenter);
        publishGpsUi(t("urride.areaMap.gpsUsingArea"), accuracy, { force: true });
        setUserLocation(nextCenter);
        userLocationRef.current = nextCenter;
        smoothedPositionRef.current = nextCenter;
        markerRenderedPositionRef.current = nextCenter;
        lastRawPositionRef.current = nextCenter;
        lastRawTimestampRef.current = Date.now();
        hasLiveDeviceFixRef.current = true;
        publishLocationToParent(nextCenter, { force: true });
        // In place-view mode the camera belongs to the tapped location, so the
        // viewer's GPS updates the marker/position without recentering.
        if (shouldAutoCenterInitialAreaLocation({
          viewTargetActive: viewTargetActiveRef.current,
          followLockActive: followLockRef.current,
        })) {
          safeMapCall(mapRef.current, "easeTo", {
            center: [nextCenter.lng, nextCenter.lat],
            zoom: 15,
            duration: 520,
            essential: true,
          });
        }

        userMarkerRef.current?.setLngLat([nextCenter.lng, nextCenter.lat]);
      },
      () => {
        if (hasLiveDeviceFixRef.current) return;

        setDeviceLocationState("unavailable");
        const fallbackCenter = initialAreaCacheRef.current.position || DEFAULT_CENTER;
        publishGpsUi(
          initialAreaCacheRef.current.position
            ? t("urride.areaMap.cachedAreaReady")
            : t("urride.areaMap.gpsShowing", { area: DEFAULT_CENTER.label }),
          fallbackCenter.accuracy,
          { force: true },
        );
        setUserLocation(fallbackCenter);
        userLocationRef.current = fallbackCenter;
        smoothedPositionRef.current = fallbackCenter;
        markerRenderedPositionRef.current = fallbackCenter;
        // Keep the fallback visible, but do not treat it as a real GPS fix.
        // Otherwise the jump filter can reject every genuine watch update.
        lastRawPositionRef.current = null;
        lastRawTimestampRef.current = null;
        userMarkerRef.current?.setLngLat([fallbackCenter.lng, fallbackCenter.lat]);
        publishLocationToParent(fallbackCenter, { force: true });
      },
      {
        // Paint a recent/coarse device position quickly. The live watcher below
        // immediately refines it with high-accuracy updates.
        enableHighAccuracy: false,
        timeout: 3500,
        maximumAge: 60000,
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initial geolocation publishes through refs; rerunning on every helper recreation would duplicate GPS work.
  }, [onLocationResolved]);

  useEffect(() => {
    if (!active) return undefined;

    const restartVisibleLocationWatch = () => {
      if (document.visibilityState === "visible") {
        setLocationWatchRevision((current) => current + 1);
      }
    };

    document.addEventListener("visibilitychange", restartVisibleLocationWatch);
    window.addEventListener("online", restartVisibleLocationWatch);
    return () => {
      document.removeEventListener("visibilitychange", restartVisibleLocationWatch);
      window.removeEventListener("online", restartVisibleLocationWatch);
    };
  }, [active]);

  useEffect(() => {
    const current = markerRenderedPositionRef.current || smoothedPositionRef.current || userLocation || DEFAULT_CENTER;

    // Tapping recenter re-locks the camera to the traveller.
    followLockRef.current = true;
    routePreviewHoldRef.current = false;
    applySmartCamera(current, selectedLocation, lastRouteSegmentIndexRef.current, { force: true, turn: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- recenter should run only when the user taps the recenter button.
  }, [recenterSignal]);

  // Place buttons: show the person and what was found around them. Standing
  // still, the camera stays on this view (GPS does not pull it back); moving
  // or tapping locate returns to following.
  useEffect(() => {
    const map = mapRef.current;
    const bounds = toMapBounds(focusBoundsRequest?.bounds);
    if (isMapGone(map) || !bounds) return;

    // Same hold as a previewed destination: released once the traveller
    // really moves away from here, or by the locate button.
    followLockRef.current = false;
    routePreviewHoldRef.current = true;
    routePreviewAnchorRef.current = markerRenderedPositionRef.current || smoothedPositionRef.current || userLocationRef.current || null;
    safeFitBounds(map, bounds, {
      padding: { top: 170, bottom: 190, left: 70, right: 90 },
      maxZoom: 16,
      duration: focusBoundsRequest.duration ?? 900,
      essential: true,
      ...focusBoundsRequest.options,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per request key.
  }, [focusBoundsRequest?.key]);

  // The pinned place and the viewer together on the map, however far apart
  // (the user's rule for every map); the place alone while nothing is known
  // of where the viewer is.
  function frameViewTarget(map, point) {
    const known = userLocationRef.current && userLocationRef.current !== DEFAULT_CENTER ? toMapPoint(userLocationRef.current) : null;
    viewTargetFrameRef.current = { at: performance.now(), mine: Boolean(known), live: Boolean(known) && hasLiveDeviceFixRef.current };
    const both = known && safeFitBounds(map, boundsAroundPoints([point, known]), {
      padding: { top: 150, bottom: 190, left: 70, right: 70 },
      maxZoom: 17,
      // No frames are drawn before the style is in: go there at once.
      duration: isMapStyleReady(map) ? 900 : 0,
      essential: true,
    });
    if (!both) safeMapCall(map, "flyTo", { center: [point.lng, point.lat], zoom: 15.5, essential: true });
  }

  // The viewer's position arrived (or replaced the last known one) after the
  // place was shown: take them in too, unless they have moved the map since.
  useEffect(() => {
    const map = mapRef.current;
    const point = toMapPoint(viewTarget);
    const frame = viewTargetFrameRef.current;
    if (!map || !point || !viewTargetActiveRef.current || !frame.at || !userLocation || userLocation === DEFAULT_CENTER) return;
    if (mapTouchedAtRef.current > frame.at) return;
    if (frame.mine && (frame.live || !hasLiveDeviceFixRef.current)) return;
    frameViewTarget(map, point);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs as the viewer's position arrives.
  }, [userLocation]);

  // Place-view: pin a tapped location (e.g. a UrFeed post's location) and
  // show it with the viewer instead of following the viewer. The viewer's GPS
  // keeps updating the user marker, but the camera stays on the two.
  useEffect(() => {
    const map = mapRef.current;
    const point = toMapPoint(viewTarget);

    viewTargetActiveRef.current = Boolean(point);

    viewTargetMarkerRef.current?.remove();
    viewTargetMarkerRef.current = null;

    if (!point || !map) return undefined;

    // Release the traveller centre-lock so live GPS never drags the camera away
    // from the pinned place.
    followLockRef.current = false;

    viewTargetMarkerRef.current = new maplibregl.Marker({
      element: createLabeledMarker(t("urride.areaMap.markerLocation"), "#2563eb"),
      anchor: "center",
    })
      .setLngLat([point.lng, point.lat])
      .addTo(map);

    frameViewTarget(map, point);

    return () => {
      viewTargetMarkerRef.current?.remove();
      viewTargetMarkerRef.current = null;
    };
  }, [viewTarget, mapTilesLoading]);

  useEffect(() => {
    routeInfoRef.current = routeInfo;
  }, [routeInfo]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;

    const origin = normalizeRoutePreviewPoint(measurementPreview?.origin);
    const destination = normalizeRoutePreviewPoint(measurementPreview?.destination);

    measurementStartMarkerRef.current?.remove();
    measurementEndMarkerRef.current?.remove();
    measurementLabelMarkerRef.current?.remove();
    measurementStartMarkerRef.current = null;
    measurementEndMarkerRef.current = null;
    measurementLabelMarkerRef.current = null;

    if (!origin || !destination) {
      clearMeasurementPreviewLayer(map);
      return undefined;
    }

    let cancelled = false;
    const previewCoordinates = getMeasurementPreviewCoordinates(origin, destination, measurementPreview?.geometry);
    const midpoint = getCoordinateMidpoint(previewCoordinates, {
      lat: (origin.lat + destination.lat) / 2,
      lng: (origin.lng + destination.lng) / 2,
    });

    setRouteInfo(null);
    setRouteError("");
    setRouteLoading(false);
    routeCoordinatesRef.current = [];
    clearRouteLayers(map);
    clearAlternativeRouteLayer(map);
    publishTrafficAhead(null, { force: true });

    waitForMapStyle(map).then(() => {
      if (cancelled) return;

      upsertMeasurementPreviewLayer(map, previewCoordinates);

      measurementStartMarkerRef.current = new maplibregl.Marker({
        element: createLabeledMarker("START", "#16a34a"),
        anchor: "center",
      })
        .setLngLat([origin.lng, origin.lat])
        .addTo(map);

      measurementEndMarkerRef.current = new maplibregl.Marker({
        element: createLabeledMarker("1 KM POINT", "#2563eb"),
        anchor: "center",
      })
        .setLngLat([destination.lng, destination.lat])
        .addTo(map);

      measurementLabelMarkerRef.current = new maplibregl.Marker({
        element: createMeasurementLabel(measurementPreview?.label || "1 KM"),
        anchor: "center",
      })
        .setLngLat([midpoint.lng, midpoint.lat])
        .addTo(map);

      const bounds = boundsAroundPoints([...previewCoordinates, origin, destination]);

      safeFitBounds(map, bounds, {
        padding: { top: 150, bottom: 190, left: 70, right: 70 },
        duration: 900,
        maxZoom: 16.8,
      });
    });

    return () => {
      cancelled = true;
      measurementStartMarkerRef.current?.remove();
      measurementEndMarkerRef.current?.remove();
      measurementLabelMarkerRef.current?.remove();
      measurementStartMarkerRef.current = null;
      measurementEndMarkerRef.current = null;
      measurementLabelMarkerRef.current = null;
      clearMeasurementPreviewLayer(map);
    };
  }, [measurementPreview]);

  useEffect(() => {
    trafficSnapshotsRef.current = trafficSnapshots;
    setTrafficInsight((current) => {
      const next = getLiveTrafficInsight(trafficSnapshots, routeInfoRef.current?.raw || null, routeStatusRef.current);
      return next.label === current?.label && next.detail === current?.detail ? current : next;
    });
    if (routeCoordinatesRef.current.length) evaluateTrafficAhead({ force: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- traffic-ahead evaluation reads route/user refs without resubscribing map listeners.
  }, [trafficSnapshots, routeStatusKey]);

  useEffect(() => {
    let cancelled = false;
    const cameraTimers = [];

    function scheduleCameraMove(callback, delayMs) {
      const timerId = window.setTimeout(() => {
        if (!cancelled) callback();
      }, delayMs);
      cameraTimers.push(timerId);
    }

    async function drawRoute() {
      if (!selectedLocation) {
        // No destination: nothing to preview any more.
        setRouteCardHeld(false);
        liveRoutingRef.current?.trip.finish();
        showLiveMessage(null);
        lastDrawnDestinationKeyRef.current = "";
        routePreviewHoldRef.current = false;
        routePreviewAnchorRef.current = null;
        return;
      }
      if (!mapRef.current) return;
      routeRequestIdRef.current += 1;
      rerouteFailedRef.current = false;

      const routeStart =
        routeStartOverrideRef.current ||
        smoothedPositionRef.current ||
        userLocationRef.current ||
        markerRenderedPositionRef.current ||
        DEFAULT_CENTER;
      const routeTarget = operatorDropoff || selectedLocation;
      const map = mapRef.current;

      setRouteError("");
      setRescueMessage("");
      setRouteLoading(true);
      setRouteInfo({
        from: userLocationRef.current ? t("urride.areaMap.fromCurrentLocation") : DEFAULT_CENTER.label,
        pickup: operatorPickup?.address || operatorPickup?.name,
        to: placeDisplayLabel(routeTarget) || t("urride.areaMap.selectedDestination"),
        distance: t("urride.areaMap.findingRoute"),
        duration: "...",
        routePlan: hasOperatorRoutePlan,
      });
      setRouteStatusKey("correct");
      routeStatusRef.current = "correct";
      setNavigationSnap(snapForRouteUpdate());
      forgetAlternativeRoute();
      lastRouteSegmentIndexRef.current = 0;
      arrivalReachedRef.current = false;
      // A fresh route means a fresh trip: the ETA stays hidden until the
      // traveller actually starts moving again, and the camera re-locks to
      // keep them centred.
      hasStartedMovingRef.current = false;
      lastMovingSpeedRef.current = 0;
      liveSpeedRef.current = 0;
      topSpeedRef.current = 0;
      lastProgressUiAtRef.current = 0;
      routeSnappedRef.current = false;
      // A new destination picked while standing still is a preview: the camera
      // shows the route and stays there until the traveller sets off. A redraw
      // for the same destination (Save me) keeps following as before.
      const destinationKey = `${routeTarget.lat},${routeTarget.lng}`;
      const isNewDestination = destinationKey !== lastDrawnDestinationKeyRef.current;
      if (isNewDestination) {
        pickupPassedRef.current = Boolean(routePlan?.pickupDone);
        etaSecondsRef.current = null;
        lastTrafficRef.current = null;
        pausedLiveRouteRef.current = null;
        saidReportsRef.current.clear();
        showLiveMessage(null);
      }
      ownRoadRef.current = false;
      routeAnnouncedRef.current = false;
      lastDrawnDestinationKeyRef.current = destinationKey;
      const previewOnly = !isSustainedMovement(movingStreakRef.current)
        && (isNewDestination || routePreviewHoldRef.current);
      if (previewOnly && !routePreviewHoldRef.current) routePreviewAnchorRef.current = { ...routeStart };
      if (!previewOnly) routePreviewAnchorRef.current = null;

      // A new destination: the card stays back until the line has drawn
      // itself, while the dot glows where the line will start.
      const holdCard = isNewDestination && !prefersReducedMotion();
      let routeArrived = false;
      setRouteCardHeld(holdCard);
      if (holdCard) {
        showRouteWaiting(map, routeStart);
        scheduleCameraMove(() => {
          if (!routeArrived) setRouteCardHeld(false);
        }, ROUTE_CARD_WAIT_LIMIT_MS);
      } else {
        clearRouteWaiting(map);
      }
      routePreviewHoldRef.current = previewOnly;
      followLockRef.current = !previewOnly;

      pickupMarkerRef.current?.remove();
      destinationMarkerRef.current?.remove();

      if (operatorPickup) {
        pickupMarkerRef.current = new maplibregl.Marker({
          element: createLabeledMarker(t("urride.areaMap.markerPickup"), "#059669"),
          anchor: "center",
        })
          .setLngLat([operatorPickup.lng, operatorPickup.lat])
          .addTo(map);
      }

      const destinationMarkerLabel = hasOperatorRoutePlan
        ? t("urride.areaMap.markerDropoff")
        : selectedLocation.type === "seller"
          ? t("urride.areaMap.markerStore")
          : t("urride.areaMap.markerDestination");

      destinationMarkerRef.current = new maplibregl.Marker({
        element: createLabeledMarker(destinationMarkerLabel, "#2563eb"),
        anchor: "center",
      })
        .setLngLat([routeTarget.lng, routeTarget.lat])
        .addTo(map);

      await waitForMapStyle(map);

      // Where the person is is still being found: this line is drawn again from
      // the real place in a moment, and only that one is asked for live.
      const asked = await askForRoute(routeStart, { live: deviceLocationState !== "checking" });
      const { route } = asked;

      if (cancelled) return;
      routeArrived = true;

      routeCoordinatesRef.current = route.geometry.coordinates || [];
      originalRouteRef.current = route;
      noteRouteFetched(routeStart);

      // A new destination: the line goes on the map hidden and draws itself
      // from here to there (through the pickup). A redraw of the same route
      // appears at once.
      const routeLine = Array.isArray(route.geometry?.coordinates) ? route.geometry.coordinates : [];
      // With live traffic the map flies along it instead, once for each trip.
      const flies = asked.live && previewOnly && !prefersReducedMotion() && flownDestinationRef.current !== destinationKey;
      if (flies) flownDestinationRef.current = destinationKey;
      const revealing = !flies && isNewDestination && routeLine.length >= 2 && !prefersReducedMotion();
      const revealMs = revealDurationMs({ withPickup: hasOperatorRoutePlan });
      setTrafficTag(map);
      upsertRouteLayers(map, route.geometry, ROUTE_STATUS.correct.color, { hidden: revealing || flies });
      if (!revealing && !flies) paintTraffic(route);

      const bounds = boundsAroundPoints([
        ...(Array.isArray(route.geometry?.coordinates) ? route.geometry.coordinates : []),
        routeStart,
        operatorPickup,
        routeTarget,
      ]);

      const fitRouteBounds = () => safeFitBounds(map, bounds, {
        padding: hasOperatorRoutePlan
          ? { top: 150, bottom: 290, left: 80, right: 80 }
          : { top: 140, bottom: 230, left: 70, right: 70 },
        duration: 900,
      });

      if (flies) {
        flyAlongRoute(asked);
      } else if (revealing) {
        // The camera shows the whole trip, a little wider for a passenger's
        // trip; the line draws across it; then the camera closes in.
        const widen = hasOperatorRoutePlan ? 36 : 0;
        safeFitBounds(map, bounds, {
          padding: hasOperatorRoutePlan
            ? { top: 150 + widen, bottom: 290 + widen, left: 80 + widen, right: 80 + widen }
            : { top: 140, bottom: 230, left: 70, right: 70 },
          duration: 900,
        });
        scheduleCameraMove(() => {
          const started = startRouteReveal(map, {
            coordinates: routeLine,
            durationMs: revealMs,
            stops: [
              ...(operatorPickup ? [{ point: operatorPickup, onReach: () => arrivePin(pickupMarkerRef.current?.getElement()) }] : []),
              { atEnd: true, onReach: () => arrivePin(destinationMarkerRef.current?.getElement()) },
            ],
          });
          if (!started) {
            clearRouteWaiting(map);
            upsertRouteLayers(map, route.geometry, ROUTE_STATUS.correct.color);
          }
        }, ROUTE_REVEAL_DELAY_MS);
        const revealEnd = ROUTE_REVEAL_DELAY_MS + revealMs;
        // Slow stretches show once the line is there, unless it was replaced.
        scheduleCameraMove(() => {
          if (originalRouteRef.current !== route) return;
          paintTraffic(route);
          announceRoute(asked);
        }, revealEnd + 100);
        // The card rises once the line is done; on a passenger's trip, after
        // the camera has closed in on the three points.
        scheduleCameraMove(() => setRouteCardHeld(false), revealEnd + (hasOperatorRoutePlan ? 1100 : 150));
        if (hasOperatorRoutePlan) {
          scheduleCameraMove(fitRouteBounds, revealEnd + 200);
        } else {
          scheduleCameraMove(() => {
            if (!routePreviewHoldRef.current) applySmartCamera(routeStart, routeTarget, 0, { force: true, turn: true });
          }, revealEnd + 450);
        }
      } else if (hasOperatorRoutePlan) {
        clearRouteWaiting(map);
        setRouteCardHeld(false);
        [routeStart, operatorPickup, routeTarget].map(toMapPoint).filter(Boolean).forEach((point, index) => {
          scheduleCameraMove(() => {
            safeMapCall(map, "flyTo", {
              center: [point.lng, point.lat],
              zoom: index === 0 ? 15 : 15.5,
              duration: 650,
              essential: true,
            });
          }, index * 760);
        });
        scheduleCameraMove(fitRouteBounds, 2450);
      } else {
        clearRouteWaiting(map);
        setRouteCardHeld(false);
        fitRouteBounds();
        window.setTimeout(() => {
          if (!cancelled && !routePreviewHoldRef.current) applySmartCamera(routeStart, routeTarget, 0, { force: true, turn: true });
        }, 950);
      }

      setRouteInfo({
        from: userLocationRef.current ? t("urride.areaMap.fromCurrentLocation") : DEFAULT_CENTER.label,
        pickup: operatorPickup?.address || operatorPickup?.name,
        to: placeDisplayLabel(routeTarget),
        distance: formatDistance(route.distanceMeters),
        // Without live traffic the ETA is withheld until movement is detected:
        // the routing engine's static duration is not trustworthy for a live
        // traveller, so we compute it from real GPS speed instead.
        duration: hasOperatorRoutePlan || knowsTravelTime(route) ? formatDuration(route.durationSeconds) : t("urride.areaMap.etaPlaceholder"),
        legs: route.legs || [],
        routePlan: hasOperatorRoutePlan,
        totalMeters: route.distanceMeters,
        remainingMeters: route.distanceMeters,
        raw: route,
      });
      setTrafficInsight(getLiveTrafficInsight(trafficSnapshotsRef.current, route, "correct"));
      evaluateTrafficAhead({ force: true });
      setRouteLoading(false);
      routeStartOverrideRef.current = null;
      if (!flies && !revealing) announceRoute(asked);
    }

    drawRoute().catch((error) => {
      if (cancelled) return;
      clearRouteWaiting(mapRef.current);
      setRouteCardHeld(false);
      routeStartOverrideRef.current = null;
      routeCoordinatesRef.current = [];
      originalRouteRef.current = null;
      publishTrafficAhead(null, { force: true });
      clearAlternativeRouteLayer(mapRef.current);
      clearRouteLayers(mapRef.current);
      setRouteLoading(false);
      setRouteStatusKey("wrong");
      routeStatusRef.current = "wrong";
      setRouteInfo({
        from: userLocationRef.current ? t("urride.areaMap.fromCurrentLocation") : DEFAULT_CENTER.label,
        pickup: operatorPickup?.address || operatorPickup?.name,
        to: operatorDropoff?.address || placeDisplayLabel(selectedLocation) || t("urride.areaMap.selectedDestination"),
        distance: t("urride.areaMap.routeUnavailable"),
        duration: t("urride.areaMap.tryAgain"),
        routePlan: hasOperatorRoutePlan,
      });
      setNavigationSnap("half");
      // No line between them, but both places are still shown.
      const from = toMapPoint(smoothedPositionRef.current || userLocationRef.current);
      const to = toMapPoint(operatorDropoff || selectedLocation);
      if (from && to && !isSustainedMovement(movingStreakRef.current)) {
        followLockRef.current = false;
        routePreviewHoldRef.current = true;
        safeFitBounds(mapRef.current, boundsAroundPoints([from, to, operatorPickup]), {
          padding: { top: 140, bottom: 230, left: 70, right: 70 },
          maxZoom: 17,
          duration: 700,
        });
      }
      const routeMessage = inlineErrorMessage(error, t("urride.areaMap.routeErrorFallback"));
      setRouteError(routeMessage);
      // An empty message means the connection was lost, which the global
      // network toast has already announced.
      if (routeMessage) {
        showToast("Route couldn't be drawn", "warning", {
          title: t("urride.areaMap.routeToastTitle"),
        });
      }
    });

    return () => {
      cancelled = true;
      cameraTimers.forEach((timerId) => window.clearTimeout(timerId));
      dropFlight();
      stopRouteReveal(mapRef.current);
      clearRouteWaiting(mapRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- route drawing is keyed by destination/reroute only; camera helpers read current refs.
  }, [deviceLocationState, routePlan, selectedLocation, rerouteKey]);

  useEffect(() => {
    if (!active) {
      if (watchIdRef.current !== null) {
        navigator.geolocation?.clearWatch?.(watchIdRef.current);
        watchIdRef.current = null;
      }
      return undefined;
    }
    if (!navigator.geolocation || !mapRef.current) return;

    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }

    watchIdRef.current = navigator.geolocation.watchPosition(
      (position) => {
        if (rescueActiveRef.current) return;
        const accuracy = Math.round(position.coords.accuracy || 0);
        const hadLiveFix = hasLiveDeviceFixRef.current;
        liveAccuracyRef.current = accuracy > 0 ? accuracy : Infinity;

        if (!shouldAcceptAreaLocationAccuracy(accuracy, { hasLiveFix: hadLiveFix })) {
          publishGpsUi(t("urride.areaMap.gpsWeak", { m: accuracy }), accuracy);
          return;
        }

        setDeviceLocationState("ready");

        const rawLivePosition = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          label: t("urride.areaMap.liveCurrentLocation"),
          accuracy,
          heading: position.coords.heading,
          speed: position.coords.speed,
        };

        const gpsHeading = normalizeBearing(position.coords.heading);
        if (gpsHeading != null && position.coords.speed != null && position.coords.speed > 0.7) {
          publishHeadingUi(gpsHeading);
        }

        const previousRawPosition = lastRawPositionRef.current;
        const previousRawTimestamp = lastRawTimestampRef.current;
        const now = Date.now();
        const elapsedMs = previousRawTimestamp ? now - previousRawTimestamp : 1000;

        if (isImplausibleAreaLocationJump(previousRawPosition, rawLivePosition, {
          hasLiveFix: hadLiveFix,
          elapsedMs,
          jumpDistanceMeters: GPS_SETTINGS.jumpDistanceMeters,
          maxSpeedMetersPerSecond: GPS_SETTINGS.maxRoadSpeedMetersPerSecond,
        })) {
          publishGpsUi(t("urride.areaMap.gpsJump", { m: accuracy }), accuracy);
          return;
        }

        // Live speed estimate that powers the ETA. Prefer the device's own
        // speed reading; a fix without one gets distance-over-time between
        // fixes when that is more than GPS noise (areaLocationTracking.fixSpeedMps).
        const instantSpeed = fixSpeedMps({
          reportedSpeed: position.coords.speed,
          previous: previousRawPosition,
          next: rawLivePosition,
          elapsedMs,
        });
        liveSpeedRef.current = liveSpeedRef.current > 0
          ? lerp(liveSpeedRef.current, instantSpeed, NAV_MOVEMENT_SETTINGS.speedSmoothing)
          : instantSpeed;
        if (liveSpeedRef.current >= NAV_MOVEMENT_SETTINGS.movingSpeedMps) {
          lastMovingSpeedRef.current = liveSpeedRef.current;
        }

        // Course over ground. The device's own heading is used when it reports
        // one; otherwise the direction is measured between consecutive fixes.
        // Either way it is smoothed circularly, so the camera follows a bend
        // instead of stepping around it.
        isTravellerMovingRef.current = instantSpeed >= HEADING_SETTINGS.movingSpeedMps;
        movingStreakRef.current = nextMovingStreak(movingStreakRef.current, isTravellerMovingRef.current);
        const travelMeters = previousRawPosition
          ? distanceInMeters(previousRawPosition, rawLivePosition)
          : 0;
        if (isTravellerMovingRef.current && travelMeters >= HEADING_SETTINGS.minTravelMeters) {
          const measuredBearing = gpsHeading != null
            ? gpsHeading
            : bearingBetweenPoints(previousRawPosition, rawLivePosition);
          travelBearingRef.current = smoothBearing(
            travelBearingRef.current,
            measuredBearing,
            HEADING_SETTINGS.smoothing,
          );
          travelBearingAtRef.current = now;
          publishHeadingUi(travelBearingRef.current);
        }

        // For the road's speed, worked out on the phone, and "Still there?".
        noteRoadPosition("map", position);
        onRoadPositionRef.current?.({
          lat: rawLivePosition.lat,
          lng: rawLivePosition.lng,
          accuracy,
          heading: isTravellerMovingRef.current ? travelBearingRef.current : null,
          at: now,
        });

        lastRawPositionRef.current = rawLivePosition;
        lastRawTimestampRef.current = now;
        hasLiveDeviceFixRef.current = true;
        if (now - lastPositionCacheAtRef.current >= 4000) {
          cacheAreaViewPosition(rawLivePosition);
          lastPositionCacheAtRef.current = now;
        }

        const previousSmoothedPosition = hadLiveFix
          ? smoothedPositionRef.current || userLocationRef.current || rawLivePosition
          : rawLivePosition;
        const livePosition = hadLiveFix
          ? getSmoothedPosition(previousSmoothedPosition, rawLivePosition, elapsedMs)
          : rawLivePosition;
        const movedMeters = distanceInMeters(previousSmoothedPosition, livePosition);

        if (movedMeters <= GPS_SETTINGS.ignoreTinyMoveMeters && instantSpeed < 0.45 && !markerLedRef.current) {
          publishGpsUi(null, accuracy);
          return;
        }

        publishGpsUi(
          accuracy > GPS_SETTINGS.lowAccuracyWarningMeters
            ? t("urride.areaMap.gpsLow", { m: accuracy })
            : t("urride.areaMap.gpsLive"),
          accuracy,
        );
        userLocationRef.current = livePosition;
        publishLocationToParent(livePosition, { force: !hadLiveFix });

        // Snap the DISPLAYED marker to the route line when the traveller is on
        // it (within GPS error), so the icon rides the route instead of
        // drifting beside it. The true position still drives logic below.
        const routeCoordinates = routeCoordinatesRef.current;
        const nearestOnRoute = routeCoordinates.length
          ? getNearestPointOnRoute(rawLivePosition, routeCoordinates, lastRouteSegmentIndexRef.current)
          : null;
        const effectiveRouteDistance = nearestOnRoute
          ? Math.max(0, nearestOnRoute.distance - accuracy * NAV_SNAP_SETTINGS.accuracyDiscount)
          : Infinity;
        // Hysteresis stops the marker wobbling between the route line and the
        // raw GPS point when the fix hovers around the snap boundary: engage the
        // snap at a tight threshold, release it only once clearly off-route.
        const shouldSnapToRoute = nearestOnRoute != null && (
          effectiveRouteDistance <= NAV_SNAP_SETTINGS.snapMeters ||
          (routeSnappedRef.current && effectiveRouteDistance <= NAV_SNAP_SETTINGS.snapReleaseMeters)
        );
        routeSnappedRef.current = shouldSnapToRoute;
        // Raw GPS remains authoritative for off-route safety checks, but the
        // visible marker projects the already-smoothed position onto the
        // route. Projecting the raw fix here used to let the icon leap several
        // metres ahead of its own motion smoothing at every GPS update.
        const displayedNearestOnRoute = shouldSnapToRoute
          ? getNearestPointOnRoute(
              livePosition,
              routeCoordinates,
              nearestOnRoute?.segmentIndex ?? lastRouteSegmentIndexRef.current,
            )
          : null;
        const onRouteProjection = shouldSnapToRoute ? (displayedNearestOnRoute || nearestOnRoute) : null;
        const fixTarget = onRouteProjection
          ? { ...livePosition, lat: onRouteProjection.point.lat, lng: onRouteProjection.point.lng }
          : livePosition;
        const markerStartPosition =
          markerRenderedPositionRef.current ||
          getMarkerPosition(userMarkerRef.current, previousSmoothedPosition) ||
          previousSmoothedPosition;
        const motionDuration = getAreaLocationMotionDuration(
          elapsedMs,
          distanceInMeters(markerStartPosition, fixTarget),
        );

        // Moving: show the icon where the traveller is now, not where the
        // fix was. The glide ends where they will be when it ends: the fix
        // moved on by speed x (the fix's age + the glide), along the route
        // when on one, otherwise along the direction of travel
        // (areaLocationTracking.motionLeadMeters). The phone's own speed
        // reading is quick and accurate, so it is used as it is; a speed
        // worked out between fixes is noisier, so the lower of it and the
        // smoothed speed is used, and braking does not overshoot.
        const phoneReportedSpeed = position.coords.speed != null && Number.isFinite(Number(position.coords.speed));
        const leadSpeed = phoneReportedSpeed ? instantSpeed : Math.min(liveSpeedRef.current, instantSpeed);
        const leadDirection = gpsHeading != null && instantSpeed >= HEADING_SETTINGS.movingSpeedMps
          ? gpsHeading
          : travelBearingRef.current != null && now - travelBearingAtRef.current <= 3_000
            ? travelBearingRef.current
            : null;
        const lead = isSustainedMovement(movingStreakRef.current)
          ? motionLeadMeters({
              speedMps: leadSpeed,
              fixAgeMs: fixAgeMs(position.timestamp, now),
              glideMs: motionDuration,
              onRoute: Boolean(onRouteProjection),
            })
          : 0;
        const ledOnRoute = onRouteProjection && lead > 0
          ? advanceAlongRoute(routeCoordinates, onRouteProjection, lead)
          : onRouteProjection;
        const markerTarget = ledOnRoute
          ? { ...livePosition, lat: ledOnRoute.point.lat, lng: ledOnRoute.point.lng }
          : lead > 0 && leadDirection != null
            ? pointAhead(livePosition, leadDirection, lead)
            : livePosition;
        markerLedRef.current = lead > 0 && (Boolean(onRouteProjection) || leadDirection != null);
        const navigationSegmentIndex = displayedNearestOnRoute?.segmentIndex
          ?? nearestOnRoute?.segmentIndex;

        // On the route, glide along the road between the two points (through
        // its corners); anywhere else, straight.
        let routeGlidePath = null;
        if (ledOnRoute) {
          const startOnRoute = getNearestPointOnRoute(
            markerStartPosition,
            routeCoordinates,
            lastRouteSegmentIndexRef.current,
          );
          if (startOnRoute && startOnRoute.distance <= AREA_ROUTE_MOTION.onRouteToleranceMeters) {
            routeGlidePath = routePathBetween(routeCoordinates, startOnRoute, ledOnRoute);
          }
        }
        const onMarkerFrame = (renderedPosition) => {
          markerRenderedPositionRef.current = renderedPosition;
          // Catch the icon before it slides off screen — either because the
          // camera fell behind a fast move, or because a manual pan left it
          // near the edge.
          keepTravellerOnScreen(renderedPosition);
        };

        markerAnimationCancelRef.current?.();
        markerAnimationCancelRef.current = routeGlidePath
          ? animateMarkerAlongPath(userMarkerRef.current, routeGlidePath, motionDuration, onMarkerFrame)
          : animateMarkerTo(
              userMarkerRef.current,
              markerStartPosition,
              markerTarget,
              motionDuration,
              onMarkerFrame,
              // Constant velocity: each fix's glide is routinely interrupted and
              // re-targeted by the next fix, so a linear curve keeps the marker's
              // speed continuous across that seam instead of braking to a halt and
              // lurching forward again every second.
              linear,
            );

        smoothedPositionRef.current = livePosition;

        // A destination previewed while standing still keeps the camera until
        // the traveller actually sets off.
        const sustainedMoving = isSustainedMovement(movingStreakRef.current);
        if (routePreviewHoldRef.current && shouldReleaseRoutePreview({
          anchor: routePreviewAnchorRef.current,
          position: rawLivePosition,
          sustainedMoving,
        })) {
          routePreviewHoldRef.current = false;
          followLockRef.current = true;
        }

        // Smoothly re-centre the map on the marker's target using the exact
        // same motion timeline, keeping the map gliding underneath the icon.
        // Only while moving: standing still, the camera stays wherever the
        // person put it (a search, the fleets view) until they tap locate.
        if (!isUserInteractingRef.current && sustainedMoving && !routePreviewHoldRef.current) {
          followTravellerCamera(markerTarget, navigationSegmentIndex, motionDuration);
        }

        if (routeCoordinates.length) {
          const nearestRouteInfo = {
            distance: nearestOnRoute?.distance ?? Infinity,
            segmentIndex: navigationSegmentIndex ?? 0,
          };
          if (operatorPickup && !pickupPassedRef.current && distanceInMeters(rawLivePosition, operatorPickup) <= GPS_SETTINGS.pickupMeters) {
            pickupPassedRef.current = true;
            shareDrawnTripRoute();
          }
          const distanceToDestination = selectedLocation?.lat
            ? distanceInMeters(rawLivePosition, selectedLocation)
            : Infinity;

          if (distanceToDestination <= GPS_SETTINGS.arrivalMeters && !arrivalReachedRef.current) {
            arrivalReachedRef.current = true;
            liveRoutingRef.current?.trip.finish();
            clearPendingReroute();
            publishTrafficAhead(null, { force: true });
            routeStatusRef.current = "correct";
            setRouteStatusKey("correct");
            setRouteLineColor(mapRef.current, ROUTE_STATUS.correct.color);
            setLocationStatus(t("urride.areaMap.gpsArrived"));
            setNavigationSnap("half");
            setRouteInfo((current) =>
              current
                ? {
                    ...current,
                    distance: "0 m",
                    duration: t("urride.areaMap.arrived"),
                  }
                : current,
            );
            return;
          }

          // Count the remaining distance and ETA down as the traveller
          // progresses along the drawn route.
          const remainingMeters = getRemainingRouteMeters(
            markerTarget,
            routeCoordinatesRef.current,
            nearestRouteInfo.segmentIndex,
          );
          publishLiveRouteProgress(remainingMeters);
          shareTripPosition(rawLivePosition, remainingMeters);

          const isMovingBackward =
            nearestRouteInfo.segmentIndex + GPS_SETTINGS.progressBacktrackSegments <
            lastRouteSegmentIndexRef.current;

          if (!isMovingBackward) {
            lastRouteSegmentIndexRef.current = Math.max(
              lastRouteSegmentIndexRef.current,
              nearestRouteInfo.segmentIndex,
            );
          }

          // Judge "off route" on the GPS-uncertainty-discounted distance so a
          // noisy fix on the exact route is not wrongly flagged as off-route.
          const rawStatusKey = getRouteStatus(effectiveRouteDistance, isMovingBackward);
          // Off the drawn route reads as "checking" while a new route is worked
          // out in the background; "wrong" only when none could be found.
          const nextStatusKey = displayedRouteStatus(rawStatusKey, { rerouteFailed: rerouteFailedRef.current });

          if (nextStatusKey !== routeStatusRef.current) {
            routeStatusRef.current = nextStatusKey;
            setRouteStatusKey(nextStatusKey);

            if (nextStatusKey === "warning" || nextStatusKey === "wrong") {
              openNavigationForProblem();
            }
          }

          if (rawStatusKey === "correct") {
            clearPendingReroute();
            rerouteFailedRef.current = false;
          } else if (rawStatusKey === "wrong") {
            scheduleRerouteFrom(rawLivePosition, effectiveRouteDistance);
          } else {
            clearPendingReroute();
          }

          setRouteLineColor(mapRef.current, ROUTE_STATUS[nextStatusKey].color);
          if (nextStatusKey === "correct") {
            collapseNavigationOnRoute();
            setRescueMessage("");
          } else if (nextStatusKey !== "checking") {
            // "Checking" works quietly; the card opens only for a real problem,
            // and stays collapsed if the person collapsed it.
            openNavigationForProblem();
          }
          setTrafficInsight((current) => {
            const next = getLiveTrafficInsight(
              trafficSnapshotsRef.current,
              routeInfoRef.current?.raw || null,
              nextStatusKey,
            );
            return next.label === current?.label ? current : next;
          });
          evaluateTrafficAhead();
          // Centring already ran above via followTravellerCamera using this
          // frame's marker target, so no extra camera nudge is needed here.
        }
      },
      () => {
        setDeviceLocationState((current) => current === "ready" ? current : "unavailable");
        if (!hasLiveDeviceFixRef.current) {
          publishGpsUi(t("urride.areaMap.gpsPermission"), null, { force: true });
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 500,
        timeout: 12000,
      },
    );

    return () => {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the GPS watcher stays stable except when user-facing navigation modes change.
  }, [active, focusMode, headingMode, locationWatchRevision, onLocationResolved, routePlan, selectedLocation]);

  useEffect(() => {
    if (!active || !mapRef.current) return undefined;
    const frame = window.requestAnimationFrame(() => mapRef.current?.resize?.());
    return () => window.cancelAnimationFrame(frame);
  }, [active]);

  // Turning the phone changes the viewport's shape, so the canvas is resized
  // and the camera re-applied: the traveller stays centred and the view keeps
  // facing the way they are actually going instead of being left pointing the
  // way it did before the rotation.
  useEffect(() => {
    if (!active) return undefined;

    let frame = 0;
    const handleViewportChange = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        const map = mapRef.current;
        if (!map) return;
        map.resize?.();

        const point =
          markerRenderedPositionRef.current ||
          smoothedPositionRef.current ||
          userLocationRef.current;
        if (!point || viewTargetActiveRef.current || hasOperatorRoutePlanRef.current) return;
        if (isUserInteractingRef.current) return;

        if (followLockRef.current) {
          applySmartCameraRef.current?.(point, undefined, undefined, { force: true, duration: 320 });
          return;
        }
        // The traveller had panned away: only step in if the new viewport
        // shape pushed their icon out to the edge.
        keepTravellerOnScreenRef.current?.(point, { force: true });
      });
    };

    window.addEventListener("orientationchange", handleViewportChange);
    window.addEventListener("resize", handleViewportChange);
    window.screen?.orientation?.addEventListener?.("change", handleViewportChange);

    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("orientationchange", handleViewportChange);
      window.removeEventListener("resize", handleViewportChange);
      window.screen?.orientation?.removeEventListener?.("change", handleViewportChange);
    };
  }, [active]);

  useEffect(() => {
    weatherCacheRef.current = weatherCache;
    if (!weatherCache) {
      setWeather(null);
      setWeatherError("");
      return;
    }
    setWeather(weatherCache);
    setWeatherError("");
  }, [weatherCache]);

  useEffect(() => {
    if (!mapRef.current) return;

    const map = mapRef.current;
    const nextIds = new Set(operatorLocations.map((operator) => operator?.id));

    operatorMarkersRef.current.forEach((marker, id) => {
      if (!nextIds.has(id)) {
        operatorAnimationCancelRef.current.get(id)?.();
        operatorAnimationCancelRef.current.delete(id);
        marker.remove();
        operatorMarkersRef.current.delete(id);
      }
    });

    operatorLocations.forEach((rawOperator) => {
      // Live rows can carry a missing or out-of-range position (a fresh
      // operator, a realtime update mid-write); MapLibre throws on those.
      const operator = rawOperator?.id ? withMapPoint(rawOperator) : null;
      if (!operator) {
        if (rawOperator?.id && operatorMarkersRef.current.has(rawOperator.id)) {
          operatorAnimationCancelRef.current.get(rawOperator.id)?.();
          operatorAnimationCancelRef.current.delete(rawOperator.id);
          operatorMarkersRef.current.get(rawOperator.id)?.remove();
          operatorMarkersRef.current.delete(rawOperator.id);
        }
        return;
      }

      const existingMarker = operatorMarkersRef.current.get(operator.id);

      if (existingMarker) {
        const fromPosition = getMarkerPosition(existingMarker, operator);
        operatorAnimationCancelRef.current.get(operator.id)?.();
        operatorAnimationCancelRef.current.set(
          operator.id,
          animateMarkerTo(existingMarker, fromPosition, operator, 900, () => {
            updateLiveFleetOperatorMarkerElement(existingMarker.getElement(), operator);
          }),
        );
        updateLiveFleetOperatorMarkerElement(existingMarker.getElement(), operator);
        return;
      }

      const element = createLiveFleetOperatorMarker(operator);
      element.addEventListener("click", () => onOperatorSelectRef.current?.(operator));

      const marker = new maplibregl.Marker({ element, anchor: "center" })
        .setLngLat([operator.lng, operator.lat])
        .addTo(map);

      operatorMarkersRef.current.set(operator.id, marker);
    });
  }, [operatorLocations]);



  useEffect(() => {
    reportLocationsRef.current = reportLocations;
    if (routeCoordinatesRef.current.length) evaluateTrafficAhead({ force: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- route refs keep traffic-ahead checks cheap and stable.
  }, [reportLocations]);

  useEffect(() => {
    if (!mapRef.current) return;

    const map = mapRef.current;
    const nextIds = new Set(nearbyMapLocations.map((location) => location?.id));

    areaLocationMarkersRef.current.forEach((marker, id) => {
      if (!nextIds.has(id)) {
        marker.remove();
        areaLocationMarkersRef.current.delete(id);
      }
    });

    nearbyMapLocations.forEach((rawLocation) => {
      const location = rawLocation?.id ? withMapPoint(rawLocation) : null;
      if (!location) {
        removeMarkerById(areaLocationMarkersRef.current, rawLocation?.id);
        return;
      }

      const existingMarker = areaLocationMarkersRef.current.get(location.id);
      if (existingMarker) {
        existingMarker.setLngLat([location.lng, location.lat]);
        return;
      }

      const element = createAreaLocationMarker(location);
      element.addEventListener("click", () => onMapLocationSelect?.(location));

      const marker = new maplibregl.Marker({ element, anchor: "center" })
        .setLngLat([location.lng, location.lat])
        .addTo(map);

      areaLocationMarkersRef.current.set(location.id, marker);
    });
  }, [nearbyMapLocations, onMapLocationSelect]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const pins = roadReportPinsRef.current;
    const here = new Map(roadReports.map((report) => [report.id, report]));
    pins.forEach((pin, id) => {
      if (here.has(id)) return;
      pin.marker.remove();
      pins.delete(id);
    });
    here.forEach((report, id) => {
      const label = t(`roadReports.kinds.${report.kind}`);
      const known = pins.get(id);
      if (known) {
        known.report = report;
        paintRoadReportPin(known.element, report, label);
        return;
      }
      const element = createRoadReportPin(report, label);
      const pin = { element, report, marker: new maplibregl.Marker({ element, anchor: "center" }).setLngLat([report.lng, report.lat]).addTo(map) };
      element.addEventListener("click", (event) => {
        event.stopPropagation();
        onRoadReportSelectRef.current?.(pin.report);
      });
      pins.set(id, pin);
    });
  }, [roadReports]);

  useEffect(() => {
    if (!mapRef.current) return;

    const map = mapRef.current;
    const nextIds = new Set(reportLocations.map((report) => report?.id));

    reportMarkersRef.current.forEach((marker, id) => {
      if (!nextIds.has(id)) {
        marker.remove();
        reportMarkersRef.current.delete(id);
      }
    });

    reportLocations.forEach((rawReport) => {
      const report = rawReport?.id ? withMapPoint(rawReport) : null;
      if (!report) {
        removeMarkerById(reportMarkersRef.current, rawReport?.id);
        return;
      }

      const existingMarker = reportMarkersRef.current.get(report.id);
      if (existingMarker) {
        existingMarker.setLngLat([report.lng, report.lat]);
        return;
      }

      const element = createSmartReportMarker(report);
      element.addEventListener("click", () => onReportSelect?.(report));

      const marker = new maplibregl.Marker({ element, anchor: "center" })
        .setLngLat([report.lng, report.lat])
        .addTo(map);

      reportMarkersRef.current.set(report.id, marker);
    });
  }, [reportLocations, onReportSelect]);

  useEffect(() => {
    if (!mapRef.current) return;

    const map = mapRef.current;
    let cancelled = false;
    const nextIds = new Set(trafficSnapshots.map((snapshot) => snapshot?.id));

    trafficMarkersRef.current.forEach((marker, id) => {
      if (!nextIds.has(id)) {
        marker.remove();
        trafficMarkersRef.current.delete(id);
      }
    });

    trafficSnapshots.forEach((rawSnapshot) => {
      const snapshot = rawSnapshot?.id ? withMapPoint(rawSnapshot) : null;
      if (!snapshot) {
        removeMarkerById(trafficMarkersRef.current, rawSnapshot?.id);
        return;
      }

      const existingMarker = trafficMarkersRef.current.get(snapshot.id);
      if (existingMarker) {
        existingMarker.setLngLat([snapshot.lng, snapshot.lat]);
        return;
      }

      const marker = new maplibregl.Marker({ element: createTrafficMarker(snapshot), anchor: "center" })
        .setLngLat([snapshot.lng, snapshot.lat])
        .addTo(map);

      trafficMarkersRef.current.set(snapshot.id, marker);
    });

    waitForMapStyle(map).then(() => {
      if (!cancelled) upsertTrafficOverlayLayers(map, trafficSnapshots);
    });

    return () => {
      cancelled = true;
    };
  }, [trafficSnapshots]);


  return (
    <div className="nearby-area-map absolute inset-0 bg-slate-900" style={{ touchAction: "pan-x pan-y", overscrollBehavior: "none" }} data-map-gesture-surface data-gesture-lock="map">
      <div
        ref={mapContainerRef}
        className="absolute inset-0 h-full w-full"
        style={{ touchAction: "pan-x pan-y", willChange: "transform" }}
      />
      <div className="pointer-events-none absolute inset-0 bg-slate-950/10" />

      {mapTilesLoading && !mapBlocked ? (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
          <div className="flex items-center gap-3 rounded-full bg-white/95 px-4 py-2 text-xs font-black text-slate-700 shadow-xl">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-slate-900" />
            {t("urride.areaMap.loadingMap")}
          </div>
        </div>
      ) : null}

      {mapBlocked ? (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-950/45 px-6">
          <div className="w-full max-w-xs rounded-3xl bg-white p-5 text-center shadow-2xl">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-2xl">
              🐢
            </div>
            <p className="text-base font-black text-slate-950">
              {t("urride.areaMap.weakNetwork")}
            </p>
            <p className="mt-1 text-sm font-semibold leading-6 text-slate-500">
              {t("urride.areaMap.slowBody")}
            </p>
            <button
              type="button"
              onClick={() => setMapReloadKey((value) => value + 1)}
              className="kt-pressable mt-4 h-11 w-full rounded-2xl bg-slate-950 text-sm font-black text-white"
            >
              {t("urride.areaMap.retryMap")}
            </button>
          </div>
        </div>
      ) : null}

      {!focusMode && (
        <div className="pointer-events-none absolute left-3 top-[7.6rem] z-10 max-w-[calc(100%-8.75rem)] rounded-2xl bg-white/90 px-3 py-1 text-xs font-black text-slate-700 shadow sm:left-5">
          {locationStatus}
          {gpsAccuracy ? <span className="ml-2 text-slate-400">{i18nText("ui.literals.k1776fa32f23e")} {gpsAccuracy}m</span> : null}
        </div>
      )}

      {!focusMode && (
        <div className="absolute right-3 top-[7.6rem] z-20 grid justify-items-end gap-2 sm:right-5">
          <button
            type="button"
            onClick={async () => {
              await requestCompassPermissionIfNeeded();
              setHeadingMode((value) => {
                if (value === "smart") return "compass";
                if (value === "compass") return "north";
                return "smart";
              });
            }}
            className="rounded-full bg-slate-950/90 px-3 py-2 text-[11px] font-black uppercase tracking-wide text-white shadow-xl"
            aria-label={t("urride.areaMap.toggleDirection")}
          >
            {headingMode === "smart" ? t("urride.areaMap.modeSmart") : headingMode === "compass" ? t("urride.areaMap.modeCompass") : t("urride.areaMap.modeNorth")}
            {heading != null && headingMode !== "north" ? <span className="ml-1 text-white/60">{heading}°</span> : null}
          </button>
          <NetworkSignal />
        </div>
      )}

      {showNavigationCard && (
        <div
          ref={popRouteCardIn}
          data-snap={navigationSnap}
          data-route-problem={routeProblemTone || undefined}
          className={`area-route-sheet absolute z-30 rounded-3xl text-slate-950 shadow-2xl backdrop-blur ${
            routeProblemTone === "wrong"
              ? "border-2 border-red-500 bg-red-50/95"
              : routeProblemTone === "warning"
                ? "border-2 border-yellow-400 bg-yellow-50/95"
                : "bg-white/95"
          }`}
        >
          <div
            className="area-route-sheet-handle flex cursor-grab touch-none flex-col items-center px-4 pt-3 active:cursor-grabbing"
            onPointerDown={handleNavigationDragStart}
            onPointerUp={handleNavigationDragEnd}
            onPointerCancel={() => {
              navigationDragRef.current = null;
            }}
          >
            <span className="h-1.5 w-16 rounded-full bg-slate-300 shadow-sm" />
            <span className="mt-1 text-[10px] font-black uppercase tracking-wide text-slate-400">{t("urride.areaMap.drag")}</span>
          </div>

          <div className={`flex items-center justify-between gap-3 px-4 pt-1 ${smallLiveCard ? "pb-0" : "pb-3"}`}>
            {/* On a live route the small card is only the time, the traffic bar and the credit. */}
            {smallLiveCard ? <h3 className="min-w-0 text-xl font-black leading-tight"><bdi>{routeSummaryLabel}</bdi></h3> : <button
              type="button"
              onClick={() => setNextNavigationSnap(navigationCollapsed ? "up" : "down")}
              className={`kt-pressable rounded-full px-3 py-1.5 text-xs font-black uppercase tracking-wide ${
                routeProblemTone ? ROUTE_STATUS[routeProblemTone].className : "bg-green-50 text-green-700"
              }`}
              aria-label={navigationCollapsed ? t("urride.areaMap.expandSheet") : t("urride.areaMap.collapseSheet")}
            >
              {routeInfo?.routePlan ? t("urride.areaMap.operatorRoutePreview") : t("urride.areaMap.liveNavigation")}
            </button>}

            <div className="flex items-center gap-2">
              {/* Side by side with "Correct" below, it has no room and says the same. */}
              {liveTrafficShown ? null : <span className={`rounded-full px-2.5 py-1 text-[11px] font-black ${routeCardStatus.className}`}>
                {routeCardStatus.label}
              </span>}

              <button
                type="button"
                onClick={() => setNextNavigationSnap(navigationCollapsed ? "up" : "down")}
                className="kt-pressable flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2 border-slate-300 bg-white/95 text-xl font-black leading-none text-slate-950 shadow-lg backdrop-blur"
                aria-label={navigationCollapsed ? t("urride.areaMap.expandNav") : t("urride.areaMap.collapseNav")}
              >
                {navigationCollapsed ? <FiChevronUp strokeWidth={3.2} /> : <FiChevronDown strokeWidth={3.2} />}
              </button>
            </div>
          </div>

          {navigationCollapsed ? (
            <div className="px-4 pb-4">
              {smallLiveCard ? null : <div className="flex items-center justify-between gap-3">
                <h3 className="min-w-0 text-lg font-black">
                  <bdi>{routeSummaryLabel}</bdi>
                </h3>
                <span className={`shrink-0 rounded-2xl px-3 py-2 text-xs font-black ${routeCardStatus.className}`}>
                  {routeError ? t("urride.areaMap.pillCheck") : routeLoading ? t("urride.areaMap.pillWait") : routeStatusPill}
                </span>
              </div>}
              {liveTrafficShown ? <TrafficStrip route={routeInfo.raw} leftMeters={routeInfo.remainingMeters} className="mt-3" /> : null}
              {mapboxShown ? <LiveRouteCredit compact /> : null}
            </div>
          ) : (
            <div className="area-route-sheet-body overflow-y-auto px-4 pb-4">
              <div className="mt-2 flex items-center justify-between gap-4">
                <div>
                  <h3 className="text-xl font-black sm:text-lg">
                    <bdi>{routeSummaryLabel}</bdi>
                  </h3>
                  <p className="mt-1 line-clamp-2 text-sm font-semibold text-slate-500">
                    {routeInfo?.routePlan ? t("urride.areaMap.roadEtaThroughRoute") : t("urride.areaMap.toLabel", { label: routeToLabel })}
                  </p>
                </div>

                <div className={`shrink-0 rounded-2xl px-3 py-2 text-xs font-black ${routeCardStatus.className}`}>
                  {routeError ? t("urride.areaMap.pillCheck") : routeLoading ? t("urride.areaMap.pillWait") : routeStatusPill}
                </div>
              </div>

              {liveTrafficShown ? <TrafficStrip route={routeInfo.raw} leftMeters={routeInfo.remainingMeters} className="mt-3" /> : null}

              <p className={`mt-3 rounded-2xl px-3 py-2 text-xs font-bold ${
                routeError ? "bg-red-50 text-red-700" : "bg-slate-100 text-slate-600"
              }`}>
                {routeCardStatus.message}
              </p>

              {routeRecoveryNeeded ? (
                <div className="mt-3 rounded-2xl border border-red-200 bg-red-50 p-3">
                  <p className="text-xs font-bold leading-5 text-red-700">
                    {rescueMessage || t("urride.areaMap.saveMeHint")}
                  </p>
                  <button
                    type="button"
                    onClick={handleSaveMe}
                    disabled={rescueLoading}
                    className="kt-pressable mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-red-600 px-4 text-sm font-black uppercase tracking-[0.12em] text-white shadow-lg shadow-red-600/20 transition hover:bg-red-700 disabled:opacity-60"
                  >
                    <FiCrosshair className={rescueLoading ? "animate-spin" : ""} />
                    {rescueLoading ? t("urride.areaMap.saveMeSearching") : t("urride.areaMap.saveMe")}
                  </button>
                </div>
              ) : null}

              {mapboxShown ? <LiveRouteCredit liveTraffic={hasLiveTraffic(routeInfo.raw)} /> : null}

              {liveTrafficShown ? <TrafficKey own={Boolean(routeInfo.raw.ownTraffic)} /> : <RouteHealthLegend activeKey={routeError || routeLoading ? "" : routeStatusKey} />}

              <div className={`mt-3 grid gap-2 ${showWeatherBadge ? "sm:grid-cols-2" : ""}`}>
                {showWeatherBadge ? (
                  <div className={`rounded-2xl px-3 py-2 text-xs font-black ${weatherError ? "bg-red-50 text-red-700" : weatherInsight.className}`}>
                    <span className="block">{weatherError || weatherInsight.label}</span>
                    <span className="mt-1 block font-bold opacity-80">{weatherError || weatherInsight.detail}</span>
                  </div>
                ) : null}
                <div className={`rounded-2xl px-3 py-2 text-xs font-black ${activeTrafficInsight.className}`}>
                  <span className="block">{activeTrafficInsight.label}</span>
                  <span className="mt-1 block font-bold opacity-80">{activeTrafficInsight.detail}</span>
                </div>
              </div>

              {trafficAhead && !reportAhead ? (
                <div className="mt-3 rounded-2xl border border-yellow-200 bg-yellow-50 px-3 py-2 text-xs font-bold text-yellow-800">
                  <span className="block font-black">{t("urride.areaMap.trafficAheadNear", { road: trafficAhead.roadName || t("urride.areaMap.taThisRoute") })}</span>
                  <span className="mt-1 block opacity-80">{trafficAhead.detail}</span>
                </div>
              ) : null}

              {routeInfo?.raw && !routeLoading ? (
                <div ref={otherRouteCardRef} className="mt-3 grid scroll-mb-3 gap-2">
                  <button
                    type="button"
                    onClick={handleFindAlternativeRoute}
                    disabled={alternativeLoading}
                    className="h-11 rounded-2xl border border-slate-200 bg-white px-3 text-xs font-black text-slate-800 transition hover:bg-slate-50 disabled:opacity-60"
                  >
                    {alternativeLoading ? t("anotherRoute.finding") : t("anotherRoute.find")}
                  </button>

                  {alternativeRoute ? (
                    <div className="rounded-2xl bg-slate-100 px-3 py-2.5 text-xs font-bold text-slate-700">
                      <div className="flex items-start gap-2">
                        <span className="mt-1.5 h-1.5 w-5 shrink-0 rounded-full bg-blue-600" aria-hidden="true" />
                        <span className="min-w-0">
                          <span className="block text-sm font-black text-slate-900">
                            {t("anotherRoute.found", { distance: alternativeRoute.distance })}
                          </span>
                          <span className="block">{alternativeRoute.time}</span>
                          {alternativeRoute.note ? (
                            <span className={`block ${alternativeRoute.note === "avoids" ? "text-green-700" : "text-yellow-700"}`}>
                              {alternativeRoute.note === "avoids" ? t("anotherRoute.avoids") : t("anotherRoute.passes")}
                            </span>
                          ) : null}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={handleUseAlternativeRoute}
                        className="mt-2 h-11 w-full rounded-xl bg-blue-600 text-sm font-black text-white"
                      >
                        {t("anotherRoute.use")}
                      </button>
                    </div>
                  ) : null}

                  {alternativeError ? (
                    <div role="status" className="rounded-2xl bg-slate-100 px-3 py-2 text-xs font-bold text-slate-700">
                      {alternativeError}
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className="mt-3 grid gap-2 text-xs font-bold text-slate-600">
                <div className="flex items-center gap-2">
                  <span className="h-3 w-3 shrink-0 rounded-full bg-green-600" />
                  <span>
                    <strong className="text-slate-900">{t("urride.areaMap.currentLocationLabel")}</strong> {routeFromLabel}
                  </span>
                </div>

                {routeInfo?.routePlan && routePickupLabel ? (
                  <div className="flex items-start gap-2">
                    <span className="mt-1 h-3 w-3 shrink-0 rounded-full bg-emerald-600" />
                    <span className="line-clamp-2">
                      <strong className="text-slate-900">{t("urride.areaMap.pickupPointLabel")}</strong> {routePickupLabel}
                    </span>
                  </div>
                ) : null}

                <div className="flex items-start gap-2">
                  <span className="mt-1 h-3 w-3 shrink-0 rounded-full bg-blue-600" />
                  <span className="line-clamp-2">
                    <strong className="text-slate-900">
                      {routeInfo?.routePlan ? t("urride.areaMap.dropoffPointLabel") : t("urride.areaMap.destinationLabel")}
                    </strong>{" "}
                    {routeToLabel}
                  </span>
                </div>
              </div>

              {routeInfo?.routePlan && routeInfo.legs?.length ? (
                <div className="mt-3 grid gap-2">
                  {routeInfo.legs.map((leg, index) => (
                    <div key={`${index}-${leg.distanceMeters}`} className="rounded-2xl border border-slate-100 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-600">
                      <span className="block font-black text-slate-900">
                        {index === 0 ? t("urride.areaMap.legFirst") : t("urride.areaMap.legSecond")}
                      </span>
                      <span className="mt-1 block">
                        {formatDistance(leg.distanceMeters)} - {formatDuration(leg.durationSeconds)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          )}
        </div>
      )}

      {routeError && !showNavigationCard && (
        <div className="absolute bottom-6 left-4 z-30 rounded-2xl bg-red-600 px-4 py-3 text-sm font-bold text-white shadow-xl">
          {routeError}
        </div>
      )}

      {flying ? (
        <button
          type="button"
          onClick={() => skipTrafficFlight(mapRef.current)}
          aria-label={t("liveRouting.skip")}
          className="absolute inset-0 z-[15] h-full w-full cursor-pointer bg-transparent"
        />
      ) : null}
      <LiveRouteMessage message={messagesHidden ? null : liveMessage} onClose={() => showLiveMessage(nextMessageRef.current)} />

      {children}
    </div>
  );
}

function RouteHealthLegend({ activeKey }) {
  return (
    <div className="mt-3 grid grid-cols-3 gap-2">
      {[
        ["correct", t("urride.areaMap.legendGreen"), "bg-green-600"],
        ["warning", t("urride.areaMap.legendYellow"), "bg-yellow-400"],
        ["wrong", t("urride.areaMap.legendRed"), "bg-red-600"],
      ].map(([key, label, colorClass]) => (
        <span
          key={key}
          className={`flex items-center gap-2 rounded-2xl border px-2.5 py-2 text-[11px] font-black ${
            activeKey === key ? "border-slate-300 bg-slate-100 text-slate-950" : "border-slate-100 bg-white text-slate-500"
          }`}
        >
          <span className={`h-3 w-3 shrink-0 rounded-full ${colorClass}`} />
          {label}
        </span>
      ))}
    </div>
  );
}
