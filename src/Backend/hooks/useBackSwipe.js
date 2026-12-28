import { useEffect, useRef } from "react";

import {
  canStartNavigationGesture,
  classifyBackSwipe,
  isVisibleGestureLayer,
  suppressNavigationGestures,
} from "../services/gestureArbitration";
import { topBackBox } from "./useBrowserBack";

const DEFAULTS = {
  edgeWidth: 180,
  minDistance: 64,
  minVelocity: 0.45,
  maxVerticalDrift: 80,
  axisRatio: 1.2,
};

// A screen marked data-swipe-follow moves with the finger while it is swiped
// back, then slides away or settles where it was. Only for screens that close
// at once when told to (no closing animation of their own).
const FOLLOW_MS = 220;
const FOLLOW_EASE = "cubic-bezier(0.32, 0.72, 0, 1)";

export function createSwipeFollower(node, direction = 1, clearDelay = 600) {
  if (!node?.hasAttribute?.("data-swipe-follow")) return null;
  const backdrop = node.parentElement?.querySelector?.(":scope > .kt-backdrop, :scope > [data-swipe-backdrop]") || null;
  const bounds = node.getBoundingClientRect?.();
  const width = Math.max(1, bounds?.width || window.innerWidth || 1,
    direction > 0 ? window.innerWidth - (bounds?.left || 0) : bounds?.right || 0);
  let shown = false;

  function place(x, transition) {
    const offset = Math.max(0, Math.min(width, x));
    node.style.transition = transition ? `transform ${FOLLOW_MS}ms ${FOLLOW_EASE}` : "none";
    node.style.transform = `translate3d(${offset * direction}px, 0, 0)`;
    if (backdrop) {
      backdrop.style.transition = transition ? `opacity ${FOLLOW_MS}ms linear` : "none";
      backdrop.style.opacity = String(1 - offset / width);
    }
  }

  function clear() {
    node.removeAttribute("data-swipe-follow-complete");
    for (const element of [node, backdrop]) {
      if (!element) continue;
      element.style.transition = "";
      element.style.transform = "";
      element.style.opacity = "";
    }
  }

  return {
    move(x) {
      // The entrance animation would hold the screen in place. It stays off:
      // turning it back on would play it again.
      if (!shown) node.style.animation = "none";
      shown = true;
      place(x, false);
    },
    settle() {
      if (!shown) return;
      place(0, true);
      window.setTimeout(clear, FOLLOW_MS + 20);
    },
    leave(done) {
      place(width, true);
      window.setTimeout(() => {
        if (node.hasAttribute("data-swipe-follow-single-exit")) {
          node.setAttribute("data-swipe-follow-complete", "");
        }
        done();
        // Still there (it asked something first, or closes later): bring it back.
        window.setTimeout(() => { if (node.isConnected) clear(); }, clearDelay);
      }, FOLLOW_MS);
    },
  };
}

// Finger movement before a drag counts as sideways or up / down.
const DIRECTION_PX = 16;

let nextRegistrationOrder = 1;
const registeredBackTargets = new Set();
let coordinatorGesture = null;
let coordinatorListening = false;

function getSettings(options = {}) {
  return { ...DEFAULTS, ...options };
}

function getLayerRoot(node) {
  if (!node) return null;
  const explicit = node.closest?.("[data-back-swipe-scope], .kt-urmall-screen-panel");
  if (explicit) return explicit;

  let current = node.parentElement;
  while (current && current !== document.body) {
    const style = window.getComputedStyle?.(current);
    if (style?.position === "fixed") return current;
    current = current.parentElement;
  }

  return node.closest?.("section, aside, main") || document.body;
}

function getLayerDepth(node) {
  let depth = 0;
  let current = node;
  while (current?.parentElement) {
    depth += 1;
    current = current.parentElement;
  }
  return depth;
}

function getLayerZIndex(node) {
  let zIndex = 0;
  let current = node;
  while (current && current !== document.body) {
    const parsed = Number.parseInt(window.getComputedStyle?.(current)?.zIndex, 10);
    if (Number.isFinite(parsed)) zIndex = Math.max(zIndex, parsed);
    current = current.parentElement;
  }
  return zIndex;
}

function chooseRegisteredTarget(eventTarget) {
  if (eventTarget?.closest?.("[data-local-back-swipe]")) return null;

  // An open box answers first, wherever the finger starts.
  const box = topBackBox();
  if (box && box.swipe !== "own") {
    return { onBackRef: { current: box.goBack }, optionsRef: { current: {} }, scope: null };
  }

  const ownedLayer = eventTarget?.closest?.("[aria-modal='true'], [data-gesture-layer='active']");
  const visibleLayers = typeof document === "undefined"
    ? []
    : Array.from(document.querySelectorAll("[aria-modal='true'], [data-gesture-layer='active']"))
        .filter(isVisibleGestureLayer);
  const activeModal = ownedLayer || visibleLayers.at(-1) || null;
  const candidates = Array.from(registeredBackTargets)
    .map((entry) => ({ ...entry, node: entry.nodeRef.current }))
    .filter((entry) => entry.node && isVisibleGestureLayer(entry.node))
    .filter((entry) => !activeModal || activeModal.contains(entry.node))
    .map((entry) => {
      const scope = getLayerRoot(entry.node);
      return {
        ...entry,
        scope,
        containsTarget: Boolean(scope?.contains?.(eventTarget)),
        depth: getLayerDepth(scope),
        zIndex: getLayerZIndex(scope),
      };
    });

  const scoped = candidates.some((entry) => entry.containsTarget)
    ? candidates.filter((entry) => entry.containsTarget)
    : candidates;

  return scoped.sort((first, second) =>
    second.zIndex - first.zIndex ||
    second.depth - first.depth ||
    second.order - first.order,
  )[0] || null;
}

function handleCoordinatorTouchStart(event) {
  const touch = event.touches?.[0];
  if (
    event.touches?.length !== 1 ||
    !touch ||
    !canStartNavigationGesture(event.target, { allowInActiveLayer: true, allowOnFields: true })
  ) {
    coordinatorGesture = null;
    return;
  }

  const entry = chooseRegisteredTarget(event.target);
  if (!entry) {
    coordinatorGesture = null;
    return;
  }

  const settings = getSettings(entry.optionsRef.current);
  if (touch.clientX > settings.edgeWidth) {
    coordinatorGesture = null;
    return;
  }

  coordinatorGesture = {
    entry,
    settings,
    startX: touch.clientX,
    startY: touch.clientY,
    lastX: touch.clientX,
    lastY: touch.clientY,
    startedAt: event.timeStamp || Date.now(),
    axis: null,
    cancelled: false,
    follower: createSwipeFollower(entry.scope),
  };
}

function handleCoordinatorTouchMove(event) {
  const gesture = coordinatorGesture;
  const touch = event.touches?.[0];
  if (!gesture || event.touches?.length !== 1 || !touch) {
    gesture?.follower?.settle();
    coordinatorGesture = null;
    return;
  }

  gesture.lastX = touch.clientX;
  gesture.lastY = touch.clientY;
  const deltaX = gesture.lastX - gesture.startX;
  const deltaY = gesture.lastY - gesture.startY;

  if (!gesture.axis && Math.hypot(deltaX, deltaY) >= DIRECTION_PX) {
    gesture.axis = deltaX > 0 && Math.abs(deltaX) > Math.abs(deltaY) * gesture.settings.axisRatio ? "x" : "y";
    if (gesture.axis === "y") gesture.cancelled = true;
  }

  if (gesture.axis === "x" && !gesture.cancelled) {
    if (event.cancelable) event.preventDefault();
    gesture.follower?.move(deltaX - DIRECTION_PX);
  }
}

function handleCoordinatorTouchEnd(event) {
  const gesture = coordinatorGesture;
  coordinatorGesture = null;
  if (!gesture || gesture.cancelled || event.touches?.length) return;

  const touch = event.changedTouches?.[0];
  if (!touch) {
    gesture.follower?.settle();
    return;
  }
  const result = classifyBackSwipe({
    deltaX: touch.clientX - gesture.startX,
    deltaY: touch.clientY - gesture.startY,
    elapsedMs: (event.timeStamp || Date.now()) - gesture.startedAt,
    ...gesture.settings,
  });

  if (!result.commit) {
    gesture.follower?.settle();
    return;
  }
  suppressNavigationGestures(360);
  if (gesture.follower) gesture.follower.leave(() => gesture.entry.onBackRef.current?.());
  else gesture.entry.onBackRef.current?.();
}

function handleCoordinatorTouchCancel() {
  coordinatorGesture?.follower?.settle();
  coordinatorGesture = null;
}

function startCoordinator() {
  if (coordinatorListening || typeof window === "undefined") return;
  coordinatorListening = true;
  window.addEventListener("touchstart", handleCoordinatorTouchStart, { passive: true });
  window.addEventListener("touchmove", handleCoordinatorTouchMove, { passive: false });
  window.addEventListener("touchend", handleCoordinatorTouchEnd, { passive: true });
  window.addEventListener("touchcancel", handleCoordinatorTouchCancel, { passive: true });
}

function stopCoordinatorIfIdle() {
  if (!coordinatorListening || registeredBackTargets.size) return;
  coordinatorListening = false;
  coordinatorGesture = null;
  window.removeEventListener("touchstart", handleCoordinatorTouchStart);
  window.removeEventListener("touchmove", handleCoordinatorTouchMove);
  window.removeEventListener("touchend", handleCoordinatorTouchEnd);
  window.removeEventListener("touchcancel", handleCoordinatorTouchCancel);
}

export function useBackSwipeRegistration(active, onBack, options = {}) {
  const nodeRef = useRef(null);
  const onBackRef = useRef(onBack);
  const optionsRef = useRef(options);
  onBackRef.current = onBack;
  optionsRef.current = options;

  useEffect(() => {
    if (!active) return undefined;
    const entry = { nodeRef, onBackRef, optionsRef, order: nextRegistrationOrder++ };
    registeredBackTargets.add(entry);
    startCoordinator();
    return () => {
      registeredBackTargets.delete(entry);
      stopCoordinatorIfIdle();
    };
  }, [active]);

  return nodeRef;
}

export function useBackSwipe(active, onBack, options = {}) {
  const hostRef = useRef(null);
  const gestureRef = useRef(null);
  const onBackRef = useRef(onBack);
  const settingsRef = useRef(getSettings(options));
  onBackRef.current = onBack;
  settingsRef.current = getSettings(options);

  useEffect(() => {
    const node = hostRef.current;
    if (!active || !node) return undefined;

    function handleTouchStart(event) {
      const touch = event.touches?.[0];
      const settings = settingsRef.current;
      const bounds = node.getBoundingClientRect();
      const rightEdge = settings.rightEdgeWidth ?? settings.edgeWidth;
      const canSwipeLeft = settings.bidirectional && touch && bounds.right - touch.clientX <= rightEdge;
      const canSwipeRight = touch && touch.clientX - bounds.left <= settings.edgeWidth;
      if (
        event.touches?.length !== 1 ||
        !touch ||
        (!canSwipeLeft && !canSwipeRight) ||
        !canStartNavigationGesture(event.target, { allowInActiveLayer: true, allowOnFields: true })
      ) {
        gestureRef.current = null;
        return;
      }

      gestureRef.current = {
        startX: touch.clientX,
        startY: touch.clientY,
        lastX: touch.clientX,
        lastY: touch.clientY,
        startedAt: event.timeStamp || Date.now(),
        axis: null,
        cancelled: false,
        canSwipeLeft,
        canSwipeRight,
        direction: 0,
        follower: null,
      };
    }

    function handleTouchMove(event) {
      const gesture = gestureRef.current;
      const touch = event.touches?.[0];
      if (!gesture || event.touches?.length !== 1 || !touch) {
        gesture?.follower?.settle();
        gestureRef.current = null;
        return;
      }

      gesture.lastX = touch.clientX;
      gesture.lastY = touch.clientY;
      const deltaX = gesture.lastX - gesture.startX;
      const deltaY = gesture.lastY - gesture.startY;
      if (!gesture.axis && Math.hypot(deltaX, deltaY) >= 16) {
        const direction = Math.sign(deltaX);
        const allowed = direction < 0 ? gesture.canSwipeLeft : gesture.canSwipeRight;
        gesture.axis = allowed && Math.abs(deltaX) > Math.abs(deltaY) * settingsRef.current.axisRatio ? "x" : "y";
        if (gesture.axis === "y") gesture.cancelled = true;
        else {
          gesture.direction = direction;
          // A conversation or message folder sits above its parent menu panel.
          const panels = Array.from(node.querySelectorAll("[data-swipe-follow]"));
          const panel = panels.findLast((candidate) => !candidate.closest("[aria-hidden='true']"));
          gesture.follower = createSwipeFollower(panel, direction);
        }
      }
      if (gesture.axis === "x" && !gesture.cancelled && event.cancelable) event.preventDefault();
      if (gesture.axis === "x" && !gesture.cancelled) gesture.follower?.move(deltaX * gesture.direction - DIRECTION_PX);
    }

    function handleTouchEnd(event) {
      const gesture = gestureRef.current;
      gestureRef.current = null;
      if (!gesture || gesture.cancelled || event.touches?.length) return;
      const touch = event.changedTouches?.[0];
      if (!touch) {
        gesture.follower?.settle();
        return;
      }

      const deltaX = touch.clientX - gesture.startX;
      const direction = gesture.direction || Math.sign(deltaX);
      const allowed = direction < 0 ? gesture.canSwipeLeft : gesture.canSwipeRight;
      const result = classifyBackSwipe({
        deltaX: allowed ? deltaX * direction : 0,
        deltaY: touch.clientY - gesture.startY,
        elapsedMs: (event.timeStamp || Date.now()) - gesture.startedAt,
        ...settingsRef.current,
      });
      if (result.commit) {
        suppressNavigationGestures(360);
        if (gesture.follower) gesture.follower.leave(() => onBackRef.current?.());
        else onBackRef.current?.();
      } else {
        gesture.follower?.settle();
      }
    }

    function handleTouchCancel() {
      gestureRef.current?.follower?.settle();
      gestureRef.current = null;
    }

    node.addEventListener("touchstart", handleTouchStart, { passive: true });
    node.addEventListener("touchmove", handleTouchMove, { passive: false });
    node.addEventListener("touchend", handleTouchEnd, { passive: true });
    node.addEventListener("touchcancel", handleTouchCancel, { passive: true });
    return () => {
      node.removeEventListener("touchstart", handleTouchStart);
      node.removeEventListener("touchmove", handleTouchMove);
      node.removeEventListener("touchend", handleTouchEnd);
      node.removeEventListener("touchcancel", handleTouchCancel);
    };
  }, [active]);

  return hostRef;
}
