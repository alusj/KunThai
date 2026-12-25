import assert from "node:assert/strict";
import test from "node:test";

import { mainSlideCommits, mainSlideFade, mainSlideOffsets, mainSlideTarget } from "./mainSlideModel.js";
import { isOffScreenBox, rectOnScreen } from "./mainScreenSnapshot.js";

test("the finger brings in the neighbouring main screen, and nothing past the ends", () => {
  assert.equal(mainSlideTarget("marketplace", 30), "explore");
  assert.equal(mainSlideTarget("marketplace", -30), "transport");
  assert.equal(mainSlideTarget("explore", -30), "marketplace");
  assert.equal(mainSlideTarget("transport", 30), "marketplace");
  assert.equal(mainSlideTarget("explore", 30), "");
  assert.equal(mainSlideTarget("transport", -30), "");
  assert.equal(mainSlideTarget("marketplace", 0), "");
});

test("both screens always touch: no gap opens between them at any point", () => {
  for (const sign of [-1, 1]) {
    for (let deltaX = -500; deltaX <= 500; deltaX += 25) {
      const { current, incoming } = mainSlideOffsets(sign, deltaX, 390);
      assert.equal(Math.abs(incoming - current), 390);
      // Never dragged past the far side, or the wrong way.
      assert.ok(current * sign >= 0 && Math.abs(current) <= 390);
    }
  }
});

test("the screen leaving fades out as the one coming in fades in", () => {
  assert.deepEqual(mainSlideFade(0, 390), { current: 1, incoming: 0 });
  assert.deepEqual(mainSlideFade(390, 390), { current: 0, incoming: 1 });
  assert.deepEqual(mainSlideFade(-390, 390), { current: 0, incoming: 1 });
  let before = mainSlideFade(0, 390);
  for (let offset = 10; offset <= 390; offset += 10) {
    const now = mainSlideFade(-offset, 390);
    assert.ok(now.current < before.current && now.incoming > before.incoming);
    // Never both nearly gone at once.
    assert.ok(now.current + now.incoming >= 1);
    before = now;
  }
});

test("letting go completes a long slide or a flick, and calls off the rest", () => {
  assert.equal(mainSlideCommits(-1, -200, 0, 390), true);
  assert.equal(mainSlideCommits(1, 200, 0, 390), true);
  assert.equal(mainSlideCommits(-1, -40, -0.8, 390), true);
  assert.equal(mainSlideCommits(-1, -40, 0, 390), false);
  assert.equal(mainSlideCommits(-1, 40, 0.8, 390), false);
  // Flicked back at the end.
  assert.equal(mainSlideCommits(1, 200, -0.8, 390), false);
});

test("the copy leaves out only boxes that are really off screen", () => {
  const view = { left: 0, right: 390, top: 0, bottom: 844 };
  const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
  assert.equal(rectOnScreen(rect(0, 100, 390, 200), view), true);
  assert.equal(isOffScreenBox(rect(0, 900, 390, 200), view), true);
  assert.equal(isOffScreenBox(rect(0, -300, 390, 200), view), true);
  assert.equal(isOffScreenBox(rect(500, 100, 100, 100), view), true);
  assert.equal(isOffScreenBox(rect(0, -300, 390, 2000), view), false);
  // No box of its own: may hold a fixed bar, so it is copied.
  assert.equal(isOffScreenBox(rect(0, 900, 390, 0), view), false);
});
