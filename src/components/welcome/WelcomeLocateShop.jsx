import { useEffect, useState } from "react";
import { LocateFixed, Store } from "lucide-react";

import { useI18n } from "../../i18n";

// The "Shop on UrMall" welcome slide, after its shop art has played: a short
// scene showing how Locate me finds a shop. Locate me is tapped, the map
// zooms to the area, shop pins drop in, and a route draws to one of them.
// Drawn with CSS transitions step by step (no video, no keyframed one-shots,
// which WebKit can start mid-way); only the location ping loops.
//
// Times count from when the shop art has played (LOCATE_START_MS after the
// slide comes in). The slide stays up LOCATE_START_MS + LOCATE_MS in all.
export const LOCATE_START_MS = 2600;
export const LOCATE_MS = 5600;

// [step, ms from the scene's start]
const STEPS = [
  [1, 0], // scene fades in over the shop art
  [2, 650], // Locate me pressed
  [3, 900], // released: the map zooms to the area, the blue dot shows
  [4, 1900], // shop pins drop in
  [5, 2600], // the nearest shop is picked
  [6, 2800], // the route draws to it
  [7, 4300], // the shop's distance shows
];

// Shop pins on a 150 x 150 map; the third is the one the route reaches.
const PINS = [
  { x: 36, y: 48, delay: 0 },
  { x: 118, y: 104, delay: 150 },
  { x: 108, y: 40, delay: 300, target: true },
];
const ME = { x: 70, y: 94 };
const ROUTE = "M70 94 C70 80 66 74 78 70 S98 66 100 56 S104 46 108 44";

// Steps run only while `run` is on; turning it off puts the shop art back.
export function useLocateSteps(run) {
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (!run) {
      setStep(0);
      return undefined;
    }
    const timers = [window.setTimeout(() => {
      for (const [next, at] of STEPS) timers.push(window.setTimeout(() => setStep(next), at));
    }, LOCATE_START_MS)];
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [run]);
  return step;
}

export default function WelcomeLocateShop({ step }) {
  const { t } = useI18n();
  const on = (n) => (step >= n ? ` is-s${n}` : "");
  return (
    <div className={`kt-loc${[1, 2, 3, 4, 5, 6, 7].map(on).join("")}${step === 2 ? " is-pressing" : ""}`} aria-hidden="true">
      <div className="kt-loc__card kt-w-card">
        <div className="kt-loc__map" style={{ transformOrigin: `${(ME.x / 150) * 100}% ${(ME.y / 150) * 100}%` }}>
          <svg viewBox="0 0 150 150" preserveAspectRatio="xMidYMid slice">
            <rect x="0" y="0" width="150" height="150" className="kt-loc__ground" />
            <rect x="8" y="10" width="40" height="26" rx="4" className="kt-loc__block" />
            <rect x="58" y="8" width="30" height="34" rx="4" className="kt-loc__block" />
            <rect x="96" y="70" width="46" height="24" rx="4" className="kt-loc__block" />
            <rect x="10" y="64" width="44" height="22" rx="4" className="kt-loc__block" />
            <rect x="18" y="108" width="36" height="32" rx="4" className="kt-loc__block" />
            <rect x="84" y="116" width="22" height="26" rx="4" className="kt-loc__block" />
            <path d="M-5 54 H155" className="kt-loc__road" />
            <path d="M-5 100 C40 100 60 104 155 96" className="kt-loc__road" />
            <path d="M74 -5 C70 40 66 70 72 155" className="kt-loc__road" />
            <path d="M118 -5 C112 30 104 60 112 155" className="kt-loc__road kt-loc__road--thin" />
            <path d={ROUTE} pathLength="1" className="kt-loc__route" />
          </svg>
          <span className="kt-loc__me" style={{ left: `${(ME.x / 150) * 100}%`, top: `${(ME.y / 150) * 100}%` }}>
            <span className="kt-loc__me-ping" />
            <span className="kt-loc__me-dot" />
          </span>
          {PINS.map((pin) => (
            <span
              key={`${pin.x}-${pin.y}`}
              className={`kt-loc__pin${pin.target ? " kt-loc__pin--target" : ""}`}
              style={{ left: `${(pin.x / 150) * 100}%`, top: `${(pin.y / 150) * 100}%`, "--kt-loc-delay": `${pin.delay}ms` }}
            >
              <span className="kt-loc__pin-head"><Store /></span>
            </span>
          ))}
        </div>
        <span className="kt-loc__chip">
          <Store />
          <span>0.8 km</span>
        </span>
        <span className="kt-loc__button">
          <span className="kt-loc__ripple" />
          <LocateFixed />
          <span className="kt-loc__button-label">{t("addressBook.locateMe")}</span>
        </span>
      </div>
    </div>
  );
}
