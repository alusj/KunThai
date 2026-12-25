// A list that is on screen at once: it starts from the copy in memory or saved
// on this phone for its owner (the active business), and a fresh copy replaces
// it quietly. There is never a loading screen: `null` only means this owner's
// list was never read on this phone.
export function createSavedList({ storageKey, fetchItems, ownerId, memory, limit = 30, storage = globalThis.localStorage }) {
  const listeners = new Set();
  let running = null;
  let again = false;

  function readSaved(owner) {
    if (!owner) return null;
    try {
      const saved = JSON.parse(storage.getItem(storageKey) || "null");
      return saved?.businessId === owner && Array.isArray(saved.items) ? saved.items : null;
    } catch {
      return null;
    }
  }

  function peek() {
    const owner = ownerId();
    if (memory.items && memory.businessId === owner) return memory.items;
    memory.businessId = owner;
    memory.items = readSaved(owner);
    memory.loadedAt = 0;
    return memory.items;
  }

  function set(items, owner = ownerId()) {
    // An answer for a business that is no longer the active one is dropped.
    if (owner !== ownerId()) return;
    const next = Array.isArray(items) ? items : [];
    const changed = JSON.stringify(peek()) !== JSON.stringify(next);
    memory.loadedAt = Date.now();
    if (!changed) return;
    memory.items = next;
    try {
      if (owner) storage.setItem(storageKey, JSON.stringify({ businessId: owner, items: next.slice(0, limit) }));
    } catch {
      // Storage full or unavailable: it just loads from the network next time.
    }
    listeners.forEach((listener) => listener(memory.items));
  }

  // maxAgeMs: a copy at most this old is left as it is.
  function load({ maxAgeMs = 0 } = {}) {
    if (peek() && maxAgeMs && Date.now() - memory.loadedAt < maxAgeMs) return Promise.resolve();
    if (running) {
      again = true;
      return running;
    }
    const startedFor = ownerId();
    running = Promise.resolve()
      .then(fetchItems)
      // On the very first visit the business is only known after the read.
      .then((items) => set(items, startedFor || ownerId()))
      .finally(() => {
        running = null;
        if (!again) return;
        again = false;
        load().catch(() => {});
      });
    return running;
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return { load, peek, set, subscribe };
}
