import { useEffect, useRef, useState } from "react";

import { useBackToClose } from "../../../../Backend/hooks/useBrowserBack";
import { REACTIONS } from "../../../../Backend/services/explore/reactions";
import { haptics } from "../../../../Backend/services/feedbackService";
import { acquireGestureLock } from "../../../../Backend/services/gestureArbitration";
import { aimAt, fanLayout } from "./fanLayout";
import ReactionFan from "./ReactionFan";

const HOLD_MS = 380;
// A finger that drifts further than this is scrolling, not holding.
const MOVE_TOLERANCE_PX = 10;
// The click that ends a hold arrives right after the lift, or not at all.
const LIFT_CLICK_MS = 400;

function safeAreas() {
  const style = window.getComputedStyle(document.documentElement);
  const read = (name) => Number.parseFloat(style.getPropertyValue(name)) || 0;
  return { safeTop: read("--kt-safe-area-top"), safeBottom: read("--kt-safe-area-bottom") };
}

// Press and hold on a Like button. The emojis open around the finger; then
// either slide towards one and lift, or lift and tap one. Spread `bind` on
// the button and draw `fan` next to it. A short tap stays a normal like.
export function useReactionHold({ current = "", onPick }) {
  const [layout, setLayout] = useState(null);
  const [aimed, setAimed] = useState(-1);
  const buttonRef = useRef(null);
  const pressRef = useRef(null);
  const swallowRef = useRef(false);
  const swallowTimerRef = useRef(null);
  const aimedRef = useRef(-1);
  const open = Boolean(layout);
  // The finger that opened the emojis is still down.
  const holdingRef = useRef(false);
  const close = () => setLayout(null);
  useBackToClose(open, close, "reactions");

  function aim(index) {
    if (aimedRef.current === index) return;
    aimedRef.current = index;
    setAimed(index);
    if (index >= 0) haptics.selection("explore");
  }

  function pick(index) {
    const chosen = REACTIONS[index]?.key;
    close();
    if (chosen) onPick?.(chosen);
  }

  function cancelPress() {
    window.clearTimeout(pressRef.current?.timer);
    pressRef.current = null;
  }

  function openFan(point) {
    const button = buttonRef.current;
    if (!button || open) return;
    const box = (button.querySelector("[data-reaction-anchor]") || button).getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    const next = fanLayout({ x, y, width: window.innerWidth, height: window.innerHeight, count: REACTIONS.length, ...safeAreas() });
    aimedRef.current = -1;
    setAimed(-1);
    setLayout({ ...next, x, y });
    pressRef.current = point ? { ...point, timer: null, layout: next, x, y } : null;
    // A firm tick says the hold worked (follows the app's vibration setting).
    haptics.medium("explore");
  }

  // Once the emojis are open the finger chooses: the page may not scroll, the
  // tabs may not slide, and the lift is not a tap on Like. Only listeners
  // that are not passive may do that, so React's own cannot.
  useEffect(() => {
    const button = buttonRef.current;
    if (!button) return undefined;
    function hold(event) {
      if (!holdingRef.current) return;
      if (event.cancelable) event.preventDefault();
      event.stopPropagation();
    }
    button.addEventListener("touchmove", hold, { passive: false });
    button.addEventListener("touchend", hold, { passive: false });
    return () => {
      button.removeEventListener("touchmove", hold);
      button.removeEventListener("touchend", hold);
    };
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const release = acquireGestureLock("reactions");
    return () => release();
  }, [open]);

  useEffect(() => () => {
    cancelPress();
    window.clearTimeout(swallowTimerRef.current);
  }, []);

  function letGo(event, cancelled) {
    const press = pressRef.current;
    const wasHolding = holdingRef.current;
    cancelPress();
    if (!wasHolding) return;
    window.clearTimeout(swallowTimerRef.current);
    swallowTimerRef.current = window.setTimeout(() => { swallowRef.current = false; }, LIFT_CLICK_MS);
    // The touchend that follows this lift is still the hold's own.
    window.setTimeout(() => { if (!pressRef.current) holdingRef.current = false; }, 50);
    if (cancelled || !press?.layout) return;
    if (aimedRef.current >= 0) {
      pick(aimedRef.current);
      return;
    }
    // Lifted on the button: the emojis wait for a tap. Lifted anywhere else:
    // the person changed their mind.
    const away = Math.hypot(event.clientX - press.x, event.clientY - press.y);
    if (away > press.layout.radius * 0.38) close();
  }

  const bind = {
    ref: buttonRef,
    "aria-haspopup": "menu",
    "aria-expanded": open,
    onPointerDown(event) {
      event.stopPropagation();
      if (event.pointerType === "mouse" && event.button !== 0) return;
      swallowRef.current = false;
      holdingRef.current = false;
      cancelPress();
      const { pointerId, clientX: startX, clientY: startY, currentTarget } = event;
      const timer = window.setTimeout(() => {
        swallowRef.current = true;
        holdingRef.current = true;
        try { currentTarget.setPointerCapture(pointerId); } catch { /* The finger is already gone. */ }
        openFan({ pointerId, startX, startY });
      }, HOLD_MS);
      pressRef.current = { pointerId, startX, startY, timer };
    },
    onPointerMove(event) {
      const press = pressRef.current;
      if (!press || press.pointerId !== event.pointerId) return;
      if (press.layout) {
        aim(aimAt(press.layout, event.clientX - press.x, event.clientY - press.y));
        return;
      }
      if (Math.hypot(event.clientX - press.startX, event.clientY - press.startY) > MOVE_TOLERANCE_PX) cancelPress();
    },
    onPointerUp: (event) => letGo(event, false),
    onPointerCancel: (event) => letGo(event, true),
    // A right click (or a keyboard's menu key) opens them too. On Android the
    // hold itself sends this: the emojis are open already.
    onContextMenu(event) {
      event.preventDefault();
      event.stopPropagation();
      if (holdingRef.current || pressRef.current) return;
      openFan(null);
    },
    onClickCapture(event) {
      if (!swallowRef.current) return;
      swallowRef.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
  };

  const fan = open ? (
    <ReactionFan layout={layout} aimed={aimed} current={current} onAim={aim} onPick={pick} onClose={close} />
  ) : null;

  return { bind, fan, open };
}
