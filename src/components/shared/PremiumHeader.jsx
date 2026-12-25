import { createElement, useEffect, useRef, useState } from "react";
import { uiText as translateUi, useI18n as useUiLocale } from "../../i18n/index.js";
import "./feedbackMotion.css";

// Counts that rise in the first moments after a header is drawn are the
// screen catching up (cached counts, then the network), not something new
// arriving while the person watches, so they show without moving.
const BADGE_SETTLE_MS = 2500;
const BADGE_MOTION_MS = 950;

// The time a badge's count last went up while the header was on screen, for
// as long as its motion plays; otherwise 0.
function useBadgeArrival(count) {
  const shownAt = useRef(0);
  const previous = useRef(count);
  const [arrival, setArrival] = useState(0);

  useEffect(() => {
    shownAt.current = Date.now();
  }, []);

  useEffect(() => {
    const before = previous.current;
    previous.current = count;
    if (count <= before || Date.now() - shownAt.current < BADGE_SETTLE_MS) return undefined;
    const at = Date.now();
    setArrival(at);
    const timer = window.setTimeout(() => setArrival((current) => (current === at ? 0 : current)), BADGE_MOTION_MS);
    return () => window.clearTimeout(timer);
  }, [count]);

  return arrival;
}

const ACCENT = {
  sky: {
    soft: "border-sky-100 bg-sky-50 text-sky-700",
    solid: "border-sky-600 bg-sky-600 text-white shadow-sky-700/20",
    text: "text-sky-700",
  },
  emerald: {
    soft: "border-emerald-100 bg-emerald-50 text-emerald-700",
    solid: "border-emerald-600 bg-emerald-600 text-white shadow-emerald-700/20",
    text: "text-emerald-700",
  },
  slate: {
    soft: "border-slate-200 bg-slate-50 text-slate-800",
    solid: "border-slate-950 bg-slate-950 text-white shadow-slate-950/20",
    text: "text-slate-800",
  },
};

function getAccent(accent) {
  return ACCENT[accent] || ACCENT.slate;
}

export function PremiumHeaderButton({
  active = false,
  // "menu" and "bell" mark where toasts come from and go to (toastPath.js).
  // A button that rings is the bell.
  anchor = "",
  accent = "slate",
  badge = 0,
  // How the icon moves when its badge count goes up: "ring" swings a bell,
  // "nudge" gives any other icon one small hop.
  badgeMotion = "nudge",
  children,
  className = "",
  direction,
  disabled = false,
  icon,
  iconSize = 20,
  label,
  onClick,
  title,
  wide = false,
}) {
  useUiLocale();
  const Icon = icon;
  const tone = getAccent(accent);
  const badgeValue = Number(badge || 0);
  const arrival = useBadgeArrival(badgeValue);

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-direction={direction || undefined}
      data-kt-anchor={anchor || (badgeMotion === "ring" ? "bell" : undefined)}
      aria-label={label || title}
      title={title || label}
      className={`kt-premium-icon-button kt-pressable ${wide ? "kt-premium-icon-button-wide" : "kt-premium-icon-button-square"} ${
        active ? `kt-glass-tint ${tone.solid}` : "kt-glass text-slate-700 hover:text-slate-950"
      } ${className}`}
    >
      {Icon ? (
        <span key={`icon-${arrival}`} className={`kt-header-icon${arrival ? ` kt-header-icon--${badgeMotion}` : ""}`}>
          {createElement(Icon, { size: iconSize, strokeWidth: 2.25, absoluteStrokeWidth: true, "aria-hidden": true })}
        </span>
      ) : null}
      {children ? <span className="kt-premium-button-label truncate text-sm font-black">{children}</span> : null}
      {badgeValue > 0 ? (
        <span
          key={`badge-${arrival}`}
          className={`kt-premium-badge absolute grid place-items-center rounded-full bg-rose-600 font-black leading-none text-white ring-2 ring-white${arrival ? " kt-badge-pop" : ""}`}
        >
          {badgeValue > 99 ? "99+" : badgeValue > 9 ? "9+" : badgeValue}
        </span>
      ) : null}
    </button>
  );
}

export default function PremiumHeader({
  accent = "slate",
  centerIcon,
  className = "",
  // Six buttons (e.g. UrMall with the business button): smaller buttons and
  // gaps so they fit a 360 px phone without overlapping.
  crowded = false,
  eyebrow = "KUNTHAI",
  left,
  right,
  title,
}) {
  useUiLocale();
  const tone = getAccent(accent);
  const CenterIcon = centerIcon;

  return (
    <header className={`kt-premium-header ${crowded ? "kt-premium-header--crowded" : ""} sticky top-0 z-20 ${className}`}>
      <div className="kt-premium-header-grid grid w-full items-center">
        <div className="kt-premium-header-side kt-premium-header-left flex min-w-0 items-center no-scrollbar">{left}</div>

        <div className="kt-premium-header-title min-w-0 text-center leading-none">
          <p className={`kt-premium-eyebrow text-[10px] font-black uppercase ${tone.text}`}>{eyebrow}</p>
          <h1 className="mt-1 inline-flex min-w-0 items-center justify-center gap-1.5 truncate text-[15px] font-black text-slate-950">
            {CenterIcon ? createElement(CenterIcon, { size: 16, strokeWidth: 2.25, absoluteStrokeWidth: true }) : null}
            <span className="truncate">{translateUi(title)}</span>
          </h1>
        </div>

        <div className="kt-premium-header-side kt-premium-header-right flex min-w-0 items-center justify-end no-scrollbar">{right}</div>
      </div>
    </header>
  );
}
