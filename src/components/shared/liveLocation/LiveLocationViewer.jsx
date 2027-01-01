import { useEffect, useRef, useState } from "react";
import { useBackToClose } from "../../../Backend/hooks/useBrowserBack";
import { Capacitor } from "@capacitor/core";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { FiCrosshair, FiNavigation, FiStopCircle, FiX } from "react-icons/fi";

import AppPortal from "../AppPortal";
import { getLocale, useI18n, t } from "../../../i18n";
import { reverseGeocodeParts } from "../../../Backend/services/locationSearchService";
import { showToast } from "../../../Backend/services/toastService";
import { copyMessageText } from "../messageActions/messageActionDom";
import { distanceInMeters } from "../../services/operatorLocationPolicy";
import { isShareLive, stopLiveShare, watchLiveShare, watchOperatorTrack } from "../../services/liveLocationShareService";
import { watchViewerPosition } from "../../services/viewerPosition";
import { watchTripRoute } from "../../services/tripRouteShare";
import { formatRoadDistance } from "../../../Backend/utils/distanceUnits";
import LiveRouteCredit from "../../transport/area/LiveRouteCredit";
import { TrafficStrip } from "../../transport/area/LiveRouteParts";
import { drawTripRoute, glideMarker, stopGlide } from "./tripRouteOnMap";

const MAPTILER_KEY = import.meta.env.VITE_MAPTILER_KEY;
const MAP_STYLE = MAPTILER_KEY
  ? `https://api.maptiler.com/maps/${import.meta.env.VITE_MAPTILER_STYLE_ID || "streets-v2"}/style.json?key=${MAPTILER_KEY}`
  : {
      version: 8,
      sources: {
        osm: { type: "raster", tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"], tileSize: 256, attribution: "© OpenStreetMap contributors" },
      },
      layers: [{ id: "osm", type: "raster", source: "osm", minzoom: 0, maxzoom: 19 }],
    };

function clock(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function secondsAgo(value, now) {
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? Math.max(0, Math.round((now - time) / 1000)) : null;
}

function agoText(seconds) {
  if (seconds === null) return "";
  if (seconds < 60) return t("liveSharing.updatedSeconds", { seconds });
  return t("liveSharing.updatedMinutes", { minutes: Math.round(seconds / 60) });
}

function distanceText(metres) {
  if (!Number.isFinite(metres)) return "";
  return metres < 1000
    ? t("liveSharing.distanceMeters", { value: Math.max(10, Math.round(metres / 10) * 10) })
    : t("liveSharing.distanceKilometres", { value: (Math.round(metres / 100) / 10).toFixed(1) });
}

// A pin is the dot itself (so it sits exactly on the point at every zoom)
// with a tappable name/place label hanging off it, below or above.
function pinElement(className, labelSide, onTap) {
  const root = document.createElement("div");
  root.className = className;
  const label = document.createElement("button");
  label.type = "button";
  label.className = `kt-live-label kt-live-label-${labelSide}`;
  label.hidden = true;
  // Name and place are separate so a long name shortens before the place.
  const line = document.createElement("span");
  line.className = "kt-live-label-line";
  const nameNode = document.createElement("span");
  nameNode.className = "kt-live-label-name";
  const placeNode = document.createElement("span");
  placeNode.className = "kt-live-label-place";
  line.append(nameNode, placeNode);
  const sub = document.createElement("span");
  sub.className = "kt-live-label-sub";
  sub.hidden = true;
  label.append(line, sub);
  label.addEventListener("click", (event) => {
    event.stopPropagation();
    onTap();
  });
  root.append(label);
  return { root, label, line, nameNode, placeNode, sub };
}

// How far the map is zoomed decides which part of the address a label names:
// country, then region, city, community, and close up the street (or, where
// the street has no name, the coordinates under the community).
const ADDRESS_LEVELS = ["country", "region", "city", "community", "street"];

function labelLevel(zoom) {
  if (zoom < 5) return 0;
  if (zoom < 8) return 1;
  if (zoom < 11) return 2;
  if (zoom < 14) return 3;
  return 4;
}

function placeForLevel(parts, level) {
  if (!parts) return "";
  if (level === 4 && parts.street) return parts.street;
  for (let index = Math.min(level, 3); index >= 0; index -= 1) {
    const value = parts[ADDRESS_LEVELS[index]];
    if (value) return value;
  }
  return "";
}

function coordinatesText(point) {
  return point ? `${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}` : "";
}

function paintPin(pin, { name, parts, point, level }) {
  if (!pin) return;
  const place = placeForLevel(parts, level);
  const showCoordinates = level === 4 && !parts?.street && Boolean(point);
  const line = Boolean(name || place);
  pin.nameNode.textContent = name && place ? `${name} · ` : name;
  pin.nameNode.hidden = !name;
  pin.placeNode.textContent = place;
  pin.placeNode.hidden = !place;
  pin.line.hidden = !line;
  pin.sub.textContent = showCoordinates ? coordinatesText(point) : "";
  pin.sub.hidden = !showCoordinates;
  pin.label.hidden = !line && !showCoordinates;
}

// Beyond this a travel time is no use; only the distance is shown.
const ETA_MAX_METRES = 500_000;

// The travel time comes from how fast this phone is actually moving (the
// same rule as Area View's route): nothing until the person starts moving,
// then distance ÷ their last moving speed, so it holds steady at a stop.
const MOTION = {
  movingSpeedMps: 0.6, // ~2.2 km/h; slower is GPS drift, not travel
  minEtaSpeedMps: 0.9, // a slow crawl can't balloon the time
  speedSmoothing: 0.4,
};

// Re-look up an address only after the person has really moved.
const ADDRESS_REFRESH_METRES = 200;

// Full-screen live map of one moving person: a shared live location
// (`source.kind === "share"`) or an operator (`"operator"`, Track operator).
// Follows the position as it changes, shows how far it is from this phone and
// how fresh it is, and, for the sharer, a Stop sharing button.
//
// `source.kind === "place"` is the same screen for a fixed place ({ lat, lng,
// address, subtitle }): shown before any route starts, so the person sees
// where it is and how far, then picks Route there (`onRoute`) or Close.
// `pinName` is the short name on the watched pin ("Aminata"); a place uses
// its title. The viewer's own pin is labelled "You".
// (`fleetType` is still passed by callers; the travel time now comes from
// measured speed, so it is not needed here.)
export default function LiveLocationViewer({ open, onClose, onRoute, title = "", pinName = "", source, isMine = false, returnTo = "" }) {
  useI18n();
  useBackToClose(open && source, onClose, "live-location-viewer");
  const mapNode = useRef(null);
  const mapRef = useRef(null);
  const targetMarker = useRef(null);
  const meMarker = useRef(null);
  const targetPin = useRef(null);
  const mePin = useRef(null);
  const targetRef = useRef(null);
  const meRef = useRef(null);
  const followRef = useRef(true);
  // Until the map's style is in (a slow connection), MapLibre draws no frames
  // and an animated move never happens: jump there instead.
  const mapReadyRef = useRef(false);
  const targetLookupRef = useRef(null);
  const meLookupRef = useRef(null);
  const [target, setTarget] = useState(null);
  const [share, setShare] = useState(null);
  // { lat, lng, live }: live is false for the last known place, shown until
  // the phone says where it is now.
  const [me, setMe] = useState(null);
  const [meProblem, setMeProblem] = useState("");
  const viewerRef = useRef(null);
  const [now, setNow] = useState(() => Date.now());
  const [loaded, setLoaded] = useState(false);
  const [level, setLevel] = useState(() => labelLevel(13));
  const [targetParts, setTargetParts] = useState(null);
  const [meParts, setMeParts] = useState(null);
  const [etaSpeed, setEtaSpeed] = useState(null);
  // The road the operator is driving for this trip, live from their phone:
  // { trip: { route, pickup, dropoff } | null, position | null }.
  const [driving, setDriving] = useState({ trip: null, position: null });
  const [mapReady, setMapReady] = useState(false);
  const stopMarkers = useRef([]);
  const liveHeardAtRef = useRef(0);
  const tripRoute = driving.trip;
  const tripRouteRef = useRef(null);
  tripRouteRef.current = tripRoute;
  targetRef.current = target;
  meRef.current = me;
  const isPlace = source?.kind === "place";
  const sourceKey = source
    ? isPlace
      ? `place:${source.lat},${source.lng}`
      : `${source.kind}:${source.shareId || source.fleetId}:${source.tripId || ""}`
    : "";

  // The position being watched.
  useEffect(() => {
    if (!open || !source) return undefined;
    setLoaded(false);
    setTarget(null);
    setShare(null);
    setTargetParts(null);
    targetLookupRef.current = null;
    followRef.current = true;
    if (source.kind === "place") {
      const lat = Number(source.lat);
      const lng = Number(source.lng);
      setLoaded(true);
      setTarget(Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng, place: source.address || "" } : null);
      return undefined;
    }
    if (source.kind === "share") {
      return watchLiveShare(source.shareId, (next) => {
        setLoaded(true);
        setShare(next);
        setTarget(next && next.lat !== null && next.lng !== null && isShareLive(next)
          ? { lat: next.lat, lng: next.lng, accuracyM: next.accuracyM, locatedAt: next.locatedAt }
          : null);
      });
    }
    liveHeardAtRef.current = 0;
    setDriving({ trip: null, position: null });
    const stopTrack = watchOperatorTrack(source.fleetId, source.tripId, (track) => {
      // Their phone is telling this one directly, and sooner.
      if (Date.now() - liveHeardAtRef.current < 20_000) return;
      setLoaded(true);
      setTarget(track && Number.isFinite(track.lat) && Number.isFinite(track.lng) ? track : null);
    });
    const stopRoute = source.tripId
      ? watchTripRoute(source.tripId, (next) => {
        setDriving(next);
        if (!next.position || next.position.at === liveHeardAtRef.current) return;
        liveHeardAtRef.current = next.position.at;
        setLoaded(true);
        setTarget({ lat: next.position.lat, lng: next.position.lng, locatedAt: new Date(next.position.at).toISOString() });
      })
      : null;
    return () => {
      stopTrack();
      stopRoute?.();
      setDriving({ trip: null, position: null });
    };
    // sourceKey stands for `source`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sourceKey]);

  // This phone's own position, for the distance, and its speed, for the
  // travel time: the device's speed reading when it has one, otherwise
  // distance over time between fixes, smoothed.
  useEffect(() => {
    if (!open) return undefined;
    setEtaSpeed(null);
    setMeProblem("");
    let previous = null;
    let smoothed = 0;
    const viewer = watchViewerPosition({
      onProblem: setMeProblem,
      onPosition: ({ lat, lng, live, position }) => {
        const point = { lat, lng };
        if (!position) {
          setMe({ ...point, live });
          return;
        }
        const at = Number(position.timestamp) || Date.now();
        const reported = position.coords.speed;
        const derived = previous ? distanceInMeters(previous.point, point) / Math.max((at - previous.at) / 1000, 0.5) : 0;
        const instant = reported != null && Number.isFinite(Number(reported)) && Number(reported) >= 0 ? Number(reported) : derived;
        smoothed = smoothed > 0 ? smoothed + (instant - smoothed) * MOTION.speedSmoothing : instant;
        previous = { point, at };
        // Only fixes that are themselves moving update the speed: while
        // slowing to a stop the smoothed value winds down, and the time
        // must not creep up then.
        if (instant >= MOTION.movingSpeedMps && smoothed >= MOTION.movingSpeedMps) {
          const next = Math.round(Math.max(smoothed, MOTION.minEtaSpeedMps) * 10) / 10;
          setEtaSpeed((current) => (current === next ? current : next));
        }
        setMe({ ...point, live });
      },
    });
    viewerRef.current = viewer;
    return () => {
      viewerRef.current = null;
      viewer.stop();
      setMe(null);
    };
  }, [open]);

  // Location is off for KunThai: only the phone's own settings turn it on
  // again. Anywhere else, or when it was only not found, look once more.
  async function findMe() {
    if (meProblem === "denied" && Capacitor.isNativePlatform()) {
      const { openOperatorLocationSettings } = await import("../../services/operatorLiveLocationService");
      await openOperatorLocationSettings();
      return;
    }
    viewerRef.current?.retry();
  }

  useEffect(() => {
    if (!open) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [open]);

  // The map.
  useEffect(() => {
    if (!open || !mapNode.current) return undefined;
    const map = new maplibregl.Map({
      container: mapNode.current,
      style: MAP_STYLE,
      center: [-13.2317, 8.4657],
      zoom: 13,
      attributionControl: false,
    });
    map.on("dragstart", () => {
      followRef.current = false;
    });
    // A pinch or wheel zoom is the person looking closer: stop re-framing.
    // (fitBounds/easeTo fire these too, but without an originalEvent.)
    const userMoved = (event) => {
      if (event?.originalEvent) followRef.current = false;
    };
    map.on("zoomstart", userMoved);
    map.on("rotatestart", userMoved);
    map.on("pitchstart", userMoved);
    map.on("zoom", () => {
      const next = labelLevel(map.getZoom());
      setLevel((current) => (current === next ? current : next));
    });
    // The overlay animates in; size the map once it has its real size, and
    // frame the pins again for that size.
    const settle = () => {
      map.resize();
      if (followRef.current) frameMap(false);
    };
    map.on("load", () => {
      mapReadyRef.current = true;
      setMapReady(true);
      settle();
    });
    const resizeTimer = window.setTimeout(settle, 350);
    mapRef.current = map;
    return () => {
      window.clearTimeout(resizeTimer);
      mapReadyRef.current = false;
      setMapReady(false);
      stopMarkers.current = [];
      stopGlide(targetMarker.current);
      targetMarker.current = null;
      meMarker.current = null;
      targetPin.current = null;
      mePin.current = null;
      mapRef.current = null;
      map.remove();
    };
  }, [open]);

  // Frame the watched pin and this phone's pin together, however far apart
  // (another country included); only the watched pin when nothing at all is
  // known of where this phone is. Close together it goes in far enough for
  // the two pins to stand apart.
  function frameMap(moving) {
    const animate = moving && mapReadyRef.current;
    const map = mapRef.current;
    const watched = targetRef.current;
    const mine = meRef.current;
    if (!map || !watched) return;
    // On a trip: the operator, the stop they are driving to, and this phone.
    const trip = tripRouteRef.current;
    const stop = trip ? trip.pickup || trip.dropoff : null;
    if (stop) {
      const bounds = new maplibregl.LngLatBounds([watched.lng, watched.lat], [watched.lng, watched.lat]).extend([stop.lng, stop.lat]);
      if (mine && distanceInMeters(mine, stop) < 50_000) bounds.extend([mine.lng, mine.lat]);
      const { clientWidth, clientHeight } = map.getContainer();
      if (!clientWidth || !clientHeight) return;
      const side = Math.round(Math.min(70, clientWidth * 0.2));
      const end = Math.round(Math.min(76, clientHeight * 0.25));
      map.fitBounds(bounds, { padding: { top: end, bottom: end, left: side, right: side }, maxZoom: 17, duration: animate ? 900 : 0 });
      return;
    }
    if (!mine) {
      if (animate) map.easeTo({ center: [watched.lng, watched.lat], duration: 800 });
      else map.jumpTo({ center: [watched.lng, watched.lat], zoom: 15 });
      return;
    }
    // The short way round the globe (e.g. Japan and America).
    let myLng = mine.lng;
    if (myLng - watched.lng > 180) myLng -= 360;
    else if (watched.lng - myLng > 180) myLng += 360;
    const bounds = new maplibregl.LngLatBounds([watched.lng, watched.lat], [watched.lng, watched.lat]).extend([myLng, mine.lat]);
    const { clientWidth: width, clientHeight: height } = map.getContainer();
    if (!width || !height) return;
    // Room for the labels (watched one below its pin, mine above) and the
    // recentre button, never more than the map can give.
    const padding = {
      top: Math.round(Math.min(84, height * 0.3)),
      bottom: Math.round(Math.min(64, height * 0.25)),
      // Labels are centred on their pin: leave half a label's width.
      left: Math.round(Math.min(110, width * 0.3)),
      right: Math.round(Math.min(110, width * 0.3)),
    };
    map.fitBounds(bounds, { padding, maxZoom: 17.5, duration: animate ? 900 : 0 });
  }

  async function copyCoordinates(point) {
    if (!point) return;
    const copied = await copyMessageText(coordinatesText(point));
    showToast(copied ? t("liveSharing.coordinatesCopied") : t("liveSharing.shareFailed"), copied ? "success" : "error");
  }

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !target) return;
    const lngLat = [target.lng, target.lat];
    if (!targetMarker.current) {
      targetPin.current = pinElement("kt-live-target", "below", () => copyCoordinates(targetRef.current));
      targetMarker.current = new maplibregl.Marker({ element: targetPin.current.root }).setLngLat(lngLat).addTo(map);
      frameMap(false);
    } else {
      glideMarker(targetMarker.current, lngLat);
      if (followRef.current) frameMap(true);
    }
  }, [target]);

  // The operator's road with its traffic, and the trip's stops.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    drawTripRoute(map, tripRoute?.route || null);
    stopMarkers.current.forEach((marker) => marker.remove());
    stopMarkers.current = [
      [tripRoute?.pickup, t("ui.literals.k6883c94f9e9e"), "kt-trip-stop"],
      [tripRoute?.dropoff, t("ui.literals.k1a49f380b563"), "kt-trip-stop kt-trip-stop-end"],
    ].filter(([point]) => point).map(([point, name, className]) => {
      const pin = pinElement(className, "above", () => copyCoordinates(point));
      paintPin(pin, { name: "", parts: { country: name }, point, level: 0 });
      return new maplibregl.Marker({ element: pin.root }).setLngLat([point.lng, point.lat]).addTo(map);
    });
    if (tripRoute && followRef.current) frameMap(true);
  }, [tripRoute, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !me) return;
    if (!meMarker.current) {
      mePin.current = pinElement("kt-live-me", "above", () => copyCoordinates(meRef.current));
      meMarker.current = new maplibregl.Marker({ element: mePin.current.root }).setLngLat([me.lng, me.lat]).addTo(map);
      // This phone's position just arrived: widen to show both pins.
      if (followRef.current) frameMap(true);
    } else {
      const was = meMarker.current.getLngLat();
      meMarker.current.setLngLat([me.lng, me.lat]);
      // Out of view, or the real position after the last known place.
      const jumped = distanceInMeters({ lat: was.lat, lng: was.lng }, me) > 500;
      if (followRef.current && targetRef.current && (jumped || !map.getBounds().contains([me.lng, me.lat]))) frameMap(true);
    }
    mePin.current.root.classList.toggle("kt-live-me-last", !me.live);
  }, [me]);

  // The address behind each pin, in the app's language: once, then again
  // only after a real move.
  useEffect(() => {
    if (!open || !target) return undefined;
    const last = targetLookupRef.current;
    if (last && distanceInMeters(last, target) < ADDRESS_REFRESH_METRES) return undefined;
    targetLookupRef.current = { lat: target.lat, lng: target.lng };
    let cancelled = false;
    reverseGeocodeParts(target, getLocale()).then((parts) => {
      if (!cancelled && parts) setTargetParts(parts);
    });
    return () => {
      cancelled = true;
    };
  }, [open, target]);

  useEffect(() => {
    if (!open || !me) return undefined;
    const last = meLookupRef.current;
    if (last && distanceInMeters(last, me) < ADDRESS_REFRESH_METRES) return undefined;
    meLookupRef.current = { lat: me.lat, lng: me.lng };
    let cancelled = false;
    reverseGeocodeParts(me, getLocale()).then((parts) => {
      if (!cancelled && parts) setMeParts(parts);
    });
    return () => {
      cancelled = true;
    };
  }, [open, me]);

  useEffect(() => {
    if (open) return;
    meLookupRef.current = null;
    setMeParts(null);
  }, [open]);

  // Labels follow the zoom: country far out, down to street or coordinates.
  const watchedName = isMine ? t("liveSharing.you") : pinName || (source?.kind === "place" ? title : "");
  useEffect(() => {
    paintPin(targetPin.current, { name: watchedName, parts: targetParts, point: target, level });
    // Watching your own share, both pins are you: one label is enough.
    if (isMine) {
      if (mePin.current) mePin.current.label.hidden = true;
    } else {
      paintPin(mePin.current, { name: me?.live === false ? t("liveSharing.youLast") : t("liveSharing.you"), parts: me?.live === false ? null : meParts, point: me?.live === false ? null : me, level });
    }
  }, [watchedName, targetParts, meParts, target, me, level, isMine]);

  if (!open || !source) return null;

  const ended = source.kind === "share" && share && !isShareLive(share, now);
  // Never a distance from where the person only used to be.
  const metres = target && me?.live ? distanceInMeters(me, target) : NaN;
  // No travel time to another country or across a long distance: a road ETA
  // there means nothing ("about 26358 min"). Just the distance.
  const otherCountry = Boolean(targetParts?.country && meParts?.country && targetParts.country !== meParts.country);
  const showEta = Number.isFinite(metres) && metres <= ETA_MAX_METRES && !otherCountry && etaSpeed != null;
  const eta = showEta ? Math.max(1, Math.round(metres / etaSpeed / 60)) : null;
  const approximate = Number(target?.accuracyM) > 100;
  // On the operator's own road: the time they need, not this phone's.
  const nextStop = tripRoute ? driving.position?.next : null;
  const stopMinutes = Number.isFinite(nextStop?.seconds) ? Math.max(1, Math.round(nextStop.seconds / 60)) : null;
  const status = isPlace
    ? source.subtitle || ""
    : source.kind === "share"
    ? ended
      ? t("liveSharing.ended")
      : share?.expiresAt
        ? t("liveSharing.liveUntil", { time: clock(share.expiresAt) })
        : ""
    : target
      ? t("liveSharing.operatorOnline")
      : loaded
        ? t("liveSharing.operatorNotSharing")
        : "";

  function recenter() {
    followRef.current = true;
    if (!target || !mapRef.current) return;
    if (me) frameMap(true);
    else mapRef.current.easeTo({ center: [target.lng, target.lat], zoom: 16, duration: 600 });
  }

  // Route there: Area View's full route to where they are now (route line,
  // distance, ETA and directions), the same as any shared place.
  function openRoute() {
    if (!target) return;
    if (onRoute) {
      onRoute();
      return;
    }
    onClose?.();
    const name = title || t("liveSharing.someone");
    window.dispatchEvent(new CustomEvent("kuntai-open-area-view", {
      detail: {
        autoRoute: true,
        destination: {
          id: `live-${sourceKey}-${Date.now()}`,
          type: "live-location",
          name,
          label: name,
          category: t("liveSharing.liveCategory"),
          address: target.place || name,
          status: "private",
          lat: target.lat,
          lng: target.lng,
          // This screen was the preview: Area View routes straight away.
          routePreviewed: true,
        },
        ...(returnTo ? { returnTo } : {}),
        source: "live-location",
      },
    }));
  }

  return (
    <AppPortal>
      <div className="fixed inset-0 z-[1650] flex flex-col bg-slate-950" role="dialog" aria-modal="true" aria-label={title} data-direction="live-location-viewer">
        <style>{`
          .kt-live-target { width: 22px; height: 22px; border-radius: 9999px; background: #10b981; border: 3px solid #fff; box-shadow: 0 0 0 0 rgba(16,185,129,.6); animation: kt-live-pulse 1.8s infinite; }
          .kt-live-me.kt-live-me-last { background: #94a3b8; }
          .kt-trip-stop { width: 18px; height: 18px; border-radius: 9999px; background: #fff; border: 5px solid #15803d; box-shadow: 0 1px 6px rgba(0,0,0,.35); }
          .kt-trip-stop-end { border-color: #2563eb; }
          .kt-live-me { width: 16px; height: 16px; border-radius: 9999px; background: #2563eb; border: 3px solid #fff; box-shadow: 0 1px 6px rgba(0,0,0,.35); }
          @keyframes kt-live-pulse { 0% { box-shadow: 0 0 0 0 rgba(16,185,129,.55); } 70% { box-shadow: 0 0 0 18px rgba(16,185,129,0); } 100% { box-shadow: 0 0 0 0 rgba(16,185,129,0); } }
          .kt-live-label { position: absolute; left: 50%; transform: translateX(-50%); display: flex; flex-direction: column; align-items: center; max-width: 210px; padding: 3px 9px; border: 0; border-radius: 10px; background: rgba(255,255,255,.97); box-shadow: 0 1px 6px rgba(15,23,42,.3); color: #0f172a; font: inherit; font-size: 12px; font-weight: 900; line-height: 1.3; white-space: nowrap; cursor: pointer; }
          .kt-live-label[hidden], .kt-live-label span[hidden] { display: none; }
          .kt-live-label-below { top: calc(100% + 7px); }
          .kt-live-label-above { bottom: calc(100% + 7px); }
          .kt-live-label-line { display: flex; max-width: 192px; }
          .kt-live-label-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: pre; }
          .kt-live-label-place { flex-shrink: 0; max-width: 150px; overflow: hidden; text-overflow: ellipsis; }
          .kt-live-label-sub { display: block; max-width: 192px; overflow: hidden; text-overflow: ellipsis; }
          .kt-live-label-sub { font-size: 11px; font-weight: 700; color: #475569; font-variant-numeric: tabular-nums; direction: ltr; }
          .kt-route-cta { position: relative; isolation: isolate; }
          .kt-route-cta::after { content: ""; position: absolute; inset: 0; border-radius: inherit; border: 2px solid rgba(16,185,129,.9); opacity: 0; pointer-events: none; animation: kt-route-ring 2.2s ease-out infinite; }
          .kt-route-cta svg { animation: kt-route-nudge 2.2s ease-in-out infinite; }
          .kt-route-shine { position: absolute; inset: 0; overflow: hidden; border-radius: inherit; pointer-events: none; }
          .kt-route-shine::after { content: ""; position: absolute; top: 0; bottom: 0; left: 0; width: 45%; background: linear-gradient(100deg, transparent, rgba(255,255,255,.28), transparent); transform: translateX(-120%); animation: kt-route-shine 1.1s ease-in-out .5s 1 both; }
          @keyframes kt-route-ring { 0% { transform: scale(1); opacity: .85; } 70%, 100% { transform: scale(1.07, 1.4); opacity: 0; } }
          @keyframes kt-route-nudge { 0%, 40%, 100% { transform: translate(0, 0); } 15% { transform: translate(3px, -3px); } }
          @keyframes kt-route-shine { to { transform: translateX(330%); } }
          @media (prefers-reduced-motion: reduce) {
            .kt-route-cta::after, .kt-route-cta svg, .kt-route-shine::after { animation: none; }
          }
        `}</style>
        <header className="flex items-center gap-3 bg-white px-3 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] shadow-sm">
          <button type="button" onClick={onClose} aria-label={t("liveSharing.close")} className="kt-glass kt-touchable flex h-11 w-11 shrink-0 items-center justify-center text-slate-800">
            <FiX size={18} />
          </button>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-base font-black text-slate-950">{title}</h2>
            <p className={`truncate text-xs font-bold ${isPlace || ended || (loaded && !target) ? "text-slate-500" : "text-emerald-700"}`}>
              {[status, target && !ended && !isPlace ? agoText(secondsAgo(target.locatedAt, now)) : ""].filter(Boolean).join(" · ")}
            </p>
          </div>
        </header>
        <div className="relative flex-1">
          {/* Inline: maplibre's own CSS makes .maplibregl-map position:
              relative, which collapses an absolute class to zero height. */}
          <div ref={mapNode} style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
          {target ? (
            <button type="button" onClick={recenter} aria-label={me ? t("liveSharing.showBoth") : t("liveSharing.recenter")} className="kt-glass kt-glass-float kt-touchable absolute right-3 top-3 flex h-11 w-11 items-center justify-center text-slate-800">
              <FiCrosshair size={18} />
            </button>
          ) : null}
          {!target ? (
            <div className="absolute inset-x-4 top-4 rounded-2xl bg-white/95 p-4 text-center text-sm font-bold text-slate-700 shadow-lg">
              {!loaded ? t("liveSharing.loading") : ended ? t("liveSharing.endedBody") : source.kind === "share" ? t("liveSharing.waitingForPosition") : t("liveSharing.operatorNotSharingBody")}
            </div>
          ) : null}
        </div>
        <footer className="grid gap-2 bg-white px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
          {tripRoute ? (
            <div data-testid="trip-route-left">
              {nextStop ? (
                <p className="text-base font-black text-slate-950">
                  {stopMinutes === null
                    ? t("liveRouting.trip.toGo", { distance: formatRoadDistance(nextStop.meters) })
                    : nextStop.stop === "pickup"
                      ? t("liveRouting.trip.toPickup", { minutes: stopMinutes, distance: formatRoadDistance(nextStop.meters) })
                      : t("liveRouting.trip.toEnd", { minutes: stopMinutes, distance: formatRoadDistance(nextStop.meters) })}
                </p>
              ) : null}
              <TrafficStrip route={tripRoute.route} leftMeters={driving.position?.left} labels={false} className="mt-2" />
              {tripRoute.route.provider === "mapbox" ? <LiveRouteCredit compact /> : null}
            </div>
          ) : null}
          {target ? (
            <p className="text-sm font-black text-slate-900">
              {!Number.isFinite(metres)
                ? meProblem
                  ? (
                    <span className="flex items-center justify-between gap-3">
                      <span className="min-w-0">{meProblem === "denied" ? t("liveSharing.locationOff") : t("liveSharing.locationNotFound")}</span>
                      <button type="button" onClick={findMe} className="h-9 shrink-0 rounded-full border border-emerald-600 px-4 text-xs font-black text-emerald-700">
                        {meProblem === "denied" && Capacitor.isNativePlatform() ? t("liveSharing.turnOnLocation") : t("liveSharing.tryAgain")}
                      </button>
                    </span>
                  )
                  : t("liveSharing.locatingYou")
                : showEta
                  ? t("liveSharing.awayFromYou", { distance: distanceText(metres), eta: eta || 1 })
                  : t("liveSharing.distanceFromYou", { distance: distanceText(metres) })}
              {approximate ? <span className="block text-xs font-bold text-amber-700">{t("liveSharing.approximate", { m: Math.round(target.accuracyM) })}</span> : null}
              {target.place ? <span className="block truncate text-xs font-semibold text-slate-500">{target.place}</span> : null}
            </p>
          ) : null}
          <div className="grid grid-cols-2 gap-2">
            {/* Animated while it can be used, so it's the obvious next step. */}
            <button type="button" onClick={openRoute} disabled={!target} className={`flex h-11 items-center justify-center gap-2 rounded-2xl bg-slate-950 text-sm font-black text-white disabled:bg-slate-300 ${target ? "kt-route-cta" : ""}`}>
              {target ? <span className="kt-route-shine" aria-hidden="true" /> : null}
              <FiNavigation size={16} />
              {t("liveSharing.route")}
            </button>
            {isMine && source.kind === "share" && !ended ? (
              <button
                type="button"
                onClick={() => {
                  stopLiveShare(source.shareId);
                  onClose?.();
                }}
                className="flex h-11 items-center justify-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 text-sm font-black text-rose-700"
              >
                <FiStopCircle size={16} />
                {t("liveSharing.stopSharing")}
              </button>
            ) : (
              <button type="button" onClick={onClose} className="h-11 rounded-2xl border border-slate-200 bg-white text-sm font-black text-slate-700">
                {t("liveSharing.close")}
              </button>
            )}
          </div>
        </footer>
      </div>
    </AppPortal>
  );
}
