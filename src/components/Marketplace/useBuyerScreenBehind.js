import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { launchScreenStillLoading, waitForLaunchContent } from "../../Backend/services/launchContentWait";
import { captureMainScreen, mountMainSnapshot } from "../shared/mainScreenSnapshot";
import { NAV_TRANSITION_MS } from "../shared/navigationMotion";

// The seller's dashboard takes the place of the buyer's screen (two whole
// screens alive at once get the app closed by iOS), so as it slid away there
// was nothing behind it: a blank screen, until UrMall was built again. A still
// copy of the buyer's screen, taken as the dashboard opens, now stands behind
// it. As the dashboard goes, the copy is what it uncovers; the real screen is
// then built under the copy, at the same place, and the copy lifts.
const COVER_MAX_MS = 900;
const COVER_FADE_MS = 140;
// A back swipe starts this near the left edge, and moves the dashboard once
// the finger has gone 16 px (useBackSwipe.js).
const EDGE_PX = 190;
const PULL_PX = 12;
// A swipe that was let go leaves the copy a moment, while the dashboard settles.
const SWIPE_REST_MS = 700;

export function useBuyerScreenBehind(dashboardOpen) {
  // The box around the buyer's screen, the one that stands behind the
  // dashboard, and the place for the copy inside it.
  const buyerRef = useRef(null);
  const copyRef = useRef(null);
  const hostRef = useRef(null);
  // No copy (UrMall opened straight on the dashboard): the screen's outline.
  const [outline, setOutline] = useState(false);

  const behind = useMemo(() => {
    let left = null; // { snapshot, scrollY } of the buyer's screen
    let timer = 0;
    let covering = null;
    let pull = null; // where a finger touched the left side
    let pulling = false;

    const show = (level) => {
      const node = copyRef.current;
      if (!node) return;
      node.style.transition = "none";
      node.style.opacity = "1";
      node.style.zIndex = level === "cover" ? "45" : "0";
      node.style.visibility = "visible";
    };
    const hide = () => {
      if (copyRef.current) copyRef.current.style.visibility = "hidden";
    };
    const later = (callback, ms) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(callback, ms);
    };
    const clear = () => {
      window.clearTimeout(timer);
      covering = null;
      left = null;
      pull = null;
      pulling = false;
      setOutline(false);
      if (copyRef.current) copyRef.current.style.cssText = "";
      hostRef.current?.replaceChildren();
    };

    return {
      // Just before the dashboard opens, while the buyer's screen still stands.
      remember() {
        if (!buyerRef.current) return;
        clear();
        left = { snapshot: captureMainScreen(buyerRef.current, { always: true }), scrollY: window.scrollY || 0 };
      },
      opened() {
        if (!left) return;
        // The dashboard starts at its top, however far down the buyer was.
        window.scrollTo(0, 0);
        if (left.snapshot) mountMainSnapshot(hostRef.current, left.snapshot);
        show("behind");
        later(hide, NAV_TRANSITION_MS + 60);
      },
      // The dashboard starts to slide away.
      leaving() {
        window.clearTimeout(timer);
        if (!left?.snapshot) setOutline(true);
        show("behind");
      },
      // Nothing may come into view on a touch alone: the iPhone takes that for
      // a menu opening under the finger and drops the tap, so the back arrow
      // and every button near the left edge did nothing.
      touched(event) {
        const touch = event.touches?.[0];
        pull = touch && event.touches.length === 1 && touch.clientX <= EDGE_PX && event.currentTarget.contains(event.target)
          ? { x: touch.clientX, y: touch.clientY }
          : null;
      },
      // The finger is pulling the dashboard aside.
      pulled(event) {
        const touch = event.touches?.[0];
        if (!pull || !touch) return;
        if (!fingerPulls(pull, touch)) return;
        pull = null;
        pulling = true;
        window.clearTimeout(timer);
        if (!left?.snapshot) setOutline(true);
        show("behind");
      },
      released() {
        pull = null;
        if (!pulling) return;
        pulling = false;
        later(hide, SWIPE_REST_MS);
      },
      closed() {
        window.clearTimeout(timer);
        const scrollY = left?.scrollY || 0;
        window.scrollTo(0, scrollY);
        if (!left?.snapshot) setOutline(true);
        show("cover");
        const cover = {};
        covering = cover;
        waitForLaunchContent({
          isLoading: () => {
            const screen = buyerRef.current;
            if (covering !== cover || !screen) return false;
            return launchScreenStillLoading({
              images: screen.querySelectorAll("img"),
              querySelectorAll: (selector) => screen.querySelectorAll(selector),
            }, window);
          },
          intervalMs: 50,
          latestAt: Infinity,
          maxWaitMs: COVER_MAX_MS,
        }).then(() => {
          if (covering !== cover) return;
          // Rows that arrived meanwhile made the page tall enough again.
          if (Math.abs((window.scrollY || 0) - scrollY) > 1) window.scrollTo(0, scrollY);
          const node = copyRef.current;
          if (node) {
            node.style.transition = `opacity ${COVER_FADE_MS}ms linear`;
            node.style.opacity = "0";
          }
          later(clear, COVER_FADE_MS + 20);
        });
      },
      // The real screen is in use: nothing may stand over it.
      used() {
        if (covering) clear();
      },
      clear,
    };
  }, []);

  const wasOpen = useRef(dashboardOpen);
  useLayoutEffect(() => {
    if (wasOpen.current === dashboardOpen) return;
    wasOpen.current = dashboardOpen;
    if (dashboardOpen) behind.opened();
    else behind.closed();
  }, [behind, dashboardOpen]);

  useEffect(() => {
    window.addEventListener("pointerdown", behind.used, { capture: true, passive: true });
    return () => {
      window.removeEventListener("pointerdown", behind.used, { capture: true });
      behind.clear();
    };
  }, [behind]);

  return { buyerRef, copyRef, hostRef, outline, behind };
}

/** Whether a finger that touched at `start` is pulling to the right by now. */
export function fingerPulls(start, touch) {
  const across = touch.clientX - start.x;
  return across >= PULL_PX && across > Math.abs(touch.clientY - start.y);
}

/** Whether a finger has already pulled the dashboard off the screen. */
export function swipedAway(stage) {
  const moved = String(stage?.querySelector?.(":scope > [data-swipe-follow]")?.style?.transform || "");
  const distance = Number(moved.match(/translate3d\(\s*(-?[\d.]+)px/)?.[1] || 0);
  return distance > 0;
}
