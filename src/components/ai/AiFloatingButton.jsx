import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Sparkles } from "lucide-react";

import { useI18n } from "../../i18n";
import { useAiAvailability } from "../../Backend/hooks/useAiTask";
import { aiSurfaceLabel, openAiChat, useAiSurface } from "../../Backend/services/ai/aiSurfaceService";
import { useAiAssistantHidden } from "../../Backend/services/ai/aiScreenContext";
import { useKaiWaiting } from "../../Backend/services/ai/kaiWaitingSignal";
import { t as i18nText } from "../../i18n/index";
import "./kaiTheme.css";

// KAI — the one floating entry point to the assistant, on every screen.
//
// Mounted once in App.jsx, above full-screen flows (registration, Area View,
// message threads) and below dialogs. It knows the section and role the person
// is in, and the chat reads the screen on top when a message is sent. A screen
// can hide it (Explore messages) with useHideAiAssistant().
//
// It can be dragged anywhere along either side, snaps to the nearest edge and
// remembers where it was left, so it never permanently covers a map control or
// a form button.
//
// A forest coin with a thin gold ring, carrying KAI's sparkle and "KAI" tag.
// When a guided booking, order, quote, post or form filling is left open, a
// gold arc draws around it: what the person started is waiting where they
// left it.

const STORAGE_KEY = "kunthai.kaiButtonPosition";
const SIZE = 56;
const RING = 6; // the waiting arc sits this far outside the coin
const EDGE = 12;
const MIN_BOTTOM = 16;
const TAP_SLOP = 6;
const DEFAULT_POSITION = { side: "right", bottom: 96 };

function readPosition() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "null");
    if (saved && (saved.side === "left" || saved.side === "right") && Number.isFinite(saved.bottom)) return saved;
  } catch {
    // Storage can be unavailable; the default position is used.
  }
  return DEFAULT_POSITION;
}

function savePosition(position) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(position));
  } catch {
    // Remembering the position is a convenience only.
  }
}

function clampBottom(bottom) {
  const max = Math.max(MIN_BOTTOM, (window.innerHeight || 700) - SIZE - 96);
  return Math.min(max, Math.max(MIN_BOTTOM, Math.round(bottom)));
}

export default function AiFloatingButton() {
  const { t } = useI18n();
  const { available, checked } = useAiAvailability();
  const hidden = useAiAssistantHidden();
  const context = useAiSurface();
  const waiting = useKaiWaiting();
  const reduceMotion = useReducedMotion();
  const [position, setPosition] = useState(() => (typeof window === "undefined" ? DEFAULT_POSITION : readPosition()));
  const [drag, setDrag] = useState(null); // { x, y } while dragging
  const dragRef = useRef(null);

  // Keep the saved spot on screen when the window size changes (rotation).
  useEffect(() => {
    function onResize() {
      setPosition((current) => ({ ...current, bottom: clampBottom(current.bottom) }));
    }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  if (hidden || !checked || !available) return null;

  function open() {
    openAiChat({ surface: context.surface, role: context.role, screen: context.screen });
  }

  function onPointerDown(event) {
    if (event.button !== undefined && event.button !== 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
      moved: false,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function onPointerMove(event) {
    const state = dragRef.current;
    if (!state || state.pointerId !== event.pointerId) return;
    if (!state.moved && Math.hypot(event.clientX - state.startX, event.clientY - state.startY) < TAP_SLOP) return;
    state.moved = true;
    setDrag({
      x: Math.min(window.innerWidth - SIZE, Math.max(0, event.clientX - state.offsetX)),
      y: Math.min(window.innerHeight - SIZE, Math.max(0, event.clientY - state.offsetY)),
    });
  }

  function onPointerUp(event) {
    const state = dragRef.current;
    dragRef.current = null;
    if (!state || state.pointerId !== event.pointerId) return;
    if (!state.moved) {
      setDrag(null);
      open();
      return;
    }
    const x = event.clientX - state.offsetX + SIZE / 2;
    const top = event.clientY - state.offsetY;
    const next = {
      side: x < window.innerWidth / 2 ? "left" : "right",
      bottom: clampBottom(window.innerHeight - top - SIZE),
    };
    setDrag(null);
    setPosition(next);
    savePosition(next);
  }

  const section = aiSurfaceLabel(context.surface);
  const label = t(waiting ? "ai.fab.resume" : "ai.fab.label", { section });

  const style = drag
    ? { left: drag.x, top: drag.y, width: SIZE, height: SIZE }
    : {
        [position.side]: `calc(${EDGE}px + env(safe-area-inset-${position.side}))`,
        bottom: `calc(${position.bottom}px + env(safe-area-inset-bottom))`,
        width: SIZE,
        height: SIZE,
      };

  return (
    <motion.button
      type="button"
      initial={{ scale: 0.6, opacity: 0 }}
      animate={{ scale: drag ? 1.08 : 1, opacity: 1 }}
      transition={{ type: "spring", stiffness: 420, damping: 26 }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        dragRef.current = null;
        setDrag(null);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          open();
        }
      }}
      data-gesture-lock="true"
      data-direction="kai-assistant"
      aria-label={label}
      title={label}
      data-kai-waiting={waiting ? "true" : undefined}
      className={`kai-coin fixed z-[1420] grid touch-none select-none place-items-center rounded-full text-white ${
        drag ? "cursor-grabbing" : "cursor-pointer transition-[left,right,bottom] duration-200"
      }`}
      style={style}
    >
      {waiting ? (
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute -rotate-90"
          style={{ inset: -RING, width: SIZE + RING * 2, height: SIZE + RING * 2 }}
          viewBox="0 0 68 68"
          overflow="visible"
        >
          <motion.circle
            cx="34"
            cy="34"
            r="32"
            fill="none"
            stroke="var(--kai-gold)"
            strokeWidth="2.5"
            strokeLinecap="round"
            initial={{ pathLength: reduceMotion ? 0.75 : 0 }}
            animate={{ pathLength: 0.75 }}
            transition={{ duration: 0.7, ease: [0.32, 0.72, 0, 1] }}
          />
          <motion.circle
            cx="34"
            cy="2"
            r="3.5"
            fill="var(--kai-gold)"
            initial={{ opacity: reduceMotion ? 1 : 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: reduceMotion ? 0 : 0.6, duration: 0.2 }}
          />
        </svg>
      ) : null}
      <Sparkles size={22} />
      <span className="pointer-events-none absolute -bottom-1 rounded-full bg-[#fff] px-1.5 text-[9px] font-black leading-4 text-[#0b3b31] shadow">
        {i18nText("ui.literals.keb25056a8f48")}
      </span>
    </motion.button>
  );
}
