// Vite embeds this entry in index.html. Keep React and network clients out of
// this path so the first welcome can paint from the document alone.
import css from "./WelcomeIntro.css?inline";
/* global __KT_WELCOME_WORDS__ */
import { shouldShowWelcome } from "../../Backend/services/welcomeSlidesService.js";
import { startBootIntro } from "./welcomeIntroBoot.js";

try {
  // iOS owns the splash. A replacement WebKit page should paint the app
  // directly, without flashing the HTML logo while React starts.
  if (window.Capacitor?.getPlatform?.() === "ios") document.querySelector(".kt-launch")?.remove();
  if (shouldShowWelcome({ storage: window.localStorage, location: window.location })) {
    startBootIntro(window, { css, strings: __KT_WELCOME_WORDS__ });
  }
} catch {
  // Storage can be unavailable. Leave startup to the app.
}
