// Once-only verification cards on Explore: the congratulations card after
// direct verification, and the invitation card when an officer invites
// someone to apply. Which notifications start them, and how the banner host
// hands one over instead of showing a generic banner.

export const CELEBRATION_EVENT = "kunthai-verification-celebration";
export const CELEBRATION_TYPES = ["verification_direct_granted", "verification_invitation"];

// "celebration" | "invitation" | "" for a notification row.
export function verificationMomentKind(row, now = Date.now()) {
  if (!row) return "";
  const data = row.action_data || {};
  if (row.notification_type === "verification_direct_granted" && data.celebrate) return "celebration";
  // An automatic invitation (5,000 followers) waits on their profile instead.
  if (row.notification_type === "verification_invitation" && data.invitationId && !data.automatic) {
    const expires = Date.parse(data.expiresAt || "");
    return Number.isFinite(expires) && expires <= now ? "" : "invitation";
  }
  return "";
}

export function isCelebrationNotification(row, now) {
  return Boolean(verificationMomentKind(row, now));
}

// The server writes "Hello <first name>, ..."; "there" is its no-name word.
// Invitations carry the first name in action_data instead.
export function celebrationFirstName(body, data = {}) {
  const given = String(data?.firstName || "").trim();
  if (given) return given.slice(0, 40);
  const match = /^Hello ([^,]{1,40}),/.exec(String(body || ""));
  const name = match ? match[1].trim() : "";
  return name && name.toLowerCase() !== "there" ? name : "";
}

export function announceCelebration(row) {
  if (typeof window === "undefined" || !isCelebrationNotification(row)) return false;
  window.dispatchEvent(new CustomEvent(CELEBRATION_EVENT, { detail: row }));
  return true;
}
