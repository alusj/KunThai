// The Connections lists kept on the phone between app starts, so they are on
// screen at once and the live ones replace them when they arrive. One entry,
// for one account: it names its account, and it is dropped when another one
// signs in (deviceAccountGuard.js). No Supabase or DOM access.

export const KEPT_CONNECTIONS_KEY = "kunthai.explore.connections.v4";
// Two pages of the list (CONNECTIONS_PAGE_SIZE): more is loaded live.
export const KEPT_CONNECTIONS_MAX = 60;

function readAll(storage, userId) {
  if (!userId) return null;
  try {
    const value = JSON.parse(storage.getItem(KEPT_CONNECTIONS_KEY) || "null");
    return value?.userId === userId && value.lists && typeof value.lists === "object" ? value : null;
  } catch {
    return null;
  }
}

/** { items, total } last seen in this list, or null. */
export function readKeptConnections(storage, userId, kind) {
  const list = readAll(storage, userId)?.lists?.[kind];
  if (!Array.isArray(list?.items) || !list.items.length) return null;
  return { items: list.items, total: Math.max(Number(list.total) || 0, list.items.length) };
}

export function keepConnections(storage, userId, kind, items, total = items?.length || 0) {
  if (!userId || !Array.isArray(items)) return;
  const kept = readAll(storage, userId) || { userId, lists: {} };
  kept.lists[kind] = { items: items.slice(0, KEPT_CONNECTIONS_MAX), total };
  try {
    storage.setItem(KEPT_CONNECTIONS_KEY, JSON.stringify(kept));
  } catch {
    // A full phone storage only means the list loads as it did before.
  }
}
