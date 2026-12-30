import { useEffect, useRef, useState } from "react";
import { Camera, Lightbulb, Pointer } from "lucide-react";

import AppPortal from "../AppPortal";
import { useBackToClose } from "../../../Backend/hooks/useBrowserBack";
import { useI18n } from "../../../i18n";
import { DIRECTION_CARDS } from "../../../i18n/directionCards";
import "./yourVoiceCard.css";

// One run of the animation (yourVoiceCard.css uses the same length). "Got
// it" comes once the finger has tapped and the form is up.
const RUN_MS = 5600;
const GOT_IT_AFTER_MS = 4400;

// Shows what a screenshot does: the flash, the Your Voice button, the tap,
// the form. Back, Escape and a tap beside the card do nothing: it is shown
// once, and "Got it" is the way out.
export default function YourVoiceCard({ onDone }) {
  const { t, locale } = useI18n();
  const [ready, setReady] = useState(() => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
  const cardRef = useRef(null);
  useBackToClose(true, undefined, "your-voice-card", { swipe: "own" });

  useEffect(() => {
    cardRef.current?.focus({ preventScroll: true });
    const timer = window.setTimeout(() => setReady(true), GOT_IT_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <AppPortal>
      <div className="kt-yv-layer" data-direction-quiet="">
        <div ref={cardRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="kt-yv-title" aria-describedby="kt-yv-body" className="kt-yv-card">
          <div className="kt-yv-stage" aria-hidden="true" style={{ "--run": `${RUN_MS}ms` }}>
            <div className="kt-yv-phone">
              <div className="kt-yv-post"><i /><b /></div>
              <div className="kt-yv-post"><i /><b /></div>
              <div className="kt-yv-pill">
                <span><Camera size={13} strokeWidth={2.4} /></span>
                <em><Lightbulb size={10} strokeWidth={2.6} />{t("menu.items.yourVoiceLabel")}</em>
              </div>
              <div className="kt-yv-form">
                <u />
                <div><i /><p><b /><b /></p></div>
                <s />
              </div>
              <div className="kt-yv-flash" />
            </div>
            <div className="kt-yv-finger"><Pointer size={26} strokeWidth={1.8} /></div>
          </div>
          <h2 id="kt-yv-title">{t("yourVoiceCard.title")}</h2>
          <p id="kt-yv-body">{t("yourVoiceCard.body")}</p>
          <button type="button" className="kt-pressable" data-ready={ready || undefined} disabled={!ready} onClick={onDone}>
            {(DIRECTION_CARDS[locale] || DIRECTION_CARDS.en).ui.gotIt}
          </button>
        </div>
      </div>
    </AppPortal>
  );
}
