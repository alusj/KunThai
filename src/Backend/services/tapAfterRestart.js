// Coming back to KunThai after a long time starts it fresh (longAwayRestart.js)
// just as the tap that opened it, on a notification or the icon menu, reaches
// the old page. That page keeps the tap here for the fresh one, which opens it
// instead of only showing the dashboard.

const KEY = "kunthai.tap-after-restart";
// The restart follows the tap, or the tap the restart, within moments.
const TOGETHER_MS = 4_000;
const KEEP_MS = 60_000;

let restarting = false;
let latest = null;

function save(tap) {
  try {
    localStorage.setItem(KEY, JSON.stringify(tap));
  } catch {
    // Storage blocked: the fresh start shows the dashboard.
  }
}

export function noteTap(tap, now = Date.now()) {
  latest = { ...tap, at: now };
  if (restarting) save(latest);
}

export function keepTapForRestart(now = Date.now()) {
  restarting = true;
  if (latest && now - latest.at < TOGETHER_MS) save(latest);
}

// The tap left by the page before this one, once; null when there is none.
export function takeTapAfterRestart(now = Date.now()) {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) || "null");
    if (!kept) return null;
    localStorage.removeItem(KEY);
    const { at, ...tap } = kept;
    return now - at >= 0 && now - at < KEEP_MS ? tap : null;
  } catch {
    return null;
  }
}
