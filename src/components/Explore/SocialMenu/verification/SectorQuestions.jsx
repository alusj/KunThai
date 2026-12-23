import { useI18n } from "../../../../i18n";
import {
  BUSINESS_TYPES,
  GOVERNMENT_LEVELS,
  SELF_PROFESSIONS,
  answerCountry,
  questionKeys,
  roleSuggestions,
  workplacePlan,
} from "../../../../Backend/services/explore/verificationSectors";
import { CountrySelect, Field, inputClass } from "./formParts";
import SuggestionField from "./SuggestionField";

const LEVEL_KEYS = {
  national: "levelNational", regional: "levelRegional", parliament: "levelParliament", council: "levelCouncil",
  courts: "levelCourts", security: "levelSecurity", embassy: "levelEmbassy", agency: "levelAgency",
};

// Two or more short answers, all in sight.
function Choices({ label, hint = "", value, options, disabled, onChange }) {
  return (
    <div role="group" aria-label={label}>
      <p className="text-[13px] font-semibold text-slate-800">{label}</p>
      {hint ? <p className="mt-0.5 text-xs font-medium leading-5 text-slate-500">{hint}</p> : null}
      <div className="mt-1 flex flex-wrap gap-2">
        {options.map(([key, text]) => (
          <button
            key={key}
            type="button"
            disabled={disabled}
            aria-pressed={value === key}
            onClick={() => onChange(key)}
            className={`kt-pressable min-h-11 rounded-xl border px-4 py-2 text-left text-sm font-semibold ${value === key ? "border-sky-600 bg-sky-50 text-sky-800" : "border-slate-200 bg-white text-slate-700"}`}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * The questions one sector asks. answer(patch) takes { fields } and/or
 * { details }; the form works out the two profile lines from them.
 */
export default function SectorQuestions({ sector, fields, details, limits, countryNameOf, disabled, answer }) {
  const { t } = useI18n();
  const s = (key) => t(`verificationSectors.${key}`);
  const v = (key, vars) => t(`verificationApply.${key}`, vars);
  const keys = questionKeys(sector, details);
  const setField = (key) => (value) => answer({ fields: { [key]: value } });
  const setDetail = (key) => (value) => answer({ details: { [key]: value } });
  const iso = answerCountry(fields);

  const country = (
    <Field label={keys.country === "country" ? v("country") : s(keys.country)}>
      <CountrySelect value={iso} disabled={disabled} onChange={setField("institutionCountryIso")} />
    </Field>
  );
  const role = (suggestions) => (
    <SuggestionField label={s(keys.role)} value={fields.officialPosition} suggestions={suggestions} maxLength={160} disabled={disabled} onChange={setField("officialPosition")} v={v} />
  );
  const workplace = (suggestions = []) => (
    <SuggestionField
      label={s(keys.workplace)} hint={s("workplaceHint")} value={fields.officialInstitution} suggestions={suggestions}
      maxLength={200} disabled={disabled} onChange={setField("officialInstitution")} v={v}
    />
  );
  const text = (key) => (
    <Field label={s(key)}>
      <input className={inputClass} value={details[key] || ""} maxLength={120} disabled={disabled} onChange={(event) => setDetail(key)(event.target.value)} />
    </Field>
  );

  if (sector === "government") {
    const level = details.level || "national";
    const plan = workplacePlan({ level, role: fields.officialPosition, countryIso: iso, countryName: countryNameOf(iso), limits });
    return (
      <>
        {country}
        <Field label={s("level")}>
          <select className={inputClass} value={level} disabled={disabled} onChange={(event) => setDetail("level")(event.target.value)}>
            {GOVERNMENT_LEVELS.map((key) => <option key={key} value={key}>{s(LEVEL_KEYS[key])}</option>)}
          </select>
        </Field>
        {role(roleSuggestions(sector, level))}
        {plan.kind === "state" && plan.options.length ? (
          <Choices
            label={s("lineBelow")} hint={s("lineBelowHint")} value={fields.officialInstitution} disabled={disabled}
            options={plan.options.map((name) => [name, name])} onChange={setField("officialInstitution")}
          />
        ) : workplace(plan.options)}
        {level === "parliament" ? text("constituency") : null}
        {plan.kind === "state" ? null : text("department")}
      </>
    );
  }

  if (sector === "business") {
    return (
      <>
        {workplace()}
        <SuggestionField label={s("businessType")} value={details.businessType || ""} suggestions={[...BUSINESS_TYPES]} maxLength={120} disabled={disabled} onChange={setDetail("businessType")} v={v} />
        {role(roleSuggestions(sector))}
        {text("registrationNumber")}
        {country}
        {text("city")}
      </>
    );
  }

  if (sector === "ngo") {
    return (
      <>
        {workplace()}
        <Choices label={s("scope")} value={details.scope || ""} disabled={disabled} options={[["local", s("scopeLocal")], ["international", s("scopeInternational")]]} onChange={setDetail("scope")} />
        {role(roleSuggestions(sector))}
        {text("registrationNumber")}
        {country}
      </>
    );
  }

  const self = details.worksFor === "self";
  return (
    <>
      <Choices label={s("worksFor")} value={self ? "self" : "company"} disabled={disabled} options={[["company", s("worksForCompany")], ["self", s("worksForSelf")]]} onChange={setDetail("worksFor")} />
      {self ? role([...SELF_PROFESSIONS]) : workplace()}
      {self ? text("licenceNumber") : role(roleSuggestions(sector))}
      {self ? (
        <Field label={s("practiceName")}>
          <input className={inputClass} value={fields.officialInstitution} maxLength={200} disabled={disabled} onChange={(event) => setField("officialInstitution")(event.target.value)} />
        </Field>
      ) : null}
      {country}
    </>
  );
}
