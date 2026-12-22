// Account verification (Explore): ready-made answers for the "Your position"
// fields, so most people tap one instead of typing. Every field still takes
// the applicant's own words through "Other". Pure data and functions only.
//
// The suggestions are job titles in English, as they appear on staff IDs and
// appointment letters; the officer checks them against the documents.

import { displayCounter } from "./exploreVerificationModel.js";

export const PROFESSION_SUGGESTIONS = Object.freeze({
  government: ["Civil servant", "Administrator", "Doctor", "Nurse", "Teacher", "Engineer", "Police officer", "Diplomat"],
  private: ["Accountant", "Banker", "Software engineer", "Lawyer", "Doctor", "Engineer", "Consultant", "Journalist"],
  business: ["Entrepreneur", "Business owner", "Trader", "Investor", "Consultant", "Manager"],
  ngo: ["Development worker", "Humanitarian worker", "Programme officer", "Social worker", "Researcher", "Public health worker"],
});

// [official title, short title for posts]
export const POSITION_SUGGESTIONS = Object.freeze({
  government: [
    ["Minister", "Minister"],
    ["Deputy Minister", "Deputy Minister"],
    ["Permanent Secretary", "Perm. Secretary"],
    ["Director", "Director"],
    ["Deputy Director", "Deputy Director"],
    ["Head of Department", "Head of Dept"],
    ["Member of Parliament", "MP"],
    ["Commissioner", "Commissioner"],
    ["Senior Officer", "Senior Officer"],
  ],
  private: [
    ["Chief Executive Officer", "CEO"],
    ["Managing Director", "Managing Director"],
    ["General Manager", "General Manager"],
    ["Head of Department", "Head of Dept"],
    ["Senior Manager", "Senior Manager"],
    ["Manager", "Manager"],
    ["Team Lead", "Team Lead"],
    ["Senior Officer", "Senior Officer"],
  ],
  business: [
    ["Founder", "Founder"],
    ["Co-founder", "Co-founder"],
    ["Founder and Chief Executive Officer", "Founder & CEO"],
    ["Chief Executive Officer", "CEO"],
    ["Managing Director", "Managing Director"],
    ["Owner", "Owner"],
    ["Director", "Director"],
    ["Chairperson", "Chairperson"],
  ],
  ngo: [
    ["Country Director", "Country Director"],
    ["Executive Director", "Executive Director"],
    ["Programme Manager", "Programme Manager"],
    ["Project Coordinator", "Project Coordinator"],
    ["Head of Programmes", "Head of Programmes"],
    ["Field Officer", "Field Officer"],
    ["Board Member", "Board Member"],
  ],
});

const MAX_SUGGESTIONS = 8;
// Small words an acronym leaves out ("Ministry of Health" -> "MoH" keeps "o").
const MINOR_WORDS = new Set(["of", "and", "the", "for", "&", "de", "du", "des", "la", "le", "et"]);

function sectorOrDefault(sector) {
  return PROFESSION_SUGGESTIONS[sector] ? sector : "private";
}

export function sameText(a, b) {
  return String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
}

function unique(list) {
  const seen = new Set();
  return list.filter((item) => {
    const key = String(item || "").trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function fitsDisplayLimits(text, maxWords, maxChars) {
  const counter = displayCounter(text, maxWords, maxChars);
  return !counter.empty && !counter.over;
}

export function professionSuggestions(sector) {
  return PROFESSION_SUGGESTIONS[sectorOrDefault(sector)].slice(0, MAX_SUGGESTIONS);
}

export function officialPositionSuggestions(sector) {
  return POSITION_SUGGESTIONS[sectorOrDefault(sector)].map(([official]) => official).slice(0, MAX_SUGGESTIONS);
}

// Shorter versions of a longer name: its acronym, then its first words.
// "Ministry of Health and Sanitation" -> ["MoHS", "Ministry of Health"].
export function shortFormsOf(text, maxWords, maxChars) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const forms = [words.join(" ")];
  const significant = words.filter((word) => !MINOR_WORDS.has(word.toLowerCase()));
  if (significant.length >= 2) {
    const letters = words
      .map((word) => {
        const lower = word.toLowerCase();
        if (lower === "&") return "";
        if (MINOR_WORDS.has(lower)) return lower === "of" ? "o" : "";
        // Keep a word that is already an acronym (e.g. "NGO", "UN") whole.
        if (/^[A-Z0-9]{2,6}$/.test(word)) return word;
        return word.replace(/[^\p{L}\p{N}]/gu, "").charAt(0).toUpperCase();
      })
      .join("");
    // A lone "o" with nothing after it reads oddly, so drop a trailing one.
    if (letters.replace(/o$/, "").length >= 2) forms.push(letters.replace(/o$/, ""));
  }
  // The part before "and" is still a whole name ("Ministry of Health and
  // Sanitation" -> "Ministry of Health"); cutting anywhere else could leave a
  // name that looks wrong ("Bank of Sierra"), so nothing else is cut.
  const joiner = words.findIndex((word, index) => index >= 2 && ["and", "&"].includes(word.toLowerCase()));
  if (joiner > 0) forms.push(words.slice(0, joiner).join(" "));
  return unique(forms).filter((form) => fitsDisplayLimits(form, maxWords, maxChars));
}

// A typed title, shortened without inventing an acronym nobody uses:
// "Director of Communications" -> "Director".
function positionShortForms(text) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const forms = [words.join(" ")];
  const cut = words.findIndex((word, index) => index >= 1 && ["of", "for", "and", "&", "at", "in"].includes(word.toLowerCase()));
  if (cut > 0) forms.push(words.slice(0, cut).join(" "));
  return forms;
}

// Short titles for posts: the short form of the chosen official title first,
// then forms made from what they typed, then the sector's usual short titles.
export function displayPositionSuggestions(sector, officialPosition, maxWords, maxChars) {
  const pairs = POSITION_SUGGESTIONS[sectorOrDefault(sector)];
  const matched = pairs.find(([official]) => sameText(official, officialPosition));
  const list = [
    matched ? matched[1] : "",
    ...positionShortForms(officialPosition),
    ...pairs.map(([, short]) => short),
  ];
  return unique(list).filter((item) => fitsDisplayLimits(item, maxWords, maxChars)).slice(0, MAX_SUGGESTIONS);
}

// Short institution names: made only from the official name they typed,
// because no list can know every ministry, company or NGO.
export function displayInstitutionSuggestions(officialInstitution, maxWords, maxChars) {
  return shortFormsOf(officialInstitution, maxWords, maxChars).slice(0, MAX_SUGGESTIONS);
}
