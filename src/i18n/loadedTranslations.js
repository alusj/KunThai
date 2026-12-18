// The words the app has to hand, by language. Here every language at once
// (development and the unit tests). The production build puts a module of
// its own in this file's place (scripts/splitTranslations.mjs): English comes
// with the app's main code, the language the app starts in loads before
// anything that shows words runs, and any other language loads the first
// time it is chosen. All of them together made the main code about 13 MB.
import { LOCALE_OPTIONS, TRANSLATIONS } from "./translations";

export { LOCALE_OPTIONS, TRANSLATIONS };

// Every language is already here.
export function loadLocaleBundle() {
  return Promise.resolve();
}
