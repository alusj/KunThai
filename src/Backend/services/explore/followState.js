import { getPostIdentity, normalizeIdentityTarget, SPACE_IDENTITY_TYPE } from "./identityService.js";

// Is this person or Space in the set of connections?
export function isIdentityFollowed(followedUsers, target) {
  const identity = normalizeIdentityTarget(target || "");
  if (!identity.id) return false;
  return followedUsers.has(identity.key) || (identity.type !== SPACE_IDENTITY_TYPE && followedUsers.has(identity.id));
}

// A new set with one connection added or removed.
export function withFollow(followedUsers, target, active) {
  const identity = normalizeIdentityTarget(target || "");
  const next = new Set(followedUsers);
  if (!identity.id) return next;
  const keys = identity.type === SPACE_IDENTITY_TYPE ? [identity.key] : [identity.key, identity.id];
  keys.forEach((key) => (active ? next.add(key) : next.delete(key)));
  return next;
}

export function isPostAuthorFollowed(followedUsers, post) {
  return isIdentityFollowed(followedUsers, getPostIdentity(post));
}

// Connect with (or leave) the person or Space behind a post. Returns the
// message for the card; empty when nothing changed (refused, or a guest).
export async function togglePostAuthorFollow(post, { followedUsers, toggleFollow, connectedText }) {
  const identity = getPostIdentity(post);
  const before = isIdentityFollowed(followedUsers, identity);
  const active = await toggleFollow(identity);
  if (!identity.id || Boolean(active) === before) return "";
  return active ? connectedText : "Connection removed";
}
