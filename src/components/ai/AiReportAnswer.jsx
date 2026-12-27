import { useState } from "react";
import { createPortal } from "react-dom";
import { Flag, X } from "lucide-react";
import { useI18n } from "../../i18n";
import { reportAiAnswer } from "../../Backend/services/ai/aiService";

const REASONS = [
  ["offensive", "reasonOffensive"],
  ["harmful", "reasonHarmful"],
  ["sexual", "reasonSexual"],
  ["false", "reasonFalse"],
  ["other", "reasonOther"],
];

// "Report" on a KAI answer (App Store 1.2 / Google Play AI-generated content):
// the person picks what is wrong, may add a note, and KunThai's safety team
// gets a case in the admin Reports queue with the answer's text.
export default function AiReportAnswer({ usageId = "", answer = "", surface = "", compact = false, className = "" }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("offensive");
  const [details, setDetails] = useState("");
  const [state, setState] = useState("idle"); // idle | sending | sent | failed

  const label = t("safetyReview.report");

  function close() {
    setOpen(false);
    if (state !== "sending") {
      setDetails("");
      setReason("offensive");
      if (state === "failed") setState("idle");
    }
  }

  async function send() {
    setState("sending");
    const saved = await reportAiAnswer({ usageId, reason, details, answer, surface });
    setState(saved ? "sent" : "failed");
  }

  const sheet = open && typeof document !== "undefined"
    ? createPortal(
      <div className="fixed inset-0 z-[2147483300] flex items-end justify-center bg-slate-950/40 p-3 sm:items-center" role="dialog" aria-modal="true" aria-labelledby="kai-report-title">
        <div className="w-full max-w-md rounded-3xl bg-white p-5 text-slate-900 shadow-2xl">
          <div className="flex items-start justify-between gap-3">
            <h2 id="kai-report-title" className="text-lg font-black">{t("safetyReview.reportTitle")}</h2>
            <button type="button" onClick={close} aria-label={t("safetyReview.cancel")} className="grid h-8 w-8 place-items-center rounded-full border border-slate-200 text-slate-500">
              <X size={14} />
            </button>
          </div>
          {state === "sent" ? (
            <>
              <p className="mt-4 text-sm font-semibold text-slate-700" role="status">{t("safetyReview.sent")}</p>
              <button type="button" onClick={close} className="mt-5 h-11 w-full rounded-full bg-slate-900 text-sm font-bold text-white">{t("aiConsent.back")}</button>
            </>
          ) : (
            <>
              <p className="mt-2 text-sm font-semibold text-slate-500">{t("safetyReview.reportIntro")}</p>
              <div className="mt-4 space-y-2" role="radiogroup" aria-label={t("safetyReview.reportTitle")}>
                {REASONS.map(([value, key]) => (
                  <label key={value} className={`flex cursor-pointer items-center gap-3 rounded-2xl border px-3 py-2.5 text-sm font-semibold ${reason === value ? "border-rose-300 bg-rose-50 text-rose-800" : "border-slate-200 text-slate-700"}`}>
                    <input type="radio" name="kai-report-reason" value={value} checked={reason === value} onChange={() => setReason(value)} className="accent-rose-600" />
                    {t(`safetyReview.${key}`)}
                  </label>
                ))}
              </div>
              <textarea
                value={details}
                onChange={(event) => setDetails(event.target.value.slice(0, 500))}
                placeholder={t("safetyReview.notePlaceholder")}
                rows={3}
                className="mt-3 w-full resize-none rounded-2xl border border-slate-200 p-3 text-sm outline-none focus:border-slate-400"
              />
              {state === "failed" ? <p className="mt-2 text-sm font-semibold text-rose-700" role="alert">{t("safetyReview.failed")}</p> : null}
              <div className="mt-4 flex gap-2">
                <button type="button" onClick={close} className="h-11 flex-1 rounded-full border border-slate-200 text-sm font-bold text-slate-700">
                  {t("safetyReview.cancel")}
                </button>
                <button type="button" onClick={send} disabled={state === "sending"} className="h-11 flex-1 rounded-full bg-rose-600 text-sm font-bold text-white disabled:opacity-60">
                  {t("safetyReview.send")}
                </button>
              </div>
            </>
          )}
        </div>
      </div>,
      document.body,
    )
    : null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={label}
        title={label}
        className={className || (compact
          ? "grid h-8 w-8 place-items-center rounded-full border kai-icon-button"
          : "rounded-full border border-slate-200 p-1.5 text-slate-400 transition hover:text-rose-700")}
      >
        <Flag size={12} />
      </button>
      {sheet}
    </>
  );
}
