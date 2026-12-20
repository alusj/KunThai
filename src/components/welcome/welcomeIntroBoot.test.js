import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { buildSync } from "esbuild";

// The welcome opening the start page draws before the app (welcomeIntroBoot.js).
const boot = await import("./welcomeIntroBoot.js");
const { WELCOME_SLIDES } = await import("../../i18n/welcomeSlides.js");

test("only iOS leaves the launch logo to the native app on a page reload", () => {
  const { outputFiles } = buildSync({
    entryPoints: [fileURLToPath(new URL("./welcomeBoot.js", import.meta.url))],
    bundle: true,
    loader: { ".css": "text" },
    write: false,
  });
  for (const platform of ["ios", "android", "web"]) {
    let logoVisible = true;
    const logo = { remove() { logoVisible = false; } };
    const document = { querySelector: (selector) => selector === ".kt-launch" ? logo : null };
    const window = { document, Capacitor: { getPlatform: () => platform }, localStorage: { getItem: () => "1" } };
    runInNewContext(outputFiles[0].text, { document, window });
    assert.equal(logoVisible, platform !== "ios", platform);
  }
});

// i18n/index.js's own language choice, run on its own (as runtime.test.js does).
function appLocale({ chosen = "", languages = [], language = "" } = {}) {
  const source = readFileSync(new URL("../../i18n/index.js", import.meta.url), "utf8")
    .replace(/^import .*;\r?\n/gm, "")
    .replace(/^export \{.*\};\r?\n/gm, "")
    .replace(/^export /gm, "");
  return runInNewContext(`${source}\ngetLocale()`, {
    TRANSLATIONS: {},
    LOCALE_OPTIONS: Object.keys(WELCOME_SLIDES).map((code) => ({ code })),
    localStorage: { getItem: (key) => (key === "kunthai.locale" ? chosen : null) },
    navigator: { languages, language },
    document: { documentElement: {} },
  });
}

test("the welcome words cover exactly the app's languages", () => {
  const source = readFileSync(new URL("../../i18n/translations.js", import.meta.url), "utf8");
  const options = source.slice(source.indexOf("export const LOCALE_OPTIONS"));
  const codes = [...options.slice(0, options.indexOf("];")).matchAll(/code: "([a-z-]+)"/g)].map((match) => match[1]);
  assert.deepEqual(Object.keys(WELCOME_SLIDES).sort(), codes.sort());
  for (const [code, words] of Object.entries(WELCOME_SLIDES)) {
    for (const key of ["introWelcome", "introAi", "introGlobal"]) assert.ok(words[key], `${code}.${key}`);
  }
});

test("the start page picks the same language the app will", () => {
  const supported = Object.keys(WELCOME_SLIDES);
  const cases = [
    {},
    { languages: ["fr-FR", "en"] },
    { languages: ["xx", "pt-BR"] },
    { language: "ar-EG" },
    { chosen: "de", languages: ["fr"] },
    { chosen: "zz", languages: ["ja-JP"] },
  ];
  for (const settings of cases) {
    const storage = { getItem: (key) => (key === "kunthai.locale" ? settings.chosen || null : null) };
    const navigator = { languages: settings.languages || [], language: settings.language || "" };
    assert.equal(boot.pickIntroLocale(supported, { storage, navigator }), appLocale(settings), JSON.stringify(settings));
  }
});

test("the opening has every welcome line in its original script, the AI line piece by piece", () => {
  const unescape = (text) => text.replace(/&lt;|&gt;|&quot;|&#39;|&amp;/g, (entity) => ({ "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&amp;": "&" })[entity]);
  for (const [locale, words] of Object.entries(WELCOME_SLIDES)) {
    const html = boot.introMarkup({ locale, welcomeLine: words.introWelcome, aiLine: words.introAi, globalLine: words.introGlobal });
    const ai = html.match(/<div class="kt-intro__ai"[^>]*>(.*?)<\/div>/)[1];
    assert.equal(unescape(ai.replace(/<[^>]+>/g, "")), words.introAi, locale);
    assert.match(ai, /kt-intro__ai-piece" style="transition-delay: \d+ms;"/);
    assert.match(html, />FROM KAFT</);
    assert.match(html, /kt-intro__tag--up">Explore<.*kt-intro__tag--left">UrMall<.*kt-intro__tag--down">UrRide</);
    assert.doesNotMatch(html, /<img/);
  }
  const html = boot.introMarkup({ locale: "en", welcomeLine: "<b>", aiLine: "<script>", globalLine: 'Goes "everywhere" & more' });
  assert.match(html, /&lt;b&gt;/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /Goes &quot;everywhere&quot; &amp; more/);
  assert.equal(boot.introWelcomeSize("Добро пожаловать в"), Math.floor(330 / (18 * 0.56)));
});

// Lets every waiting promise run.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

// Just enough of a page for the start-up flow. `coverLeaving`: what the
// phone's welcomeShown answers with (its launch cover leaving).
function fakePage({ path = "/", languages = ["en-GB"], native = true, coverLeaving = Promise.resolve() } = {}) {
  const frames = [];
  const timers = [];
  const calls = [];
  const element = (tag) => {
    const classes = new Set();
    return {
      tag,
      isConnected: false,
      classList: {
        add: (name) => classes.add(name),
        remove: (...names) => names.forEach((name) => classes.delete(name)),
        contains: (name) => classes.has(name),
      },
      get classes() {
        return [...classes].sort().join(" ");
      },
      remove() {
        this.isConnected = false;
      },
      set innerHTML(html) {
        const child = element("div");
        html.match(/^<div class="([^"]+)"/)[1].split(" ").forEach((name) => child.classList.add(name));
        this.firstChild = child;
      },
    };
  };
  const attach = (child) => {
    child.isConnected = true;
  };
  const win = {
    document: {
      documentElement: { lang: "en", dir: "ltr" },
      head: { appendChild: attach },
      body: { appendChild: attach },
      createElement: element,
    },
    location: { pathname: path },
    localStorage: { getItem: () => null },
    navigator: { languages, language: languages[0] },
    performance: { now: () => 1000 },
    requestAnimationFrame: (callback) => frames.push(callback),
    setTimeout(callback, ms) {
      const timer = { callback, ms };
      timers.push(timer);
      return timer;
    },
    clearTimeout(timer) {
      const index = timers.indexOf(timer);
      if (index !== -1) timers.splice(index, 1);
    },
    Capacitor: native
      ? { isNativePlatform: () => true, nativePromise: (...args) => { calls.push(args); return coverLeaving; } }
      : undefined,
  };
  const runFrames = () => {
    while (frames.length) frames.shift()();
  };
  const runTimers = () => {
    while (timers.length) timers.shift().callback();
  };
  // Only the timers set for this many milliseconds (and any they set).
  const runTimersOf = (ms) => {
    let next;
    while ((next = timers.find((timer) => timer.ms === ms))) {
      timers.splice(timers.indexOf(next), 1);
      next.callback();
    }
  };
  return { win, calls, runFrames, runTimers, runTimersOf, timers };
}

test("the opening is drawn at its start before the native handoff and the app never waits for it", async () => {
  const page = fakePage({ languages: ["ar-SA"], coverLeaving: new Promise(() => {}) });
  const started = boot.startBootIntro(page.win, { css: ".kt-intro{}", strings: WELCOME_SLIDES });
  assert.equal(started.el.classes, "is-in kt-intro kt-intro--still", "drawn once as it ends, under the launch screen");
  assert.equal(started.startedAt, 1000);
  assert.equal(page.win.document.documentElement.lang, "ar");
  assert.equal(page.win.document.documentElement.dir, "rtl");
  assert.deepEqual(page.calls, []);
  page.runFrames();
  assert.deepEqual(page.calls, [["KunThaiLaunch", "welcomeShown", {}]]);
  let loaded = false;
  started.loadApp.then(() => { loaded = true; });
  await settle();
  assert.equal(started.el.classes, "is-start kt-intro", "waits at its start under the launch screen");
  assert.equal(loaded, false, "the app's code waits for the opening to play");
  assert.deepEqual(page.timers.map((timer) => timer.ms), [4000], "but never long");
  page.runTimers();
  assert.equal(started.el.classes, "is-in kt-intro", "it plays anyway");
  await settle();
  assert.deepEqual(page.timers.map((timer) => timer.ms), [7300], "the app's code loads once the opening has moved");
  page.runTimers();
  await started.loadApp;
  assert.equal(boot.startBootIntro(page.win, { css: "", strings: WELCOME_SLIDES }), null, "only once");
});

test("a public route skips welcome, and a browser never calls the phone", async () => {
  for (const path of ["/privacy", "/support", "/track/0123456789abcdef"]) {
    assert.equal(boot.startBootIntro(fakePage({ path }).win, { css: "", strings: WELCOME_SLIDES }), null);
  }
  const web = fakePage({ native: false });
  const started = boot.startBootIntro(web.win, { css: "", strings: WELCOME_SLIDES });
  web.runFrames();
  assert.equal(started.el.classes, "is-in kt-intro", "plays after its first frame");
  await settle();
  web.runTimers();
  await started.loadApp;
  assert.deepEqual(web.calls, []);
});

test("a hidden iOS page keeps its launch cover until a frame is drawn, and colours the status bar strip", async () => {
  const page = fakePage();
  page.win.Capacitor.getPlatform = () => "ios";
  const launchCalls = () => page.calls.filter(([plugin]) => plugin === "KunThaiLaunch");
  const started = boot.startBootIntro(page.win, { css: "", strings: WELCOME_SLIDES });
  assert.deepEqual(page.calls, [["StatusBar", "setBackgroundColor", { color: "#031C17" }]]);
  page.runTimers();
  await settle();
  assert.deepEqual(launchCalls(), []);
  page.runFrames();
  await settle();
  assert.deepEqual(launchCalls(), [["KunThaiLaunch", "welcomeShown", {}]]);
  boot.removeBootIntro(page.win, started);
  assert.deepEqual(page.calls.at(-1), ["StatusBar", "setBackgroundColor", { color: "#000000" }]);
});

test("Android can release a native launch window that suppresses frames", async () => {
  const page = fakePage();
  page.win.Capacitor.getPlatform = () => "android";
  const started = boot.startBootIntro(page.win, { css: "", strings: WELCOME_SLIDES });
  assert.equal(started.el.classes, "is-in kt-intro kt-intro--still");
  page.runTimersOf(150);
  assert.equal(started.el.classes, "is-start kt-intro", "set back to its start even with no frame drawn");
  await settle();
  page.runFrames();
  assert.deepEqual(page.calls, [["KunThaiLaunch", "welcomeShown", {}]]);
});

test("the app takes the opening over, and it goes when the welcome screen goes", () => {
  const page = fakePage();
  const started = boot.startBootIntro(page.win, { css: "", strings: WELCOME_SLIDES });
  const claimed = boot.claimBootIntro(page.win, "en");
  assert.equal(claimed, started);
  boot.holdBootIntro(claimed);
  boot.releaseBootIntro(page.win);
  assert.ok(started.host.isConnected, "kept while the welcome screen holds it");

  // React's development double mount: let go and held again straight away.
  boot.letGoBootIntro(page.win, claimed);
  boot.holdBootIntro(claimed);
  page.runTimers();
  assert.ok(started.host.isConnected);

  boot.leaveBootIntro(claimed);
  assert.equal(started.el.classes, "is-out kt-intro");
  boot.removeBootIntro(page.win, claimed);
  assert.equal(started.host.isConnected, false);
  assert.equal(started.style.isConnected, false);
  assert.equal(boot.claimBootIntro(page.win, "en"), null);
});

test("an opening in another language than the app's is not taken over", () => {
  const page = fakePage({ languages: ["fr-FR"] });
  const started = boot.startBootIntro(page.win, { css: "", strings: WELCOME_SLIDES });
  assert.equal(boot.claimBootIntro(page.win, "en"), null);
  assert.equal(started.host.isConnected, false);
});

test("with no welcome screen to take it over, the opening fades away", () => {
  const page = fakePage();
  const started = boot.startBootIntro(page.win, { css: "", strings: WELCOME_SLIDES });
  boot.releaseBootIntro(page.win);
  assert.equal(started.el.classes, "is-out kt-intro");
  assert.ok(started.host.isConnected, "fades first");
  page.runTimers();
  assert.equal(started.host.isConnected, false);
});

test("the opening plays, and its hold counts, from when the phone's launch screen leaves", async () => {
  let leaveCover;
  const page = fakePage({ coverLeaving: new Promise((resolve) => { leaveCover = resolve; }) });
  let now = 1000;
  page.win.performance.now = () => now;
  const started = boot.startBootIntro(page.win, { css: "", strings: WELCOME_SLIDES });
  let shown = false;
  started.shown.then(() => { shown = true; });
  page.runFrames();
  now = 4000; // drawn under the logo for 3 seconds
  await settle();
  assert.equal(shown, false, "not in view while the launch screen is up");
  assert.equal(started.el.classes, "is-start kt-intro");
  leaveCover();
  await settle();
  assert.equal(shown, true);
  assert.equal(started.el.classes, "is-in kt-intro");
  assert.equal(started.startedAt, 4000);

  // Told to play before its warm-up frame was drawn: it plays from its start.
  const silent = fakePage({ coverLeaving: new Promise(() => {}) });
  const waiting = boot.startBootIntro(silent.win, { css: "", strings: WELCOME_SLIDES });
  const seen = [];
  silent.win.getComputedStyle = (element) => {
    seen.push(element.classes);
    return { opacity: "1" };
  };
  assert.equal(waiting.el.classes, "is-in kt-intro kt-intro--still");
  waiting.play();
  await waiting.shown;
  assert.equal(seen[0], "is-start kt-intro kt-intro--still", "set back to its start, still");
  assert.equal(waiting.el.classes, "is-in kt-intro");
});

test("the world line is measured so it always fits on one line", () => {
  // Wide (Chinese, Japanese) characters count a full em, other letters about half.
  assert.ok(boot.introGlobalEm("陪你走遍世界每个角落") > boot.introGlobalEm("abcdefghij"));
  for (const [locale, words] of Object.entries(WELCOME_SLIDES)) {
    const em = boot.introGlobalEm(words.introGlobal);
    assert.ok(em > 4 && em < 30, `${locale}: ${em}`);
    const html = boot.introMarkup({ locale, welcomeLine: words.introWelcome, aiLine: words.introAi, globalLine: words.introGlobal });
    assert.match(html, new RegExp(`kt-intro__global" lang="${locale}" style="--kt-intro-global-em: ${em};"`), locale);
  }
});
