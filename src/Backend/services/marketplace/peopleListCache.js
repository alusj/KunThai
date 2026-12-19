// Keeps UrMall's "From people" items and "Services near you" providers
// between visits, like Browse keeps the shop products (browseCatalogCache.js).
// Without it both lists were fetched again on every visit to UrMall and
// appeared a moment after the products, so they looked as if they reloaded.
//
// Two layers: a Map that survives switching screens, and a small saved copy on
// the phone for the first visit after the app restarts. The screen always
// checks for a newer list in the background; the copy only draws the first
// frame. Inline data:/blob: pictures are never saved.

import { haversineKm } from "../../utils/distance.js";

const STORAGE_KEY = "kunthai.urmall.peopleLists.v1";
const MAX_SAVED_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SAVED_LISTS = 6;
const MAX_SAVED_ROWS = 24;
// A list of services is for the place it was fetched; further away than this
// it is not shown, the screen waits for the new one.
export const SERVICES_NEAR_KM = 5;

const memory = new Map();

export function peopleListKey(kind, market = "", ...parts) {
  return [kind, String(market || "").toUpperCase(), ...parts.map((part) => String(part ?? ""))].join("|");
}

function stripInline(_key, value) {
  return typeof value === "string" && /^(data|blob):/i.test(value) ? "" : value;
}

function placeOf(place) {
  const latitude = Number(place?.latitude);
  const longitude = Number(place?.longitude);
  return Number.isFinite(latitude) && Number.isFinite(longitude) ? { latitude, longitude } : null;
}

function isNear(entry, place) {
  if (!place) return true;
  if (!entry.place) return false;
  const km = haversineKm(entry.place, place);
  return km != null && km <= SERVICES_NEAR_KM;
}

function readSaved(storage) {
  try {
    const raw = JSON.parse(storage?.getItem(STORAGE_KEY) || "null");
    return raw?.lists && typeof raw.lists === "object" ? raw.lists : {};
  } catch {
    return {};
  }
}

// The kept list for `key` ({ rows, at }), or null. With `place`, only a list
// fetched within SERVICES_NEAR_KM of it.
export function recallPeopleList(key, { place = null, storage = globalThis.localStorage, now = Date.now() } = {}) {
  const near = placeOf(place);
  const kept = memory.get(key);
  if (kept && isNear(kept, near)) return { rows: kept.rows, at: kept.at };

  const saved = readSaved(storage)[key];
  if (!saved || !Array.isArray(saved.rows) || now - Number(saved.at || 0) > MAX_SAVED_AGE_MS) return null;
  const entry = { rows: saved.rows, at: Number(saved.at || 0), place: placeOf(saved.place) };
  if (!isNear(entry, near)) return null;
  memory.set(key, entry);
  return { rows: entry.rows, at: entry.at };
}

export function keepPeopleList(key, rows, { place = null, storage = globalThis.localStorage, now = Date.now() } = {}) {
  if (!Array.isArray(rows)) return;
  const entry = { rows, at: now, place: placeOf(place) };
  memory.set(key, entry);
  if (!storage) return;
  try {
    const lists = readSaved(storage);
    lists[key] = JSON.parse(JSON.stringify({ ...entry, rows: rows.slice(0, MAX_SAVED_ROWS) }, stripInline));
    const bounded = Object.fromEntries(
      Object.entries(lists)
        .filter(([, list]) => now - Number(list?.at || 0) <= MAX_SAVED_AGE_MS)
        .sort(([, left], [, right]) => Number(right.at || 0) - Number(left.at || 0))
        .slice(0, MAX_SAVED_LISTS),
    );
    storage.setItem(STORAGE_KEY, JSON.stringify({ lists: bounded }));
  } catch {
    // Storage full or unavailable: the in-memory copy still applies.
  }
}

// For tests: forget the in-memory copies.
export function forgetPeopleLists() {
  memory.clear();
}
