import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

const { outputFiles } = buildSync({
  entryPoints: [fileURLToPath(new URL("./useBackSwipe.js", import.meta.url))],
  bundle: true,
  format: "esm",
  write: false,
});
const { createSwipeFollower } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`);

test("a swipe slides once in its direction and marks the exit before navigating", (t) => {
  const timers = [];
  t.mock.method(globalThis, "setTimeout", (callback) => timers.push(callback));
  const previousWindow = globalThis.window;
  globalThis.window = { innerWidth: 400, setTimeout };
  t.after(() => { globalThis.window = previousWindow; });

  for (const direction of [-1, 1]) {
    const attributes = new Set(["data-swipe-follow", "data-swipe-follow-single-exit"]);
    const node = {
      style: {},
      getBoundingClientRect: () => ({ width: 400, left: 0, right: 400 }),
      hasAttribute: (name) => attributes.has(name),
      setAttribute: (name) => attributes.add(name),
      removeAttribute: (name) => attributes.delete(name),
      isConnected: false,
    };
    const swipe = createSwipeFollower(node, direction);
    swipe.move(90);
    assert.equal(node.style.transform, `translate3d(${direction * 90}px, 0, 0)`);
    let navigations = 0;
    swipe.leave(() => {
      assert.ok(node.hasAttribute("data-swipe-follow-complete"));
      navigations += 1;
    });
    assert.equal(node.style.transform, `translate3d(${direction * 400}px, 0, 0)`);
    assert.equal(navigations, 0);
    while (timers.length) timers.shift()();
    assert.equal(navigations, 1);
  }
});
