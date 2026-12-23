import { savedSessionUserId } from "../notificationListCache";

// What this phone remembers about an invitation on the profile header: that
// its animation played, and whether its buttons were put away ("Cancel" only
// puts them away; the invitation stays open until it expires).
const PREFIX = "kunthai.verificationInvite.v1:";

function read() {
  try {
    const value = JSON.parse(localStorage.getItem(`${PREFIX}${savedSessionUserId()}`) || "{}");
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

export function invitationMemory(id) {
  const saved = read()[id] || {};
  return { played: Boolean(saved.played), away: Boolean(saved.away) };
}

export function awayInvitationIds() {
  return Object.entries(read()).filter(([, saved]) => saved?.away).map(([id]) => id);
}

export function rememberInvitation(id, patch) {
  if (!id) return;
  try {
    const saved = read();
    const entries = Object.entries({ ...saved, [id]: { ...saved[id], ...patch } }).slice(-12);
    localStorage.setItem(`${PREFIX}${savedSessionUserId()}`, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Storage blocked: the animation plays again next time.
  }
}
