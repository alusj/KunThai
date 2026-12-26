import { Capacitor, registerPlugin } from "@capacitor/core";

import { readStoredCountryIso } from "../../../data/globalCountryProfiles";
import supabase from "../../lib/supabaseClient";
import { buildContactLookup, contactsHomeCountry, lookupBatches, peopleFromMatches } from "./contactMatching.js";

// Import contacts: reads the phone's address book through KunThai's own
// plugin (KunThaiContactsPlugin on iPhone and Android) and asks the server
// which numbers and emails belong to an account. Names never leave the phone
// and the server keeps nothing it is sent (find_contacts_on_kunthai).

const KunThaiContacts = registerPlugin("KunThaiContacts");
const BATCHES_AT_ONCE = 3;

// "phone": the app reads the address book. "picker": Chrome on Android, where
// the person ticks contacts in the browser's own list. "none": every other
// browser; contacts cannot be read there at all.
export function contactsSource() {
  if (Capacitor.isNativePlatform()) return Capacitor.isPluginAvailable("KunThaiContacts") ? "phone" : "none";
  return typeof navigator !== "undefined" && typeof navigator.contacts?.select === "function" ? "picker" : "none";
}

// "granted" | "limited" (iPhone: only the contacts the person picked) |
// "denied" | "prompt" (not asked yet) | "unsupported".
export async function readContactsAccess() {
  if (contactsSource() !== "phone") return "unsupported";
  try {
    return (await KunThaiContacts.status()).access;
  } catch {
    return "unsupported";
  }
}

// { access, contacts: [{ name, phones, emails }], simCountry, regionCountry }.
// On the phone this shows the system's own question the first time.
export async function readContacts() {
  if (contactsSource() === "phone") return KunThaiContacts.read();
  const picked = await navigator.contacts.select(["name", "tel", "email"], { multiple: true });
  return {
    access: "granted",
    contacts: (picked || []).map((contact) => ({ name: contact.name?.[0] || "", phones: contact.tel || [], emails: contact.email || [] })),
  };
}

// iPhone, "Select contacts": the system's list to add more of them.
export async function chooseMoreContacts() {
  await KunThaiContacts.chooseMore();
}

export async function openContactsSettings() {
  await KunThaiContacts.openSettings();
}

async function lookUp(batch) {
  const { data, error } = await supabase.rpc("find_contacts_on_kunthai", { p_phones: batch.phones, p_emails: batch.emails });
  if (error) throw new Error(error.message || "Unable to check your contacts right now.");
  return data || [];
}

// The people among these contacts who are on KunThai.
export async function findPeopleOnKunThai({ contacts = [], simCountry = "", regionCountry = "", countryIso = "" }) {
  const { data } = await supabase.auth.getSession();
  const user = data?.session?.user;
  const ownNumber = String(user?.phone || user?.user_metadata?.phone || "").trim();
  const lookup = buildContactLookup(contacts, {
    countryIso: countryIso || contactsHomeCountry({
      simCountry,
      // Supabase keeps the sign-in number without its "+".
      ownPhone: ownNumber && !ownNumber.startsWith("+") && user?.phone ? `+${ownNumber}` : ownNumber,
      chosenCountry: readStoredCountryIso(),
      regionCountry,
    }),
  });

  const batches = lookupBatches(lookup);
  const rows = [];
  for (let start = 0; start < batches.length; start += BATCHES_AT_ONCE) {
    rows.push(...(await Promise.all(batches.slice(start, start + BATCHES_AT_ONCE).map(lookUp))).flat());
  }
  return peopleFromMatches(rows, lookup);
}
