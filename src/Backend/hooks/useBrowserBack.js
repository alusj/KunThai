import { useCallback, useEffect, useRef, useState } from "react";

const browserBackLayers = new Set();
let browserBackListening = false;
let currentBrowserLayerKey = null;
let nextBrowserLayerId = 1;
// Set while clearBrowserBackStack() rewinds history, so the layers being
// skipped are not each "closed" one by one.
let clearingBackStack = false;

function readLayerKey(state = window.history.state) {
  return state?.kuntaiBackLayer || null;
}

function readLayerDepth(state = window.history.state) {
  return Number(state?.kuntaiBackDepth) || 0;
}

// The current entry belongs to a transient layer (a sheet) that has already
// closed: nothing answers Back there any more.
function currentEntryIsClosedTransient(state = window.history.state) {
  if (!state?.kuntaiBackTransient) return false;
  const key = readLayerKey(state);
  return Boolean(key) && !Array.from(browserBackLayers).some((entry) => entry.stateKey === key);
}

// window.history.back() arrives a moment later, as a popstate. A step added
// before it arrives would be the one taken off (a box opened in the same tap
// that closed a menu closed again at once), so new steps wait for it.
let backOnItsWay = false;
const waitingSteps = new Set();
// A box answering Back that closes the screen it stands on as well (the first
// page of a form leaving the form): one more step back, after this one.
let answeringBack = false;
let oneMoreBack = false;

function goBackOneStep() {
  if (backOnItsWay) {
    if (answeringBack) oneMoreBack = true;
    return;
  }
  backOnItsWay = true;
  let timer = 0;
  const arrived = () => {
    window.removeEventListener("popstate", arrived);
    window.clearTimeout(timer);
    // After every other popstate listener has answered.
    window.setTimeout(() => {
      backOnItsWay = false;
      if (oneMoreBack) {
        oneMoreBack = false;
        goBackOneStep();
        return;
      }
      const steps = Array.from(waitingSteps);
      waitingSteps.clear();
      steps.forEach((addStep) => addStep());
      dropClosedSteps();
    }, 0);
  };
  window.addEventListener("popstate", arrived);
  timer = window.setTimeout(arrived, 1000);
  window.history.back();
}

// Take the steps of closed sheets off the history, one after the other, so
// Back never needs an extra press for something that is no longer there.
function dropClosedSteps() {
  if (backOnItsWay || clearingBackStack || !currentEntryIsClosedTransient()) return;
  goBackOneStep();
}

function handleSharedPopState(event) {
  const exitedLayerKey = currentBrowserLayerKey;
  currentBrowserLayerKey = readLayerKey(event.state);
  if (clearingBackStack) {
    if (readLayerDepth(event.state) === 0) clearingBackStack = false;
    return;
  }
  window.setTimeout(dropClosedSteps, 0);
  if (!exitedLayerKey || exitedLayerKey === currentBrowserLayerKey) return;

  const exitedLayer = Array.from(browserBackLayers).find((entry) => entry.stateKey === exitedLayerKey);
  if (exitedLayer) answerBack(exitedLayer);
}

function answerBack(layer) {
  if (layer.handled) return;
  layer.handled = true;
  answeringBack = true;
  try {
    layer.onBackRef.current?.();
  } finally {
    answeringBack = false;
  }
}

function startBrowserBackCoordinator() {
  if (browserBackListening || typeof window === "undefined") return;
  browserBackListening = true;
  currentBrowserLayerKey = readLayerKey();
  window.addEventListener("popstate", handleSharedPopState);
}

function stopBrowserBackCoordinatorIfIdle() {
  if (!browserBackListening || browserBackLayers.size) return;
  browserBackListening = false;
  currentBrowserLayerKey = null;
  window.removeEventListener("popstate", handleSharedPopState);
}

// One open screen or box, with its own step in the history. Everything the
// hooks below do, without React, so tests can run it.
export function openBackLayer({ key = "kuntai-layer", onBackRef, transient = false, swipe = null }) {
  const stateKey = `${key}-${Date.now()}-${nextBrowserLayerId++}`;
  const entry = { handled: false, onBackRef, stateKey, box: null };
  let closed = false;
  const addStep = () => {
    if (closed) return;
    // Read before this layer registers: a closed sheet's step is taken over.
    const takeOver = currentEntryIsClosedTransient();
    browserBackLayers.add(entry);
    startBrowserBackCoordinator();
    const state = {
      kuntaiBackLayer: stateKey,
      kuntaiBackDepth: takeOver ? readLayerDepth() : readLayerDepth() + 1,
      kuntaiBackBelow: takeOver ? window.history.state.kuntaiBackBelow : readLayerKey(),
      ...(transient ? { kuntaiBackTransient: true } : {}),
    };
    if (takeOver) window.history.replaceState(state, "", window.location.href);
    else window.history.pushState(state, "", window.location.href);
    currentBrowserLayerKey = stateKey;
  };
  if (backOnItsWay) waitingSteps.add(addStep);
  else addStep();

  const goBack = () => {
    if (readLayerKey() !== stateKey) {
      // Called by the box standing on it, which is closing: this step goes
      // after that one, and Back reaches it then.
      if (answeringBack && backOnItsWay && window.history.state?.kuntaiBackBelow === stateKey) oneMoreBack = true;
      else onBackRef.current?.();
      return;
    }
    if (entry.handled) {
      // A double tap on the arrow counts once.
      if (!backOnItsWay) onBackRef.current?.();
      return;
    }
    // Closed at once: the history follows by itself. An iPhone takes up to half
    // a second for that while a screen is still loading, and the arrow seemed
    // stuck until then.
    goBackOneStep();
    answerBack(entry);
  };
  if (swipe) entry.box = { swipe, goBack };

  return {
    goBack,
    close() {
      closed = true;
      waitingSteps.delete(addStep);
      browserBackLayers.delete(entry);
      // Closed by a tap, not by Back. After this commit (where a screen opened
      // from the sheet may take the step over), a step still ours is removed.
      if (transient && !entry.handled) window.setTimeout(dropClosedSteps, 0);
      stopBrowserBackCoordinatorIfIdle();
    },
  };
}

// The box on top of everything, or null. A finger swipe goes back exactly like
// the Back button (useBackSwipe asks here first), so it never closes the screen
// behind a box. swipe "own": the box moves with the finger by itself.
export function topBackBox() {
  if (typeof window === "undefined") return null;
  const state = window.history?.state;
  // A locked map answers Back with its own warning.
  if (state?.kuntaiAreaLock) return { swipe: "back", goBack: () => window.history.back() };
  const key = readLayerKey(state);
  if (!key) return null;
  return Array.from(browserBackLayers).find((entry) => entry.stateKey === key)?.box || null;
}

// transient: a sheet or panel that often closes because the person picked
// something in it. Its step is never left behind as a dead Back press:
//   - a screen opened from it takes over its step (replaceState) instead of
//     stacking on top of it;
//   - closed any other way than Back, with nothing opened from it, its step
//     is taken off the history.
export function useBrowserBack(active, onBack, key = "kuntai-layer", { transient = false, swipe = null } = {}) {
  const onBackRef = useRef(onBack);
  const layerRef = useRef(null);

  onBackRef.current = onBack;

  useEffect(() => {
    if (!active) return undefined;

    const layer = openBackLayer({ key, onBackRef, transient, swipe });
    layerRef.current = layer;
    return () => {
      if (layerRef.current === layer) layerRef.current = null;
      layer.close();
    };
  }, [active, key, swipe, transient]);

  return useCallback(() => {
    if (active && layerRef.current) layerRef.current.goBack();
    else onBackRef.current?.();
  }, [active]);
}

// A box, sheet or menu over a screen: Back, or a finger swipe to the right,
// closes the box and nothing else.
// While it refuses to close (it is saving, or onClose is not given) or only
// goes one step back inside itself, it keeps its step, so Back never reaches
// the screen behind it and never leaves KunThai.
export function useBackToClose(open, onClose, key = "kuntai-box", { swipe = "back" } = {}) {
  const [round, setRound] = useState(0);
  const openRef = useRef(false);
  openRef.current = Boolean(open);

  return useBrowserBack(Boolean(open), () => {
    onClose?.();
    window.setTimeout(() => {
      if (openRef.current) setRound((count) => count + 1);
    }, 0);
  }, `${key}-${round}`, { transient: true, swipe });
}

// Drop every in-app screen entry from the browser history so Back starts from
// a clean dashboard (used after a long time away). Screens record their depth
// in history.state, so this works even after they have unmounted. Returns the
// number of entries removed.
export function clearBrowserBackStack() {
  if (typeof window === "undefined") return 0;
  const depth = readLayerDepth();
  if (!depth) return 0;
  browserBackLayers.forEach((entry) => { entry.handled = true; });
  if (browserBackListening) {
    clearingBackStack = true;
    window.setTimeout(() => { clearingBackStack = false; }, 1500);
  }
  window.history.go(-depth);
  return depth;
}

// History entries survive a reload, a fresh start after a long time away and
// a crashed page, but the screens they stood for do not. At start-up the
// current entry could still say "4 screens deep, in a conversation" while the
// app showed the dashboard, and the entries behind it belong to the old page:
// stepping back into them loads that page again (a full reload). Called once
// at start-up, before any screen adds its own entry.
export function resetBrowserBackState() {
  if (typeof window === "undefined") return;
  if (!readLayerKey() && !readLayerDepth()) return;
  try {
    window.history.replaceState(null, "", window.location.href);
  } catch {
    // The stale entry stays; Back still works screen by screen.
  }
}

// Android's Back button. Without a handler, Capacitor walked the WebView's
// own history: at the dashboard that stepped into the old page's entries and
// reloaded the app, or did nothing at all. Now it closes this page's screens
// one by one (each recorded its depth in history.state) and, with none open,
// sends KunThai to the background like other apps.
export function installNativeBackButton() {
  if (typeof window === "undefined") return;
  Promise.all([import("@capacitor/core"), import("@capacitor/app")])
    .then(([{ Capacitor }, { App }]) => {
      if (Capacitor.getPlatform() !== "android") return;
      App.addListener("backButton", () => {
        if (readLayerDepth() > 0) {
          window.history.back();
          return;
        }
        App.minimizeApp().catch(() => {});
      });
    })
    .catch(() => {
      // Web build or plugin missing: the browser's own Back applies.
    });
}
