// Professional verification: the questions each sector asks, and the two
// lines a post then shows (title on top, workplace below). Pure data and
// functions only; the database checks the limits again.
//
// Titles and workplaces are in English, as on staff IDs and appointment
// letters. Every list is only a suggestion: people can type their own.

import { displayCounter } from "./exploreVerificationModel.js";
import { POSITION_SUGGESTIONS, sameText, shortFormsOf } from "./verificationSuggestions.js";

export const GOVERNMENT_LEVELS = Object.freeze(["national", "regional", "parliament", "council", "courts", "security", "embassy", "agency"]);

const GOVERNMENT_ROLES = Object.freeze({
  national: ["President", "Vice President", "Prime Minister", "Deputy Prime Minister", "Chancellor", "King", "Queen", "Chief Minister", "Minister", "Deputy Minister", "Minister of State", "Secretary of State", "Permanent Secretary", "Director", "Deputy Director", "Head of Department", "Senior Officer", "Doctor", "Nurse", "Teacher"],
  regional: ["Governor", "Deputy Governor", "Premier", "Chief Minister", "Minister", "Commissioner", "Permanent Secretary", "Director", "Senior Officer"],
  parliament: ["Member of Parliament", "Senator", "Representative", "Speaker", "Deputy Speaker", "Majority Leader", "Minority Leader", "Committee Chair", "Clerk"],
  council: ["Mayor", "Deputy Mayor", "Council Chairperson", "Councillor", "Chief Administrator", "City Manager", "Traditional Ruler"],
  courts: ["Chief Justice", "Judge", "Magistrate", "Prosecutor", "State Counsel", "Registrar"],
  security: ["Inspector General", "Police Commissioner", "Superintendent", "Inspector", "Sergeant", "Chief of Defence Staff", "General", "Colonel", "Major", "Captain"],
  embassy: ["Ambassador", "High Commissioner", "Deputy Ambassador", "Consul General", "Consul", "Counsellor", "Attaché"],
  agency: ["Director General", "Executive Director", "Commissioner General", "Commissioner", "Governor", "Deputy Director", "Manager", "Senior Officer"],
});

export const BUSINESS_TYPES = Object.freeze(["Shop or trading", "Technology", "Transport", "Food and restaurant", "Construction", "Farming", "Fashion and beauty", "Media", "Health", "Education", "Finance", "Mining"]);
export const SELF_PROFESSIONS = Object.freeze(["Doctor", "Lawyer", "Accountant", "Engineer", "Architect", "Consultant", "Journalist", "Pharmacist", "Teacher", "Artist"]);
export const SELF_EMPLOYED = "Self-employed";

// Ministries most countries have, whatever their exact name. The first word
// follows the country ("Department of Health" in the United States).
const MINISTRY_AREAS = ["Finance", "Health", "Education", "Foreign Affairs", "Defence", "Justice", "Interior", "Agriculture", "Energy", "Trade and Industry", "Transport", "Labour", "Environment", "Information", "Tourism", "Youth and Sports", "Social Welfare"];
const DEPARTMENT_COUNTRIES = new Set(["US", "ZA", "PH", "AU", "CA", "IE"]);

// The official name of each country. One that is not here, or too long for a
// post, is shown by its everyday name.
const OFFICIAL_NAMES = Object.freeze({
  SL: "Republic of Sierra Leone", NG: "Federal Republic of Nigeria", GH: "Republic of Ghana",
  LR: "Republic of Liberia", GN: "Republic of Guinea", CI: "Republic of Côte d'Ivoire",
  SN: "Republic of Senegal", GM: "Republic of The Gambia", ML: "Republic of Mali",
  BJ: "Republic of Benin", TG: "Togolese Republic", NE: "Republic of the Niger",
  GW: "Republic of Guinea-Bissau", CV: "Republic of Cabo Verde", MR: "Islamic Republic of Mauritania",
  ZA: "Republic of South Africa", KE: "Republic of Kenya", US: "United States of America",
  GB: "United Kingdom", FR: "French Republic", DE: "Federal Republic of Germany",
  BR: "Federative Republic of Brazil", IN: "Republic of India", AE: "United Arab Emirates",
  AU: "Commonwealth of Australia", TH: "Kingdom of Thailand", AL: "Republic of Albania",
  DZ: "People's Democratic Republic of Algeria", AD: "Principality of Andorra", AO: "Republic of Angola",
  AR: "Argentine Republic", AM: "Republic of Armenia", AT: "Republic of Austria",
  AZ: "Republic of Azerbaijan", BS: "Commonwealth of The Bahamas", BH: "Kingdom of Bahrain",
  BD: "People's Republic of Bangladesh", BY: "Republic of Belarus", BE: "Kingdom of Belgium",
  BT: "Kingdom of Bhutan", BO: "Plurinational State of Bolivia", BW: "Republic of Botswana",
  BG: "Republic of Bulgaria", BI: "Republic of Burundi", KH: "Kingdom of Cambodia",
  CM: "Republic of Cameroon", CF: "Central African Republic", TD: "Republic of Chad",
  CL: "Republic of Chile", CN: "People's Republic of China", CO: "Republic of Colombia",
  KM: "Union of the Comoros", CR: "Republic of Costa Rica", HR: "Republic of Croatia",
  CU: "Republic of Cuba", CY: "Republic of Cyprus", CZ: "Czech Republic",
  DK: "Kingdom of Denmark", DJ: "Republic of Djibouti", DM: "Commonwealth of Dominica",
  DO: "Dominican Republic", EC: "Republic of Ecuador", EG: "Arab Republic of Egypt",
  SV: "Republic of El Salvador", GQ: "Republic of Equatorial Guinea", ER: "State of Eritrea",
  EE: "Republic of Estonia", SZ: "Kingdom of Eswatini", ET: "Federal Democratic Republic of Ethiopia",
  FJ: "Republic of Fiji", FI: "Republic of Finland", GA: "Gabonese Republic",
  GR: "Hellenic Republic", GT: "Republic of Guatemala", GY: "Co-operative Republic of Guyana",
  HT: "Republic of Haiti", HN: "Republic of Honduras", ID: "Republic of Indonesia",
  IR: "Islamic Republic of Iran", IQ: "Republic of Iraq", IL: "State of Israel",
  IT: "Italian Republic", JO: "Hashemite Kingdom of Jordan", KZ: "Republic of Kazakhstan",
  KI: "Republic of Kiribati", XK: "Republic of Kosovo", KW: "State of Kuwait",
  KG: "Kyrgyz Republic", LA: "Lao People's Democratic Republic", LV: "Republic of Latvia",
  LB: "Lebanese Republic", LS: "Kingdom of Lesotho", LY: "State of Libya",
  LI: "Principality of Liechtenstein", LT: "Republic of Lithuania", LU: "Grand Duchy of Luxembourg",
  MG: "Republic of Madagascar", MW: "Republic of Malawi", MV: "Republic of Maldives",
  MT: "Republic of Malta", MH: "Republic of the Marshall Islands", MU: "Republic of Mauritius",
  MX: "United Mexican States", FM: "Federated States of Micronesia", MD: "Republic of Moldova",
  MC: "Principality of Monaco", MA: "Kingdom of Morocco", MZ: "Republic of Mozambique",
  NA: "Republic of Namibia", NR: "Republic of Nauru", NL: "Kingdom of the Netherlands",
  NI: "Republic of Nicaragua", MK: "Republic of North Macedonia", NO: "Kingdom of Norway",
  OM: "Sultanate of Oman", PK: "Islamic Republic of Pakistan", PW: "Republic of Palau",
  PS: "State of Palestine", PA: "Republic of Panama", PG: "Independent State of Papua New Guinea",
  PY: "Republic of Paraguay", PE: "Republic of Peru", PH: "Republic of the Philippines",
  PL: "Republic of Poland", PT: "Portuguese Republic", QA: "State of Qatar",
  CG: "Republic of the Congo", RU: "Russian Federation", RW: "Republic of Rwanda",
  WS: "Independent State of Samoa", SM: "Republic of San Marino", SA: "Kingdom of Saudi Arabia",
  RS: "Republic of Serbia", SC: "Republic of Seychelles", SG: "Republic of Singapore",
  SK: "Slovak Republic", SI: "Republic of Slovenia", SO: "Federal Republic of Somalia",
  KR: "Republic of Korea", SS: "Republic of South Sudan", ES: "Kingdom of Spain",
  SD: "Republic of the Sudan", SR: "Republic of Suriname", SE: "Kingdom of Sweden",
  CH: "Swiss Confederation", SY: "Syrian Arab Republic", TJ: "Republic of Tajikistan",
  TZ: "United Republic of Tanzania", TO: "Kingdom of Tonga", TT: "Republic of Trinidad and Tobago",
  TN: "Republic of Tunisia", TR: "Republic of Türkiye", UG: "Republic of Uganda",
  UY: "Oriental Republic of Uruguay", UZ: "Republic of Uzbekistan", VU: "Republic of Vanuatu",
  VA: "Vatican City State", VE: "Bolivarian Republic of Venezuela", VN: "Socialist Republic of Vietnam",
  YE: "Republic of Yemen", ZM: "Republic of Zambia", ZW: "Republic of Zimbabwe",
  CD: "Democratic Republic of the Congo", TL: "Democratic Republic of Timor-Leste", KP: "DPR Korea",
});
const EVERYDAY_NAMES = Object.freeze({ CD: "DR Congo", CG: "Congo", CI: "Côte d'Ivoire", CV: "Cabo Verde", TR: "Türkiye", ST: "São Tomé and Príncipe", BL: "Saint Barthélemy", GS: "South Georgia", UM: "US Outlying Islands", HM: "Heard Island", AX: "Åland Islands", RE: "Réunion", CW: "Curaçao", VA: "Vatican City" });
const WITH_THE = new Set("GB US AE NL PH BS KM MV MH SB CF CD DO KY VG VI TC FK FO CK MP IM AX CC PN".split(" "));

// The lawmaking body, where its English name is well known. Elsewhere people
// choose a usual name or type theirs; nothing is guessed for them.
const LEGISLATURES = Object.freeze({
  US: ["United States Congress", "United States Senate", "House of Representatives"], GB: ["UK Parliament", "House of Commons", "House of Lords"],
  IN: ["Parliament of India", "Lok Sabha", "Rajya Sabha"], DE: ["German Bundestag", "German Bundesrat"], JP: ["National Diet of Japan"],
  FR: ["National Assembly of France", "Senate of France"], BR: ["National Congress of Brazil"], ES: ["Congress of Deputies", "Senate of Spain"],
  NG: ["National Assembly of Nigeria", "Senate of Nigeria", "House of Representatives"], CN: ["National People's Congress"],
  MX: ["Congress of the Union"], AR: ["Argentine National Congress"], VN: ["National Assembly of Vietnam"], PK: ["National Assembly of Pakistan", "Senate of Pakistan"],
  GM: ["National Assembly of The Gambia"], KR: ["National Assembly of South Korea"], CA: ["Parliament of Canada", "House of Commons", "Senate of Canada"],
  AU: ["Parliament of Australia"], NZ: ["New Zealand Parliament"], SL: ["Parliament of Sierra Leone"], GH: ["Parliament of Ghana"],
  KE: ["Parliament of Kenya", "National Assembly of Kenya", "Senate of Kenya"], ZA: ["Parliament of South Africa"], UG: ["Parliament of Uganda"], ZW: ["Parliament of Zimbabwe"],
  SG: ["Parliament of Singapore"], MY: ["Parliament of Malaysia"], IT: ["Italian Parliament"], BD: ["Jatiya Sangsad"], NO: ["Storting"], SE: ["Riksdag"],
});

const LEADER = /^((acting|deputy|vice|first|second)[ -]+)*(president|chief minister|prime minister|head of (state|government)|chancellor|premier|king|queen|emir|sultan)$/i;
const HEAD_OF_STATE = /^((acting|vice|first|second)[ -]+)*(president|head of state|king|queen|emir|sultan)$/i;
// Must match explore_verification_high_office() in the database: the highest
// offices in English and in the app's other languages.
const HIGH_OFFICE = /^((acting|deputy|vice|first|second)[ -]+)*(president|prime minister|chief minister|minister|secretary of state|attorney general|speaker|chief justice|head of state|head of government|chancellor|premier|governor|inspector general|chief of defence staff|king|queen|emir|sultan)($|[^a-z])/i;
const HIGH_OFFICE_WORLD = /^(vice[- ]?)?(présidente?|presidente|presidenta|premi[eè]re? ministre|ministre|primer ministro|primera ministra|primeiro[- ]ministro|primeira[- ]ministra|ministr[oa]|gouverneure?|gobernador|governador|bundeskanzler(in)?|bundespräsident(in)?|ministerpräsident(in)?|bundesminister(in)?|ministerin|presiden|perdana menteri|menteri|gubernur|президент|премьер|министр|губернатор|tổng thống|chủ tịch nước|thủ tướng|bộ trưởng|总统|主席|总理|部长|省长|大統領|首相|総理|大臣|رئيس|الرئيس|وزير|الوزير|ملك|صدر|وزیر|राष्ट्रपति|प्रधान ?मंत्री|मुख्य ?मंत्री|मंत्री|পররাষ্ট্রমন্ত্রী|রাষ্ট্রপতি|প্রধানমন্ত্রী|মন্ত্রী|पंतप्रधान|मुख्यमंत्री)/i;

export function isHighOffice(sector, position) {
  const role = String(position || "").trim().toLowerCase();
  return sector === "government" && (HIGH_OFFICE.test(role) || HIGH_OFFICE_WORLD.test(role));
}

function fits(text, limits) {
  const counter = displayCounter(text, limits.institutionWords, limits.institutionChars);
  return !counter.empty && !counter.over;
}

function everydayName(iso, name) {
  return EVERYDAY_NAMES[iso] || name;
}

function inSentence(iso, name) {
  return WITH_THE.has(iso) && iso !== "CD" ? `the ${name}` : everydayName(iso, name);
}

// The names a leader may carry below the title, for any country: its official
// name ("Republic of Ghana", "Kingdom of Spain", "United States of America")
// and "Government of …". The first is the one filled in.
export function stateNames(iso, countryName, role, limits) {
  if (!iso || !countryName) return [];
  const name = everydayName(iso, countryName);
  const place = inSentence(iso, countryName);
  const government = [`Government of ${place}`, `Gov. of ${place}`, `Gov. of ${name}`].find((text) => fits(text, limits)) || name;
  const state = [OFFICIAL_NAMES[iso], name].find((text) => text && fits(text, limits)) || "";
  const names = [...new Set([state, government])].filter(Boolean);
  return HEAD_OF_STATE.test(String(role || "").trim()) ? names : names.reverse();
}

export function roleSuggestions(sector, level) {
  if (sector === "government") return [...(GOVERNMENT_ROLES[level] || GOVERNMENT_ROLES.national)];
  return (POSITION_SUGGESTIONS[sector] || POSITION_SUGGESTIONS.private).map(([official]) => official);
}

// What the workplace question looks like for this role.
// kind "state": the country's name, two choices, nothing to type.
// kind "choose": a field; `fill` is written in for them when there is one
// obvious answer.
export function workplacePlan({ level, role, countryIso, countryName, limits }) {
  if (level === "national" && LEADER.test(String(role || "").trim())) {
    const options = stateNames(countryIso, countryName, role, limits);
    return { kind: "state", options, fill: options[0] || "" };
  }
  const place = countryName ? inSentence(countryIso, countryName) : "";
  if (level === "parliament" && place) {
    const known = LEGISLATURES[countryIso];
    if (known) return { kind: "choose", options: known, fill: known[0] };
    return { kind: "choose", options: ["Parliament", "National Assembly", "Congress", "Senate"].map((body) => `${body} of ${place}`), fill: "" };
  }
  if (level === "embassy" && place) {
    const options = [`Embassy of ${place}`, `High Commission of ${place}`, `Consulate of ${place}`];
    const title = String(role || "").trim();
    return { kind: "choose", options, fill: /high commissioner$/i.test(title) ? options[1] : /^consul( general)?$/i.test(title) ? options[2] : options[0] };
  }
  if ((level || "national") === "national") {
    const word = DEPARTMENT_COUNTRIES.has(countryIso) ? "Department" : "Ministry";
    // A leader who typed the title in their own language finds the country here too.
    return { kind: "choose", options: [...stateNames(countryIso, countryName, role, limits), ...MINISTRY_AREAS.map((area) => `${word} of ${area}`)], fill: "" };
  }
  return { kind: "choose", options: [], fill: "" };
}

// The bold line: their title as it is when it fits, else a shorter form.
export function shortTitle(sector, title, limits) {
  const text = String(title || "").trim();
  const ok = (value) => {
    const counter = displayCounter(value, limits.positionWords, limits.positionChars);
    return !counter.empty && !counter.over;
  };
  if (!text || ok(text)) return text;
  const pair = (POSITION_SUGGESTIONS[sector] || []).find(([official]) => sameText(official, text));
  if (pair && ok(pair[1])) return pair[1];
  const beforeJoin = text.split(/\s+(?:of|for|and|&|at|in)\s+|,\s*/i)[0];
  return ok(beforeJoin) ? beforeJoin : "";
}

// The lighter line: the workplace as it is when it fits, else the
// longest short form ("Ministry of Health", then "MoHS").
export function shortWorkplace(name, limits) {
  const text = String(name || "").trim();
  if (!text || fits(text, limits)) return text;
  return shortFormsOf(text, limits.institutionWords, limits.institutionChars).sort((a, b) => b.length - a.length)[0] || "";
}

// Documents that fit the role, the most useful first.
export function evidenceFor(sector, role, details = {}) {
  if (sector === "government") {
    return isHighOffice(sector, role) || /^(mayor|ambassador|high commissioner|judge|commissioner)/i.test(String(role || ""))
      ? ["appointment_letter", "staff_id", "other"] : ["staff_id", "appointment_letter", "employment_confirmation", "other"];
  }
  if (sector === "business") return ["business_registration", "ownership_proof", "director_appointment", "other"];
  if (sector === "ngo") return ["ngo_registration", "staff_id", "appointment_letter", "employment_confirmation", "other"];
  return details.worksFor === "self" ? ["professional_licence", "other"] : ["staff_id", "employment_confirmation", "professional_licence", "other"];
}

// The label of each question, so "still missing" uses the words on screen.
export function questionKeys(sector, details = {}) {
  if (sector === "government") {
    const place = { regional: "regionalName", parliament: "parliamentName", council: "councilName", courts: "courtName", security: "securityName", embassy: "embassyName", agency: "agencyName" };
    return { role: "role", workplace: place[details.level] || "ministry", country: "countryGovernment" };
  }
  if (sector === "business") return { role: "businessRole", workplace: "businessName", country: "country" };
  if (sector === "ngo") return { role: "role", workplace: "orgName", country: "country" };
  return details.worksFor === "self"
    ? { role: "professionSelf", workplace: "practiceName", country: "country" }
    : { role: "jobTitle", workplace: "companyName", country: "country" };
}

export function answerCountry(fields = {}) {
  return fields.institutionCountryIso || fields.countryIso || "";
}

// The full workplace name that is sent and checked.
export function fullWorkplace(sector, fields = {}, details = {}) {
  const typed = String(fields.officialInstitution || "").trim();
  return typed || (sector === "private" && details.worksFor === "self" ? SELF_EMPLOYED : "");
}

// The two lines a post shows, made from the answers.
export function linesFrom(sector, fields, details, limits) {
  return {
    displayPosition: shortTitle(sector, fields.officialPosition, limits),
    displayInstitution: shortWorkplace(fullWorkplace(sector, fields, details), limits),
  };
}

// Applies one change to the answers and keeps the rest true to it: a new
// country, level or role changes the workplace that was filled in for them
// (never one they typed), and the two lines follow the answers until they
// choose their own words.
export function settleAnswers(current, patch, { sector, limits, countryNameOf }) {
  const next = {
    fields: { ...current.fields, ...patch.fields },
    details: { ...current.details, ...patch.details },
    ownWords: patch.ownWords ?? current.ownWords,
  };
  if (sector === "government") {
    const planOf = ({ fields, details }) => workplacePlan({
      level: details.level || "national",
      role: fields.officialPosition,
      countryIso: answerCountry(fields),
      countryName: countryNameOf(answerCountry(fields)),
      limits,
    });
    const asked = ({ fields, details }) => [answerCountry(fields), details.level || "national", fields.officialPosition].join("|");
    if (asked(current) !== asked(next)) {
      const before = planOf(current);
      const after = planOf(next);
      const name = next.fields.officialInstitution;
      const wasFilled = name === before.fill || (before.options.includes(name) && (before.kind !== after.kind || !after.options.includes(name)));
      if (!name || wasFilled || (after.kind === "state" && !after.options.includes(name))) next.fields.officialInstitution = after.fill;
    }
  }
  if (!next.ownWords) Object.assign(next.fields, linesFrom(sector, next.fields, next.details, limits));
  return next;
}

// Only the answers this sector asks for.
export function sectorDetailsFor(sector, details = {}, { state = false } = {}) {
  const keys = {
    government: ["level", ...(state ? [] : ["department"]), ...(details.level === "parliament" ? ["constituency"] : [])],
    business: ["businessType", "registrationNumber", "city"],
    private: ["worksFor", ...(details.worksFor === "self" ? ["licenceNumber"] : [])],
    ngo: ["scope", "registrationNumber"],
  }[sector] || [];
  const defaults = { level: "national", worksFor: "company" };
  return Object.fromEntries(keys.map((key) => [key, String(details[key] || defaults[key] || "").trim()]).filter(([, value]) => value));
}
