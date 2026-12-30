import { useEffect, useState } from "react";
import { ArrowRight, FileText, ImageIcon, LoaderCircle, X } from "lucide-react";

import { formatDateTime, formatRelativeTime } from "../adminConfig";
import { decideExploreNameChange, exploreEvidenceUrl, getExploreNameChanges } from "../exploreVerificationAdminService";
import { NAME_FILTERS, NAME_REASON_LABELS, NAME_STATUS_LABELS, formatBytes } from "../exploreVerificationRules";
import { Avatar } from "./ExploreDirectVerificationPanel";
import { inlineErrorMessage } from "../../Backend/services/friendlyErrorService";
import { uiText as translateUi, useI18n as useUiLocale } from "../../i18n/index.js";

// New names on verified accounts. A different name waits here; small changes
// were instant and are listed so an officer can put one back.

const STATUS_TONES = {
  pending: "bg-amber-50 text-amber-800",
  approved: "bg-emerald-50 text-emerald-800",
  declined: "bg-red-50 text-red-800",
  undone: "bg-red-50 text-red-800",
};

const DONE = { approve: "Approved. The new name is live.", decline: "Declined. The person was told why.", undo: "The earlier name is back." };

// Photos or PDFs the person added. Only officers who may open identity
// documents get the files; the others see how many there are.
function ProofFiles({ row }) {
  useUiLocale();
  const [opening, setOpening] = useState("");
  const [photo, setPhoto] = useState(null);
  const [error, setError] = useState("");
  const files = row.proof || [];
  if (!row.proofCount) return null;

  async function open(file) {
    setOpening(file.id);
    setError("");
    try {
      const url = await exploreEvidenceUrl(file.storagePath);
      if (String(file.mimeType).startsWith("image/")) setPhoto({ id: file.id, url });
      else window.open(url, "_blank", "noopener,noreferrer");
    } catch (problem) {
      setError(inlineErrorMessage(problem, "This file could not be opened."));
    } finally {
      setOpening("");
    }
  }

  return (
    <div className="mt-3" data-name-proof-files>
      <p className="text-xs font-bold text-zinc-600">{translateUi("Proof sent with the name")}</p>
      {files.length ? (
        <ul className="mt-1.5 space-y-1.5">
          {files.map((file) => {
            const Icon = String(file.mimeType).startsWith("image/") ? ImageIcon : FileText;
            return (
              <li key={file.id} className="flex items-center gap-3 rounded-md border border-zinc-200 px-3 py-2">
                <Icon size={16} className="flex-none text-zinc-400" />
                <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-zinc-600">{String(file.mimeType).split("/")[1]?.toUpperCase()} · {formatBytes(file.sizeBytes)}</span>
                {file.status === "active" && file.storagePath ? (
                  <button type="button" disabled={opening === file.id} onClick={() => open(file)} className="flex-none rounded-md border border-zinc-200 px-3 py-1.5 text-xs font-black text-zinc-800 hover:bg-zinc-50 disabled:opacity-50">
                    {opening === file.id ? <LoaderCircle size={14} className="animate-spin" /> : translateUi("Open")}
                  </button>
                ) : <span className="flex-none text-[11px] font-bold text-zinc-400">{translateUi("Deleted after the retention period")}</span>}
              </li>
            );
          })}
        </ul>
      ) : <p className="mt-0.5 text-xs font-semibold text-zinc-500">{row.proofCount} · {translateUi("No access")}</p>}
      {photo ? (
        <figure className="relative mt-2 inline-block">
          <img src={photo.url} alt={translateUi("Proof sent with the name")} referrerPolicy="no-referrer" className="max-h-96 max-w-full rounded-md bg-zinc-100 object-contain" />
          <button type="button" onClick={() => setPhoto(null)} aria-label={translateUi("Close")} className="absolute end-2 top-2 grid h-8 w-8 place-items-center rounded-full bg-zinc-950/80 text-white"><X size={16} /></button>
        </figure>
      ) : null}
      {error ? <p role="alert" className="mt-1 text-xs font-bold text-red-700">{translateUi(error)}</p> : null}
    </div>
  );
}

function NameRow({ row, onChanged }) {
  useUiLocale();
  const [mode, setMode] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function decide(action) {
    setBusy(true);
    setError("");
    try {
      await decideExploreNameChange(row.id, action, note.trim());
      setMode("");
      onChanged(`${row.newName}: ${translateUi(DONE[action])}`);
    } catch (problem) {
      setError(inlineErrorMessage(problem, "Unable to answer this name change."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="px-4 py-4" data-name-change-row={row.id}>
      <div className="flex items-start gap-3">
        <Avatar account={{ displayName: row.oldName, avatarUrl: row.avatarUrl }} size={40} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 break-words text-sm font-black text-zinc-950">
              <span className="font-semibold text-zinc-500">{row.oldName}</span>
              <ArrowRight size={14} className="flex-none text-zinc-400 rtl:rotate-180" />
              <span>{row.newName}</span>
            </p>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-black ${STATUS_TONES[row.status] || "bg-sky-50 text-sky-800"}`}>{translateUi(NAME_STATUS_LABELS[row.status] || row.status)}</span>
          </div>
          <p className="mt-0.5 truncate text-xs font-semibold text-zinc-500">{row.username ? `@${row.username} · ` : ""}{row.publicUserId} · {formatRelativeTime(row.createdAt)}</p>
          <dl className="mt-2 grid gap-x-4 gap-y-1 text-xs sm:grid-cols-[auto_minmax(0,1fr)]">
            <dt className="font-bold text-zinc-500">{translateUi(row.status === "instant" ? "Why it was instant" : "Why it waits")}</dt>
            <dd className="font-bold text-zinc-900">{translateUi(NAME_REASON_LABELS[row.reason] || row.reason)}</dd>
            {row.status !== "instant" ? (
              <>
                <dt className="font-bold text-zinc-500">{translateUi("The person's reason")}</dt>
                <dd className={`break-words font-semibold ${row.userReason ? "text-zinc-900" : "text-zinc-400"}`}>{row.userReason || translateUi("Not given yet")}</dd>
              </>
            ) : null}
            <dt className="font-bold text-zinc-500">{translateUi("Name on approved ID")}</dt>
            <dd className={`break-words font-semibold ${row.legalName ? "text-zinc-900" : "text-zinc-400"}`}>{row.legalName || translateUi("No ID on record")}</dd>
            {row.note ? (
              <>
                <dt className="font-bold text-zinc-500">{translateUi("Officer's note")}</dt>
                <dd className="break-words font-semibold text-zinc-900">{row.note}</dd>
              </>
            ) : null}
          </dl>
          {row.newAvatarUrl ? (
            <figure className="mt-3 flex items-center gap-3">
              <img src={row.newAvatarUrl} alt="" className="h-20 w-20 rounded-lg bg-zinc-100 object-cover" />
              <figcaption className="text-xs font-bold text-zinc-600">{translateUi("New photo sent with the name")}</figcaption>
            </figure>
          ) : null}
          <ProofFiles row={row} />
          {row.decidedAt ? <p className="mt-2 text-[11px] font-bold text-zinc-400">{row.decidedBy} · {formatDateTime(row.decidedAt)}</p> : null}
          {error ? <p role="alert" className="mt-2 text-xs font-bold text-red-700">{translateUi(error)}</p> : null}

          {mode ? (
            <div className="mt-3 space-y-2">
              <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={500} aria-label={translateUi("Reason")}
                placeholder={translateUi("Why (the person sees this)")}
                className="w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm font-semibold text-zinc-900 outline-none focus:border-emerald-600" />
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy || note.trim().length < 5} onClick={() => decide(mode)} className="h-9 rounded-md bg-red-700 px-3 text-xs font-black text-white disabled:opacity-40">{translateUi(mode === "undo" ? "Put the earlier name back" : "Decline the name")}</button>
                <button type="button" onClick={() => setMode("")} className="h-9 rounded-md px-2 text-xs font-bold text-zinc-600 hover:bg-zinc-100">{translateUi("Cancel")}</button>
              </div>
            </div>
          ) : row.canDecide || row.canUndo ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {row.canDecide ? <button type="button" disabled={busy} onClick={() => decide("approve")} className="h-9 rounded-md bg-emerald-700 px-3 text-xs font-black text-white disabled:opacity-40">{translateUi("Approve")}</button> : null}
              {row.canDecide ? <button type="button" onClick={() => setMode("decline")} className="h-9 rounded-md border border-zinc-200 px-3 text-xs font-black text-red-700 hover:bg-red-50">{translateUi("Decline")}</button> : null}
              {row.canUndo ? <button type="button" onClick={() => setMode("undo")} className="h-9 rounded-md border border-zinc-200 px-3 text-xs font-black text-zinc-800 hover:bg-zinc-50">{translateUi("Put the earlier name back")}</button> : null}
            </div>
          ) : null}
        </div>
      </div>
    </li>
  );
}

export default function ExploreNameChangesPanel({ onChanged, reloadKey: outerKey = 0 }) {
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
    getExploreNameChanges(filter)
      .then((result) => { if (active) { setData(result); setError(""); } })
      .catch((problem) => { if (active) setError(inlineErrorMessage(problem, "Unable to load name changes.")); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [filter, reloadKey, outerKey]);

  return (
    <section className="rounded-lg border border-zinc-200 bg-white">
      <div className="space-y-2 border-b border-zinc-100 p-4">
        <h3 className="text-xs font-black uppercase tracking-wide text-zinc-500">{translateUi("Name changes")}</h3>
        <p className="max-w-3xl text-xs font-semibold leading-5 text-zinc-500">{translateUi("A different name on a verified account waits here. Photos and small corrections are instant.")}</p>
        <div className="flex flex-wrap gap-1" role="group" aria-label={translateUi("Show")}>
          {NAME_FILTERS.map(([value, label]) => (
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
      {!loading && !data.rows.length && !error ? <p className="p-6 text-center text-sm font-bold text-zinc-400">{translateUi(filter === "pending" ? "No names are waiting." : "Nothing here yet.")}</p> : null}
      <ul className="divide-y divide-zinc-100">
        {data.rows.map((row) => <NameRow key={row.id} row={row} onChanged={(message) => { setNotice(message); setReloadKey((value) => value + 1); onChanged?.(); }} />)}
      </ul>
    </section>
  );
}
