import { useCallback, useEffect, useRef, useState } from "react";

import { getPreciseCurrentPosition } from "../../../Backend/utils/precisePosition";
import { answerRoadReport, getRoadTraffic, onRoadReports, reportRoad } from "../../../Backend/services/roadTrafficService";
import { areaLocationDistanceMeters } from "./areaLocationTracking";
import { reportToAskAbout } from "./roadReportsModel";

const LOOK_EVERY_MS = 75_000;
const CHECK_EVERY_MS = 15_000;
const LOOK_AGAIN_AFTER_METERS = 3000;
// A position older than this is not "here" any more.
const FRESH_FIX_MS = 30_000;
const GOOD_ENOUGH_METERS = 100;
const ANSWER_WITHIN_METERS = 500;

// A phone standing still sends no new positions, so it is asked for one.
async function whereNow(fix) {
  if (fix && Date.now() - fix.at <= FRESH_FIX_MS && fix.accuracy <= GOOD_ENOUGH_METERS) return fix;
  try {
    const { coords } = await getPreciseCurrentPosition({ targetAccuracyMeters: 40, maxWaitMs: 6000 });
    if (!(coords.accuracy <= GOOD_ENOUGH_METERS)) return null;
    return { lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy, heading: null, at: Date.now() };
  } catch {
    return null;
  }
}

/**
 * People's road reports around the person: the ones on the map, sending one,
 * and "Still there?" as they pass one.
 *
 * `card` is what to show about a report: { type, report?, kind?, joined? },
 * type being ask | about | sending | sent | thanks | removed | signIn | limit
 * | place | failed.
 */
export function useRoadReports({ active = true, canAsk = true, getPosition }) {
  const [reports, setReports] = useState([]);
  const [card, setCard] = useState(null);
  const reportsRef = useRef(reports);
  reportsRef.current = reports;
  const fixRef = useRef(null);
  const lookedRef = useRef({ at: 0, position: null });
  const lookRef = useRef(null);
  const askedRef = useRef(new Set());
  const cardRef = useRef(card);
  cardRef.current = card;
  const placeRef = useRef(getPosition);
  placeRef.current = getPosition;
  const canAskRef = useRef(canAsk);
  canAskRef.current = canAsk;

  const show = useCallback((next) => setCard(next ? { ...next, key: `${Date.now()}-${Math.random()}` } : null), []);

  // Every look-up brings the reports, also the map's own for a route.
  useEffect(() => onRoadReports((found, position) => {
    lookedRef.current = { at: Date.now(), position };
    setReports(found);
  }), []);

  useEffect(() => {
    if (!active) return undefined;
    function look() {
      if (document.visibilityState !== "visible" || navigator.onLine === false) return;
      const now = Date.now();
      setReports((items) => (items.some((item) => item.expiresAt <= now) ? items.filter((item) => item.expiresAt > now) : items));
      const position = fixRef.current || placeRef.current?.();
      if (!Number.isFinite(position?.lat) || !Number.isFinite(position?.lng)) return;
      const { at, position: before } = lookedRef.current;
      if (now - at < LOOK_EVERY_MS && before && areaLocationDistanceMeters(before, position) < LOOK_AGAIN_AFTER_METERS) return;
      // Set before the answer, so a slow one is not asked for twice.
      lookedRef.current = { at: now, position };
      getRoadTraffic(position);
    }
    lookRef.current = look;
    look();
    const timer = window.setInterval(look, CHECK_EVERY_MS);
    document.addEventListener("visibilitychange", look);
    window.addEventListener("online", look);
    return () => {
      lookRef.current = null;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("online", look);
    };
  }, [active]);

  /** The map hands over every good position. */
  const moved = useCallback((fix) => {
    fixRef.current = fix;
    // The phone has just found out where it is.
    if (!lookedRef.current.at) lookRef.current?.();
    if (cardRef.current || !canAskRef.current || document.visibilityState !== "visible") return;
    const report = reportToAskAbout(reportsRef.current, fix, askedRef.current);
    if (!report) return;
    askedRef.current.add(report.id);
    show({ type: "ask", report });
  }, [show]);

  const send = useCallback(async (kind) => {
    show({ type: "sending", kind });
    const fix = await whereNow(fixRef.current);
    if (!fix) {
      show({ type: "place" });
      return;
    }
    try {
      const answer = await reportRoad(kind, fix);
      if (!answer?.ok) {
        show({ type: answer?.reason === "signIn" || answer?.reason === "limit" ? answer.reason : "failed" });
        return;
      }
      askedRef.current.add(answer.id);
      const now = Date.now();
      setReports((items) => (answer.joined
        ? items.map((item) => (item.id === answer.id ? { ...item, seenAt: now, confirmed: item.confirmed || !item.mine, answered: !item.mine } : item))
        : [...items, { id: answer.id, kind, lat: fix.lat, lng: fix.lng, heading: fix.heading ?? null, confirmed: false, mine: true, answered: false, seenAt: now, expiresAt: now + 30 * 60_000 }]));
      show({ type: "sent", kind, joined: answer.joined === true, report: { id: answer.id } });
    } catch {
      show({ type: "failed" });
    }
  }, [show]);

  const answer = useCallback(async (report, still) => {
    askedRef.current.add(report.id);
    // The tap is answered at once; the next look-up puts it right if needed.
    if (!still) setReports((items) => (report.mine || !report.confirmed ? items.filter((item) => item.id !== report.id) : items));
    show({ type: report.mine ? "removed" : "thanks" });
    try {
      const heard = await answerRoadReport(report.id, still);
      if (heard?.reason === "signIn") {
        show({ type: "signIn" });
        lookedRef.current.at = 0;
        return;
      }
      setReports((items) => items.flatMap((item) => {
        if (item.id !== report.id) return [item];
        return heard?.open === false ? [] : [{ ...item, answered: true, confirmed: item.confirmed || (still && !item.mine), seenAt: still ? Date.now() : item.seenAt }];
      }));
    } catch {
      lookedRef.current.at = 0;
      show({ type: "failed" });
    }
  }, [show]);

  // Only someone near it can say whether it is still there.
  const about = useCallback((report) => {
    const near = fixRef.current && areaLocationDistanceMeters(fixRef.current, report) <= ANSWER_WITHIN_METERS;
    show({ type: "about", report, canAnswer: Boolean(near) && !report.mine && !report.answered });
  }, [show]);
  const close = useCallback(() => show(null), [show]);

  return { reports, card, moved, send, answer, about, close };
}
