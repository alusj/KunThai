import assert from "node:assert/strict";
import test from "node:test";

import { createSharedLiveLines } from "./sharedLiveLines.js";

function setup({ closeResult } = {}) {
  const log = [];
  const timers = [];
  const senders = [];
  const listen = createSharedLiveLines({
    open: (key, send) => { log.push(`open ${key}`); senders.push(send); return { key }; },
    close: (channel) => { log.push(`close ${channel.key}`); return closeResult?.(); },
    setTimer: (run) => { timers.push(run); return timers.length; },
    clearTimer: (timer) => { if (timer) timers[timer - 1] = null; },
  });
  return { log, listen, senders, linger: () => timers.splice(0).forEach((run) => run?.()) };
}

test("two listeners share one line, and one leaving does not close it", () => {
  const { log, listen, senders, linger } = setup();
  const heard = [];
  listen("me", (row) => heard.push(`badge ${row}`));
  const leaveMenu = listen("me", (row) => heard.push(`menu ${row}`));
  leaveMenu();
  linger();
  senders[0]("hi");
  assert.deepEqual(log, ["open me"]);
  assert.deepEqual(heard, ["badge hi"]);
});

test("the line closes after the last listener has gone", () => {
  const { log, listen, linger } = setup();
  const leave = listen("me", () => {});
  leave();
  assert.deepEqual(log, ["open me"]);
  linger();
  assert.deepEqual(log, ["open me", "close me"]);
});

test("an effect that runs again keeps the same line", () => {
  const { log, listen, linger } = setup();
  listen("me", () => {})();
  listen("me", () => {});
  linger();
  assert.deepEqual(log, ["open me"]);
});

test("leaving twice counts once", () => {
  const { log, listen, linger } = setup();
  const leave = listen("me", () => {});
  listen("me", () => {});
  leave();
  leave();
  linger();
  assert.deepEqual(log, ["open me"]);
});

test("a topic still closing is opened again only once it has closed", async () => {
  let closed;
  const { log, listen, linger } = setup({ closeResult: () => new Promise((resolve) => { closed = resolve; }) });
  listen("me", () => {})();
  linger();
  listen("me", () => {});
  assert.deepEqual(log, ["open me", "close me"]);
  closed();
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  assert.deepEqual(log, ["open me", "close me", "open me"]);
});

test("one listener's error does not stop the others", () => {
  const { listen, senders } = setup();
  const heard = [];
  const quiet = console.error;
  console.error = () => {};
  listen("me", () => { throw new Error("broken"); });
  listen("me", (row) => heard.push(row));
  senders[0]("hi");
  console.error = quiet;
  assert.deepEqual(heard, ["hi"]);
});
