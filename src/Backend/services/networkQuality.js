// How good the connection is right now, as one of five levels, for the network
// signal on the Nearby Area map. Measured by timing a tiny request to the
// KunThai server (networkService's probe), so it reflects the connection the
// map, search and routes actually use, on iPhone as well as Android. Android
// also gives the browser's own speed estimate, which can only lower the level.
//
// One monitor serves every screen that shows the signal: it checks only while
// someone is listening and the app is on screen.

import { getNetworkStatus, isOnline, measureProbeRoundTrip, subscribeToNetworkStatus } from "./networkService.js";

// Worst to best. "checking" is the first moments before any answer.
export const NETWORK_LEVELS = ["offline", "poor", "slow", "good", "strong"];

// Response times (ms) of the check. Measured from a Galaxy on Wi-Fi in
// Freetown at 150-260 ms; mobile data adds some, which still reads Strong or
// Good. Past 2.5 s, maps and routes visibly stall.
export const RESPONSE_LIMITS_MS = { strong: 500, good: 1100, slow: 2500 };

const CHECK_TIMEOUT_MS = 6000;
const CHECK_EVERY_MS = 15000;
const SAMPLE_WINDOW = 3;
// A reading this recent is kept when the signal is shown again, instead of
// starting over at "Checking".
const KEEP_READING_MS = 60000;

// One sample per check: the time it took (ms), the timeout when it took too
// long, or null when the network could not be reached at all.
export function classifyNetworkQuality({ online = true, samples = [], effectiveType = "", downlink = 0 } = {}) {
  if (!online) return "offline";
  const recent = samples.slice(-SAMPLE_WINDOW);
  if (!recent.length) return "checking";

  // Two failed checks in a row: the phone says it is online, but nothing
  // gets through.
  const lastTwo = recent.slice(-2);
  if (lastTwo.length === 2 && lastTwo.every((sample) => sample == null)) return "offline";

  const times = recent.filter((sample) => sample != null);
  if (!times.length) return "poor";
  let level = levelForTime(lowerMedian(times));

  // A check that failed among the recent ones means the connection drops.
  if (times.length < recent.length) level = worseOf(level, "slow");

  const type = String(effectiveType || "").toLowerCase();
  if (type === "slow-2g") level = worseOf(level, "poor");
  else if (type === "2g") level = worseOf(level, "slow");
  if (Number(downlink) > 0 && Number(downlink) < 0.5) level = worseOf(level, "slow");
  return level;
}

export function levelForTime(ms) {
  if (ms < RESPONSE_LIMITS_MS.strong) return "strong";
  if (ms < RESPONSE_LIMITS_MS.good) return "good";
  if (ms < RESPONSE_LIMITS_MS.slow) return "slow";
  return "poor";
}

/** Bars lit for a level: 4 for Strong down to 0 for Offline. */
export function barsForLevel(level) {
  const index = NETWORK_LEVELS.indexOf(level);
  return index < 0 ? 0 : index;
}

/** True when `next` is a worse level than `previous` (both measured). */
export function isWorseLevel(next, previous) {
  const a = NETWORK_LEVELS.indexOf(next);
  const b = NETWORK_LEVELS.indexOf(previous);
  return a >= 0 && b >= 0 && a < b;
}

function worseOf(a, b) {
  return NETWORK_LEVELS.indexOf(a) <= NETWORK_LEVELS.indexOf(b) ? a : b;
}

// The lower middle value: with two readings, the faster one. The first check
// after a quiet spell also sets up the connection and runs slow.
function lowerMedian(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

// ---- The shared monitor -------------------------------------------------

const listeners = new Set();
let samples = [];
let lastSampleAt = 0;
let state = { level: "checking", responseMs: null };
let timer = 0;
let inFlight = false;
let stopWatching = null;

function publish() {
  const status = getNetworkStatus();
  const level = classifyNetworkQuality({
    online: status.online,
    samples,
    effectiveType: status.effectiveType,
    downlink: status.downlink,
  });
  const times = samples.slice(-SAMPLE_WINDOW).filter((sample) => sample != null);
  state = { level, responseMs: level === "offline" || !times.length ? null : lowerMedian(times) };
  listeners.forEach((listener) => listener(state));
}

async function checkOnce() {
  if (inFlight) return;
  // Offline is known without asking the network.
  if (!isOnline()) {
    if (listeners.size) publish();
    return;
  }
  inFlight = true;
  try {
    const result = await measureProbeRoundTrip({ timeoutMs: CHECK_TIMEOUT_MS });
    const sample = result.ok ? result.ms ?? 0 : result.timedOut ? CHECK_TIMEOUT_MS : null;
    samples = [...samples, sample].slice(-SAMPLE_WINDOW);
    lastSampleAt = Date.now();
  } finally {
    inFlight = false;
  }
  if (listeners.size) publish();
}

function onScreen() {
  return typeof document === "undefined" || document.visibilityState !== "hidden";
}

function scheduleNext(delay = CHECK_EVERY_MS) {
  window.clearTimeout(timer);
  timer = window.setTimeout(async () => {
    if (onScreen()) await checkOnce();
    if (listeners.size) scheduleNext();
  }, delay);
}

// A fresh reading at once: three quick checks, the later ones on a warm
// connection and after the burst of map loading that follows opening the map
// or reconnecting. Readings from before a dropout say nothing about the
// connection that came back.
const FRESH_GAP_MS = 1500;

async function freshReading() {
  samples = [];
  state = { level: "checking", responseMs: null };
  if (listeners.size) publish();
  await checkOnce();
  if (listeners.size) await checkOnce();
  if (listeners.size) await new Promise((resolve) => window.setTimeout(resolve, FRESH_GAP_MS));
  if (listeners.size) await checkOnce();
}

function start() {
  const kept = Date.now() - lastSampleAt <= KEEP_READING_MS;
  (async () => {
    if (kept) await checkOnce();
    else await freshReading();
    if (listeners.size) scheduleNext();
  })();

  let wasOnline = isOnline();
  const stopStatus = subscribeToNetworkStatus(() => {
    const online = isOnline();
    const reconnected = online && !wasOnline;
    wasOnline = online;
    if (!online) {
      publish();
      return;
    }
    if (reconnected) freshReading();
    else checkOnce();
  });
  const onVisibility = () => {
    if (onScreen()) checkOnce();
  };
  document.addEventListener("visibilitychange", onVisibility);
  stopWatching = () => {
    stopStatus();
    document.removeEventListener("visibilitychange", onVisibility);
  };
}

function stop() {
  window.clearTimeout(timer);
  stopWatching?.();
  stopWatching = null;
}

/** Calls `listener({ level, responseMs })` now and on every change. */
export function subscribeToNetworkQuality(listener) {
  if (typeof window === "undefined" || typeof listener !== "function") return () => {};
  listeners.add(listener);
  if (listeners.size === 1) start();
  listener(state);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) stop();
  };
}
