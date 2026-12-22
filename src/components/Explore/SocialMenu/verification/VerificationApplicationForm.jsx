import { useEffect, useId, useMemo, useRef, useState } from "react";

import { useI18n } from "../../../../i18n";
import { GLOBAL_COUNTRY_PROFILES } from "../../../../data/globalCountryProfiles";
import { inlineErrorMessage } from "../../../../Backend/services/friendlyErrorService";
import { saveVerificationDraft, submitVerification } from "../../../../Backend/services/explore/exploreVerificationService";
import {
  EDITABLE_STATUSES,
  EVIDENCE_LABEL_KEYS,
  ID_DOCUMENT_TYPES,
  SECTORS,
  SECTOR_EVIDENCE,
  applicationStatusKey,
  displayCounter,
  limitsFrom,
  missingForSubmit,
  reusableIdentityCredential,
  sectorKey,
} from "../../../../Backend/services/explore/exploreVerificationModel";
import {
  displayInstitutionSuggestions,
  displayPositionSuggestions,
  officialPositionSuggestions,
  professionSuggestions,
  sameText,
} from "../../../../Backend/services/explore/verificationSuggestions";
import { BADGE_COLORS } from "../../../../Backend/services/explore/verifiedIdentityModel";
import { VerificationBadgeIcon } from "../../shared/verification/VerificationBadge";
import EvidenceSlot from "./EvidenceSlot";

const FIELD_MAP = [
  ["legalName", "legal_name"],
  ["dateOfBirth", "date_of_birth"],
  ["countryIso", "country_iso"],
  ["idDocumentType", "id_document_type"],
  ["idDocumentCountry", "id_document_country"],
  ["profession", "profession"],
  ["officialPosition", "official_position"],
  ["displayPosition", "display_position"],
  ["officialInstitution", "official_institution"],
  ["displayInstitution", "display_institution"],
  ["institutionCountryIso", "institution_country_iso"],
  ["institutionalEmail", "institutional_email"],
  ["institutionalWebsite", "institutional_website"],
  ["explanation", "explanation"],
];

function fieldsFrom(application) {
  return Object.fromEntries(FIELD_MAP.map(([camel, snake]) => [camel, application?.[snake] ?? ""]));
}

const inputClass = "mt-1 h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-900 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-100 disabled:bg-slate-50";

function Field({ label, hint = "", children, footer = null }) {
  return (
    <label className="block">
      <span className="text-[13px] font-semibold text-slate-800">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-xs font-medium leading-5 text-slate-500">{hint}</span> : null}
      {footer}
    </label>
  );
}

// Ready-made answers as chips, plus "Other" for the applicant's own words.
// The text field shows when they tap Other, or when what they saved before is
// not one of the chips (so nothing they wrote is ever hidden).
function SuggestionField({ label, hint = "", value, suggestions, onChange, disabled, maxLength, footer = null, v }) {
  const labelId = useId();
  const inputRef = useRef(null);
  const [otherOpen, setOtherOpen] = useState(false);
  const [focusOther, setFocusOther] = useState(false);
  const trimmed = String(value || "").trim();
  const matched = suggestions.find((item) => sameText(item, trimmed)) || "";
  const showInput = otherOpen || (Boolean(trimmed) && !matched) || suggestions.length === 0;

  useEffect(() => {
    if (!focusOther) return;
    inputRef.current?.focus();
    setFocusOther(false);
  }, [focusOther]);

  const chipClass = (active) => `kt-pressable rounded-full border px-3 py-1.5 text-[13px] font-bold leading-5 transition disabled:opacity-60 ${
    active ? "border-sky-500 bg-sky-50 text-sky-800" : "border-slate-200 bg-white text-slate-700"
  }`;

  return (
    <div className="block" role="group" aria-labelledby={labelId}>
      <span id={labelId} className="text-[13px] font-semibold text-slate-800">{label}</span>
      {hint ? <span className="mt-0.5 block text-xs font-medium leading-5 text-slate-500">{hint}</span> : null}
      {suggestions.length ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {suggestions.map((item) => {
            const active = !otherOpen && matched === item;
            return (
              <button
                key={item}
                type="button"
                disabled={disabled}
                aria-pressed={active}
                className={chipClass(active)}
                onClick={() => { setOtherOpen(false); onChange(item); }}
              >
                {item}
              </button>
            );
          })}
          <button
            type="button"
            disabled={disabled}
            aria-pressed={showInput}
            aria-expanded={showInput}
            className={chipClass(showInput)}
            onClick={() => {
              setOtherOpen(true);
              if (matched) onChange("");
              setFocusOther(true);
            }}
          >
            {v("suggestionOther")}
          </button>
        </div>
      ) : null}
      {showInput ? (
        <input
          ref={inputRef}
          className={inputClass}
          value={value}
          maxLength={maxLength}
          disabled={disabled}
          aria-labelledby={labelId}
          placeholder={suggestions.length ? v("suggestionOtherPlaceholder") : ""}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : null}
      {footer}
    </div>
  );
}

function Section({ title, children }) {
  return (
    <section className="space-y-3 rounded-[22px] border border-slate-200 bg-white p-4 shadow-sm">
      <h3 className="text-[15px] font-black text-slate-950">{title}</h3>
      {children}
    </section>
  );
}

function CountrySelect({ value, onChange, disabled }) {
  const countries = useMemo(
    () => [...GLOBAL_COUNTRY_PROFILES].sort((a, b) => String(a.name).localeCompare(String(b.name))),
    [],
  );
  return (
    <select className={inputClass} value={value || ""} onChange={(event) => onChange(event.target.value)} disabled={disabled}>
      <option value="">—</option>
      {countries.map((country) => (
        <option key={country.iso2} value={country.iso2}>{country.name}</option>
      ))}
    </select>
  );
}

function Counter({ counter, t }) {
  return (
    <span className={`mt-1 block text-[11px] font-semibold ${counter.over ? "text-rose-700" : "text-slate-500"}`}>
      {t("verificationApply.counter", {
        words: counter.words, maxWords: counter.maxWords, chars: counter.chars, maxChars: counter.maxChars,
      })}
    </span>
  );
}

// What the post header will look like (14–11–10), before anything is approved.
function HeaderPreview({ name, sector, position, institution, t }) {
  return (
    <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-3">
      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{t("verificationApply.previewTitle")}</p>
      <div className="flex items-center gap-3 rounded-xl bg-white px-3 py-3">
        <span className="h-11 w-11 flex-none rounded-full bg-sky-100" />
        <span className="block min-w-0">
          <span className="flex min-w-0 items-center gap-1">
            <span className="min-w-0 truncate text-[14px] font-semibold leading-[18px] text-slate-950">{name || "—"}</span>
            {BADGE_COLORS[sector] ? <VerificationBadgeIcon category={sector} size={14} /> : null}
          </span>
          <span className="block max-w-full truncate text-[11px] font-medium leading-[14px] text-slate-600" style={{ marginTop: 1 }}>
            {position || "—"}
          </span>
          <span className="block max-w-full truncate text-[10px] font-normal leading-[13px] text-slate-500" style={{ marginTop: 1 }}>
            {institution || "—"} · 2h
          </span>
        </span>
      </div>
    </div>
  );
}

export default function VerificationApplicationForm({ application: initial, overview, profileName = "", onChanged, onDone }) {
  const { t } = useI18n();
  const v = (key, vars) => t(`verificationApply.${key}`, vars);
  const [application, setApplication] = useState(initial);
  const [fields, setFields] = useState(() => fieldsFrom(initial));
  const [sector, setSector] = useState(initial?.sector || "");
  const reusable = reusableIdentityCredential(overview?.credentials || []);
  const [reuse, setReuse] = useState(() => initial?.kind === "professional" && Boolean(initial?.reuse_credential_id || (reusable && !initial?.legal_name)));
  const [consent, setConsent] = useState(Boolean(initial?.public_display_consent_at));
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [savedAt, setSavedAt] = useState(0);

  const limits = limitsFrom(overview?.settings);
  const professional = application?.kind === "professional";
  const editable = EDITABLE_STATUSES.includes(application?.status);
  const useReuse = professional && reuse && Boolean(reusable);

  const merged = useMemo(() => {
    const next = { ...application, sector: professional ? sector || null : null };
    FIELD_MAP.forEach(([camel, snake]) => { next[snake] = fields[camel]; });
    return next;
  }, [application, fields, sector, professional]);
  const missing = missingForSubmit(merged, { limits, reuseIdentity: useReuse, consent });
  const positionCounter = displayCounter(fields.displayPosition, limits.positionWords, limits.positionChars);
  const suggestions = useMemo(() => ({
    profession: professionSuggestions(sector),
    officialPosition: officialPositionSuggestions(sector),
    displayPosition: displayPositionSuggestions(sector, fields.officialPosition, limits.positionWords, limits.positionChars),
    displayInstitution: displayInstitutionSuggestions(fields.officialInstitution, limits.institutionWords, limits.institutionChars),
  }), [sector, fields.officialPosition, fields.officialInstitution, limits.positionWords, limits.positionChars, limits.institutionWords, limits.institutionChars]);
  const institutionCounter = displayCounter(fields.displayInstitution, limits.institutionWords, limits.institutionChars);

  function update(key, value) {
    setFields((current) => ({ ...current, [key]: value }));
    setSavedAt(0);
  }

  function applyChange(next) {
    if (!next) return;
    setApplication(next);
    onChanged?.(next);
  }

  async function save() {
    const payload = { ...fields, reuseCredentialId: useReuse ? reusable.id : "" };
    if (!payload.dateOfBirth) delete payload.dateOfBirth;
    const next = await saveVerificationDraft({
      applicationId: application.id,
      kind: application.kind,
      sector: professional ? sector || null : null,
      fields: payload,
    });
    applyChange(next);
    return next;
  }

  async function run(kind, action) {
    if (busy) return;
    setBusy(kind);
    setError("");
    try {
      await action();
    } catch (problem) {
      setError(inlineErrorMessage(problem, v("actionFailed")));
    } finally {
      setBusy("");
    }
  }

  const saveDraft = () => run("save", async () => {
    await save();
    setSavedAt(Date.now());
  });

  const send = () => run("submit", async () => {
    const saved = await save();
    const sent = await submitVerification(saved.id, consent);
    applyChange(sent);
    onDone?.(sent);
  });

  const statusChip = (
    <span className="rounded-full bg-sky-50 px-2.5 py-1 text-[11px] font-black text-sky-700">{t(applicationStatusKey(application?.status))}</span>
  );

  return (
    <div className="space-y-4 pb-10" data-verification-form={application?.kind}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-black text-slate-950">{professional ? v("formProfessionalTitle") : v("formStandardTitle")}</h2>
          {application?.reference ? <p className="text-xs font-semibold text-slate-500">{v("reference", { reference: application.reference })}</p> : null}
        </div>
        {statusChip}
      </div>

      {application?.status === "info_requested" ? (
        <div role="status" className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
          <p className="text-sm font-black text-amber-900">{v("infoRequestedTitle")}</p>
          {application.info_request?.note ? <p className="mt-1 text-sm font-medium leading-6 text-amber-900">{application.info_request.note}</p> : null}
          {(application.info_request?.items || []).length ? (
            <ul className="mt-2 list-disc pl-5 text-xs font-semibold text-amber-900">
              {application.info_request.items.map((item) => (
                <li key={String(item)}>{EVIDENCE_LABEL_KEYS[item] ? v(EVIDENCE_LABEL_KEYS[item]) : String(item)}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {professional ? (
        <Section title={v("sector")}>
          <div className="grid grid-cols-2 gap-2">
            {SECTORS.map((key) => {
              const active = sector === key;
              return (
                <button
                  key={key}
                  type="button"
                  disabled={!editable}
                  onClick={() => { setSector(key); setSavedAt(0); }}
                  aria-pressed={active}
                  className={`kt-pressable rounded-2xl border p-3 text-left transition ${active ? "bg-white shadow-sm" : "border-slate-200 bg-slate-50"}`}
                  style={active ? { borderColor: BADGE_COLORS[key], boxShadow: `0 0 0 2px ${BADGE_COLORS[key]}33` } : undefined}
                >
                  <span className="flex items-center gap-1.5 text-sm font-black text-slate-950">
                    <VerificationBadgeIcon category={key} size={16} /> {t(sectorKey(key))}
                  </span>
                  <span className="mt-1 block text-[11px] font-medium leading-4 text-slate-500">
                    {v(`sector${key === "ngo" ? "Ngo" : key[0].toUpperCase() + key.slice(1)}Body`)}
                  </span>
                </button>
              );
            })}
          </div>
        </Section>
      ) : null}

      {professional && reusable ? (
        <label className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4">
          <input type="checkbox" className="mt-1 h-4 w-4" checked={reuse} disabled={!editable} onChange={(event) => { setReuse(event.target.checked); setSavedAt(0); }} />
          <span>
            <span className="block text-sm font-black text-slate-950">{v("reuseIdentity")}</span>
            <span className="block text-xs font-medium leading-5 text-slate-500">{v("reuseIdentityBody")}</span>
          </span>
        </label>
      ) : null}

      {!useReuse ? (
        <Section title={v("sectionIdentity")}>
          <Field label={v("legalName")} hint={v("legalNameHint")}>
            <input className={inputClass} value={fields.legalName} maxLength={120} disabled={!editable} autoComplete="name" onChange={(event) => update("legalName", event.target.value)} />
          </Field>
          <Field label={v("dateOfBirth")} hint={v("ageNote")}>
            <input type="date" className={inputClass} value={fields.dateOfBirth || ""} disabled={!editable} onChange={(event) => update("dateOfBirth", event.target.value)} />
          </Field>
          <Field label={v("country")}>
            <CountrySelect value={fields.countryIso} disabled={!editable} onChange={(value) => update("countryIso", value)} />
          </Field>
          <Field label={v("idType")}>
            <select className={inputClass} value={fields.idDocumentType || ""} disabled={!editable} onChange={(event) => update("idDocumentType", event.target.value)}>
              <option value="">—</option>
              {ID_DOCUMENT_TYPES.map(([value, key]) => <option key={value} value={value}>{v(key)}</option>)}
            </select>
          </Field>
          <Field label={v("idCountry")}>
            <CountrySelect value={fields.idDocumentCountry || fields.countryIso} disabled={!editable} onChange={(value) => update("idDocumentCountry", value)} />
          </Field>
          <p className="text-xs font-medium leading-5 text-slate-500">{v("noDocument")}</p>
          <EvidenceSlot application={application} kind="id_front" required editable={editable} onChange={applyChange} />
          <EvidenceSlot application={application} kind="id_back" editable={editable} onChange={applyChange} />
          <EvidenceSlot application={application} kind="selfie" required editable={editable} onChange={applyChange} hint={v("selfieHint")} />
        </Section>
      ) : null}

      {professional ? (
        <Section title={v("sectionProfessional")}>
          <SuggestionField
            label={v("profession")}
            hint={v("professionHint")}
            value={fields.profession}
            suggestions={suggestions.profession}
            maxLength={80}
            disabled={!editable}
            onChange={(value) => update("profession", value)}
            v={v}
          />
          <SuggestionField
            label={v("officialPosition")}
            hint={v("officialPositionHint")}
            value={fields.officialPosition}
            suggestions={suggestions.officialPosition}
            maxLength={160}
            disabled={!editable}
            onChange={(value) => update("officialPosition", value)}
            v={v}
          />
          <SuggestionField
            label={v("displayPosition")}
            hint={v("displayPositionHint")}
            value={fields.displayPosition}
            suggestions={suggestions.displayPosition}
            maxLength={40}
            disabled={!editable}
            onChange={(value) => update("displayPosition", value)}
            footer={<Counter counter={positionCounter} t={t} />}
            v={v}
          />
          {/* No list can know every ministry, company or NGO, so the full name is typed. */}
          <SuggestionField
            label={v("officialInstitution")}
            hint={v("officialInstitutionHint")}
            value={fields.officialInstitution}
            suggestions={[]}
            maxLength={200}
            disabled={!editable}
            onChange={(value) => update("officialInstitution", value)}
            v={v}
          />
          <SuggestionField
            label={v("displayInstitution")}
            hint={v("displayInstitutionHint")}
            value={fields.displayInstitution}
            suggestions={suggestions.displayInstitution}
            maxLength={40}
            disabled={!editable}
            onChange={(value) => update("displayInstitution", value)}
            footer={<Counter counter={institutionCounter} t={t} />}
            v={v}
          />
          <HeaderPreview
            name={profileName || fields.legalName}
            sector={sector}
            position={fields.displayPosition.trim()}
            institution={fields.displayInstitution.trim()}
            t={t}
          />
          <Field label={v("institutionCountry")}>
            <CountrySelect value={fields.institutionCountryIso} disabled={!editable} onChange={(value) => update("institutionCountryIso", value)} />
          </Field>
          <Field label={v("institutionalEmail")}>
            <input type="email" className={inputClass} value={fields.institutionalEmail} maxLength={160} disabled={!editable} onChange={(event) => update("institutionalEmail", event.target.value)} />
          </Field>
          <Field label={v("institutionalWebsite")}>
            <input type="url" className={inputClass} value={fields.institutionalWebsite} maxLength={200} disabled={!editable} onChange={(event) => update("institutionalWebsite", event.target.value)} />
          </Field>
          <Field label={v("explanation")}>
            <textarea className={`${inputClass} h-24 py-2`} value={fields.explanation} maxLength={2000} disabled={!editable} onChange={(event) => update("explanation", event.target.value)} />
          </Field>
        </Section>
      ) : null}

      {professional ? (
        <Section title={v("sectionEvidence")}>
          <p className="text-xs font-medium leading-5 text-slate-500">{v("evidenceHint")}</p>
          {(SECTOR_EVIDENCE[sector] || SECTOR_EVIDENCE.private).map((kind) => (
            <EvidenceSlot key={kind} application={application} kind={kind} editable={editable} onChange={applyChange} />
          ))}
        </Section>
      ) : null}

      <Section title={v("sectionReview")}>
        <p className="text-xs font-medium leading-5 text-slate-600">{v("privacyNote")}</p>
        {professional ? (
          <label className="flex items-start gap-3">
            <input type="checkbox" className="mt-1 h-4 w-4" checked={consent} disabled={!editable} onChange={(event) => setConsent(event.target.checked)} />
            <span className="text-sm font-medium leading-6 text-slate-800">{v("consent")}</span>
          </label>
        ) : null}
        {editable && missing.length ? (
          <ul className="list-disc space-y-0.5 pl-5 text-xs font-semibold text-slate-500">
            {missing.map((key) => <li key={key}>{v(key)}</li>)}
          </ul>
        ) : null}
        {error ? <p role="alert" className="text-sm font-semibold text-rose-700">{error}</p> : null}
        {editable ? (
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={saveDraft} disabled={Boolean(busy)} className="kt-pressable h-12 rounded-2xl border border-slate-200 bg-white text-sm font-black text-slate-700 disabled:opacity-60">
              {savedAt ? v("saved") : v("saveDraft")}
            </button>
            <button type="button" onClick={send} disabled={Boolean(busy) || missing.length > 0} className="kt-pressable h-12 rounded-2xl bg-slate-950 text-sm font-black text-white disabled:opacity-50">
              {busy === "submit" ? v("submitting") : v("submit")}
            </button>
          </div>
        ) : null}
      </Section>
    </div>
  );
}
