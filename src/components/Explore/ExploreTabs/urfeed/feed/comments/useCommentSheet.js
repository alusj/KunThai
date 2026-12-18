import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { chooseSheetStop, partStopOffset } from "./commentSheetStops.js";

// The comments sheet's movement: it rises when opened, follows the finger on
// its header (and on the list when the list is at its top), settles at its
// part or full stop, and leaves downwards when closed.
//
// The sheet is always drawn at its full height and only ever moved with a
// transform, so dragging and settling never lay the page out again. At its
// part stop it sits lower, partly below the screen; the comment box (the
// "dock") is moved up by the same amount so it stays on the screen's bottom
// edge, and the list gets that much room at its end.
//
// Movement uses transitions, not keyframes: WebKit backdates keyframes that
// start while the page is busy, which made sheets jump in instead of rising.
//
// On a wide screen (640 px and up) the sheet is a panel: it slides in (Swip
// from the right) and is not dragged.

export const SHEET_CLOSE_MS = 280;
const EASE = "cubic-bezier(0.32, 0.72, 0, 1)";
const SETTLE = `transform 340ms ${EASE}`;
const LEAVE = `transform ${SHEET_CLOSE_MS}ms ${EASE}`;
const DRAG_START_PX = 6;
const OFFSCREEN_GAP = 24;

function prefersStill() {
  return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
}

function isWideScreen() {
  return Boolean(window.matchMedia?.("(min-width: 640px)")?.matches);
}

// Finger speed in px/ms over the last ~100 ms (positive = down).
function releaseVelocity(samples) {
  const last = samples[samples.length - 1];
  if (!last) return 0;
  const first = samples.find((sample) => last.t - sample.t <= 100) || last;
  const elapsed = last.t - first.t;
  return elapsed > 0 ? (last.y - first.y) / elapsed : 0;
}

export default function useCommentSheet({ visible, closing, partFraction = 0, sideways = false, listRef, onRequestClose }) {
  const sheetRef = useRef(null);
  const dockRef = useRef(null);
  const [wide, setWide] = useState(isWideScreen);
  const [stop, setStop] = useState(partFraction ? "part" : "full");
  const [restOffset, setRestOffset] = useState(0);
  // Live values the gesture handlers read without re-rendering.
  const live = useRef({ y: 0, offset: 0, height: 0, stop: "full", wide: false, drag: null, dragged: false });
  const closeRef = useRef(onRequestClose);
  useEffect(() => {
    closeRef.current = onRequestClose;
  });
  const opening = Boolean(visible && !closing);

  function place(y, transition) {
    const sheet = sheetRef.current;
    const dock = dockRef.current;
    if (!sheet) return;
    const { offset } = live.current;
    live.current.y = y;
    const move = prefersStill() ? "none" : transition || "none";
    sheet.style.transition = move;
    if (dock) dock.style.transition = move;
    if (live.current.wide) {
      sheet.style.transform = sideways ? `translate3d(${y}px, 0, 0)` : `translate3d(0, ${y}px, 0)`;
      if (dock) dock.style.transform = "";
      return;
    }
    sheet.style.transform = `translate3d(0, ${y}px, 0)`;
    // The dock rides up by as much as the sheet is lowered, down to its part
    // stop; below that it leaves with the sheet.
    if (dock) dock.style.transform = `translate3d(0, ${-Math.min(Math.max(y, 0), offset)}px, 0)`;
  }

  function hiddenPosition() {
    const sheet = sheetRef.current;
    if (!sheet) return 0;
    if (live.current.wide && sideways) return sheet.offsetWidth + OFFSCREEN_GAP;
    return sheet.offsetHeight + OFFSCREEN_GAP;
  }

  function settleAt(nextStop) {
    const y = nextStop === "part" ? live.current.offset : 0;
    live.current.stop = nextStop;
    setStop(nextStop);
    setRestOffset(nextStop === "part" ? live.current.offset : 0);
    place(y, SETTLE);
  }

  // Opening: measure, start below the screen (before the first paint), then
  // rise to the first stop.
  useLayoutEffect(() => {
    if (!opening) return undefined;
    const sheet = sheetRef.current;
    if (!sheet) return undefined;
    const nowWide = isWideScreen();
    const height = sheet.offsetHeight;
    const offset = nowWide ? 0 : partStopOffset({ sheetHeight: height, viewHeight: window.innerHeight, fraction: partFraction });
    const firstStop = offset ? "part" : "full";
    live.current = { ...live.current, height, offset, stop: firstStop, wide: nowWide, drag: null };
    setWide(nowWide);
    setStop(firstStop);
    setRestOffset(offset);
    place(hiddenPosition(), null);
    // Reading the box makes the browser take the hidden position as the start,
    // so the rise begins in this very frame (no waiting on frame callbacks,
    // which a busy or hidden page delays).
    sheet.getBoundingClientRect();
    place(firstStop === "part" ? offset : 0, SETTLE);
    return undefined;
    // Runs once per opening; place() reads the latest refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opening]);

  // Closing: leave downwards (or sideways) from wherever the sheet is.
  useEffect(() => {
    if (!closing) return;
    live.current.drag = null;
    place(hiddenPosition(), LEAVE);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closing]);

  // The keyboard and turning the phone change the height: measure again and
  // keep the sheet at its stop.
  useEffect(() => {
    if (!visible) return undefined;
    let frame = 0;
    function remeasure() {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        const sheet = sheetRef.current;
        if (!sheet || live.current.drag || closing) return;
        const nowWide = isWideScreen();
        setWide(nowWide);
        const height = sheet.offsetHeight;
        const offset = nowWide ? 0 : partStopOffset({ sheetHeight: height, viewHeight: window.innerHeight, fraction: partFraction });
        const nextStop = live.current.stop === "part" && offset ? "part" : "full";
        live.current = { ...live.current, height, offset, stop: nextStop, wide: nowWide };
        setStop(nextStop);
        setRestOffset(nextStop === "part" ? offset : 0);
        place(nextStop === "part" ? offset : 0, null);
      });
    }
    window.addEventListener("resize", remeasure);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", remeasure);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, closing, partFraction]);

  function beginDrag(clientY) {
    live.current.drag = { startY: clientY, base: live.current.y, active: false, samples: [] };
  }

  // Returns true once the movement has become a drag of the sheet.
  function moveDrag(clientY, { allowUp = true } = {}) {
    const drag = live.current.drag;
    if (!drag) return false;
    const dy = clientY - drag.startY;
    if (!drag.active) {
      if (Math.abs(dy) < DRAG_START_PX) return false;
      drag.active = true;
      // The sheet follows from the threshold on: no jump, no travel lost.
      drag.startY += Math.sign(dy) * DRAG_START_PX;
    }
    const raw = drag.base + (clientY - drag.startY);
    const y = Math.max(allowUp ? 0 : drag.base, raw);
    drag.samples.push({ t: performance.now(), y });
    if (drag.samples.length > 12) drag.samples.shift();
    place(y, null);
    return true;
  }

  function endDrag() {
    const drag = live.current.drag;
    live.current.drag = null;
    if (!drag?.active) return false;
    live.current.dragged = true;
    window.setTimeout(() => {
      live.current.dragged = false;
    }, 0);
    const { y, offset, height } = live.current;
    const next = chooseSheetStop({ y, velocity: releaseVelocity(drag.samples), rest: offset, height });
    if (next === "close") {
      closeRef.current?.();
    } else {
      settleAt(next);
    }
    return true;
  }

  // The header (grabber, title and buttons) drags the sheet up and down.
  const headProps = wide
    ? {}
    : {
        onPointerDown(event) {
          if (closing || (event.pointerType === "mouse" && event.button !== 0)) return;
          beginDrag(event.clientY);
        },
        onPointerMove(event) {
          const drag = live.current.drag;
          const wasActive = drag?.active;
          if (moveDrag(event.clientY) && !wasActive) {
            try {
              event.currentTarget.setPointerCapture?.(event.pointerId);
            } catch {
              // The pointer is already gone; the drag still ends on pointerup.
            }
          }
        },
        onPointerUp: endDrag,
        onPointerCancel: endDrag,
        // A drag that started on a button is not also a tap on it.
        onClickCapture(event) {
          if (live.current.dragged) {
            event.preventDefault();
            event.stopPropagation();
          }
        },
      };

  // Pulling the list down while it is at its top drags the sheet instead of
  // stretching the list. Touch listeners, not passive, so the list does not
  // scroll or bounce at the same time.
  useEffect(() => {
    const list = listRef?.current;
    if (!visible || wide || !list) return undefined;
    let startTop = 0;
    function onTouchStart(event) {
      if (closing || event.touches.length !== 1) return;
      startTop = list.scrollTop;
      beginDrag(event.touches[0].clientY);
    }
    function onTouchMove(event) {
      const drag = live.current.drag;
      if (!drag) return;
      const touch = event.touches[0];
      if (!drag.active) {
        const pullingDown = touch.clientY - drag.startY > 0;
        if (startTop > 0 || list.scrollTop > 0 || !pullingDown) {
          if (Math.abs(touch.clientY - drag.startY) >= DRAG_START_PX) live.current.drag = null;
          return;
        }
      }
      // At the top and pulling down: the list has nowhere to scroll, so the
      // movement is the sheet's from its first pixel (a touch the browser has
      // already started to bounce can no longer be taken over).
      event.preventDefault();
      moveDrag(touch.clientY, { allowUp: false });
    }
    function onTouchEnd() {
      endDrag();
    }
    list.addEventListener("touchstart", onTouchStart, { passive: true });
    list.addEventListener("touchmove", onTouchMove, { passive: false });
    list.addEventListener("touchend", onTouchEnd);
    list.addEventListener("touchcancel", onTouchEnd);
    return () => {
      list.removeEventListener("touchstart", onTouchStart);
      list.removeEventListener("touchmove", onTouchMove);
      list.removeEventListener("touchend", onTouchEnd);
      list.removeEventListener("touchcancel", onTouchEnd);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, wide, closing, listRef]);

  // Typing a comment needs the whole sheet: a part-height sheet opens fully
  // as soon as a field in it is focused (typingLayers.js then fills the
  // screen).
  function onFocusCapture(event) {
    if (wide || live.current.stop !== "part") return;
    if (event.target?.matches?.("textarea, input, [contenteditable='true'], [contenteditable='']")) {
      settleAt("full");
    }
  }

  return { sheetRef, dockRef, headProps, onFocusCapture, stop, restOffset, wide };
}
