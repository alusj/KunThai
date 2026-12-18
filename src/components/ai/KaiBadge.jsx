import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Sparkles, X } from "lucide-react";

import { useI18n } from "../../i18n";

// The small "KAI" label shown by anything public that KAI (KAFT Artificial
// Intelligence) helped write — Explore posts, Swip captions, UrMall products.
// Tapping it opens a floating card that says so (see kaiLabel.js for when an
// item carries it).
//
// kind: "post" | "listing" | "answer" picks the card's wording.
// tone: "light" on white cards, "dark" over video.

const TONES = {
  light: "bg-indigo-50 text-indigo-700 ring-indigo-200 hover:bg-indigo-100",
  dark: "bg-white/15 text-white ring-white/30 backdrop-blur-sm hover:bg-white/25",
};

const CARD_WIDTH = 300;
const GAP = 8;

export default function KaiBadge({ kind = "post", tone = "light", className = "" }) {
  const { t } = useI18n();
  const buttonRef = useRef(null);
  const cardRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState(null);

  const close = useCallback(() => setOpen(false), []);

  const measure = useCallback(() => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const width = Math.min(CARD_WIDTH, viewportWidth - 24);
    const left = Math.min(Math.max(12, rect.left + rect.width / 2 - width / 2), viewportWidth - width - 12);
    const cardHeight = cardRef.current?.offsetHeight || 190;
    const below = rect.bottom + GAP + cardHeight <= viewportHeight - 12 || rect.top - GAP - cardHeight < 12;
    setPlace({ left, width, top: below ? rect.bottom + GAP : Math.max(12, rect.top - GAP - cardHeight), below });
  }, []);

  useLayoutEffect(() => {
    if (open) measure();
  }, [open, measure]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event) => {
      if (cardRef.current?.contains(event.target) || buttonRef.current?.contains(event.target)) return;
      close();
    };
    const onKey = (event) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [open, close]);

  function toggle(event) {
    // The badge sits inside cards that open or pause on tap.
    event.preventDefault();
    event.stopPropagation();
    setOpen((current) => !current);
  }

  const body = kind === "listing" ? t("kaiLabel.listing") : kind === "answer" ? t("kaiLabel.answer") : t("kaiLabel.post");

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        onPointerDown={(event) => event.stopPropagation()}
        aria-label={t("kaiLabel.aria")}
        aria-expanded={open}
        data-kai-badge={kind}
        className={`kt-pressable inline-flex h-6 flex-none items-center gap-1 rounded-full px-2 text-[10px] font-black uppercase tracking-[0.08em] ring-1 transition ${TONES[tone] || TONES.light} ${className}`}
      >
        <Sparkles size={11} aria-hidden="true" />
        KAI
      </button>
      {typeof document !== "undefined"
        ? createPortal(
            <AnimatePresence>
              {open ? (
                <motion.div
                  ref={cardRef}
                  key="kai-card"
                  role="dialog"
                  aria-label={t("kaiLabel.title")}
                  data-kai-card={kind}
                  onClick={(event) => event.stopPropagation()}
                  className="fixed z-[2147483100] overflow-hidden rounded-2xl border border-indigo-100 bg-white text-left shadow-2xl shadow-indigo-950/20"
                  style={{ left: place?.left ?? 12, top: place?.top ?? 12, width: place?.width ?? CARD_WIDTH, visibility: place ? "visible" : "hidden" }}
                  initial={{ opacity: 0, y: place?.below === false ? 6 : -6, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.12 } }}
                  transition={{ type: "spring", stiffness: 420, damping: 32 }}
                >
                  <div className="h-1 bg-gradient-to-r from-indigo-500 via-violet-500 to-fuchsia-500" />
                  <div className="p-4">
                    <div className="flex items-start gap-3">
                      <span className="grid h-9 w-9 flex-none place-items-center rounded-xl bg-indigo-50 text-indigo-600 ring-1 ring-indigo-100">
                        <Sparkles size={17} aria-hidden="true" />
                      </span>
                      <p className="min-w-0 flex-1 pt-1 text-sm font-black leading-5 text-slate-950">{t("kaiLabel.title")}</p>
                      <button
                        type="button"
                        onClick={close}
                        aria-label={t("kaiLabel.close")}
                        className="kt-pressable -mr-1 -mt-1 grid h-8 w-8 flex-none place-items-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                      >
                        <X size={16} />
                      </button>
                    </div>
                    <p className="mt-2 text-[13px] font-semibold leading-5 text-slate-700">{body}</p>
                    <p className="mt-2 text-[11px] font-bold leading-4 text-slate-400">{t("kaiLabel.note")}</p>
                  </div>
                </motion.div>
              ) : null}
            </AnimatePresence>,
            document.body,
          )
        : null}
    </>
  );
}
