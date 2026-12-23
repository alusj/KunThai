import { useMemo } from "react";

import { GLOBAL_COUNTRY_PROFILES } from "../../../../data/globalCountryProfiles";

// Small pieces shared by the verification form and its sector questions.

export const inputClass = "mt-1 h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-900 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-100 disabled:bg-slate-50";

export function Field({ label, hint = "", children, footer = null }) {
  return (
    <label className="block">
      <span className="text-[13px] font-semibold text-slate-800">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-xs font-medium leading-5 text-slate-500">{hint}</span> : null}
      {footer}
    </label>
  );
}

export function CountrySelect({ value, onChange, disabled }) {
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
