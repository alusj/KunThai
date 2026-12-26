import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const marketplace = read("./Marketplace.jsx");
const hook = read("./useBuyerScreenBehind.js");

test("the buyer's screen is copied every time before the seller's dashboard takes its place", () => {
  const opens = marketplace.match(/setNav\(\{\s*root: "marketplace",\s*sub: "business",?\s*\}\)/g) || [];
  const copied = marketplace.match(/behind\.remember\(\);\s*setNav\(\{\s*root: "marketplace",\s*sub: "business",?\s*\}\)/g) || [];
  assert.equal(opens.length, 3);
  assert.equal(copied.length, opens.length, "opened without a copy: leaving it uncovers a blank screen");
});

test("the copy stands behind the dashboard and beside the buyer's own screen", () => {
  // The same element in both, or it would be thrown away at the change.
  assert.equal((marketplace.match(/\{buyerCopy\}/g) || []).length, 2);
  assert.match(marketplace, /<div key="buyer-copy" ref=\{copyRef\} className="kt-buyer-screen-behind" aria-hidden="true" inert="true">/);
  // It is up before the dashboard starts to move.
  assert.ok(marketplace.indexOf("behind.leaving()") < marketplace.indexOf("setBusinessClosing(true)"));
  assert.match(read("../../index.css"), /\.kt-buyer-screen-behind \{[^}]*position: fixed;[^}]*pointer-events: none;/);
});

test("a dashboard already pulled aside by the finger does not slide out a second time", () => {
  assert.match(marketplace, /if \(swipedAway\(businessStageRef\.current\)\) \{\s*finish\(\);\s*return;/);
  const swipedAway = new Function(`${hook.slice(hook.indexOf("export function swipedAway")).replace("export ", "")}; return swipedAway;`)();
  const stage = (transform) => ({ querySelector: () => ({ style: { transform } }) });
  assert.equal(swipedAway(stage("translate3d(384px, 0, 0)")), true);
  assert.equal(swipedAway(stage("translate3d(0px, 0, 0)")), false);
  assert.equal(swipedAway(stage("")), false);
  assert.equal(swipedAway({ querySelector: () => null }), false);
  assert.equal(swipedAway(null), false);
});

test("the copy never stays over the real screen", () => {
  assert.match(hook, /const COVER_MAX_MS = 900;/);
  assert.match(hook, /maxWaitMs: COVER_MAX_MS/);
  assert.match(hook, /addEventListener\("pointerdown", behind\.used/);
});

test("a tap near the left edge shows nothing, or the iPhone drops the tap", () => {
  // The back arrow stands there. iOS sends no click when something hidden
  // comes into view between the finger's touch and its lift.
  const step = (name, next) => hook.slice(hook.indexOf(`      ${name}(`), hook.indexOf(`      ${next}(`));
  const touched = step("touched", "pulled").replace(/\/\/.*$/gm, "");
  assert.match(touched, /pull = /);
  assert.doesNotMatch(touched, /show\(|setOutline\(|style/);
  assert.match(step("pulled", "released"), /if \(!fingerPulls\(pull, touch\)\) return;[\s\S]*show\("behind"\)/);
  assert.match(marketplace, /onTouchStart=\{behind\.touched\}\s*onTouchMove=\{behind\.pulled\}/);

  const source = hook.slice(hook.indexOf("export function fingerPulls"), hook.indexOf("/** Whether a finger has already"));
  const pullPx = Number(hook.match(/const PULL_PX = (\d+);/)[1]);
  const fingerPulls = new Function("PULL_PX", `${source.replace("export ", "")}; return fingerPulls;`)(pullPx);
  const start = { x: 38, y: 40 };
  const at = (x, y) => ({ clientX: 38 + x, clientY: 40 + y });
  assert.equal(fingerPulls(start, at(0, 0)), false);
  assert.equal(fingerPulls(start, at(6, 3)), false, "a finger that is not quite still is still a tap");
  assert.equal(fingerPulls(start, at(14, 40)), false, "scrolling down");
  assert.equal(fingerPulls(start, at(-40, 0)), false);
  assert.equal(fingerPulls(start, at(13, 10)), true, "up before the dashboard moves, at 16 px");
});
