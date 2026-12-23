import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, LoaderCircle, Search, Send, X } from "lucide-react";

import { formatDateTime, formatRelativeTime } from "../adminConfig";
import {
  createExploreInvitations,
  sendExploreEmailInvitation,
  getExploreInvitationAnalytics,
  getExploreInvitations,
  getExploreVerificationSettings,
  manageExploreInvitation,
  searchExploreVerificationAccounts,
} from "../exploreVerificationAdminService";
import {
  INVITATION_SKIP_REASONS,
  INVITATION_STATUS_LABELS,
  INVITATION_STATUS_TONES,
  MAX_INVITATION_MESSAGE,
  SECTOR_LABELS,
  STATUS_LABELS,
  canResendInvitation,
  emailInvitationProblem,
  categoryLabel,
  invitationMessageHasLink,
  invitationProblem,
  inviteEligibilityNote,
  percent,
} from "../exploreVerificationRules";
import { Avatar, StatusLine } from "./ExploreDirectVerificationPanel";
import { VerificationBadgeIcon } from "../../components/Explore/shared/verification/VerificationBadge";
import { inlineErrorMessage } from "../../Backend/services/friendlyErrorService";
import { uiText as translateUi, useI18n as useUiLocale } from "../../i18n/index.js";

// Officer side of invitations: send them, follow them up, and see how many
// turn into applications and badges. An invitation only asks someone to
// apply; it never verifies anyone.

const inputClass = "w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm font-semibold text-zinc-900 outline-none focus:border-emerald-600";
const STATUS_FILTERS = [["open", "Open"], ["accepted", "Accepted"], ["declined", "Declined"], ["expired", "Expired"], ["cancelled", "Cancelled"], ["all", "All"]];
const PERIODS = [[30, "30 days"], [90, "90 days"], [365, "12 months"]];

function inviteLabel(kind, sector) {
  if (kind === "standard") return "Standard";
  return sector ? categoryLabel("professional", sector) : "Professional (they choose)";
}

// --- Analytics --------------------------------------------------------------

function Analytics({ reloadKey }) {
  useUiLocale();
  const [days, setDays] = useState(90);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getExploreInvitationAnalytics(days)
      .then((result) => { if (active) { setData(result); setError(""); } })
      .catch((problem) => { if (active) setError(inlineErrorMessage(problem, "Unable to load invitation analytics.")); });
    return () => { active = false; };
  }, [days, reloadKey]);

  const f = data?.funnel || {};
  const steps = [
    ["Sent", f.sent, ""],
    ["Seen", f.viewed, percent(f.viewed, f.sent)],
    ["Accepted", f.accepted, percent(f.accepted, f.sent)],
    ["Applied", f.submitted, percent(f.submitted, f.sent)],
    ["Verified", f.approved, percent(f.approved, f.sent)],
  ];
  const max = Math.max(1, Number(f.sent) || 0);

  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-black uppercase tracking-wide text-zinc-500">{translateUi("Invitation results")}</h3>
        <div className="flex gap-1" role="group" aria-label={translateUi("Period")}>
          {PERIODS.map(([value, label]) => (
            <button key={value} type="button" aria-pressed={days === value} onClick={() => setDays(value)}
              className={`h-8 rounded-md px-2.5 text-xs font-black ${days === value ? "bg-zinc-950 text-white" : "text-zinc-600 hover:bg-zinc-100"}`}>
              {translateUi(label)}
            </button>
          ))}
        </div>
      </div>
      {error ? <p role="alert" className="mt-3 text-sm font-bold text-red-700">{translateUi(error)}</p> : null}
      {!data && !error ? <p className="mt-3 flex items-center gap-2 text-sm font-bold text-zinc-500"><LoaderCircle size={16} className="animate-spin" /> {translateUi("Loading…")}</p> : null}
      {data ? (
        <>
          <ol className="mt-4 space-y-2">
            {steps.map(([label, value, rate]) => (
              <li key={label} className="grid grid-cols-[5.5rem_minmax(0,1fr)_4.5rem] items-center gap-3">
                <span className="text-xs font-black text-zinc-600">{translateUi(label)}</span>
                <span className="h-6 overflow-hidden rounded bg-zinc-100">
                  <span className="block h-full rounded bg-[#2583EF]" style={{ width: `${Math.max(2, ((Number(value) || 0) / max) * 100)}%` }} />
                </span>
                <span className="text-right text-sm font-black tabular-nums text-zinc-950">{Number(value) || 0}<span className="ml-1 text-[11px] font-bold text-zinc-400">{rate}</span></span>
              </li>
            ))}
          </ol>
          <p className="mt-3 text-xs font-semibold text-zinc-500">
            {translateUi("Open")} {f.open || 0} · {translateUi("Maybe later")} {f.later || 0} · {translateUi("Declined")} {f.declined || 0} · {translateUi("Expired")} {f.expired || 0} · {translateUi("Cancelled")} {f.cancelled || 0} · {translateUi("Rejected after applying")} {f.rejected || 0}
          </p>
          {Object.keys(data.byCategory || {}).length ? (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[22rem] text-left text-xs">
                <thead className="text-[11px] font-black uppercase text-zinc-400">
                  <tr><th className="py-1 pr-2">{translateUi("Category")}</th><th className="px-2 text-right">{translateUi("Sent")}</th><th className="px-2 text-right">{translateUi("Accepted")}</th><th className="px-2 text-right">{translateUi("Applied")}</th><th className="pl-2 text-right">{translateUi("Verified")}</th></tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 font-semibold text-zinc-800">
                  {Object.entries(data.byCategory).map(([category, row]) => (
                    <tr key={category}>
                      <td className="py-1.5 pr-2">{translateUi(category === "standard" ? "Standard" : category === "any" ? "Professional (they choose)" : categoryLabel("professional", category))}</td>
                      <td className="px-2 text-right tabular-nums">{row.sent}</td>
                      <td className="px-2 text-right tabular-nums">{row.accepted}</td>
                      <td className="px-2 text-right tabular-nums">{row.submitted}</td>
                      <td className="pl-2 text-right tabular-nums">{row.approved} <span className="text-zinc-400">{percent(row.approved, row.sent)}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {data.batches?.length ? (
            <div className="mt-4">
              <p className="text-[11px] font-black uppercase text-zinc-400">{translateUi("Recent batches")}</p>
              <ul className="mt-1 divide-y divide-zinc-100 text-xs font-semibold text-zinc-700">
                {data.batches.map((batch) => (
                  <li key={batch.batchId} className="flex flex-wrap justify-between gap-2 py-1.5">
                    <span>{formatDateTime(batch.createdAt)} · {translateUi(inviteLabel(batch.kind, batch.suggestedSector))}</span>
                    <span className="tabular-nums">{batch.sent} {translateUi("sent")} · {batch.accepted} {translateUi("accepted")} · {batch.approved} {translateUi("verified")}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

// --- New invitation ---------------------------------------------------------

function NewInvitation({ settings, onSent }) {
  useUiLocale();
  const validity = settings?.invitationValidityDays || [7, 14, 30, 60];
  const [channel, setChannel] = useState("account");
  const [form, setForm] = useState(() => ({ kind: "standard", sector: "", recipients: [], name: "", email: "", message: "", validDays: settings?.invitationDefaultDays || 14 }));
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [outcome, setOutcome] = useState(null);
  const set = (patch) => { setForm((current) => ({ ...current, ...patch })); setOutcome(null); };
  const byEmail = channel === "email";
  const problem = byEmail ? emailInvitationProblem(form, settings || {}) : invitationProblem(form, settings || {});
  const started = byEmail ? Boolean(form.name.trim() || form.email.trim()) : form.recipients.length > 0;

  const runSearch = useCallback(async (text) => {
    if (text.length < 2) { setResults([]); return; }
    setSearching(true);
    try {
      setResults(await searchExploreVerificationAccounts(text));
      setError("");
    } catch (problemError) {
      setError(inlineErrorMessage(problemError, "Unable to search accounts."));
    } finally {
      setSearching(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => runSearch(query.trim()), 350);
    return () => clearTimeout(timer);
  }, [query, runSearch]);

  function add(account) {
    if (form.recipients.some((item) => item.userId === account.userId)) return;
    set({ recipients: [...form.recipients, account] });
    setQuery("");
    setResults([]);
  }

  async function sendEmail() {
    setBusy(true);
    setError("");
    try {
      await sendExploreEmailInvitation("create", {
        name: form.name.trim(),
        email: form.email.trim(),
        kind: form.kind,
        suggestedSector: form.kind === "professional" ? form.sector || null : null,
        message: form.message.trim(),
        validDays: Number(form.validDays),
      });
      setOutcome({ email: form.name.trim(), created: 1, skipped: [] });
      setForm((current) => ({ ...current, name: "", email: "", message: "" }));
      onSent();
    } catch (problemError) {
      setError(inlineErrorMessage(problemError, "Unable to send the email invitation."));
      onSent();
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    if (byEmail) return sendEmail();
    setBusy(true);
    setError("");
    try {
      // "Both" is two invitations, so each can be accepted on its own.
      const kinds = form.kind === "both" ? ["standard", "professional"] : [form.kind];
      const result = { created: [], skipped: [] };
      for (const kind of kinds) {
        const sent = await createExploreInvitations({
          userIds: form.recipients.map((item) => item.userId),
          kind,
          suggestedSector: kind === "professional" ? form.sector || null : null,
          message: form.message.trim(),
          validDays: Number(form.validDays),
        });
        result.created.push(...(sent?.created || []));
        result.skipped.push(...(sent?.skipped || []).map((item) => ({ ...item, kind })));
      }
      const names = Object.fromEntries(form.recipients.map((item) => [item.userId, item.displayName || item.username]));
      setOutcome({
        created: result.created.length,
        skipped: result.skipped.map((item) => ({
          name: `${names[item.userId] || item.userId}${kinds.length > 1 ? ` (${translateUi(inviteLabel(item.kind, item.kind === "professional" ? form.sector : ""))})` : ""}`,
          reason: item.reason,
        })),
      });
      setForm((current) => ({ ...current, recipients: [], message: "" }));
      onSent();
    } catch (problemError) {
      setError(inlineErrorMessage(problemError, "Unable to send the invitations."));
    } finally {
      setBusy(false);
    }
  }

  const professional = form.kind !== "standard";
  const sector = professional ? form.sector : "";

  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-4">
      <p className="text-sm font-black text-zinc-950">{translateUi("New invitation")}</p>
      <p className="mt-0.5 text-xs font-semibold text-zinc-500">{translateUi("An invitation asks someone to apply. It never verifies them: their application is reviewed like any other.")}</p>

      <div className="mt-4 space-y-4">
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-zinc-100 p-1" role="group" aria-label={translateUi("Who to invite")}>
          {[["account", "People on KunThai"], ["email", "By email (no account yet)"]].map(([value, label]) => (
            <button key={value} type="button" aria-pressed={channel === value} onClick={() => { setChannel(value); setOutcome(null); setError(""); if (value === "email" && form.kind === "both") set({ kind: "standard" }); }}
              className={`min-h-9 rounded-md px-2 text-xs font-black sm:text-sm ${channel === value ? "bg-white text-zinc-950 shadow-sm" : "text-zinc-600"}`}>
              {translateUi(label)}
            </button>
          ))}
        </div>
        <fieldset>
          <legend className="mb-1.5 text-xs font-black uppercase text-zinc-500">{translateUi("Verification")}</legend>
          <div className="flex flex-wrap gap-1.5">
            {[["standard", "Standard"], ["professional", "Professional"], ...(byEmail ? [] : [["both", "Both"]])].map(([value, label]) => (
              <button key={value} type="button" aria-pressed={form.kind === value} onClick={() => set({ kind: value })}
                className={`h-9 rounded-md border px-3 text-sm font-black ${form.kind === value ? "border-emerald-600 bg-emerald-50 text-emerald-900" : "border-zinc-200 text-zinc-700 hover:bg-zinc-50"}`}>
                {translateUi(label)}
              </button>
            ))}
          </div>
          {professional ? (
            <label className="mt-2 block">
              <span className="text-xs font-bold text-zinc-600">{translateUi("Suggested category")}</span>
              <select value={form.sector} onChange={(event) => set({ sector: event.target.value })} className={`${inputClass} mt-1`}>
                <option value="">{translateUi("Let them choose")}</option>
                {Object.entries(SECTOR_LABELS).map(([key, label]) => <option key={key} value={key}>{translateUi(label)}</option>)}
              </select>
            </label>
          ) : null}
        </fieldset>

        {byEmail ? (
          <fieldset className="space-y-2">
            <legend className="mb-1.5 text-xs font-black uppercase text-zinc-500">{translateUi("Person")}</legend>
            <label className="block">
              <span className="text-xs font-bold text-zinc-600">{translateUi("Name")}</span>
              <input value={form.name} onChange={(event) => set({ name: event.target.value })} maxLength={80} autoComplete="off" className={`${inputClass} mt-1`} />
            </label>
            <label className="block">
              <span className="text-xs font-bold text-zinc-600">{translateUi("Email address")}</span>
              <input type="email" inputMode="email" value={form.email} onChange={(event) => set({ email: event.target.value })} maxLength={254} autoComplete="off" className={`${inputClass} mt-1`} />
            </label>
            <p className="text-[11px] font-semibold text-zinc-500">{translateUi("Only for people without a KunThai account. They can only open the invitation with an account that uses this email. One person at a time, up to 50 a day.")}</p>
          </fieldset>
        ) : (
        <fieldset>
          <legend className="mb-1.5 text-xs font-black uppercase text-zinc-500">
            {translateUi("People")} <span className="font-bold normal-case text-zinc-400">({form.recipients.length}/{settings?.invitationBatchMax || 200})</span>
          </legend>
          {form.recipients.length ? (
            <ul className="mb-2 flex flex-wrap gap-1.5">
              {form.recipients.map((account) => (
                <li key={account.userId} className="flex items-center gap-1.5 rounded-full border border-zinc-200 bg-zinc-50 py-0.5 pl-1 pr-1.5 text-xs font-bold text-zinc-800">
                  <Avatar account={account} size={22} />
                  <span className="max-w-40 truncate">{account.displayName || account.username}</span>
                  <span className="text-zinc-400">{account.publicUserId}</span>
                  <button type="button" onClick={() => set({ recipients: form.recipients.filter((item) => item.userId !== account.userId) })}
                    aria-label={`${translateUi("Remove")} ${account.displayName || account.username}`} className="grid h-5 w-5 place-items-center rounded-full text-zinc-500 hover:bg-zinc-200">
                    <X size={12} />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <label className="relative block">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <span className="sr-only">{translateUi("Search accounts")}</span>
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={translateUi("Add by name, @username or KTU-…")}
              className="h-10 w-full rounded-md border border-zinc-200 bg-white pl-9 pr-3 text-sm font-semibold outline-none focus:border-emerald-600" />
          </label>
          {searching ? <p className="mt-2 flex items-center gap-2 text-xs font-bold text-zinc-500"><LoaderCircle size={14} className="animate-spin" /> {translateUi("Searching…")}</p> : null}
          {results.length ? (
            <ul className="mt-2 max-h-72 divide-y divide-zinc-100 overflow-y-auto rounded-md border border-zinc-200">
              {results.map((account) => {
                const note = inviteEligibilityNote(account, form.kind);
                const added = form.recipients.some((item) => item.userId === account.userId);
                return (
                  <li key={account.userId}>
                    <button type="button" disabled={Boolean(note) || added} onClick={() => add(account)}
                      className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-60">
                      <Avatar account={account} size={32} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-black text-zinc-950">{account.displayName || account.username}</span>
                        <span className="block truncate text-xs font-semibold text-zinc-500">{account.username ? `@${account.username} · ` : ""}{account.publicUserId}</span>
                        <StatusLine account={account} />
                      </span>
                      <span className="text-[11px] font-bold text-zinc-400">{translateUi(added ? "Added" : note || "Add")}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </fieldset>
        )}

        <label className="block">
          <span className="text-xs font-black uppercase text-zinc-500">{translateUi("Personal message (optional)")}</span>
          <textarea value={form.message} onChange={(event) => set({ message: event.target.value })} rows={3} maxLength={MAX_INVITATION_MESSAGE}
            placeholder={translateUi("Why you are inviting them, in a sentence or two.")} className={`${inputClass} mt-1`} />
          <span className="mt-0.5 flex justify-between gap-2 text-[11px] font-bold text-zinc-400">
            <span className={invitationMessageHasLink(form.message) ? "text-amber-700" : ""}>
              {translateUi(invitationMessageHasLink(form.message) ? "Links are removed from messages, so people are not sent to other sites." : "No links: they are removed.")}
            </span>
            <span className="tabular-nums">{form.message.length}/{MAX_INVITATION_MESSAGE}</span>
          </span>
        </label>

        <label className="block">
          <span className="text-xs font-black uppercase text-zinc-500">{translateUi("Open for")}</span>
          <select value={form.validDays} onChange={(event) => set({ validDays: Number(event.target.value) })} className={`${inputClass} mt-1 block sm:w-48`}>
            {validity.map((value) => <option key={value} value={value}>{value} {translateUi("days")}</option>)}
          </select>
        </label>

        <div>
          <p className="mb-1.5 text-xs font-black uppercase text-zinc-500">{translateUi("What they see")}</p>
          <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3">
            <p className="flex items-center gap-1.5 text-sm font-black text-zinc-950">
              <VerificationBadgeIcon category={sector || "standard"} size={16} />
              {translateUi(form.kind === "standard" ? "Get your account verified" : "Apply for professional verification")}
            </p>
            {sector ? <p className="mt-0.5 text-xs font-semibold text-zinc-500">{translateUi("Suggested category")}: {translateUi(SECTOR_LABELS[sector])}</p> : null}
            {form.message.trim() ? <p className="mt-1 text-sm font-medium italic text-zinc-700">“{form.message.trim().replace(/(https?:\/\/|www\.)\S+/gi, "").trim()}”</p> : null}
            <p className="mt-1 text-xs font-semibold text-zinc-500">{translateUi(byEmail
              ? "An email from KunThai Verification with a link. They sign in or create an account with that email, then accept, decline or decide later in Account Verification."
              : "An animation from the notification button on Explore and at the top of their profile, a notification and a push message. They can apply, decline or decide later.")}</p>
          </div>
        </div>

        {error ? <p role="alert" className="text-sm font-bold text-red-700">{translateUi(error)}</p> : null}
        {outcome ? (
          <div role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-900">
            {outcome.email ? `${translateUi("Email invitation sent to")} ${outcome.email}.` : `${outcome.created} ${translateUi(outcome.created === 1 ? "invitation sent." : "invitations sent.")}`}
            {outcome.skipped.length ? (
              <ul className="mt-1 text-xs font-semibold text-amber-900">
                {outcome.skipped.map((item) => <li key={`${item.name}-${item.reason}`}>{item.name}: {translateUi(INVITATION_SKIP_REASONS[item.reason] || item.reason)}</li>)}
              </ul>
            ) : null}
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" disabled={Boolean(problem) || busy} onClick={send}
            className="inline-flex h-10 items-center gap-2 rounded-md bg-emerald-700 px-4 text-sm font-black text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-40">
            {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Send size={16} />}
            {translateUi(byEmail ? "Send email invitation" : form.recipients.length > 1 ? `Send ${form.recipients.length} invitations` : "Send invitation")}
          </button>
          {problem && started ? <span className="text-xs font-bold text-zinc-500">{translateUi(problem)}</span> : null}
        </div>
      </div>
    </section>
  );
}

// --- Invitation list ----------------------------------------------------------

function InvitationRow({ invitation, canInvite, validity, onChanged }) {
  useUiLocale();
  const [mode, setMode] = useState("");
  const [days, setDays] = useState(validity[0] || 7);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const open = invitation.status === "active";

  const emailPending = invitation.byEmail && !invitation.claimed;

  async function run(action, options) {
    setBusy(true);
    setError("");
    try {
      if (action === "resend" && emailPending) await sendExploreEmailInvitation("resend", { invitationId: invitation.id });
      else await manageExploreInvitation(invitation.id, action, options);
      setMode("");
      setReason("");
      onChanged();
    } catch (problem) {
      setError(inlineErrorMessage(problem, "Unable to change this invitation."));
    } finally {
      setBusy(false);
    }
  }

  const progress = emailPending ? [
    invitation.emailSent ? translateUi("Email sent · not opened with the invited account yet") : translateUi("Email not sent"),
    invitation.sendCount > 1 ? `${translateUi("Sent")} ×${invitation.sendCount}` : "",
  ].filter(Boolean) : [
    invitation.presentedAt || invitation.viewedAt ? `${translateUi("Seen")} ${formatRelativeTime(invitation.viewedAt || invitation.presentedAt)}` : translateUi("Not seen yet"),
    invitation.laterCount ? `${translateUi("Maybe later")} ×${invitation.laterCount}` : "",
    invitation.sendCount > 1 ? `${translateUi("Sent")} ×${invitation.sendCount}` : "",
    invitation.applicationReference ? `${invitation.applicationReference} · ${translateUi(STATUS_LABELS[invitation.applicationStatus] || invitation.applicationStatus || "")}` : "",
  ].filter(Boolean);

  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-black text-zinc-950">
            {invitation.displayName || invitation.username} <span className="font-semibold text-zinc-500">{invitation.username ? `@${invitation.username} · ` : ""}{invitation.publicUserId}{invitation.byEmail ? `${invitation.publicUserId ? " · " : ""}${translateUi("by email")} ${invitation.email}` : ""}</span>
          </p>
          <p className="mt-0.5 flex items-center gap-1.5 text-xs font-bold text-zinc-700">
            <VerificationBadgeIcon category={invitation.kind === "professional" && invitation.suggestedSector ? invitation.suggestedSector : "standard"} size={13} />
            {translateUi(inviteLabel(invitation.kind, invitation.suggestedSector))}
          </p>
        </div>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-black ${INVITATION_STATUS_TONES[invitation.status] || "bg-zinc-100 text-zinc-600"}`}>
          {translateUi(INVITATION_STATUS_LABELS[invitation.status] || invitation.status)}
        </span>
      </div>
      {invitation.message ? <p className="mt-1 text-xs font-medium italic text-zinc-600">“{invitation.message}”</p> : null}
      <p className="mt-1 text-xs font-semibold text-zinc-500">{progress.join(" · ")}</p>
      <p className="mt-0.5 text-[11px] font-bold text-zinc-400">
        {invitation.createdBy ? `${invitation.createdBy} · ` : invitation.byEmail ? "" : `${translateUi("Automatic (5K followers)")} · `}{formatDateTime(invitation.createdAt)} · {translateUi(open ? "Open until" : "Was open until")} {formatDateTime(invitation.expiresAt)}
      </p>
      {error ? <p role="alert" className="mt-2 text-xs font-bold text-red-700">{translateUi(error)}</p> : null}
      {canInvite && open ? (
        mode === "extend" ? (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <select value={days} onChange={(event) => setDays(Number(event.target.value))} className="h-8 rounded-md border border-zinc-200 px-2 text-xs font-bold">
              {validity.map((value) => <option key={value} value={value}>+{value} {translateUi("days")}</option>)}
            </select>
            <button type="button" disabled={busy} onClick={() => run("extend", { days })} className="h-8 rounded-md bg-zinc-950 px-3 text-xs font-black text-white disabled:opacity-40">{translateUi("Extend")}</button>
            <button type="button" onClick={() => setMode("")} className="h-8 rounded-md px-2 text-xs font-bold text-zinc-600 hover:bg-zinc-100">{translateUi("Cancel")}</button>
          </div>
        ) : mode === "cancel" ? (
          <div className="mt-2 space-y-2">
            <input value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} placeholder={translateUi("Why are you cancelling it? (kept in the audit log)")} className={`${inputClass} text-xs`} />
            <div className="flex gap-2">
              <button type="button" disabled={busy || reason.trim().length < 3} onClick={() => run("cancel", { reason: reason.trim() })}
                className="h-8 rounded-md bg-red-700 px-3 text-xs font-black text-white disabled:opacity-40">{translateUi("Cancel invitation")}</button>
              <button type="button" onClick={() => setMode("")} className="h-8 rounded-md px-2 text-xs font-bold text-zinc-600 hover:bg-zinc-100">{translateUi("Keep it")}</button>
            </div>
          </div>
        ) : (
          <div className="mt-2 flex flex-wrap gap-1.5">
            <button type="button" disabled={busy || !(canResendInvitation(invitation) || (emailPending && !invitation.emailSent))} onClick={() => run("resend")}
              title={canResendInvitation(invitation) || (emailPending && !invitation.emailSent) ? "" : translateUi("An invitation can be resent once a day.")}
              className="h-8 rounded-md border border-zinc-200 px-3 text-xs font-black text-zinc-700 hover:bg-zinc-50 disabled:opacity-40">{translateUi("Send a reminder")}</button>
            <button type="button" onClick={() => setMode("extend")} className="h-8 rounded-md border border-zinc-200 px-3 text-xs font-black text-zinc-700 hover:bg-zinc-50">{translateUi("Extend")}</button>
            <button type="button" onClick={() => setMode("cancel")} className="h-8 rounded-md border border-zinc-200 px-3 text-xs font-black text-red-700 hover:bg-red-50">{translateUi("Cancel")}</button>
          </div>
        )
      ) : null}
    </li>
  );
}

function InvitationList({ canInvite, validity, reloadKey, onChanged }) {
  useUiLocale();
  const [status, setStatus] = useState("open");
  const [kind, setKind] = useState("");
  const [search, setSearch] = useState("");
  const [data, setData] = useState({ total: 0, rows: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    const timer = setTimeout(() => {
      getExploreInvitations({ status, kind: kind || null, search: search.trim() })
        .then((result) => { if (active) { setData(result); setError(""); } })
        .catch((problem) => { if (active) setError(inlineErrorMessage(problem, "Unable to load invitations.")); })
        .finally(() => { if (active) setLoading(false); });
    }, search ? 300 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [status, kind, search, reloadKey]);

  return (
    <section className="rounded-lg border border-zinc-200 bg-white">
      <div className="space-y-2 border-b border-zinc-100 p-4">
        <h3 className="text-xs font-black uppercase tracking-wide text-zinc-500">{translateUi("Invitations")} <span className="text-zinc-400">({data.total})</span></h3>
        <div className="flex flex-wrap gap-1" role="group" aria-label={translateUi("Status")}>
          {STATUS_FILTERS.map(([value, label]) => (
            <button key={value} type="button" aria-pressed={status === value} onClick={() => setStatus(value)}
              className={`h-8 rounded-md px-2.5 text-xs font-black ${status === value ? "bg-zinc-950 text-white" : "text-zinc-600 hover:bg-zinc-100"}`}>
              {translateUi(label)}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={translateUi("Search name, @username or KTU-…")}
            className="h-9 min-w-0 flex-1 rounded-md border border-zinc-200 px-3 text-xs font-semibold outline-none focus:border-emerald-600" />
          <select value={kind} onChange={(event) => setKind(event.target.value)} className="h-9 rounded-md border border-zinc-200 px-2 text-xs font-bold">
            <option value="">{translateUi("All kinds")}</option>
            <option value="standard">{translateUi("Standard")}</option>
            <option value="professional">{translateUi("Professional")}</option>
          </select>
        </div>
      </div>
      {error ? <p role="alert" className="p-4 text-sm font-bold text-red-700">{translateUi(error)}</p> : null}
      {loading && !data.rows.length ? <p className="flex items-center gap-2 p-4 text-sm font-bold text-zinc-500"><LoaderCircle size={16} className="animate-spin" /> {translateUi("Loading…")}</p> : null}
      {!loading && !data.rows.length && !error ? <p className="p-6 text-center text-sm font-bold text-zinc-400">{translateUi("No invitations here.")}</p> : null}
      <ul className="divide-y divide-zinc-100">
        {data.rows.map((invitation) => (
          <InvitationRow key={invitation.id} invitation={invitation} canInvite={canInvite} validity={validity} onChanged={onChanged} />
        ))}
      </ul>
      {data.total > data.rows.length ? <p className="border-t border-zinc-100 px-4 py-2 text-[11px] font-bold text-zinc-400">{translateUi("Showing the newest")} {data.rows.length}. {translateUi("Search to narrow the list.")}</p> : null}
    </section>
  );
}

export default function ExploreInvitationsPanel({ canInvite, onChanged }) {
  useUiLocale();
  const [settings, setSettings] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    getExploreVerificationSettings().then(setSettings).catch(() => setSettings({}));
  }, []);

  const changed = useCallback(() => {
    setReloadKey((value) => value + 1);
    onChanged?.();
  }, [onChanged]);

  const validity = settings?.invitationValidityDays || [7, 14, 30, 60];

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="space-y-4">
        {!canInvite ? (
          <p className="flex items-start gap-2 rounded-lg border border-zinc-200 bg-white px-4 py-3 text-sm font-bold text-zinc-600">
            <AlertTriangle size={16} className="mt-0.5 flex-none" /> {translateUi("You can see invitations but not send them.")}
          </p>
        ) : settings ? (
          <NewInvitation settings={settings} onSent={changed} />
        ) : (
          <p className="flex items-center gap-2 rounded-lg border border-zinc-200 bg-white p-4 text-sm font-bold text-zinc-500"><LoaderCircle size={16} className="animate-spin" /> {translateUi("Loading…")}</p>
        )}
        <Analytics reloadKey={reloadKey} />
      </div>
      <InvitationList canInvite={canInvite} validity={validity} reloadKey={reloadKey} onChanged={changed} />
    </div>
  );
}
