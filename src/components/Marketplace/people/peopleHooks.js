// Small shared hooks for "From people" and Services in UrMall.
import { useEffect, useState } from "react";

import {
  PEOPLE_LISTINGS_CHANGED_EVENT,
  SERVICE_PROFILE_CHANGED_EVENT,
  countMyListingsNeedingAnswer,
  countPeopleListings,
  fetchServicesAreaSummary,
} from "../../../Backend/services/marketplace/peopleMarketService";
import { servicesTabVisible } from "../../../Backend/services/marketplace/peopleMarketRules.js";
import { ensureBuyerLocation, useBuyerLocation } from "../../../Backend/utils/buyerLocationContext";
import { isGuestMode } from "../../../Backend/services/guestModeService";

const SERVICES_SEEN_KEY = "kt-urmall-services-tab-seen";
const FRESH_MS = 5 * 60_000;
const memory = { people: null, peopleAt: 0, services: null, servicesKey: "", servicesAt: 0 };

function readSeen() {
  try {
    return window.localStorage.getItem(SERVICES_SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

function writeSeen(value) {
  try {
    if (value) window.localStorage.setItem(SERVICES_SEEN_KEY, "1");
    else window.localStorage.removeItem(SERVICES_SEEN_KEY);
  } catch {
    // Private mode: the tab simply follows the show threshold.
  }
}

// { people: live listing count, services: whether the Services tab shows }
export function usePeopleParentAvailability() {
  const location = useBuyerLocation();
  const [state, setState] = useState(() => ({ people: memory.people || 0, services: Boolean(memory.services) }));
  const latitude = location?.latitude;
  const longitude = location?.longitude;

  useEffect(() => {
    ensureBuyerLocation();
  }, []);

  useEffect(() => {
    let alive = true;
    async function loadPeople(force = false) {
      if (!force && memory.people != null && Date.now() - memory.peopleAt < FRESH_MS) return;
      const count = await countPeopleListings().catch(() => 0);
      memory.people = count;
      memory.peopleAt = Date.now();
      if (alive) setState((current) => ({ ...current, people: count }));
    }
    loadPeople();
    const refresh = () => loadPeople(true);
    window.addEventListener(PEOPLE_LISTINGS_CHANGED_EVENT, refresh);
    return () => {
      alive = false;
      window.removeEventListener(PEOPLE_LISTINGS_CHANGED_EVENT, refresh);
    };
  }, []);

  useEffect(() => {
    if (latitude == null) return undefined;
    let alive = true;
    const key = `${Number(latitude).toFixed(2)},${Number(longitude).toFixed(2)}`;
    async function loadServices(force = false) {
      if (!force && memory.services != null && memory.servicesKey === key && Date.now() - memory.servicesAt < FRESH_MS) {
        if (alive) setState((current) => ({ ...current, services: memory.services }));
        return;
      }
      const summary = await fetchServicesAreaSummary({ latitude, longitude });
      const visible = servicesTabVisible(summary, { seenBefore: readSeen() });
      writeSeen(visible);
      memory.services = visible;
      memory.servicesKey = key;
      memory.servicesAt = Date.now();
      if (alive) setState((current) => ({ ...current, services: visible }));
    }
    loadServices();
    const refresh = () => loadServices(true);
    window.addEventListener(SERVICE_PROFILE_CHANGED_EVENT, refresh);
    return () => {
      alive = false;
      window.removeEventListener(SERVICE_PROFILE_CHANGED_EVENT, refresh);
    };
  }, [latitude, longitude]);

  return state;
}

// How many of my listings wait for a "Still for sale?" answer.
export function usePeopleAttentionCount() {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let alive = true;
    async function load() {
      if (isGuestMode()) {
        if (alive) setCount(0);
        return;
      }
      const next = await countMyListingsNeedingAnswer().catch(() => 0);
      if (alive) setCount(next);
    }
    load();
    window.addEventListener(PEOPLE_LISTINGS_CHANGED_EVENT, load);
    return () => {
      alive = false;
      window.removeEventListener(PEOPLE_LISTINGS_CHANGED_EVENT, load);
    };
  }, []);
  return count;
}
