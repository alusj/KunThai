// The country sheet's search (CountrySheet.jsx): by name ("gha"), by ISO code
// ("gh") or by dialling code ("+233", "233").
export function matchCountries(countries, query) {
  const text = String(query || "").trim().toLowerCase();
  if (!text) return countries;
  const digits = text.replace(/\D/g, "");
  return countries.filter((item) => (
    item.name.toLowerCase().includes(text)
    || item.iso2.toLowerCase() === text
    || (digits !== "" && String(item.dialCode).replace(/\D/g, "").startsWith(digits))
  ));
}
