// Production build only (vite.config.js): the app's words, one file per
// language, instead of every language inside the app's main code. All of
// them together made that file about 13 MB, which a phone has to read and
// compile before KunThai can start (a Galaxy A06's screen stood still for
// about a second while it did).
//
// The translations are still written as before (src/i18n/translations.js and
// the files it grafts in). At build time they are put together once, exactly
// as the app does, and src/i18n/loadedTranslations.js is replaced by a module
// holding English (the fallback for every missing word), which loads the
// language the app starts in before anything that shows words runs. Any
// other language loads the first time it is chosen. Development and the
// unit tests use the real loadedTranslations.js: every language at once.

import { resolve } from "node:path";

export const LOADED_TRANSLATIONS_FILE = "src/i18n/loadedTranslations.js";
const TRANSLATIONS_FILE = "src/i18n/translations.js";
const LOCALE_PREFIX = "virtual:kunthai-locale/";
// Same key as src/i18n/index.js.
const LOCALE_OVERRIDE_KEY = "kunthai.locale";

// TRANSLATIONS and LOCALE_OPTIONS, put together by running translations.js.
export async function readTranslations(root) {
  const { build } = await import("esbuild");
  const bundle = await build({
    entryPoints: [resolve(root, TRANSLATIONS_FILE)],
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    logLevel: "silent",
  });
  const module = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);
  return { translations: module.TRANSLATIONS, localeOptions: module.LOCALE_OPTIONS };
}

// JSON.parse of one string: much quicker for a phone to read than the same
// words as a JavaScript object.
function jsonValue(value) {
  return `JSON.parse(${JSON.stringify(JSON.stringify(value))})`;
}

export function localeModuleId(code) {
  return `${LOCALE_PREFIX}${code}`;
}

// What the build puts in place of loadedTranslations.js. `importOf` writes
// the import of one language's file (tests point it elsewhere).
export function loadedTranslationsModule({ translations, localeOptions }, importOf = (code) => `import(${JSON.stringify(localeModuleId(code))})`) {
  const others = Object.keys(translations).filter((code) => code !== "en");
  return `// Built by scripts/splitTranslations.mjs in place of src/i18n/loadedTranslations.js.
export const LOCALE_OPTIONS = ${jsonValue(localeOptions)};
export const TRANSLATIONS = { en: ${jsonValue(translations.en)} };
const LOADERS = {
${others.map((code) => `  ${JSON.stringify(code)}: () => ${importOf(code)},`).join("\n")}
};

export function loadLocaleBundle(code) {
  if (TRANSLATIONS[code] || !LOADERS[code]) return Promise.resolve();
  return LOADERS[code]().then((module) => {
    TRANSLATIONS[code] = module.default;
  });
}

// The language the app starts in: the same choice as src/i18n/index.js (the
// one chosen in Settings, otherwise the phone's, otherwise English).
function startLocale() {
  const supported = new Set(LOCALE_OPTIONS.map((option) => option.code));
  try {
    const chosen = localStorage.getItem(${JSON.stringify(LOCALE_OVERRIDE_KEY)}) || "";
    if (supported.has(chosen)) return chosen;
  } catch {
    // Storage blocked: the phone's language.
  }
  const candidates = typeof navigator !== "undefined" ? [...(navigator.languages || []), navigator.language] : [];
  for (const candidate of candidates) {
    const base = String(candidate || "").toLowerCase().split("-")[0];
    if (supported.has(base)) return base;
  }
  return "en";
}

// Here before anything that shows words runs, so the first screen is
// already in the right language. Should it fail, the app shows English.
try {
  await loadLocaleBundle(startLocale());
} catch {
  // English.
}
`;
}

export function localeModule(bundle) {
  return `export default ${jsonValue(bundle)};\n`;
}

export function splitTranslations() {
  let root = process.cwd();
  let data = null;
  return {
    name: "kunthai-split-translations",
    apply: "build",
    enforce: "pre",
    configResolved(config) {
      root = config.root;
    },
    async buildStart() {
      data = await readTranslations(root);
    },
    resolveId(id) {
      return id.startsWith(LOCALE_PREFIX) ? `\0${id}` : null;
    },
    load(id) {
      if (id.split("?")[0] === resolve(root, LOADED_TRANSLATIONS_FILE)) return loadedTranslationsModule(data);
      if (id.startsWith(`\0${LOCALE_PREFIX}`)) {
        const bundle = data.translations[id.slice(LOCALE_PREFIX.length + 1)];
        return bundle ? localeModule(bundle) : null;
      }
      return null;
    },
  };
}
