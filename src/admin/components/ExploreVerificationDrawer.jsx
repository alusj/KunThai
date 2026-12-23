import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, ExternalLink, FileText, Image as ImageIcon, LoaderCircle, Plus, Trash2, X } from "lucide-react";

import { canAccess, formatDateTime, formatRelativeTime, titleCase } from "../adminConfig";
import {
  assignExploreVerification,
  decideExploreVerification,
  exploreEvidenceUrl,
  getExploreVerificationApplication,
  removeExploreVerificationEmblem,
  setExploreCredentialStatus,
} from "../exploreVerificationAdminService";
import {
  CREDENTIAL_STATUS_TONES,
  DECIDABLE_STATUSES,
  INFO_ITEMS,
  OPEN_REVIEW_STATUSES,
  SOURCE_LABELS,
  SOURCE_METHODS,
  STATUS_LABELS,
  STATUS_TONES,
  approvalProblem,
  categoryLabel,
  checklistFor,
  credentialActionsFor,
  formatBytes,
  needsSecondApproval,
  sectorDetailRows,
} from "../exploreVerificationRules";
import { displayCounter, isAdult } from "../../Backend/services/explore/exploreVerificationModel";
import { emblemOf, emblemUrl } from "../../Backend/services/explore/verificationEmblem";
import { isHighOffice } from "../../Backend/services/explore/verificationSectors";
import { LinesWithEmblem } from "../../components/Explore/shared/verification/IdentityEmblem";
import { getCountryProfile } from "../../data/globalCountryProfiles";
import { inlineErrorMessage } from "../../Backend/services/friendlyErrorService";
import { uiText as translateUi, useI18n as useUiLocale } from "../../i18n/index.js";

const EVIDENCE_LABELS = {
  id_front: "Identity document (front)",
  id_back: "Identity document (back)",
  selfie: "Selfie",
  selfie_video: "Selfie video",
  staff_id: "Staff ID card",
  appointment_letter: "Appointment letter",
  employment_confirmation: "Employment confirmation",
  business_registration: "Business registration",
  ownership_proof: "Proof of ownership",
  director_appointment: "Director appointment",
  ngo_registration: "NGO registration",
  professional_licence: "Professional licence",
  other: "Other document",
  emblem: "Picture beside the title",
};

const ID_TYPE_LABELS = {
  national_id: "National ID card",
  passport: "Passport",
  drivers_licence: "Driver's licence",
  voter_card: "Voter card",
  residence_permit: "Residence permit",
};

const REVIEW_LABELS = {
  assign: "Assigned",
  request_info: "Information requested",
  suggest_correction: "Title correction suggested",
  reject: "Rejected",
  approve: "Approved",
  approval_requested: "Sent for second approval",
  second_approved: "Second officer approved",
  second_rejected: "Second officer declined",
  appeal_upheld: "Appeal upheld",
  appeal_dismissed: "Appeal dismissed",
};

const inputClass = "w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm font-semibold text-zinc-900 outline-none focus:border-emerald-600";

function Section({ title, children, action = null }) {
  useUiLocale();
  return (
    <section className="border-b border-zinc-100 px-5 py-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="text-xs font-black uppercase tracking-wide text-zinc-500">{translateUi(title)}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function Fact({ label, value, wide = false }) {
  useUiLocale();
  return (
    <div className={wide ? "sm:col-span-2" : ""}>
      <dt className="text-[11px] font-black uppercase text-zinc-400">{translateUi(label)}</dt>
      <dd className="mt-0.5 break-words text-sm font-semibold text-zinc-900">{value || <span className="text-zinc-400">—</span>}</dd>
    </div>
  );
}

function Pill({ className, children }) {
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-black ring-1 ring-inset ${className}`}>{children}</span>;
}

function ageFrom(dateOfBirth) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateOfBirth || ""))) return null;
  const [year, month, day] = dateOfBirth.split("-").map(Number);
  const today = new Date();
  let age = today.getUTCFullYear() - year;
  if (today.getUTCMonth() + 1 < month || (today.getUTCMonth() + 1 === month && today.getUTCDate() < day)) age -= 1;
  return age;
}

function RemovePicture({ busy, onRemove }) {
  useUiLocale();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  if (!open) {
    return <button type="button" onClick={() => setOpen(true)} className="mt-2 text-xs font-black text-red-700 underline">{translateUi("Remove this picture")}</button>;
  }
  return (
    <div className="mt-2 flex flex-col gap-2 sm:flex-row">
      <input value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} aria-label={translateUi("Why? The person will see this.")} placeholder={translateUi("Why? The person will see this.")} className={inputClass} />
      <button type="button" disabled={busy || reason.trim().length < 5} onClick={() => onRemove(reason.trim())} className="h-9 flex-none rounded-md bg-red-700 px-3 text-sm font-black text-white disabled:opacity-50">{translateUi("Remove")}</button>
    </div>
  );
}

function EvidenceRow({ item, onOpen, opening, asked = null }) {
  useUiLocale();
  const Icon = String(item.mimeType).startsWith("image/") ? ImageIcon : FileText;
  return (
    <li className="flex items-center gap-3 rounded-md border border-zinc-200 px-3 py-2">
      <Icon size={16} className="flex-none text-zinc-400" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-bold text-zinc-900">{translateUi(EVIDENCE_LABELS[item.kind] || titleCase(item.kind))}</span>
        <span className="block text-[11px] font-semibold text-zinc-500">
          {String(item.mimeType).split("/")[1]?.toUpperCase()} · {formatBytes(item.sizeBytes)} · {formatRelativeTime(item.createdAt)}
          {item.status === "purged" ? ` · ${translateUi("Deleted after the retention period")}` : ""}
        </span>
        {item.kind === "selfie_video" && asked?.evidenceId === item.id ? (
          <span className="mt-0.5 block text-xs font-bold text-zinc-800">
            {translateUi(asked.turn === "right" ? "Must show: head turned to their right, then these numbers said aloud:" : "Must show: head turned to their left, then these numbers said aloud:")} {String(asked.digits || "").split("").join(" ")}
          </span>
        ) : null}
      </span>
      {item.canOpen && item.storagePath ? (
        <button type="button" disabled={opening} onClick={() => onOpen(item)} className="flex-none rounded-md border border-zinc-200 px-3 py-1.5 text-xs font-black text-zinc-800 hover:bg-zinc-50 disabled:opacity-50">
          {opening ? <LoaderCircle size={14} className="animate-spin" /> : translateUi("Open")}
        </button>
      ) : (
        <span className="flex-none text-[11px] font-bold text-zinc-400">{translateUi(item.canOpen ? "Unavailable" : "No access")}</span>
      )}
    </li>
  );
}

function CredentialRow({ credential, can, onAction, busy }) {
  useUiLocale();
  const [action, setAction] = useState(null);
  const [reason, setReason] = useState("");
  const actions = credentialActionsFor(credential, can);
  return (
    <li className="rounded-md border border-zinc-200 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-black text-zinc-950">{translateUi(categoryLabel(credential.kind, credential.sector))}</span>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-black ${CREDENTIAL_STATUS_TONES[credential.status] || "bg-zinc-100 text-zinc-600"}`}>{translateUi(titleCase(credential.status))}</span>
        <span className="text-[11px] font-bold text-zinc-500">{credential.assurance_level} · {translateUi(SOURCE_LABELS[credential.source] || titleCase(credential.source))}</span>
        {credential.awaitingSecondApproval ? <span className="text-[11px] font-black text-amber-700">{translateUi("Revocation waiting for a second officer")}</span> : null}
      </div>
      <p className="mt-1 text-xs font-semibold text-zinc-500">
        {translateUi("Granted")} {formatDateTime(credential.granted_at)}
        {credential.expires_at ? ` · ${translateUi("Renew by")} ${formatDateTime(credential.expires_at)}` : ""}
      </p>
      {credential.status_reason ? <p className="mt-1 text-xs font-semibold text-zinc-700">{credential.status_reason}</p> : null}
      {actions.length && !action ? (
        <div className="mt-2 flex flex-wrap gap-2">
          {actions.map((item) => (
            <button key={item.key} type="button" onClick={() => { setAction(item); setReason(""); }} className={`rounded-md border px-2.5 py-1 text-xs font-black ${item.key === "revoke" ? "border-red-200 text-red-700 hover:bg-red-50" : "border-zinc-200 text-zinc-700 hover:bg-zinc-50"}`}>
              {translateUi(item.label)}
            </button>
          ))}
        </div>
      ) : null}
      {action ? (
        <div className="mt-2 space-y-2 rounded-md bg-zinc-50 p-2">
          <p className="text-xs font-black text-zinc-800">{translateUi(action.label)}{action.secondApproval ? ` — ${translateUi("a second officer must approve")}` : ""}</p>
          <textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={2} maxLength={1000} placeholder={translateUi("Reason (the account holder sees it)")} className={inputClass} />
          <div className="flex gap-2">
            <button type="button" disabled={busy || reason.trim().length < 5} onClick={async () => { if (await onAction(credential, action.key, reason.trim())) setAction(null); }} className="rounded-md bg-zinc-950 px-3 py-1.5 text-xs font-black text-white disabled:opacity-40">
              {translateUi("Confirm")}
            </button>
            <button type="button" onClick={() => setAction(null)} className="rounded-md px-3 py-1.5 text-xs font-black text-zinc-600 hover:bg-zinc-100">{translateUi("Cancel")}</button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

function DisplayCounterLine({ text, maxWords, maxChars }) {
  const counter = displayCounter(text, maxWords, maxChars);
  return (
    <span className={`text-[11px] font-bold ${counter.over ? "text-red-700" : "text-zinc-400"}`}>
      {counter.words}/{maxWords} · {counter.chars}/{maxChars}
    </span>
  );
}

function DecisionPanel({ detail, limits, onDecide, busy }) {
  useUiLocale();
  const application = detail.application;
  const professional = application.kind === "professional";
  const [mode, setMode] = useState("approve");
  const [checklist, setChecklist] = useState({});
  const [sources, setSources] = useState([{ method: "", detail: "" }]);
  const [userReason, setUserReason] = useState("");
  const [internalNote, setInternalNote] = useState("");
  const [infoItems, setInfoItems] = useState([]);
  const [position, setPosition] = useState(application.display_position || "");
  const [institution, setInstitution] = useState(application.display_institution || "");

  const cleanSources = sources.filter((source) => source.method || source.detail.trim()).map((source) => ({ method: source.method, detail: source.detail.trim() }));
  const approveProblem = approvalProblem(application, { checklist, sources: cleanSources });
  const modes = [
    ["approve", "Approve"],
    ["request_info", "Request information"],
    ...(professional ? [["suggest_correction", "Suggest a title"]] : []),
    ["reject", "Reject"],
  ];

  let problem = "";
  if (mode === "approve") problem = approveProblem;
  if (mode === "request_info") problem = !infoItems.length ? "Choose what the applicant needs to provide." : userReason.trim().length < 5 ? "Tell the applicant what is missing." : "";
  if (mode === "reject") problem = userReason.trim().length < 5 ? "Give the applicant a reason." : "";
  if (mode === "suggest_correction") {
    const p = displayCounter(position, limits.positionWords, limits.positionChars);
    const i = displayCounter(institution, limits.institutionWords, limits.institutionChars);
    problem = p.empty || i.empty || p.over || i.over ? "Keep both short titles within the limits." : "";
  }

  function submit() {
    onDecide(mode, {
      checklist,
      sources: cleanSources,
      userReason: userReason.trim(),
      internalNote: internalNote.trim(),
      infoItems,
      displayPosition: mode === "suggest_correction" ? position.trim() : null,
      displayInstitution: mode === "suggest_correction" ? institution.trim() : null,
    });
  }

  return (
    <Section title="Decision">
      <div className="mb-3 flex flex-wrap gap-1.5">
        {modes.map(([key, label]) => (
          <button key={key} type="button" onClick={() => setMode(key)} className={`h-8 rounded-md px-3 text-xs font-black ${mode === key ? "bg-zinc-950 text-white" : "border border-zinc-200 text-zinc-700 hover:bg-zinc-50"}`}>
            {translateUi(label)}
          </button>
        ))}
      </div>

      {mode === "approve" ? (
        <div className="space-y-3">
          <fieldset className="space-y-1.5">
            <legend className="mb-1 text-xs font-black text-zinc-800">{translateUi("Checklist")}</legend>
            {checklistFor(application).map(([key, label]) => (
              <label key={key} className="flex items-start gap-2 text-sm font-semibold text-zinc-800">
                <input type="checkbox" className="mt-0.5 h-4 w-4 flex-none" checked={checklist[key] === true} onChange={(event) => setChecklist((current) => ({ ...current, [key]: event.target.checked }))} />
                {translateUi(label)}
              </label>
            ))}
          </fieldset>
          {professional ? (
            <fieldset className="space-y-2">
              <legend className="mb-1 text-xs font-black text-zinc-800">{translateUi("How the institution and position were confirmed")}</legend>
              {sources.map((source, index) => (
                <div key={index} className="flex flex-col gap-1.5 sm:flex-row">
                  <select value={source.method} onChange={(event) => setSources((current) => current.map((item, at) => at === index ? { ...item, method: event.target.value } : item))} className={`${inputClass} sm:w-56`}>
                    <option value="">{translateUi("Method")}</option>
                    {SOURCE_METHODS.map(([value, label]) => <option key={value} value={value}>{translateUi(label)}</option>)}
                  </select>
                  <input value={source.detail} maxLength={500} onChange={(event) => setSources((current) => current.map((item, at) => at === index ? { ...item, detail: event.target.value } : item))} placeholder={translateUi("What you checked, e.g. the page or person")} className={inputClass} />
                  {sources.length > 1 ? (
                    <button type="button" aria-label={translateUi("Remove")} onClick={() => setSources((current) => current.filter((_, at) => at !== index))} className="grid h-9 w-9 flex-none place-items-center rounded-md text-zinc-400 hover:bg-zinc-100"><Trash2 size={15} /></button>
                  ) : null}
                </div>
              ))}
              <button type="button" onClick={() => setSources((current) => [...current, { method: "", detail: "" }])} className="flex items-center gap-1 text-xs font-black text-emerald-700"><Plus size={14} /> {translateUi("Add a source")}</button>
            </fieldset>
          ) : null}
          {needsSecondApproval(application) ? (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">{translateUi("Government verification needs a second officer. Your approval is sent to them first.")}</p>
          ) : null}
          <textarea value={userReason} onChange={(event) => setUserReason(event.target.value)} rows={2} maxLength={1000} placeholder={translateUi("Message to the applicant (optional)")} className={inputClass} />
        </div>
      ) : null}

      {mode === "request_info" ? (
        <div className="space-y-3">
          <fieldset className="space-y-1.5">
            {INFO_ITEMS.map(([key, label]) => (
              <label key={key} className="flex items-start gap-2 text-sm font-semibold text-zinc-800">
                <input type="checkbox" className="mt-0.5 h-4 w-4 flex-none" checked={infoItems.includes(key)} onChange={(event) => setInfoItems((current) => event.target.checked ? [...current, key] : current.filter((item) => item !== key))} />
                {translateUi(label)}
              </label>
            ))}
          </fieldset>
          <textarea value={userReason} onChange={(event) => setUserReason(event.target.value)} rows={3} maxLength={1000} placeholder={translateUi("What the applicant should do (they see this)")} className={inputClass} />
        </div>
      ) : null}

      {mode === "suggest_correction" ? (
        <div className="space-y-3">
          <p className="text-xs font-semibold text-zinc-600">{translateUi("The applicant accepts or keeps their own titles before you can approve.")}</p>
          <label className="block">
            <span className="flex justify-between text-xs font-black text-zinc-800">{translateUi("Short position")} <DisplayCounterLine text={position} maxWords={limits.positionWords} maxChars={limits.positionChars} /></span>
            <input value={position} onChange={(event) => setPosition(event.target.value)} className={`${inputClass} mt-1`} />
          </label>
          <label className="block">
            <span className="flex justify-between text-xs font-black text-zinc-800">{translateUi("Short institution")} <DisplayCounterLine text={institution} maxWords={limits.institutionWords} maxChars={limits.institutionChars} /></span>
            <input value={institution} onChange={(event) => setInstitution(event.target.value)} className={`${inputClass} mt-1`} />
          </label>
          <textarea value={userReason} onChange={(event) => setUserReason(event.target.value)} rows={2} maxLength={1000} placeholder={translateUi("Why (optional, the applicant sees it)")} className={inputClass} />
        </div>
      ) : null}

      {mode === "reject" ? (
        <textarea value={userReason} onChange={(event) => setUserReason(event.target.value)} rows={3} maxLength={1000} placeholder={translateUi("Reason (the applicant sees it and can appeal)")} className={inputClass} />
      ) : null}

      <textarea value={internalNote} onChange={(event) => setInternalNote(event.target.value)} rows={2} maxLength={4000} placeholder={translateUi("Internal note (officers only)")} className={`${inputClass} mt-3`} />
      {problem ? <p className="mt-2 text-xs font-bold text-zinc-500">{translateUi(problem)}</p> : null}
      <button type="button" disabled={busy || Boolean(problem)} onClick={submit} className={`mt-3 h-10 w-full rounded-md text-sm font-black text-white disabled:opacity-40 ${mode === "reject" ? "bg-red-700" : "bg-emerald-700"}`}>
        {busy ? <LoaderCircle size={16} className="mx-auto animate-spin" /> : translateUi(
          mode === "approve" ? (needsSecondApproval(application) ? "Send for second approval" : "Approve verification")
            : mode === "request_info" ? "Send request" : mode === "reject" ? "Reject application" : "Send suggestion")}
      </button>
    </Section>
  );
}

export default function ExploreVerificationDrawer({ applicationId, access, currentUserId, officers = [], limits, onClose, onChanged }) {
  useUiLocale();
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState("");
  const [viewer, setViewer] = useState(null);
  const [assignee, setAssignee] = useState("");
  const can = useCallback((permission) => canAccess(access, permission, "explore"), [access]);

  const load = useCallback(async () => {
    setError("");
    try {
      setDetail(await getExploreVerificationApplication(applicationId));
    } catch (problem) {
      setError(inlineErrorMessage(problem, "Unable to open this application."));
    }
  }, [applicationId]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    function onKey(event) { if (event.key === "Escape") { if (viewer) setViewer(null); else onClose(); } }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, viewer]);

  async function run(action, success) {
    if (busy) return false;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await action();
      if (success) setNotice(typeof success === "function" ? success(result) : success);
      await load();
      onChanged?.();
      return true;
    } catch (problem) {
      setError(inlineErrorMessage(problem, "That did not work. Try again."));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function openEvidence(item) {
    setOpening(item.id);
    setError("");
    try {
      const url = item.kind === "emblem" ? emblemUrl(item.storagePath) : await exploreEvidenceUrl(item.storagePath);
      if (String(item.mimeType).startsWith("image/")) setViewer({ url, label: EVIDENCE_LABELS[item.kind] || item.kind });
      else window.open(url, "_blank", "noopener,noreferrer");
    } catch (problem) {
      setError(inlineErrorMessage(problem, "This file could not be opened."));
    } finally {
      setOpening("");
    }
  }

  const application = detail?.application;
  const account = detail?.account || {};
  const evidence = useMemo(() => detail?.evidence || [], [detail]);
  const ownApplication = application && application.user_id === currentUserId;
  const waitingSecond = Boolean(detail?.pendingApproval);
  const canDecide = application && can("explore_verification.decide") && !ownApplication && !waitingSecond && DECIDABLE_STATUSES.includes(application.status);
  const canAssign = application && can("explore_verification.decide") && !ownApplication && OPEN_REVIEW_STATUSES.includes(application.status);
  const age = ageFrom(application?.date_of_birth);
  const professional = application?.kind === "professional";
  const picture = emblemOf({ evidence });
  const workCountry = application?.institution_country_iso || application?.country_iso || "";

  return (
    <aside className="fixed inset-0 z-50 flex justify-end bg-zinc-950/40" role="dialog" aria-modal="true" aria-label={translateUi("Verification application")}>
      <button type="button" aria-label={translateUi("Close")} onClick={onClose} className="flex-1" />
      <section className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl">
        <header className="flex items-start justify-between gap-3 border-b border-zinc-200 p-5">
          <div className="min-w-0">
            <p className="text-[11px] font-black uppercase tracking-wide text-emerald-700">
              {application ? `${translateUi(categoryLabel(application.kind, application.sector))} ${translateUi("verification")}` : translateUi("Verification")}
            </p>
            <h2 className="mt-0.5 truncate text-xl font-black text-zinc-950">{account.displayName || application?.legal_name || "…"}</h2>
            <p className="mt-0.5 truncate text-sm font-bold text-zinc-500">
              {account.username ? `@${account.username} · ` : ""}{account.publicUserId || ""}
            </p>
            {application ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Pill className={STATUS_TONES[application.status] || "bg-zinc-100 text-zinc-600 ring-zinc-200"}>{translateUi(STATUS_LABELS[application.status] || titleCase(application.status))}</Pill>
                <span className="text-xs font-bold text-zinc-500">{application.reference} · {translateUi("round")} {application.review_round} · {translateUi(SOURCE_LABELS[application.source] || "")}</span>
              </div>
            ) : null}
          </div>
          <button type="button" onClick={onClose} aria-label={translateUi("Close")} className="grid h-9 w-9 flex-none place-items-center rounded-md text-zinc-400 hover:bg-zinc-100"><X size={18} /></button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {error ? <p role="alert" className="mx-5 mt-4 rounded-md bg-red-50 px-3 py-2 text-sm font-bold text-red-700">{translateUi(error)}</p> : null}
          {notice ? <p role="status" className="mx-5 mt-4 rounded-md bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-800">{translateUi(notice)}</p> : null}
          {!detail && !error ? <p className="flex items-center gap-2 p-5 text-sm font-bold text-zinc-500"><LoaderCircle size={16} className="animate-spin" /> {translateUi("Loading…")}</p> : null}

          {application ? (
            <>
              {ownApplication || waitingSecond || account.deactivated || detail.restrictions?.length || application.correction_status === "proposed" ? (
                <div className="space-y-2 px-5 pt-4">
                  {ownApplication ? <Warning text="This is your own application. Another officer must review it." /> : null}
                  {waitingSecond ? <Warning text="Waiting for a second officer. Answer it under Second approvals." /> : null}
                  {account.deactivated ? <Warning text="This account is deactivated." /> : null}
                  {(detail.restrictions || []).map((item, index) => <Warning key={index} text={`${translateUi("Account restriction")}: ${titleCase(item.status)}${item.reason ? ` — ${item.reason}` : ""}`} />)}
                  {application.correction_status === "proposed" ? <Warning text={`${translateUi("Waiting for the applicant to answer your title suggestion")}: ${application.suggested_display_position} · ${application.suggested_display_institution}`} /> : null}
                </div>
              ) : null}

              {application.info_request?.note && application.status !== "approved" ? (
                <Section title="Last information request">
                  <p className="text-sm font-semibold text-zinc-800">{application.info_request.note}</p>
                  <p className="mt-1 text-xs font-bold text-zinc-500">{(application.info_request.items || []).map((key) => translateUi(INFO_ITEMS.find(([value]) => value === key)?.[1] || key)).join(" · ")}</p>
                </Section>
              ) : null}

              {canAssign ? (
                <Section title="Assignment">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <p className="flex-1 text-sm font-semibold text-zinc-700">
                      {application.assigned_to
                        ? `${translateUi("Assigned to")} ${officers.find((item) => item.userId === application.assigned_to)?.name || translateUi("another officer")}`
                        : translateUi("Not assigned")}
                    </p>
                    <select value={assignee} onChange={(event) => setAssignee(event.target.value)} className={`${inputClass} sm:w-48`}>
                      <option value="">{translateUi("Me")}</option>
                      {officers.filter((item) => !item.isMe && item.userId !== application.user_id).map((item) => <option key={item.userId} value={item.userId}>{item.name}</option>)}
                    </select>
                    <button type="button" disabled={busy} onClick={() => run(() => assignExploreVerification(application.id, assignee || null), "Assigned.")} className="h-9 rounded-md border border-zinc-200 px-3 text-sm font-black text-zinc-800 hover:bg-zinc-50 disabled:opacity-50">
                      {translateUi("Assign")}
                    </button>
                  </div>
                </Section>
              ) : null}

              <Section title="Account">
                <dl className="grid gap-3 sm:grid-cols-2">
                  <Fact label="KunThai ID" value={account.publicUserId} />
                  <Fact label="Account created" value={account.createdAt ? formatDateTime(account.createdAt) : ""} />
                  <Fact label="Email confirmed" value={translateUi(account.emailConfirmed ? "Yes" : "No")} />
                  <Fact label="Phone confirmed" value={translateUi(account.phoneConfirmed ? "Yes" : "No")} />
                  <Fact label="Account country" value={account.accountCountry} />
                  <Fact label="Submitted" value={application.submitted_at ? `${formatDateTime(application.submitted_at)} (${formatRelativeTime(application.submitted_at)})` : ""} />
                </dl>
              </Section>

              {detail.reusedCredential ? (
                <Section title="Identity">
                  <p className="text-sm font-semibold text-zinc-800">
                    {translateUi("Uses an existing verified identity")} ({detail.reusedCredential.assurance_level}, {translateUi("granted")} {formatDateTime(detail.reusedCredential.granted_at)}, {translateUi(titleCase(detail.reusedCredential.status))}).
                  </p>
                </Section>
              ) : (
                <Section title="Identity">
                  <dl className="grid gap-3 sm:grid-cols-2">
                    <Fact label="Legal name" value={application.legal_name} />
                    <Fact label="Date of birth" value={application.date_of_birth ? `${application.date_of_birth}${age !== null ? ` (${age})` : ""}` : ""} />
                    <Fact label="Country" value={application.country_iso} />
                    <Fact label="Document" value={`${translateUi(ID_TYPE_LABELS[application.id_document_type] || titleCase(application.id_document_type))}${application.id_issuing_country_iso ? ` · ${application.id_issuing_country_iso}` : ""}`} />
                  </dl>
                  {application.date_of_birth && !isAdult(application.date_of_birth, limits.minimumAge) ? <Warning text="The applicant is under the minimum age." /> : null}
                </Section>
              )}

              {professional ? (
                <Section title="Professional details">
                  {isHighOffice(application.sector, application.official_position) ? (
                    <div className="mb-3"><Warning text="High office. Confirm it on an official government website before you approve." /></div>
                  ) : null}
                  <div className="mb-4 rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2.5" data-officer-preview>
                    <p className="mb-1.5 text-[11px] font-black uppercase text-zinc-400">{translateUi("How it looks on posts")}</p>
                    <LinesWithEmblem identity={{ category: application.sector, countryIso: workCountry, emblemPath: picture?.storagePath }} institution={application.display_institution}>
                      <span className="block truncate text-[13px] font-semibold leading-[17px] text-zinc-900">{application.display_position || "—"}</span>
                      <span className="block truncate text-[12px] leading-[16px] text-zinc-500">{application.display_institution || "—"}</span>
                    </LinesWithEmblem>
                    {picture && can("explore_verification.decide") && !ownApplication ? <RemovePicture busy={busy} onRemove={(reason) => run(() => removeExploreVerificationEmblem(application.id, reason), "Picture removed.")} /> : null}
                  </div>
                  <dl className="grid gap-3 sm:grid-cols-2">
                    <Fact label="Sector" value={translateUi(categoryLabel(application.kind, application.sector))} />
                    {application.profession ? <Fact label="Profession" value={application.profession} /> : null}
                    <Fact label="Official position" value={application.official_position} />
                    <Fact label="Official institution" value={application.official_institution} />
                    <Fact label="Short position on posts" value={<>{application.display_position} <DisplayCounterLine text={application.display_position} maxWords={limits.positionWords} maxChars={limits.positionChars} /></>} />
                    <Fact label="Short institution on posts" value={<>{application.display_institution} <DisplayCounterLine text={application.display_institution} maxWords={limits.institutionWords} maxChars={limits.institutionChars} /></>} />
                    <Fact label="Institution country" value={workCountry ? `${getCountryProfile(workCountry)?.name || workCountry} (${workCountry})` : ""} />
                    {sectorDetailRows(application.sector_details).map(([key, label, value]) => <Fact key={key} label={label} value={["level", "worksFor", "scope"].includes(key) ? translateUi(value) : value} />)}
                    <Fact label="Institutional email" value={application.institutional_email} />
                    <Fact label="Institution website" value={application.institutional_website ? <a href={/^https?:\/\//i.test(application.institutional_website) ? application.institutional_website : `https://${application.institutional_website}`} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-emerald-700 underline">{application.institutional_website}<ExternalLink size={12} /></a> : ""} />
                    <Fact label="Public display agreed" value={application.public_display_consent_at ? formatDateTime(application.public_display_consent_at) : translateUi("No")} />
                    <Fact label="Applicant's note" value={application.explanation} wide />
                  </dl>
                </Section>
              ) : null}

              <Section title="Evidence">
                {evidence.length ? (
                  <ul className="space-y-2">
                    {evidence.map((item) => <EvidenceRow key={item.id} item={item} asked={application.video_challenge?.used} opening={opening === item.id} onOpen={openEvidence} />)}
                  </ul>
                ) : <p className="text-sm font-semibold text-zinc-500">{translateUi("No files.")}</p>}
                <p className="mt-2 text-[11px] font-semibold text-zinc-500">{translateUi("Compare the selfie with the document photo by eye. KunThai does not run face recognition or liveness checks. Links expire after 5 minutes; do not download or share files.")}</p>
              </Section>

              {canDecide ? <DecisionPanel key={`${application.id}-${application.review_round}-${application.correction_status}`} detail={detail} limits={limits} busy={busy}
                onDecide={(decision, details) => run(() => decideExploreVerification(application.id, decision, details), (result) => (
                  result?.status === "pending_second_approval" ? "Sent to a second officer." : result?.status === "approved" ? "Approved. The badge is live." : "Saved."
                ))} /> : null}

              {detail.reviews?.length ? (
                <Section title="Review history">
                  <ol className="space-y-2">
                    {[...detail.reviews].reverse().map((review) => (
                      <li key={review.id} className="rounded-md bg-zinc-50 px-3 py-2">
                        <p className="text-xs font-black text-zinc-800">{translateUi(REVIEW_LABELS[review.decision] || titleCase(review.decision))} <span className="font-bold text-zinc-400">· {formatDateTime(review.created_at)}</span></p>
                        {review.user_reason ? <p className="mt-0.5 text-xs font-semibold text-zinc-700">{review.user_reason}</p> : null}
                        {review.internal_note ? <p className="mt-0.5 text-xs font-semibold italic text-zinc-500">{translateUi("Internal")}: {review.internal_note}</p> : null}
                      </li>
                    ))}
                  </ol>
                </Section>
              ) : null}

              {detail.credentials?.length ? (
                <Section title="Badges on this account">
                  <ul className="space-y-2">
                    {detail.credentials.map((credential) => (
                      <CredentialRow key={credential.id} credential={credential} can={(permission) => can(permission) && !ownApplication} busy={busy}
                        onAction={(item, action, reason) => run(() => setExploreCredentialStatus(item.id, action, reason), (result) => (
                          result?.status === "pending_second_approval" ? "Revocation sent to a second officer." : "Badge updated."
                        ))} />
                    ))}
                  </ul>
                </Section>
              ) : null}

              {detail.otherApplications?.length ? (
                <Section title="Other applications">
                  <ul className="space-y-1.5">
                    {detail.otherApplications.map((other) => (
                      <li key={other.id} className="flex items-center justify-between gap-3 text-sm">
                        <span className="font-semibold text-zinc-800">{other.reference} · {translateUi(categoryLabel(other.kind, other.sector))}</span>
                        <Pill className={STATUS_TONES[other.status] || "bg-zinc-100 text-zinc-600 ring-zinc-200"}>{translateUi(STATUS_LABELS[other.status] || titleCase(other.status))}</Pill>
                      </li>
                    ))}
                  </ul>
                </Section>
              ) : null}

              {detail.history?.length ? (
                <Section title="Timeline">
                  <ol className="space-y-1">
                    {detail.history.slice(0, 30).map((item) => (
                      <li key={item.id} className="flex justify-between gap-3 text-xs">
                        <span className="font-semibold text-zinc-700">{translateUi(titleCase(item.event))}{item.public_note ? ` — ${item.public_note}` : ""}</span>
                        <span className="flex-none font-bold text-zinc-400">{formatDateTime(item.created_at)}</span>
                      </li>
                    ))}
                  </ol>
                </Section>
              ) : null}
            </>
          ) : null}
        </div>
      </section>

      {viewer ? (
        <div className="fixed inset-0 z-[60] flex flex-col bg-zinc-950/90 p-4" role="dialog" aria-modal="true" aria-label={translateUi(viewer.label)}>
          <div className="mb-3 flex items-center justify-between text-white">
            <p className="text-sm font-black">{translateUi(viewer.label)}</p>
            <button type="button" onClick={() => setViewer(null)} aria-label={translateUi("Close")} className="grid h-9 w-9 place-items-center rounded-md hover:bg-white/10"><X size={18} /></button>
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center">
            <img src={viewer.url} alt={translateUi(viewer.label)} referrerPolicy="no-referrer" className="max-h-full max-w-full rounded-md object-contain" onContextMenu={(event) => event.preventDefault()} />
          </div>
        </div>
      ) : null}
    </aside>
  );
}

function Warning({ text }) {
  useUiLocale();
  return (
    <p className="flex items-start gap-2 rounded-md bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900">
      <AlertTriangle size={14} className="mt-0.5 flex-none" /> {translateUi(text)}
    </p>
  );
}
