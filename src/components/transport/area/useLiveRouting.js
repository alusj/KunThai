import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { buyLiveRouteDistance, fetchLiveRoutingStatus, sendLiveRouteProgress, turnOnLiveRouting } from "../../../Backend/services/liveRoutingService";
import { resumeLiveRoutes } from "../../../Backend/services/routeService";
import { shouldSendProgress } from "./liveRoutingModel";

// The button's last state on this phone, so it is there as the map opens and
// stays on until the person turns it off. The balance itself is the server's.
const STORE_KEY = "kunthai.liveRouting.v1";
// The server closes a route's session after a day.
const SESSION_MAX_MS = 20 * 60 * 60 * 1000;

function readStore() {
  try {
    return JSON.parse(window.localStorage.getItem(STORE_KEY) || "null") || {};
  } catch {
    return {};
  }
}

function writeStore(next) {
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: the button starts off next time.
  }
}

/**
 * Live routing for the Nearby Area map: whether it is there, on or off, the
 * distance left, and the count of distance driven on a live route.
 *
 * `trip` stays the same object for the whole life of the screen:
 *   session(key)   the id to ask live routes with for this destination, or ""
 *   answered(a)    what the server said to a live request
 *   moved(meters)  new ground covered on a live route
 *   send()         send the distance not sent yet
 *   finish()       the route ended: the same, and the next one starts fresh
 */
export function useLiveRouting({ active = true } = {}) {
  const [status, setStatus] = useState(() => readStore().status || { available: false });
  const [on, setOn] = useState(() => Boolean(readStore().on && readStore().status?.metersLeft > 0));
  // Counts the times it was turned on by hand: each one plays the animation.
  const [turnedOn, setTurnedOn] = useState(0);
  const [usedUp, setUsedUp] = useState(0);
  const userIdRef = useRef(readStore().userId || "");
  const statusRef = useRef(status);
  const onRef = useRef(on);
  const tripRef = useRef(null);

  const keep = useCallback((nextStatus, nextOn) => {
    statusRef.current = nextStatus;
    onRef.current = nextOn;
    setStatus(nextStatus);
    setOn(nextOn);
    writeStore({ userId: userIdRef.current, status: nextStatus, on: nextOn });
  }, []);

  const refresh = useCallback(async () => {
    const answer = await fetchLiveRoutingStatus().catch(() => null);
    if (!answer?.status) return statusRef.current;
    const samePerson = !userIdRef.current || answer.userId === userIdRef.current;
    userIdRef.current = answer.userId;
    const next = answer.status;
    keep(next, Boolean(samePerson && onRef.current && next.available && next.turnedOn && next.metersLeft > 0));
    return next;
  }, [keep]);

  useEffect(() => {
    if (!active) return undefined;
    refresh();
    window.addEventListener("online", refresh);
    window.addEventListener("kuntai-visibility-credits-updated", refresh);
    return () => {
      window.removeEventListener("online", refresh);
      window.removeEventListener("kuntai-visibility-credits-updated", refresh);
    };
  }, [active, refresh]);

  const trip = useMemo(() => {
    let route = null;

    async function send() {
      if (!route || route.sending) return;
      const sent = route;
      const meters = sent.meters;
      if (meters - sent.sentMeters < 1) return;
      sent.sending = true;
      sent.sentAt = Date.now();
      try {
        const left = await sendLiveRouteProgress(sent.id, meters);
        sent.sentMeters = meters;
        if (left !== null) {
          const ended = left <= 0 && onRef.current;
          keep({ ...statusRef.current, metersLeft: left }, left > 0 && onRef.current);
          if (ended) setUsedUp((count) => count + 1);
        }
      } catch {
        // Sent again with the next stretch.
      } finally {
        sent.sending = false;
      }
    }

    return {
      session(key) {
        if (!onRef.current || !key) return "";
        if (!route || route.key !== key || Date.now() - route.startedAt > SESSION_MAX_MS) {
          send();
          route = { id: crypto.randomUUID(), key, startedAt: Date.now(), meters: 0, sentMeters: 0, sentAt: Date.now(), sending: false };
        }
        return route.id;
      },
      answered({ ok, reason } = {}) {
        if (ok || !onRef.current) return;
        if (reason === "no_distance") {
          keep({ ...statusRef.current, metersLeft: 0 }, false);
          setUsedUp((count) => count + 1);
        } else if (reason === "off") {
          refresh();
        }
      },
      moved(meters) {
        if (!route || !onRef.current || !(meters > 0)) return;
        route.meters += meters;
        const unsent = route.meters - route.sentMeters;
        if (unsent >= statusRef.current.metersLeft || shouldSendProgress({ ...route, now: Date.now() })) send();
      },
      send,
      finish() {
        send();
        route = null;
      },
    };
  }, [keep, refresh]);
  tripRef.current = trip;

  // Closing the map or the app sends what was driven.
  useEffect(() => {
    if (!active) return undefined;
    const sendWhenHidden = () => {
      if (document.visibilityState === "hidden") tripRef.current?.send();
    };
    document.addEventListener("visibilitychange", sendWhenHidden);
    return () => document.removeEventListener("visibilitychange", sendWhenHidden);
  }, [active]);

  /** Turns it on; the first time this also gives the free distance. */
  const turnOn = useCallback(async () => {
    let next = statusRef.current;
    if (!next.turnedOn) {
      next = await turnOnLiveRouting();
      if (!next.available) {
        keep(next, false);
        return next;
      }
    }
    const works = next.metersLeft > 0;
    if (works) resumeLiveRoutes();
    keep(next, works);
    if (works) setTurnedOn((count) => count + 1);
    return next;
  }, [keep]);

  const turnOff = useCallback(() => {
    tripRef.current?.finish();
    keep(statusRef.current, false);
  }, [keep]);

  /** Credits for distance; live routing is on afterwards. */
  const buy = useCallback(async (meters, requestId) => {
    const next = await buyLiveRouteDistance(meters, requestId);
    if (!next.available) throw new Error("Live routing is off");
    resumeLiveRoutes();
    const wasOn = onRef.current;
    keep(next, next.metersLeft > 0);
    if (!wasOn && next.metersLeft > 0) setTurnedOn((count) => count + 1);
    return next;
  }, [keep]);

  return { status, on, turnedOn, usedUp, turnOn, turnOff, buy, refresh, trip };
}
