// The first visit to Connections explains, once, why KunThai would like to
// check the phone's contacts. The answer is kept per account on this phone:
// "yes" checks them quietly on later visits, "no" never asks by itself again
// (the Import contacts button stays).
const KEY = "kunthai.contacts.intro.v1:";

export function readContactsAnswer(storage, userId) {
  try {
    return storage?.getItem(`${KEY}${userId}`) || "";
  } catch {
    // Storage blocked: never ask, or it would ask on every visit.
    return "no";
  }
}

export function saveContactsAnswer(storage, userId, answer) {
  try {
    if (userId) storage?.setItem(`${KEY}${userId}`, answer);
  } catch {
    // Nothing to do: see readContactsAnswer.
  }
}

// What opening Connections does:
//   "check"  look for them quietly
//   "ask"    show the card; the phone's own question comes next
//   "offer"  show the card; this phone already lets KunThai read contacts
//   ""       nothing
export function contactsPlan({ source, access, answer, guest = false }) {
  if (guest || source !== "phone") return "";
  const allowed = access === "granted" || access === "limited";
  if (answer === "yes") return allowed ? "check" : "";
  if (answer) return "";
  if (allowed) return "offer";
  return access === "prompt" ? "ask" : "";
}
