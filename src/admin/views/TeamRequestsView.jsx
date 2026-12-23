import { ChevronRight, Inbox, LoaderCircle } from "lucide-react";
import { useState } from "react";

import { JointDecisionCard } from "../components/JointDecisions";
import { formatCaseNumber, formatRelativeTime } from "../adminConfig";
import { teamName } from "../teamworkRules";
import { PageHeading } from "./AdminViews";
import { uiText as translateUi, useI18n as useUiLocale } from "../../i18n/index.js";

function CaseRow({ row, onOpen }) {
  useUiLocale();
  return (
    <li>
      <button type="button" onClick={() => onOpen(row.caseId)} className="flex w-full items-center gap-3 px-4 py-3 text-start hover:bg-zinc-50" data-team-row={row.id}>
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-black text-emerald-800">{teamName(row.fromTeam)} → {teamName(row.team)} · {formatCaseNumber(row.caseNumber)}</span>
          <span className="mt-0.5 block break-words text-sm font-black text-zinc-950">{row.caseTitle}</span>
          <span className="mt-1 block break-words text-sm font-medium leading-5 text-zinc-700">{row.answer || row.question}</span>
          <span className="mt-1 block text-xs font-semibold text-zinc-500">
            {row.answeredAt ? `${translateUi("Answered by")} ${row.answeredBy} · ${formatRelativeTime(row.answeredAt)}` : `${translateUi("Asked by")} ${row.askedBy} · ${formatRelativeTime(row.createdAt)}`}
          </span>
        </span>
        {row.status === "open" ? <span className="flex-none rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-black text-amber-900">{translateUi("Waiting")}</span> : null}
        <ChevronRight size={18} className="flex-none text-zinc-400 rtl:rotate-180" />
      </button>
    </li>
  );
}

// Questions between the Explore, UrMall and UrRide teams.
export default function TeamRequestsView({ inbox, error, onReload, onOpenCase }) {
  useUiLocale();
  const [tab, setTab] = useState("waiting");
  const tabs = [["waiting", "For my team", inbox?.waiting.length], ["decisions", "Joint decisions", inbox?.decisions.filter((row) => row.status === "open").length], ["asked", "Asked and answered", null]];
  const rows = inbox?.[tab] || [];
  const empty = { waiting: "No team is waiting for your answer.", decisions: "No joint decisions.", asked: "No questions yet." }[tab];
  return (
    <>
      <PageHeading eyebrow="Workspace" title="Team requests" description="Explore, UrMall and UrRide helping each other: questions about cases, and decisions made together." />
      <div className="mb-3 flex flex-wrap gap-1" role="group" aria-label={translateUi("Show")}>
        {tabs.map(([key, label, count]) => (
          <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)} className={`h-10 rounded-md px-3 text-xs font-black ${tab === key ? "bg-zinc-950 text-white" : "text-zinc-700 hover:bg-zinc-200"}`}>
            {translateUi(label)}{count ? <span className="ms-1.5 opacity-70">{count}</span> : null}
          </button>
        ))}
      </div>
      {error ? <p role="alert" className="mb-3 text-sm font-bold text-red-700">{translateUi(error)}</p> : null}
      {!inbox && !error ? <p className="flex items-center gap-2 p-4 text-sm font-bold text-zinc-500"><LoaderCircle size={16} className="animate-spin" /> {translateUi("Loading…")}</p> : null}
      {inbox && !rows.length ? <p className="flex flex-col items-center gap-2 rounded-lg border border-zinc-200 bg-white p-10 text-center text-sm font-bold text-zinc-500"><Inbox size={26} /> {translateUi(empty)}</p> : null}
      {rows.length && tab !== "decisions" ? <ul className="divide-y divide-zinc-100 rounded-lg border border-zinc-200 bg-white">{rows.map((row) => <CaseRow key={row.id} row={row} onOpen={onOpenCase} />)}</ul> : null}
      {rows.length && tab === "decisions" ? <div className="space-y-4">{rows.map((row) => <JointDecisionCard key={row.id} decision={row} showPerson onChanged={onReload} />)}</div> : null}
    </>
  );
}
