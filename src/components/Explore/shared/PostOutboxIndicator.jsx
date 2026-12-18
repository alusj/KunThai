import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CloudUpload, Loader2, RotateCcw, X } from "lucide-react";

import { OUTBOX_STATUS } from "../../../Backend/services/explore/postOutboxCore";
import {
  POST_OUTBOX_EVENT,
  discardOutboxRecord,
  isPostOutboxReady,
  listOutboxRecords,
  retryOutboxRecord,
} from "../../../Backend/services/explore/postOutbox";
import { t as i18nText } from "../../../i18n/index";
import { inlineErrorMessage } from "../../../Backend/services/friendlyErrorService";
import { useI18n as useUiLocale } from "../../../i18n/index.js";

// A small, self-contained status chip for posts waiting in the outbox. Shows a
// "Posting…" state while items retry, and a "didn't send" state with Retry /
// Discard once an item gives up. Renders nothing when the queue is empty, and
// is a no-op entirely when the outbox is disabled.
export default function PostOutboxIndicator() {
  useUiLocale();
  const [records, setRecords] = useState([]);

  useEffect(() => {
    if (!isPostOutboxReady()) return undefined;
    let alive = true;
    const refresh = () =>
      listOutboxRecords()
        .then((list) => {
          if (alive) setRecords(Array.isArray(list) ? list : []);
        })
        .catch(() => {});
    refresh();
    const onEvent = () => refresh();
    window.addEventListener(POST_OUTBOX_EVENT, onEvent);
    // Backstop for backoff transitions that happen between events.
    const timer = window.setInterval(refresh, 5000);
    return () => {
      alive = false;
      window.removeEventListener(POST_OUTBOX_EVENT, onEvent);
      window.clearInterval(timer);
    };
  }, []);

  const active = records.filter(
    (record) => record.status === OUTBOX_STATUS.PENDING || record.status === OUTBOX_STATUS.SENDING,
  );
  const failed = records.filter((record) => record.status === OUTBOX_STATUS.FAILED);

  if (typeof document === "undefined" || (!active.length && !failed.length)) return null;

  return createPortal(
    <div
      className="pointer-events-none fixed inset-x-0 z-[1150] flex justify-center px-3"
      style={{ bottom: "calc(max(0.75rem, var(--kt-safe-area-bottom)) + 4.75rem)" }}
      role="status"
      aria-live="polite"
    >
      <div className="kt-toast-expand-in pointer-events-auto w-full max-w-sm rounded-2xl border border-slate-200 bg-white/95 p-3 shadow-xl shadow-slate-950/10 backdrop-blur dark:border-slate-700 dark:bg-slate-900/95">
        {failed.length ? (
          <div className="flex items-start gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
              <CloudUpload size={18} strokeWidth={2.3} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-black text-slate-900 dark:text-white">
                {failed.length} {i18nText("ui.literals.k9b466094ec99")}{failed.length > 1 ? "s" : ""} {i18nText("ui.literals.k735ff7f04bc9")}
              </p>
              <p className="mt-0.5 text-xs font-semibold leading-5 text-slate-500 dark:text-slate-400">
                {i18nText("ui.literals.kaa8fcb15564c")}
              </p>
              {failed[0]?.lastError ? (
                <p className="mt-0.5 line-clamp-2 text-[11px] font-semibold leading-4 text-slate-400">{inlineErrorMessage(failed[0].lastError, "")}</p>
              ) : null}
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  onClick={() => failed.forEach((record) => retryOutboxRecord(record.id))}
                  // One colour in light and dark: its dark-mode pair (white button,
                  // dark words) came out dark on dark, so Retry could not be seen.
                  className="kt-pressable inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-3.5 py-1.5 text-xs font-black text-white"
                >
                  <RotateCcw size={13} strokeWidth={2.5} /> {i18nText("ui.literals.k9f5cd8a2e880")} {failed.length > 1 ? i18nText("ui.literals.kd87c448044de") : ""}
                </button>
                <button
                  type="button"
                  onClick={() => failed.forEach((record) => discardOutboxRecord(record.id))}
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 px-3 py-1.5 text-xs font-black text-slate-600 transition hover:bg-slate-50 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <X size={13} strokeWidth={2.5} /> {i18nText("ui.literals.k36fff63ccbcd")}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
              <Loader2 size={18} className="animate-spin" strokeWidth={2.3} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-black text-slate-900 dark:text-white">
                {i18nText("ui.literals.kb5bb5e2a722d")}{active.length > 1 ? i18nText("ui.literals.k33da985b97f9", { value0: active.length }) : ""}…
              </p>
              <p className="mt-0.5 text-xs font-semibold leading-5 text-slate-500 dark:text-slate-400">
                {i18nText("ui.literals.k6f94b2dd2e19")}
              </p>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
