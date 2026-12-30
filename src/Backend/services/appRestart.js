// Starting KunThai again after a screen crashed (AppErrorBoundary in main.jsx).
//
// A plain reload was not enough: KunThai reopens the screens that were open,
// so a screen that crashed came straight back and crashed again, and "Reload
// app" looked dead. A restart forgets those screens, like closing KunThai and
// opening it again. The account, drafts and settings kept on the phone stay.

// In the address of a fresh start; read and removed by quietReload.js.
export const FRESH_START_PARAM = "ktFresh";

const LAST_AUTO_RESTART_KEY = "kunthai.lastAutoRestartAt";
// A crash restarts KunThai by itself once. A second crash this soon after
// shows the card instead, so a crash at start-up can never loop.
export const AUTO_RESTART_GAP_MS = 2 * 60 * 1000;

// Pages with their own address (the admin console, public pages) hold no
// saved app screens: they reload where they are.
const OWN_PAGE = /^\/(admin|policy-center|privacy|terms|support|track)(\/|$)/;

export function restartAddress(pathname = "/") {
  return OWN_PAGE.test(pathname) ? "" : `/?${FRESH_START_PARAM}=1`;
}

export function restartApp() {
  const address = restartAddress(window.location.pathname);
  if (!address) {
    window.location.reload();
    return;
  }
  try {
    // Cleared again on arrival (quietReload.js); here for a page that never
    // gets that far.
    sessionStorage.clear();
  } catch {
    // Storage blocked: the fresh start still opens on a main dashboard.
  }
  window.location.replace(`${window.location.origin}${address}`);
}

function defaultStore() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

/** True when a crash may restart KunThai by itself now; remembers that it did. */
export function claimAutoRestart({ now = Date.now(), pathname = "/", store = defaultStore() } = {}) {
  if (!restartAddress(pathname) || !store) return false;
  try {
    const last = Number(store.getItem(LAST_AUTO_RESTART_KEY)) || 0;
    if (Math.abs(now - last) < AUTO_RESTART_GAP_MS) return false;
    store.setItem(LAST_AUTO_RESTART_KEY, String(now));
    // Without a memory of it, the next crash could restart again and again.
    return store.getItem(LAST_AUTO_RESTART_KEY) === String(now);
  } catch {
    return false;
  }
}
