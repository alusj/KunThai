import { LocateFixed, Store } from "lucide-react";

import { useI18n } from "../../i18n";
import { LOCATE_ME, LOCATE_PINS, LOCATE_ROUTE } from "./welcomeLocateSteps";

// The "Shop on UrMall" welcome slide, after its shop art has played: a short
// scene showing how Locate me finds a shop. Locate me is tapped, the map
// zooms to the area, shop pins drop in, and a route draws to one of them.
// Drawn with CSS transitions step by step (no video, no keyframed one-shots,
// which WebKit can start mid-way); only the location ping loops.
//
export default function WelcomeLocateShop({ step }) {
  const { t } = useI18n();
  const on = (n) => (step >= n ? ` is-s${n}` : "");
  return (
    <div className={`kt-loc${[1, 2, 3, 4, 5, 6, 7].map(on).join("")}${step === 2 ? " is-pressing" : ""}`} aria-hidden="true">
      <div className="kt-loc__card kt-w-card">
        <div className="kt-loc__map" style={{ transformOrigin: `${(LOCATE_ME.x / 150) * 100}% ${(LOCATE_ME.y / 150) * 100}%` }}>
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
            <path d={LOCATE_ROUTE} pathLength="1" className="kt-loc__route" />
          </svg>
          <span className="kt-loc__me" style={{ left: `${(LOCATE_ME.x / 150) * 100}%`, top: `${(LOCATE_ME.y / 150) * 100}%` }}>
            <span className="kt-loc__me-ping" />
            <span className="kt-loc__me-dot" />
          </span>
          {LOCATE_PINS.map((pin) => (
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
          <span className="kt-loc__button-label">{t("welcomeSlides.locateShop")}</span>
        </span>
      </div>
    </div>
  );
}
