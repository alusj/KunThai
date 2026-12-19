import assert from "node:assert/strict";
import test from "node:test";

import { launchScreenStillLoading, waitForLaunchContent } from "./launchContentWait.js";

function clock() {
  let time = 1000;
  const timers = [];
  return {
    now: () => time,
    setTimer: (callback, ms) => timers.push({ at: time + ms, callback }),
    run() {
      while (timers.length) {
        timers.sort((a, b) => a.at - b.at);
        const next = timers.shift();
        time = next.at;
        next.callback();
      }
    },
  };
}

test("waits for two calm checks in a row", async () => {
  const c = clock();
  const states = [true, true, false, true, false, false];
  let calls = 0;
  const done = waitForLaunchContent({ isLoading: () => states[calls++] ?? false, now: c.now, setTimer: c.setTimer, intervalMs: 100 });
  c.run();
  assert.equal(await done, "content");
  assert.equal(calls, 6);
});

test("gives up at the deadline", async () => {
  const c = clock();
  const done = waitForLaunchContent({ isLoading: () => true, now: c.now, setTimer: c.setTimer, maxWaitMs: 500, latestAt: 99999, intervalMs: 100 });
  c.run();
  assert.equal(await done, "timeout");
  assert.ok(c.now() >= 1500 && c.now() < 1700);
});

test("never waits past latestAt, even when ready came late", async () => {
  const c = clock();
  const done = waitForLaunchContent({ isLoading: () => true, now: c.now, setTimer: c.setTimer, maxWaitMs: 4500, latestAt: 900 });
  c.run();
  assert.equal(await done, "timeout");
  assert.equal(c.now(), 1000);
});

test("a failing check does not hold the splash", async () => {
  const c = clock();
  const done = waitForLaunchContent({ isLoading: () => { throw new Error("x"); }, now: c.now, setTimer: c.setTimer });
  c.run();
  assert.equal(await done, "content");
});

function element({ cls = [], busy = null, tag = "DIV", rect = [0, 0, 200, 40], text = "", svg = false }) {
  const [left, top, width, height] = rect;
  return {
    classList: { contains: (name) => cls.includes(name) },
    getAttribute: (name) => (name === "aria-busy" ? busy : null),
    tagName: tag,
    namespaceURI: svg ? "http://www.w3.org/2000/svg" : "http://www.w3.org/1999/xhtml",
    closest: () => null,
    textContent: text,
    getBoundingClientRect: () => ({ left, top, width, height, right: left + width, bottom: top + height }),
  };
}

function page(loading = [], images = []) {
  return [{ querySelectorAll: () => loading, images }, { innerWidth: 390, innerHeight: 844 }];
}

test("reads skeletons, spinners and photos on screen as loading", () => {
  assert.equal(launchScreenStillLoading(...page([element({ cls: ["kt-startup-shimmer"] })])), true);
  assert.equal(launchScreenStillLoading(...page([element({ cls: ["animate-spin"], rect: [10, 10, 18, 18] })])), true);
  assert.equal(launchScreenStillLoading(...page([element({ cls: ["animate-pulse"] })])), true);
  assert.equal(launchScreenStillLoading(...page([element({ busy: "true" })])), true);
  assert.equal(launchScreenStillLoading(...page([], [{ complete: false, getBoundingClientRect: element({}).getBoundingClientRect }])), true);
});

test("ignores live signs, busy buttons, loaded photos and anything off screen", () => {
  assert.equal(launchScreenStillLoading(...page([
    element({ cls: ["animate-pulse"], svg: true }),
    element({ cls: ["animate-pulse"], rect: [0, 0, 10, 10] }),
    element({ cls: ["animate-pulse"], text: "Live" }),
    element({ busy: "true", tag: "BUTTON" }),
    element({ cls: ["kt-startup-shimmer"], rect: [0, 900, 200, 40] }),
    element({ cls: ["animate-spin"], rect: [400, 10, 18, 18] }),
  ], [
    { complete: true, getBoundingClientRect: element({}).getBoundingClientRect },
    { complete: false, getBoundingClientRect: element({ rect: [0, 2000, 100, 100] }).getBoundingClientRect },
  ])), false);
});
