import {
  getCountryFromInternationalPhone,
  getCountryProfile,
  normalizeCountryPhoneDigits,
  validateCountryPhone,
} from "../../../data/globalCountryProfiles.js";

// Import contacts, the part without a phone or a server: turning an address
// book into numbers and emails to look up, and the answers back into "this
// contact is this account". Names stay here; only numbers and emails are sent.

export const LOOKUP_BATCH = 500;

const digitsOf = (value) => String(value || "").replace(/\D/g, "");

function internationalNumber(text, profile) {
  if (!profile) return "";
  const { valid } = validateCountryPhone(text, profile);
  return valid ? `+${digitsOf(profile.dialCode)}${normalizeCountryPhoneDigits(text, profile)}` : "";
}

// A number as somebody saved it -> the full international form accounts are
// kept under ("076 123-456" in Sierra Leone -> "+23276123456"), or "" for
// anything that is no phone number (*144#, 117, a half-typed number).
export function contactNumberKey(value, countryIso = "") {
  // What follows a pause or an extension is dialled after the call connects.
  let text = String(value || "").normalize("NFKC").trim().split(/[,;]|ext|x|p|w/i)[0].trim();
  if (!text || /[*#]/.test(text)) return "";
  const home = getCountryProfile(countryIso);

  if (/^00/.test(text)) text = `+${text.slice(2)}`;
  else if (home?.dialCode === "+1" && /^011/.test(text)) text = `+${text.slice(3)}`;

  if (text.startsWith("+")) {
    const plain = `+${digitsOf(text)}`;
    const known = internationalNumber(plain, getCountryFromInternationalPhone(plain, home));
    if (known) return known;
    return plain.length >= 9 && plain.length <= 16 ? plain : "";
  }

  // Written the local way, or (common in chat apps' exports) in full but
  // without the "+".
  const local = internationalNumber(text, home);
  if (local) return local;
  const full = `+${digitsOf(text)}`;
  return full.length >= 11 ? internationalNumber(full, getCountryFromInternationalPhone(full, home)) : "";
}

export function contactEmailKey(value) {
  const email = String(value || "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "";
}

// The country a number without a code belongs to: where the SIM card is from,
// else the account's own number, else the country chosen in KunThai, else the
// phone's region.
export function contactsHomeCountry({ simCountry = "", ownPhone = "", chosenCountry = "", regionCountry = "" } = {}) {
  return (
    getCountryProfile(simCountry)
    || getCountryFromInternationalPhone(ownPhone)
    || getCountryProfile(chosenCountry)
    || getCountryProfile(regionCountry)
  )?.iso2 || "";
}

// contacts: [{ name, phones: [], emails: [] }]. Two contacts can hold the same
// number; the first one with a name speaks for it.
export function buildContactLookup(contacts = [], { countryIso = "" } = {}) {
  const phones = new Map();
  const emails = new Map();
  const add = (map, key, name, value) => {
    if (!key) return;
    const held = map.get(key);
    if (!held || (!held.name && name)) map.set(key, { name, value });
  };
  contacts.forEach((contact) => {
    const name = String(contact?.name || "").trim();
    (contact?.phones || []).forEach((value) => add(phones, contactNumberKey(value, countryIso), name, String(value).trim()));
    (contact?.emails || []).forEach((value) => add(emails, contactEmailKey(value), name, String(value).trim()));
  });
  return { phones, emails };
}

// Numbers typed or pasted in one box, split at new lines and commas.
export function parsePastedNumbers(text = "") {
  return String(text)
    .split(/[\n,;]+/)
    .map((value) => value.replace(/[^\d+ ]/g, "").trim())
    .filter((value) => digitsOf(value).length >= 6);
}

// The requests to send: every number and email once, LOOKUP_BATCH at a time.
export function lookupBatches({ phones, emails }) {
  const phoneKeys = [...phones.keys()];
  const emailKeys = [...emails.keys()];
  const batches = [];
  for (let start = 0; start < Math.max(phoneKeys.length, emailKeys.length); start += LOOKUP_BATCH) {
    batches.push({ phones: phoneKeys.slice(start, start + LOOKUP_BATCH), emails: emailKeys.slice(start, start + LOOKUP_BATCH) });
  }
  return batches;
}

// The accounts found, each once, with the contact it was found through. An
// account matched by its number and its email shows the number.
export function peopleFromMatches(rows = [], lookup) {
  const people = new Map();
  rows.forEach((row) => {
    const byPhone = lookup.phones.get(row.matched_phone);
    const contact = byPhone || lookup.emails.get(row.matched_email);
    if (!row.user_id || !contact) return;
    const held = people.get(row.user_id);
    if (held && (held.byPhone || !byPhone)) return;
    people.set(row.user_id, {
      userId: row.user_id,
      byPhone: Boolean(byPhone),
      contactName: contact.name,
      contactValue: contact.value,
      displayName: row.display_name || "",
      username: row.username || "",
      publicUserId: row.public_user_id || "",
      avatarUrl: row.avatar_url || "",
      verified: Boolean(row.verified),
      connected: Boolean(row.connected),
    });
  });
  const label = (person) => person.contactName || person.displayName || person.contactValue;
  return [...people.values()].sort((a, b) => label(a).localeCompare(label(b), undefined, { sensitivity: "base" }));
}
