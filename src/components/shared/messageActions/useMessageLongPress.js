import { useEffect, useRef, useState } from "react";

import { haptics } from "../../../Backend/services/feedbackService";

const HOLD_MS = 450;
// A finger that drifts further than this is scrolling, not holding.
const MOVE_TOLERANCE_PX = 10;
// The click that ends a hold arrives right after the lift, or not at all.
const LIFT_CLICK_MS = 400;

// Tap-and-hold on a chat bubble or photo. Returns props to spread on it; the
// callback gets the element and the point pressed ({ x, y }) once the hold
// completes. A second finger (a pinch) cancels the hold. A right click
// (desktop) opens it too. The click that ends a hold is swallowed, so holding
// a photo or a voice note's play button does not also open or play it.
// cancel() drops a hold that is building up (a photo viewer calls it once the
// finger starts dragging the photo).
export function useMessageLongPress(onLongPress, { disabled = false } = {}) {
  const [pressing, setPressing] = useState(false);
  const timerRef = useRef(null);
  const startRef = useRef(null);
  const firedRef = useRef(false);
  const fingersRef = useRef(new Set());
  const liftTimerRef = useRef(null);
  const callbackRef = useRef(onLongPress);
  callbackRef.current = onLongPress;

  function clear() {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    startRef.current = null;
    setPressing(false);
  }

  useEffect(() => () => {
    clear();
    window.clearTimeout(liftTimerRef.current);
  }, []);

  function fire(element, point) {
    if (firedRef.current) return;
    firedRef.current = true;
    clear();
    // A firm tick says the hold worked (follows the app's vibration setting).
    haptics.medium("messages");
    callbackRef.current?.(element, point);
  }

  function lift(event) {
    fingersRef.current.delete(event.pointerId);
    // A photo viewer would read the lift that ends a hold as a tap (and close
    // or zoom): mark it so combineHandlers hands the viewer a cancel instead.
    if (firedRef.current && event?.nativeEvent) event.nativeEvent.ktLongPressLift = true;
    // Only the click that follows this lift belongs to the hold. Often there
    // is none; then the first tap on the menu must not be swallowed.
    if (firedRef.current) {
      window.clearTimeout(liftTimerRef.current);
      liftTimerRef.current = window.setTimeout(() => { firedRef.current = false; }, LIFT_CLICK_MS);
    }
    clear();
  }

  if (disabled) return { pressing: false, handlers: {}, cancel: () => {} };

  return {
    pressing,
    cancel: clear,
    handlers: {
      onPointerDown(event) {
        if (event.pointerType === "mouse" && event.button !== 0) return;
        // A press on the (portaled) menu reaches here through React: not a hold.
        if (!event.currentTarget.contains(event.target)) return;
        firedRef.current = false;
        fingersRef.current.add(event.pointerId);
        if (fingersRef.current.size > 1) {
          clear();
          return;
        }
        const element = event.currentTarget;
        const point = { x: event.clientX, y: event.clientY };
        startRef.current = point;
        setPressing(true);
        if (timerRef.current) window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => fire(element, point), HOLD_MS);
      },
      onPointerMove(event) {
        const start = startRef.current;
        if (!start) return;
        // A voice note being slid is not being held, however slowly.
        if (event.nativeEvent?.ktVoiceSlide || Math.abs(event.clientX - start.x) > MOVE_TOLERANCE_PX || Math.abs(event.clientY - start.y) > MOVE_TOLERANCE_PX) clear();
      },
      onPointerUp: lift,
      onPointerCancel: lift,
      onPointerLeave: lift,
      onContextMenu(event) {
        if (!event.currentTarget.contains(event.target)) return;
        event.preventDefault();
        fire(event.currentTarget, { x: event.clientX, y: event.clientY });
      },
      onClickCapture(event) {
        if (!firedRef.current) return;
        // The menu is portaled out of the bubble but React still sends its
        // clicks through here: only a click on the held element itself is
        // the hold's own.
        if (!event.currentTarget.contains(event.target)) return;
        firedRef.current = false;
        event.preventDefault();
        event.stopPropagation();
      },
    },
  };
}
