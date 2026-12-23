import { useState } from "react";
import { AtSign, LoaderCircle, UsersRound, X } from "lucide-react";

import TeamRequestCard from "./TeamRequestCard";
import { formatDateTime, titleCase } from "../adminConfig";
import { askTeam, handOverCase } from "../teamworkService";
import { teamName } from "../teamworkRules";
import { inlineErrorMessage } from "../../Backend/services/friendlyErrorService";
import { uiText as translateUi, useI18n as useUiLocale } from "../../i18n/index.js";

// Work on a case together: ask another team, or hand a support case over.
export function CaseTeams({ teamwork, onChanged, onHandedOver }) {
  useUiLocale();
  const [mode, setMode] = useState("");
  const [team, setTeam] = useState(teamwork.teams[0] || "");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const handing = mode === "hand";

  async function send() {
    setBusy(true);
    setError("");
    try {
      if (handing) onHandedOver?.(await handOverCase(teamwork.case.id, team, text.trim()));
      else onChanged(await askTeam(teamwork.case.id, team, text.trim()));
      setMode("");
      setText("");
    } catch (problem) {
      setError(inlineErrorMessage(problem, "Unable to ask this team."));
    } finally {
      setBusy(false);
    }
  }

  if (!teamwork.canAsk && !teamwork.requests.length) return null;
  return (
    <section className="border-b border-zinc-200 p-4 sm:p-6" data-case-teams>
      <h3 className="flex items-center gap-2 text-sm font-black text-zinc-950"><UsersRound size={16} /> {translateUi("Work with another team")}</h3>
      {teamwork.requests.length ? (
        <div className="mt-3 space-y-3">
          {teamwork.requests.map((request) => <TeamRequestCard key={`${request.id}-${request.status}`} request={request} canWithdraw={teamwork.canAsk} onChanged={onChanged} />)}
        </div>
      ) : null}
      {teamwork.canAsk && !mode ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={() => setMode("ask")} className="h-10 rounded-lg border border-zinc-300 bg-white px-3 text-sm font-black text-zinc-800 hover:bg-zinc-50">{translateUi("Ask a team")}</button>
          {teamwork.canHandOver ? <button type="button" onClick={() => setMode("hand")} className="h-10 rounded-lg border border-zinc-300 bg-white px-3 text-sm font-black text-zinc-800 hover:bg-zinc-50">{translateUi("Hand over the case")}</button> : null}
        </div>
      ) : null}
      {mode ? (
        <div className="mt-3 rounded-lg border border-zinc-200 bg-zinc-50 p-3">
          <p className="text-xs font-semibold leading-5 text-zinc-700">
            {translateUi(handing
              ? "The team takes over this case with its notes and history. Your team may no longer see it."
              : "The team sees the title, description, notes and history. Documents and private details stay with your team.")}
          </p>
          <div role="radiogroup" aria-label={translateUi("Team")} className="mt-3 flex flex-wrap gap-2">
            {teamwork.teams.map((key) => (
              <button key={key} type="button" role="radio" aria-checked={team === key} onClick={() => setTeam(key)}
                className={`h-9 rounded-md border px-3 text-xs font-black ${team === key ? "border-zinc-950 bg-zinc-950 text-white" : "border-zinc-300 bg-white text-zinc-800"}`}>{teamName(key)}</button>
            ))}
          </div>
          <textarea value={text} onChange={(event) => setText(event.target.value)} rows={3} maxLength={1000} aria-label={translateUi(handing ? "Note for the team" : "Your question")}
            placeholder={translateUi(handing ? "What should the team know?" : "What do you need from this team?")}
            className="mt-3 w-full resize-none rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm font-medium text-zinc-900 outline-none focus:border-emerald-600" />
          {error ? <p role="alert" className="mt-1 text-sm font-bold text-red-700">{translateUi(error)}</p> : null}
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={busy || text.trim().length < 5} onClick={send} className="inline-flex h-10 items-center gap-2 rounded-md bg-emerald-700 px-3 text-xs font-black text-white disabled:opacity-40">
              {busy ? <LoaderCircle size={14} className="animate-spin" /> : null} {translateUi(handing ? "Hand over" : "Send question")}
            </button>
            <button type="button" disabled={busy} onClick={() => { setMode(""); setError(""); }} className="h-10 rounded-md px-3 text-xs font-black text-zinc-700">{translateUi("Cancel")}</button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

// Colleagues who may see the case; each one chosen gets an alert with the note.
export function MentionPicker({ colleagues, selected, onChange }) {
  useUiLocale();
  if (!colleagues.length) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2" data-mentions>
      {colleagues.filter((person) => selected.includes(person.id)).map((person) => (
        <button key={person.id} type="button" aria-label={`${translateUi("Remove")} ${person.name}`} onClick={() => onChange(selected.filter((id) => id !== person.id))}
          className="inline-flex h-9 items-center gap-1 rounded-full bg-sky-50 px-3 text-xs font-black text-sky-900">@{person.name} <X size={13} /></button>
      ))}
      <label className="relative inline-flex h-9 items-center gap-1 rounded-full border border-zinc-300 bg-white px-3 text-xs font-black text-zinc-700">
        <AtSign size={14} /> {translateUi("Mention a colleague")}
        <select value="" onChange={(event) => { if (event.target.value) onChange([...selected, event.target.value]); }} aria-label={translateUi("Mention a colleague")} className="absolute inset-0 w-full cursor-pointer opacity-0">
          <option value="">{translateUi("Choose")}</option>
          {colleagues.filter((person) => !selected.includes(person.id)).map((person) => <option key={person.id} value={person.id}>{person.name} · {person.role}</option>)}
        </select>
      </label>
    </div>
  );
}

export function CaseNoteList({ notes }) {
  useUiLocale();
  return notes.map((note) => (
    <article key={note.id} className="border-s-2 border-emerald-500 ps-3" data-case-note={note.id}>
      <p className="whitespace-pre-line break-words text-sm font-medium leading-6 text-zinc-800">{note.body}</p>
      {note.mentions.length ? <p className="mt-1 text-xs font-black text-sky-800">{note.mentions.map((name) => `@${name}`).join("  ")}</p> : null}
      <p className="mt-1 text-xs font-semibold text-zinc-500">{note.author} · {formatDateTime(note.createdAt)}{note.visibility !== "internal" ? ` · ${translateUi(titleCase(note.visibility))}` : ""}</p>
    </article>
  ));
}
