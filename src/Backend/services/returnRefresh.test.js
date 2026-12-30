import assert from "node:assert/strict";
import test from "node:test";

import {
  createOwedRefresh,
  isPersonBusy,
  onReturnRefresh,
  returnSurface,
  runQuietRefresh,
  runReturnRefresh,
  setExploreTabInFront,
  showsReturnSkeleton,
} from "./returnRefresh.js";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const FAST = { minMs: 20, maxMs: 120 };

test("only the lists on the screen in front refresh, and the skeleton waits for them", async () => {
  const done = [];
  const off = [
    onReturnRefresh("UrFeed", async () => { await wait(50); done.push("feed"); }),
    onReturnRefresh("UrFeed", async () => { done.push("more"); }),
    onReturnRefresh("Connections", async () => { done.push("people"); }),
  ];
  await runReturnRefresh("UrFeed", FAST);
  assert.deepEqual(done, ["more", "feed"]);
  off.forEach((stop) => stop());
  await runReturnRefresh("UrFeed", FAST);
  assert.deepEqual(done, ["more", "feed"]);
});

test("a failed or endless refresh never keeps the skeleton up", async () => {
  let stillCovered = null;
  const off = [
    onReturnRefresh("marketplace", async () => { throw new Error("no network"); }),
    onReturnRefresh("marketplace", () => { throw new Error("broken"); }),
    onReturnRefresh("marketplace", async (context) => {
      assert.equal(context.covered(), true);
      await wait(200);
      stillCovered = context.covered();
    }),
  ];
  const startedAt = Date.now();
  await runReturnRefresh("marketplace", FAST);
  assert.ok(Date.now() - startedAt < 190);
  await wait(150);
  // Too late: it must not move what the person is reading now.
  assert.equal(stillCovered, false);
  off.forEach((stop) => stop());
});

test("a quick refresh still shows the skeleton long enough to be seen", async () => {
  const startedAt = Date.now();
  await runReturnRefresh("transport", { minMs: 60, maxMs: 200 });
  assert.ok(Date.now() - startedAt >= 55);
});

test("a chat, form or menu that is open stays as it was left", () => {
  setExploreTabInFront("UrFeed");
  assert.equal(returnSurface({ page: "explore", innerScreenOpen: true }), "UrFeed");
  setExploreTabInFront("");
  assert.equal(returnSurface({ page: "explore" }), "");
  assert.equal(returnSurface({ page: "marketplace" }), "marketplace");
  assert.equal(returnSurface({ page: "marketplace", innerScreenOpen: true }), "");
  assert.equal(returnSurface({ page: "transport", innerScreenOpen: true }), "");
  assert.equal(returnSurface({ page: "admin" }), "");
});

test("typing or an open box counts as busy", () => {
  const page = (activeElement, dialog = null) => ({ activeElement, querySelector: () => dialog });
  assert.equal(isPersonBusy(page({ tagName: "BODY" })), false);
  assert.equal(isPersonBusy(page({ tagName: "TEXTAREA" })), true);
  assert.equal(isPersonBusy(page({ tagName: "DIV", isContentEditable: true })), true);
  assert.equal(isPersonBusy(page({ tagName: "BODY" }, {})), true);
});

// "SWIP should not show a skeleton ... maintain the instant play" (the user,
// 2026-12-29).
test("Swip never shows the skeleton; the other main screens do", () => {
  setExploreTabInFront("Swip");
  assert.equal(showsReturnSkeleton(returnSurface({ page: "explore" })), false);
  for (const surface of ["UrFeed", "Connections", "marketplace", "transport"]) assert.equal(showsReturnSkeleton(surface), true);
  assert.equal(showsReturnSkeleton(""), false);
  setExploreTabInFront("");
});

// Back with no internet, UrFeed, Connections and UrRide kept their old lists
// after it returned (the user, 2026-12-30).
test("the internet back: the three sections refresh, never moving what is on screen", async () => {
  const done = [];
  const off = ["UrFeed", "Connections", "transport", "marketplace"].map((surface) => (
    onReturnRefresh(surface, async ({ covered }) => { done.push(`${surface} ${covered()}`); })
  ));
  off.push(onReturnRefresh("UrFeed", () => { throw new Error("broken"); }));
  await runQuietRefresh();
  assert.deepEqual(done, ["UrFeed false", "Connections false", "transport false"]);
  off.forEach((stop) => stop());
});

test("a refresh missed for want of internet is made once, when it is back", () => {
  const owed = createOwedRefresh({ afterMs: 300, now: () => 0 });
  const back = { online: true, visible: true };
  assert.equal(owed.collect(back), false);
  owed.owe();
  assert.equal(owed.collect({ online: false, visible: true }), false);
  assert.equal(owed.collect({ online: true, visible: false }), false);
  assert.equal(owed.collect(back), true);
  assert.equal(owed.collect(back), false);
  owed.owe();
  owed.clear();
  assert.equal(owed.collect(back), false);
});

test("a long time open with no internet counts too; internet that comes and goes does not", () => {
  let time = 1000;
  const owed = createOwedRefresh({ afterMs: 300, now: () => time });
  const back = { online: true, visible: true };
  for (let i = 0; i < 5; i += 1) {
    owed.wentOffline();
    time += 200;
    assert.equal(owed.collect(back), false);
  }
  owed.wentOffline();
  time += 200;
  owed.wentOffline();
  time += 150;
  assert.equal(owed.collect(back), true);
  assert.equal(owed.collect(back), false);
});
