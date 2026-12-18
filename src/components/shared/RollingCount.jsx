import { useEffect, useState } from "react";
import "./feedbackMotion.css";

const ROLL_MS = 260;

// A count that rolls to its new value: up from below when it grows, down from
// above when it shrinks. The first value is drawn still.
export default function RollingCount({ value, className = "" }) {
  const [shown, setShown] = useState({ current: value, previous: null, rise: true, step: 0 });

  // A new value: keep the old one on screen just long enough to roll it away.
  if (shown.current !== value) {
    setShown({
      current: value,
      previous: shown.current,
      rise: Number(value) >= Number(shown.current),
      step: shown.step + 1,
    });
  }

  const rolling = shown.previous !== null;
  const { step } = shown;
  useEffect(() => {
    if (!rolling) return undefined;
    const timer = window.setTimeout(() => {
      setShown((current) => (current.step === step ? { ...current, previous: null } : current));
    }, ROLL_MS);
    return () => window.clearTimeout(timer);
  }, [rolling, step]);

  return (
    <span className={`kt-roll ${className}`}>
      {rolling ? (
        <span key={`out-${step}`} className={shown.rise ? "kt-roll__out-up" : "kt-roll__out-down"} aria-hidden="true">
          {shown.previous}
        </span>
      ) : null}
      <span key={`in-${step}`} className={rolling ? (shown.rise ? "kt-roll__in-up" : "kt-roll__in-down") : undefined}>
        {shown.current}
      </span>
    </span>
  );
}
