import { useState } from "react";
import { LockKeyhole, UsersRound } from "lucide-react";

import { formatDateTime, formatRelativeTime } from "../adminConfig";
import { reviewVerifiedAccountAction } from "../exploreVerificationAdminService";
import { verifiedActionParts } from "../exploreVerificationRules";
import { inlineErrorMessage } from "../../Backend/services/friendlyErrorService";
import { uiText as translateUi, useI18n as useUiLocale } from "../../i18n/index.js";

// A restriction on a verified account that waits for a second admin.
export default function VerifiedActionCard({ action, onAnswered }) {
  useUiLocale();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function answer(approve) {
    setBusy(true);
    setError("");
    try {
      await reviewVerifiedAccountAction(action.id, approve, note.trim());
      onAnswered?.();
    } catch (problem) {
      setError(inlineErrorMessage(problem, "Unable to answer this request."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-lg border border-amber-200 bg-amber-50 p-4" data-verified-action={action.id}>
      <h3 className="flex items-center gap-2 text-sm font-black text-amber-950">
        <UsersRound size={16} className="flex-none" /> {translateUi("Waiting for a second admin")}
      </h3>
      <p className="mt-2 text-sm font-black text-zinc-950">{verifiedActionParts(action).map((part) => translateUi(part)).join(" · ")}</p>
      <p className="mt-1 break-words text-sm font-medium leading-5 text-zinc-800">{action.reason}</p>
      <p className="mt-1 text-xs font-bold text-zinc-500">
        {translateUi("Asked by")} {action.requestedBy} · {formatRelativeTime(action.createdAt)}
        {action.expiresAt ? ` · ${translateUi("until")} ${formatDateTime(action.expiresAt)}` : ""}
      </p>
      {action.locked ? (
        <p className="mt-2 flex items-start gap-2 text-xs font-bold leading-5 text-red-800">
          <LockKeyhole size={14} className="mt-0.5 flex-none" /> {translateUi("Emergency lock: the account is closed for 24 hours from the request. Declining opens it again.")}
        </p>
      ) : null}
      {error ? <p role="alert" className="mt-2 text-sm font-bold text-red-700">{translateUi(error)}</p> : null}
      {action.canReview ? (
        <div className="mt-3 space-y-2">
          <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={1000} aria-label={translateUi("Your note")}
            placeholder={translateUi("Your note (needed when you decline)")}
            className="w-full resize-none rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm font-semibold text-zinc-900 outline-none focus:border-emerald-600" />
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => answer(true)} className="h-9 rounded-md bg-red-700 px-3 text-xs font-black text-white disabled:opacity-40">{translateUi("Agree and apply")}</button>
            <button type="button" disabled={busy || note.trim().length < 5} onClick={() => answer(false)} className="h-9 rounded-md border border-zinc-300 bg-white px-3 text-xs font-black text-zinc-800 disabled:opacity-40">{translateUi("Decline")}</button>
          </div>
        </div>
      ) : action.mine ? (
        <button type="button" disabled={busy} onClick={() => answer(false)} className="mt-3 h-9 rounded-md border border-zinc-300 bg-white px-3 text-xs font-black text-zinc-800 disabled:opacity-40">{translateUi("Take my request back")}</button>
      ) : (
        <p className="mt-2 text-xs font-semibold text-zinc-600">{translateUi("Another admin with the same rights must answer.")}</p>
      )}
    </section>
  );
}
