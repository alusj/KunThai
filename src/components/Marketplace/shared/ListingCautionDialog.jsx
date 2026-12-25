import { useEffect } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { ExternalLink, ShieldAlert } from "lucide-react";

import { haptics, sounds } from "../../../Backend/services/feedbackService";
import { useBackToClose } from "../../../Backend/hooks/useBrowserBack";
import { useI18n } from "../../../i18n";
import { openLegalPage } from "../../shared/legalLinks";
import { listingCautionContent } from "./listingCaution";

// The UrMall twin of Explore's strict posting check (PostCautionDialog): the
// same orange card, shown before a new listing goes live or a service
// profile is sent for its ID check. See listingCaution.js for what each kind
// shows.
export default function ListingCautionDialog({ open, kind, onCancel, onConfirm }) {
  const { t } = useI18n();
  const content = listingCautionContent(kind);
  useBackToClose(open, onCancel, "listing-caution");

  useEffect(() => {
    if (!open) return undefined;
    haptics.warning("marketplace");
    sounds.caution("marketplace");
    const onKey = (event) => {
      if (event.key === "Escape") onCancel?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onCancel]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      {open ? (
        <motion.div
          key="listing-caution"
          className="fixed inset-0 z-[1500] flex items-center justify-center overflow-hidden overscroll-none [contain:strict]"
          role="presentation"
          data-listing-caution={content.kind}
          initial={{ opacity: 1 }}
          exit={{ opacity: 1 }}
          transition={{ duration: 0.22 }}
        >
          <motion.button
            type="button"
            aria-label={t("listingCaution.back")}
            onClick={onCancel}
            className="absolute inset-0 bg-slate-950/65"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
          />
          <motion.section
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="listing-caution-title"
            className="relative m-3 max-h-[calc(100dvh-1.5rem)] w-full max-w-md overflow-y-auto rounded-[28px] border border-orange-300 bg-white shadow-2xl shadow-orange-950/25 will-change-transform"
            initial={{ opacity: 0, y: 28, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 18, scale: 0.97, transition: { duration: 0.16, ease: "easeIn" } }}
            transition={{ type: "spring", stiffness: 380, damping: 30, mass: 0.9 }}
          >
            <div className="h-1.5 bg-gradient-to-r from-orange-500 via-rose-500 to-red-600" />

            <div className="p-5">
              <div className="flex items-start gap-3">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-orange-100 text-orange-700 ring-1 ring-orange-200">
                  <ShieldAlert size={24} />
                </span>
                <div className="min-w-0">
                  <p className="text-[11px] font-black uppercase tracking-[0.18em] text-orange-700">{t("listingCaution.eyebrow")}</p>
                  <h2 id="listing-caution-title" className="mt-1 text-xl font-black leading-tight text-slate-950">
                    {t(content.titleKey)}
                  </h2>
                </div>
              </div>

              <p className="mt-3 text-sm font-bold leading-6 text-slate-700">{t(content.introKey)}</p>

              <div className="mt-4 grid gap-2 rounded-2xl border border-orange-200 bg-orange-50 p-3">
                {content.ruleKeys.map((ruleKey) => (
                  <div key={ruleKey} className="flex gap-2 text-xs font-black leading-5 text-orange-950">
                    <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-orange-600" />
                    <span>{t(ruleKey)}</span>
                  </div>
                ))}
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                {content.links.map((link) => (
                  <a
                    key={link.href}
                    href={link.href}
                    target="_blank"
                    rel="noreferrer"
                    onClick={(event) => openLegalPage(event, link.href)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-black text-slate-700 transition hover:border-orange-300 hover:bg-orange-50 hover:text-orange-800"
                  >
                    {t(link.labelKey)}
                    <ExternalLink size={12} />
                  </a>
                ))}
              </div>

              <div className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={onCancel}
                  className="kt-pressable h-12 rounded-2xl bg-slate-100 text-sm font-black text-slate-700 transition hover:bg-slate-200"
                >
                  {t("listingCaution.back")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    haptics.light("marketplace");
                    onConfirm?.();
                  }}
                  className="kt-pressable h-12 rounded-2xl bg-orange-500 text-sm font-black text-white shadow-lg shadow-orange-900/25 transition hover:bg-orange-600"
                >
                  {t(content.confirmKey)}
                </button>
              </div>
            </div>
          </motion.section>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
