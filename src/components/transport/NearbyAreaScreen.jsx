import DialCodeInput from "../shared/DialCodeInput";
import { useBackToClose } from "../../Backend/hooks/useBrowserBack";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import AreaViewErrorBoundary from "./area/AreaViewErrorBoundary";
import { getPreciseCurrentPosition } from "../../Backend/utils/precisePosition";
import { useAiScreen } from "../../Backend/services/ai/aiScreenContext";
import {
  FiAlertTriangle,
  FiBookmark,
  FiCheckCircle,
  FiChevronDown,
  FiChevronUp,
  FiClock,
  FiCrosshair,
  FiEye,
  FiEyeOff,
  FiLock,
  FiMapPin,
  FiNavigation,
  FiPhone,
  FiPlus,
  FiSearch,
  FiShield,
  FiUnlock,
  FiX,
  FiActivity,
} from "react-icons/fi";
import AppBackTab from "../shared/AppBackTab";
import { useAutoCollapseCard } from "../shared/motionHooks";
import NearbyAreaMap from "./area/NearbyAreaMap";
import { operatorsWithinFleetRadius } from "./area/fleetFocus";
import QuickPlacesRow, { QuickPlaceCard } from "./area/QuickPlacesRow";
import { approvedPlacesFor } from "./area/quickPlaces";
import { useQuickPlaces } from "./area/useQuickPlaces";
import { LiveRoutingButton } from "./area/LiveRouteParts";
import LiveRoutingSheet from "./area/LiveRoutingSheet";
import { useLiveRouting } from "./area/useLiveRouting";
import { RoadReportButton, RoadReportCard, RoadReportSheet } from "./area/RoadReportParts";
import { useRoadReports } from "./area/useRoadReports";
import { openBuyCredits } from "../../Backend/services/creditsDoor";
import { toLngLatArray, toMapPoint } from "./area/mapCoordinates";
import { useTransportPassengerSetting } from "./shared/useTransportPassengerSetting";
import { formatPlaceDistance, resolveAddressLocation, searchLocations, withDistancesFrom } from "../../Backend/services/locationSearchService";
import { findNearbyPlacesOfType, isRoadResult, placeTypeForSearch } from "../../Backend/services/nearbyPlacesByType";
import { getRoadDistancesFrom, getRouteBetweenPoints } from "../../Backend/services/routeService";
import {
  getActiveAreaReports,
  getActiveTrafficSnapshots,
  getActiveTransportOperators,
  getApprovedNearbyLocations,
  deleteNearbySearchHistory,
  getMyNearbyAreaLocationReviews,
  getWeatherCacheNearArea,
  getRecentSearchHistory,
  saveSearchHistory,
  submitNearbyAreaLocation,
  subscribeToAreaViewLiveData,
  subscribeToMyNearbyAreaLocationReviews,
} from "../../Backend/services/nearbyAreaLiveService";
import { lookupCountryIso } from "../../Backend/utils/detectCountry";
import {
  getActiveCountryProfile,
  getCountryPhoneHint,
  normalizeCountryIso,
  storeDetectedCountryContext,
} from "../../data/globalCountryProfiles";
import { getEmergencyContacts } from "../../data/emergencyContacts";
import { ADD_LOCATION_CATEGORIES, NEARBY_PLACE_TYPES, approvedPlaceToSearchResult, matchApprovedPlaces, placeIconSvg } from "../../Backend/services/nearbyPlaceTypes";
import { ADD_CATEGORY_ACTION_KEYS, addCategoryForPlace } from "./area/addCategoryForPlace";
import { isMapFleetTypeVisible } from "../../data/globalTransportCapabilities";
import { haptics, sounds } from "../../Backend/services/feedbackService";
import { showToast } from "../../Backend/services/toastService";
import { fetchLiveOperatorProfile } from "../services/transportFleetService";
import { getTransportSavedPlaces, saveTransportSavedPlace } from "../services/passengerTransportService";
import { useScreenWakeLock } from "../../Backend/hooks/useScreenWakeLock";
import { getNetworkStatus } from "../../Backend/services/networkService";
import { cacheAreaViewData, readAreaViewCache } from "../../Backend/services/areaViewCacheService";
import {
  dismissAreaViewGuide,
  shouldShowAreaViewGuide,
} from "../../Backend/services/areaViewGuideService";
import {
  locationStatusStyles,
  nearbyLocations,
} from "../services/nearbyAreaService";
import EmergencySheet from "../emergency/EmergencySheet";
import { isLateRouteHour } from "./areaViewSafety";
import { useI18n, t } from "../../i18n";
import { t as i18nText } from "../../i18n/index";
import { buildTrafficIntelligence } from "../../Backend/services/trafficSignals";
import { uiText as translateUi, useI18n as useUiLocale } from "../../i18n/index.js";
import AppPortal from "../shared/AppPortal";
import TransportCautionSheet from "./shared/TransportCautionSheet";
import LiveLocationViewer from "../shared/liveLocation/LiveLocationViewer";

const DROP_PIN_CARD_REVEAL_DELAY_MS = 4_000;

const AREA_VIEW_GUIDE_ITEMS = [
  { icon: FiSearch, titleKey: "urride.areaView.guideAddressTitle", bodyKey: "urride.areaView.guideAddressBody" },
  { icon: FiAlertTriangle, titleKey: "urride.areaView.guideNetworkTitle", bodyKey: "urride.areaView.guideNetworkBody" },
  { icon: FiActivity, titleKey: "urride.areaView.guideTrafficTitle", bodyKey: "urride.areaView.guideTrafficBody" },
  { icon: FiNavigation, titleKey: "urride.areaView.guideSmartTitle", bodyKey: "urride.areaView.guideSmartBody" },
  { icon: FiCrosshair, titleKey: "urride.areaView.guideSaveMeTitle", bodyKey: "urride.areaView.guideSaveMeBody" },
  { icon: FiClock, titleKey: "urride.areaView.guideLateTitle", bodyKey: "urride.areaView.guideLateBody" },
];

const ADD_CATEGORY_LABEL_KEYS = {
  Shop: "urride.areaView.addShop",
  School: "urride.areaView.addSchool",
  Supermarket: "urride.areaView.addSupermarket",
  Pharmacy: "urride.areaView.addPharmacy",
  "Hospital / Clinic": "urride.areaView.addHospital",
  Police: "urride.areaView.addPolice",
  "Fire Station": "urride.areaView.addFire",
  "Fuel Station": "urride.areaView.addFuel",
  "Garage / Tyre Repair": "nearbyPlaces.addGarage",
  "Hotel / Safe Stay": "nearbyPlaces.addHotel",
  "ATM / Mobile Money": "nearbyPlaces.addAtm",
  "Pickup Point": "urride.areaView.addPickup",
  "Transport Park": "urride.areaView.addPark",
  Market: "urride.areaView.addMarket",
  Other: "urride.areaView.addOther",
};

const STATUS_LABEL_KEYS = {
  community: "urride.areaView.statusCommunity",
  pending: "urride.areaView.statusPending",
  verified: "urride.areaView.statusVerified",
  approved: "urride.areaView.statusApproved",
  rejected: "urride.areaView.statusRejected",
};

function addCategoryDisplay(category) {
  return ADD_CATEGORY_LABEL_KEYS[category] ? t(ADD_CATEGORY_LABEL_KEYS[category]) : String(category || "");
}

const addCategories = ADD_LOCATION_CATEGORIES;

const SOS_COUNTRY_CACHE_KEY = "kuntai-sos-country-code";
const SOS_FALLBACK_COUNTRY = getActiveCountryProfile().iso2;
const MAP_CENTER_PUBLISH_METERS = 35;
const MAP_CENTER_PUBLISH_DEBOUNCE_MS = 450;
const WEATHER_REFRESH_METERS = 1200;
const WEATHER_REFRESH_MS = 1000 * 60 * 16;
const AREA_CARD_COLLAPSE_MS = 260;
const WEATHER_REFRESH_DEBOUNCE_MS = 900;
const LIVE_AREA_REFRESH_METERS = 1600;
const LIVE_AREA_REFRESH_MS = 1000 * 60 * 2;
const LIVE_AREA_RADIUS_KM = 25;
const AREA_LOCATION_REVIEW_DISMISS_KEY = "kuntai-area-location-review-dismissed-v1";
const ONE_KM_PREVIEW_METERS = 1000;
const ONE_KM_ROUTE_SEARCH_METERS = 1350;
const ONE_KM_ROUTE_START_SNAP_LIMIT_METERS = 160;
const ONE_KM_ROUTE_TIMEOUT_MS = 7000;
const ONE_KM_ROUTE_BEARINGS = [0, 45, 90, 135, 180, 225, 270, 315];
const emergencySearchActions = {
  hospital: {
    query: "hospital",
    addCategory: "Hospital / Clinic",
  },
  police: {
    query: "police station",
    addCategory: "Police",
  },
  pharmacy: {
    query: "pharmacy",
    addCategory: "Pharmacy",
  },
  fire: {
    query: "fire station",
    addCategory: "Fire Station",
  },
  fuel: {
    query: "fuel station",
    addCategory: "Fuel Station",
    areaCategory: "Services",
  },
  garage: {
    query: "car repair",
    addCategory: "Garage / Tyre Repair",
    areaCategory: "Services",
  },
  hotel: {
    query: "hotel",
    addCategory: "Hotel / Safe Stay",
    areaCategory: "Services",
  },
  atm: {
    query: "atm",
    addCategory: "ATM / Mobile Money",
    areaCategory: "Services",
  },
};

const areaCategoryAddDefaults = {
  Pickup: "Pickup Point",
  Shops: "Shop",
  Schools: "School",
  Markets: "Market",
  Emergency: "Hospital / Clinic",
  Services: "Garage / Tyre Repair",
  Community: "Other",
};

const areaCategoryLabels = {
  Fleets: "urride.areaView.lblFleet",
  Pickup: "urride.areaView.lblPickup",
  Shops: "urride.areaView.lblShop",
  Schools: "urride.areaView.lblSchool",
  Markets: "urride.areaView.lblMarket",
  Emergency: "urride.areaView.lblEmergency",
  Services: "nearbyPlaces.lblServices",
  Community: "urride.areaView.lblCommunity",
};

function readCachedSosCountryCode() {
  try {
    return String(localStorage.getItem(SOS_COUNTRY_CACHE_KEY) || "").toUpperCase();
  } catch {
    return "";
  }
}

function cacheSosCountryCode(countryCode) {
  const normalizedCode = String(countryCode || "").toUpperCase();
  if (!normalizedCode) return;

  try {
    localStorage.setItem(SOS_COUNTRY_CACHE_KEY, normalizedCode);
  } catch {
    // Local storage may be blocked; SOS should still work.
  }
}

function createAddLocationDraft() {
  return {
    name: "",
    category: addCategories[0],
    categoryName: "",
    address: "",
    landmark: "",
    phone: "",
    openingHours: "",
    description: "",
    lat: null,
    lng: null,
    coordinatesLabel: "",
    suggestedAddress: "",
    accuracyMeters: null,
    source: "",
  };
}

// "Locate me" saves a place, so it uses the most accurate fix the device gives
// within a few seconds (not the first, often coarse, one) and keeps its exact
// coordinates.
function getBrowserCurrentPosition() {
  if (typeof navigator === "undefined" || !navigator.geolocation) {
    return Promise.reject(new Error(t("urride.areaView.errNotSupported")));
  }
  return getPreciseCurrentPosition();
}

function getFriendlyLocationError(error, fallback) {
  const message = String(error?.message || "").trim();
  if (/kclerrordomain|operation couldn.?t be completed|position unavailable|timeout|permission|denied/i.test(message)) {
    return t("urride.areaView.errGpsFallback");
  }
  return message || fallback || t("urride.areaView.errPermission");
}

function MapCardCollapseButton({ className = "", collapsed, label, onClick }) {
  useUiLocale();
  return (
    <button
      type="button"
      onClick={onClick}
      className={`kt-pressable flex h-12 w-12 flex-none items-center justify-center rounded-full border-2 border-slate-300 bg-white/95 text-xl font-black text-slate-950 shadow-lg backdrop-blur ${className}`}
      aria-label={translateUi(label)}
    >
      {collapsed ? <FiChevronUp strokeWidth={3.2} /> : <FiChevronDown strokeWidth={3.2} />}
    </button>
  );
}

function useMapCardCollapseTransition(collapsed) {
  const [renderExpanded, setRenderExpanded] = useState(!collapsed);
  const [renderCollapsed, setRenderCollapsed] = useState(collapsed);
  const [motion, setMotion] = useState("idle");

  useEffect(() => {
    let timer = null;

    if (collapsed) {
      setRenderExpanded(true);
      setRenderCollapsed(false);
      setMotion("collapse");
      timer = window.setTimeout(() => {
        setRenderExpanded(false);
        setRenderCollapsed(true);
        setMotion("idle");
      }, AREA_CARD_COLLAPSE_MS);
      return () => window.clearTimeout(timer);
    }

    setRenderExpanded(true);
    setRenderCollapsed(true);
    setMotion("expand");
    timer = window.setTimeout(() => {
      setRenderCollapsed(false);
      setMotion("idle");
    }, AREA_CARD_COLLAPSE_MS);

    return () => window.clearTimeout(timer);
  }, [collapsed]);

  return {
    collapsedButtonClass: motion === "expand" ? "kt-area-card-button-out" : "kt-area-card-button-in",
    expandedCardClass: motion === "collapse" ? "kt-area-card-collapse-out" : motion === "expand" ? "kt-area-card-expand-in" : "",
    renderCollapsed,
    renderExpanded,
  };
}

function formatCoordinatesLabel(point) {
  const lat = Number(point?.lat ?? point?.latitude);
  const lng = Number(point?.lng ?? point?.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return "";
  return `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
}

function formatCoordinateCode(point) {
  const lat = Number(point?.lat ?? point?.latitude);
  const lng = Number(point?.lng ?? point?.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return "";
  return `Lat ${lat.toFixed(6)} / Lng ${lng.toFixed(6)}`;
}

function getDisplayAddress(location) {
  const address = String(location?.address || location?.label || location?.fullAddress || "").trim();
  const coordinateCode = formatCoordinateCode(location);
  const coordinateLabel = formatCoordinatesLabel(location);
  if (address && address !== coordinateLabel && address !== coordinateCode) return address;
  return coordinateCode || coordinateLabel || "Selected map location";
}

function buildPinnedLocationPreview(location, fallbackName = "Pinned location") {
  const coordinatesLabel = formatCoordinatesLabel(location);
  const coordinateCode = formatCoordinateCode(location);
  const address = getDisplayAddress(location);

  return {
    ...location,
    address,
    coordinateCode,
    coordinatesLabel,
    label: address,
    name: fallbackName,
  };
}

function buildExactMapPointPreview(location, fallbackName = "Pinned location") {
  const coordinatesLabel = formatCoordinatesLabel(location);
  const coordinateCode = formatCoordinateCode(location);
  const exactLabel = coordinateCode || coordinatesLabel || "Selected map point";
  const suggestedAddress = String(location?.suggestedAddress || location?.address || location?.label || location?.fullAddress || "").trim();
  const hasUsefulSuggestion = suggestedAddress && suggestedAddress !== coordinatesLabel && suggestedAddress !== coordinateCode;

  return {
    ...location,
    address: exactLabel,
    coordinateCode,
    coordinatesLabel,
    label: exactLabel,
    name: fallbackName,
    suggestedAddress: hasUsefulSuggestion ? suggestedAddress : "",
  };
}

const PICKED_SPOT_TOLERANCE = 0.00002; // about 2 m

function isSameSpot(first, second) {
  const a = [Number(first?.lat), Number(first?.lng)];
  const b = [Number(second?.lat), Number(second?.lng)];
  if (![...a, ...b].every(Number.isFinite)) return false;
  return Math.abs(a[0] - b[0]) <= PICKED_SPOT_TOLERANCE && Math.abs(a[1] - b[1]) <= PICKED_SPOT_TOLERANCE;
}

// The location a picker hands back without waiting for the map lookup. When
// the street name for this exact spot is already known it is used; otherwise
// the coordinates go back now, with resolveAddress() to read the street name.
function buildInstantPickedLocation(point, knownPreview, fallbackName, source) {
  const lat = Number(point?.lat ?? point?.latitude);
  const lng = Number(point?.lng ?? point?.longitude);
  if (knownPreview && !knownPreview.addressPending && isSameSpot(knownPreview, { lat, lng })) {
    const { resolveAddress: _ignored, ...known } = knownPreview;
    return { ...known, source };
  }
  const preview = buildPinnedLocationPreview({ lat, lng }, fallbackName);
  return {
    ...preview,
    addressPending: true,
    source,
    resolveAddress: () => reverseGeocodePoint({ lat, lng })
      .then((location) => buildPinnedLocationPreview(location, fallbackName))
      .catch(() => null),
  };
}

function formatPinnedLocationStatus(prefix, location) {
  const address = getDisplayAddress(location);
  const coordinateCode = location?.coordinateCode || formatCoordinateCode(location);
  const coordinates = coordinateCode || location?.coordinatesLabel || formatCoordinatesLabel(location);
  const coordinateSuffix = coordinates && coordinates !== address ? `. ${coordinates}` : "";
  return `${prefix}${address}${coordinateSuffix}`.trim();
}

function getReviewNoticeKey(review) {
  if (!review?.id) return "";
  return [review.id, review.status, review.reviewedAt || review.updatedAt || ""].join(":");
}

function readDismissedReviewNoticeKeys() {
  try {
    const parsed = JSON.parse(localStorage.getItem(AREA_LOCATION_REVIEW_DISMISS_KEY) || "[]");
    return new Set(Array.isArray(parsed) ? parsed.filter(Boolean) : []);
  } catch {
    return new Set();
  }
}

function dismissReviewNoticeKey(key) {
  if (!key) return;
  try {
    const dismissed = readDismissedReviewNoticeKeys();
    dismissed.add(key);
    localStorage.setItem(AREA_LOCATION_REVIEW_DISMISS_KEY, JSON.stringify(Array.from(dismissed).slice(-60)));
  } catch {
    // The card can still be dismissed for this session when storage is blocked.
  }
}

function pickLatestUndismissedReviewNotice(reviews = []) {
  const dismissed = readDismissedReviewNoticeKeys();
  return reviews.find((review) => {
    const key = getReviewNoticeKey(review);
    return key && !dismissed.has(key);
  }) || null;
}

// MapLibre throws on a centre it cannot place, and on a map that has been
// removed; a stray bad row must not take the whole screen down.
function flyMapTo(map, options = {}) {
  const center = toLngLatArray(options.center);
  if (!map || !center || map._removed || map.__ktRemoved) return;
  try {
    map.flyTo({ ...options, center });
  } catch (error) {
    console.warn("[KunThai] Map move skipped", error);
  }
}

function toRadians(value) {
  return (value * Math.PI) / 180;
}

function distanceInMeters(pointA, pointB) {
  if (!pointA || !pointB) return Infinity;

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

function getAreaReferencePoint(...points) {
  return points.map(normalizePosition).find(Boolean) || null;
}

function sortLocationsByDistance(locations = [], referencePoint = null) {
  if (!referencePoint) return locations;

  return [...locations].sort((first, second) => {
    const firstDistance = distanceInMeters(referencePoint, first);
    const secondDistance = distanceInMeters(referencePoint, second);
    return firstDistance - secondDistance;
  });
}

function getAreaCategoryLabel(category) {
  return areaCategoryLabels[category]
    ? t(areaCategoryLabels[category])
    : String(category || t("urride.areaView.lblLocation")).toLowerCase();
}

// A whole translated phrase per category ("Add pickup point"), so languages
// that inflect the noun or put the verb last read naturally.
function getAddCategoryActionLabel(category) {
  return t(ADD_CATEGORY_ACTION_KEYS[category] || "urrideMapFix2.addLocation");
}

function getAddCategoryForAreaCategory(category) {
  return areaCategoryAddDefaults[category] || "";
}

function getAddLocationDraftForCategory(categoryHint = "") {
  const draft = createAddLocationDraft();
  const normalizedHint = String(categoryHint || "").trim();
  if (!normalizedHint) return draft;

  const directCategory = addCategories.find((category) => category.toLowerCase() === normalizedHint.toLowerCase());
  const mappedCategory = directCategory || getAddCategoryForAreaCategory(normalizedHint);

  if (mappedCategory && mappedCategory !== "Other") {
    return { ...draft, category: mappedCategory };
  }

  return {
    ...draft,
    category: "Other",
    categoryName: mappedCategory === "Other" ? "" : normalizedHint,
  };
}

function destinationPointFromDistance(origin, distanceMeters, bearingDegrees = 90) {
  const lat = Number(origin?.lat);
  const lng = Number(origin?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const earthRadius = 6371000;
  const angularDistance = distanceMeters / earthRadius;
  const bearing = toRadians(bearingDegrees);
  const startLat = toRadians(lat);
  const startLng = toRadians(lng);

  const endLat = Math.asin(
    Math.sin(startLat) * Math.cos(angularDistance) +
      Math.cos(startLat) * Math.sin(angularDistance) * Math.cos(bearing),
  );
  const endLng =
    startLng +
    Math.atan2(
      Math.sin(bearing) * Math.sin(angularDistance) * Math.cos(startLat),
      Math.cos(angularDistance) - Math.sin(startLat) * Math.sin(endLat),
    );

  return {
    lat: (endLat * 180) / Math.PI,
    lng: (endLng * 180) / Math.PI,
  };
}

function coordinateToPoint(coordinate) {
  if (!Array.isArray(coordinate) || coordinate.length < 2) return null;
  const lng = Number(coordinate[0]);
  const lat = Number(coordinate[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

function pointToCoordinate(point) {
  return [point.lng, point.lat];
}

function getRouteGeometryPoints(geometry) {
  if (geometry?.type !== "LineString" || !Array.isArray(geometry.coordinates)) return [];
  return geometry.coordinates.map(coordinateToPoint).filter(Boolean);
}

function interpolateRoutePoint(start, end, amount) {
  return {
    lat: start.lat + (end.lat - start.lat) * amount,
    lng: start.lng + (end.lng - start.lng) * amount,
  };
}

function buildStraightOneKmPreview(origin) {
  const destination = destinationPointFromDistance(origin, ONE_KM_PREVIEW_METERS, 90);
  if (!destination) return null;

  return {
    label: i18nText("ui.literals.k2c5a55ff33d4"),
    routeMode: "straight",
    distanceMeters: ONE_KM_PREVIEW_METERS,
    origin: {
      ...origin,
      name: "Current location",
    },
    destination: {
      ...destination,
      name: "1 KM point",
    },
    geometry: {
      type: "LineString",
      coordinates: [
        pointToCoordinate(origin),
        pointToCoordinate(destination),
      ],
    },
  };
}

function withRouteTimeout(promise, timeoutMs) {
  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = window.setTimeout(() => reject(new Error("Route lookup timed out")), timeoutMs);
  });

  return Promise.race([promise, timeout]).finally(() => {
    window.clearTimeout(timeoutId);
  });
}

function clipRouteToOneKilometre(origin, route) {
  if (route?.approximate) return null;

  const routePoints = getRouteGeometryPoints(route?.geometry);
  if (routePoints.length < 2) return null;

  const startSnapMeters = distanceInMeters(origin, routePoints[0]);
  if (!Number.isFinite(startSnapMeters) || startSnapMeters > ONE_KM_ROUTE_START_SNAP_LIMIT_METERS) {
    return null;
  }

  const points = startSnapMeters > 2 ? [origin, ...routePoints] : routePoints;
  const clippedCoordinates = [pointToCoordinate(points[0])];
  let travelledMeters = 0;

  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const current = points[index];
    const segmentMeters = distanceInMeters(previous, current);
    if (!Number.isFinite(segmentMeters) || segmentMeters <= 0) continue;

    if (travelledMeters + segmentMeters >= ONE_KM_PREVIEW_METERS) {
      const remainingMeters = ONE_KM_PREVIEW_METERS - travelledMeters;
      const destination = interpolateRoutePoint(previous, current, remainingMeters / segmentMeters);
      clippedCoordinates.push(pointToCoordinate(destination));

      return {
        label: i18nText("ui.literals.k2c5a55ff33d4"),
        routeMode: "road",
        distanceMeters: ONE_KM_PREVIEW_METERS,
        routeDistanceMeters: route.distanceMeters || travelledMeters + segmentMeters,
        startSnapMeters,
        origin: {
          ...origin,
          name: "Current location",
        },
        destination: {
          ...destination,
          name: "1 KM point",
        },
        geometry: {
          type: "LineString",
          coordinates: clippedCoordinates,
        },
      };
    }

    travelledMeters += segmentMeters;
    clippedCoordinates.push(pointToCoordinate(current));
  }

  return null;
}

async function buildRoadOneKmPreview(origin) {
  const candidates = ONE_KM_ROUTE_BEARINGS
    .map((bearing) => ({
      bearing,
      destination: destinationPointFromDistance(origin, ONE_KM_ROUTE_SEARCH_METERS, bearing),
    }))
    .filter((candidate) => candidate.destination);

  const routeResults = await Promise.allSettled(
    candidates.map(async (candidate) => {
      const route = await withRouteTimeout(
        getRouteBetweenPoints(origin, candidate.destination),
        ONE_KM_ROUTE_TIMEOUT_MS,
      );
      const preview = clipRouteToOneKilometre(origin, route);
      if (!preview) return null;

      const routePointCount = route.geometry?.coordinates?.length || 0;
      const routeDistance = Number(route.distanceMeters || 0);
      const distancePenalty = Number.isFinite(routeDistance)
        ? Math.abs(routeDistance - ONE_KM_ROUTE_SEARCH_METERS) * 0.08
        : 120;
      const detailBonus = Math.min(routePointCount, 24);

      return {
        ...preview,
        bearing: candidate.bearing,
        score: preview.startSnapMeters * 6 + distancePenalty - detailBonus,
      };
    }),
  );

  return routeResults
    .map((result) => (result.status === "fulfilled" ? result.value : null))
    .filter(Boolean)
    .sort((first, second) => first.score - second.score)[0] || null;
}

async function reverseGeocodePoint(point) {
  const lat = Number(point?.lat ?? point?.latitude);
  const lng = Number(point?.lng ?? point?.longitude);
  const fallbackAddress = formatCoordinatesLabel({ lat, lng }) || "Selected map location";

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return {
      address: "Selected map location",
      city: "",
      country: "",
      countryCode: "",
      lat: null,
      lng: null,
    };
  }

  try {
    const response = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}`,
      { headers: { Accept: "application/json" } },
    );

    if (!response.ok) throw new Error("Location details unavailable");

    const data = await response.json();
    const address = data?.address || {};
    const countryCode = normalizeCountryIso(address.country_code || address.country);
    return {
      address: data?.display_name || fallbackAddress,
      city: address.city || address.town || address.village || address.county || "",
      country: address.country || "",
      countryCode,
      lat,
      lng,
    };
  } catch {
    return {
      address: fallbackAddress,
      city: "",
      country: "",
      countryCode: "",
      lat,
      lng,
    };
  }
}

function normalizePosition(position) {
  const lat = Number(position?.lat);
  const lng = Number(position?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { ...position, lat, lng };
}

// "Hospital", "Clinic", "Bank": the label of a place found by its kind.
function placeKindLabel(kind) {
  const key = String(kind || "");
  return key ? t(`nearbyPlaces.kind${key[0].toUpperCase()}${key.slice(1)}`) : "";
}

// Places of one kind (an emergency button, or "hospital" typed): every place
// OpenStreetMap has tagged as that kind around the person, nearest first,
// instead of the word search's addresses ("Hospital Road"). When no server
// answers, or none is near, the word search runs without its roads.
async function searchPlacesOfKind(placeType, text, around, searchCenter, sortByDistance) {
  const places = await findNearbyPlacesOfType(placeType, around, { labelFor: placeKindLabel }).catch(() => null);
  if (places?.length) return places;
  const words = await searchLocations(text, searchCenter, { sortByDistance }).catch(() => []);
  return (words || []).filter((place) => !isRoadResult(place));
}

function nearestByRoadFirst(places) {
  const distanceOf = (place) => (Number.isFinite(place.distanceMeters) ? place.distanceMeters : Infinity);
  const approved = places.filter((place) => place.verifiedPlace);
  const others = places.filter((place) => !place.verifiedPlace).sort((left, right) => distanceOf(left) - distanceOf(right));
  return [...approved, ...others];
}

function getShortAddress(result) {
  return [result.address || result.fullAddress || result.placeName, result.country]
    .filter(Boolean)
    .join(", ") || "Address details unavailable";
}

function buildInitialMapDestination(destination) {
  if (!destination) return null;
  const lat = Number(destination.lat ?? destination.latitude);
  const lng = Number(destination.lng ?? destination.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  return {
    id: destination.id || `destination-${lat}-${lng}`,
    type: destination.type || "destination",
    name: destination.name || destination.label || "Selected destination",
    category: destination.category || (destination.type === "seller" ? "Seller" : "Destination"),
    address: destination.address || destination.fullAddress || "",
    distance: destination.distance || (destination.type === "seller" ? "Seller location" : "Selected location"),
    status: destination.status || "verified",
    description:
      destination.description ||
      (destination.type === "seller"
        ? "Seller store location from UrMall."
        : "Selected destination from KunThai."),
    lat,
    lng,
  };
}

function getInitialDestinationSearchText(destination) {
  return String(
    destination?.searchQuery ||
      destination?.query ||
      destination?.name ||
      destination?.label ||
      destination?.address ||
      destination?.fullAddress ||
      "",
  ).trim();
}

function buildRouteWaypoint(point, fallbackName) {
  if (!point) return null;
  const rawLat = point.lat ?? point.latitude;
  const rawLng = point.lng ?? point.longitude;
  const lat = rawLat == null || rawLat === "" ? null : Number(rawLat);
  const lng = rawLng == null || rawLng === "" ? null : Number(rawLng);
  const searchQuery = String(
    point.searchQuery || point.address || point.fullAddress || point.label || point.name || "",
  ).trim();

  return {
    ...point,
    name: fallbackName,
    label: fallbackName,
    address: point.address || point.fullAddress || searchQuery,
    searchQuery,
    lat: Number.isFinite(lat) ? lat : null,
    lng: Number.isFinite(lng) ? lng : null,
  };
}

async function resolveRouteWaypoint(point, center, fallbackName) {
  const waypoint = buildRouteWaypoint(point, fallbackName);
  if (!waypoint) return null;
  if (Number.isFinite(waypoint.lat) && Number.isFinite(waypoint.lng)) return waypoint;
  if (!waypoint.searchQuery) return null;

  // Only a result in the typed community / town / country (near the person
  // when known) is used; a same-named place elsewhere is never picked.
  const { place: result } = await resolveAddressLocation(waypoint.searchQuery, center);
  const lat = Number(result?.lat);
  const lng = Number(result?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  return {
    ...waypoint,
    address: waypoint.address || result.address || result.name || waypoint.searchQuery,
    lat,
    lng,
  };
}

function isFutureOrMissing(value) {
  if (!value) return true;
  const timestamp = new Date(value).getTime();
  return !Number.isFinite(timestamp) || timestamp > Date.now();
}

function NearbyAreaScreenContent({
  active = true,
  onBack,
  onDone,
  onLocationPicked,
  // Hand the picked spot back at once (see handleAddDroppedPinLocation).
  instantPick = false,
  initialDestination = null,
  autoRoute = false,
  mode = "standard",
  pickerStart = "current",
  pickerLabels = null,
  initialEmergencyRequest = null,
  backLabel = "Back to transport",
  // Tapping an operator marker: called with { fleetId, companyId }.
  onOpenOperatorProfile,
}) {
  useI18n();
  // Stale-while-refresh: paint the last successful Area View immediately, then
  // let the existing live subscriptions and fetch effects refresh it.
  const [initialAreaCache] = useState(() => readAreaViewCache({ allowStale: true }));
  const [activeLocation, setActiveLocation] = useState(nearbyLocations[0]);
  const [locationPanelOpen, setLocationPanelOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [mapCenter, setMapCenter] = useState(() => initialAreaCache.position);
  const [userLocation, setUserLocation] = useState(() => initialAreaCache.position);
  const [focusMode, setFocusMode] = useState(false);
  const [mapLocked, setMapLocked] = useState(false);
  const [lockedExitNudge, setLockedExitNudge] = useState(0);
  // Focus (eye) and lock both mean "I'm watching the map": keep the screen on.
  useScreenWakeLock(focusMode || mapLocked);
  const mapLockedRef = useRef(false);
  mapLockedRef.current = mapLocked;

  // Leaving while locked is refused: double buzz, the lock button shakes, and
  // a short toast says why. Used by the back tab and the phone's back action.
  const warnLockedExit = useCallback(() => {
    haptics.doubleShake();
    setLockedExitNudge((count) => count + 1);
    showToast(t("urride.areaView.unlockBeforeExit"), "warning");
  }, []);

  // While locked, park a guard entry on top of history. The phone's back
  // button / gesture pops it; we put it straight back and warn, so the screen
  // cannot be left until it is unlocked. Unlocking removes the guard.
  useEffect(() => {
    if (!mapLocked || typeof window === "undefined") return undefined;
    const guardId = `area-lock-${Date.now()}`;
    window.history.pushState({ ...(window.history.state || {}), kuntaiBackLayer: undefined, kuntaiAreaLock: guardId }, "", window.location.href);
    const onPopState = (event) => {
      if (event.state?.kuntaiAreaLock === guardId) return; // a layer above the guard closed
      window.history.pushState({ ...(event.state || {}), kuntaiBackLayer: undefined, kuntaiAreaLock: guardId }, "", window.location.href);
      warnLockedExit();
    };
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
      if (window.history.state?.kuntaiAreaLock === guardId) window.history.back();
    };
  }, [mapLocked, warnLockedExit]);

  // Locking tells the user straight away that the screen can't be left (and
  // stays on) until they unlock; unlocking confirms it.
  const toggleMapLock = useCallback(() => {
    const next = !mapLockedRef.current;
    setMapLocked(next);
    haptics.light();
    showToast(next ? t("urride.areaView.lockedToast") : t("urride.areaView.unlockedToast"), "info");
  }, []);

  useEffect(() => {
    if (!lockedExitNudge) return undefined;
    const timer = window.setTimeout(() => setLockedExitNudge(0), 650);
    return () => window.clearTimeout(timer);
  }, [lockedExitNudge]);
  const [searchOverlayOpen, setSearchOverlayOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searchSortByDistance, setSearchSortByDistance] = useState(false);
  const [selectionLocked, setSelectionLocked] = useState(false);
  const [mapInstance, setMapInstance] = useState(null);
  const [selectedSearchLocation, setSelectedSearchLocation] = useState(null);
  // Before a route starts the person sees the place first (where it is, how
  // far, about how long) and picks Route there or Close. `fromEntry` = Area
  // View was opened just to route there (a shop, a profile, a booking): Close
  // then goes back where they came from.
  const [routePreview, setRoutePreview] = useState(null);

  function previewRouteTo(location, { fromEntry = false } = {}) {
    if (!Number.isFinite(Number(location?.lat)) || !Number.isFinite(Number(location?.lng))) {
      setSelectedSearchLocation(location);
      return;
    }
    setSelectedSearchLocation(null);
    setRoutePreview({ location, fromEntry });
  }

  // A route requested from outside Area View. Screens that already showed the
  // place (Live location viewer) and emergencies route straight away.
  function startEntryRoute(location) {
    if (initialDestination?.routePreviewed || initialEmergencyRequest) {
      setSelectedSearchLocation(location);
      return;
    }
    previewRouteTo(location, { fromEntry: true });
  }

  function confirmRoutePreview() {
    const location = routePreview?.location;
    setRoutePreview(null);
    if (location) setSelectedSearchLocation(location);
  }

  function closeRoutePreview() {
    const fromEntry = routePreview?.fromEntry;
    setRoutePreview(null);
    if (fromEntry) onBack?.();
  }
  const [operatorRoutePlan, setOperatorRoutePlan] = useState(null);
  const [recenterSignal, setRecenterSignal] = useState(0);
  const [fleetFocusRequest, setFleetFocusRequest] = useState(null);
  const [liveLocations, setLiveLocations] = useState(() => initialAreaCache.locations);
  const [liveOperators, setLiveOperators] = useState(() => initialAreaCache.operators);
  const [liveReports, setLiveReports] = useState(() => initialAreaCache.reports);
  const [trafficSnapshots, setTrafficSnapshots] = useState(() => initialAreaCache.traffic);
  const [recentSearches, setRecentSearches] = useState(() => initialAreaCache.recentSearches);
  const [weatherCache, setWeatherCache] = useState(() => initialAreaCache.weather);
  const [locationReviewNotice, setLocationReviewNotice] = useState(null);
  const [addLocationDraft, setAddLocationDraft] = useState(createAddLocationDraft);
  const [addLocationMode, setAddLocationMode] = useState("form");
  const [addLocationStatus, setAddLocationStatus] = useState("");
  const [addLocationBusy, setAddLocationBusy] = useState(false);
  const [addLocationLocateCautionOpen, setAddLocationLocateCautionOpen] = useState(false);
  const [sosOpen, setSosOpen] = useState(false);
  const [areaCountryCode, setAreaCountryCode] = useState(SOS_FALLBACK_COUNTRY);
  const [detectedCountryCode, setDetectedCountryCode] = useState(SOS_FALLBACK_COUNTRY);
  const [detectingSosCountry, setDetectingSosCountry] = useState(false);
  const [businessPickerMode, setBusinessPickerMode] = useState(pickerStart === "dropPin" ? "dropPin" : "current");
  const [currentPickerLocation, setCurrentPickerLocation] = useState(null);
  const [pickerStatus, setPickerStatus] = useState("");
  const [pickerBusy, setPickerBusy] = useState(false);
  const [dropPinCollapseSignal, setDropPinCollapseSignal] = useState(0);
  const [dropPinExpandSignal, setDropPinExpandSignal] = useState(0);
  const [oneKmMeasurementPreview, setOneKmMeasurementPreview] = useState(null);
  const [oneKmPreviewState, setOneKmPreviewState] = useState("idle");
  const [areaViewGuideOpen, setAreaViewGuideOpen] = useState(shouldShowAreaViewGuide);
  const [dontShowAreaViewGuide, setDontShowAreaViewGuide] = useState(false);
  const mapCenterRef = useRef(null);
  const liveLocationsRef = useRef([]);
  const userLocationRef = useRef(null);
  const lastPublishedCenterRef = useRef(null);
  const mapCenterPublishTimerRef = useRef(null);
  const weatherPositionRef = useRef(null);
  const lastWeatherRefreshAtRef = useRef(0);
  const weatherRefreshTimerRef = useRef(null);
  const liveAreaPositionRef = useRef(null);
  const liveAreaRefreshTimerRef = useRef(null);
  const lastLiveAreaRefreshAtRef = useRef(0);
  const searchRequestRef = useRef(0);
  const sosDetectionRequestRef = useRef(0);
  const areaCountryDetectionRef = useRef("");
  const initialDestinationHandledRef = useRef("");
  const initialEmergencyHandledRef = useRef("");
  const oneKmPreviewRequestRef = useRef(0);
  const dropPinResolveRequestRef = useRef(0);
  const dropPinExpandTimerRef = useRef(null);
  const isOneKmPreview = mode === "oneKmPreview";
  const isBusinessLocationPicker = mode === "businessLocationPicker";

  // KAI knows what the map is showing, so it can help with searching, saving a
  // place or planning a trip. It never states fares, ETAs or routes itself.
  useAiScreen(() => ({
    id: "urride-area-view",
    title: i18nText("ui.literals.k840fdb9f2304"),
    describe: () => [
      isBusinessLocationPicker
        ? "The person is picking an exact location on the map for a business or address (Locate me, or Drop a pin and confirm)."
        : "The person is in Area View, KunThai's map of what is around them.",
      activeLocation?.name ? `Selected place: ${activeLocation.name}${activeLocation.address ? ` — ${activeLocation.address}` : ""}.` : "",
      searchQuery ? `Search box: "${searchQuery}" with ${searchResults.length} result(s) shown.` : "",
      "Searching finds streets, places and businesses as the person types; Locate me and Drop a pin save an exact point.",
    ].filter(Boolean).join(" "),
  }));
  const isSpecialMode = isOneKmPreview || isBusinessLocationPicker;
  const isDropPinPositioning =
    (isBusinessLocationPicker && businessPickerMode === "dropPin") ||
    (!isSpecialMode && adding && addLocationMode === "dropPin");
  const isDropPinPositioningRef = useRef(isDropPinPositioning);
  isDropPinPositioningRef.current = isDropPinPositioning;
  // A tapped post/place location (no auto-route) is a "place view": the map
  // should centre and pin the poster's coordinates, not follow the viewer's
  // own GPS. Only engages when the destination carries real coordinates and we
  // are not in a picker/preview mode.
  const viewTarget = useMemo(() => {
    if (autoRoute || isSpecialMode) return null;
    return buildInitialMapDestination(initialDestination);
  }, [autoRoute, initialDestination, isSpecialMode]);
  const resolvedPickerLabels = {
    historyKey: "area-view-location-picker",
    backLabel: t("urride.areaView.pickerBackLabel"),
    eyebrow: t("urride.areaView.pickerEyebrow"),
    headerCurrentTitle: t("urride.areaView.pickerHeaderCurrent"),
    headerDropTitle: t("urride.areaView.dropPinTitle"),
    cardEyebrow: t("urride.areaView.pickerCardEyebrow"),
    currentHeading: t("urride.areaView.pickerCurrentHeading"),
    dropHeading: t("urride.areaView.pickerDropHeading"),
    dropInstruction: t("urride.areaView.pickerDropInstruction"),
    currentPreparing: t("urride.areaView.pickerCurrentPreparing"),
    currentStatus: t("urride.areaView.pickerCurrentStatus"),
    dropStatus: t("urride.areaView.pickerDropStatus"),
    currentName: "Current location",
    droppedName: "Pinned location",
    ...pickerLabels,
  };
  const areaAddLocationPickerLabels = {
    historyKey: "area-view-add-location-pin",
    backLabel: t("urride.areaView.addBackLabel"),
    eyebrow: t("urride.areaView.toastAreaView"),
    headerCurrentTitle: t("urride.areaView.addHeaderCurrent"),
    headerDropTitle: t("urride.areaView.dropPinTitle"),
    cardEyebrow: t("urride.areaView.addCardEyebrow"),
    currentHeading: t("urride.areaView.pickerCurrentHeading"),
    dropHeading: t("urride.areaView.addDropHeading"),
    dropInstruction: t("urride.areaView.addDropInstruction"),
    currentPreparing: t("urride.areaView.pickerCurrentPreparing"),
    currentStatus: t("urride.areaView.pickerCurrentStatus"),
    dropStatus: t("urride.areaView.addDropStatus"),
    currentName: "Current location",
    droppedName: "Pinned location",
  };

  liveLocationsRef.current = liveLocations;

  const displayLocations = useMemo(() => {
    const ids = new Set();
    const referencePoint = getAreaReferencePoint(mapCenter, userLocation);
    const deduped = [...nearbyLocations, ...liveLocations].filter((location) => {
      if (!location?.id || ids.has(location.id)) return false;
      ids.add(location.id);
      return true;
    });

    return sortLocationsByDistance(deduped, referencePoint);
  }, [liveLocations, mapCenter, userLocation]);

  // The place buttons at the top. One button shows only its own places; with
  // none chosen, the map shows everything.
  const quickPlaces = useQuickPlaces({
    map: mapInstance,
    active: active && !isSpecialMode,
    labelFor: placeKindLabel,
    getState: () => ({
      position: getAreaReferencePoint(userLocationRef.current, userLocation),
      locations: liveLocationsRef.current,
      operators: liveOperators,
    }),
    focusMap: ({ bounds, duration, options }) => setFleetFocusRequest({ key: `${Date.now()}-${Math.random()}`, bounds, duration, options }),
  });
  const closeQuickPlaces = quickPlaces.close;
  const quickPlace = quickPlaces.answer?.quick || null;
  const activeCategory = quickPlace?.category || "All";

  // Live routing: the header button, its card ({ view, tripMeters }), and the
  // distance count the map reports to.
  const liveRouting = useLiveRouting({ active: active && !isSpecialMode });
  const [liveSheet, setLiveSheet] = useState(null);
  const liveAvailable = !isSpecialMode && liveRouting.status.available;
  const closeLiveSheet = () => setLiveSheet(null);

  function pressLiveRouting() {
    haptics.light();
    const { status, on } = liveRouting;
    if (!status.turnedOn) setLiveSheet({ view: "intro" });
    else if (on || !(status.metersLeft > 0)) setLiveSheet({ view: !on && status.buying ? "add" : "manage" });
    else liveRouting.turnOn();
  }

  // True when it is on now; otherwise the next card says what is missing.
  async function turnOnLiveRouting() {
    const status = await liveRouting.turnOn();
    if (!status.available) throw new Error("Live routing is off");
    if (status.metersLeft > 0) return true;
    setLiveSheet({ view: status.buying ? "add" : "manage" });
    return false;
  }

  // What people say is on the road: the pins, the button's card, and the
  // question as the person passes one.
  const [reportSheetOpen, setReportSheetOpen] = useState(false);
  const roadReports = useRoadReports({
    active: active && !isSpecialMode,
    // Not under something that covers the map, where nobody would see it.
    canAsk: !(routePreview || searchOverlayOpen || locationPanelOpen || liveSheet || reportSheetOpen || adding),
    getPosition: () => getAreaReferencePoint(userLocationRef.current, userLocation),
  });

  const filteredLocations = useMemo(() => {
    if (!quickPlace) return displayLocations;
    // The one found is drawn by the search itself (placeScan.js).
    return quickPlace.kind === "added" ? approvedPlacesFor(quickPlace, displayLocations) : [];
  }, [displayLocations, quickPlace]);

  const shouldShowFleetLayer = activeCategory === "All" || activeCategory === "Fleets";
  // "All" shows every live operator around; "Fleets" narrows it to the ones
  // within 15 km of the passenger.
  // Settings → UrRide → Nearby operator alerts off: "All" leaves operators
  // off the map. Tapping Fleets still shows them, since that is asked for.
  const showOperatorsOnAll = useTransportPassengerSetting("nearbyOperators");
  const operatorLocations = useMemo(() => {
    if (!shouldShowFleetLayer) return [];
    if (activeCategory !== "Fleets") return showOperatorsOnAll ? liveOperators : [];
    const reference = getAreaReferencePoint(userLocation, mapCenter);
    return operatorsWithinFleetRadius(liveOperators, reference);
  }, [activeCategory, liveOperators, mapCenter, shouldShowFleetLayer, showOperatorsOnAll, userLocation]);
  const smartTrafficSnapshots = useMemo(
    () =>
      buildTrafficIntelligence({
        slowOperatorsMessage: (count) => i18nText("ui.literals.k314679313007", { value0: count }),
        snapshots: trafficSnapshots,
        reports: liveReports,
        operators: liveOperators,
      }),
    [liveOperators, liveReports, trafficSnapshots],
  );

  const publishLocationReviewNotices = useCallback((reviews = []) => {
    setLocationReviewNotice(pickLatestUndismissedReviewNotice(reviews));
  }, []);

  const filteredMapLocations = useMemo(
    () => filteredLocations.filter((location) => location?.lat != null && location?.lng != null),
    [filteredLocations],
  );
  const initialDestinationKey = useMemo(() => {
    if (!initialDestination) return "";
    return [
      initialDestination.type,
      initialDestination.id,
      getInitialDestinationSearchText(initialDestination),
      initialDestination.lat ?? initialDestination.latitude,
      initialDestination.lng ?? initialDestination.longitude,
      initialDestination.routePlan?.id,
      autoRoute ? "route" : "view",
    ].join(":");
  }, [autoRoute, initialDestination]);

  const openAddLocation = useCallback((rawCategoryHint = "") => {
    // The "+" button hands over its tap event, which is not a category.
    const categoryHint = typeof rawCategoryHint === "string" ? rawCategoryHint : "";
    const draft = getAddLocationDraftForCategory(categoryHint);
    const categoryLabel = getAreaCategoryLabel(categoryHint);
    const hasCategoryHint = Boolean(String(categoryHint || "").trim());

    setLocationPanelOpen(false);
    setAddLocationDraft(draft);
    setAddLocationMode("form");
    setAddLocationStatus(
      hasCategoryHint
        ? i18nText("ui.literals.kc42b75ebc533", { value0: categoryLabel })
        : i18nText("ui.literals.k53a08974dd66"),
    );
    setAddLocationLocateCautionOpen(false);
    setAddLocationBusy(false);
    setFocusMode(false);
    setAdding(true);
  }, []);

  // Tapping the chosen button again shows the whole map again.
  function chooseQuickPlace(id) {
    setLocationPanelOpen(false);
    if (quickPlace?.id === id) quickPlaces.close();
    else quickPlaces.look(id);
  }

  function routeToQuickPlace(place) {
    quickPlaces.close();
    setOperatorRoutePlan(null);
    setActiveLocation(place);
    setSelectedSearchLocation(place);
  }

  const publishLiveOperators = useCallback(
    (operators = []) => {
      const nextOperators = Array.isArray(operators)
        ? operators.filter((operator) =>
            operator?.id &&
            operator?.lat != null &&
            operator?.lng != null &&
            isMapFleetTypeVisible(operator.type, areaCountryCode)
          )
        : [];

      setLiveOperators(nextOperators);
    },
    [areaCountryCode],
  );

  // `physical` is true only for the phone's own GPS position. Dragging the map
  // to look at another country changes what the map shows there, but must not
  // move the app (currency, phone format, market) or the emergency numbers to
  // a country the person is not in.
  const updateAreaCountryFromPoint = useCallback(async (position, { physical = false } = {}) => {
    const point = normalizePosition(position);
    if (!point) return;

    const detectionKey = `${physical ? "gps" : "map"}:${point.lat.toFixed(2)},${point.lng.toFixed(2)}`;
    if (areaCountryDetectionRef.current === detectionKey) return;
    areaCountryDetectionRef.current = detectionKey;

    // Country lookup only: storing it is decided below.
    const nextCountryCode = await lookupCountryIso(point.lat, point.lng);
    if (!nextCountryCode) return;

    setAreaCountryCode(nextCountryCode);
    if (!physical) return;

    setDetectedCountryCode(nextCountryCode);
    cacheSosCountryCode(nextCountryCode);
    // Records where the passenger is, but keeps a country picked in Settings.
    const previousIso = getActiveCountryProfile().iso2;
    const storedIso = storeDetectedCountryContext(nextCountryCode);
    if (storedIso && storedIso !== previousIso) {
      // UrMall keeps per-session catalogues; drop them so the new market loads.
      window.dispatchEvent(new CustomEvent("kunthai-urmall-retention-updated"));
    }
  }, []);

  useEffect(() => {
    if (!isOneKmPreview || !userLocation?.lat || !userLocation?.lng) {
      oneKmPreviewRequestRef.current += 1;
      setOneKmMeasurementPreview(null);
      setOneKmPreviewState("idle");
      return undefined;
    }

    let cancelled = false;
    const requestId = oneKmPreviewRequestRef.current + 1;
    oneKmPreviewRequestRef.current = requestId;

    setOneKmMeasurementPreview(null);
    setOneKmPreviewState("loading");

    buildRoadOneKmPreview(userLocation)
      .then((roadPreview) => {
        if (cancelled || oneKmPreviewRequestRef.current !== requestId) return;

        if (roadPreview) {
          setOneKmMeasurementPreview(roadPreview);
          setOneKmPreviewState("road");
          return;
        }

        setOneKmMeasurementPreview(buildStraightOneKmPreview(userLocation));
        setOneKmPreviewState("straight");
      })
      .catch(() => {
        if (cancelled || oneKmPreviewRequestRef.current !== requestId) return;
        setOneKmMeasurementPreview(buildStraightOneKmPreview(userLocation));
        setOneKmPreviewState("straight");
      });

    return () => {
      cancelled = true;
    };
  }, [isOneKmPreview, userLocation]);

  const handleMapLocationResolved = useCallback((position) => {
    const nextPosition = normalizePosition(position);
    if (!nextPosition) return;

    userLocationRef.current = nextPosition;
    if (!isDropPinPositioningRef.current) mapCenterRef.current = nextPosition;
    updateAreaCountryFromPoint(nextPosition, { physical: true });

    const previousPosition = lastPublishedCenterRef.current;
    const movedMeters = distanceInMeters(previousPosition, nextPosition);
    if (previousPosition && movedMeters < MAP_CENTER_PUBLISH_METERS) return;

    if (mapCenterPublishTimerRef.current) {
      window.clearTimeout(mapCenterPublishTimerRef.current);
    }

    mapCenterPublishTimerRef.current = window.setTimeout(() => {
      lastPublishedCenterRef.current = nextPosition;
      setUserLocation(nextPosition);
      if (!isDropPinPositioningRef.current) {
        mapCenterRef.current = nextPosition;
        setMapCenter(nextPosition);
      }
      mapCenterPublishTimerRef.current = null;
    }, MAP_CENTER_PUBLISH_DEBOUNCE_MS);
  }, [updateAreaCountryFromPoint]);

  useEffect(() => {
    return () => {
      if (mapCenterPublishTimerRef.current) window.clearTimeout(mapCenterPublishTimerRef.current);
      if (weatherRefreshTimerRef.current) window.clearTimeout(weatherRefreshTimerRef.current);
      if (liveAreaRefreshTimerRef.current) window.clearTimeout(liveAreaRefreshTimerRef.current);
      if (dropPinExpandTimerRef.current) window.clearTimeout(dropPinExpandTimerRef.current);
      searchRequestRef.current += 1;
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      cacheAreaViewData({
        locations: liveLocations,
        operators: liveOperators,
        reports: liveReports,
        traffic: trafficSnapshots,
        recentSearches,
        weather: weatherCache,
      });
    }, 700);

    return () => window.clearTimeout(timer);
  }, [liveLocations, liveOperators, liveReports, recentSearches, trafficSnapshots, weatherCache]);

  useEffect(() => {
    if (!isBusinessLocationPicker) return;
    setBusinessPickerMode(pickerStart === "dropPin" ? "dropPin" : "current");
    setPickerStatus("");
    setCurrentPickerLocation(null);
  }, [isBusinessLocationPicker, pickerStart]);

  useEffect(() => {
    if (!isBusinessLocationPicker || businessPickerMode !== "current") {
      return undefined;
    }

    let cancelled = false;
    setPickerBusy(true);
    setPickerStatus(resolvedPickerLabels.currentStatus);

    // A fresh, precise fix: the map's live position is rate-limited and can be
    // smoothed onto a route, so it is only the fallback.
    getBrowserCurrentPosition()
      .then((position) => ({
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        accuracyMeters: position.coords.accuracy,
      }))
      .catch(() => userLocationRef.current)
      .then((point) => {
        if (cancelled) return null;
        if (!Number.isFinite(Number(point?.lat)) || !Number.isFinite(Number(point?.lng))) {
          setPickerStatus(t("urride.areaView.errGpsFallback"));
          return null;
        }
        // With instantPick, "Add location" works as soon as the position is
        // known; the street name follows (or is filled in after the pick).
        if (instantPick) {
          setCurrentPickerLocation(buildPinnedLocationPreview({ lat: Number(point.lat), lng: Number(point.lng), addressPending: true }, resolvedPickerLabels.currentName));
        }
        return reverseGeocodePoint(point).then((location) => ({ ...location, accuracyMeters: point.accuracyMeters }));
      })
      .then((location) => {
        if (!location) return;
        if (cancelled) return;
        const nextLocation = buildPinnedLocationPreview(location, resolvedPickerLabels.currentName);
        setCurrentPickerLocation(nextLocation);
        setPickerStatus(t("urride.areaView.pickerCurrentReady"));
      })
      .finally(() => {
        if (!cancelled) setPickerBusy(false);
      });

    return () => {
      cancelled = true;
    };
  }, [businessPickerMode, instantPick, isBusinessLocationPicker, resolvedPickerLabels.currentName, resolvedPickerLabels.currentStatus]);

  const resolveDroppedPinPreview = useCallback(async (point, target) => {
    const nextPosition = normalizePosition(point);
    if (!nextPosition) return;

    const requestId = dropPinResolveRequestRef.current + 1;
    dropPinResolveRequestRef.current = requestId;
    mapCenterRef.current = nextPosition;
    setMapCenter(nextPosition);

    const isBusinessTarget = target === "business";
    if (isBusinessTarget) {
      setPickerBusy(true);
      setPickerStatus(t("urride.areaView.pickerReadingMap"));
    } else {
      setAddLocationBusy(true);
      setAddLocationStatus(t("urride.areaView.addReadingMap"));
    }

    try {
      const location = await reverseGeocodePoint(nextPosition);
      if (dropPinResolveRequestRef.current !== requestId) return;

      const preview = isBusinessTarget
        ? buildPinnedLocationPreview(location, resolvedPickerLabels.droppedName)
        : buildExactMapPointPreview(location, areaAddLocationPickerLabels.droppedName);

      if (isBusinessTarget) {
        setCurrentPickerLocation(preview);
        setPickerStatus(t("urride.areaView.pickerPinReady"));
      } else {
        setAddLocationDraft((current) => ({
          ...current,
          address: current.address,
          lat: preview.lat,
          lng: preview.lng,
          coordinatesLabel: preview.coordinatesLabel,
          suggestedAddress: preview.suggestedAddress,
          source: "dropPin",
        }));
        setAddLocationStatus(t("urride.areaView.addExactPinSaved"));
      }

    } catch (error) {
      if (dropPinResolveRequestRef.current !== requestId) return;
      const message = getFriendlyLocationError(error, t("urride.areaView.errUnableReadPinned"));
      if (isBusinessTarget) {
        setPickerStatus(message);
      } else {
        setAddLocationStatus(message);
      }
    } finally {
      if (dropPinResolveRequestRef.current === requestId) {
        if (isBusinessTarget) {
          setPickerBusy(false);
        } else {
          setAddLocationBusy(false);
        }
      }
    }
  }, [areaAddLocationPickerLabels.droppedName, resolvedPickerLabels.droppedName]);

  const scheduleDropPinCardReveal = useCallback(() => {
    if (dropPinExpandTimerRef.current) {
      window.clearTimeout(dropPinExpandTimerRef.current);
    }
    dropPinExpandTimerRef.current = window.setTimeout(() => {
      dropPinExpandTimerRef.current = null;
      setDropPinExpandSignal((value) => value + 1);
    }, DROP_PIN_CARD_REVEAL_DELAY_MS);
  }, []);

  const handleMapInteractionStart = useCallback((event = {}) => {
    if (event.type !== "dragstart") return;

    if (dropPinExpandTimerRef.current) {
      window.clearTimeout(dropPinExpandTimerRef.current);
      dropPinExpandTimerRef.current = null;
    }

    if (isBusinessLocationPicker && businessPickerMode === "dropPin") {
      setDropPinCollapseSignal((value) => value + 1);
      setPickerStatus(t("urride.areaView.pickerReleaseToRead"));
      return;
    }

    if (!isSpecialMode && adding && addLocationMode === "dropPin") {
      setDropPinCollapseSignal((value) => value + 1);
      setAddLocationStatus(t("urride.areaView.addReleaseToRead"));
    }
  }, [addLocationMode, adding, businessPickerMode, isBusinessLocationPicker, isSpecialMode]);

  const handleMapInteractionEnd = useCallback((event = {}) => {
    if (event.type !== "dragend") return;
    const nextPosition = normalizePosition(event.center);
    if (!nextPosition) return;

    mapCenterRef.current = nextPosition;
    setMapCenter(nextPosition);
    updateAreaCountryFromPoint(nextPosition);

    if (isBusinessLocationPicker && businessPickerMode === "dropPin") {
      resolveDroppedPinPreview(nextPosition, "business");
      scheduleDropPinCardReveal();
      return;
    }

    if (!isSpecialMode && adding && addLocationMode === "dropPin") {
      resolveDroppedPinPreview(nextPosition, "addLocation");
      scheduleDropPinCardReveal();
    }
  }, [addLocationMode, adding, businessPickerMode, isBusinessLocationPicker, isSpecialMode, resolveDroppedPinPreview, scheduleDropPinCardReveal, updateAreaCountryFromPoint]);

  useEffect(() => {
    const incomingRoutePlan = initialDestination?.routePlan;
    const destination = buildInitialMapDestination(initialDestination);
    const searchText = getInitialDestinationSearchText(initialDestination);
    if (!incomingRoutePlan && !destination && !searchText) return;
    if (autoRoute && !mapInstance) return;
    if (initialDestinationHandledRef.current === initialDestinationKey) return;

    initialDestinationHandledRef.current = initialDestinationKey;

    if (incomingRoutePlan) {
      let cancelled = false;
      const searchCenter = mapCenterRef.current || userLocationRef.current || incomingRoutePlan.pickup || incomingRoutePlan.dropoff;

      setSearching(true);
      setSelectionLocked(false);
      setSearchResults([]);
      setLocationPanelOpen(false);
      setSearchOverlayOpen(false);

      Promise.all([
        resolveRouteWaypoint(incomingRoutePlan.pickup, searchCenter, "Pick up point"),
        resolveRouteWaypoint(incomingRoutePlan.dropoff, searchCenter, "Drop off point"),
      ])
        .then(([pickup, dropoff]) => {
          if (cancelled) return;
          if (!pickup || !dropoff) {
            throw new Error("Unable to resolve the passenger route");
          }

          const nextRoutePlan = {
            ...incomingRoutePlan,
            pickup,
            dropoff,
          };

          setOperatorRoutePlan(nextRoutePlan);
          setActiveLocation(dropoff);
          setSearchQuery(dropoff.address || dropoff.name);
          setSelectionLocked(true);
          setSelectedSearchLocation(dropoff);

          flyMapTo(mapInstance, {
            center: [dropoff.lng, dropoff.lat],
            zoom: 14,
            essential: true,
          });
        })
        .catch(() => {
          if (cancelled) return;
          setOperatorRoutePlan(null);
          setSearchQuery(searchText);
          setSearchResults([]);
          setSearchOverlayOpen(true);
          showToast("Route not found", "warning");
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });

      return () => {
        cancelled = true;
      };
    }

    setOperatorRoutePlan(null);

    if (!destination) {
      setSearchQuery(searchText);
      setSelectionLocked(false);
      setSearchResults([]);
      setSearching(true);
      setLocationPanelOpen(false);
      setSearchOverlayOpen(false);

      let cancelled = false;
      const searchCenter = mapCenterRef.current || userLocationRef.current;

      // A saved or typed address is navigated to only when a result sits in its
      // community / town / country (and near the person when their position is
      // known). Otherwise the person picks from the matches, instead of being
      // routed to a same-named street in another country.
      resolveAddressLocation(searchText, searchCenter, {
        countryCode: normalizeCountryIso(initialDestination?.countryCode || initialDestination?.country),
      })
        .then(({ place: result, results }) => {
          if (cancelled) return;

          if (!Number.isFinite(Number(result?.lat)) || !Number.isFinite(Number(result?.lng))) {
            setSearchResults(Array.isArray(results) ? results : []);
            setSearchOverlayOpen(true);
            return;
          }

          const resolvedDestination = {
            ...result,
            id: result.id || `destination-${result.lat}-${result.lng}`,
            type: initialDestination?.type || "destination",
            name: initialDestination?.name || initialDestination?.label || result.name || searchText,
            label: initialDestination?.label || initialDestination?.name || result.label || result.name || searchText,
            category: initialDestination?.category || "Destination",
            address: result.address || result.fullAddress || searchText,
            fullAddress: result.fullAddress || result.address || searchText,
            searchQuery: searchText,
            distance: initialDestination?.distance || "Resolved from Area View search",
            status: initialDestination?.status || "verified",
            description: initialDestination?.description || "Selected destination from KunThai transport.",
          };

          setActiveLocation(resolvedDestination);
          setSearchQuery(resolvedDestination.name);
          setSelectionLocked(true);
          setSearchResults([]);
          setLocationPanelOpen(false);
          setSearchOverlayOpen(false);
          if (autoRoute) startEntryRoute(resolvedDestination);

          saveSearchHistory({ query: searchText, result: resolvedDestination, selected: true }).then(() => {
            getRecentSearchHistory().then(setRecentSearches);
          });

          flyMapTo(mapInstance, {
            center: [resolvedDestination.lng, resolvedDestination.lat],
            zoom: 15.5,
            essential: true,
          });
        })
        .catch(() => {
          if (cancelled) return;
          setSearchResults([]);
          setSearchOverlayOpen(true);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });

      return () => {
        cancelled = true;
      };
    }

    setActiveLocation(destination);
    setSearchQuery(destination.name);
    setSelectionLocked(true);
    setSearchResults([]);
    setSearching(false);
    setLocationPanelOpen(false);
    setSearchOverlayOpen(false);
    if (autoRoute) startEntryRoute(destination);

    flyMapTo(mapInstance, {
      center: [destination.lng, destination.lat],
      zoom: 15.5,
      essential: true,
    });
    // startEntryRoute only reads props this effect already depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRoute, initialDestination, initialDestinationKey, mapInstance]);

  useEffect(() => {
    if (!active) return undefined;
    let mounted = true;

    async function loadLiveAreaData() {
      const initialWeatherPosition = mapCenterRef.current || userLocationRef.current || null;
      // Live operators are country-scoped: never show a foreign operator merely
      // because a radius circle reaches across a border.
      const areaOptions = {
        center: initialWeatherPosition,
        radiusKm: LIVE_AREA_RADIUS_KM,
        countryIso: getActiveCountryProfile().iso2,
      };
      if (!getNetworkStatus().online) {
        weatherPositionRef.current = initialWeatherPosition;
        liveAreaPositionRef.current = initialWeatherPosition;
        return;
      }

      const results = await Promise.allSettled([
          getApprovedNearbyLocations(areaOptions),
          getActiveTransportOperators(areaOptions),
          getActiveAreaReports(areaOptions),
          getActiveTrafficSnapshots(areaOptions),
          getRecentSearchHistory(),
          getWeatherCacheNearArea(initialWeatherPosition),
          getMyNearbyAreaLocationReviews(),
        ]);

      if (!mounted) return;
      const fulfilled = (index) => results[index]?.status === "fulfilled" ? results[index].value : undefined;
      const locations = fulfilled(0);
      const operators = fulfilled(1);
      const reports = fulfilled(2);
      const traffic = fulfilled(3);
      const history = fulfilled(4);
      const weather = fulfilled(5);
      const reviews = fulfilled(6);
      if (Array.isArray(locations)) setLiveLocations(locations);
      if (operators !== undefined) publishLiveOperators(operators);
      if (Array.isArray(reports)) setLiveReports(reports);
      if (Array.isArray(traffic)) setTrafficSnapshots(traffic);
      if (Array.isArray(history)) setRecentSearches(history);
      if (weather !== undefined) setWeatherCache(weather);
      if (Array.isArray(reviews)) publishLocationReviewNotices(reviews);
      weatherPositionRef.current = initialWeatherPosition;
      liveAreaPositionRef.current = initialWeatherPosition;
      lastLiveAreaRefreshAtRef.current = Date.now();
      lastWeatherRefreshAtRef.current = Date.now();
    }

    loadLiveAreaData();

    // Reconnecting refreshes the live area — including the first load, which
    // is skipped when Area View opens offline and would otherwise never run.
    const reloadOnReconnect = () => {
      if (mounted) loadLiveAreaData();
    };
    window.addEventListener("online", reloadOnReconnect);

    const unsubscribe = subscribeToAreaViewLiveData({
      onLocations: (locations) => mounted && setLiveLocations(locations),
      onOperators: (operators) => mounted && publishLiveOperators(operators),
      onReports: (reports) => mounted && setLiveReports(reports),
      onTraffic: (traffic) => mounted && setTrafficSnapshots(traffic),
      onWeather: (weather) => mounted && setWeatherCache(weather),
      getArea: () => ({
        center: mapCenterRef.current || userLocationRef.current || liveAreaPositionRef.current,
        radiusKm: LIVE_AREA_RADIUS_KM,
        countryIso: getActiveCountryProfile().iso2,
      }),
    });
    const unsubscribeReviews = subscribeToMyNearbyAreaLocationReviews((reviews) => {
      if (mounted) publishLocationReviewNotices(reviews);
    });

    return () => {
      mounted = false;
      window.removeEventListener("online", reloadOnReconnect);
      unsubscribe?.();
      unsubscribeReviews?.();
    };
  }, [active, publishLiveOperators, publishLocationReviewNotices]);

  useEffect(() => {
    if (!active) return undefined;
    const expiryTimer = window.setInterval(() => {
      setLiveReports((items) => items.filter((item) => isFutureOrMissing(item.expiresAt)));
      setTrafficSnapshots((items) => items.filter((item) => isFutureOrMissing(item.expiresAt)));
    }, 60000);

    return () => window.clearInterval(expiryTimer);
  }, [active]);

  useEffect(() => {
    if (!active) return undefined;
    const nextPosition = normalizePosition(mapCenter);
    if (!nextPosition) return;
    if (!getNetworkStatus().online) return undefined;

    const previousWeatherPosition = weatherPositionRef.current;
    const movedMeters = distanceInMeters(previousWeatherPosition, nextPosition);
    const now = Date.now();
    const recentlyRefreshed = now - lastWeatherRefreshAtRef.current < WEATHER_REFRESH_MS;
    const previousLiveAreaPosition = liveAreaPositionRef.current;
    const liveAreaMovedMeters = distanceInMeters(previousLiveAreaPosition, nextPosition);
    const liveAreaRefreshDue = now - lastLiveAreaRefreshAtRef.current >= LIVE_AREA_REFRESH_MS;
    const shouldRefreshLiveArea =
      !previousLiveAreaPosition || liveAreaMovedMeters >= LIVE_AREA_REFRESH_METERS || liveAreaRefreshDue;

    if (shouldRefreshLiveArea && !liveAreaRefreshTimerRef.current) {
      liveAreaRefreshTimerRef.current = window.setTimeout(async () => {
        const areaOptions = {
          center: nextPosition,
          radiusKm: LIVE_AREA_RADIUS_KM,
          countryIso: getActiveCountryProfile().iso2,
        };
        let results = null;

        try {
          results = await Promise.all([
            getApprovedNearbyLocations(areaOptions),
            getActiveTransportOperators(areaOptions),
            getActiveAreaReports(areaOptions),
            getActiveTrafficSnapshots(areaOptions),
          ]);
        } catch {
          results = [[], [], [], []];
        }

        const [locations, operators, reports, traffic] = results;
        setLiveLocations(locations);
        publishLiveOperators(operators);
        setLiveReports(reports);
        setTrafficSnapshots(traffic);
        liveAreaPositionRef.current = nextPosition;
        lastLiveAreaRefreshAtRef.current = Date.now();
        liveAreaRefreshTimerRef.current = null;
      }, 1200);
    }

    if (previousWeatherPosition && movedMeters < WEATHER_REFRESH_METERS && recentlyRefreshed) return;

    if (weatherRefreshTimerRef.current) {
      window.clearTimeout(weatherRefreshTimerRef.current);
    }

    weatherRefreshTimerRef.current = window.setTimeout(async () => {
      const weather = await getWeatherCacheNearArea(nextPosition);
      setWeatherCache(weather);
      weatherPositionRef.current = nextPosition;
      lastWeatherRefreshAtRef.current = Date.now();
      weatherRefreshTimerRef.current = null;
    }, WEATHER_REFRESH_DEBOUNCE_MS);

    return () => {
      if (weatherRefreshTimerRef.current) {
        window.clearTimeout(weatherRefreshTimerRef.current);
        weatherRefreshTimerRef.current = null;
      }
    };
  }, [active, mapCenter, publishLiveOperators]);

  useEffect(() => {
    const requestId = searchRequestRef.current + 1;
    searchRequestRef.current = requestId;

    const timeout = window.setTimeout(async () => {
      if (!searchOverlayOpen) {
        if (searchRequestRef.current === requestId) setSearching(false);
        return;
      }

      if (selectionLocked) {
        if (searchRequestRef.current === requestId) {
          setSearchResults([]);
          setSearching(false);
        }
        return;
      }

      const text = searchQuery.trim();

      // Every letter searches (type-ahead), like Google or Apple Maps.
      if (text.length < 1) {
        if (searchRequestRef.current === requestId) {
          setSearchResults([]);
          setSearching(false);
        }
        return;
      }

      setSearching(true);

      try {
        const searchCenter = mapCenterRef.current || userLocationRef.current;
        const placeType = placeTypeForSearch(text);
        const mapResults = placeType
          ? await searchPlacesOfKind(placeType, text, userLocationRef.current || searchCenter, searchCenter, searchSortByDistance)
          : await searchLocations(text, searchCenter, { sortByDistance: searchSortByDistance }).catch(() => []);
        if (searchRequestRef.current !== requestId) return;
        // Places approved on KunThai come first, so a verified garage is not
        // buried under map results (or lost when map search is unavailable).
        const results = [
          ...matchApprovedPlaces(liveLocationsRef.current, text).map(approvedPlaceToSearchResult),
          ...(mapResults || []),
        ];
        // Results are found around the map view, but the distance shown is
        // from the person, the same origin the routing card uses. Straight
        // line first (instant), then the road distance replaces it.
        const origin = userLocationRef.current;
        const measured = origin ? withDistancesFrom(results || [], origin) : results || [];
        setSearchResults(measured);
        if (origin && measured.length) {
          getRoadDistancesFrom(origin, measured).then((meters) => {
            if (searchRequestRef.current !== requestId) return;
            const roadById = new Map(measured.map((place, index) => [place.id, meters[index]]));
            setSearchResults((current) => {
              const updated = current.map((place) => {
                const road = roadById.get(place.id);
                return Number.isFinite(road)
                  ? { ...place, distanceMeters: road, distance: formatPlaceDistance(road), distanceIsRoad: true }
                  : place;
              });
              // "Nearest hospital" means nearest by road: re-order once road
              // distances are known (approved KunThai places stay on top).
              return placeType ? nearestByRoadFirst(updated) : updated;
            });
          });
        }
      } catch {
        if (searchRequestRef.current !== requestId) return;
        setSearchResults([]);
      } finally {
        if (searchRequestRef.current === requestId) {
          setSearching(false);
        }
      }
    }, 250);

    return () => window.clearTimeout(timeout);
  }, [searchOverlayOpen, searchQuery, searchSortByDistance, selectionLocked]);

  const updateAddLocationDraft = useCallback((field, value) => {
    setAddLocationDraft((current) => ({ ...current, [field]: value }));
  }, []);

  const closeAddLocation = useCallback(() => {
    setAdding(false);
    setAddLocationMode("form");
    setAddLocationLocateCautionOpen(false);
    setAddLocationStatus("");
    setAddLocationBusy(false);
    setFocusMode(false);
  }, []);

  const handleAddLocationBack = useCallback(() => {
    if (addLocationMode === "dropPin") {
      setAddLocationMode("form");
      setFocusMode(false);
      setAddLocationStatus(t("urride.areaView.addReviewPinned"));
      return;
    }

    closeAddLocation();
  }, [addLocationMode, closeAddLocation]);

  // The phone's Back: the map (or its picker or price preview) first, then each
  // box on top of it. This screen stays loaded while closed, so it is linked by
  // `active`: a new Back step each time it opens, not only the first time.
  useBackToClose(active, onBack, `area-${mode}`);
  useBackToClose(active && !isSpecialMode && !focusMode && Boolean(quickPlace), quickPlaces.close, "area-quick-place");
  useBackToClose(active && liveAvailable && Boolean(liveSheet), closeLiveSheet, "area-live-routing");
  useBackToClose(active && !isSpecialMode && reportSheetOpen, () => setReportSheetOpen(false), "area-road-report");
  useBackToClose(active && !isSpecialMode && !focusMode && locationPanelOpen, () => setLocationPanelOpen(false), "area-place-card");
  useBackToClose(active && !isSpecialMode && searchOverlayOpen, () => setSearchOverlayOpen(false), "area-search");
  useBackToClose(active && !isSpecialMode && adding, handleAddLocationBack, "area-add-location");
  useBackToClose(active && adding && addLocationLocateCautionOpen, () => setAddLocationLocateCautionOpen(false), "area-locate-caution");

  const startAddLocationDropPin = useCallback(() => {
    setAddLocationLocateCautionOpen(false);
    setAdding(true);
    setAddLocationMode("dropPin");
    setFocusMode(true);
    setAddLocationStatus(areaAddLocationPickerLabels.dropStatus);
    setDropPinCollapseSignal((value) => value + 1);
  }, [areaAddLocationPickerLabels.dropStatus]);

  const confirmAddLocationLocateMe = useCallback(async () => {
    setAddLocationLocateCautionOpen(false);
    setAddLocationBusy(true);
    setAddLocationStatus(t("urride.areaView.addRequestingLocation"));

    try {
      const position = await getBrowserCurrentPosition();
      const point = {
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        accuracyMeters: position.coords.accuracy,
      };

      userLocationRef.current = point;
      mapCenterRef.current = point;
      setUserLocation(point);
      setMapCenter(point);
      setRecenterSignal((value) => value + 1);
      flyMapTo(mapInstance, {
        center: [point.lng, point.lat],
        zoom: 17,
        essential: true,
      });

      const location = await reverseGeocodePoint(point);
      const preview = buildExactMapPointPreview({ ...location, accuracyMeters: point.accuracyMeters }, "Current location");
      setAddLocationDraft((current) => ({
        ...current,
        address: current.address,
        lat: preview.lat,
        lng: preview.lng,
        coordinatesLabel: preview.coordinatesLabel,
        suggestedAddress: preview.suggestedAddress,
        accuracyMeters: point.accuracyMeters,
        source: "currentLocation",
      }));
      setAddLocationStatus(t("urride.areaView.addCurrentSaved"));
    } catch (error) {
      const fallbackPoint = normalizePosition(mapCenterRef.current) || normalizePosition(userLocationRef.current) || normalizePosition(userLocation);
      if (fallbackPoint) {
        const location = await reverseGeocodePoint(fallbackPoint);
        const preview = buildExactMapPointPreview(location, "Selected map point");
        const fallbackStatus = formatPinnedLocationStatus("", preview);
        setAddLocationDraft((current) => ({
          ...current,
          address: current.address,
          lat: preview.lat,
          lng: preview.lng,
          coordinatesLabel: preview.coordinatesLabel,
          suggestedAddress: preview.suggestedAddress,
          source: "selectedMapPoint",
        }));
        setAddLocationMode("form");
        setFocusMode(false);
        setAddLocationStatus(
          i18nText("ui.literals.ked4f01084842", { value0: fallbackStatus ? `${fallbackStatus}. ` : "" }),
        );
      } else {
        setAddLocationStatus(getFriendlyLocationError(error));
      }
    } finally {
      setAddLocationBusy(false);
    }
  }, [mapInstance, userLocation]);

  const confirmAddLocationDroppedPin = useCallback(async () => {
    const center = mapInstance?.getCenter?.();
    const point = center
      ? { lat: center.lat, lng: center.lng }
      : mapCenterRef.current || userLocationRef.current || userLocation;

    if (!Number.isFinite(Number(point?.lat)) || !Number.isFinite(Number(point?.lng))) {
      setAddLocationStatus(t("urride.areaView.addMoveExact"));
      return;
    }

    setAddLocationBusy(true);
    setAddLocationStatus(t("urride.areaView.addReadingPinned"));

    try {
      const location = await reverseGeocodePoint(point);
      const preview = buildExactMapPointPreview(location, areaAddLocationPickerLabels.droppedName);
      setAddLocationDraft((current) => ({
        ...current,
        address: current.address,
        lat: preview.lat,
        lng: preview.lng,
        coordinatesLabel: preview.coordinatesLabel,
        suggestedAddress: preview.suggestedAddress,
        source: "dropPin",
      }));
      setAddLocationMode("form");
      setFocusMode(false);
      setAddLocationStatus(t("urride.areaView.addPinnedSaved"));
    } catch (error) {
      setAddLocationStatus(getFriendlyLocationError(error, t("urride.areaView.errUnableReadPinned")));
    } finally {
      setAddLocationBusy(false);
    }
  }, [areaAddLocationPickerLabels.droppedName, mapInstance, userLocation]);

  const submitAddLocationForReview = useCallback(async () => {
    const category = addLocationDraft.category === "Other"
      ? addLocationDraft.categoryName.trim()
      : addLocationDraft.category;

    if (!addLocationDraft.name.trim()) {
      setAddLocationStatus(t("urride.areaView.addEnterName"));
      return;
    }

    if (!category) {
      setAddLocationStatus(t("urride.areaView.addChooseCategory"));
      return;
    }

    if (!toMapPoint(addLocationDraft)) {
      setAddLocationStatus(t("urride.areaView.addUseLocate"));
      return;
    }

    setAddLocationBusy(true);
    setAddLocationStatus(t("urride.areaView.addSubmitting"));

    try {
      const submitted = await submitNearbyAreaLocation({
        ...addLocationDraft,
        category,
      });
      const pendingLocation = {
        ...submitted,
        id: submitted.id || `submitted-${Date.now()}`,
        name: submitted.name || addLocationDraft.name,
        category: submitted.category || category,
        type: submitted.type || category,
        status: "community",
        visibility: "pending",
        description: submitted.description || addLocationDraft.description || "Submitted for KunThai review.",
        distance: submitted.address || addLocationDraft.address || "Submitted for review",
        lat: submitted.lat ?? addLocationDraft.lat,
        lng: submitted.lng ?? addLocationDraft.lng,
      };

      setLiveLocations((items) => [pendingLocation, ...items.filter((item) => item.id !== pendingLocation.id)]);
      setActiveLocation(pendingLocation);
      setLocationPanelOpen(true);
      flyMapTo(mapInstance, {
        center: [pendingLocation.lng, pendingLocation.lat],
        zoom: 16,
        essential: true,
      });
      closeAddLocation();
    } catch (error) {
      setAddLocationStatus(getFriendlyLocationError(error, t("urride.areaView.errUnableSubmit")));
    } finally {
      setAddLocationBusy(false);
    }
  }, [addLocationDraft, closeAddLocation, mapInstance]);

  const handleUseCurrentArea = useCallback(() => {
    setFocusMode(false);
    setRecenterSignal((value) => value + 1);
  }, []);

  function saveCurrentArea() {
    // Save the spot on screen, which may be far from the passenger's GPS.
    const point = toMapPoint(mapInstance?.getCenter?.() ?? mapCenterRef.current);
    if (!point) {
      showToast(t("ui.literals.k4e4acb0a9ec4"), "warning");
      return;
    }
    const place = [locationPanelOpen && activeLocation, selectedSearchLocation]
      .find((item) => item && isSameSpot(item, point));
    try {
      // Repeated taps must not replace an existing address, photo or contact.
      if (!getTransportSavedPlaces().some((item) => isSameSpot(toMapPoint(item?.coordinates), point))) {
        saveTransportSavedPlace({
          category: "Other",
          customCategory: place?.name || t("urride.menu.places.pickerDroppedName"),
          detectedAddress: place?.address || formatCoordinatesLabel(point),
          coordinates: { latitude: point.lat, longitude: point.lng },
          street: "", fullName: "", contactName: "", phone: "", note: "", frontPictureUrl: "",
        }, { bookmarkOnly: true });
      }
    } catch {
      showToast(t("addressBook.toastSaveFailed"), "danger");
      return;
    }
    haptics.success();
    showToast(t("addressBook.toastSavedLocal"), "success");
  }

  const openEmergencyMode = useCallback(async () => {
    haptics.heavy("transport");
    sounds.emergency("transport");
    const requestId = sosDetectionRequestRef.current + 1;
    sosDetectionRequestRef.current = requestId;
    setSosOpen(true);

    const cachedCountryCode = readCachedSosCountryCode();
    if (cachedCountryCode) {
      setDetectedCountryCode(cachedCountryCode);
    }

    // Emergency numbers follow the phone's own position only. The map centre
    // can have been dragged to another country, so it is never used here.
    const position = userLocationRef.current || userLocation;
    // Read now, not when this screen's code first loaded: the account's
    // country may have been restored (or changed in Settings) since then.
    const fallbackCountryCode = cachedCountryCode || getActiveCountryProfile().iso2;
    if (position?.lat == null || position?.lng == null) {
      setDetectedCountryCode(fallbackCountryCode);
      setDetectingSosCountry(false);
      return;
    }

    setDetectingSosCountry(true);

    const lookedUp = await lookupCountryIso(position.lat, position.lng);

    if (sosDetectionRequestRef.current !== requestId) {
      return;
    }

    // A failed lookup (no signal) keeps the last country this phone was
    // really in rather than replacing it with a guess.
    setDetectedCountryCode(lookedUp || fallbackCountryCode);
    if (lookedUp) cacheSosCountryCode(lookedUp);
    setDetectingSosCountry(false);
  }, [userLocation]);

  const handleEmergencyNearbySearch = useCallback(async (type) => {
    const action = emergencySearchActions[type] || {
      query: String(type || "").trim(),
      label: i18nText("ui.literals.k0266095aee39"),
      description: i18nText("ui.literals.k1de83cecea6f"),
    };
    const query = action.query || String(type || "").trim();

    setSosOpen(false);
    closeQuickPlaces();
    setOperatorRoutePlan(null);
    setLocationPanelOpen(false);
    setSelectedSearchLocation(null);
    setSelectionLocked(false);
    setSearchSortByDistance(true);
    setSearchResults([]);
    setSearchQuery(query);
    setSearchOverlayOpen(true);
    setSearching(true);
  }, [closeQuickPlaces]);

  useEffect(() => {
    if (!initialEmergencyRequest) return;

    const requestKey = [
      initialEmergencyRequest.source || "external",
      initialEmergencyRequest.tripId || "",
      initialEmergencyRequest.searchType || "",
      initialEmergencyRequest.open === false ? "closed" : "open",
    ].join(":");

    if (initialEmergencyHandledRef.current === requestKey) return;
    initialEmergencyHandledRef.current = requestKey;

    setFocusMode(false);

    if (initialEmergencyRequest.searchType) {
      handleEmergencyNearbySearch(initialEmergencyRequest.searchType);
      return;
    }

    if (initialEmergencyRequest.open !== false) {
      openEmergencyMode();
    }
  }, [handleEmergencyNearbySearch, initialEmergencyRequest, openEmergencyMode]);

  function handleEmergencySheetClose() {
    sosDetectionRequestRef.current += 1;
    setSosOpen(false);
    if (detectingSosCountry) {
      setDetectingSosCountry(false);
    }
  }

  const handleSelectSearchResult = useCallback((result) => {
    saveSearchHistory({ query: searchQuery || result.name, result, selected: true }).then(() => {
      getRecentSearchHistory().then(setRecentSearches);
    });
    setSelectionLocked(true);
    setSearchSortByDistance(false);
    setSearchQuery(result.name);
    setSearchResults([]);
    setSearching(false);
    setLocationPanelOpen(false);
    setSearchOverlayOpen(false);
    setOperatorRoutePlan(null);
    previewRouteTo(result);

    if (document.activeElement) document.activeElement.blur();

    flyMapTo(mapInstance, {
      center: [result.lng, result.lat],
      zoom: 15.5,
      essential: true,
    });
  }, [mapInstance, searchQuery]);

  const handleDeleteRecentSearch = useCallback(async (historyId) => {
    setRecentSearches((items) => items.filter((item) => item.id !== historyId));
    const deleted = await deleteNearbySearchHistory(historyId);
    if (!deleted) {
      getRecentSearchHistory().then(setRecentSearches);
    }
  }, []);

  const handleSelectLiveLocation = useCallback((location) => {
    setActiveLocation(location);
    setLocationPanelOpen(true);
    setOperatorRoutePlan(null);
    setSelectedSearchLocation(location);

    flyMapTo(mapInstance, {
      center: [location.lng, location.lat],
      zoom: 15.5,
      essential: true,
    });
  }, [mapInstance]);

  // An operator marker opens the profile their shared link opens. Markers
  // carry the operator's user id, so the fleet is looked up first.
  const operatorProfilePendingRef = useRef("");
  const liveOperatorsRef = useRef(liveOperators);
  liveOperatorsRef.current = liveOperators;
  const handleSelectOperator = useCallback(async (markerOperator) => {
    // The marker keeps the row it was created with; use the latest position.
    const operator = (liveOperatorsRef.current || []).find((item) => item?.id === markerOperator?.id) || markerOperator;
    const operatorUserId = String(operator?.operatorId || operator?.id || "");
    if (!onOpenOperatorProfile || !operatorUserId || operatorProfilePendingRef.current) return;
    if (mapLockedRef.current) {
      warnLockedExit();
      return;
    }
    operatorProfilePendingRef.current = operatorUserId;
    haptics.light();
    try {
      const profile = await fetchLiveOperatorProfile({ ...operator, countryCode: operator.countryCode || areaCountryCode });
      if (profile?.fleetId) {
        onOpenOperatorProfile(profile);
      } else {
        showToast(t("urrideOperatorProfile.unavailable"), "warning");
      }
    } catch {
      showToast(t("urrideOperatorProfile.unavailable"), "warning");
    } finally {
      operatorProfilePendingRef.current = "";
    }
  }, [areaCountryCode, onOpenOperatorProfile, warnLockedExit]);

  const handleSelectReport = useCallback((report) => {
    setActiveLocation({
      id: report.id,
      name: report.title,
      type: report.type,
      category: "Emergency",
      distance: report.roadName || "Live report",
      status: report.severity === "critical" || report.severity === "high" ? "urgent" : "community",
      description: report.description,
      lat: report.lat,
      lng: report.lng,
    });
    setLocationPanelOpen(true);
  }, []);

  const handlePinnedLocationSelect = useCallback((location) => {
    setActiveLocation(location);
    setLocationPanelOpen(true);
    setOperatorRoutePlan(null);
    setSelectedSearchLocation(location);
  }, []);

  const handleGetDirections = useCallback((location = activeLocation) => {
    if (!Number.isFinite(Number(location?.lat)) || !Number.isFinite(Number(location?.lng))) {
      showToast("No exact map point yet", "info");
      return;
    }

    setOperatorRoutePlan(null);
    setSelectedSearchLocation(location);
    flyMapTo(mapInstance, {
      center: [location.lng, location.lat],
      zoom: 15.5,
      essential: true,
    });
  }, [activeLocation, mapInstance]);

  const dismissLocationReviewNotice = useCallback(() => {
    const key = getReviewNoticeKey(locationReviewNotice);
    dismissReviewNoticeKey(key);
    setLocationReviewNotice(null);
  }, [locationReviewNotice]);

  const viewLocationReviewNotice = useCallback(() => {
    if (!locationReviewNotice) return;

    const reviewLocation = {
      ...locationReviewNotice,
      id: `review-${locationReviewNotice.id}`,
      status: locationReviewNotice.status,
      distance: locationReviewNotice.address || formatCoordinateCode(locationReviewNotice) || "Submitted Area View location",
      description: locationReviewNotice.reason
        ? `Admin note: ${locationReviewNotice.reason}`
        : locationReviewNotice.status === "approved"
          ? "KunThai approved this submitted location."
          : "KunThai reviewed this submitted location.",
    };

    setActiveLocation(reviewLocation);
    setLocationPanelOpen(true);
    flyMapTo(mapInstance, {
      center: [reviewLocation.lng, reviewLocation.lat],
      zoom: 16,
      essential: true,
    });
  }, [locationReviewNotice, mapInstance]);

  const handleAddCurrentPickerLocation = useCallback(() => {
    if (!currentPickerLocation) return;
    if (!instantPick) {
      onLocationPicked?.(currentPickerLocation);
      return;
    }
    onLocationPicked?.(buildInstantPickedLocation(currentPickerLocation, currentPickerLocation, resolvedPickerLabels.currentName, currentPickerLocation.source || "currentLocation"));
  }, [currentPickerLocation, instantPick, onLocationPicked, resolvedPickerLabels.currentName]);

  // With instantPick (the Explore composer), "Add location" hands the pin back
  // at once: the street name already read for this spot is used, otherwise
  // the coordinates go back now and resolveAddress() lets the caller fill the
  // street name in afterwards. Waiting for the map lookup felt like a search.
  // Other pickers (registrations, addresses) still wait for the street name.
  const handleAddDroppedPinLocation = useCallback(async () => {
    const center = mapInstance?.getCenter?.();
    const point = center
      ? { lat: center.lat, lng: center.lng }
      : mapCenterRef.current || userLocationRef.current || userLocation;

    if (!point?.lat || !point?.lng) {
      setPickerStatus(t("urride.areaView.pickerMoveExact"));
      return;
    }

    if (instantPick) {
      dropPinResolveRequestRef.current += 1;
      setPickerBusy(false);
      onLocationPicked?.(buildInstantPickedLocation(point, currentPickerLocation, resolvedPickerLabels.droppedName, "dropPin"));
      return;
    }

    setPickerBusy(true);
    setPickerStatus(t("urride.areaView.pickerReadingMap"));

    try {
      const location = await reverseGeocodePoint(point);
      const preview = buildPinnedLocationPreview(location, resolvedPickerLabels.droppedName);
      onLocationPicked?.({
        ...preview,
        source: "dropPin",
      });
    } catch (error) {
      setPickerStatus(getFriendlyLocationError(error, t("urride.areaView.errUnableReadPinned")));
    } finally {
      setPickerBusy(false);
    }
  }, [currentPickerLocation, instantPick, mapInstance, onLocationPicked, resolvedPickerLabels.droppedName, userLocation]);

  const addLocationPinnedPreview = toMapPoint(addLocationDraft)
    ? buildExactMapPointPreview(addLocationDraft, areaAddLocationPickerLabels.droppedName)
    : null;

  function acceptAreaViewGuide() {
    if (dontShowAreaViewGuide) dismissAreaViewGuide();
    setAreaViewGuideOpen(false);
  }

  return (
    <div className="kt-mobile-screen kt-safe-screen overflow-hidden bg-slate-950 text-white" data-back-swipe-scope>
      <section className="relative h-full overflow-hidden">
        <NearbyAreaMap
          active={active}
          onLocationResolved={handleMapLocationResolved}
          onMapReady={setMapInstance}
          selectedLocation={isSpecialMode ? null : selectedSearchLocation}
          routePlan={operatorRoutePlan}
          focusMode={isSpecialMode ? true : focusMode}
          operatorLocations={isSpecialMode ? [] : operatorLocations}
          nearbyMapLocations={isSpecialMode ? [] : filteredMapLocations}
          reportLocations={isSpecialMode ? [] : liveReports}
          trafficSnapshots={isSpecialMode ? [] : smartTrafficSnapshots}
          weatherCache={weatherCache}
          onMapLocationSelect={handleSelectLiveLocation}
          onReportSelect={handleSelectReport}
          onOperatorSelect={handleSelectOperator}
          onMapInteractionStart={handleMapInteractionStart}
          onMapInteractionEnd={handleMapInteractionEnd}
          recenterSignal={recenterSignal}
          measurementPreview={oneKmMeasurementPreview}
          viewTarget={viewTarget}
          pinSelectionActive={isDropPinPositioning}
          focusBoundsRequest={isSpecialMode ? null : fleetFocusRequest}
          liveRouting={liveAvailable ? liveRouting : null}
          onLiveNeedsMore={(tripMeters) => setLiveSheet({ view: "add", tripMeters })}
          roadReports={isSpecialMode ? null : roadReports.reports}
          onRoadReportSelect={roadReports.about}
          onRoadPosition={isSpecialMode ? null : roadReports.moved}
          messagesHidden={Boolean(roadReports.card)}
        >
          <div className="pointer-events-none absolute inset-0 z-10">
            {!isSpecialMode && !focusMode &&
              filteredLocations.map((location) => (
                <MapPinButton
                  key={location.id}
                  location={location}
                  active={activeLocation?.id === location.id}
                  onSelect={handlePinnedLocationSelect}
                />
              ))}
          </div>
        </NearbyAreaMap>

        {isOneKmPreview ? (
          <OneKmPreviewChrome
            onBack={onBack}
            onDone={onDone || onBack}
            backLabel={backLabel}
            ready={Boolean(oneKmMeasurementPreview)}
            previewState={oneKmPreviewState}
          />
        ) : null}

        {isBusinessLocationPicker ? (
          <BusinessLocationPickerChrome
            mode={businessPickerMode}
            status={pickerStatus}
            busy={pickerBusy}
            currentLocation={currentPickerLocation}
            labels={resolvedPickerLabels}
            onBack={onBack}
            onUseCurrent={handleAddCurrentPickerLocation}
            onDropPin={() => {
              setBusinessPickerMode("dropPin");
              setCurrentPickerLocation(null);
              setPickerStatus(resolvedPickerLabels.dropStatus);
              setDropPinCollapseSignal((value) => value + 1);
            }}
            onAddDroppedPin={handleAddDroppedPinLocation}
            addWhileBusy={instantPick}
            collapseSignal={dropPinCollapseSignal}
            expandSignal={dropPinExpandSignal}
          />
        ) : null}

        {!isSpecialMode && adding && addLocationMode === "dropPin" ? (
          <BusinessLocationPickerChrome
            mode="dropPin"
            status={addLocationStatus}
            busy={addLocationBusy}
            currentLocation={addLocationPinnedPreview}
            labels={areaAddLocationPickerLabels}
            onBack={handleAddLocationBack}
            onUseCurrent={() => setAddLocationLocateCautionOpen(true)}
            onDropPin={startAddLocationDropPin}
            onAddDroppedPin={confirmAddLocationDroppedPin}
            collapseSignal={dropPinCollapseSignal}
            expandSignal={dropPinExpandSignal}
          />
        ) : null}

        {!isSpecialMode && !(adding && addLocationMode === "dropPin") && (
        <header className="pointer-events-none absolute left-0 right-0 top-0 z-20 px-3 py-3 sm:px-5">
          <div className="pointer-events-auto flex items-center gap-1.5 sm:gap-3">
            <AppBackTab
              onBack={() => {
                if (mapLockedRef.current) {
                  warnLockedExit();
                  return;
                }
                onBack?.();
              }}
              label={mapLocked ? t("urride.areaView.mapLocked") : backLabel}
              historyKey="transport-nearby-area"
              // Linked above: this bar is gone while a pin is dropped.
              useHistoryLayer={false}
              enableSwipe={false}
              className={`h-12 w-11 sm:w-12 ${mapLocked ? "kt-glass-clear opacity-70" : "kt-glass-float"}`}
              iconSize={22}
            />

            <button
              type="button"
              onClick={() => setSearchOverlayOpen(true)}
              aria-label={searchQuery || t("urride.areaView.searchPlaceholder")}
              className="flex h-12 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-2xl bg-white/95 px-2.5 text-left text-slate-900 shadow-lg min-[390px]:justify-start sm:gap-3 sm:px-4"
            >
              <FiSearch className="shrink-0 text-slate-400" size={18} />
              <span className="hidden truncate text-[13px] font-black min-[350px]:inline min-[390px]:text-sm sm:hidden">{searchQuery || t("liveRouting.search")}</span>
              <span className="hidden truncate text-base font-black sm:inline">{searchQuery || t("urride.areaView.searchPlaceholder")}</span>
            </button>

            {liveAvailable ? (
              <LiveRoutingButton on={liveRouting.on} metersLeft={liveRouting.status.metersLeft} turnedOn={liveRouting.turnedOn} onPress={pressLiveRouting} />
            ) : null}

            <button
              type="button"
              onClick={() => setFocusMode((value) => !value)}
              data-direction="area-focus"
              className={`flex h-12 w-10 shrink-0 items-center justify-center rounded-2xl shadow-lg transition sm:w-12 ${
                focusMode ? "bg-slate-950 text-white" : "bg-white/95 text-slate-900 hover:bg-white"
              }`}
              aria-label={focusMode ? t("urride.areaView.exitFocus") : t("urride.areaView.enterFocus")}
            >
              {focusMode ? <FiEyeOff size={21} /> : <FiEye size={21} />}
            </button>

            <button
              type="button"
              onClick={toggleMapLock}
              data-direction="area-lock"
              className={`${lockedExitNudge ? "kt-double-shake " : ""}flex h-12 w-10 shrink-0 items-center justify-center rounded-2xl shadow-lg transition sm:w-12 ${
                mapLocked ? "bg-green-600 text-white" : "bg-white/95 text-slate-900 hover:bg-white"
              }`}
              aria-label={mapLocked ? t("urride.areaView.unlockMap") : t("urride.areaView.lockMap")}
            >
              {mapLocked ? <FiLock size={21} /> : <FiUnlock size={21} />}
            </button>

            <button
              type="button"
              onClick={openAddLocation}
              data-direction="area-add-location"
              className="flex h-12 w-10 shrink-0 items-center justify-center rounded-2xl bg-green-600 text-white shadow-lg transition hover:bg-green-700 sm:w-12"
              aria-label={t("urride.areaView.addLocationAria")}
            >
              <FiPlus size={22} />
            </button>
          </div>

          {!focusMode && <QuickPlacesRow activeId={quickPlace?.id} onChoose={chooseQuickPlace} />}
        </header>
        )}

        {!isSpecialMode && !focusMode && (
          <div
            className="area-view-side-actions absolute right-3 z-30 grid gap-3 sm:right-5"
            data-lifted={quickPlaces.answer?.phase === "found" ? "true" : undefined}
          >
            <RoadReportButton
              onPress={() => {
                haptics.light();
                setReportSheetOpen(true);
              }}
            />

            <button
              type="button"
              onClick={openEmergencyMode}
              data-direction="area-sos"
              className="kt-pressable flex h-12 w-12 items-center justify-center rounded-full bg-red-600 text-white shadow-xl"
              aria-label={t("urride.areaView.openSos")}
            >
              <FiAlertTriangle size={22} />
            </button>

            <button
              type="button"
              onClick={handleUseCurrentArea}
              className="kt-pressable flex h-12 w-12 items-center justify-center rounded-full bg-slate-950/90 text-white shadow-xl"
              aria-label={t("urride.areaView.returnCurrent")}
            >
              <FiCrosshair size={22} />
            </button>

            <button
              type="button"
              onClick={saveCurrentArea}
              className="kt-pressable flex h-12 w-12 items-center justify-center rounded-full bg-white text-slate-900 shadow-xl"
              aria-label={t("urride.areaView.saveArea")}
            >
              <FiBookmark size={22} />
            </button>
          </div>
        )}

        {!isSpecialMode && !focusMode && !adding && !locationPanelOpen && !searchOverlayOpen ? (
          <QuickPlaceCard
            answer={quickPlaces.answer}
            addLabel={quickPlace ? getAddCategoryActionLabel(quickPlace.category) : ""}
            onClose={quickPlaces.close}
            onRoute={routeToQuickPlace}
            onSeeAll={handleEmergencyNearbySearch}
            onAdd={(category) => {
              quickPlaces.close();
              openAddLocation(category);
            }}
            onRetry={quickPlaces.look}
            onUseLocation={() => {
              quickPlaces.close();
              handleUseCurrentArea();
            }}
          />
        ) : null}

        {!isSpecialMode && !adding ? <RoadReportCard card={roadReports.card} onAnswer={roadReports.answer} onClose={roadReports.close} /> : null}
        {!isSpecialMode && reportSheetOpen ? <RoadReportSheet onSend={roadReports.send} onClose={() => setReportSheetOpen(false)} /> : null}

        {liveAvailable && liveSheet ? (
          <LiveRoutingSheet
            view={liveSheet.view}
            tripMeters={liveSheet.tripMeters}
            status={liveRouting.status}
            onClose={closeLiveSheet}
            onTurnOn={turnOnLiveRouting}
            onTurnOff={() => {
              closeLiveSheet();
              liveRouting.turnOff();
            }}
            onAdd={() => {
              liveRouting.refresh();
              setLiveSheet({ view: "add" });
            }}
            onBuy={liveRouting.buy}
            onGetCredits={() => {
              closeLiveSheet();
              openBuyCredits();
            }}
            onNormalRoute={() => {
              closeLiveSheet();
              liveRouting.turnOff();
            }}
          />
        ) : null}

        {!isSpecialMode && !focusMode && (
          <LocationPanel
            activeLocation={activeLocation}
            countryCode={detectedCountryCode}
            open={locationPanelOpen}
            onClose={() => setLocationPanelOpen(false)}
            onAddLocation={openAddLocation}
            onGetDirections={handleGetDirections}
          />
        )}

        {!isSpecialMode && !adding && locationReviewNotice ? (
          <AreaLocationReviewNotice
            notice={locationReviewNotice}
            onDismiss={dismissLocationReviewNotice}
            onView={viewLocationReviewNotice}
          />
        ) : null}

        {!isSpecialMode && searchOverlayOpen && (
          <SearchOverlay
            query={searchQuery}
            setQuery={(value) => {
              setSelectionLocked(false);
              setSearchSortByDistance(false);
              setSearchQuery(value);
            }}
            searching={searching}
            results={searchResults}
            onClose={() => setSearchOverlayOpen(false)}
            onSelect={handleSelectSearchResult}
            onUseCurrentLocation={handleUseCurrentArea}
            recentSearches={recentSearches}
            onDeleteRecentSearch={handleDeleteRecentSearch}
          />
        )}

        {!isSpecialMode && adding && addLocationMode === "form" ? (
          <AddLocationPanel
            draft={addLocationDraft}
            busy={addLocationBusy}
            cautionOpen={addLocationLocateCautionOpen}
            status={addLocationStatus}
            onBack={handleAddLocationBack}
            onChange={updateAddLocationDraft}
            onCloseCaution={() => setAddLocationLocateCautionOpen(false)}
            onDropPin={startAddLocationDropPin}
            onLocateMe={() => setAddLocationLocateCautionOpen(true)}
            onConfirmLocateMe={confirmAddLocationLocateMe}
            onSubmit={submitAddLocationForReview}
          />
        ) : null}

        {!isSpecialMode && areaViewGuideOpen ? (
          <AreaViewFirstUseGuide
            dontShowAgain={dontShowAreaViewGuide}
            onDontShowAgainChange={setDontShowAreaViewGuide}
            onEmergencySupport={openEmergencyMode}
            onConfirm={acceptAreaViewGuide}
          />
        ) : null}

        <LiveLocationViewer
          open={Boolean(routePreview)}
          title={routePreview?.location?.name || routePreview?.location?.label || ""}
          source={routePreview ? {
            kind: "place",
            lat: routePreview.location.lat,
            lng: routePreview.location.lng,
            address: routePreview.location.address || routePreview.location.fullAddress || "",
            // App categories ("Restaurant", "Destination") are shown; raw map
            // types from search ("unclassified", "residential") are not.
            subtitle: /^[A-Z]/.test(String(routePreview.location.category || "")) ? routePreview.location.category : "",
          } : null}
          onRoute={confirmRoutePreview}
          onClose={closeRoutePreview}
        />

        <EmergencySheet
          open={sosOpen}
          onClose={handleEmergencySheetClose}
          countryCode={detectedCountryCode}
          detectingCountry={detectingSosCountry}
          onNavigateNearby={handleEmergencyNearbySearch}
          presentation="map"
        />
      </section>
    </div>
  );
}

function AreaViewFirstUseGuide({ dontShowAgain, onDontShowAgainChange, onEmergencySupport, onConfirm }) {
  useUiLocale();
  const lateRouteWarningActive = isLateRouteHour();

  // Same frame as the booking drawer: full height, pinned footer, so the
  // confirm button is always visible instead of below an 82dvh sheet's fold.
  return (
    <TransportCautionSheet
      positioning="absolute"
      zIndexClass="z-[80]"
      icon={FiShield}
      eyebrow={t("urride.areaView.guideEyebrow")}
      title={t("urride.areaView.guideTitle")}
      titleId="area-view-first-use-title"
      dontShowAgain={dontShowAgain}
      onDontShowAgainChange={onDontShowAgainChange}
      dontShowLabel={t("urride.areaView.guideDontShowAgain")}
      confirmLabel={t("urride.areaView.guideConfirm")}
      confirmIcon={FiCheckCircle}
      onConfirm={onConfirm}
      // "I understand" stays grey until the guide has been read to the end.
      requireScroll
    >
          <p className="text-sm font-semibold leading-6 text-slate-600">
            {t("urride.areaView.guideIntro")}
          </p>
          {lateRouteWarningActive ? (
            <div role="alert" className="my-3 flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-red-950 shadow-sm">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-red-100 text-red-700">
                <FiClock size={19} />
              </span>
              <div>
                <h3 className="text-sm font-black">{t("urride.areaView.guideLateActiveTitle")}</h3>
                <p className="mt-1.5 text-xs font-bold leading-5 text-red-900">
                  {t("urride.areaView.guideLateActiveBody")}
                </p>
              </div>
            </div>
          ) : null}

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {AREA_VIEW_GUIDE_ITEMS.map(({ bodyKey, icon: Icon, titleKey }) => (
              <article key={titleKey} className="rounded-2xl border border-emerald-100 bg-white p-4 shadow-sm">
                <span className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-50 text-emerald-700">
                  <Icon size={19} />
                </span>
                <h3 className="mt-3 text-sm font-black text-slate-950">{t(titleKey)}</h3>
                <p className="mt-1.5 text-xs font-semibold leading-5 text-slate-600">{t(bodyKey)}</p>
              </article>
            ))}
          </div>

          <div className="mt-3 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-amber-950">
            <FiAlertTriangle className="mt-0.5 shrink-0 text-amber-700" size={18} />
            <p className="text-xs font-bold leading-5">{t("urride.areaView.guideSafetyNote")}</p>
          </div>

          <div className="mt-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-red-950 shadow-sm">
            <div className="flex items-start gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-red-100 text-red-700">
                <FiPhone size={19} />
              </span>
              <div>
                <h3 className="text-sm font-black">{t("urride.areaView.guideEmergencyHelpTitle")}</h3>
                <p className="mt-1.5 text-xs font-bold leading-5 text-red-900">
                  {t("urride.areaView.guideEmergencyHelpBody")}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onEmergencySupport}
              className="kt-pressable mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-red-600 px-5 py-3 text-sm font-black text-white shadow-lg shadow-red-600/20 transition hover:bg-red-700"
            >
              <FiPhone size={19} />
              {t("urride.areaView.guideEmergencySupport")}
            </button>
          </div>
    </TransportCautionSheet>
  );
}

function OneKmPreviewChrome({ onBack, onDone, backLabel, ready, previewState }) {
  useUiLocale();
  const { collapsed, toggle } = useAutoCollapseCard({
    resetKey: ready ? "one-km-ready" : "one-km-waiting",
  });
  const cardMotion = useMapCardCollapseTransition(collapsed);
  const statusText =
    previewState === "loading"
      ? t("urride.areaView.oneKmStatusLoading")
      : previewState === "straight"
        ? t("urride.areaView.oneKmStatusStraight")
        : t("urride.areaView.oneKmStatusRoad");

  return (
    <>
      <header className="pointer-events-none absolute left-0 right-0 top-0 z-30 px-3 py-3 sm:px-5">
        <div className="pointer-events-auto flex items-center gap-3 rounded-3xl bg-white/95 px-3 py-2 text-slate-950 shadow-xl backdrop-blur sm:max-w-md">
          <AppBackTab
            onBack={onBack}
            label={translateUi(backLabel)}
            historyKey="transport-one-km-preview"
            useHistoryLayer={false}
            enableSwipe={false}
            className="bg-white text-slate-900"
            iconSize={22}
          />
          <div className="min-w-0">
            <p className="text-xs font-black uppercase text-green-700">{t("urride.areaView.priceGuide")}</p>
            <h1 className="truncate text-base font-black">{t("urride.areaView.oneKmPreview")}</h1>
          </div>
        </div>
      </header>

      {cardMotion.renderCollapsed ? (
        <div className={`absolute bottom-5 right-4 z-30 sm:right-5 ${cardMotion.collapsedButtonClass}`}>
          <MapCardCollapseButton
            collapsed
            label={t("urride.areaView.maximizeDistance")}
            onClick={toggle}
          />
        </div>
      ) : null}
      {cardMotion.renderExpanded ? (
      <section className={`absolute bottom-4 left-3 right-3 z-30 rounded-3xl bg-white/95 p-4 text-slate-950 shadow-2xl backdrop-blur transition-all duration-300 sm:bottom-5 sm:left-auto sm:right-5 sm:w-[390px] ${cardMotion.expandedCardClass}`}>
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-black uppercase text-green-700">{t("urride.areaView.distanceView")}</p>
            <h2 className="mt-1 text-xl font-black leading-tight">{t("urride.areaView.oneKmHeading")}</h2>
          </div>
          <MapCardCollapseButton
            label={t("urride.areaView.minimizeDistance")}
            onClick={toggle}
          />
        </div>

        <p className="mt-2 text-sm font-semibold leading-6 text-slate-600">{statusText}</p>
        {!ready ? (
          <p className="mt-3 rounded-2xl bg-green-50 px-3 py-2 text-xs font-black text-green-700">
            {previewState === "loading" ? t("urride.areaView.checkingRoads") : t("urride.areaView.waitingLocation")}
          </p>
        ) : null}
        <button
          type="button"
          onClick={onDone}
          className="mt-4 h-11 w-full rounded-2xl bg-green-600 text-sm font-black text-white hover:bg-green-700"
        >
          {t("urride.areaView.done")}
        </button>
      </section>
      ) : null}
    </>
  );
}

// Small spinner shown beside "Confirming your current location…" and other
// in-progress picker messages, so the wait is visibly working.
function PickerSpinner() {
  return (
    <span
      aria-hidden="true"
      className="inline-block h-4 w-4 flex-none animate-spin rounded-full border-2 border-blue-200 border-t-blue-600 motion-reduce:animate-none"
    />
  );
}

function BusinessLocationPickerChrome({
  mode,
  status,
  busy,
  currentLocation,
  labels,
  onBack,
  onUseCurrent,
  onDropPin,
  onAddDroppedPin,
  // The post/advert/store picker hands the pin back without waiting for the
  // street-name lookup; the "add a place" form still waits for it.
  addWhileBusy = false,
  collapseSignal = 0,
  expandSignal = 0,
}) {
  useUiLocale();
  const isDropPin = mode === "dropPin";
  const coordinateCode = currentLocation?.coordinateCode || formatCoordinateCode(currentLocation);
  const coordinates = coordinateCode || currentLocation?.coordinatesLabel || formatCoordinatesLabel(currentLocation);
  const displayAddress = currentLocation ? getDisplayAddress(currentLocation) : "";
  // A real street address for the dropped pin, if geocoding found one. Some
  // previews keep it in suggestedAddress while address holds the coordinates.
  const pinCoordinates = coordinateCode || currentLocation?.coordinatesLabel || formatCoordinatesLabel(currentLocation);
  const pinAddress = (() => {
    const raw = String(currentLocation?.suggestedAddress || currentLocation?.address || currentLocation?.label || "").trim();
    const coordinateForms = [coordinateCode, currentLocation?.coordinatesLabel, formatCoordinatesLabel(currentLocation)].filter(Boolean);
    if (!raw || coordinateForms.includes(raw) || /^(pinned location|selected map (location|point))$/i.test(raw)) return "";
    return raw;
  })();
  const { collapse, collapsed, expand, toggle } = useAutoCollapseCard({
    // The drop-pin card is static now (never auto-collapses); the locate-me
    // card never auto-collapsed.
    enabled: false,
    // Geocoding updates busy/status/location immediately after the drag ends.
    // Resetting on those values would reopen the card before the requested
    // four-second reveal timer. Only an actual picker-mode change resets it.
    resetKey: mode,
  });
  const cardMotion = useMapCardCollapseTransition(collapsed);

  useEffect(() => {
    if (collapseSignal) collapse();
  }, [collapse, collapseSignal]);

  useEffect(() => {
    if (expandSignal) expand();
  }, [expand, expandSignal]);

  return (
    <>
      <header className="pointer-events-none absolute left-0 right-0 top-0 z-30 px-3 py-3 sm:px-5">
        <div className="pointer-events-auto flex items-center gap-3 rounded-3xl bg-white/95 px-3 py-2 text-slate-950 shadow-xl backdrop-blur sm:max-w-lg">
          <AppBackTab
            onBack={onBack}
            label={translateUi(labels.backLabel)}
            historyKey={labels.historyKey}
            useHistoryLayer={false}
            enableSwipe={false}
            className="bg-white text-slate-900"
            iconSize={22}
          />
          <div className="min-w-0">
            <p className="text-xs font-black uppercase text-blue-700">{labels.eyebrow}</p>
            <h1 className="truncate text-base font-black">
              {isDropPin ? labels.headerDropTitle : labels.headerCurrentTitle}
            </h1>
          </div>
        </div>
      </header>

      {isDropPin ? (
        <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center">
          <div className="relative h-24 w-24">
            <div className="absolute left-1/2 top-0 -translate-x-1/2 rounded-full bg-blue-600 px-3 py-1 text-xs font-black text-white shadow-xl">
              {i18nText("ui.literals.k3adadd31e712")}
            </div>
            <FiMapPin className="absolute left-1/2 top-8 -translate-x-1/2 text-blue-600 drop-shadow-xl" size={44} />
            <div className="absolute left-1/2 top-[4.7rem] h-3 w-3 -translate-x-1/2 rounded-full bg-blue-600/40" />
          </div>
        </div>
      ) : null}

      {isDropPin ? (
        // Drop a pin: one small, static card — the address with its
        // coordinates, or (no address found) the EXACT COORDINATE — and the
        // two actions. Shared by every drop-pin screen.
        <section className="absolute bottom-4 left-3 right-3 z-30 rounded-2xl bg-white/95 p-3 text-slate-950 shadow-2xl backdrop-blur sm:bottom-5 sm:left-auto sm:right-5 sm:w-[380px]">
          {currentLocation ? (
            pinAddress ? (
              <div className="min-w-0">
                <p className="text-[10px] font-black uppercase tracking-[0.16em] text-blue-700">{labels.cardEyebrow}</p>
                <p className="mt-0.5 line-clamp-2 text-sm font-black leading-5 text-slate-950">{pinAddress}</p>
                {pinCoordinates ? <p className="mt-1 text-xs font-bold tabular-nums text-slate-500">{pinCoordinates}</p> : null}
              </div>
            ) : (
              <div className="min-w-0">
                <p className="text-[11px] font-black uppercase tracking-[0.2em] text-blue-700">{t("urride.areaView.exactCoordinate")}</p>
                <p className="mt-1 text-base font-black tabular-nums leading-6 text-slate-950">{pinCoordinates}</p>
              </div>
            )
          ) : (
            <p className="text-sm font-semibold leading-5 text-slate-600">{labels.dropInstruction}</p>
          )}
          {busy && status ? (
            <p className="mt-2 flex items-center gap-2 text-xs font-bold text-blue-700" role="status" aria-live="polite">
              <PickerSpinner />
              <span className="min-w-0">{translateUi(status)}</span>
            </p>
          ) : null}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onBack}
              className="h-10 rounded-xl border border-slate-200 text-sm font-black text-slate-700 hover:bg-slate-50"
            >
              {t("urride.areaView.back")}
            </button>
            <button
              type="button"
              onClick={onAddDroppedPin}
              disabled={busy && !addWhileBusy}
              className="h-10 rounded-xl bg-blue-600 text-sm font-black text-white hover:bg-blue-700 disabled:opacity-60"
            >
              {busy && !addWhileBusy ? t("urride.areaView.adding") : t("urride.areaView.addLocationBtn")}
            </button>
          </div>
        </section>
      ) : null}
      {!isDropPin && cardMotion.renderCollapsed ? (
        <div className={`absolute bottom-5 right-4 z-30 sm:right-5 ${cardMotion.collapsedButtonClass}`}>
          <MapCardCollapseButton
            collapsed
            label={isDropPin ? t("urride.areaView.maximizeDropPin") : t("urride.areaView.maximizeLocationCard")}
            onClick={toggle}
          />
        </div>
      ) : null}
      {!isDropPin && cardMotion.renderExpanded ? (
        <section className={`absolute bottom-4 left-3 right-3 z-30 rounded-3xl bg-white/95 p-4 text-slate-950 shadow-2xl backdrop-blur sm:bottom-5 sm:left-auto sm:right-5 sm:w-[420px] ${cardMotion.expandedCardClass}`}>
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-black uppercase text-blue-700">{labels.cardEyebrow}</p>
              <h2 className="mt-1 text-xl font-black">
                {isDropPin ? labels.dropHeading : labels.currentHeading}
              </h2>
            </div>
            <MapCardCollapseButton
              label={isDropPin ? t("urride.areaView.minimizeDropPin") : t("urride.areaView.minimizeLocationCard")}
              onClick={toggle}
            />
          </div>
          <p
            className="mt-2 flex items-center gap-2 text-sm font-semibold leading-6 text-slate-600"
            role={!isDropPin && busy ? "status" : undefined}
            aria-live={!isDropPin && busy ? "polite" : undefined}
          >
            {!isDropPin && busy ? <PickerSpinner /> : null}
            <span className="min-w-0">
              {isDropPin
                ? labels.dropInstruction
                : status || labels.currentPreparing}
            </span>
          </p>
          {currentLocation ? (
            <div className="mt-3 rounded-2xl border border-blue-100 bg-blue-50 px-3 py-3">
              <p className="text-sm font-black leading-5 text-blue-950">{displayAddress}</p>
              {coordinates && coordinates !== displayAddress ? <p className="mt-2 text-xs font-bold text-blue-700">{coordinates}</p> : null}
            </div>
          ) : null}
          {isDropPin && status ? (
            <p className="mt-3 rounded-2xl bg-blue-50 px-3 py-2 text-xs font-black text-blue-700">{translateUi(status)}</p>
          ) : null}
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            {isDropPin ? (
              <>
                <button
                  type="button"
                  onClick={onBack}
                  className="h-11 rounded-2xl border border-slate-200 text-sm font-black text-slate-700 hover:bg-slate-50"
                >
                  {t("urride.areaView.back")}
                </button>
                <button
                  type="button"
                  onClick={onAddDroppedPin}
                  disabled={busy && !addWhileBusy}
                  className="h-11 rounded-2xl bg-blue-600 text-sm font-black text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  {busy && !addWhileBusy ? t("urride.areaView.adding") : t("urride.areaView.addLocationBtn")}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onDropPin}
                  className="h-11 rounded-2xl border border-slate-200 text-sm font-black text-slate-700 hover:bg-slate-50"
                >
                  {t("urride.areaView.dropPinTitle")}
                </button>
                <button
                  type="button"
                  onClick={onUseCurrent}
                  disabled={!currentLocation || (busy && !addWhileBusy)}
                  className="h-11 rounded-2xl bg-blue-600 text-sm font-black text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  {t("urride.areaView.addLocationBtn")}
                </button>
              </>
            )}
          </div>
        </section>
      ) : null}
    </>
  );
}

// A place found by its kind wears that kind's map pin (red cross for a
// hospital, blue shield for police); anything else the usual pin.
function SearchResultIcon({ result }) {
  const kind = result?.placeType ? NEARBY_PLACE_TYPES.find((place) => place.icon === result.placeType) : null;
  if (!kind) {
    return (
      <span className="mt-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-rose-500 text-white">
        <FiMapPin size={21} />
      </span>
    );
  }
  return (
    <span
      className="mt-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white"
      style={{ backgroundColor: kind.color }}
      // Fixed icon shapes from nearbyPlaceTypes.js, never user text.
      dangerouslySetInnerHTML={{ __html: placeIconSvg(kind, 21) }}
    />
  );
}

function SearchOverlay({
  query,
  setQuery,
  searching,
  results,
  onClose,
  onSelect,
  onUseCurrentLocation,
  recentSearches = [],
  onDeleteRecentSearch,
}) {
  useUiLocale();
  return (
    <AppPortal><div className="fixed inset-0 z-[1400] bg-slate-950/70 backdrop-blur-sm">
      <section className="mx-auto flex h-full w-full max-w-2xl flex-col bg-white text-slate-950 shadow-2xl sm:mt-4 sm:h-[calc(100vh-2rem)] sm:rounded-3xl">
        <div className="border-b border-slate-100 px-4 pb-3 pt-[calc(var(--kt-safe-area-top)+1rem)] sm:pt-4">
          <div className="mx-auto mb-3 h-1.5 w-20 rounded-full bg-slate-300 sm:hidden" />

          <div className="flex items-center gap-3">
            <label className="relative min-w-0 flex-1">
              <FiSearch className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={23} />
              <input
                autoFocus
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t("urride.areaView.searchMapPlaceholder")}
                className="h-14 w-full rounded-2xl border border-slate-200 bg-slate-50 pl-12 pr-12 text-lg font-black text-slate-950 outline-none focus:border-green-500"
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  className="absolute right-3 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-slate-200 text-slate-700"
                >
                  <FiX size={18} />
                </button>
              ) : null}
            </label>

            <button
              type="button"
              onClick={onClose}
              className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-900"
              aria-label={t("urride.areaView.closeSearch")}
            >
              <FiX size={26} />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {!query.trim() && recentSearches.length ? (
            <section className="mb-3 rounded-3xl bg-slate-50 p-3">
              <p className="mb-2 text-xs font-black uppercase tracking-wide text-slate-400">{t("urride.areaView.recentSearches")}</p>
              <div className="grid gap-2">
                {recentSearches.slice(0, 5).map((item) => {
                  const label = item.place_name || item.search_text;

                  return (
                    <div key={item.id} className="flex items-center gap-2 rounded-2xl bg-white px-3 py-2">
                      <button
                        type="button"
                        onClick={() =>
                          onSelect({
                            id: item.id,
                            name: label,
                            address: item.place_address,
                            category: item.category,
                            lat: item.lat,
                            lng: item.lng,
                          })
                        }
                        disabled={item.lat == null || item.lng == null}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left disabled:opacity-50"
                      >
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-900 text-white">
                          <FiSearch size={16} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-black text-slate-950">
                            {translateUi(label)}
                          </span>
                          <span className="block truncate text-xs font-bold text-slate-500">
                            {item.place_address || t("urride.areaView.recentFallback")}
                          </span>
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onDeleteRecentSearch?.(item.id)}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-500 transition hover:bg-red-50 hover:text-red-600"
                        aria-label={t("urride.areaView.deleteRecent", { label })}
                      >
                        <FiX size={17} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : null}

          <button
            type="button"
            onClick={() => {
              onUseCurrentLocation();
              onClose();
            }}
            className="mb-3 flex w-full items-center gap-3 rounded-2xl border border-green-100 bg-green-50 px-4 py-3 text-left"
          >
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-green-600 text-white">
              <FiNavigation size={20} />
            </span>
            <span>
              <span className="block text-base font-black text-slate-950">{t("urride.areaView.useCurrentLocation")}</span>
              <span className="block text-sm font-bold text-slate-500">{t("urride.areaView.useCurrentSub")}</span>
            </span>
          </button>

          {searching ? (
            <div className="rounded-2xl bg-slate-50 px-4 py-5 text-sm font-black text-slate-500">
              {t("urride.areaView.searchingNearby")}
            </div>
          ) : results.length ? (
            <div className="overflow-hidden rounded-3xl bg-white">
              {results.map((result) => (
                <button
                  key={result.id}
                  type="button"
                  onClick={() => onSelect(result)}
                  className="flex w-full gap-4 border-b border-slate-100 px-2 py-4 text-left hover:bg-slate-50"
                >
                  <SearchResultIcon result={result} />

                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-base font-black leading-5 text-slate-950 sm:text-lg">
                      {result.name}
                    </span>
                    <span className="mt-1 block break-words text-sm font-bold leading-5 text-slate-500 sm:text-base">
                      {result.distance ? `${result.distance} • ` : ""}
                      {getShortAddress(result)}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          ) : query.trim().length >= 2 ? (
            <div className="rounded-2xl bg-slate-50 px-4 py-5 text-sm font-black text-slate-500">
              {t("urride.areaView.noResult")}
            </div>
          ) : (
            <div className="rounded-2xl bg-slate-50 px-4 py-5 text-sm font-black text-slate-500">
              {t("urride.areaView.startTyping")}
            </div>
          )}
        </div>
      </section>
    </div></AppPortal>
  );
}

const MapPinButton = memo(function MapPinButton({ location, active, onSelect }) {
  useUiLocale();
  if (!location?.position) return null;

  const isEmergency = location.category === "Emergency";

  return (
    <button
      type="button"
      onClick={() => onSelect(location)}
      className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 p-2 shadow-lg transition duration-200 hover:scale-105 ${
        active ? "scale-110 border-white bg-green-600" : "border-white/80 bg-slate-900"
      } ${isEmergency ? "text-red-300" : "text-white"}`}
      style={{ left: location.position.left, top: location.position.top }}
      aria-label={location.name}
    >
      {isEmergency ? <FiAlertTriangle size={18} /> : <FiMapPin size={18} />}
    </button>
  );
});
function LocationPanel({ activeLocation, countryCode, open, onClose, onAddLocation, onGetDirections }) {
  useUiLocale();
  // The add button follows the kind of place on the card, which is the chip's
  // kind when a chip opened it: a shop's card offers "Add shop" and opens the
  // form with Shop chosen, so adding stays one tap away even when places of
  // that kind already exist. Places of other kinds keep the general wording.
  const addCategory = addCategoryForPlace(activeLocation);
  const statusKey = locationStatusStyles[activeLocation?.status] ? activeLocation.status : "community";
  const status = locationStatusStyles[statusKey];
  const statusLabel = STATUS_LABEL_KEYS[statusKey] ? t(STATUS_LABEL_KEYS[statusKey]) : status.label;
  const emergency = getEmergencyContacts(countryCode);
  const formatEmergencyNumbers = (numbers = []) => numbers.filter(Boolean).join(" / ");
  const emergencyContacts = [
    emergency.national?.length ? { id: "national", label: t("urride.areaView.contactNational"), value: formatEmergencyNumbers(emergency.national) } : null,
    { id: "police", label: t("urride.areaView.contactPolice"), value: formatEmergencyNumbers(emergency.police) },
    { id: "ambulance", label: t("urride.areaView.contactAmbulance"), value: formatEmergencyNumbers(emergency.ambulance) },
    { id: "fire", label: t("urride.areaView.contactFire"), value: formatEmergencyNumbers(emergency.fire) },
  ].filter((contact) => contact?.value);

  if (!open) return null;

  return (
    <aside className="absolute left-3 right-3 top-36 z-30 max-h-[calc(100vh-10rem)] overflow-y-auto rounded-3xl bg-white/95 p-4 text-slate-950 shadow-2xl backdrop-blur sm:left-auto sm:right-5 sm:w-[390px]">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-slate-400">{t("urride.areaView.nearbyArea")}</p>
          <h2 className="mt-1 text-xl font-black">{activeLocation?.name}</h2>
          <p className="mt-1 text-sm text-slate-500">
            {activeLocation?.type} - {activeLocation?.distance}
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-700 hover:bg-slate-200"
          aria-label={t("urride.areaView.closeCard")}
        >
          <FiX size={18} />
        </button>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className={`rounded-full border px-2.5 py-1 text-xs font-bold ${status.className}`}>
          {translateUi(statusLabel)}
        </span>
      </div>

      <p className="mt-3 text-sm leading-6 text-slate-600">{activeLocation?.description}</p>

      <div className="mt-4 grid gap-2">
        <button
          type="button"
          onClick={() => onGetDirections?.(activeLocation)}
          className="h-11 rounded-2xl bg-green-600 text-sm font-bold text-white"
        >
          {t("urride.areaView.getDirections")}
        </button>

        <button
          type="button"
          onClick={() => onAddLocation?.(addCategory)}
          className="kt-pressable flex h-11 items-center justify-center gap-2 rounded-2xl border border-dashed border-emerald-300 bg-emerald-50/70 px-3 text-sm font-bold text-emerald-800 transition hover:bg-emerald-50"
          data-add-category={addCategory || undefined}
        >
          <FiPlus size={16} aria-hidden="true" />
          {addCategory ? getAddCategoryActionLabel(addCategory) : t("urride.areaView.addMissing")}
        </button>
      </div>

      <section className="mt-5">
        <div className="mb-2 flex items-center gap-2 text-sm font-black">
          <FiShield className="text-red-500" />
          {t("urride.areaView.emergencyContacts")}
        </div>

        <div className="grid gap-2">
          {emergencyContacts.map((contact) => (
            <div key={contact.id} className="flex items-center justify-between rounded-2xl bg-slate-50 px-3 py-2">
              <span className="text-sm font-semibold text-slate-700">{translateUi(contact.label)}</span>
              <span className="flex items-center gap-1 text-xs font-bold text-slate-500">
                <FiPhone size={13} />
                {contact.value}
              </span>
            </div>
          ))}
        </div>
      </section>
    </aside>
  );
}

function AreaLocationReviewNotice({ notice, onDismiss, onView }) {
  useUiLocale();
  if (!notice) return null;

  const approved = notice.status === "approved";
  const title = approved ? t("urride.areaView.locApproved") : t("urride.areaView.locDeclined");
  const message = approved
    ? t("urride.areaView.approvedMsg")
    : t("urride.areaView.declinedMsg");
  const coordinates = formatCoordinateCode(notice);

  return (
    <aside className="absolute bottom-5 left-3 right-3 z-40 rounded-3xl border border-white/20 bg-slate-950/95 p-4 text-white shadow-2xl backdrop-blur sm:left-5 sm:right-auto sm:w-[390px]">
      <div className="flex items-start gap-3">
        <span className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
          approved ? "bg-green-500 text-white" : "bg-amber-400 text-slate-950"
        }`}>
          {approved ? <FiCheckCircle size={21} /> : <FiAlertTriangle size={20} />}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-black uppercase tracking-wide text-slate-400">{t("urride.areaView.reviewTitle")}</p>
              <h2 className="mt-1 text-lg font-black">{translateUi(title)}</h2>
            </div>
            <button
              type="button"
              onClick={onDismiss}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-slate-300 hover:bg-white/15 hover:text-white"
              aria-label={t("urride.areaView.dismissReview")}
            >
              <FiX size={17} />
            </button>
          </div>

          <p className="mt-2 text-sm font-semibold leading-5 text-slate-200">{translateUi(message)}</p>
          <p className="mt-2 truncate text-sm font-black text-white">{notice.name}</p>
          {notice.reason ? (
            <p className="mt-2 rounded-2xl bg-white/10 px-3 py-2 text-xs font-bold leading-5 text-slate-200">
              {t("urride.areaView.adminReason", { reason: notice.reason })}
            </p>
          ) : null}
          {coordinates ? <p className="mt-2 text-xs font-bold text-slate-400">{coordinates}</p> : null}

          <div className="mt-4 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onDismiss}
              className="h-10 rounded-2xl border border-white/15 text-sm font-black text-slate-200 hover:bg-white/10"
            >
              {t("urride.areaView.dismiss")}
            </button>
            <button
              type="button"
              onClick={onView}
              className={`h-10 rounded-2xl text-sm font-black ${
                approved ? "bg-green-600 text-white hover:bg-green-700" : "bg-white text-slate-950 hover:bg-slate-100"
              }`}
            >
              {t("urride.areaView.viewPoint")}
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}

function AddLocationPanel({
  busy,
  cautionOpen,
  draft,
  onBack,
  onChange,
  onCloseCaution,
  onConfirmLocateMe,
  onDropPin,
  onLocateMe,
  onSubmit,
  status,
}) {
  useUiLocale();
  const category = draft.category || addCategories[0];
  const selectedLocationLabel = formatCoordinateCode(draft) || draft.coordinatesLabel || formatCoordinatesLabel(draft);
  const hasSelectedLocation = Boolean(toMapPoint(draft));
  const suggestedAddress = String(draft.suggestedAddress || "").trim();
  const panelCollapse = useAutoCollapseCard({
    enabled: false,
    resetKey: [
      status,
      hasSelectedLocation ? selectedLocationLabel : "no-point",
      draft.source,
      draft.lat,
      draft.lng,
    ].join("|"),
  });
  const cautionCollapse = useAutoCollapseCard({
    enabled: false,
    resetKey: ["locate-caution", status, busy ? "busy" : "ready"].join("|"),
  });
  const panelMotion = useMapCardCollapseTransition(panelCollapse.collapsed);
  const cautionMotion = useMapCardCollapseTransition(cautionCollapse.collapsed);

  if (panelCollapse.collapsed && !cautionOpen && !panelMotion.renderExpanded) {
    return (
      <div className="pointer-events-none absolute inset-0 z-40">
        <div className={`pointer-events-auto absolute bottom-5 right-4 sm:right-5 ${panelMotion.collapsedButtonClass}`}>
          <MapCardCollapseButton
            collapsed
            label={t("urride.areaView.maximizeForm")}
            onClick={panelCollapse.expand}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="absolute inset-0 z-40 flex items-end bg-slate-950/45 sm:items-center sm:justify-center">
      <section
        className={`relative flex max-h-[calc(100vh-1.5rem)] w-full flex-col rounded-t-3xl bg-white text-slate-950 shadow-2xl sm:max-w-xl sm:rounded-3xl ${panelMotion.expandedCardClass}`}
      >
        <div className="sticky top-0 z-10 border-b border-slate-100 bg-white/95 p-4 backdrop-blur sm:rounded-t-3xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <AppBackTab
              onBack={onBack}
              label={t("urride.areaView.backToAreaView")}
              historyKey="area-view-add-location"
              useHistoryLayer={false}
              enableSwipe={false}
              className="h-11 w-11 bg-slate-100 text-slate-900"
              iconSize={21}
            />
            <div className="min-w-0">
              <h2 className="truncate text-xl font-black">{t("urride.areaView.addLocationTitle")}</h2>
              <p className="mt-1 text-sm font-semibold text-slate-500">{t("urride.areaView.addLocationSub")}</p>
            </div>
          </div>
          <MapCardCollapseButton
            label={t("urride.areaView.minimizeForm")}
            onClick={panelCollapse.collapse}
          />
        </div>
        </div>

        <div className="overflow-y-auto p-4">
        {status ? (
          <div className={`mb-4 rounded-2xl border px-4 py-3 text-sm font-bold leading-6 ${
            hasSelectedLocation ? "border-green-100 bg-green-50 text-green-800" : "border-amber-100 bg-amber-50 text-amber-800"
          }`}>
            {translateUi(status)}
          </div>
        ) : null}

        {hasSelectedLocation ? (
          <div className="mb-4 rounded-2xl border border-green-100 bg-white px-4 py-3 shadow-sm">
            <p className="text-xs font-black uppercase tracking-wide text-green-700">{t("urride.areaView.exactPoint")}</p>
            <p className="mt-1 text-sm font-black text-slate-950">{selectedLocationLabel || t("urride.areaView.pinnedSaved")}</p>
            {suggestedAddress ? (
              <p className="mt-2 text-xs font-bold leading-5 text-slate-500">
                {t("urride.areaView.nearbyLabel", { addr: suggestedAddress })}
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2">
          <FormInput
            label={t("urride.areaView.fPlaceName")}
            value={draft.name}
            onChange={(value) => onChange("name", value)}
            placeholder={t("urride.areaView.phPlaceName")}
          />

          <label className="block">
            <span className="mb-2 block text-sm font-bold text-slate-700">{t("urride.areaView.fCategory")}</span>
            <select
              value={category}
              onChange={(event) => onChange("category", event.target.value)}
              className="h-12 w-full rounded-2xl border border-slate-200 bg-slate-50 px-3 text-sm font-semibold outline-none"
            >
              {addCategories.map((item) => (
                <option key={item} value={item}>{addCategoryDisplay(item)}</option>
              ))}
            </select>
          </label>

          {category === "Other" ? (
            <FormInput
              label={t("urride.areaView.fCategoryName")}
              value={draft.categoryName}
              onChange={(value) => onChange("categoryName", value)}
              placeholder={t("urride.areaView.phCategoryName")}
            />
          ) : null}

          <FormInput
            label={t("urride.areaView.fStreet")}
            value={draft.address}
            onChange={(value) => onChange("address", value)}
            placeholder={t("urride.areaView.phStreet")}
          />
          <FormInput
            label={t("urride.areaView.fLandmark")}
            value={draft.landmark}
            onChange={(value) => onChange("landmark", value)}
            placeholder={t("urride.areaView.phLandmark")}
          />
          <FormInput
            label={t("urride.areaView.fPhone")}
            value={draft.phone}
            dialCountry=""
            onChange={(value) => onChange("phone", value)}
            placeholder={getCountryPhoneHint()}
          />
          <FormInput
            label={t("urride.areaView.fHours")}
            value={draft.openingHours}
            onChange={(value) => onChange("openingHours", value)}
            placeholder={t("urride.areaView.phHours")}
          />
        </div>

        <label className="mt-3 block">
          <span className="mb-2 block text-sm font-bold text-slate-700">{t("urride.areaView.whyUseful")}</span>
          <textarea
            rows="3"
            value={draft.description}
            onChange={(event) => onChange("description", event.target.value)}
            className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-semibold outline-none"
            placeholder={t("urride.areaView.phWhy")}
          />
        </label>

        <div className="sticky bottom-0 -mx-4 mt-4 grid gap-2 border-t border-slate-100 bg-white/95 p-4 backdrop-blur sm:grid-cols-3">
          <button
            type="button"
            onClick={onLocateMe}
            disabled={busy}
            className="flex h-11 items-center justify-center gap-2 rounded-2xl border border-green-200 bg-green-50 px-3 text-sm font-black text-green-700 disabled:opacity-60"
          >
            <span>{t("urride.areaView.locateMe")}</span>
            <span className="rounded-full bg-green-600 px-2 py-0.5 text-[10px] font-black uppercase text-white">{t("urride.areaView.recommended")}</span>
          </button>

          <button
            type="button"
            onClick={onDropPin}
            disabled={busy}
            className="h-11 rounded-2xl border border-slate-200 px-4 text-sm font-black text-slate-700 disabled:opacity-60"
          >
            {t("urride.areaView.dropPinBtn")}
          </button>

          <button
            type="button"
            onClick={onSubmit}
            disabled={busy}
            className="h-11 rounded-2xl bg-green-600 px-4 text-sm font-black text-white disabled:opacity-60"
          >
            {busy ? t("urride.areaView.pleaseWait") : t("urride.areaView.submitReview")}
          </button>
        </div>
        </div>

        {cautionOpen && cautionMotion.renderCollapsed ? (
          <div className={`pointer-events-auto absolute bottom-5 right-4 z-30 sm:right-5 ${cautionMotion.collapsedButtonClass}`}>
            <MapCardCollapseButton
              collapsed
              label={t("urride.areaView.maximizeLocate")}
              onClick={cautionCollapse.expand}
            />
          </div>
        ) : null}

        {cautionOpen && cautionMotion.renderExpanded ? (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-950/45 px-4 backdrop-blur-sm">
            <div className={`relative w-full max-w-md rounded-3xl bg-white p-5 text-slate-950 shadow-2xl ${cautionMotion.expandedCardClass}`}>
              <button
                type="button"
                onClick={onCloseCaution}
                className="absolute left-3 top-3 flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-700 hover:bg-slate-200"
                aria-label={t("urride.areaView.cancelLocate")}
              >
                <FiX size={18} />
              </button>
              <MapCardCollapseButton
                className="absolute right-3 top-3"
                label={t("urride.areaView.minimizeLocate")}
                onClick={cautionCollapse.collapse}
              />
              <div className="pl-11">
                <p className="text-xs font-black uppercase tracking-wide text-green-700">{t("urride.areaView.confirmLocation")}</p>
                <h3 className="mt-1 text-xl font-black">{t("urride.areaView.beExact")}</h3>
              </div>
              <p className="mt-4 text-sm font-semibold leading-6 text-slate-600">
                {t("urride.areaView.beExactBody")}
              </p>
              <div className="mt-5 grid gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={onConfirmLocateMe}
                  disabled={busy}
                  className="h-11 rounded-2xl bg-green-600 text-sm font-black text-white disabled:opacity-60"
                >
                  {t("urride.areaView.yesLocate")}
                </button>
                <button
                  type="button"
                  onClick={onDropPin}
                  disabled={busy}
                  className="h-11 rounded-2xl border border-slate-200 text-sm font-black text-slate-700 disabled:opacity-60"
                >
                  {t("urride.areaView.dropPinTitle")}
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
function FormInput({ label, onChange, placeholder, value, dialCountry }) {
  useUiLocale();
  // A phone field: the country code is fixed text and only the number is typed.
  const InputTag = dialCountry !== undefined ? DialCodeInput : "input";
  return (
    <label className="block">
      <span className="mb-2 block text-sm font-bold text-slate-700">{translateUi(label)}</span>
      <InputTag
        {...(dialCountry !== undefined ? { dialCountry } : {})}
        placeholder={translateUi(placeholder)}
        value={value || ""}
        onChange={(event) => onChange?.(event.target.value)}
        className="h-12 w-full rounded-2xl border border-slate-200 bg-slate-50 px-3 text-sm font-semibold outline-none placeholder:text-slate-400"
      />
    </label>
  );
}

// Every caller (UrRide, UrMall, saved addresses, KAI, bookings) gets the same
// safety net: a map failure stays inside this screen with Try again / Go back.
export default function NearbyAreaScreen(props) {
  return (
    <AreaViewErrorBoundary onBack={props.onBack}>
      <NearbyAreaScreenContent {...props} />
    </AreaViewErrorBoundary>
  );
}
