import { useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";

import { formatDateTime, formatRelativeTime } from "../adminConfig";
import { decideExploreBadgeRemoval, getExploreBadgeRemovals } from "../exploreVerificationAdminService";
import { REMOVAL_FILTERS, REMOVAL_REASON_LABELS, REMOVAL_STATUS_LABELS, SECTOR_LABELS } from "../exploreVerificationRules";
import { VerificationBadgeIcon } from "../../components/Explore/shared/verification/VerificationBadge";
import { Avatar } from "./ExploreDirectVerificationPanel";
import { inlineErrorMessage } from "../../Backend/services/friendlyErrorService";
import { uiText as translateUi, useI18n as useUiLocale } from "../../i18n/index.js";

// People who asked for their own badge to be taken off. The badge stays until
// an officer answers here.

const STATUS_TONES = { pending: "bg-amber-50 text-amber-800", approved: "bg-emerald-50 text-emerald-800", declined: "bg-red-50 text-red-800" };
const DONE = { approve: "The badge was removed. The person was told.", decline: "Declined. The badge stays and the person was told why." };

function RemovalRow({ row, onChanged }) {
  useUiLocale();
  const [mode, setMode] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const name = row.displayName || row.username || row.publicUserId;

  async function decide() {
    setBusy(true);
    setError("");
    try {
      await decideExploreBadgeRemoval(row.id, mode, note.trim());
      onChanged(`${name}: ${translateUi(DONE[mode])}`);
      setMode("");
    } catch (problem) {
      setError(inlineErrorMessage(problem, "Unable to answer this request."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="px-4 py-4" data-badge-removal-row={row.id}>
      <div className="flex items-start gap-3">
        <Avatar account={{ displayName: name, avatarUrl: row.avatarUrl }} size={40} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <p className="flex min-w-0 items-center gap-1.5 break-words text-sm font-black text-zinc-950">
              <span className="min-w-0">{name}</span> <VerificationBadgeIcon category={row.category} size={16} />
            </p>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-black ${STATUS_TONES[row.status] || "bg-zinc-100 text-zinc-700"}`}>{translateUi(REMOVAL_STATUS_LABELS[row.status] || row.status)}</span>
          </div>
          <p className="mt-0.5 truncate text-xs font-semibold text-zinc-500">{row.username ? `@${row.username} · ` : ""}{row.publicUserId} · {formatRelativeTime(row.createdAt)}</p>
          <dl className="mt-2 grid gap-x-4 gap-y-1 text-xs sm:grid-cols-[auto_minmax(0,1fr)]">
            <dt className="font-bold text-zinc-500">{translateUi("Badge")}</dt>
            <dd className="break-words font-semibold text-zinc-900">
              {translateUi(SECTOR_LABELS[row.category] || "Standard")}{row.position ? ` · ${[row.position, row.institution].filter(Boolean).join(", ")}` : ""}{row.verifiedSince ? ` · ${translateUi("since")} ${formatDateTime(row.verifiedSince)}` : ""}
            </dd>
            <dt className="font-bold text-zinc-500">{translateUi("Why")}</dt>
            <dd className="font-bold text-zinc-900">{translateUi(REMOVAL_REASON_LABELS[row.reason] || row.reason)}</dd>
            <dt className="font-bold text-zinc-500">{translateUi("In their words")}</dt>
            <dd className="break-words font-semibold text-zinc-900">{row.details}</dd>
            {row.note ? (
              <>
                <dt className="font-bold text-zinc-500">{translateUi("Officer's note")}</dt>
                <dd className="break-words font-semibold text-zinc-900">{row.note}</dd>
              </>
            ) : null}
          </dl>
          {row.decidedAt ? <p className="mt-2 text-[11px] font-bold text-zinc-400">{row.decidedBy} · {formatDateTime(row.decidedAt)}</p> : null}
          {error ? <p role="alert" className="mt-2 text-xs font-bold text-red-700">{translateUi(error)}</p> : null}

          {mode ? (
            <div className="mt-3 space-y-2">
              {mode === "approve" ? <p className="text-xs font-bold text-zinc-700">{translateUi("The badge leaves their profile, posts and comments at once. To get it back they must be verified again.")}</p> : null}
              <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={500} aria-label={translateUi("Note")}
                placeholder={translateUi(mode === "decline" ? "Why it stays (the person sees this)" : "Note for the person (optional)")}
                className="w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm font-semibold text-zinc-900 outline-none focus:border-emerald-600" />
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy || (mode === "decline" && note.trim().length < 5)} onClick={decide} className="h-9 rounded-md bg-red-700 px-3 text-xs font-black text-white disabled:opacity-40">{translateUi(mode === "approve" ? "Remove the badge" : "Decline the request")}</button>
                <button type="button" disabled={busy} onClick={() => setMode("")} className="h-9 rounded-md px-2 text-xs font-bold text-zinc-600 hover:bg-zinc-100">{translateUi("Cancel")}</button>
              </div>
            </div>
          ) : row.canDecide ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={() => setMode("approve")} className="h-9 rounded-md bg-zinc-950 px-3 text-xs font-black text-white">{translateUi("Remove the badge")}</button>
              <button type="button" onClick={() => setMode("decline")} className="h-9 rounded-md border border-zinc-200 px-3 text-xs font-black text-red-700 hover:bg-red-50">{translateUi("Decline")}</button>
            </div>
          ) : null}
        </div>
      </div>
    </li>
  );
}

export default function ExploreBadgeRemovalsPanel({ onChanged, reloadKey: outerKey = 0 }) {
  useUiLocale();
  const [filter, setFilter] = useState("pending");
  const [data, setData] = useState({ counts: {}, rows: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    getExploreBadgeRemovals(filter)
      .then((result) => { if (active) { setData(result); setError(""); } })
      .catch((problem) => { if (active) setError(inlineErrorMessage(problem, "Unable to load badge removal requests.")); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [filter, reloadKey, outerKey]);

  return (
    <section className="rounded-lg border border-zinc-200 bg-white">
      <div className="space-y-2 border-b border-zinc-100 p-4">
        <h3 className="text-xs font-black uppercase tracking-wide text-zinc-500">{translateUi("Badge removal requests")}</h3>
        <p className="max-w-3xl text-xs font-semibold leading-5 text-zinc-500">{translateUi("People cannot take off or hide their own badge. They ask here, and the badge stays until you answer.")}</p>
        <div className="flex flex-wrap gap-1" role="group" aria-label={translateUi("Show")}>
          {REMOVAL_FILTERS.map(([value, label]) => (
            <button key={value} type="button" aria-pressed={filter === value} onClick={() => { setData((current) => ({ ...current, rows: [] })); setNotice(""); setFilter(value); }}
              className={`h-8 rounded-md px-2.5 text-xs font-black ${filter === value ? "bg-zinc-950 text-white" : "text-zinc-600 hover:bg-zinc-100"}`}>
              {translateUi(label)} <span className="opacity-60">{data.counts?.[value] || 0}</span>
            </button>
          ))}
        </div>
      </div>
      {notice ? <p role="status" className="break-words bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-900">{notice}</p> : null}
      {error ? <p role="alert" className="p-4 text-sm font-bold text-red-700">{translateUi(error)}</p> : null}
      {loading && !data.rows.length ? <p className="flex items-center gap-2 p-4 text-sm font-bold text-zinc-500"><LoaderCircle size={16} className="animate-spin" /> {translateUi("Loading…")}</p> : null}
      {!loading && !data.rows.length && !error ? <p className="p-6 text-center text-sm font-bold text-zinc-400">{translateUi(filter === "pending" ? "No requests are waiting." : "Nothing here yet.")}</p> : null}
      <ul className="divide-y divide-zinc-100">
        {data.rows.map((row) => <RemovalRow key={row.id} row={row} onChanged={(message) => { setNotice(message); setReloadKey((value) => value + 1); onChanged?.(); }} />)}
      </ul>
    </section>
  );
}
