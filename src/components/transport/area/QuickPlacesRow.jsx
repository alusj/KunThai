import { useRef } from "react";
import { FiNavigation, FiPlus, FiSearch, FiX } from "react-icons/fi";

import { placeIconSvg } from "../../../Backend/services/nearbyPlaceTypes";
import { useI18n } from "../../../i18n";
import { QUICK_PLACES } from "./quickPlaces";
import "./placeScan.css";

// A car, drawn like the other outline icons, for the Fleet button.
const FLEET_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9L18 10l-2.7-3.6A1 1 0 0 0 14.5 6h-9a1 1 0 0 0-.9.6L3 10.5A4 4 0 0 0 2 13v3c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg>';

// The sliding row of place buttons under the Nearby Area header.
export default function QuickPlacesRow({ activeId = "", onChoose }) {
  const { t } = useI18n();
  const rowRef = useRef(null);

  function choose(event, id) {
    // The tapped button comes to the middle, so its neighbours show too.
    const row = rowRef.current;
    const chip = event.currentTarget;
    if (row) {
      const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      const rowBox = row.getBoundingClientRect();
      const chipBox = chip.getBoundingClientRect();
      row.scrollBy({ left: chipBox.left + chipBox.width / 2 - (rowBox.left + rowBox.width / 2), behavior: calm ? "auto" : "smooth" });
    }
    onChoose(id);
  }

  return (
    <div ref={rowRef} className="kt-quick-row pointer-events-auto -mx-3 mt-2.5 px-3 pb-2 sm:-mx-5 sm:px-5" role="group" aria-label={t("nearbyQuick.rowLabel")} data-gesture-lock="nearby-places">
      {QUICK_PLACES.map((quick) => (
        <button
          key={quick.id}
          type="button"
          aria-pressed={activeId === quick.id}
          onClick={(event) => choose(event, quick.id)}
          className="kt-quick-chip"
          style={{ "--chip": quick.color }}
        >
          <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: quick.kind === "fleet" ? FLEET_ICON : placeIconSvg(quick, 18) }} />
          {t(`nearbyQuick.chips.${quick.id}`)}
        </button>
      ))}
    </div>
  );
}

// What was found: a card at the bottom. Nothing found, or the search did not
// work: a card under the buttons, so the circle stays in view.
export function QuickPlaceCard({ answer, addLabel = "", onClose, onRoute, onSeeAll, onAdd, onRetry, onUseLocation }) {
  const { t } = useI18n();
  if (!answer || answer.phase === "looking") {
    return answer ? <p className="sr-only" role="status">{t("nearbyQuick.looking")}</p> : null;
  }
  const { quick, phase, place, count, distance, byRoad } = answer;

  if (phase === "found") {
    const fleet = quick.kind === "fleet";
    return (
      <section
        role="status"
        className="kt-area-rise absolute inset-x-0 bottom-0 z-40 rounded-t-3xl bg-white px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 text-slate-950 shadow-[0_-10px_30px_rgba(15,23,42,0.18)] sm:left-5 sm:right-auto sm:bottom-6 sm:w-[26rem] sm:rounded-3xl"
      >
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="line-clamp-2 text-lg font-black leading-snug">
              {fleet ? (count === 1 ? t("nearbyQuick.fleetOne") : t("nearbyQuick.fleetMany", { count })) : place.name}
            </h2>
            <p className="mt-0.5 text-sm font-semibold text-slate-600">
              {fleet ? t("nearbyQuick.fleetBody", { distance }) : t(byRoad ? "nearbyQuick.byRoad" : "nearbyQuick.straight", { distance })}
            </p>
          </div>
          <CloseButton onClose={onClose} label={t("nearbyQuick.close")} />
        </div>
        {fleet ? null : (
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={() => onRoute(place)} className="kt-pressable flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl bg-green-700 px-4 text-sm font-black text-white">
              <FiNavigation size={17} aria-hidden="true" />
              {t("nearbyQuick.routeThere")}
            </button>
            {quick.kind === "map" ? (
              <button type="button" onClick={() => onSeeAll(quick.id)} className="kt-pressable h-12 flex-1 rounded-2xl bg-slate-100 px-4 text-sm font-black text-slate-900">
                {t("nearbyQuick.seeAll")}
              </button>
            ) : null}
          </div>
        )}
      </section>
    );
  }

  const words = {
    none: [t(`nearbyQuick.none.${quick.id}`), t("nearbyQuick.lookedUpTo", { distance })],
    failed: [t("nearbyQuick.failedTitle"), t("nearbyQuick.failedBody")],
    noPlace: [t("nearbyQuick.noPlaceTitle"), t("nearbyQuick.noPlaceBody")],
  }[phase];
  let action = null;
  if (phase === "failed") action = { label: t("nearbyQuick.tryAgain"), run: () => onRetry(quick.id) };
  else if (phase === "noPlace") action = { label: t("nearbyQuick.findMe"), run: onUseLocation };
  else if (quick.kind === "map") action = { label: t("nearbyQuick.seeFarther"), run: () => onSeeAll(quick.id), icon: FiSearch };
  else if (quick.kind === "added") action = { label: addLabel, run: () => onAdd(quick.category), icon: FiPlus };
  const Icon = action?.icon;

  return (
    <section role="status" className="kt-area-drop pointer-events-auto absolute inset-x-3 top-[7.25rem] z-40 rounded-3xl bg-white p-4 text-slate-950 shadow-xl sm:left-5 sm:right-auto sm:w-[26rem]">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-black leading-snug">{words[0]}</h2>
          <p className="mt-0.5 text-sm font-semibold text-slate-600">{words[1]}</p>
        </div>
        <CloseButton onClose={onClose} label={t("nearbyQuick.close")} />
      </div>
      {action ? (
        <button type="button" onClick={action.run} className="kt-pressable mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-green-700 px-4 text-sm font-black text-white">
          {Icon ? <Icon size={17} aria-hidden="true" /> : null}
          {action.label}
        </button>
      ) : null}
    </section>
  );
}

function CloseButton({ onClose, label }) {
  return (
    <button type="button" onClick={onClose} aria-label={label} className="kt-pressable -mr-1 -mt-1 grid h-11 w-11 shrink-0 place-items-center rounded-full bg-slate-100 text-slate-800">
      <FiX size={19} aria-hidden="true" />
    </button>
  );
}
