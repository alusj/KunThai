import { useSyncExternalStore } from "react";

import { contactsSource, findPeopleOnKunThai, readContacts, readContactsAccess } from "../services/explore/contactsService";

// The contacts found on KunThai, shared by the card in Connections and the
// contacts screen. Kept in memory only: it is gone when the app closes, or
// when another account signs in.
//
// status: "idle" (not asked yet) | "reading" | "ready" | "denied" |
// "unsupported" (a browser that cannot read contacts) | "error".
// "failed": the last check did not work. With a list on screen the list stays.
const EMPTY = Object.freeze({ userId: "", status: "idle", access: "", people: [], total: 0, failed: false, refreshing: false });

let state = EMPTY;
let run = 0;
let checkedAt = 0;
// A visit to Connections checks again by itself after this long.
const RECHECK_MS = 30 * 60 * 1000;
const listeners = new Set();

function set(next) {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useContactsOnKunThai(userId = "") {
  const current = useSyncExternalStore(subscribe, () => state);
  return current.userId === userId ? current : EMPTY;
}

async function find(userId, load) {
  const mine = ++run;
  const before = state.userId === userId && state.status === "ready" ? state : null;
  // Asked again with a list on screen: it stays until the new one is here.
  set({ ...(before ? {} : EMPTY), userId, status: before ? "ready" : "reading", refreshing: true, failed: false });
  try {
    const result = await load();
    if (mine !== run) return;
    checkedAt = Date.now();
    set({ ...result, refreshing: false });
  } catch (error) {
    if (mine !== run) return;
    // The browser's list closed without choosing anybody.
    if (error?.name === "AbortError") set({ status: before ? "ready" : "idle", refreshing: false });
    else set({ status: before ? "ready" : "error", failed: true, refreshing: false });
  }
}

// Reads the phone's contacts and finds who is on KunThai. The first time, the
// phone asks the person for access.
export function findMyContacts(userId) {
  if (contactsSource() === "none") {
    run += 1;
    set({ ...EMPTY, userId, status: "unsupported" });
    return Promise.resolve();
  }
  return find(userId, async () => {
    const book = await readContacts();
    // Refused, or the phone's question closed without an answer: ask again then.
    if (book.access === "denied" || book.access === "prompt") {
      return { status: book.access === "denied" ? "denied" : "idle", access: book.access, people: [], total: 0 };
    }
    return {
      status: "ready",
      access: book.access,
      total: (book.contacts || []).length,
      people: await findPeopleOnKunThai(book),
    };
  });
}

// A later visit to Connections, for people who already said yes.
export function refreshMyContacts(userId) {
  const mine = state.userId === userId;
  if (mine && (state.refreshing || (state.status === "ready" && Date.now() - checkedAt < RECHECK_MS))) return;
  findMyContacts(userId);
}

// Numbers typed or pasted in a browser that cannot read contacts.
export function findPastedNumbers(userId, numbers, countryIso) {
  return find(userId, async () => ({
    status: "ready",
    access: "pasted",
    total: numbers.length,
    people: await findPeopleOnKunThai({ contacts: numbers.map((number) => ({ name: "", phones: [number] })), countryIso }),
  }));
}

// Contacts switched on in the phone's Settings: carry on without another tap.
// Changing it makes iOS restart the app, so this also runs as the screen opens.
export async function checkContactsAgain(userId) {
  const waiting = () => state.userId !== userId || state.status === "idle" || state.status === "denied";
  if (!waiting()) return;
  const access = await readContactsAccess();
  if ((access === "granted" || access === "limited") && waiting()) findMyContacts(userId);
}
