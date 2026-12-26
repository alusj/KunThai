import { FiCheck, FiLock } from "react-icons/fi";

import { t, useI18n } from "../../../i18n";
import { stageStates } from "./tripStages";

// The trip's stages on one line. It moves the moment a button is tapped
// (`pending`), with the stage being saved turning until the server answers; if
// saving fails the line simply goes back. On a delivery the two stages that
// need a code carry a small lock until the code is given.
export default function TripStageLine({ status, kind = "ride", pending = "", className = "" }) {
  useI18n();
  const stages = stageStates(status, kind, pending);
  const parcel = kind === "delivery";
  return (
    <ol
      className={`kt-stage-line grid ${className}`}
      style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(0, 1fr))` }}
      data-kind={parcel ? "delivery" : "ride"}
      data-testid="trip-stage-line"
    >
      {stages.map((stage, index) => {
        const lit = stage.state !== "next";
        return (
          <li key={stage.key} className="relative flex min-w-0 flex-col items-center text-center" data-stage={stage.key} data-state={stage.state} aria-current={stage.state === "now" || stage.state === "saving" ? "step" : undefined}>
            {index > 0 ? (
              <span aria-hidden="true" className="kt-stage-track absolute top-[11px] h-1 rounded-full bg-gray-200">
                <span className={`kt-stage-fill block h-full rounded-full ${parcel ? "bg-amber-500" : "bg-emerald-600"}`} data-lit={lit || undefined} />
              </span>
            ) : null}
            <span
              className={`kt-stage-dot relative z-[1] grid h-[26px] w-[26px] place-items-center rounded-full ${
                lit ? (parcel ? "bg-amber-500 text-slate-950" : "bg-emerald-600 text-white") : "bg-gray-200 text-gray-500"
              }`}
              data-state={stage.state}
            >
              {stage.state === "done" ? <FiCheck size={14} strokeWidth={3} aria-hidden="true" />
                : stage.code && !lit ? <FiLock size={11} aria-hidden="true" />
                  : <span className={`h-2 w-2 rounded-full ${lit ? "bg-current" : "bg-gray-400"}`} aria-hidden="true" />}
            </span>
            <span className={`mt-1.5 block w-full hyphens-auto break-words leading-4 ${stages.length > 4 ? "text-[10px]" : "text-[11px]"} ${lit ? "font-black text-gray-950" : "font-bold text-gray-500"}`}>{t(stage.labelKey)}</span>
          </li>
        );
      })}
    </ol>
  );
}
