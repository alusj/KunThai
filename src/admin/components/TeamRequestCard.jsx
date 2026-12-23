import { useState } from "react";
import { LoaderCircle, MessageCircleQuestion } from "lucide-react";

import { formatRelativeTime } from "../adminConfig";
import { answerTeamRequest, withdrawTeamRequest } from "../teamworkService";
import { VIEW_LABELS, teamName } from "../teamworkRules";
import { inlineErrorMessage } from "../../Backend/services/friendlyErrorService";
import { uiText as translateUi, useI18n as useUiLocale } from "../../i18n/index.js";

const VIEW_STYLES = { agree: "bg-emerald-50 text-emerald-800", disagree: "bg-red-50 text-red-800", unsure: "bg-amber-50 text-amber-900" };

// One question to one team and its answer. For a joint decision (withView) the
// team also says whether it agrees.
export default function TeamRequestCard({ request, withView = false, canWithdraw = false, onChanged }) {
  useUiLocale();
  const [editing, setEditing] = useState(false);
  const [answer, setAnswer] = useState(request.answer || "");
  const [view, setView] = useState(request.view || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const showForm = request.canAnswer && (request.status === "open" || editing);
  const ready = answer.trim().length >= 5 && (!withView || view);

  async function run(task) {
    setBusy(true);
    setError("");
    try {
      const result = await task();
      setEditing(false);
      onChanged?.(result);
    } catch (problem) {
      setError(inlineErrorMessage(problem, "Unable to send your answer."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="rounded-lg border border-zinc-200 bg-white p-3" data-team-request={request.id}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="flex items-center gap-1.5 text-sm font-black text-zinc-950"><MessageCircleQuestion size={15} className="flex-none text-zinc-500" /> {teamName(request.team)}</p>
        {request.view ? <span className={`rounded-full px-2 py-0.5 text-[11px] font-black ${VIEW_STYLES[request.view]}`}>{translateUi(VIEW_LABELS[request.view])}</span> : null}
        {request.status === "open" ? <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-black text-amber-900">{translateUi("Waiting for an answer")}</span> : null}
        {request.status === "closed" ? <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-black text-zinc-600">{translateUi("Not answered")}</span> : null}
      </div>
      {!withView ? (
        <>
          <p className="mt-2 break-words text-sm font-medium leading-6 text-zinc-800">{request.question}</p>
          <p className="mt-1 text-xs font-semibold text-zinc-500">{translateUi("Asked by")} {request.askedBy} · {formatRelativeTime(request.createdAt)}</p>
        </>
      ) : null}
      {request.answeredAt && !editing ? (
        <div className={withView ? "mt-2" : "mt-3 border-s-2 border-emerald-500 ps-3"}>
          <p className="whitespace-pre-line break-words text-sm font-medium leading-6 text-zinc-800">{request.answer}</p>
          <p className="mt-1 text-xs font-semibold text-zinc-500">{request.answeredBy} · {formatRelativeTime(request.answeredAt)}</p>
          {request.canAnswer ? <button type="button" onClick={() => setEditing(true)} className="mt-1 h-8 text-xs font-black text-emerald-800 underline">{translateUi("Change our answer")}</button> : null}
        </div>
      ) : null}
      {showForm ? (
        <div className="mt-3 space-y-2">
          {withView ? (
            <div role="radiogroup" aria-label={translateUi("Your team's view")} className="flex flex-wrap gap-2">
              {[["agree", "We agree"], ["disagree", "We disagree"], ["unsure", "Not sure"]].map(([key, label]) => (
                <button key={key} type="button" role="radio" aria-checked={view === key} onClick={() => setView(key)}
                  className={`h-9 rounded-md border px-3 text-xs font-black ${view === key ? "border-zinc-950 bg-zinc-950 text-white" : "border-zinc-300 bg-white text-zinc-800"}`}>{translateUi(label)}</button>
              ))}
            </div>
          ) : null}
          <textarea value={answer} onChange={(event) => setAnswer(event.target.value)} rows={3} maxLength={2000} aria-label={translateUi("Your team's answer")}
            placeholder={translateUi(withView ? "Why? What did your team see?" : "Write your team's answer")}
            className="w-full resize-none rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm font-medium text-zinc-900 outline-none focus:border-emerald-600" />
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy || !ready} onClick={() => run(() => answerTeamRequest(request.id, answer.trim(), withView ? view : null))}
              className="inline-flex h-10 items-center gap-2 rounded-md bg-emerald-700 px-3 text-xs font-black text-white disabled:opacity-40">
              {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} {translateUi("Send answer")}
            </button>
            {editing ? <button type="button" disabled={busy} onClick={() => setEditing(false)} className="h-10 rounded-md px-3 text-xs font-black text-zinc-700">{translateUi("Cancel")}</button> : null}
          </div>
        </div>
      ) : null}
      {canWithdraw && request.status === "open" ? (
        <button type="button" disabled={busy} onClick={() => run(() => withdrawTeamRequest(request.id))} className="mt-2 h-8 text-xs font-black text-zinc-600 underline disabled:opacity-40">{translateUi("Take the question back")}</button>
      ) : null}
      {error ? <p role="alert" className="mt-2 text-sm font-bold text-red-700">{translateUi(error)}</p> : null}
    </article>
  );
}
