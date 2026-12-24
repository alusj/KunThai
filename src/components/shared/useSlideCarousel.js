import { useEffect, useRef, useState } from "react";

import { getDir } from "../../i18n/index.js";
import { clampSlide, nextSlide, SLIDE_INTERVAL_MS, slideAfterSwipe, slideTransform, touchAxis } from "./slideCarouselModel.js";

// A slide feels intentional, not instant. Long easing curve on release.
const SLIDE_TRANSITION = "transform 620ms cubic-bezier(0.22, 1, 0.36, 1)";

// Full-width slides that move on by themselves, follow the finger and wait
// while it (or the mouse) is on them. Spread `gestureProps` on the element the
// finger touches, put `viewportRef` on the box that clips the slides and
// `trackStyle` on the flex row inside it.
export function useSlideCarousel(slideCount) {
  const [index, setIndex] = useState(0);
  const [dragPx, setDragPx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [paused, setPaused] = useState(false);
  const [inView, setInView] = useState(true);
  const dragRef = useRef({ startX: 0, startY: 0, dx: 0, axis: "", active: false, moved: false });
  const viewportRef = useRef(null);

  const maxIndex = Math.max(0, slideCount - 1);
  const canSlide = maxIndex > 0;
  const activeIndex = clampSlide(index, maxIndex);
  const rtl = getDir() === "rtl";

  // Scrolled off the screen: the slides wait, so nothing is redrawn for
  // nobody and the reader comes back to the slide they left.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!canSlide || !viewport || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting));
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [canSlide]);

  useEffect(() => {
    if (!canSlide || paused || !inView) return undefined;
    const timer = window.setTimeout(() => setIndex(nextSlide(activeIndex, maxIndex)), SLIDE_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [activeIndex, canSlide, inView, maxIndex, paused]);

  // Keep the whole gesture here: stopping propagation prevents the app shell
  // from reading it as a page swipe to Explore / UrRide.
  function onTouchStart(event) {
    event.stopPropagation();
    if (!canSlide) return;
    const touch = event.touches[0];
    dragRef.current = { startX: touch.clientX, startY: touch.clientY, dx: 0, axis: "", active: true, moved: false };
    setPaused(true);
  }

  function onTouchMove(event) {
    const drag = dragRef.current;
    if (!drag.active) return;
    event.stopPropagation();
    const touch = event.touches[0];
    const dx = touch.clientX - drag.startX;
    if (!drag.axis) {
      drag.axis = touchAxis(dx, touch.clientY - drag.startY);
      if (drag.axis === "x") setDragging(true);
    }
    // Scrolling the page with a finger on the slides must not nudge them.
    if (drag.axis !== "x") return;
    drag.moved = true;
    drag.dx = dx;
    setDragPx(dx);
  }

  function onTouchEnd(event) {
    const drag = dragRef.current;
    if (!drag.active) return;
    event.stopPropagation();
    drag.active = false;
    setDragging(false);
    setDragPx(0);
    setPaused(false);
    if (drag.moved) setIndex(slideAfterSwipe({ index: activeIndex, dx: drag.dx, maxIndex, rtl }));
  }

  // The click that ends a swipe never opens what is under the finger.
  function onClickCapture(event) {
    if (!dragRef.current.moved) return;
    dragRef.current.moved = false;
    event.preventDefault();
    event.stopPropagation();
  }

  return {
    activeIndex,
    canSlide,
    goTo: (next) => setIndex(clampSlide(next, maxIndex)),
    viewportRef,
    gestureProps: {
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onTouchCancel: onTouchEnd,
      onClickCapture,
      onPointerEnter: (event) => { if (event.pointerType === "mouse") setPaused(true); },
      onPointerLeave: (event) => { if (event.pointerType === "mouse") setPaused(false); },
    },
    trackStyle: {
      transform: slideTransform({ index: activeIndex, dragPx, rtl }),
      transition: dragging ? "none" : SLIDE_TRANSITION,
      touchAction: "pan-y",
    },
  };
}
