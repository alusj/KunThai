import { useEffect, useState } from "react";

import { matchContactsToKunThaiAccounts } from "../../../Backend/services/contactMatchService";
import { validateInternationalPhone } from "../../../data/globalCountryProfiles";

const digits = (value) => String(value || "").replace(/\D/g, "");
const known = new Map();

/**
 * The KunThai account behind a phone number the sender is typing, whatever
 * name that account uses: { state: "" | "found" | "none", person }.
 * "" while typing, looking, offline, or when the number is the sender's own.
 */
export function useKunThaiPerson(phone, ownPhone = "") {
  const [, setChecked] = useState(0);
  const valid = validateInternationalPhone(phone).valid && digits(phone) !== digits(ownPhone);
  const key = valid ? digits(phone) : "";

  useEffect(() => {
    if (!key || known.has(key)) return undefined;
    let alive = true;
    const timer = window.setTimeout(() => {
      matchContactsToKunThaiAccounts([phone])
        .then(([person]) => {
          known.set(key, person || null);
          if (alive) setChecked((count) => count + 1);
        })
        .catch(() => {});
    }, 450);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [key, phone]);

  if (!key || !known.has(key)) return { state: "", person: null };
  const person = known.get(key);
  return { state: person ? "found" : "none", person };
}
