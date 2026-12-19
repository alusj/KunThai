// iPhone only: the launch logo stays until the screen under it shows real
// content, not its loading skeleton. The app is ready to draw about a second
// after the tap on an iPhone, long before the feed, listings or photos arrive,
// so the logo used to slide away onto grey skeletons. Android reaches the same
// point later (a slower phone, the same signal), so it keeps its timing.
// See App.jsx (the ready signal) and KunThaiBridgeViewController.swift.

// What a screen shows while it loads: the startup skeleton's shimmer, pulsing
// placeholder blocks, spinners and anything marked busy.
const LOADING_SELECTOR = '.kt-startup-shimmer, .animate-pulse, .animate-spin, [aria-busy="true"]';

// A placeholder at least this big counts; a small pulsing dot is a live sign.
const MIN_PLACEHOLDER_WIDTH = 24;
const MIN_PLACEHOLDER_HEIGHT = 10;

function onScreen(rect, viewWidth, viewHeight) {
  return rect.width > 0 && rect.height > 0
    && rect.bottom > 0 && rect.top < viewHeight
    && rect.right > 0 && rect.left < viewWidth;
}

function isSvg(element) {
  return String(element.namespaceURI || "").includes("svg") || Boolean(element.closest?.("svg"));
}

// Whether the part of the page on screen is still loading: a skeleton, a
// spinner or a photo that has not arrived yet.
export function launchScreenStillLoading(doc = globalThis.document, win = globalThis.window) {
  if (!doc || !win) return false;
  const viewWidth = win.innerWidth || 0;
  const viewHeight = win.innerHeight || 0;

  for (const element of doc.querySelectorAll(LOADING_SELECTOR)) {
    const rect = element.getBoundingClientRect();
    if (!onScreen(rect, viewWidth, viewHeight)) continue;
    const classes = element.classList;
    if (classes?.contains("kt-startup-shimmer") || classes?.contains("animate-spin")) return true;
    if (element.getAttribute("aria-busy") === "true") {
      // A button busy with a tap is not the screen loading.
      if (element.tagName !== "BUTTON") return true;
      continue;
    }
    // animate-pulse: an empty block is a placeholder; a pulsing icon, dot or
    // labelled badge ("Live") is content.
    if (isSvg(element)) continue;
    if (rect.width < MIN_PLACEHOLDER_WIDTH || rect.height < MIN_PLACEHOLDER_HEIGHT) continue;
    if (String(element.textContent || "").trim()) continue;
    return true;
  }

  for (const image of doc.images || []) {
    if (image.complete) continue;
    if (onScreen(image.getBoundingClientRect(), viewWidth, viewHeight)) return true;
  }
  return false;
}

// Resolves "content" once the screen has shown no loading sign on two checks
// in a row (new photos can appear as the skeleton goes), or "timeout" at the
// deadline: the earlier of maxWaitMs from now and latestAt (time since the
// page started, so the native fallback at 8 s never has to step in).
export function waitForLaunchContent({
  isLoading = launchScreenStillLoading,
  now = () => globalThis.performance?.now?.() ?? Date.now(),
  setTimer = (callback, ms) => globalThis.setTimeout(callback, ms),
  maxWaitMs = 4500,
  latestAt = 6500,
  intervalMs = 120,
} = {}) {
  const deadline = Math.min(now() + maxWaitMs, latestAt);
  return new Promise((resolve) => {
    let calm = 0;
    const check = () => {
      let loading = true;
      try {
        loading = Boolean(isLoading());
      } catch {
        loading = false;
      }
      calm = loading ? 0 : calm + 1;
      if (calm >= 2) {
        resolve("content");
        return;
      }
      if (now() >= deadline) {
        resolve("timeout");
        return;
      }
      setTimer(check, intervalMs);
    };
    check();
  });
}
