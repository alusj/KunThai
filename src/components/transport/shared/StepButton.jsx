import { createElement } from "react";
import { LoaderCircle } from "lucide-react";

import { haptics } from "../../../Backend/services/feedbackService";

const TONES = {
  primary: "bg-emerald-600 text-white hover:bg-emerald-700",
  parcel: "bg-amber-500 text-slate-950 hover:bg-amber-400",
  later: "bg-indigo-600 text-white hover:bg-indigo-700",
  stop: "bg-red-600 text-white hover:bg-red-700",
  danger: "border border-red-100 bg-red-50 text-red-700",
  quiet: "border border-gray-200 bg-white text-gray-700",
  // Something is still missing: tapping says what.
  waiting: "bg-gray-200 text-gray-600",
};

// A button that moves a trip on (Accept, I have arrived, Item collected…).
// The tap is answered at once: a tick under the finger, a spinner, and words
// saying what is being done, until the server has answered. While it works it
// keeps its colour (never greyed out, so it doesn't look dead) and can't be
// tapped twice.
export default function StepButton({
  label,
  busyLabel = "",
  busy = false,
  disabled = false,
  icon = null,
  tone = "primary",
  className = "h-11",
  // A label with a person's name in it takes a second line instead of being cut.
  wrap = false,
  onClick,
  ...props
}) {
  return (
    <button
      type="button"
      {...props}
      onClick={(event) => {
        if (busy || disabled) return;
        haptics.medium("transport");
        onClick?.(event);
      }}
      disabled={disabled && !busy}
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      data-step-busy={busy || undefined}
      className={`kt-step-button kt-pressable flex w-full items-center justify-center gap-2 overflow-hidden rounded-2xl px-4 text-sm font-black ${
        disabled && !busy ? "bg-gray-200 text-gray-500" : TONES[tone] || TONES.primary
      } ${className}`}
    >
      {busy ? (
        <LoaderCircle size={18} className="shrink-0 animate-spin" aria-hidden="true" />
      ) : icon ? createElement(icon, { size: 17, className: "shrink-0", "aria-hidden": true }) : null}
      <span className={`min-w-0 ${wrap ? "break-words py-2 text-start leading-5" : "truncate"}`} aria-live="polite">{busy ? busyLabel || label : label}</span>
    </button>
  );
}
