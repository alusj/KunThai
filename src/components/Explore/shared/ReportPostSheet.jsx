import { useState } from "react";
import { createPortal } from "react-dom";

import { useI18n, uiText as translateUi } from "../../../i18n/index.js";

// `value` is the canonical English category stored/submitted to the safety
// backend; `key` resolves the translated label shown to the reader.
export const REPORT_CATEGORIES = [
  { value: "Content violation", key: "contentViolation" },
  { value: "Spam or scam", key: "spamScam" },
  { value: "Harassment or bullying", key: "harassment" },
  { value: "Hate speech", key: "hate" },
  { value: "Violence or dangerous acts", key: "violence" },
  { value: "Nudity or sexual content", key: "nudity" },
  { value: "False information", key: "falseInfo" },
  { value: "Intellectual property", key: "ip" },
  { value: "Something else", key: "other" },
];

const stopHere = (event) => event.stopPropagation();
const KEEP_EVENTS_HERE = {
  onPointerDown: stopHere,
  onPointerMove: stopHere,
  onPointerUp: stopHere,
  onTouchStart: stopHere,
  onTouchMove: stopHere,
  onTouchEnd: stopHere,
  onDoubleClick: stopHere,
  onWheel: stopHere,
};

// What is sent: the category, then the person's own words if they wrote any.
export function composeReportReason(category, details = "") {
  const text = String(details || "").trim();
  return text ? `${category} — ${text}` : category;
}

/**
 * The report card used by UrFeed posts and Swip clips: a reason, an optional
 * note, and Cancel / Report. It sits above everything (Swip's full-screen
 * player included). onSubmit(reason) gets the composed reason; the card
 * closes as it is sent, so the post can leave the screen at once.
 */
export default function ReportPostSheet({ open, title, onClose, onSubmit }) {
  const { t } = useI18n();
  const [category, setCategory] = useState(REPORT_CATEGORIES[0].value);
  const [details, setDetails] = useState("");

  if (!open) return null;

  function reset() {
    setCategory(REPORT_CATEGORIES[0].value);
    setDetails("");
  }

  function cancel() {
    reset();
    onClose?.();
  }

  function submit(event) {
    event.preventDefault();
    const reason = composeReportReason(category, details);
    reset();
    onSubmit?.(reason);
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[1100] flex h-dvh w-full items-end justify-center overflow-hidden overscroll-none bg-slate-950/20 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-4 backdrop-blur-md [contain:strict] sm:items-center"
      onClick={(event) => {
        event.stopPropagation();
        cancel();
      }}
      // React passes events from a portal up to the screen that opened it:
      // on Swip a tap here would pause the clip and a drag would swipe it.
      {...KEEP_EVENTS_HERE}
      role="presentation"
    >
      <section
        aria-label={translateUi(title)}
        aria-modal="true"
        role="dialog"
        className="kt-modal-enter max-h-[min(78dvh,680px)] w-full max-w-lg transform-gpu overflow-y-auto overscroll-contain rounded-[26px] bg-white p-4 shadow-2xl ring-1 ring-slate-200/70 [backface-visibility:hidden]"
        onClick={(event) => event.stopPropagation()}
      >
        <form className="w-full" onSubmit={submit}>
          <p className="text-xs font-black uppercase tracking-[0.16em] text-rose-600">{title}</p>
          <h3 className="mt-1 text-lg font-black text-slate-950">{t("post.reportReasonQuestion")}</h3>
          <label className="mt-3 block">
            <span className="mb-2 block text-xs font-black uppercase tracking-[0.14em] text-slate-500">{t("post.reason")}</span>
            <select
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              className="h-12 w-full rounded-2xl bg-slate-100 px-4 text-sm font-black text-slate-800 outline-none"
            >
              {REPORT_CATEGORIES.map((item) => (
                <option key={item.value} value={item.value}>{t(`post.reportCat.${item.key}`)}</option>
              ))}
            </select>
          </label>
          <textarea
            value={details}
            onChange={(event) => setDetails(event.target.value)}
            placeholder={t("post.reportPlaceholder")}
            rows={3}
            className="mt-3 w-full resize-none rounded-2xl bg-slate-100 px-4 py-3 text-sm font-bold leading-6 text-slate-800 outline-none"
          />
          <p className="mt-2 text-xs font-semibold leading-5 text-slate-500">
            {t("post.reportConfidential")}
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" onClick={cancel} className="h-11 rounded-2xl bg-slate-100 text-sm font-black text-slate-700">
              {t("post.cancel")}
            </button>
            <button type="submit" className="h-11 rounded-2xl bg-rose-600 text-sm font-black text-white disabled:opacity-50">
              {t("post.submitReport")}
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  );
}
