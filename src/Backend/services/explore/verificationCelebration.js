// The once-only congratulations card after direct verification: which
// notifications start it, and how the banner host hands one over.

export const CELEBRATION_EVENT = "kunthai-verification-celebration";
export const CELEBRATION_TYPES = ["verification_direct_granted"];

export function isCelebrationNotification(row) {
  return Boolean(row && CELEBRATION_TYPES.includes(row.notification_type) && row.action_data?.celebrate);
}

// The server writes "Hello <first name>, ..."; "there" is its no-name word.
export function celebrationFirstName(body) {
  const match = /^Hello ([^,]{1,40}),/.exec(String(body || ""));
  const name = match ? match[1].trim() : "";
  return name && name.toLowerCase() !== "there" ? name : "";
}

export function announceCelebration(row) {
  if (typeof window === "undefined" || !isCelebrationNotification(row)) return false;
  window.dispatchEvent(new CustomEvent(CELEBRATION_EVENT, { detail: row }));
  return true;
}
