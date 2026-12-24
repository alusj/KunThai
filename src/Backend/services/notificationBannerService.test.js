import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

// One piece of news reaches an open KunThai twice: the live update and the
// push. Whichever comes second must not show another banner.
const WEB = fileURLToPath(new URL("../../../", import.meta.url));
const STUBS = {
  preferencesService: "export const readExploreSettings = () => ({ feedbackFx: { banners: true } });",
  networkService: "export const isOnline = () => true; export const announceConnectionTrouble = () => true;",
  toastService: "export const showToast = () => {};",
};

const shown = [];
globalThis.window = { dispatchEvent: (event) => shown.push(event) };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const bundle = await build({
  stdin: { contents: 'export * from "./src/Backend/services/notificationBannerService.js";', resolveDir: WEB },
  bundle: true, write: false, format: "esm", platform: "neutral", logLevel: "silent",
  plugins: [{
    name: "stubs",
    setup(builder) {
      builder.onResolve({ filter: /./ }, (args) => {
        const name = Object.keys(STUBS).find((key) => args.path.endsWith(`/${key}`));
        return name ? { path: name, namespace: "stub" } : undefined;
      });
      builder.onLoad({ filter: /./, namespace: "stub" }, (args) => ({ contents: STUBS[args.path], loader: "js" }));
    },
  }],
});
const banners = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);

test("the live update and the push for one notice show one banner, whichever is first", (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const long = `Ama Store says it has iPhone 15. ${"They may call you. ".repeat(12)}`;
  assert.equal(banners.showNotificationBanner({ title: "Ama Store has it", body: long, contextKey: "native-push:urmall" }), true);
  // The other copy is cut at a different length.
  assert.equal(banners.showNotificationBanner({ title: "Ama Store has it", body: `${long.slice(0, 130)}…`, contextKey: "platform-notification:1" }), false);
  // A different notice, or the same words much later, still shows.
  assert.equal(banners.showNotificationBanner({ title: "Ben Store has it", body: long, contextKey: "platform-notification:2" }), true);
  context.mock.timers.tick(21_000);
  assert.equal(banners.showNotificationBanner({ title: "Ama Store has it", body: long, contextKey: "platform-notification:3" }), true);
});

test("the same words again in one chat are a new message", () => {
  assert.equal(banners.showNotificationBanner({ title: "Ama", body: "Hi", contextKey: "conversation:1" }), true);
  assert.equal(banners.showNotificationBanner({ title: "Ama", body: "Hi", contextKey: "conversation:1" }), true);
});

test("a banner that waits for an answer says so, and can be taken down by its subject", () => {
  shown.length = 0;
  banners.showNotificationBanner({ title: "A buyer wants iPhone 15", body: "Phones", contextKey: "product-request:1", persistent: true });
  banners.showNotificationBanner({ title: "Something passing", body: "x", contextKey: "other" });
  banners.dismissNotificationBanner("product-request:1");
  assert.deepEqual(shown.map((event) => event.detail.persistent), [true, false, undefined]);
  assert.equal(shown[2].type, banners.BANNER_DISMISS_EVENT);
  assert.equal(shown[2].detail.contextKey, "product-request:1");
});
