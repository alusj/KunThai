import { useCallback, useEffect, useRef, useState } from "react";

import { getNetworkStatus } from "../../../Backend/services/networkService";
import { placeIconSvg } from "../../../Backend/services/nearbyPlaceTypes";
import { getRoadDistancesFrom } from "../../../Backend/services/routeService";
import { haptics } from "../../../Backend/services/feedbackService";
import { formatRoadDistance } from "../../../Backend/utils/distanceUnits";
import { operatorsWithinFleetRadius } from "./fleetFocus";
import { startPlaceScan, stopPlaceScan } from "./placeScan";
import { FLEET_RADIUS_M, QUICK_PLACE_RADIUS_M, boundsAround, findQuickPlace, placesWithin, quickPlaceById } from "./quickPlaces";

// The place buttons at the top of Nearby Area: looks around the person, moves
// the map, and says what to show on the card.
//
// `answer`: { quick, phase, place, count, distance }, with phase
//   "looking"   the circle is growing
//   "found"     a place (or vehicles, for Fleet)
//   "none"      looked, and there is none within the distance
//   "failed"    the search itself did not work
//   "noPlace"   where the person is is not known
//
// `getState()` gives the latest { position, locations, operators }.
export function useQuickPlaces({ map, active, getState, focusMap, labelFor }) {
  const [answer, setAnswer] = useState(null);
  const requestRef = useRef(0);
  const getStateRef = useRef(getState);
  getStateRef.current = getState;
  const focusRef = useRef(focusMap);
  focusRef.current = focusMap;
  const labelRef = useRef(labelFor);
  labelRef.current = labelFor;

  const close = useCallback(() => {
    requestRef.current += 1;
    stopPlaceScan(map);
    setAnswer(null);
  }, [map]);

  const look = useCallback(async (id) => {
    const quick = quickPlaceById(id);
    if (!quick) return;
    const request = requestRef.current + 1;
    requestRef.current = request;
    const current = () => requestRef.current === request;
    stopPlaceScan(map);

    const { position, locations, operators } = getStateRef.current();
    if (!position) {
      setAnswer({ quick, phase: "noPlace" });
      return;
    }

    const fleet = quick.kind === "fleet";
    const radiusM = fleet ? FLEET_RADIUS_M : QUICK_PLACE_RADIUS_M;
    setAnswer({ quick, phase: "looking" });
    focusRef.current({ bounds: boundsAround(position, radiusM), duration: 500, options: { pitch: 0, bearing: 0, padding: { top: 180, bottom: 96, left: 24, right: 24 } } });
    const scan = map ? startPlaceScan(map, { center: position, radiusM, color: quick.color }) : null;

    try {
      // Without a connection the map search cannot look: say so at once.
      if (quick.kind === "map" && !getNetworkStatus().online) throw new Error("offline");
      const search = fleet
        ? Promise.resolve({ places: placesWithin(operatorsWithinFleetRadius(operators, position), position, radiusM) })
        : findQuickPlace(quick, position, { locations, labelFor: labelRef.current, roadDistances: (from, places) => getRoadDistancesFrom(from, places, { timeoutMs: 2500 }) });
      // The circle reaches the edge before the answer shows.
      const [{ places, nearest = places[0] || null }] = await Promise.all([search, scan?.grown]);
      if (!current()) return;

      const edge = formatRoadDistance(radiusM, undefined, { decimals: 0 });
      if (!nearest) {
        scan?.showEdge(edge);
        setAnswer({ quick, phase: "none", distance: edge });
        return;
      }

      haptics.light();
      const byRoad = Number.isFinite(nearest.roadMeters);
      const distance = formatRoadDistance(byRoad ? nearest.roadMeters : nearest.straightMeters);
      if (fleet) {
        scan?.fade();
        focusRef.current({ bounds: boundsOf([position, ...places]), duration: 950 });
      } else {
        scan?.showPlace(nearest, { iconSvg: placeIconSvg(quick, 22), label: distance, name: nearest.name });
        focusRef.current({ bounds: boundsOf([position, nearest]), duration: 950, options: { padding: { top: 220, bottom: 270, left: 70, right: 80 } } });
      }
      setAnswer({ quick, phase: "found", place: fleet ? null : nearest, count: places.length, distance, byRoad });
    } catch {
      if (!current()) return;
      scan?.stop();
      setAnswer({ quick, phase: "failed" });
    }
  }, [map]);

  // Leaving the screen, or a new map, takes the circle and the pin away.
  useEffect(() => {
    if (!active) close();
  }, [active, close]);
  useEffect(() => () => {
    requestRef.current += 1;
    stopPlaceScan(map);
  }, [map]);

  return { answer, look, close };
}

function boundsOf(points) {
  const lngs = points.map((point) => Number(point.lng));
  const lats = points.map((point) => Number(point.lat));
  return [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]];
}
