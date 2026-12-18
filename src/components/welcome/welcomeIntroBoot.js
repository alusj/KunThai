// The welcome screen's opening (WelcomeIntro in WelcomeSlides.jsx) without
// waiting for the app. On a first visit the start page draws it at once
// (welcomeBoot.js, loaded from index.html), long before the app's main code
// has loaded, so a new user goes straight from the phone's launch screen into
// the welcome screen. When the app arrives, WelcomeIntro takes over that same
// element where it is, mid-animation, instead of drawing it again.
// One builder (introMarkup) draws it for both, so the two are always the same.

import { introLinePieces } from "./welcomeIntroPieces.js";

const BOOT_KEY = "__ktBootIntro";
// Same pages main.jsx keeps the app's start-up work off: there the welcome
// screen never opens.
const NO_WELCOME_PATH = /^\/(admin|policy-center|privacy|terms|support|track)(\/|$)/;
// Same as i18n/index.js.
const LOCALE_OVERRIDE_KEY = "kunthai.locale";
const RTL_LOCALES = new Set(["ar", "ur"]);
// The intro's own fade (WelcomeIntro.css .kt-intro).
const FADE_MS = 620;
// Longest wait for the phone to say its launch screen is leaving: the
// opening then plays anyway.
const PLAY_AT_MOST_MS = 4000;
// From the opening starting to every move of it having ended (the
// "anywhere in the world" line settles at 7.2 s, WelcomeSlides.jsx). The app
// is needed only once the slides come in, at 10.2 s.
const LOAD_APP_AFTER_OPENING_MS = 7300;
// The language the app will pick (i18n/index.js): the one chosen in Settings,
// otherwise the phone's, otherwise English. `supported` is the app's list.
export function pickIntroLocale(supported, { storage, navigator: nav } = {}) {
  const known = new Set(supported);
  try {
    const chosen = storage?.getItem(LOCALE_OVERRIDE_KEY) || "";
    if (known.has(chosen)) return chosen;
  } catch {
    // Storage blocked: the phone's language.
  }
  const candidates = nav ? [...(nav.languages || []), nav.language] : [];
  for (const candidate of candidates) {
    const base = String(candidate || "").toLowerCase().split("-")[0];
    if (known.has(base)) return base;
  }
  return "en";
}

// The arc is about 330 units long; long greetings (e.g. Russian) shrink so
// the whole line still fits on it.
export function introWelcomeSize(line) {
  return Math.min(42, Math.floor(330 / (Math.max(1, Array.from(String(line || "")).length) * 0.56)));
}

// "Goes with you anywhere in the world" stays on one line: its width in em
// at the size it is drawn, so the CSS can shrink the type to fit any phone.
// Chinese and Japanese characters are a full em wide, other scripts about
// half; each letter also carries the line's 0.04em spacing.
const WIDE_CHAR = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/u;

function graphemes(line) {
  const text = String(line || "");
  const Segmenter = globalThis.Intl?.Segmenter;
  if (Segmenter) return Array.from(new Segmenter(undefined, { granularity: "grapheme" }).segment(text), (part) => part.segment);
  return Array.from(text);
}

export function introGlobalEm(line) {
  const width = graphemes(line).reduce((sum, char) => sum + (WIDE_CHAR.test(char) ? 1 : 0.52) + 0.04, 0);
  return Math.max(1, Math.round(width * 100) / 100);
}

// The guess above is only the first paint: letters are wider in some scripts
// (Cyrillic, Bengali) and on some phones' fonts. Once drawn, the line is
// measured as it ends (letters at their final spacing) in the phone's own
// fonts, and its true width in em replaces the guess.
export function fitIntroGlobal(root) {
  const row = root?.querySelector?.(".kt-intro__global");
  const text = row?.querySelector(".kt-intro__global-text");
  if (!text) return;
  const probe = text.cloneNode(true);
  probe.style.cssText = "position:absolute;left:0;top:0;visibility:hidden;white-space:nowrap;letter-spacing:0.04em;font-size:100px;animation:none;";
  row.appendChild(probe);
  const width = probe.getBoundingClientRect().width;
  probe.remove();
  if (width > 0) row.style.setProperty("--kt-intro-global-em", String(Math.ceil(width * 1.02) / 100));
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char]);
}

// "Get assisted with AI", one piece per letter (word, for joined scripts),
// each with its own arrival time.
function aiPiecesMarkup(line, random) {
  return introLinePieces(line, random).map((piece) => (piece.space
    ? `<span class="kt-intro__ai-space">${escapeHtml(piece.text)}</span>`
    : `<span class="kt-intro__ai-piece" style="transition-delay: ${piece.delay}ms;">${escapeHtml(piece.text)}</span>`)).join("");
}

export function introMarkup({ locale, welcomeLine, aiLine, globalLine, random = Math.random }) {
  const lang = escapeHtml(locale);
  return [
    '<div class="kt-intro__glow"></div>',
    '<div class="kt-intro__center">',
    // "Welcome to" follows the shape of the logo's outline: flat across the
    // top, rounding down at the ends, above the furthest reach of the ripples.
    `<svg class="kt-intro__welcome" viewBox="0 0 300 92" lang="${lang}" style="--kt-intro-welcome-size: ${introWelcomeSize(welcomeLine)}px;">`,
    '<defs><path id="kt-intro-welcome-arc" d="M 4 92 C 6 50 52 30 118 28 L 182 28 C 248 30 294 50 296 92"></path></defs>',
    `<text><textPath href="#kt-intro-welcome-arc" startOffset="50%" text-anchor="middle">${escapeHtml(welcomeLine)}</textPath></text>`,
    "</svg>",
    // The name sits right under "Welcome to", above the logo.
    '<div class="kt-intro__word">KunThai</div>',
    '<div class="kt-intro__mark">',
    '<span class="kt-intro__ring"></span>',
    '<span class="kt-intro__ring kt-intro__ring--late"></span>',
    '<div class="kt-intro__logo"><span class="kt-intro__sheen"></span></div>',
    "</div>",
    '<div class="kt-intro__tagline">',
    // One word at a time: Explore rises into place, UrMall comes in from the
    // right, UrRide drops down from above.
    '<span class="kt-intro__tag kt-intro__tag--up">Explore</span>',
    '<i class="kt-intro__dot kt-intro__dot--first"></i>',
    '<span class="kt-intro__tag kt-intro__tag--left">UrMall</span>',
    '<i class="kt-intro__dot kt-intro__dot--second"></i>',
    '<span class="kt-intro__tag kt-intro__tag--down">UrRide</span>',
    "</div>",
    `<div class="kt-intro__ai" lang="${lang}" aria-label="${escapeHtml(aiLine)}">${aiPiecesMarkup(aiLine, random)}</div>`,
    `<div class="kt-intro__global" lang="${lang}" style="--kt-intro-global-em: ${introGlobalEm(globalLine)};"><span class="kt-intro__globe"></span><span class="kt-intro__global-text">${escapeHtml(globalLine)}</span></div>`,
    "</div>",
    '<div class="kt-intro__credit" lang="en" translate="no">FROM KAFT</div>',
  ].join("");
}

// Settles the style of the opening and everything in it now, so the next
// change is seen as a change (and transitions run). Reading a size makes
// WebKit lay the whole page out; reading one style settled only that element.
function settleStyle(win, element) {
  win.getComputedStyle?.(element)?.opacity;
  void element.offsetWidth;
}

// The opening plays from its start once it is in view (see startBootIntro).
// Reading its style first makes sure the start was laid out, so every
// transition runs even if no frame has been drawn yet.
export function playBootIntro(win, boot) {
  if (!boot || boot.playing) return;
  boot.playing = true;
  // Still drawn as it ends (the first-time warm-up under the launch screen):
  // back to its start without moving, so it plays in full.
  if (boot.el.classList.contains("kt-intro--still")) {
    boot.el.classList.remove("is-in");
    boot.el.classList.add("is-start");
    settleStyle(win, boot.el);
    boot.el.classList.remove("kt-intro--still");
  }
  settleStyle(win, boot.el);
  boot.startedAt = win.performance.now();
  setPhase(boot, "in");
  boot.markShown?.();
}

function setPhase(boot, phase) {
  boot.el.classList.remove("is-start", "is-in", "is-out", "kt-intro--still");
  boot.el.classList.add(`is-${phase}`);
}

// iPhone: the strip behind the status bar is outside the page (StatusBar
// overlaysWebView false) and black. While the opening is up it takes the
// opening's own colour at the top of the screen, then goes back to black.
const INTRO_STATUS_STRIP = "#031C17";
const APP_STATUS_STRIP = "#000000";

export function setIntroStatusStrip(win, on) {
  const cap = win?.Capacitor;
  if (cap?.getPlatform?.() !== "ios") return;
  Promise.resolve(cap.nativePromise?.("StatusBar", "setBackgroundColor", { color: on ? INTRO_STATUS_STRIP : APP_STATUS_STRIP }))
    .catch(() => {});
}

function removeBoot(win, boot) {
  setIntroStatusStrip(win, false);
  boot.host.remove();
  boot.style?.remove();
  if (win[BOOT_KEY] === boot) win[BOOT_KEY] = null;
}

// The welcome content is ready before the app or its styles are requested.
export function startBootIntro(win, { css, strings }) {
  const doc = win.document;
  const root = doc.documentElement;
  if (win[BOOT_KEY] || NO_WELCOME_PATH.test(win.location.pathname)) return null;

  let storage = null;
  try {
    storage = win.localStorage;
  } catch {
    storage = null;
  }
  const locale = pickIntroLocale(Object.keys(strings), { storage, navigator: win.navigator });
  const text = strings[locale] || strings.en;
  // What the app sets for this language (i18n/index.js), so nothing turns
  // round when it does.
  root.lang = locale;
  root.dir = RTL_LOCALES.has(locale) ? "rtl" : "ltr";

  const style = doc.createElement("style");
  style.textContent = css;
  doc.head.appendChild(style);
  const host = doc.createElement("div");
  host.className = "kt-intro-boot";
  const markup = introMarkup({
    locale,
    welcomeLine: text.introWelcome,
    aiLine: text.introAi,
    globalLine: text.introGlobal,
  });
  // On a phone the launch screen still covers the page: the opening is
  // first drawn once as it ends, then set back to its start, so the GPU has
  // done its first-time work on the glows and shadows (up to a second on a
  // Galaxy A06 after an install) before anyone sees it move.
  const native = !!win.Capacitor?.isNativePlatform?.();
  const phase = native ? "is-in kt-intro--still" : "is-start";
  host.innerHTML = `<div class="kt-intro ${phase}" lang="${escapeHtml(locale)}">${markup}</div>`;
  doc.body.appendChild(host);
  fitIntroGlobal(host);

  const boot = { el: host.firstChild, host, style, locale, startedAt: win.performance.now(), holders: 0 };
  win[BOOT_KEY] = boot;
  setIntroStatusStrip(win, true);
  // The opening plays once it is in view: in a browser after its first
  // frame; on a phone when the launch screen over it leaves. A slow start
  // draws it long before that, and it waits there at its start.
  boot.shown = new Promise((resolve) => { boot.markShown = resolve; });
  let notified = false;
  function notifyNative() {
    const cap = win.Capacitor;
    if (notified) return;
    notified = true;
    if (!native) {
      playBootIntro(win, boot);
      return;
    }
    // Both phones answer once their launch screen is leaving. Older native
    // versions also release on app ready.
    Promise.resolve(cap.nativePromise?.("KunThaiLaunch", "welcomeShown", {}))
      .catch(() => {})
      .then(() => playBootIntro(win, boot));
  }

  // The app's code loads once the opening has finished moving. Reading it
  // holds the page up for a second or more on a slow phone, and the
  // opening's later moves wait for the page: on an iPhone they then jump
  // straight to their end, on Android the letters stutter. The phone's own
  // launch screen checks can start the opening too (window.__ktBootIntro.play).
  boot.play = () => playBootIntro(win, boot);
  const stillMotion = win.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
  boot.loadApp = new Promise((resolve) => {
    win.setTimeout(boot.play, PLAY_AT_MOST_MS);
    boot.shown.then(() => win.setTimeout(resolve, stillMotion ? 0 : LOAD_APP_AFTER_OPENING_MS));
  });
  // Goes on once a frame has been drawn. Android can hold frames back until
  // its launch window is dismissed, so there it also goes on after a moment.
  // iOS goes on only from a drawn frame: its launch cover leaves at once.
  const android = win.Capacitor?.getPlatform?.() === "android";
  function afterFrame(next) {
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      win.clearTimeout(deadline);
      next();
    };
    const deadline = win.setTimeout(() => { if (android) go(); }, 150);
    win.requestAnimationFrame(() => win.requestAnimationFrame(go));
  }
  if (native) {
    afterFrame(() => {
      // Back to its start, without moving there (unless it already plays).
      if (!boot.playing && boot.host.isConnected) {
        boot.el.classList.remove("is-in");
        boot.el.classList.add("is-start");
        settleStyle(win, boot.el);
        boot.el.classList.remove("kt-intro--still");
        settleStyle(win, boot.el);
      }
      afterFrame(notifyNative);
    });
  } else {
    afterFrame(notifyNative);
  }
  return boot;
}

// WelcomeIntro taking over the start page's copy. Only one in the app's
// language; otherwise the app draws its own.
export function claimBootIntro(win, locale) {
  const boot = win?.[BOOT_KEY];
  if (!boot || !boot.host.isConnected) return null;
  if (boot.locale !== locale) {
    removeBoot(win, boot);
    return null;
  }
  return boot;
}

export function holdBootIntro(boot) {
  boot.holders += 1;
}

// WelcomeIntro has gone. Checked a moment later, so a remount (React's
// development double mount) keeps it.
export function letGoBootIntro(win, boot) {
  boot.holders -= 1;
  win.setTimeout(() => {
    if (boot.holders <= 0 && boot.host.isConnected) removeBoot(win, boot);
  }, 0);
}

// The end of the intro: it fades and zooms away as the slides come in.
export function leaveBootIntro(boot) {
  setPhase(boot, "out");
}

export function removeBootIntro(win, boot) {
  if (boot.host.isConnected) removeBoot(win, boot);
}

// The welcome screen is not opening after all (or the app could not start):
// the start page's copy fades away so it never covers the app.
export function releaseBootIntro(win) {
  const boot = win?.[BOOT_KEY];
  if (!boot || boot.holders > 0) return;
  win[BOOT_KEY] = null;
  setPhase(boot, "out");
  setIntroStatusStrip(win, false);
  win.setTimeout(() => {
    boot.host.remove();
    boot.style?.remove();
  }, FADE_MS);
}
