import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, LoaderCircle, Plus, Search, Trash2, X } from "lucide-react";

import { formatDateTime, formatRelativeTime, titleCase } from "../adminConfig";
import {
  getExploreDirectDecisions,
  grantExploreDirectVerification,
  searchExploreVerificationAccounts,
} from "../exploreVerificationAdminService";
import {
  CHECKLISTS,
  CREDENTIAL_STATUS_TONES,
  DIRECT_REASONS,
  MAX_EVIDENCE_LINKS,
  SOURCE_LABELS,
  categoryLabel,
  cleanEvidenceLinks,
  directEligibilityProblem,
  directNeedsSecondApproval,
  directProblem,
  directReasonLabel,
} from "../exploreVerificationRules";
import { VerificationBadgeIcon } from "../../components/Explore/shared/verification/VerificationBadge";
import { inlineErrorMessage } from "../../Backend/services/friendlyErrorService";
import { uiText as translateUi, useI18n as useUiLocale } from "../../i18n/index.js";

const inputClass = "w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm font-semibold text-zinc-900 outline-none focus:border-emerald-600";

export function Avatar({ account, size = 40 }) {
  const initial = (account.displayName || account.username || "?").trim().charAt(0).toUpperCase();
  return account.avatarUrl ? (
    <img src={account.avatarUrl} alt="" className="flex-none rounded-full object-cover" style={{ width: size, height: size }} />
  ) : (
    <span className="grid flex-none place-items-center rounded-full bg-sky-100 font-black text-sky-800" style={{ width: size, height: size }}>{initial}</span>
  );
}

export function StatusLine({ account }) {
  useUiLocale();
  const parts = [];
  if (account.standardStatus) parts.push(`${translateUi("Standard")} ${translateUi(titleCase(account.standardStatus))}${account.standardSource ? ` (${translateUi(SOURCE_LABELS[account.standardSource] || account.standardSource)})` : ""}`);
  if (account.professionalStatus) parts.push(`${translateUi(categoryLabel("professional", account.professionalSector))} ${translateUi(titleCase(account.professionalStatus))}`);
  if (account.pendingDirect) parts.push(translateUi("Direct verification waiting for a second officer"));
  if (account.openApplication) parts.push(`${translateUi("Open application")} ${account.openApplication}`);
  if (account.restricted) parts.push(translateUi("Account restriction"));
  if (account.deactivated) parts.push(translateUi("Deactivated"));
  return <span className="text-xs font-semibold text-zinc-500">{parts.length ? parts.join(" · ") : translateUi("Not verified")}</span>;
}

function emptyForm() {
  return { reasonCode: "", reasonText: "", links: [""], notes: "", internalNote: "", checklist: {}, confirmed: false };
}

function DirectForm({ account, onCancel, onDone }) {
  useUiLocale();
  const [form, setForm] = useState(emptyForm);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (patch) => setForm((current) => ({ ...current, ...patch, confirmed: patch.confirmed ?? false }));
  const problem = directProblem(account, form);
  const ready = !directProblem(account, { ...form, confirmed: true });
  const secondApproval = directNeedsSecondApproval(form.reasonCode);

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const result = await grantExploreDirectVerification({
        userId: account.userId,
        reasonCode: form.reasonCode,
        reasonText: form.reasonText.trim(),
        links: cleanEvidenceLinks(form.links),
        notes: form.notes.trim(),
        internalNote: form.internalNote.trim(),
        checklist: form.checklist,
      });
      onDone(result?.status === "pending_second_approval"
        ? "Sent to a second officer. The badge goes live when they approve."
        : `${account.displayName || account.username} ${translateUi("is now verified. They have been notified.")}`);
    } catch (problemError) {
      setError(inlineErrorMessage(problemError, "Unable to verify this account."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-lg border border-zinc-200 bg-white">
      <header className="flex items-start gap-3 border-b border-zinc-100 p-4">
        <Avatar account={account} size={48} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-black text-zinc-950">{account.displayName || account.username}</p>
          <p className="truncate text-sm font-semibold text-zinc-500">{account.username ? `@${account.username} · ` : ""}{account.publicUserId}</p>
          <p className="mt-0.5 text-xs font-semibold text-zinc-500">{translateUi("Account created")} {formatDateTime(account.createdAt)} ({formatRelativeTime(account.createdAt)})</p>
          <StatusLine account={account} />
        </div>
        <button type="button" onClick={onCancel} aria-label={translateUi("Choose another account")} className="grid h-9 w-9 flex-none place-items-center rounded-md text-zinc-400 hover:bg-zinc-100"><X size={18} /></button>
      </header>

      <div className="space-y-5 p-4">
        <dl className="grid gap-3 sm:grid-cols-2">
          <div>
            <dt className="text-[11px] font-black uppercase text-zinc-400">{translateUi("Category")}</dt>
            <dd className="mt-0.5 flex items-center gap-1.5 text-sm font-semibold text-zinc-900"><VerificationBadgeIcon category="standard" size={16} /> {translateUi("Standard (fixed)")}</dd>
          </div>
          <div>
            <dt className="text-[11px] font-black uppercase text-zinc-400">{translateUi("Assurance level")}</dt>
            <dd className="mt-0.5 text-sm font-semibold text-zinc-900">A1 · {translateUi("authenticity confirmed independently, no identity document")}</dd>
          </div>
        </dl>
        <p className="text-xs font-semibold text-zinc-500">{translateUi("Direct verification gives the blue standard badge only. Professional badges always need an application. Popularity or follower count alone is never a reason.")}</p>

        {account.openApplication ? (
          <p className="flex items-start gap-2 rounded-md bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900">
            <AlertTriangle size={14} className="mt-0.5 flex-none" /> {translateUi("This account has an open application")} ({account.openApplication}). {translateUi("Consider deciding it instead.")}
          </p>
        ) : null}

        <fieldset>
          <legend className="mb-2 text-xs font-black uppercase text-zinc-500">{translateUi("Reason")}</legend>
          <div className="space-y-1.5">
            {DIRECT_REASONS.map(([key, label, detail]) => (
              <label key={key} className={`flex items-start gap-2 rounded-md border px-3 py-2 ${form.reasonCode === key ? "border-emerald-600 bg-emerald-50/50" : "border-zinc-200"}`}>
                <input type="radio" name="direct-reason" className="mt-1 h-4 w-4 flex-none" checked={form.reasonCode === key} onChange={() => set({ reasonCode: key })} />
                <span>
                  <span className="block text-sm font-black text-zinc-900">{translateUi(label)}</span>
                  <span className="block text-xs font-semibold text-zinc-500">{translateUi(detail)}</span>
                </span>
              </label>
            ))}
          </div>
          <textarea value={form.reasonText} onChange={(event) => set({ reasonText: event.target.value })} rows={2} maxLength={1000}
            placeholder={translateUi(form.reasonCode === "other" ? "Explain the reason (required)" : "More about the reason (optional)")} className={`${inputClass} mt-2`} />
        </fieldset>

        <fieldset>
          <legend className="mb-2 text-xs font-black uppercase text-zinc-500">{translateUi("Supporting evidence")}</legend>
          <div className="space-y-2">
            {form.links.map((link, index) => (
              <div key={index} className="flex gap-1.5">
                <input value={link} inputMode="url" onChange={(event) => set({ links: form.links.map((item, at) => (at === index ? event.target.value : item)) })}
                  placeholder="https://" className={inputClass} />
                {form.links.length > 1 ? (
                  <button type="button" aria-label={translateUi("Remove")} onClick={() => set({ links: form.links.filter((_, at) => at !== index) })} className="grid h-9 w-9 flex-none place-items-center rounded-md text-zinc-400 hover:bg-zinc-100"><Trash2 size={15} /></button>
                ) : null}
              </div>
            ))}
            {form.links.length < MAX_EVIDENCE_LINKS ? (
              <button type="button" onClick={() => set({ links: [...form.links, ""] })} className="flex items-center gap-1 text-xs font-black text-emerald-700"><Plus size={14} /> {translateUi("Add a link")}</button>
            ) : null}
            <textarea value={form.notes} onChange={(event) => set({ notes: event.target.value })} rows={3} maxLength={2000}
              placeholder={translateUi("What you checked and how (official pages, press, contact with the person or their team)")} className={inputClass} />
            <textarea value={form.internalNote} onChange={(event) => set({ internalNote: event.target.value })} rows={2} maxLength={2000}
              placeholder={translateUi("Internal note (officers only, optional)")} className={inputClass} />
          </div>
        </fieldset>

        <fieldset className="space-y-1.5">
          <legend className="mb-2 text-xs font-black uppercase text-zinc-500">{translateUi("Checklist")}</legend>
          {CHECKLISTS.direct.map(([key, label]) => (
            <label key={key} className="flex items-start gap-2 text-sm font-semibold text-zinc-800">
              <input type="checkbox" className="mt-0.5 h-4 w-4 flex-none" checked={form.checklist[key] === true}
                onChange={(event) => set({ checklist: { ...form.checklist, [key]: event.target.checked } })} />
              {translateUi(label)}
            </label>
          ))}
        </fieldset>

        <div>
          <p className="mb-2 text-xs font-black uppercase text-zinc-500">{translateUi("Preview")}</p>
          <div className="flex items-center gap-3 rounded-lg border border-zinc-200 bg-zinc-50 p-3">
            <Avatar account={account} size={40} />
            <span className="min-w-0">
              <span className="flex min-w-0 items-center gap-1">
                <span className="truncate text-[14px] font-semibold text-slate-950">{account.displayName || account.username}</span>
                <VerificationBadgeIcon category="standard" size={14} />
              </span>
              <span className="block truncate text-[11px] font-medium text-slate-500">@{account.username}</span>
            </span>
          </div>
          <p className="mt-2 text-xs font-semibold text-zinc-500">
            {translateUi(secondApproval
              ? "Public-figure verification goes to a second officer first. The badge appears when they approve."
              : "The badge appears straight away. The person gets a notification and a congratulations card, and can remove the badge themselves.")}
          </p>
        </div>

        {ready ? (
          <label className="flex items-start gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-900">
            <input type="checkbox" className="mt-0.5 h-4 w-4 flex-none" checked={form.confirmed} onChange={(event) => set({ confirmed: event.target.checked })} />
            {translateUi("I have reviewed this account myself and confirm it should be verified. This decision is recorded under my name.")}
          </label>
        ) : null}

        {error ? <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm font-bold text-red-700">{translateUi(error)}</p> : null}
        {problem && problem !== "Confirm the decision." ? <p className="text-xs font-bold text-zinc-500">{translateUi(problem)}</p> : null}
        <div className="flex flex-col gap-2 sm:flex-row">
          <button type="button" disabled={busy || Boolean(problem)} onClick={submit} className="h-10 flex-1 rounded-md bg-emerald-700 px-4 text-sm font-black text-white disabled:opacity-40">
            {busy ? <LoaderCircle size={16} className="mx-auto animate-spin" /> : translateUi(secondApproval ? "Send for second approval" : "Verify this account")}
          </button>
          <button type="button" onClick={onCancel} className="h-10 rounded-md border border-zinc-200 px-4 text-sm font-black text-zinc-700 hover:bg-zinc-50">{translateUi("Cancel")}</button>
        </div>
      </div>
    </section>
  );
}

function RecentDecisions({ reloadKey }) {
  useUiLocale();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    getExploreDirectDecisions()
      .then((data) => { if (active) { setRows(data); setError(""); } })
      .catch((problem) => { if (active) setError(inlineErrorMessage(problem, "Unable to load direct verifications.")); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [reloadKey]);

  return (
    <section className="rounded-lg border border-zinc-200 bg-white">
      <h3 className="border-b border-zinc-100 px-4 py-3 text-xs font-black uppercase tracking-wide text-zinc-500">{translateUi("Recent direct verifications")}</h3>
      {error ? <p role="alert" className="p-4 text-sm font-bold text-red-700">{translateUi(error)}</p> : null}
      {loading && !rows.length ? <p className="flex items-center gap-2 p-4 text-sm font-bold text-zinc-500"><LoaderCircle size={16} className="animate-spin" /> {translateUi("Loading…")}</p> : null}
      {!loading && !rows.length && !error ? <p className="p-6 text-center text-sm font-bold text-zinc-400">{translateUi("No direct verifications yet.")}</p> : null}
      <ul className="divide-y divide-zinc-100">
        {rows.map((row) => (
          <li key={row.id} className="px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="min-w-0 truncate text-sm font-black text-zinc-950">
                {row.displayName || row.username} <span className="font-semibold text-zinc-500">{row.username ? `@${row.username} · ` : ""}{row.publicUserId}</span>
              </p>
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-black ${row.status === "granted" ? CREDENTIAL_STATUS_TONES[row.credentialStatus] || "bg-zinc-100 text-zinc-600" : row.status === "pending_second_approval" ? "bg-amber-50 text-amber-800" : "bg-zinc-100 text-zinc-600"}`}>
                {translateUi(row.status === "granted" ? titleCase(row.credentialStatus || "granted") : row.status === "pending_second_approval" ? "Waiting for second officer" : titleCase(row.status))}
              </span>
            </div>
            <p className="mt-0.5 text-xs font-semibold text-zinc-600">
              {translateUi(directReasonLabel(row.reasonCode))}{row.reasonText ? ` — ${row.reasonText}` : ""}
            </p>
            <p className="mt-0.5 text-[11px] font-bold text-zinc-400">
              {row.decidedBy}{row.secondReviewer ? ` + ${row.secondReviewer}` : ""} · {formatDateTime(row.createdAt)}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function ExploreDirectVerificationPanel({ canGrant, onChanged }) {
  useUiLocale();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState("");
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(null);
  const [notice, setNotice] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  const runSearch = useCallback(async (text) => {
    if (text.length < 2) {
      setResults([]);
      setSearched("");
      return;
    }
    setSearching(true);
    setError("");
    try {
      setResults(await searchExploreVerificationAccounts(text));
      setSearched(text);
    } catch (problem) {
      setError(inlineErrorMessage(problem, "Unable to search accounts."));
    } finally {
      setSearching(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => runSearch(query.trim()), 350);
    return () => clearTimeout(timer);
  }, [query, runSearch]);

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)]">
      <div className="space-y-4">
        {notice ? <p role="status" className="rounded-lg bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-800">{translateUi(notice)}</p> : null}
        {!canGrant ? (
          <p className="rounded-lg border border-zinc-200 bg-white px-4 py-3 text-sm font-bold text-zinc-600">{translateUi("You can see direct verifications but not grant them.")}</p>
        ) : selected ? (
          <DirectForm key={selected.userId} account={selected} onCancel={() => setSelected(null)}
            onDone={(message) => { setNotice(message); setSelected(null); setResults([]); setQuery(""); setReloadKey((value) => value + 1); onChanged?.(); }} />
        ) : (
          <section className="rounded-lg border border-zinc-200 bg-white p-4">
            <p className="text-sm font-black text-zinc-950">{translateUi("Find the account")}</p>
            <p className="mt-0.5 text-xs font-semibold text-zinc-500">{translateUi("Search by name, username or KunThai ID. Names can repeat; check the username and KunThai ID.")}</p>
            <label className="relative mt-3 block">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
              <span className="sr-only">{translateUi("Search accounts")}</span>
              <input value={query} onChange={(event) => { setQuery(event.target.value); setNotice(""); }} placeholder={translateUi("Name, @username or KTU-…")}
                className="h-10 w-full rounded-md border border-zinc-200 bg-white pl-9 pr-3 text-sm font-semibold outline-none focus:border-emerald-600" />
            </label>
            {error ? <p role="alert" className="mt-3 text-sm font-bold text-red-700">{translateUi(error)}</p> : null}
            {searching ? <p className="mt-3 flex items-center gap-2 text-sm font-bold text-zinc-500"><LoaderCircle size={16} className="animate-spin" /> {translateUi("Searching…")}</p> : null}
            {!searching && searched && !results.length ? <p className="mt-3 text-sm font-bold text-zinc-400">{translateUi("No accounts found.")}</p> : null}
            {results.length ? (
              <ul className="mt-3 divide-y divide-zinc-100 rounded-md border border-zinc-200">
                {results.map((account) => {
                  const blocked = directEligibilityProblem(account);
                  return (
                    <li key={account.userId}>
                      <button type="button" disabled={Boolean(blocked)} onClick={() => setSelected(account)}
                        className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-60">
                        <Avatar account={account} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-black text-zinc-950">{account.displayName || account.username}</span>
                          <span className="block truncate text-xs font-semibold text-zinc-500">{account.username ? `@${account.username} · ` : ""}{account.publicUserId} · {translateUi("joined")} {formatRelativeTime(account.createdAt)}</span>
                          <StatusLine account={account} />
                        </span>
                        {blocked ? <span className="hidden max-w-40 text-right text-[11px] font-bold text-zinc-400 sm:block">{translateUi(blocked)}</span> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </section>
        )}
      </div>
      <RecentDecisions reloadKey={reloadKey} />
    </div>
  );
}
