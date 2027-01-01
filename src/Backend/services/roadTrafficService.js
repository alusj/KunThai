import supabase from "../lib/supabaseClient";
import { createRoadSpeedSender } from "../../components/transport/area/roadSpeedSender.js";

// KunThai's own traffic (migration 20270119093700): what this phone tells
// about the road, and what is known about the roads ahead.

const SHARE_KEY = "kunthai.roadSpeeds.off";
const ANSWER_WITHIN_MS = 6000;

// --- This phone's part ------------------------------------------------------

/** People can keep their phone out of it (the switch on the report card). */
export function sharesRoadSpeeds() {
  try {
    return window.localStorage.getItem(SHARE_KEY) !== "1";
  } catch {
    return true;
  }
}

export function setSharesRoadSpeeds(on) {
  try {
    if (on) window.localStorage.removeItem(SHARE_KEY);
    else window.localStorage.setItem(SHARE_KEY, "1");
  } catch {
    // Storage blocked: the switch goes back next time.
  }
}

async function signedIn() {
  const { data } = await supabase.auth.getSession();
  const person = data?.session?.user;
  return Boolean(person && !person.is_anonymous);
}

const sender = createRoadSpeedSender({
  isOn: sharesRoadSpeeds,
  send: async (numbers) => {
    if (!(await signedIn())) return;
    const { error } = await supabase.rpc("share_road_speeds", { p_readings: numbers });
    // A refusal by the server would be the same again; only lost ones wait.
    if (error && !error.code) throw error;
  },
});

let watchingScreen = false;

/**
 * A position KunThai already has: from the open map ("map") or from a driver
 * who is online ("driver"). It stays on the phone; only the speed of each map
 * square crossed is sent, without a name or a trip.
 */
export function noteRoadPosition(from, position) {
  const { latitude, longitude, accuracy } = position?.coords || {};
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
  if (!watchingScreen && typeof document !== "undefined") {
    watchingScreen = true;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") sender.flush();
    });
  }
  sender.note(from, { lat: latitude, lng: longitude, accuracy, at: Number(position.timestamp) || Date.now() });
}

// --- What is known ----------------------------------------------------------

function toReport(row) {
  const now = Date.now();
  return {
    id: String(row.id),
    kind: row.kind,
    lat: Number(row.lat),
    lng: Number(row.lng),
    heading: row.heading == null ? null : Number(row.heading),
    confirmed: row.confirmed === true,
    mine: row.mine === true,
    answered: row.answered === true,
    seenAt: now - (Number(row.minutes) || 0) * 60_000,
    expiresAt: now + (Number(row.seconds_left) || 0) * 1000,
  };
}

const listeners = new Set();

/** Hears the reports of every look-up, whoever asked for it. */
export function onRoadReports(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** { speeds, reports }, or null when it could not be read just now. */
export async function getRoadTraffic(position, squares = []) {
  const controller = typeof AbortController === "undefined" ? null : new AbortController();
  const timer = setTimeout(() => controller?.abort(), ANSWER_WITHIN_MS);
  try {
    let request = supabase.rpc("road_traffic", {
      // About 100 m is near enough for "what is around here".
      p_lat: Number(Number(position.lat).toFixed(3)),
      p_lng: Number(Number(position.lng).toFixed(3)),
      p_squares: squares,
    });
    if (controller && request.abortSignal) request = request.abortSignal(controller.signal);
    const { data, error } = await request;
    if (error || !data) return null;
    const answer = {
      speeds: Array.isArray(data.speeds) ? data.speeds : [],
      reports: (Array.isArray(data.reports) ? data.reports : []).map(toReport),
    };
    listeners.forEach((listener) => listener(answer.reports, position));
    return answer;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** { ok, id, joined } or { ok: false, reason: "signIn" | "limit" | "place" | "off" }. */
export async function reportRoad(kind, { lat, lng, heading = null }) {
  if (!(await signedIn())) return { ok: false, reason: "signIn" };
  const { data, error } = await supabase.rpc("report_road", {
    p_kind: kind,
    p_lat: lat,
    p_lng: lng,
    p_heading: heading == null ? null : Math.round(heading) % 360,
  });
  if (error) throw error;
  return data;
}

/** `open`: is the report still on the map afterwards? */
export async function answerRoadReport(id, still) {
  if (!(await signedIn())) return { ok: false, reason: "signIn" };
  const { data, error } = await supabase.rpc("answer_road_report", { p_report: id, p_still: still });
  if (error) throw error;
  return data;
}
