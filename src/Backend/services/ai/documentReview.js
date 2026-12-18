// What KAI read on a registration document, compared with the form.
//
// KAI's "registration.document_check" only reports what a file shows and
// what is printed on it. This decides, here in the app, what the person is
// told: problems (wrong file, unreadable, expired, a name or plate that is
// not the one on the form) and the details read (name, plate, valid until).
// Each item is a copy key from kaiFormGuide.js with its values.

const PERSONAL_KINDS = new Set(["id_card", "passport", "driving_licence"]);
const BUSINESS_KINDS = new Set(["business_registration", "tax_certificate", "permit"]);
const VEHICLE_KINDS = new Set(["vehicle_registration", "insurance", "inspection_certificate", "vehicle_photo"]);
// Problems that matter even when the rest reads fine.
const ALWAYS_SHOWN = new Set(["cut_off", "photo_of_screen"]);
const REASON_KEYS = {
  blurry: "reasonBlurry",
  cut_off: "reasonCutOff",
  glare: "reasonGlare",
  too_dark: "reasonDark",
  photo_of_screen: "reasonScreen",
};
const BUSINESS_WORDS = new Set([
  "ltd", "limited", "company", "co", "inc", "plc", "llc", "sl", "sarl", "sa", "the", "and", "of",
  "enterprise", "enterprises", "services", "service", "trading", "ventures", "group", "business",
]);
const EXPIRES_SOON_DAYS = 30;

function fold(text) {
  return String(text || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function words(text, { skip = null } = {}) {
  return fold(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= 2 && !skip?.has(word));
}

function isLatin(text) {
  return /[a-z]/.test(fold(text));
}

/**
 * Do two names share a word? "KAMARA Ibrahim S." and "Ibrahim Kamara" do.
 * Names in different scripts (an Arabic ID, a Latin form) cannot be compared
 * here, so they count as matching rather than raising a false alarm.
 */
export function namesShareWord(read, typed, { skip = null } = {}) {
  if (isLatin(read) !== isLatin(typed)) return true;
  const typedWords = new Set(words(typed, { skip }));
  const readWords = words(read, { skip });
  if (!typedWords.size || !readWords.length) return true;
  return readWords.some((word) => typedWords.has(word));
}

/** "AKL 123", "akl-123" and "AKL123" are the same plate; so are O/0 and I/1. */
export function platesMatch(read, typed) {
  const clean = (text) => String(text || "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/O/g, "0").replace(/I/g, "1");
  const a = clean(read);
  const b = clean(typed);
  if (a.length < 3 || b.length < 3) return true;
  return a === b || a.includes(b) || b.includes(a);
}

function isoDay(date) {
  const day = new Date(date);
  if (Number.isNaN(day.getTime())) return "";
  const pad = (value) => String(value).padStart(2, "0");
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
}

function addDays(isoDate, days) {
  const day = new Date(`${isoDate}T00:00:00`);
  day.setDate(day.getDate() + days);
  return isoDay(day);
}

/**
 * @param {object} reading  The task's result (looksLike, matchesRequest, …).
 * @param {object} options
 * @param {object} [options.compare]  { name, business, plate }: each
 *   { label, value } from the form, for the documents that carry them.
 * @param {Date} [options.today]
 * @returns {{ problems: Array<{key, vars}>, details: Array<{key, vars}>, unsure: boolean }}
 */
export function reviewDocumentReading(reading, { compare = {}, today = new Date() } = {}) {
  const problems = [];
  const details = [];
  if (!reading || typeof reading !== "object") return { problems, details, unsure: true };
  const kind = reading.documentKind || "other";

  if (reading.matchesRequest === "no") {
    problems.push({ key: "problemNotMatching", vars: { what: reading.looksLike || "" } });
  }

  const seen = Array.isArray(reading.problems) ? reading.problems.filter((item) => REASON_KEYS[item]) : [];
  const shown = reading.readable === "clear" ? seen.filter((item) => ALWAYS_SHOWN.has(item)) : seen;
  if (reading.readable === "unreadable" && !shown.length) {
    problems.push({ key: "problemUnreadable", vars: {} });
  } else if (shown.length) {
    problems.push({ key: "problemHardToRead", vars: { reasons: shown.map((item) => ({ key: REASON_KEYS[item] })) } });
  }

  if (reading.expiryDate && reading.expiryDate < isoDay(today)) {
    problems.push({ key: "problemExpired", vars: { date: reading.expiryDate } });
  }

  // A vehicle's papers can be in the owner's name, not the driver's: names are
  // compared on personal documents only, and business names on business ones.
  if (reading.holderName) {
    const typed = compare.name;
    if (PERSONAL_KINDS.has(kind) && typed?.value && !namesShareWord(reading.holderName, typed.value)) {
      problems.push({ key: "problemNameDiffers", vars: { read: reading.holderName, label: typed.label, typed: typed.value } });
    } else {
      details.push({ key: "readName", vars: { value: reading.holderName } });
    }
  }
  if (reading.businessName) {
    const typed = compare.business;
    if (BUSINESS_KINDS.has(kind) && typed?.value && !namesShareWord(reading.businessName, typed.value, { skip: BUSINESS_WORDS })) {
      problems.push({ key: "problemNameDiffers", vars: { read: reading.businessName, label: typed.label, typed: typed.value } });
    } else if (!reading.holderName) {
      details.push({ key: "readName", vars: { value: reading.businessName } });
    }
  }
  if (reading.plateNumber) {
    const typed = compare.plate;
    if (VEHICLE_KINDS.has(kind) && typed?.value && !platesMatch(reading.plateNumber, typed.value)) {
      problems.push({ key: "problemPlateDiffers", vars: { read: reading.plateNumber, label: typed.label, typed: typed.value } });
    } else {
      details.push({ key: "readPlate", vars: { value: reading.plateNumber } });
    }
  }

  // Name and plate first, then how long it is valid.
  if (reading.expiryDate && reading.expiryDate >= isoDay(today)) {
    const soon = reading.expiryDate <= addDays(isoDay(today), EXPIRES_SOON_DAYS);
    details.push({ key: soon ? "readExpiresSoon" : "readValidUntil", vars: { date: reading.expiryDate } });
  }

  return { problems, details, unsure: !problems.length && reading.matchesRequest === "unsure" };
}
