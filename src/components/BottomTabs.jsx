// web/src/components/BottomTabs.jsx

import { createElement, useEffect, useRef, useState } from "react";
import { Compass, ShoppingBag, Truck } from "lucide-react";

import { useI18n } from "../i18n";
import { uiText as translateUi } from "../i18n/index.js";
import { hasSlidingTabs } from "../Backend/services/glassPress";

const tabs = [
  { id: "explore", label: "Explore", icon: Compass },
  { id: "marketplace", label: "UrMall", icon: ShoppingBag },
  { id: "transport", label: "UrRide", icon: Truck },
];

// Scroll-hide tuning. These MATCH the Explore header's useScrollHidden config so
// the header and the bottom tabs hide/show at the same scroll positions instead
// of each toggling on its own threshold (which read as flicker). Direction is
// anchored and only a sustained move past hide/show distance toggles, with a
// cooldown — so momentum, a small bounce at the end of a scroll, or content
// loading in can't oscillate the chrome.
const HIDE_DISTANCE = 72;
const SHOW_DISTANCE = 52;
const MIN_SCROLL_Y = 96;
const TOGGLE_COOLDOWN_MS = 280;

// Where the highlight sits for a tab: one tab width plus the 0.25rem gap each.
const dropPosition = (index) => `calc(${index} * (100% + 0.25rem))`;

// Keep the preview local to the bar. Loading a whole dashboard on every
// crossing would compete with the finger for the phone's next frame.
function useTabSlide(dropRef, activeIndex, isRtl, hidden, setPage) {
  const dragRef = useRef(null);
  const consumeClick = useRef(false);

  function start(event) {
    if (!event.isPrimary || event.button !== 0 || hidden || !hasSlidingTabs()) return;
    consumeClick.current = false;
    const button = event.target.closest("button");
    if (!button) return;
    const bar = event.currentTarget;
    const buttons = Array.from(bar.querySelectorAll("button"));
    if (isRtl) buttons.reverse();
    const first = buttons[0].getBoundingClientRect();
    const last = buttons.at(-1).getBoundingClientRect();
    const step = (last.left - first.left) / (buttons.length - 1);
    if (step <= 0) return;
    button.setPointerCapture(event.pointerId);
    // Start on contact, before loading the destination. CSS retargets the
    // same indicator from its current position even on very fast reversals.
    dropRef.current.style.setProperty("--kt-slide-position", dropPosition(buttons.indexOf(button)));
    dragRef.current = {
      bar, buttons, step, id: event.pointerId, start: event.clientX,
      origin: first.left + first.width / 2, top: first.top, bottom: first.bottom,
    };
  }

  function move(event) {
    const drag = dragRef.current;
    if (!drag || drag.id !== event.pointerId) return;
    if (!drag.preview && Math.abs(event.clientX - drag.start) < 5) return;
    const drop = dropRef.current;
    if (!drag.preview) {
      drag.bar.dataset.glassDrag = "";
      consumeClick.current = true;
    }
    const position = Math.max(0, Math.min(tabs.length - 1, (event.clientX - drag.origin) / drag.step));
    const preview = drag.buttons[Math.round(position)];
    if (preview !== drag.preview) {
      drag.preview?.removeAttribute("data-glass-preview");
      preview.dataset.glassPreview = "";
      drag.preview = preview;
    }
    drop.style.setProperty("--kt-slide-position", dropPosition(position));
  }

  function finish(event, cancelled) {
    const drag = dragRef.current;
    if (!drag || drag.id !== event.pointerId) return;
    dragRef.current = null;
    const drop = dropRef.current;
    // A tap's click follows pointerup. Keep the preview through the click
    // so the committed position takes over without a frame sliding back.
    const clearPreview = () => {
      if (!dragRef.current) drop.style.removeProperty("--kt-slide-position");
    };
    if (cancelled || hidden) clearPreview();
    else requestAnimationFrame(clearPreview);
    if (!drag.preview) return;
    const outside = event.clientY < drag.top - 24 || event.clientY > drag.bottom + 24;
    const destination = cancelled || outside || hidden ? activeIndex : drag.buttons.indexOf(drag.preview);
    delete drag.preview.dataset.glassPreview;
    delete drag.bar.dataset.glassDrag;
    if (destination !== activeIndex) setPage(tabs[isRtl ? tabs.length - 1 - destination : destination].id);
  }

  return {
    onPointerDown: start,
    onPointerMove: move,
    onPointerUp: event => finish(event, false),
    onPointerCancel: event => finish(event, true),
    onLostPointerCapture: event => finish(event, true),
    onClickCapture(event) {
      // Pointer capture sends a synthetic click to the start button on release.
      if (consumeClick.current && event.detail > 0) {
        event.preventDefault();
        event.stopPropagation();
      }
      consumeClick.current = false;
    },
  };
}

// Outside BottomTabs on purpose: defined inside it, every refresh of the bar (a
// badge, an account loading) threw the three buttons away and made new ones, and
// iOS drops a tap anywhere on the screen when something new appears during it.
function TabButton({ id, label, icon, active, badge, onSelect }) {
  const count = Number(badge || 0);
  return (
    <button
      type="button"
      onClick={() => onSelect(id)}
      aria-current={active ? "page" : undefined}
      className="kt-glass-tab kt-pressable flex min-h-[48px] w-full select-none flex-col items-center justify-center gap-0.5 rounded-[26px] px-1.5 py-1.5 text-[11px] font-black"
    >
      <span className="relative grid h-7 w-7 place-items-center">
        {createElement(icon, { size: 20, strokeWidth: active ? 2.5 : 2.1, absoluteStrokeWidth: true })}
        {count > 0 ? (
          <span className="absolute -right-3 -top-1.5 grid min-h-5 min-w-5 place-items-center rounded-full bg-rose-600 px-1 text-[9px] font-black leading-none text-white ring-2 ring-white">
            {count > 9 ? "9+" : count}
          </span>
        ) : null}
      </span>
      <span className="leading-tight">{translateUi(label)}</span>
    </button>
  );
}

export default function BottomTabs({ badges = {}, forceHidden = false, page, setPage }) {
  const { t, isRtl } = useI18n();
  const [scrollHidden, setScrollHidden] = useState(false);
  // A full-screen view (Swip, a sub-screen) hides the bar by sliding it away;
  // it stays mounted so it slides back instead of popping in.
  const hidden = forceHidden || scrollHidden;
  const hiddenRef = useRef(false);
  const scrollStateRef = useRef(new WeakMap());
  const lastToggleAtRef = useRef(0);
  const frameRef = useRef(null);
  // The grid follows document direction. The highlight moves from the left.
  const tabIndex = Math.max(0, tabs.findIndex((tab) => tab.id === page));
  const activeIndex = isRtl ? tabs.length - 1 - tabIndex : tabIndex;
  const dropRef = useRef(null);
  const glassDrag = useTabSlide(dropRef, activeIndex, isRtl, hidden, setPage);

  useEffect(() => {
    function commitHidden(nextHidden, target, y) {
      if (hiddenRef.current === nextHidden) return;
      hiddenRef.current = nextHidden;
      lastToggleAtRef.current = performance.now();
      scrollStateRef.current.set(target, { lastY: y, dir: "idle", dirStartY: y });
      setScrollHidden(nextHidden);
    }

    function evaluate(scrollTarget) {
      const y = Math.max(0, Number(scrollTarget.scrollTop || window.scrollY || 0));
      const state = scrollStateRef.current.get(scrollTarget) || { lastY: y, dir: "idle", dirStartY: y };
      const delta = y - state.lastY;

      // Near the very top the chrome is always visible.
      if (y < MIN_SCROLL_Y) {
        if (hiddenRef.current) commitHidden(false, scrollTarget, y);
        else scrollStateRef.current.set(scrollTarget, { lastY: y, dir: "idle", dirStartY: y });
        return;
      }
      // Ignore sub-pixel jitter.
      if (Math.abs(delta) < 1) return;

      const nextDir = delta > 0 ? "down" : "up";
      const dirStartY = state.dir !== nextDir ? state.lastY : state.dirStartY;
      const directionDistance = Math.abs(y - dirStartY);
      const canToggle = performance.now() - lastToggleAtRef.current >= TOGGLE_COOLDOWN_MS;

      if (canToggle && !hiddenRef.current && nextDir === "down" && directionDistance >= HIDE_DISTANCE) {
        commitHidden(true, scrollTarget, y);
        return;
      }
      if (canToggle && hiddenRef.current && nextDir === "up" && directionDistance >= SHOW_DISTANCE) {
        commitHidden(false, scrollTarget, y);
        return;
      }
      scrollStateRef.current.set(scrollTarget, { lastY: y, dir: nextDir, dirStartY });
    }

    const onScroll = (event) => {
      const target = event.target === document ? document.scrollingElement : event.target;
      const scrollTarget = target instanceof Element ? target : document.scrollingElement;
      if (!scrollTarget || frameRef.current) return;
      frameRef.current = window.requestAnimationFrame(() => {
        frameRef.current = null;
        evaluate(scrollTarget);
      });
    };

    // Most KunThai screens scroll inside a bounded panel rather than `window`.
    // Scroll does not bubble, so capture it at document level to keep the main
    // navigation behaviour consistent across all three services.
    document.addEventListener("scroll", onScroll, { passive: true, capture: true });
    return () => {
      document.removeEventListener("scroll", onScroll, true);
      if (frameRef.current) {
        window.cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    // A page switch resets to visible and clears the per-target scroll memory so
    // the new page starts from a clean anchor. So does a full-screen view that
    // opens or closes: how far it was scrolled says nothing about the page
    // under it, whose bar stayed away when someone came back.
    hiddenRef.current = false;
    scrollStateRef.current = new WeakMap();
    lastToggleAtRef.current = performance.now();
    setScrollHidden(false);
  }, [forceHidden, page]);

  return (
    <nav
      className="fixed inset-x-6 bg-transparent transition-[transform,opacity,visibility] duration-300 sm:inset-x-10"
      style={{
        zIndex: 50,
        bottom: "max(0.75rem, var(--kt-safe-area-bottom))",
        opacity: hidden ? 0 : 1,
        pointerEvents: hidden ? "none" : "auto",
        transform: hidden
          ? "translate3d(0, calc(100% + var(--kt-safe-area-bottom) + 2rem), 0)"
          : "translate3d(0, 0, 0)",
        visibility: hidden ? "hidden" : "visible",
      }}
      aria-hidden={hidden}
      aria-label={t("nav.mainNavigation")}
    >
      <div className="kt-glass-bar relative mx-auto grid max-w-md grid-cols-3 gap-1 rounded-[30px] p-1"
        data-suppress-app-swipe={hasSlidingTabs() ? "" : undefined}
        {...glassDrag}
      >
        {/* The highlight moves with a transform, which the compositor animates
            on its own: animating `left` ran on the main thread, so a jump from
            UrRide to Explore froze half-way (over UrMall) while Explore drew
            its first frame. Each step is one tab width plus the 0.25rem gap. */}
        <span
          ref={dropRef}
          className="kt-glass-drop pointer-events-none absolute bottom-1 left-1 top-1 z-0 rounded-[26px] will-change-transform"
          style={{
            width: "calc((100% - 1rem) / 3)",
            transform: `translate3d(var(--kt-slide-position, ${dropPosition(activeIndex)}), 0, 0)`,
          }}
          aria-hidden="true"
        />
        {tabs.map((tab) => (
          <div key={tab.id} className="relative z-10 min-w-0">
            <TabButton {...tab} active={page === tab.id} badge={badges[tab.id]} onSelect={setPage} />
          </div>
        ))}
      </div>
    </nav>
  );
}
