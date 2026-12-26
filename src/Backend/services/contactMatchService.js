import supabase from "../lib/supabaseClient";
import { readStoredCountryIso } from "../../data/globalCountryProfiles";

// Whose number is this? UrRide's Send Delivery looks up the one being typed.
// Import contacts has its own lookup (explore/contactsService.js).
// The number is matched once and never stored.

// `countryIso`: the country local numbers (no "+") belong to. Defaults to the
// person's stored country.
export async function matchContactsToKunThaiAccounts(phones = [], { countryIso = "" } = {}) {
  const list = [...new Set(phones.filter(Boolean))].slice(0, 100);
  if (!list.length) return [];

  const { data, error } = await supabase.rpc("match_contacts_to_kunthai_accounts", {
    p_phones: list,
    p_country_hint: countryIso || readStoredCountryIso() || null,
  });

  if (error) throw new Error(error.message || "Unable to check your contacts right now.");

  return (data || []).map((row) => ({
    userId: row.user_id,
    publicUserId: row.public_user_id || "",
    displayName: row.display_name || "KunThai account",
    username: row.username || "",
    avatarUrl: row.avatar_url || "",
  }));
}
