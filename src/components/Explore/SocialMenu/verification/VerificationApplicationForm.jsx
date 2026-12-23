import { useMemo, useRef, useState } from "react";

import { useI18n } from "../../../../i18n";
import { getCountryProfile } from "../../../../data/globalCountryProfiles";
import { inlineErrorMessage } from "../../../../Backend/services/friendlyErrorService";
import { saveVerificationDraft, submitVerification } from "../../../../Backend/services/explore/exploreVerificationService";
import {
  EDITABLE_STATUSES,
  EVIDENCE_LABEL_KEYS,
  ID_DOCUMENT_TYPES,
  SECTORS,
  applicationStatusKey,
  displayCounter,
  limitsFrom,
  missingForSubmit,
  videoRule,
  reusableIdentityCredential,
} from "../../../../Backend/services/explore/exploreVerificationModel";
import {
  displayInstitutionSuggestions,
  displayPositionSuggestions,
} from "../../../../Backend/services/explore/verificationSuggestions";
import {
  SELF_EMPLOYED,
  answerCountry,
  evidenceFor,
  fullWorkplace,
  isHighOffice,
  linesFrom,
  questionKeys,
  sectorDetailsFor,
  settleAnswers,
  workplacePlan,
} from "../../../../Backend/services/explore/verificationSectors";
import { emblemOf } from "../../../../Backend/services/explore/verificationEmblem";
import { BADGE_COLORS } from "../../../../Backend/services/explore/verifiedIdentityModel";
import { VerificationBadgeIcon } from "../../shared/verification/VerificationBadge";
import { LinesWithEmblem } from "../../shared/verification/IdentityEmblem";
import EmblemField from "./EmblemField";
import EvidenceSlot from "./EvidenceSlot";
import { CountrySelect, Field, inputClass } from "./formParts";
import SectorQuestions from "./SectorQuestions";
import SuggestionField from "./SuggestionField";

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
  const fields = Object.fromEntries(FIELD_MAP.map(([camel, snake]) => [camel, application?.[snake] ?? ""]));
  // Written for them when they have no practice name, so not shown as typed.
  if (application?.sector_details?.worksFor === "self" && fields.officialInstitution === SELF_EMPLOYED) fields.officialInstitution = "";
  return fields;
}

function countryNameOf(iso) {
  return iso ? getCountryProfile(iso)?.name || "" : "";
}

// Saved words that differ from the ones made from the answers are their own.
function answersFrom(application, limits) {
  const fields = fieldsFrom(application);
  const details = { ...(application?.sector_details || {}) };
  const made = linesFrom(application?.sector || "", fields, details, limits);
  const own = (key) => Boolean(fields[key]) && fields[key] !== made[key];
  return { fields, details, ownWords: own("displayPosition") || own("displayInstitution") };
}

function Section({ title, children }) {
  return (
    <section className="space-y-3 rounded-[22px] border border-slate-200 bg-white p-4 shadow-sm">
      <h3 className="text-[15px] font-black text-slate-950">{title}</h3>
      {children}
    </section>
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

// What a post will look like, before anything is approved.
function HeaderPreview({ name, sector, position, institution, countryIso, emblemPath, t }) {
  return (
    <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-3" data-header-preview>
      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{t("verificationApply.previewTitle")}</p>
      <div className="flex items-center gap-3 rounded-xl bg-white px-3 py-3">
        <span className="h-11 w-11 flex-none rounded-full bg-sky-100" />
        <span className="block min-w-0">
          <span className="flex min-w-0 items-center gap-1">
            <span className="min-w-0 truncate text-[14px] font-semibold leading-[18px] text-slate-950">{name || "—"}</span>
            {BADGE_COLORS[sector] ? <VerificationBadgeIcon category={sector} size={14} /> : null}
          </span>
          <LinesWithEmblem identity={{ category: sector, countryIso, emblemPath }} institution={institution}>
            <span className="block max-w-full truncate text-[11px] font-medium leading-[14px] text-slate-600" style={{ marginTop: 1 }}>
              {position || "—"}
            </span>
            <span className="block max-w-full truncate text-[10px] font-normal leading-[13px] text-slate-500" style={{ marginTop: 1 }}>
              {institution || "—"} · 2h
            </span>
          </LinesWithEmblem>
        </span>
      </div>
    </div>
  );
}

const PICK_KEYS = { government: "pickGovernment", business: "pickBusiness", private: "pickPrivate", ngo: "pickNgo" };

export default function VerificationApplicationForm({ application: initial, overview, profileName = "", onChanged, onDone }) {
  const { t } = useI18n();
  const v = (key, vars) => t(`verificationApply.${key}`, vars);
  const [application, setApplication] = useState(initial);
  const limits = limitsFrom(overview?.settings);
  const [answers, setAnswers] = useState(() => answersFrom(initial, limits));
  const otherSectors = useRef({});
  const { fields, details } = answers;
  const [sector, setSector] = useState(initial?.sector || "");
  const reusable = reusableIdentityCredential(overview?.credentials || []);
  const [reuse, setReuse] = useState(() => initial?.kind === "professional" && Boolean(initial?.reuse_credential_id || (reusable && !initial?.legal_name)));
  const [consent, setConsent] = useState(Boolean(initial?.public_display_consent_at));
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [savedAt, setSavedAt] = useState(0);

  const professional = application?.kind === "professional";
  const editable = EDITABLE_STATUSES.includes(application?.status);
  const useReuse = professional && reuse && Boolean(reusable);

  const country = answerCountry(fields);
  const workplace = fullWorkplace(sector, fields, details);
  const merged = useMemo(() => {
    const next = { ...application, sector: professional ? sector || null : null };
    FIELD_MAP.forEach(([camel, snake]) => { next[snake] = fields[camel]; });
    if (professional) next.official_institution = workplace;
    return next;
  }, [application, fields, sector, professional, workplace]);
  const highOffice = isHighOffice(sector, fields.officialPosition);
  const video = videoRule(application, overview?.settings);
  const missing = missingForSubmit(merged, { limits, reuseIdentity: useReuse, consent, video, officialPageEnough: highOffice })
    // Before a sector is chosen its questions are not on screen yet.
    .filter((key) => !professional || sector || !["officialPosition", "officialInstitution", "institutionCountry", "displayPosition", "displayInstitution", "evidenceHint"].includes(key))
    // The two short lines come from the answers above them.
    .filter((key) => answers.ownWords || !((key === "displayPosition" && !fields.officialPosition.trim()) || (key === "displayInstitution" && !workplace)));
  const positionCounter = displayCounter(fields.displayPosition, limits.positionWords, limits.positionChars);
  const suggestions = useMemo(() => ({
    displayPosition: displayPositionSuggestions(sector, fields.officialPosition, limits.positionWords, limits.positionChars),
    displayInstitution: displayInstitutionSuggestions(workplace, limits.institutionWords, limits.institutionChars),
  }), [sector, fields.officialPosition, workplace, limits.positionWords, limits.positionChars, limits.institutionWords, limits.institutionChars]);
  const institutionCounter = displayCounter(fields.displayInstitution, limits.institutionWords, limits.institutionChars);

  // No ready-made short form fits: they write the two lines themselves.
  const made = linesFrom(sector, fields, details, limits);
  const nothingFits = Boolean((fields.officialPosition.trim() && !made.displayPosition) || (workplace && !made.displayInstitution));
  const editWords = answers.ownWords || nothingFits;
  const labels = questionKeys(sector, details);
  const missingLabel = (key) => {
    if (key === "officialPosition") return t(`verificationSectors.${labels.role}`);
    if (key === "institutionCountry") return labels.country === "country" ? v("country") : t(`verificationSectors.${labels.country}`);
    if (key === "officialInstitution") return t(`verificationSectors.${labels.workplace}`);
    return v(key);
  };
  const documents = [...new Set([
    ...evidenceFor(sector, fields.officialPosition, details),
    ...(application?.evidence || []).filter((item) => item.evidenceClass === "professional").map((item) => item.kind),
  ])];

  function answer(patch) {
    setAnswers((current) => (professional
      ? settleAnswers(current, patch, { sector, limits, countryNameOf })
      : { ...current, fields: { ...current.fields, ...patch.fields } }));
    setSavedAt(0);
  }

  function update(key, value) {
    answer({ fields: { [key]: value } });
  }

  // Each sector keeps its own answers, so a tap on another one loses nothing.
  function chooseSector(next) {
    if (next === sector) return;
    otherSectors.current[sector] = answers;
    const kept = otherSectors.current[next];
    const blank = { officialPosition: "", officialInstitution: "", displayPosition: "", displayInstitution: "" };
    const keep = !sector ? {} : kept
      ? Object.fromEntries(Object.keys(blank).map((key) => [key, kept.fields[key]]))
      : blank;
    setAnswers({ fields: { ...fields, ...keep }, details: kept?.details || {}, ownWords: Boolean(kept?.ownWords) });
    setSector(next);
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
    if (professional) {
      const state = sector === "government" && workplacePlan({ level: details.level || "national", role: fields.officialPosition, countryIso: country, countryName: countryNameOf(country), limits }).kind === "state";
      payload.officialInstitution = workplace;
      payload.institutionCountryIso = country;
      payload.profession = sector === "private" && details.worksFor === "self" ? fields.officialPosition : "";
      payload.sectorDetails = sectorDetailsFor(sector, details, { state });
    }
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
                  onClick={() => chooseSector(key)}
                  aria-pressed={active}
                  className={`kt-pressable flex flex-col justify-start rounded-2xl border p-3 text-left transition ${active ? "bg-white shadow-sm" : "border-slate-200 bg-slate-50"}`}
                  style={active ? { borderColor: BADGE_COLORS[key], boxShadow: `0 0 0 2px ${BADGE_COLORS[key]}33` } : undefined}
                >
                  <span className="flex items-center gap-1.5 text-sm font-black text-slate-950">
                    <VerificationBadgeIcon category={key} size={16} /> <span className="min-w-0 leading-5">{t(`verificationSectors.${PICK_KEYS[key]}`)}</span>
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

      {video !== "none" || (application?.evidence || []).some((item) => item.kind === "selfie_video") ? (
        <EvidenceSlot application={application} kind="selfie_video" required={video === "required"} editable={editable} onChange={applyChange} hint={v("selfieVideoHint")} />
      ) : null}

      {professional && sector ? (
        <Section title={v("sectionProfessional")}>
          <SectorQuestions sector={sector} fields={fields} details={details} limits={limits} countryNameOf={countryNameOf} disabled={!editable} answer={answer} />
          <HeaderPreview
            name={profileName || fields.legalName}
            sector={sector}
            position={fields.displayPosition.trim()}
            institution={fields.displayInstitution.trim()}
            countryIso={country}
            emblemPath={emblemOf(application)?.storagePath || ""}
            t={t}
          />
          {sector === "government" ? (
            country ? <p className="text-xs font-medium leading-5 text-slate-500">{t("verificationSectors.flagNote")}</p> : null
          ) : <EmblemField application={application} editable={editable} onChange={applyChange} />}
          {editWords ? (
            <>
              <SuggestionField
                label={v("displayPosition")}
                hint={v("displayPositionHint")}
                value={fields.displayPosition}
                suggestions={suggestions.displayPosition}
                maxLength={60}
                disabled={!editable}
                onChange={(value) => answer({ fields: { displayPosition: value }, ownWords: true })}
                footer={<Counter counter={positionCounter} t={t} />}
                v={v}
              />
              <SuggestionField
                label={v("displayInstitution")}
                hint={v("displayInstitutionHint")}
                value={fields.displayInstitution}
                suggestions={suggestions.displayInstitution}
                maxLength={60}
                disabled={!editable}
                onChange={(value) => answer({ fields: { displayInstitution: value }, ownWords: true })}
                footer={<Counter counter={institutionCounter} t={t} />}
                v={v}
              />
            </>
          ) : editable ? (
            <button type="button" onClick={() => answer({ ownWords: true })} className="kt-pressable min-h-10 text-sm font-bold text-sky-700">
              {t("verificationSectors.changeWords")}
            </button>
          ) : null}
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

      {professional && sector ? (
        <Section title={v("sectionEvidence")}>
          <p className="text-xs font-medium leading-5 text-slate-500">{v("evidenceHint")}</p>
          {highOffice ? <p className="rounded-xl bg-sky-50 px-3 py-2 text-xs font-semibold leading-5 text-sky-900">{t("verificationSectors.highOfficeProof")}</p> : null}
          {documents.map((kind) => (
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
            {missing.map((key) => <li key={key}>{missingLabel(key)}</li>)}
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
