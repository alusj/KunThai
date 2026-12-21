import { useEffect, useState } from "react";
import { AlertTriangle, LoaderCircle, ShieldCheck } from "lucide-react";

import { formatDateTime, formatRelativeTime } from "../adminConfig";
import {
  getExploreRetention,
  getExploreReviewsDue,
  reconfirmExploreCredential,
  setExploreCredentialStatus,
} from "../exploreVerificationAdminService";
import {
  REVIEW_FILTERS,
  REVIEW_REASONS,
  SOURCE_LABELS,
  categoryLabel,
  daysUntil,
  reconfirmProblem,
} from "../exploreVerificationRules";
import { Avatar } from "./ExploreDirectVerificationPanel";
import { VerificationBadgeIcon } from "../../components/Explore/shared/verification/VerificationBadge";
import { inlineErrorMessage } from "../../Backend/services/friendlyErrorService";
import { uiText as translateUi, useI18n as useUiLocale } from "../../i18n/index.js";

// Badges that need an officer's attention over time: legacy badges to
// re-confirm, re-verification requests, and professional badges close to
// renewal. Also how the document clean-up is doing.

const inputClass = "w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm font-semibold text-zinc-900 outline-none focus:border-emerald-600";

function dueText(row) {
  const days = daysUntil(row.dueAt);
  if (days === null) return "";
  if (row.reason === "renewal") return days <= 0 ? translateUi("Expires today") : `${translateUi("Expires in")} ${days} ${translateUi(days === 1 ? "day" : "days")}`;
  if (days < 0) return `${translateUi("Overdue by")} ${-days} ${translateUi(-days === 1 ? "day" : "days")}`;
  if (days === 0) return translateUi("Due today");
  return `${translateUi("Due in")} ${days} ${translateUi(days === 1 ? "day" : "days")}`;
}

function ReviewRow({ row, canDecide, canRevoke, onChanged }) {
  useUiLocale();
  const [mode, setMode] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const category = row.kind === "professional" ? row.sector : "standard";
  const problem = reconfirmProblem(row, note);

  async function run(action) {
    setBusy(true);
    setError("");
    try {
      if (action === "reconfirm") {
        await reconfirmExploreCredential(row.credentialId, note.trim());
        setDone("Re-confirmed.");
      } else {
        await setExploreCredentialStatus(row.credentialId, "revoke", note.trim());
        setDone("Revocation sent to a second officer.");
      }
      setMode("");
      setNote("");
      onChanged();
    } catch (problemError) {
      setError(inlineErrorMessage(problemError, "Unable to change this badge."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="px-4 py-3">
      <div className="flex items-start gap-3">
        <Avatar account={row} size={36} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <p className="min-w-0 truncate text-sm font-black text-zinc-950">
              {row.displayName || row.username} <span className="font-semibold text-zinc-500">{row.username ? `@${row.username} · ` : ""}{row.publicUserId}</span>
            </p>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-black ${row.overdue ? "bg-red-50 text-red-800" : row.reason === "renewal" ? "bg-sky-50 text-sky-800" : "bg-amber-50 text-amber-800"}`}>
              {dueText(row)}
            </span>
          </div>
          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs font-bold text-zinc-700">
            <VerificationBadgeIcon category={category || "standard"} size={13} />
            {translateUi(row.kind === "professional" ? categoryLabel("professional", row.sector) : "Standard")} · {row.assuranceLevel} · {translateUi(SOURCE_LABELS[row.source] || row.source)}
            <span className="font-semibold text-zinc-500">· {translateUi(REVIEW_REASONS[row.reason]?.[0] || row.reason)}</span>
          </p>
          <p className="mt-0.5 text-[11px] font-bold text-zinc-400">
            {translateUi("Granted")} {formatDateTime(row.grantedAt)} · {translateUi("last reviewed")} {formatRelativeTime(row.lastReviewedAt)}
          </p>
          {row.pendingRevocation ? <p className="mt-1 text-xs font-bold text-amber-800">{translateUi("A revocation is already waiting for a second officer.")}</p> : null}
          {done ? <p role="status" className="mt-1 text-xs font-bold text-emerald-800">{translateUi(done)}</p> : null}
          {error ? <p role="alert" className="mt-1 text-xs font-bold text-red-700">{translateUi(error)}</p> : null}

          {(canDecide || canRevoke) && row.reason !== "renewal" && !row.pendingRevocation && !row.isMe && !done ? (
            mode ? (
              <div className="mt-2 space-y-2">
                <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={1000}
                  placeholder={translateUi(mode === "reconfirm" ? "How you confirmed the account is still authentic (kept in the audit log)" : "Why the badge should be revoked (the person sees this)")}
                  className={`${inputClass} text-xs`} />
                <div className="flex flex-wrap gap-2">
                  {mode === "reconfirm" ? (
                    <button type="button" disabled={busy || Boolean(problem)} onClick={() => run("reconfirm")}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md bg-emerald-700 px-3 text-xs font-black text-white disabled:opacity-40">
                      <ShieldCheck size={14} /> {translateUi("Re-confirm badge")}
                    </button>
                  ) : (
                    <button type="button" disabled={busy || note.trim().length < 5} onClick={() => run("revoke")}
                      className="h-8 rounded-md bg-red-700 px-3 text-xs font-black text-white disabled:opacity-40">{translateUi("Ask a second officer to revoke")}</button>
                  )}
                  <button type="button" onClick={() => { setMode(""); setNote(""); }} className="h-8 rounded-md px-2 text-xs font-bold text-zinc-600 hover:bg-zinc-100">{translateUi("Cancel")}</button>
                </div>
              </div>
            ) : (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {canDecide ? <button type="button" onClick={() => setMode("reconfirm")} className="h-8 rounded-md border border-emerald-200 px-3 text-xs font-black text-emerald-800 hover:bg-emerald-50">{translateUi("Re-confirm")}</button> : null}
                {canRevoke ? <button type="button" onClick={() => setMode("revoke")} className="h-8 rounded-md border border-zinc-200 px-3 text-xs font-black text-red-700 hover:bg-red-50">{translateUi("Revoke")}</button> : null}
              </div>
            )
          ) : null}
        </div>
      </div>
    </li>
  );
}

function Retention({ reloadKey }) {
  useUiLocale();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getExploreRetention()
      .then((result) => { if (active) { setData(result); setError(""); } })
      .catch((problem) => { if (active) setError(inlineErrorMessage(problem, "Unable to load document retention.")); });
    return () => { active = false; };
  }, [reloadKey]);

  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-4">
      <h3 className="text-xs font-black uppercase tracking-wide text-zinc-500">{translateUi("Document clean-up")}</h3>
      <p className="mt-1 text-xs font-semibold text-zinc-500">
        {translateUi("ID documents and selfies are deleted automatically once their retention period ends, every night. The application record stays, without the files.")}
      </p>
      {error ? <p role="alert" className="mt-2 text-sm font-bold text-red-700">{translateUi(error)}</p> : null}
      {data ? (
        <>
          <dl className="mt-3 grid grid-cols-3 gap-2">
            {[["Waiting for deletion", data.scheduled], ["Due now", data.duePurge], ["Deleted, last 30 days", data.purged30Days]].map(([label, value]) => (
              <div key={label} className="rounded-md bg-zinc-50 px-3 py-2">
                <dt className="text-[11px] font-bold text-zinc-500">{translateUi(label)}</dt>
                <dd className="text-lg font-black tabular-nums text-zinc-950">{Number(value) || 0}</dd>
              </div>
            ))}
          </dl>
          {data.lastPurgedAt ? <p className="mt-2 text-[11px] font-bold text-zinc-400">{translateUi("Last deletion")} {formatDateTime(data.lastPurgedAt)}</p> : null}
          {!data.scheduleReady ? (
            <p className="mt-2 flex items-start gap-2 rounded-md bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900">
              <AlertTriangle size={14} className="mt-0.5 flex-none" />
              {translateUi("Automatic deletion is not switched on yet. A technical administrator needs to finish the set-up (the clean-up secret).")}
            </p>
          ) : null}
          {data.duePurge > 0 && data.scheduleReady ? (
            <p className="mt-2 text-xs font-bold text-amber-800">{translateUi("Some files are past their date; they are removed in the next nightly run.")}</p>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

export default function ExploreReviewsDuePanel({ canDecide, canRevoke, onChanged }) {
  useUiLocale();
  const [filter, setFilter] = useState("all");
  const [data, setData] = useState({ counts: {}, rows: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    getExploreReviewsDue(filter)
      .then((result) => { if (active) { setData(result); setError(""); } })
      .catch((problem) => { if (active) setError(inlineErrorMessage(problem, "Unable to load badges due for review.")); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [filter, reloadKey]);

  const counts = data.counts || {};
  const total = (counts.legacy || 0) + (counts.reverify || 0) + (counts.renewal || 0);

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <section className="rounded-lg border border-zinc-200 bg-white">
        <div className="space-y-2 border-b border-zinc-100 p-4">
          <h3 className="text-xs font-black uppercase tracking-wide text-zinc-500">{translateUi("Badges to review")}</h3>
          {counts.overdue ? (
            <p className="flex items-start gap-2 rounded-md bg-red-50 px-3 py-2 text-xs font-bold text-red-800">
              <AlertTriangle size={14} className="mt-0.5 flex-none" />
              {counts.overdue} {translateUi(counts.overdue === 1 ? "badge is past its review date. It stays active until an officer decides." : "badges are past their review date. They stay active until an officer decides.")}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-1" role="group" aria-label={translateUi("Show")}>
            {REVIEW_FILTERS.map(([value, label]) => {
              const count = value === "all" ? total : counts[value] || 0;
              return (
                <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}
                  className={`h-8 rounded-md px-2.5 text-xs font-black ${filter === value ? "bg-zinc-950 text-white" : "text-zinc-600 hover:bg-zinc-100"}`}>
                  {translateUi(label)} <span className="opacity-60">{count}</span>
                </button>
              );
            })}
          </div>
          {filter !== "all" ? <p className="text-xs font-semibold text-zinc-500">{translateUi(REVIEW_REASONS[filter]?.[1] || "")}</p> : null}
        </div>
        {error ? <p role="alert" className="p-4 text-sm font-bold text-red-700">{translateUi(error)}</p> : null}
        {loading && !data.rows.length ? <p className="flex items-center gap-2 p-4 text-sm font-bold text-zinc-500"><LoaderCircle size={16} className="animate-spin" /> {translateUi("Loading…")}</p> : null}
        {!loading && !data.rows.length && !error ? <p className="p-6 text-center text-sm font-bold text-zinc-400">{translateUi("Nothing to review.")}</p> : null}
        <ul className="divide-y divide-zinc-100">
          {data.rows.map((row) => (
            <ReviewRow key={row.credentialId} row={row} canDecide={canDecide} canRevoke={canRevoke} onChanged={() => { setReloadKey((value) => value + 1); onChanged?.(); }} />
          ))}
        </ul>
      </section>
      <div className="space-y-4">
        <Retention reloadKey={reloadKey} />
      </div>
    </div>
  );
}
