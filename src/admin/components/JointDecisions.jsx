import { useEffect, useState } from "react";
import { LoaderCircle, Scale } from "lucide-react";

import TeamRequestCard from "./TeamRequestCard";
import { formatDateTime, formatRelativeTime } from "../adminConfig";
import { dateTimeLocalToIso } from "../adminCaseRules.js";
import { verifiedActionParts } from "../exploreVerificationRules";
import { decideJointDecision, getAccountJointDecisions, proposeJointDecision } from "../teamworkService";
import { DECISION_LABELS, TEAMS, decisionTextReady, viewProgress } from "../teamworkRules";
import { inlineErrorMessage } from "../../Backend/services/friendlyErrorService";
import { uiText as translateUi, useI18n as useUiLocale } from "../../i18n/index.js";

const inputClass = "w-full rounded-md border border-zinc-300 bg-white px-3 text-sm font-medium text-zinc-900 outline-none focus:border-emerald-600";

function Chips({ label, options, selected, onToggle }) {
  return (
    <fieldset>
      <legend className="text-xs font-black text-zinc-700">{translateUi(label)}</legend>
      <div className="mt-1.5 flex flex-wrap gap-2">
        {options.map(([key, name]) => (
          <button key={key} type="button" aria-pressed={selected.includes(key)} onClick={() => onToggle(key)}
            className={`h-9 rounded-md border px-3 text-xs font-black ${selected.includes(key) ? "border-zinc-950 bg-zinc-950 text-white" : "border-zinc-300 bg-white text-zinc-800"}`}>{translateUi(name)}</button>
        ))}
      </div>
    </fieldset>
  );
}

// The teams give their views, a Chief or Super Admin decides.
export function JointDecisionCard({ decision, showPerson = false, onChanged }) {
  useUiLocale();
  const [mode, setMode] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const progress = viewProgress(decision.views);
  const open = decision.status === "open";

  async function decide(action) {
    setBusy(true);
    setError("");
    try {
      const result = await decideJointDecision(decision.id, action, text.trim());
      setMode("");
      setText("");
      if (result?.secondAdmin) setDone("Agreed. This account is verified, so a second Chief or Super Admin must now agree too, on this person's page under Users, in the Account tab.");
      onChanged?.(result);
    } catch (problem) {
      setError(inlineErrorMessage(problem, "Unable to save this decision."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-4" data-joint-decision={decision.id}>
      <div className="flex flex-wrap items-center gap-2">
        <Scale size={16} className="flex-none text-zinc-600" />
        <h3 className="text-sm font-black text-zinc-950">{verifiedActionParts({ status: decision.proposed, sectors: decision.sectors }).map((part) => translateUi(part)).join(" · ")}</h3>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-black ${open ? "bg-amber-50 text-amber-900" : decision.status === "approved" ? "bg-emerald-50 text-emerald-800" : "bg-zinc-100 text-zinc-700"}`}>{translateUi(DECISION_LABELS[decision.status])}</span>
      </div>
      {showPerson ? <p className="mt-1 break-words text-sm font-black text-emerald-800">{decision.displayName} <span className="text-xs font-bold text-zinc-500">{decision.publicUserId}{decision.verified ? ` · ${translateUi("Verified")}` : ""}</span></p> : null}
      <p className="mt-2 whitespace-pre-line break-words text-sm font-medium leading-6 text-zinc-800">{decision.reason}</p>
      <p className="mt-1 text-xs font-semibold text-zinc-500">
        {translateUi("Asked by")} {decision.askedBy} · {formatRelativeTime(decision.createdAt)}{decision.expiresAt ? ` · ${translateUi("until")} ${formatDateTime(decision.expiresAt)}` : ""}
      </p>
      <p className="mt-4 text-xs font-black text-zinc-700">{progress.answered} / {progress.total} {translateUi("teams answered")}</p>
      <div className="mt-2 space-y-2">
        {decision.views.map((view) => <TeamRequestCard key={`${view.id}-${view.answeredAt}`} request={view} withView onChanged={onChanged} />)}
      </div>
      {decision.decidedAt ? (
        <div className="mt-3 border-s-2 border-zinc-900 ps-3">
          <p className="text-xs font-black text-zinc-700">{translateUi(DECISION_LABELS[decision.status])} · {decision.decidedBy} · {formatDateTime(decision.decidedAt)}</p>
          {decision.decisionNote ? <p className="mt-1 whitespace-pre-line break-words text-sm font-medium text-zinc-800">{decision.decisionNote}</p> : null}
        </div>
      ) : null}
      {done ? <p role="status" className="mt-3 rounded-md bg-sky-50 px-3 py-2 text-xs font-bold leading-5 text-sky-900">{translateUi(done)}</p> : null}
      {decision.canDecide && !mode ? (
        <div className="mt-4 flex flex-wrap gap-2 border-t border-zinc-100 pt-3">
          <button type="button" onClick={() => setMode("approve")} className="h-10 rounded-md bg-red-700 px-3 text-xs font-black text-white">{translateUi("Agree")}</button>
          <button type="button" onClick={() => setMode("decline")} className="h-10 rounded-md border border-zinc-300 bg-white px-3 text-xs font-black text-zinc-800">{translateUi("Decline")}</button>
        </div>
      ) : null}
      {decision.canDecide && mode ? (
        <div className="mt-4 space-y-2 border-t border-zinc-100 pt-3">
          {mode === "approve" && progress.waiting.length ? <p className="text-xs font-bold text-amber-900">{translateUi("Not answered yet")}: {progress.waiting.join(", ")}</p> : null}
          {mode === "approve" && decision.verified && decision.proposed !== "warned" ? <p className="text-xs font-bold leading-5 text-sky-900">{translateUi("This account is verified. After you, a second Chief or Super Admin must also agree.")}</p> : null}
          <label className="block">
            <span className="mb-1 block text-xs font-black text-zinc-700">{translateUi(mode === "approve" ? "Message the person will receive" : "Reason for the teams")}</span>
            <textarea value={text} onChange={(event) => setText(event.target.value)} rows={3} maxLength={1000} className={`${inputClass} resize-none py-2`} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy || !decisionTextReady(mode, text)} onClick={() => decide(mode)} className={`inline-flex h-10 items-center gap-2 rounded-md px-3 text-xs font-black text-white disabled:opacity-40 ${mode === "approve" ? "bg-red-700" : "bg-zinc-950"}`}>
              {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} {translateUi(mode === "approve" ? "Agree and send" : "Decline")}
            </button>
            <button type="button" disabled={busy} onClick={() => { setMode(""); setError(""); }} className="h-10 rounded-md px-3 text-xs font-black text-zinc-700">{translateUi("Cancel")}</button>
          </div>
        </div>
      ) : null}
      {open && !decision.canDecide ? <p className="mt-3 text-xs font-semibold text-zinc-600">{translateUi("A Chief or Super Admin decides after reading the teams' views.")}</p> : null}
      {open && decision.mine ? <button type="button" disabled={busy} onClick={() => decide("cancel")} className="mt-2 h-8 text-xs font-black text-zinc-600 underline disabled:opacity-40">{translateUi("Take my proposal back")}</button> : null}
      {error ? <p role="alert" className="mt-2 text-sm font-bold text-red-700">{translateUi(error)}</p> : null}
    </section>
  );
}

function ProposeForm({ userId, caseId, onDone, onCancel }) {
  useUiLocale();
  const [form, setForm] = useState({ status: "restricted", sectors: ["explore"], teams: [], reason: "", expiresAt: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const toggle = (field) => (key) => setForm((current) => ({ ...current, [field]: current[field].includes(key) ? current[field].filter((item) => item !== key) : [...current[field], key] }));
  const ready = form.reason.trim().length >= 10 && form.teams.length && (form.status !== "restricted" || form.sectors.length);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      onDone(await proposeJointDecision({
        userId, caseId, status: form.status, reason: form.reason.trim(), teams: form.teams,
        sectors: form.status === "restricted" ? form.sectors : ["all"], expiresAt: ["restricted", "suspended"].includes(form.status) ? dateTimeLocalToIso(form.expiresAt) : null,
      }));
    } catch (problem) {
      setError(inlineErrorMessage(problem, "Unable to ask the teams."));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded-lg border border-zinc-200 bg-zinc-50 p-4" data-joint-form>
      <label className="block">
        <span className="mb-1.5 block text-xs font-black text-zinc-700">{translateUi("What do you propose?")}</span>
        <select value={form.status} onChange={(event) => setForm((current) => ({ ...current, status: event.target.value }))} className={`${inputClass} h-11 font-bold`}>
          <option value="warned">{translateUi("Warn the person")}</option>
          <option value="restricted">{translateUi("Close some sections")}</option>
          <option value="suspended">{translateUi("Suspend the whole account")}</option>
          <option value="banned">{translateUi("Ban the account for good")}</option>
        </select>
      </label>
      {form.status === "restricted" ? <Chips label="Sections to close" options={TEAMS} selected={form.sectors} onToggle={toggle("sectors")} /> : null}
      {["restricted", "suspended"].includes(form.status) ? (
        <label className="block">
          <span className="mb-1.5 block text-xs font-black text-zinc-700">{translateUi("Until (leave empty for no end date)")}</span>
          <input type="datetime-local" value={form.expiresAt} onChange={(event) => setForm((current) => ({ ...current, expiresAt: event.target.value }))} className={`${inputClass} h-11`} />
        </label>
      ) : null}
      <Chips label="Teams to ask" options={TEAMS} selected={form.teams} onToggle={toggle("teams")} />
      <label className="block">
        <span className="mb-1.5 block text-xs font-black text-zinc-700">{translateUi("Why? (only for the teams, the person never sees this)")}</span>
        <textarea value={form.reason} onChange={(event) => setForm((current) => ({ ...current, reason: event.target.value }))} rows={3} maxLength={1000} className={`${inputClass} resize-none py-2`} />
      </label>
      {error ? <p role="alert" className="text-sm font-bold text-red-700">{translateUi(error)}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy || !ready} className="inline-flex h-10 items-center gap-2 rounded-md bg-emerald-700 px-3 text-xs font-black text-white disabled:opacity-40">{busy ? <LoaderCircle size={14} className="animate-spin" /> : null} {translateUi("Ask the teams")}</button>
        <button type="button" disabled={busy} onClick={onCancel} className="h-10 rounded-md px-3 text-xs font-black text-zinc-700">{translateUi("Cancel")}</button>
      </div>
    </form>
  );
}

// The joint decisions of one account: on its page, and in a case about it.
export default function JointDecisions({ userId, caseId = null, onChanged }) {
  useUiLocale();
  const [data, setData] = useState(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");

  function load() {
    return getAccountJointDecisions(userId)
      .then((value) => { setData(value); setError(""); })
      .catch((problem) => setError(inlineErrorMessage(problem, "Unable to load joint decisions.")));
  }
  useEffect(() => { setData(null); setAdding(false); load(); }, [userId]); // eslint-disable-line react-hooks/exhaustive-deps

  function changed() {
    setAdding(false);
    load();
    onChanged?.();
  }

  if (error) return <p role="alert" className="text-sm font-bold text-red-700">{translateUi(error)}</p>;
  if (!data) return <p className="flex items-center gap-2 py-4 text-sm font-bold text-zinc-500"><LoaderCircle size={16} className="animate-spin" /> {translateUi("Loading…")}</p>;
  const hasOpen = data.rows.some((row) => row.status === "open");
  return (
    <div className="space-y-4" data-joint-decisions>
      <p className="text-sm font-medium leading-6 text-zinc-600">{translateUi("For an account that several teams deal with. Each team gives its view, then a Chief or Super Admin decides.")}</p>
      {data.canPropose && !hasOpen && !adding ? <button type="button" onClick={() => setAdding(true)} className="h-10 rounded-lg border border-zinc-300 bg-white px-3 text-sm font-black text-zinc-800 hover:bg-zinc-50">{translateUi("Propose a joint decision")}</button> : null}
      {adding ? <ProposeForm userId={userId} caseId={caseId} onDone={changed} onCancel={() => setAdding(false)} /> : null}
      {data.rows.map((row) => <JointDecisionCard key={row.id} decision={row} onChanged={changed} />)}
    </div>
  );
}
