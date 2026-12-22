// The last loaded page of each profile list (an identity's Feed or Swip, the
// saved posts), kept in memory for this app session. Opening a profile again
// shows its posts at once, together with its card, while a quiet refresh
// brings them up to date. Nothing is written to the device: a new app start,
// a sign-out or another account starts from the server again.

export const PROFILE_POSTS_MEMORY_TTL_MS = 10 * 60 * 1000;
const MAX_ENTRIES = 40;

const entries = new Map();

export function readProfilePostsMemory(key, now = Date.now()) {
  if (!key) return null;
  const entry = entries.get(key);
  if (!entry) return null;
  if (now - entry.savedAt > PROFILE_POSTS_MEMORY_TTL_MS) {
    entries.delete(key);
    return null;
  }
  return entry;
}

export function writeProfilePostsMemory(key, value, now = Date.now()) {
  if (!key) return;
  entries.delete(key);
  entries.set(key, {
    posts: Array.isArray(value?.posts) ? value.posts : [],
    hasMore: Boolean(value?.hasMore),
    nextOffset: Number(value?.nextOffset) || 0,
    total: Number.isFinite(value?.total) ? value.total : null,
    savedAt: now,
  });
  // Oldest first in a Map: drop the profiles looked at longest ago.
  while (entries.size > MAX_ENTRIES) {
    entries.delete(entries.keys().next().value);
  }
}

// A post deleted anywhere leaves every remembered list.
export function removePostFromProfilePostsMemory(postId) {
  if (!postId) return;
  entries.forEach((entry, key) => {
    if (!entry.posts.some((post) => post.id === postId)) return;
    entries.set(key, {
      ...entry,
      posts: entry.posts.filter((post) => post.id !== postId),
      total: Number.isFinite(entry.total) ? Math.max(0, entry.total - 1) : entry.total,
    });
  });
}

export function clearProfilePostsMemory() {
  entries.clear();
}
