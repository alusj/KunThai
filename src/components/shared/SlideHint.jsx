import { useEffect, useRef } from "react";
import { Compass, Pointer, ShoppingBag, Truck } from "lucide-react";

import AppPortal from "./AppPortal";
import { useI18n } from "../../i18n";
import { DIRECTION_CARDS } from "../../i18n/directionCards";
import "./slideHint.css";

const SWIPE_PX = 36;

function MiniScreen({ icon: Icon, name, color, children }) {
  return (
    <div className="flex h-full w-1/3 shrink-0 flex-col bg-[#f1f5f9]">
      <div className="flex items-center gap-1.5 bg-[#fff] px-3 pb-2 pt-3" style={{ color }}>
        <Icon size={15} strokeWidth={2.6} aria-hidden="true" />
        <span className="text-[13px] font-black">{name}</span>
      </div>
      <div className="min-h-0 flex-1 p-2">{children}</div>
    </div>
  );
}

// Shown once to a new account: the main screens move under the finger. Closed
// by the button, a tap beside it, or by swiping, which is the lesson itself.
export default function SlideHint({ onDone }) {
  const { locale } = useI18n();
  const copy = DIRECTION_CARDS[locale] || DIRECTION_CARDS.en;
  const [title, body] = copy.cards["app-slide"];
  const startRef = useRef(null);
  const buttonRef = useRef(null);

  useEffect(() => {
    buttonRef.current?.focus({ preventScroll: true });
    const onKey = (event) => {
      if (event.key === "Escape") onDone();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onDone]);

  return (
    <AppPortal>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="kt-slide-hint-title"
        className="kt-slide-hint fixed inset-0 z-[1429] flex touch-none flex-col items-center justify-center px-8 pb-[var(--kt-safe-area-bottom)] pt-[var(--kt-safe-area-top)] text-center text-[#fff]"
        onClick={onDone}
        onTouchStart={(event) => {
          startRef.current = event.touches.length === 1 ? event.touches[0].clientX : null;
        }}
        onTouchEnd={(event) => {
          const start = startRef.current;
          startRef.current = null;
          if (start !== null && Math.abs((event.changedTouches[0]?.clientX ?? start) - start) >= SWIPE_PX) onDone();
        }}
      >
        <div className="relative" dir="ltr" aria-hidden="true">
          <div className="h-64 w-40 overflow-hidden rounded-[28px] border-[5px] border-[#0b2740] shadow-[0_0_0_1.5px_rgb(255_255_255/0.35),0_24px_50px_-16px_rgb(0_0_0/0.7)]">
            <div className="kt-slide-hint-track flex h-full w-[300%]">
              <MiniScreen icon={Compass} name="Explore" color="#0284c7">
                <div className="h-28 rounded-xl bg-[#bae6fd]" />
                <div className="mt-2 h-2 w-4/5 rounded-full bg-[#cbd5e1]" />
                <div className="mt-1.5 h-2 w-1/2 rounded-full bg-[#cbd5e1]" />
              </MiniScreen>
              <MiniScreen icon={ShoppingBag} name="UrMall" color="#059669">
                <div className="grid grid-cols-2 gap-2">
                  {["#a7f3d0", "#fde68a", "#fecdd3", "#bfdbfe"].map((shade) => (
                    <div key={shade} className="rounded-lg bg-[#fff] p-1.5">
                      <div className="h-12 rounded-md" style={{ background: shade }} />
                      <div className="mt-1.5 h-1.5 w-3/4 rounded-full bg-[#cbd5e1]" />
                    </div>
                  ))}
                </div>
              </MiniScreen>
              <MiniScreen icon={Truck} name="UrRide" color="#166534">
                <svg viewBox="0 0 134 128" className="w-full rounded-xl bg-[#dcfce7]">
                  <path d="M0 38h134M0 92h134M42 0v128M98 0v128" stroke="#fff" strokeWidth="9" />
                  <path d="M20 108V92h78V38h18" fill="none" stroke="#166534" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
                  <circle cx="20" cy="108" r="6" fill="#166534" />
                  <circle cx="116" cy="38" r="6" fill="#f59e0b" />
                </svg>
                <div className="mt-2 h-7 rounded-lg bg-[#166534]" />
              </MiniScreen>
            </div>
          </div>
          <span className="kt-slide-hint-finger absolute bottom-12 left-1/2 -ml-7 grid h-14 w-14 place-items-center rounded-full bg-[rgb(2_132_199/0.28)] ring-2 ring-[rgb(255_255_255/0.85)]">
            <Pointer size={26} strokeWidth={2} className="fill-[#fff] text-[#0b2740]" />
          </span>
          <div className="mt-4 flex justify-center gap-2">
            {[0, 1, 2].map((dot) => <span key={dot} className="kt-slide-hint-dot h-1.5 w-1.5 rounded-full bg-[#fff]" />)}
          </div>
        </div>

        <h2 id="kt-slide-hint-title" className="mt-6 text-2xl font-black leading-tight">{title}</h2>
        <p className="mt-2 max-w-xs text-[15px] font-semibold leading-6 text-[#dbeafe]">{body}</p>
        <button
          ref={buttonRef}
          type="button"
          onClick={onDone}
          className="kt-pressable mt-6 min-h-12 rounded-full bg-[#fff] px-8 text-base font-black text-[#0b2740] outline-none"
        >
          {copy.ui.gotIt}
        </button>
      </div>
    </AppPortal>
  );
}
