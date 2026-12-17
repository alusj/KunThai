import { useSyncExternalStore } from "react";

// KAI — "something you started is waiting".
//
// The chat panel reports when a guided booking, order, quote, post or form
// filling is still open while the panel itself is closed; the floating KAI
// button then shows its gold ring. This module imports nothing else, so the
// button (loaded with the app) never pulls in the guided flows (loaded with
// the panel).

let waiting = false;
const listeners = new Set();

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setKaiWaiting(value) {
  const next = Boolean(value);
  if (next === waiting) return;
  waiting = next;
  listeners.forEach((listener) => listener());
}

export function isKaiWaiting() {
  return waiting;
}

export function useKaiWaiting() {
  return useSyncExternalStore(subscribe, isKaiWaiting, () => false);
}
