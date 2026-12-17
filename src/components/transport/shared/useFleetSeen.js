import { useEffect, useRef } from "react";

import { recordFleetOpened, recordFleetSeen } from "../../../Backend/services/growth/growthDataService";

// A vehicle's card counts as seen once at least half of it has been on a
// passenger's screen (growthDataService batches and de-duplicates the calls).
// Returns the ref to put on the card.
export function useFleetSeen(fleetId) {
  const ref = useRef(null);
  useEffect(() => {
    const node = ref.current;
    if (!node || !fleetId || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        recordFleetSeen(fleetId);
        observer.disconnect();
      }
    }, { threshold: 0.5 });
    observer.observe(node);
    return () => observer.disconnect();
  }, [fleetId]);
  return ref;
}

/** Counts a passenger opening a vehicle's profile. */
export function useFleetOpened(fleetId) {
  useEffect(() => {
    if (fleetId) recordFleetOpened(fleetId);
  }, [fleetId]);
}
