import { useCallback, useEffect, useMemo, useState } from "react";
import { LoaderCircle, RefreshCw, Search } from "lucide-react";

import { canAccess, formatDateTime, formatRelativeTime, titleCase } from "../adminConfig";
import {
  decideExploreVerificationAppeal,
  getExploreVerificationAppeals,
  getExploreVerificationApprovals,
  getExploreVerificationOfficers,
  getExploreVerificationSettings,
  getExploreBadgeRemovals,
  getExploreNameChanges,
  getExploreVerificationStats,
  listExploreVerificationApplications,
  reviewExploreVerificationApproval,
  updateExploreVerificationSettings,
} from "../exploreVerificationAdminService";
import {
  APPROVAL_ACTION_LABELS,
  CREDENTIAL_STATUS_TONES,
  OPEN_REVIEW_STATUSES,
  SECTOR_LABELS,
  SETTING_FIELDS,
  SOURCE_LABELS,
  SOURCE_METHODS,
  STATUS_LABELS,
  STATUS_TONES,
  categoryLabel,
  directReasonLabel,
  settingsChanges,
  waitingDays,
} from "../exploreVerificationRules";
import { limitsFrom } from "../../Backend/services/explore/exploreVerificationModel";
import ExploreVerificationDrawer from "../components/ExploreVerificationDrawer";
import ExploreBadgeRemovalsPanel from "./ExploreBadgeRemovalsPanel";
import ExploreDirectVerificationPanel from "./ExploreDirectVerificationPanel";
import ExploreInvitationsPanel from "./ExploreInvitationsPanel";
import ExploreNameChangesPanel from "./ExploreNameChangesPanel";
import ExploreReviewsDuePanel from "./ExploreReviewsDuePanel";
import { PageHeading } from "./AdminViews";
import { inlineErrorMessage } from "../../Backend/services/friendlyErrorService";
import { uiText as translateUi, useI18n as useUiLocale } from "../../i18n/index.js";

const PAGE_SIZE = 25;
const STATUS_FILTERS = [
  ["open", "Open (needs action)", OPEN_REVIEW_STATUSES],
  ["waiting", "Waiting for review", ["submitted", "resubmitted"]],
  ["under_review", "In review", ["under_review"]],
  ["info_requested", "Information requested", ["info_requested"]],
  ["approved", "Approved", ["approved"]],
  ["rejected", "Rejected", ["rejected"]],
  ["withdrawn", "Withdrawn", ["withdrawn"]],
  ["all", "All", []],
];
const CATEGORY_FILTERS = [["all", "All categories"], ["standard", "Standard"], ...Object.entries(SECTOR_LABELS)];
const inputClass = "h-10 rounded-md border border-zinc-200 bg-white px-3 text-sm font-black text-zinc-800 outline-none focus:border-emerald-600";

function Metric({ label, value, detail }) {
  useUiLocale();
  return (
    <div className="min-h-24 rounded-lg border border-zinc-200 bg-white p-4">
      <p className="text-xs font-black uppercase text-zinc-500">{translateUi(label)}</p>
      <p className="mt-2 text-3xl font-black text-zinc-950">{value ?? "—"}</p>
      {detail ? <p className="mt-1 truncate text-xs font-semibold text-zinc-500">{translateUi(detail)}</p> : null}
    </div>
  );
}

function Pill({ className, children }) {
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-black ring-1 ring-inset ${className}`}>{children}</span>;
}

function Empty({ text }) {
  useUiLocale();
  return <p className="p-8 text-center text-sm font-bold text-zinc-400">{translateUi(text)}</p>;
}

function Loading() {
  useUiLocale();
  return <p className="flex items-center gap-2 p-5 text-sm font-bold text-zinc-500"><LoaderCircle className="animate-spin" size={16} /> {translateUi("Loading…")}</p>;
}

// --- Applications -------------------------------------------------------------

function ApplicationsTab({ currentUserId, officers, onOpen, reloadKey }) {
  useUiLocale();
  const [statusFilter, setStatusFilter] = useState("open");
  const [category, setCategory] = useState("all");
  const [mine, setMine] = useState(false);
  const [sort, setSort] = useState("oldest");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const filters = useMemo(() => ({
    statuses: STATUS_FILTERS.find(([key]) => key === statusFilter)?.[2] || [],
    kinds: category === "all" ? [] : category === "standard" ? ["standard"] : ["professional"],
    sectors: category === "all" || category === "standard" ? [] : [category],
    assigned: mine ? currentUserId : null,
    search: query,
    sort,
  }), [category, currentUserId, mine, query, sort, statusFilter]);

  const load = useCallback(async (offset = 0) => {
    setLoading(true);
    setError("");
    try {
      const page = await listExploreVerificationApplications({ ...filters, limit: PAGE_SIZE, offset });
      setRows((current) => (offset ? [...current, ...page.rows] : page.rows));
      setTotal(page.total);
    } catch (problem) {
      setError(inlineErrorMessage(problem, "Unable to load applications."));
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => { load(0); }, [load, reloadKey]);
  const officerName = (id) => officers.find((item) => item.userId === id)?.name || translateUi("Officer");

  return (
    <>
      <div className="mb-4 flex flex-col gap-2 lg:flex-row">
        <label className="relative flex-1">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
          <span className="sr-only">{translateUi("Search")}</span>
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={translateUi("Name, username, KunThai ID, reference or institution")} className={`${inputClass} w-full pl-9 font-semibold`} />
        </label>
        <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className={inputClass} aria-label={translateUi("Status")}>
          {STATUS_FILTERS.map(([key, label]) => <option key={key} value={key}>{translateUi(label)}</option>)}
        </select>
        <select value={category} onChange={(event) => setCategory(event.target.value)} className={inputClass} aria-label={translateUi("Category")}>
          {CATEGORY_FILTERS.map(([key, label]) => <option key={key} value={key}>{translateUi(label)}</option>)}
        </select>
        <select value={sort} onChange={(event) => setSort(event.target.value)} className={inputClass} aria-label={translateUi("Sort")}>
          <option value="oldest">{translateUi("Oldest first")}</option>
          <option value="newest">{translateUi("Newest first")}</option>
        </select>
        <label className="flex h-10 items-center gap-2 rounded-md border border-zinc-200 bg-white px-3 text-sm font-black text-zinc-800">
          <input type="checkbox" checked={mine} onChange={(event) => setMine(event.target.checked)} className="h-4 w-4" /> {translateUi("Assigned to me")}
        </label>
      </div>

      {error ? <p role="alert" className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm font-bold text-red-700">{translateUi(error)}</p> : null}
      <section className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
        {loading && !rows.length ? <Loading /> : !rows.length ? <Empty text="No applications match these filters." /> : (
          <ul className="divide-y divide-zinc-100">
            {rows.map((row) => {
              const days = waitingDays(row.submitted_at);
              return (
                <li key={row.id}>
                  <button type="button" onClick={() => onOpen(row.id)} className="flex w-full flex-col gap-2 p-4 text-left hover:bg-zinc-50 sm:flex-row sm:items-center">
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-black text-zinc-950">{row.display_name || row.username || row.public_user_id}</span>
                        <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-black uppercase text-zinc-600">{translateUi(categoryLabel(row.kind, row.sector))}</span>
                        {row.source !== "user_application" ? <span className="text-[10px] font-black uppercase text-violet-700">{translateUi(SOURCE_LABELS[row.source] || row.source)}</span> : null}
                        {row.review_round > 1 ? <span className="text-[10px] font-black uppercase text-orange-700">{translateUi("round")} {row.review_round}</span> : null}
                      </span>
                      <span className="mt-0.5 block truncate text-xs font-semibold text-zinc-500">
                        {row.username ? `@${row.username} · ` : ""}{row.public_user_id} · {row.reference}{row.country_iso ? ` · ${row.country_iso}` : ""}
                      </span>
                      {row.kind === "professional" ? <span className="mt-0.5 block truncate text-xs font-semibold text-zinc-700">{row.official_position} — {row.official_institution}</span> : null}
                    </span>
                    <span className="flex flex-none flex-wrap items-center gap-2 sm:flex-col sm:items-end">
                      <Pill className={STATUS_TONES[row.status] || "bg-zinc-100 text-zinc-600 ring-zinc-200"}>{translateUi(STATUS_LABELS[row.status] || titleCase(row.status))}</Pill>
                      {row.awaiting_second_approval ? <span className="text-[11px] font-black text-amber-700">{translateUi("Second approval")}</span> : null}
                      <span className={`text-[11px] font-bold ${days >= 5 && OPEN_REVIEW_STATUSES.includes(row.status) ? "text-red-700" : "text-zinc-500"}`}>
                        {row.submitted_at ? formatRelativeTime(row.submitted_at) : ""}{row.assigned_to ? ` · ${row.assigned_to === currentUserId ? translateUi("you") : officerName(row.assigned_to)}` : ""}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {rows.length < total ? (
        <button type="button" disabled={loading} onClick={() => load(rows.length)} className="mt-3 h-10 w-full rounded-md border border-zinc-200 bg-white text-sm font-black text-zinc-700 hover:bg-zinc-50 disabled:opacity-50">
          {translateUi("Show more")} ({rows.length}/{total})
        </button>
      ) : null}
    </>
  );
}

// --- Second approvals -----------------------------------------------------------

function ApprovalCard({ approval, onAnswered, onOpenApplication }) {
  useUiLocale();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sources = approval.payload?.sources || [];

  async function answer(approve) {
    setBusy(true);
    setError("");
    try {
      await reviewExploreVerificationApproval(approval.id, approve, note.trim());
      onAnswered();
    } catch (problem) {
      setError(inlineErrorMessage(problem, "Unable to answer this approval."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="rounded-lg border border-zinc-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-black text-zinc-950">{translateUi(APPROVAL_ACTION_LABELS[approval.action] || titleCase(approval.action))}</p>
        <span className="text-xs font-bold text-zinc-500">{translateUi("Requested by")} {approval.requestedByName} · {formatRelativeTime(approval.created_at)}</span>
      </div>
      <p className="mt-1 text-sm font-semibold text-zinc-800">
        {approval.displayName || approval.username || approval.publicUserId}
        {approval.username ? <span className="text-zinc-500"> @{approval.username}</span> : null}
        <span className="text-zinc-500"> · {approval.publicUserId}</span>
      </p>
      {approval.officialPosition ? <p className="text-xs font-semibold text-zinc-600">{approval.officialPosition} — {approval.officialInstitution}</p> : null}
      {approval.directReasonCode ? (
        <div className="mt-2 space-y-1 text-xs font-semibold text-zinc-700">
          <p><span className="font-black">{translateUi("Reason")}:</span> {translateUi(directReasonLabel(approval.directReasonCode))}{approval.directReasonText ? ` — ${approval.directReasonText}` : ""}</p>
          {(approval.directEvidence?.links || []).map((link) => (
            <p key={link} className="truncate"><a href={link} target="_blank" rel="noopener noreferrer nofollow" className="text-emerald-700 underline">{link}</a></p>
          ))}
          {approval.directEvidence?.notes ? <p>{approval.directEvidence.notes}</p> : null}
          {approval.directEvidence?.internalNote ? <p className="italic text-zinc-500">{translateUi("Internal")}: {approval.directEvidence.internalNote}</p> : null}
        </div>
      ) : null}
      {approval.request_note ? <p className="mt-2 rounded-md bg-zinc-50 px-3 py-2 text-xs font-semibold text-zinc-700">{approval.request_note}</p> : null}
      {sources.length ? (
        <ul className="mt-2 space-y-0.5">
          {sources.map((source, index) => (
            <li key={index} className="text-xs font-semibold text-zinc-600">• {translateUi(SOURCE_METHODS.find(([key]) => key === source.method)?.[1] || source.method)}: {source.detail}</li>
          ))}
        </ul>
      ) : null}
      {approval.payload?.applicationId ? (
        <button type="button" onClick={() => onOpenApplication(approval.payload.applicationId)} className="mt-2 text-xs font-black text-emerald-700">
          {translateUi("Open application")} {approval.reference}
        </button>
      ) : null}
      {approval.canReview ? (
        <div className="mt-3 space-y-2">
          <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={1000} placeholder={translateUi("Note (required to decline)")} className="w-full rounded-md border border-zinc-200 px-3 py-2 text-sm font-semibold outline-none focus:border-emerald-600" />
          {error ? <p role="alert" className="text-xs font-bold text-red-700">{translateUi(error)}</p> : null}
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={() => answer(true)} className="h-9 rounded-md bg-emerald-700 px-4 text-sm font-black text-white disabled:opacity-40">{translateUi("Approve")}</button>
            <button type="button" disabled={busy || note.trim().length < 5} onClick={() => answer(false)} className="h-9 rounded-md border border-zinc-200 px-4 text-sm font-black text-zinc-700 hover:bg-zinc-50 disabled:opacity-40">{translateUi("Decline")}</button>
          </div>
        </div>
      ) : <p className="mt-3 text-xs font-bold text-zinc-500">{translateUi("Another officer must answer this one.")}</p>}
    </li>
  );
}

function ApprovalsTab({ approvals, loading, onAnswered, onOpenApplication }) {
  if (loading && !approvals.length) return <Loading />;
  if (!approvals.length) return <section className="rounded-lg border border-zinc-200 bg-white"><Empty text="Nothing is waiting for a second officer." /></section>;
  return <ul className="space-y-3">{approvals.map((approval) => <ApprovalCard key={approval.id} approval={approval} onAnswered={onAnswered} onOpenApplication={onOpenApplication} />)}</ul>;
}

// --- Appeals ------------------------------------------------------------------

function AppealCard({ appeal, onAnswered, onOpenApplication }) {
  useUiLocale();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function answer(uphold) {
    setBusy(true);
    setError("");
    try {
      await decideExploreVerificationAppeal(appeal.id, uphold, reason.trim());
      onAnswered();
    } catch (problem) {
      setError(inlineErrorMessage(problem, "Unable to decide this appeal."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="rounded-lg border border-zinc-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-black text-zinc-950">
          {appeal.displayName || appeal.username || appeal.publicUserId}
          <span className="font-semibold text-zinc-500">{appeal.username ? ` @${appeal.username}` : ""} · {appeal.publicUserId}</span>
        </p>
        <span className="text-xs font-bold text-zinc-500">{titleCase(appeal.status)} · {formatRelativeTime(appeal.createdAt)}</span>
      </div>
      <p className="mt-1 text-xs font-bold text-zinc-600">
        {appeal.applicationId
          ? `${translateUi("Rejected application")} ${appeal.reference} · ${translateUi(categoryLabel(appeal.applicationKind, appeal.applicationSector))}`
          : <>{translateUi(categoryLabel(appeal.credentialKind, appeal.credentialSector))} {translateUi("badge")} <span className={`rounded-full px-1.5 py-0.5 ${CREDENTIAL_STATUS_TONES[appeal.credentialStatus] || ""}`}>{translateUi(titleCase(appeal.credentialStatus))}</span></>}
        {appeal.originalDecider ? ` · ${translateUi("decided by")} ${appeal.originalDecider}` : ""}
      </p>
      {appeal.applicationDecision || appeal.credentialStatusReason ? (
        <p className="mt-2 text-xs font-semibold text-zinc-600"><span className="font-black">{translateUi("Original reason")}:</span> {appeal.applicationDecision || appeal.credentialStatusReason}</p>
      ) : null}
      <p className="mt-2 rounded-md bg-zinc-50 px-3 py-2 text-sm font-semibold text-zinc-800">{appeal.reason}</p>
      {appeal.decisionReason ? <p className="mt-2 text-xs font-semibold text-zinc-600"><span className="font-black">{translateUi("Decision")}:</span> {appeal.decisionReason} ({appeal.decidedBy})</p> : null}
      {appeal.applicationId ? (
        <button type="button" onClick={() => onOpenApplication(appeal.applicationId)} className="mt-2 text-xs font-black text-emerald-700">{translateUi("Open application")}</button>
      ) : null}
      {appeal.canDecide ? (
        <div className="mt-3 space-y-2">
          <p className="text-[11px] font-semibold text-zinc-500">{translateUi("Upholding a rejected application reopens it for review, assigned to you. Upholding a badge appeal restores the badge.")}</p>
          <textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={2} maxLength={1000} placeholder={translateUi("Reason (the account holder sees it)")} className="w-full rounded-md border border-zinc-200 px-3 py-2 text-sm font-semibold outline-none focus:border-emerald-600" />
          {error ? <p role="alert" className="text-xs font-bold text-red-700">{translateUi(error)}</p> : null}
          <div className="flex gap-2">
            <button type="button" disabled={busy || reason.trim().length < 5} onClick={() => answer(true)} className="h-9 rounded-md bg-emerald-700 px-4 text-sm font-black text-white disabled:opacity-40">{translateUi("Uphold")}</button>
            <button type="button" disabled={busy || reason.trim().length < 5} onClick={() => answer(false)} className="h-9 rounded-md border border-zinc-200 px-4 text-sm font-black text-zinc-700 hover:bg-zinc-50 disabled:opacity-40">{translateUi("Dismiss")}</button>
          </div>
        </div>
      ) : appeal.status === "open" ? <p className="mt-3 text-xs font-bold text-zinc-500">{translateUi("An officer other than the original decider must answer this appeal.")}</p> : null}
    </li>
  );
}

function AppealsTab({ onOpenApplication, onChanged, reloadKey }) {
  useUiLocale();
  const [status, setStatus] = useState("open");
  const [appeals, setAppeals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setAppeals(await getExploreVerificationAppeals(status));
    } catch (problem) {
      setError(inlineErrorMessage(problem, "Unable to load appeals."));
    } finally {
      setLoading(false);
    }
  }, [status]);
  useEffect(() => { load(); }, [load, reloadKey]);

  return (
    <>
      <div className="mb-4 flex gap-2">
        {[["open", "Open"], ["all", "All"]].map(([key, label]) => (
          <button key={key} type="button" onClick={() => setStatus(key)} className={`h-9 rounded-md px-3 text-sm font-black ${status === key ? "bg-zinc-950 text-white" : "border border-zinc-200 bg-white text-zinc-700"}`}>{translateUi(label)}</button>
        ))}
      </div>
      {error ? <p role="alert" className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm font-bold text-red-700">{translateUi(error)}</p> : null}
      {loading && !appeals.length ? <Loading /> : !appeals.length ? <section className="rounded-lg border border-zinc-200 bg-white"><Empty text="No appeals." /></section> : (
        <ul className="space-y-3">{appeals.map((appeal) => <AppealCard key={appeal.id} appeal={appeal} onOpenApplication={onOpenApplication} onAnswered={() => { load(); onChanged(); }} />)}</ul>
      )}
    </>
  );
}

// --- Settings -----------------------------------------------------------------

function SettingsTab({ settings, onSaved }) {
  useUiLocale();
  const [enabled, setEnabled] = useState(Boolean(settings.enabled));
  const [draft, setDraft] = useState(() => Object.fromEntries(SETTING_FIELDS.map(([key]) => [key, String(settings[key] ?? "")])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const { error: invalid, changes } = settingsChanges(settings, draft);
  const dirty = enabled !== Boolean(settings.enabled) || Object.keys(changes).length > 0;

  async function save() {
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      const next = await updateExploreVerificationSettings(enabled, changes);
      setSaved(true);
      onSaved(next);
    } catch (problem) {
      setError(inlineErrorMessage(problem, "Unable to save settings."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-5">
      <label className="flex items-start gap-3">
        <input type="checkbox" className="mt-1 h-4 w-4" disabled={!settings.canEdit} checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
        <span>
          <span className="block text-sm font-black text-zinc-950">{translateUi("Accept new applications")}</span>
          <span className="block text-xs font-semibold text-zinc-500">{translateUi("When off, people cannot start applications. Invited people can still apply, and open applications continue.")}</span>
        </span>
      </label>
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        {SETTING_FIELDS.map(([key, label]) => (
          <label key={key} className="block">
            <span className="text-xs font-black text-zinc-700">{translateUi(label)}</span>
            <input type="number" min={1} max={3650} step={1} disabled={!settings.canEdit} value={draft[key]} onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.value }))}
              className="mt-1 h-10 w-full rounded-md border border-zinc-200 px-3 text-sm font-semibold outline-none focus:border-emerald-600 disabled:bg-zinc-50" />
          </label>
        ))}
      </div>
      <p className="mt-3 text-xs font-semibold text-zinc-500">{translateUi("Minimum age")}: {settings.minimumAge}. {translateUi("Changes apply to new applications and the next daily check; every change is recorded in the audit log.")}</p>
      {!settings.canEdit ? <p className="mt-3 text-xs font-bold text-zinc-500">{translateUi("You can view these settings but not change them.")}</p> : null}
      {invalid || error ? <p role="alert" className="mt-3 text-sm font-bold text-red-700">{translateUi(invalid || error)}</p> : null}
      {saved ? <p role="status" className="mt-3 text-sm font-bold text-emerald-700">{translateUi("Saved.")}</p> : null}
      {settings.canEdit ? (
        <button type="button" disabled={busy || !dirty || Boolean(invalid)} onClick={save} className="mt-4 h-10 rounded-md bg-zinc-950 px-5 text-sm font-black text-white disabled:opacity-40">
          {translateUi("Save settings")}
        </button>
      ) : null}
    </section>
  );
}

// --- Page ---------------------------------------------------------------------

export default function ExploreVerificationView({ access, currentUserId }) {
  useUiLocale();
  const [tab, setTab] = useState(() => window.location.hash.match(/[?&]tab=(names|removals)\b/)?.[1] || "applications");
  const [namesWaiting, setNamesWaiting] = useState(0);
  const [removalsWaiting, setRemovalsWaiting] = useState(0);
  const [stats, setStats] = useState(null);
  const [settings, setSettings] = useState(null);
  const [officers, setOfficers] = useState([]);
  const [approvals, setApprovals] = useState([]);
  const [approvalsLoading, setApprovalsLoading] = useState(true);
  const [openId, setOpenId] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const loadSummary = useCallback(async () => {
    getExploreNameChanges("pending").then((result) => setNamesWaiting(result.counts?.pending || 0)).catch(() => {});
    getExploreBadgeRemovals("pending").then((result) => setRemovalsWaiting(result.counts?.pending || 0)).catch(() => {});
    setError("");
    setApprovalsLoading(true);
    const [statsResult, settingsResult, approvalsResult, officersResult] = await Promise.allSettled([
      getExploreVerificationStats(), getExploreVerificationSettings(), getExploreVerificationApprovals(), getExploreVerificationOfficers(),
    ]);
    if (statsResult.status === "fulfilled") setStats(statsResult.value);
    if (settingsResult.status === "fulfilled") setSettings(settingsResult.value);
    if (approvalsResult.status === "fulfilled") setApprovals(approvalsResult.value);
    if (officersResult.status === "fulfilled") setOfficers(officersResult.value);
    const failed = [statsResult, settingsResult, approvalsResult].find((result) => result.status === "rejected");
    if (failed) setError(inlineErrorMessage(failed.reason, "Some verification data could not be loaded."));
    setApprovalsLoading(false);
  }, []);

  useEffect(() => { loadSummary(); }, [loadSummary]);

  async function refreshAll() {
    setRefreshing(true);
    await loadSummary();
    setReloadKey((value) => value + 1);
    setRefreshing(false);
  }

  const limits = limitsFrom(settings || {});
  const applications = stats?.applications || {};
  const credentials = stats?.credentials || {};
  const tabs = [
    ["applications", "Applications", (applications.pending || 0) + (applications.underReview || 0)],
    ["direct", "Direct verification", null],
    ["invitations", "Invitations", stats?.invitations?.active || 0],
    ["names", "Name changes", namesWaiting],
    ["removals", "Badge removals", removalsWaiting],
    ["reviews", "Reviews due", null],
    ["approvals", "Second approvals", approvals.length],
    ["appeals", "Appeals", stats?.openAppeals || 0],
    ["settings", "Settings", null],
  ];

  return (
    <>
      <PageHeading
        eyebrow="Explore"
        title="Explore verification"
        description="Review identity and professional verification for Explore accounts. UrMall and UrRide verification stays under Verification."
        action={
          <button type="button" onClick={refreshAll} disabled={refreshing} className="flex h-10 items-center gap-2 rounded-md border border-zinc-200 bg-white px-3 text-sm font-black text-zinc-700 hover:bg-zinc-50 disabled:opacity-50">
            <RefreshCw size={15} className={refreshing ? "animate-spin" : ""} /> {translateUi("Refresh")}
          </button>
        }
      />

      {error ? <p role="alert" className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm font-bold text-red-700">{translateUi(error)}</p> : null}
      {settings && !settings.enabled ? (
        <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-900">
          {translateUi("New applications are closed. Turn them on under Settings when officers are ready.")}
        </p>
      ) : null}

      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <Metric label="Waiting" value={applications.pending} detail="Submitted or resubmitted" />
        <Metric label="In review" value={applications.underReview} detail={applications.infoRequested ? `${applications.infoRequested} ${translateUi("waiting for the applicant")}` : ""} />
        <Metric label="Second approval" value={approvals.length} />
        <Metric label="Open appeals" value={stats?.openAppeals} />
        <Metric label="Active badges" value={credentials.active} detail={[credentials.directlyVerified ? `${credentials.directlyVerified} ${translateUi("direct")}` : "", credentials.legacyToReconfirm ? `${credentials.legacyToReconfirm} ${translateUi("legacy to re-confirm")}` : ""].filter(Boolean).join(" · ")} />
        <Metric label="Renewals due" value={credentials.renewalsDue30Days} detail="Next 30 days" />
      </div>

      <div className="mb-4 flex flex-wrap gap-2" role="tablist">
        {tabs.map(([key, label, count]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
            className={`flex h-10 items-center gap-2 rounded-md px-3 text-sm font-black ${tab === key ? "bg-zinc-950 text-white" : "border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"}`}>
            {translateUi(label)}
            {count ? <span className={`rounded-full px-1.5 text-[11px] ${tab === key ? "bg-white/20 text-white" : "bg-zinc-100 text-zinc-600"}`}>{count}</span> : null}
          </button>
        ))}
      </div>

      {tab === "applications" ? <ApplicationsTab currentUserId={currentUserId} officers={officers} onOpen={setOpenId} reloadKey={reloadKey} /> : null}
      {tab === "direct" ? <ExploreDirectVerificationPanel canGrant={canAccess(access, "explore_verification.direct_grant", "explore")} onChanged={loadSummary} /> : null}
      {tab === "names" ? <ExploreNameChangesPanel onChanged={loadSummary} reloadKey={reloadKey} /> : null}
      {tab === "removals" ? <ExploreBadgeRemovalsPanel onChanged={loadSummary} reloadKey={reloadKey} /> : null}
      {tab === "reviews" ? (
        <ExploreReviewsDuePanel
          canDecide={canAccess(access, "explore_verification.decide", "explore")}
          canRevoke={canAccess(access, "explore_verification.revoke", "explore")}
          onChanged={loadSummary}
        />
      ) : null}
      {tab === "invitations" ? <ExploreInvitationsPanel canInvite={canAccess(access, "explore_verification.invite", "explore")} onChanged={loadSummary} /> : null}
      {tab === "approvals" ? <ApprovalsTab approvals={approvals} loading={approvalsLoading} onOpenApplication={setOpenId} onAnswered={refreshAll} /> : null}
      {tab === "appeals" ? <AppealsTab onOpenApplication={setOpenId} onChanged={loadSummary} reloadKey={reloadKey} /> : null}
      {tab === "settings" ? (settings ? <SettingsTab key={JSON.stringify(settings)} settings={settings} onSaved={(next) => { setSettings(next); loadSummary(); }} /> : <Loading />) : null}

      {stats ? (
        <p className="mt-6 text-xs font-semibold text-zinc-400">
          {translateUi("Applications by category")}: {translateUi("Standard")} {applications.bySector?.standard || 0} · {Object.entries(SECTOR_LABELS).map(([key, label]) => `${translateUi(label)} ${applications.bySector?.[key] || 0}`).join(" · ")}
          {" · "}{translateUi("Updated")} {formatDateTime(new Date().toISOString())}
        </p>
      ) : null}

      {openId ? (
        <ExploreVerificationDrawer
          key={openId}
          applicationId={openId}
          access={access}
          currentUserId={currentUserId}
          officers={officers}
          limits={limits}
          onClose={() => setOpenId("")}
          onChanged={refreshAll}
        />
      ) : null}
    </>
  );
}

