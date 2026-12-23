import { useEffect, useState } from "react";
import { LoaderCircle, X } from "lucide-react";

import { CaseNoteList, CaseTeams, MentionPicker } from "./CaseTeams";
import { caseStatusLabel, formatCaseNumber, formatDateTime } from "../adminConfig";
import { addTeamCaseNote, getCaseTeamwork } from "../teamworkService";
import { teamName } from "../teamworkRules";
import { inlineErrorMessage } from "../../Backend/services/friendlyErrorService";
import { uiText as translateUi, useI18n as useUiLocale } from "../../i18n/index.js";

// What a team sees of another team's case it was asked about: no documents and
// no private fields, but the question, the notes and the history.
export default function TeamCaseDrawer({ caseId, onClose, onChanged }) {
  useUiLocale();
  const [data, setData] = useState(null);
  const [note, setNote] = useState("");
  const [mentions, setMentions] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setData(null);
    setError("");
    getCaseTeamwork(caseId)
      .then((value) => { if (active) setData(value); })
      .catch((problem) => { if (active) setError(inlineErrorMessage(problem, "Unable to open this case.")); });
    return () => { active = false; };
  }, [caseId]);
  useEffect(() => {
    const close = (event) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [onClose]);

  function update(value) {
    setData(value);
    onChanged?.();
  }

  async function saveNote() {
    setBusy(true);
    setError("");
    try {
      setData(await addTeamCaseNote(caseId, note.trim(), mentions));
      setNote("");
      setMentions([]);
    } catch (problem) {
      setError(inlineErrorMessage(problem, "Unable to add the note."));
    } finally {
      setBusy(false);
    }
  }

  const item = data?.case;
  return (
    <div className="fixed inset-0 z-[70]" role="dialog" aria-modal="true" aria-label={translateUi("Case from another team")} data-team-case>
      <button type="button" aria-label={translateUi("Close")} onClick={onClose} className="absolute inset-0 bg-zinc-950/45" />
      <aside className="absolute inset-y-0 end-0 flex w-full max-w-2xl flex-col bg-white shadow-2xl">
        <header className="flex min-h-16 items-center justify-between gap-3 border-b border-zinc-200 px-4 sm:px-6">
          <div>
            <p className="text-xs font-black text-emerald-800">{item ? `${formatCaseNumber(item.number)} · ${teamName(item.team)}` : ""}</p>
            <h2 className="mt-1 text-base font-black text-zinc-950">{translateUi("Case from another team")}</h2>
          </div>
          <button type="button" aria-label={translateUi("Close")} onClick={onClose} className="grid h-10 w-10 place-items-center rounded-md text-zinc-500 hover:bg-zinc-100"><X size={20} /></button>
        </header>
        <div className="kuntai-scrollbar-none flex-1 overflow-y-auto">
          {!data && !error ? <p className="flex items-center gap-2 p-6 text-sm font-bold text-zinc-500"><LoaderCircle size={16} className="animate-spin" /> {translateUi("Loading…")}</p> : null}
          {item ? (
            <>
              <section className="border-b border-zinc-200 p-4 sm:p-6">
                <h1 className="break-words text-xl font-black text-zinc-950">{item.title}</h1>
                {item.about ? <p className="mt-1 text-sm font-black text-emerald-800">{translateUi("About")} {item.about} · {item.aboutId}</p> : null}
                {item.description ? <p className="mt-2 whitespace-pre-line break-words text-sm font-medium leading-6 text-zinc-700">{item.description}</p> : null}
                <p className="mt-3 text-xs font-bold text-zinc-500">{caseStatusLabel(item.status)} · {formatDateTime(item.createdAt)}</p>
              </section>
              <CaseTeams teamwork={data} onChanged={update} />
              <section className="border-b border-zinc-200 p-4 sm:p-6">
                <h3 className="text-sm font-black text-zinc-950">{translateUi("Notes")}</h3>
                {data.canNote ? (
                  <div className="mt-3">
                    <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={4000} aria-label={translateUi("Write a note")} placeholder={translateUi("Write a note for both teams")}
                      className="w-full resize-none rounded-md border border-zinc-300 px-3 py-2 text-sm font-medium text-zinc-900 outline-none focus:border-emerald-600" />
                    <MentionPicker colleagues={data.colleagues} selected={mentions} onChange={setMentions} />
                    <button type="button" disabled={busy || !note.trim()} onClick={saveNote} className="mt-2 h-10 rounded-lg border border-zinc-300 px-3 text-sm font-black text-zinc-800 disabled:opacity-40">{translateUi("Add note")}</button>
                  </div>
                ) : null}
                <div className="mt-4 space-y-3">
                  <CaseNoteList notes={data.notes} />
                  {!data.notes.length ? <p className="text-sm font-medium text-zinc-500">{translateUi("No notes yet.")}</p> : null}
                </div>
              </section>
              <section className="p-4 sm:p-6">
                <h3 className="text-sm font-black text-zinc-950">{translateUi("History")}</h3>
                <ul className="mt-3 space-y-2">
                  {data.history.map((entry) => <li key={entry.id} className="text-sm font-medium text-zinc-700">{translateUi(entry.summary)} <span className="text-xs font-semibold text-zinc-500">{[entry.by, formatDateTime(entry.at)].filter(Boolean).join(" · ")}</span></li>)}
                </ul>
              </section>
            </>
          ) : null}
        </div>
        {error ? <p role="alert" className="border-t border-red-200 bg-red-50 px-4 py-3 text-sm font-bold text-red-700 sm:px-6">{translateUi(error)}</p> : null}
      </aside>
    </div>
  );
}
