import { useCallback, useMemo, useState } from "react";

// KAI — which fields of a hand-off form KAI filled in. A field keeps its gold
// outline and "KAI" tag until the person changes it: then the value is theirs.

function hasValue(value) {
  if (value === null || value === undefined) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (typeof value === "number") return Number.isFinite(value) && value > 0;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

/** The keys of `values` that KAI gave an answer for (empty answers are not marked). */
export function kaiFilledKeys(values, keys) {
  if (!values || typeof values !== "object") return [];
  return keys.filter((key) => hasValue(values[key]));
}

/** The keys a patch from the person changes, so their marks come off. */
export function changedKeys(patch) {
  return patch && typeof patch === "object" ? Object.keys(patch) : [];
}

/**
 * State for a form's KAI marks: `mark(keys)` when KAI's answers go in,
 * `drop(...keys)` when the person changes those fields, `clear()` for a form
 * the person opened themselves.
 */
export function useKaiFilled() {
  const [keys, setKeys] = useState(() => new Set());
  const mark = useCallback((list) => setKeys(new Set((list || []).filter(Boolean))), []);
  const drop = useCallback((...list) => {
    setKeys((current) => {
      if (!list.some((key) => current.has(key))) return current;
      const next = new Set(current);
      list.forEach((key) => next.delete(key));
      return next;
    });
  }, []);
  const clear = useCallback(() => setKeys((current) => (current.size ? new Set() : current)), []);
  return useMemo(() => ({ has: (key) => keys.has(key), any: keys.size > 0, mark, drop, clear }), [keys, mark, drop, clear]);
}
