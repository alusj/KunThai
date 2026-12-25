import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { HiOutlineCheckCircle, HiOutlineExclamationTriangle, HiOutlineInformationCircle, HiOutlineXMark } from "react-icons/hi2";

import { TOAST_EVENT } from "../../../Backend/services/toastService";
import { useI18n, t } from "../../../i18n";
import { uiText as translateUi } from "../../../i18n/index.js";
import { aimToast } from "./toastPath";
import "./toast.css";

// The collapse into the bell (toast.css).
const TOAST_EXIT_MS = 340;

const TONE_TITLE_KEYS = {
  info: "explore.toneUpdate",
  success: "explore.toneDone",
  warning: "explore.toneAttention",
  danger: "explore.toneActionNeeded",
  error: "explore.toneActionNeeded",
};

const tones = {
  info: {
    icon: HiOutlineInformationCircle,
    accentClass: "from-sky-500 to-blue-600",
    iconClass: "bg-sky-50 text-sky-700 ring-sky-100",
  },
  success: {
    icon: HiOutlineCheckCircle,
    accentClass: "from-emerald-500 to-teal-600",
    iconClass: "bg-emerald-50 text-emerald-700 ring-emerald-100",
  },
  warning: {
    icon: HiOutlineExclamationTriangle,
    accentClass: "from-amber-400 to-orange-500",
    iconClass: "bg-amber-50 text-amber-700 ring-amber-100",
  },
  danger: {
    icon: HiOutlineExclamationTriangle,
    accentClass: "from-rose-500 to-red-600",
    iconClass: "bg-rose-50 text-rose-700 ring-rose-100",
  },
  error: {
    icon: HiOutlineExclamationTriangle,
    accentClass: "from-rose-500 to-red-600",
    iconClass: "bg-rose-50 text-rose-700 ring-rose-100",
  },
};

// The bell takes the toast with one small bump.
function bumpBell(bell) {
  if (!bell?.animate || window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return;
  bell.animate(
    [{ transform: "scale(1)" }, { transform: "scale(1.14)" }, { transform: "scale(1)" }],
    { duration: 220, delay: TOAST_EXIT_MS - 50, easing: "ease-out" },
  );
}

function ToastCard({ children, leaving }) {
  const cardRef = useRef(null);
  // Aimed before the first frame of each of the two moves.
  useLayoutEffect(() => {
    const target = aimToast(cardRef.current, leaving ? "bell" : "menu");
    if (leaving) bumpBell(target);
  }, [leaving]);

  return (
    <div
      ref={cardRef}
      role="status"
      className={`kt-toast-card ${leaving ? "kt-toast-collapse-in" : "kt-toast-shoot-out"} pointer-events-auto relative flex w-full max-w-[min(92vw,420px)] rounded-[26px] border border-slate-200 bg-white p-1 text-slate-900 shadow-[0_18px_44px_rgba(15,23,42,0.20)]`}
    >
      {children}
    </div>
  );
}

export default function ToastProvider({ children }) {
  useI18n();
  const [items, setItems] = useState([]);
  const timersRef = useRef(new Map());

  function dismissToast(id) {
    if (!id) return;

    const existingTimer = timersRef.current.get(id);
    if (existingTimer) window.clearTimeout(existingTimer);

    setItems((current) =>
      current.map((item) => (item.id === id ? { ...item, leaving: true } : item)),
    );

    const removalTimer = window.setTimeout(() => {
      setItems((current) => current.filter((item) => item.id !== id));
      timersRef.current.delete(id);
    }, TOAST_EXIT_MS);
    timersRef.current.set(id, removalTimer);
  }

  useEffect(() => {
    const timers = timersRef.current;

    function handleToast(event) {
      const toast = { ...(event.detail || {}), leaving: false };
      setItems((current) => [toast, ...current].slice(0, 4));
      const timer = window.setTimeout(() => dismissToast(toast.id), Number(toast.duration || 3600));
      timers.set(toast.id, timer);
    }

    window.addEventListener(TOAST_EVENT, handleToast);
    return () => {
      window.removeEventListener(TOAST_EVENT, handleToast);
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, []);

  return (
    <>
      {children}
      {/* Full-screen product and map surfaces reach z-1600. Keep contextual
          feedback above those surfaces so an Area View action is visibly
          acknowledged on the map that produced it, not on the dashboard
          underneath. Critical image/system overlays still sit above this. */}
      {/* An elevated toast (a background registration finishing) lifts the
          stack above modals and full-screen overlays while it is shown. */}
      <div
        data-kt-keep-visible
        className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+0.75rem)] z-[1700] flex flex-col items-center gap-2 px-3 sm:top-5"
        style={items.some((item) => item.elevated && !item.leaving) ? { zIndex: 2147483150 } : undefined}
      >
        {items.map((item) => {
          const tone = tones[item.tone] || tones.info;
          const Icon = tone.icon;
          return (
            <ToastCard key={item.id} leaving={item.leaving}>
              <div className={`w-1.5 shrink-0 rounded-full bg-gradient-to-b ${tone.accentClass}`} />
              <div className="flex min-w-0 flex-1 items-start gap-3 px-3 py-3">
                <span className={`mt-0.5 flex h-10 w-10 flex-none items-center justify-center rounded-2xl ring-1 ${tone.iconClass}`}>
                  <Icon className="text-xl" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[11px] font-black uppercase tracking-[0.18em] text-slate-400">{item.title || t(TONE_TITLE_KEYS[item.tone] || TONE_TITLE_KEYS.info)}</p>
                  <p className={`kuntai-break mt-1 text-sm font-black leading-5 text-slate-950 ${item.allowLongMessage ? "" : "line-clamp-2"}`}>
                    {translateUi(item.message)}
                  </p>
                  {item.actionLabel && item.onAction ? (
                    <button
                      type="button"
                      onClick={() => {
                        item.onAction?.();
                        dismissToast(item.id);
                      }}
                      className="kt-pressable mt-3 rounded-2xl bg-slate-950 px-4 py-2 text-xs font-black text-white"
                    >
                      {translateUi(item.actionLabel)}
                    </button>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(item.id)}
                  className="flex h-9 w-9 flex-none items-center justify-center rounded-2xl bg-slate-100 text-slate-500 transition hover:bg-slate-200 hover:text-slate-800"
                  aria-label={t("explore.dismissMessage")}
                >
                  <HiOutlineXMark />
                </button>
              </div>
            </ToastCard>
          );
        })}
      </div>
    </>
  );
}
