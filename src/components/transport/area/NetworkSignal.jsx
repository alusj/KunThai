import { useEffect, useRef, useState } from "react";
import { useBackToClose } from "../../../Backend/hooks/useBrowserBack";
import { createPortal } from "react-dom";

import { useI18n } from "../../../i18n";
import { barsForLevel, isWorseLevel, subscribeToNetworkQuality } from "../../../Backend/services/networkQuality";
import "./networkSignal.css";

function formatResponse(ms) {
  if (ms == null) return "";
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

// The connection's strength on the map, as signal bars and one word. Tapping
// it says what the level means for the map and what helps. When the
// connection gets worse, the chip pulses once so the change is noticed.
export default function NetworkSignal({ className = "" }) {
  const { t } = useI18n();
  const [quality, setQuality] = useState({ level: "checking", responseMs: null });
  const [open, setOpen] = useState(false);
  const [alerting, setAlerting] = useState(false);
  useBackToClose(open, () => setOpen(false), "area-network-signal");
  const previousLevelRef = useRef("checking");
  const rootRef = useRef(null);
  const chipRef = useRef(null);
  const cardRef = useRef(null);
  // The card is drawn at page level, under the chip: inside the map it would
  // sit below the floating KAI button, which covered its corner.
  const [cardSpot, setCardSpot] = useState(null);

  useEffect(() => subscribeToNetworkQuality(setQuality), []);

  useEffect(() => {
    const previous = previousLevelRef.current;
    previousLevelRef.current = quality.level;
    if (!isWorseLevel(quality.level, previous)) return undefined;
    setAlerting(true);
    const timer = window.setTimeout(() => setAlerting(false), 1700);
    return () => window.clearTimeout(timer);
  }, [quality.level]);

  // The card closes when anything else on the screen is touched.
  useEffect(() => {
    if (!open) return undefined;
    const close = (event) => {
      if (rootRef.current?.contains(event.target) || cardRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", close, true);
    return () => document.removeEventListener("pointerdown", close, true);
  }, [open]);

  const { level, responseMs } = quality;
  const bars = barsForLevel(level);
  const label = t(`networkSignal.${level}.label`);
  const response = formatResponse(responseMs);

  const toggleCard = () => {
    if (open) {
      setOpen(false);
      return;
    }
    const rect = chipRef.current?.getBoundingClientRect();
    if (rect) setCardSpot({ top: rect.bottom + 8, right: Math.max(8, window.innerWidth - rect.right) });
    setOpen(true);
  };

  return (
    <div ref={rootRef} className={`kt-net relative ${className}`} data-level={level}>
      <button
        ref={chipRef}
        type="button"
        onClick={toggleCard}
        className="kt-net__chip kt-pressable inline-flex items-center gap-1.5 rounded-full bg-slate-950/90 px-3 py-2 text-[11px] font-black leading-4 text-white shadow-xl"
        data-alerting={alerting ? "true" : undefined}
        aria-expanded={open}
        aria-label={t("networkSignal.chipLabel", { level: label })}
      >
        <span className="kt-net__bars" aria-hidden="true">
          {[0, 1, 2, 3].map((index) => (
            <span key={index} className="kt-net__bar" data-on={index < bars ? "true" : "false"} style={{ "--kt-net-i": index }} />
          ))}
          {level === "offline" ? <span className="kt-net__cross" /> : null}
        </span>
        <span className="kt-net__label">{label}</span>
      </button>

      {open && cardSpot ? createPortal(
        <div
          ref={cardRef}
          role="status"
          data-level={level}
          className="kt-net kt-net__card fixed z-[1430] w-64 max-w-[calc(100vw-1rem)] rounded-2xl bg-slate-950 p-3.5 text-left text-white shadow-2xl"
          style={{ top: cardSpot.top, right: cardSpot.right }}
        >
          <p className="flex items-center gap-2 text-sm font-black">
            <span className="kt-net__dot" aria-hidden="true" />
            {t(`networkSignal.${level}.title`)}
          </p>
          <p className="mt-1.5 text-xs font-semibold leading-5 text-slate-300">{t(`networkSignal.${level}.body`)}</p>
          {response ? (
            <p className="mt-2 text-[11px] font-bold text-slate-400">{t("networkSignal.responseTime", { value: response })}</p>
          ) : null}
        </div>,
        document.body,
      ) : null}
    </div>
  );
}
