import { useSyncExternalStore } from "react";

import { LOCALE_OPTIONS, TRANSLATIONS, loadLocaleBundle } from "./loadedTranslations";

// KunThai i18n. The app follows the device language automatically; a user can
// override it from Settings. Brand vocabulary (KunThai, Explore, UrFeed, Swip,
// UrMall, UrRide, Spaces, KAI, KunThai ID, Visibility Credits) is never translated.
//
// Arabic and Urdu use right-to-left document direction.

const LOCALE_OVERRIDE_KEY = "kunthai.locale";
// A locale is selectable / auto-detectable only when it appears in
// LOCALE_OPTIONS, i.e. its bundle is complete. Partial stub bundles still live
// in TRANSLATIONS (so t() can fall back into them once promoted) but must not
// be reachable via the picker or device detection, or users would see a
// half-English interface.
const SUPPORTED = new Set(LOCALE_OPTIONS.map((option) => option.code));
// Locales whose script reads right-to-left. Adding one here flips the whole
// interface direction (document + <html dir>) when that locale is active.
const RTL_LOCALES = new Set(["ar", "ur"]);

export function isRtlLocale(locale) {
  return RTL_LOCALES.has(locale);
}

function readOverride() {
  try {
    const value = localStorage.getItem(LOCALE_OVERRIDE_KEY) || "";
    return SUPPORTED.has(value) ? value : "";
  } catch {
    return "";
  }
}

export function detectDeviceLocale() {
  const candidates = typeof navigator !== "undefined"
    ? [...(navigator.languages || []), navigator.language]
    : [];

  for (const candidate of candidates) {
    const base = String(candidate || "").toLowerCase().split("-")[0];
    if (SUPPORTED.has(base)) return base;
  }

  return "en";
}

let activeLocale = readOverride() || detectDeviceLocale();
const listeners = new Set();
let localeRequest = 0;

function applyDocumentLocale() {
  if (typeof document !== "undefined") {
    document.documentElement.lang = activeLocale;
    document.documentElement.dir = RTL_LOCALES.has(activeLocale) ? "rtl" : "ltr";
  }
}

export function getDir() {
  return RTL_LOCALES.has(activeLocale) ? "rtl" : "ltr";
}

applyDocumentLocale();

export function getLocale() {
  return activeLocale;
}

export function getLocaleOverride() {
  return readOverride();
}

export function setLocaleOverride(code) {
  try {
    if (code && SUPPORTED.has(code)) {
      localStorage.setItem(LOCALE_OVERRIDE_KEY, code);
    } else {
      localStorage.removeItem(LOCALE_OVERRIDE_KEY);
    }
  } catch {
    // Private-mode storage failures fall back to device language.
  }

  const next = readOverride() || detectDeviceLocale();
  const request = ++localeRequest;
  const apply = () => {
    // Only the latest choice, should an earlier one still be loading.
    if (request !== localeRequest) return;
    activeLocale = next;
    applyDocumentLocale();
    listeners.forEach((listener) => listener());
  };
  // A language the app has not loaded yet (loadedTranslations.js) switches
  // once its words are here, so the screen never shows English meanwhile.
  // Should it fail to load, the app stays in its current language.
  if (TRANSLATIONS[next]) {
    apply();
    return Promise.resolve();
  }
  return loadLocaleBundle(next).then(apply, () => {});
}

function lookup(locale, key) {
  let node = TRANSLATIONS[locale];
  for (const part of key.split(".")) {
    node = node?.[part];
    if (node === undefined) return undefined;
  }
  return typeof node === "string" ? node : undefined;
}

export function t(key, vars = null) {
  let text = lookup(activeLocale, key) ?? lookup("en", key) ?? key;

  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      text = text.replaceAll(`{${name}}`, String(value));
    }
  }

  return text;
}

const UI_KEYS_BY_SOURCE = new Map();
function indexDisplayText(node, prefix = "") {
  for (const [name, value] of Object.entries(node || {})) {
    const key = prefix ? `${prefix}.${name}` : name;
    if (typeof value === "string") {
      const keys = UI_KEYS_BY_SOURCE.get(value) || [];
      keys.push(key);
      UI_KEYS_BY_SOURCE.set(value, keys);
    } else if (value && typeof value === "object") {
      indexDisplayText(value, key);
    }
  }
}
indexDisplayText(TRANSLATIONS.en);

const DISPLAY_TEMPLATES = [...UI_KEYS_BY_SOURCE].flatMap(([source, keys]) => {
  const names = [...source.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((match) => match[1]);
  const parts = source.split(/\{[A-Za-z0-9_]+\}/g);
  const literalLength = parts.join("").replace(/[^A-Za-z]/g, "").length;
  // Short, generic fragments must never match arbitrary user content.
  if (!names.length || (literalLength < 8 && !/^\{\w+\} per (hour|km)$/.test(source))) return [];
  const pattern = parts.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("([\\s\\S]+?)");
  return [{ keys, names, literalLength, pattern: new RegExp(`^${pattern}$`) }];
}).sort((a, b) => b.literalLength - a.literalLength);

function displayKey(keys) {
  return keys.find((key) => lookup(activeLocale, key) !== undefined) || keys[0];
}

// Translate English source text held in module-level configuration objects.
// The lookup happens at render time so changing locale updates immediately.
export function uiText(source, vars = null) {
  if (typeof source !== "string") return source;
  const keys = UI_KEYS_BY_SOURCE.get(source);
  if (keys) return t(displayKey(keys), vars);
  if (activeLocale === "en") return source;
  const optionalDocument = /^(.*) \(if available\)$/.exec(source);
  if (optionalDocument) return `${uiText(optionalDocument[1])} (${uiText("if available")})`;
  // Shared services retain canonical English messages. Resolve their displayed
  // templates here, preserving interpolated names, IDs and amounts verbatim.
  for (const template of DISPLAY_TEMPLATES) {
    const match = template.pattern.exec(source);
    if (!match) continue;
    const values = Object.fromEntries(template.names.map((name, index) => [name, match[index + 1]]));
    return t(displayKey(template.keys), values);
  }
  return source;
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Runs after the app's language changes (e.g. to hand native code its words).
export function onLocaleChange(listener) {
  return subscribe(listener);
}

export function useI18n() {
  const locale = useSyncExternalStore(subscribe, getLocale, () => "en");
  return {
    locale,
    t,
    setLocaleOverride,
    localeOptions: LOCALE_OPTIONS,
    override: getLocaleOverride(),
    dir: getDir(),
    isRtl: isRtlLocale(locale),
  };
}

export { LOCALE_OPTIONS };
