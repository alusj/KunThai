import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

import { loadedTranslationsModule, localeModule, readTranslations } from "../../scripts/splitTranslations.mjs";

// The production build's words, one file per language (scripts/splitTranslations.mjs).
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const data = await readTranslations(ROOT);
const asModule = (code) => `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
let loads = 0;

// Each language's file, as a module of its own.
const localeUrls = new Map();
globalThis.__ktLocaleModule = (code) => {
  if (!localeUrls.has(code)) localeUrls.set(code, asModule(localeModule(data.translations[code])));
  return localeUrls.get(code);
};
const appSource = loadedTranslationsModule(data, (code) => `import(globalThis.__ktLocaleModule(${JSON.stringify(code)}))`);

// The module the build puts in place of loadedTranslations.js, run with a
// given phone and Settings choice.
async function startApp({ chosen = null, languages = [] } = {}) {
  const source = appSource;
  globalThis.localStorage = { getItem: (key) => (key === "kunthai.locale" ? chosen : null) };
  Object.defineProperty(globalThis, "navigator", { value: { languages, language: languages[0] }, configurable: true, writable: true });
  loads += 1;
  try {
    return await import(asModule(`${source}\n// run ${loads}`));
  } finally {
    delete globalThis.localStorage;
  }
}

// src/i18n/index.js's own choice of language, run on its own (as runtime.test.js does).
function appLocale({ chosen = null, languages = [] } = {}) {
  const source = readFileSync(new URL("./index.js", import.meta.url), "utf8")
    .replace(/^import .*;\r?\n/gm, "")
    .replace(/^export \{.*\};\r?\n/gm, "")
    .replace(/^export /gm, "");
  return runInNewContext(`${source}\ngetLocale()`, {
    TRANSLATIONS: {},
    LOCALE_OPTIONS: data.localeOptions,
    localStorage: { getItem: (key) => (key === "kunthai.locale" ? chosen : null) },
    navigator: { languages, language: languages[0] },
    document: { documentElement: {} },
  });
}

test("every language comes through the split word for word", async () => {
  for (const [code, bundle] of Object.entries(data.translations)) {
    const { default: split } = await import(globalThis.__ktLocaleModule(code));
    assert.deepEqual(split, bundle, code);
  }
});

test("the app starts with English and its own language already loaded, the one i18n picks", async () => {
  const cases = [
    { languages: ["fr-FR", "en-US"] },
    { languages: ["ar-SA"] },
    { chosen: "ja", languages: ["fr-FR"] },
    { chosen: "xx", languages: ["de-DE"] },
    { languages: ["sw-KE", "pt-BR"] },
    { languages: ["en-GB"] },
    { languages: ["nl-NL"] },
  ];
  for (const phone of cases) {
    const locale = appLocale(phone);
    const app = await startApp(phone);
    const loaded = Object.keys(app.TRANSLATIONS).sort();
    assert.deepEqual(loaded, [...new Set(["en", locale])].sort(), JSON.stringify(phone));
    assert.deepEqual(app.TRANSLATIONS[locale], data.translations[locale]);
    assert.deepEqual(app.LOCALE_OPTIONS, data.localeOptions);
  }
});

test("any other language loads the first time it is chosen", async () => {
  const app = await startApp({ languages: ["en-US"] });
  assert.equal(app.TRANSLATIONS.de, undefined);
  await app.loadLocaleBundle("de");
  assert.deepEqual(app.TRANSLATIONS.de, data.translations.de);
  await app.loadLocaleBundle("not-a-language");
  assert.equal(app.TRANSLATIONS["not-a-language"], undefined);
});

// src/i18n/index.js where some languages have not loaded yet.
function runtimeWithLoading() {
  const storage = new Map();
  const waiting = [];
  const TRANSLATIONS = { en: { common: { save: "Save" } }, fr: { common: { save: "Enregistrer" } } };
  const later = { de: { common: { save: "Speichern" } }, ar: { common: { save: "حفظ" } } };
  const source = readFileSync(new URL("./index.js", import.meta.url), "utf8")
    .replace(/^import .*;\r?\n/gm, "")
    .replace(/^export \{.*\};\r?\n/gm, "")
    .replace(/^export /gm, "");
  const api = runInNewContext(`${source}\n({ t, setLocaleOverride, getLocale, getDir, subscribe })`, {
    TRANSLATIONS,
    LOCALE_OPTIONS: ["en", "fr", "de", "ar"].map((code) => ({ code })),
    loadLocaleBundle: (code) => new Promise((resolve) => {
      waiting.push(() => {
        TRANSLATIONS[code] = later[code];
        resolve();
      });
    }),
    localStorage: { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: (key) => storage.delete(key) },
    navigator: { languages: ["en"] },
    document: { documentElement: {} },
  });
  return { api, waiting };
}

test("a language not loaded yet switches once its words are here; the latest choice wins", async () => {
  const { api, waiting } = runtimeWithLoading();
  let changes = 0;
  api.subscribe(() => {
    changes += 1;
  });
  const switching = api.setLocaleOverride("de");
  assert.equal(api.getLocale(), "en", "no English-meanwhile flash: stays as it is while loading");
  assert.equal(changes, 0);
  waiting.shift()();
  await switching;
  assert.equal(api.getLocale(), "de");
  assert.equal(api.t("common.save"), "Speichern");
  assert.equal(changes, 1);

  // Arabic chosen, then French (already here) before Arabic has loaded.
  const arabic = api.setLocaleOverride("ar");
  api.setLocaleOverride("fr");
  assert.equal(api.getLocale(), "fr");
  waiting.shift()();
  await arabic;
  assert.equal(api.getLocale(), "fr", "the earlier choice does not take over once it loads");
  assert.equal(api.getDir(), "ltr");
  assert.equal(changes, 2);
});
