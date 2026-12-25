import assert from "node:assert/strict";
import test from "node:test";

import { getKnownSwipVideoFit, getSwipVideoFit, rememberSwipVideoSize, SWIP_REFUSED_FOR_MS, swipCardOnScreen, swipCentreIndicator, swipClipIsStarting, swipStartNeedsTap } from "./swipUtils.js";

test("phone-format clips fill the screen", () => {
  assert.equal(getSwipVideoFit(1080, 1920), "fill");
  assert.equal(getSwipVideoFit(1080, 2340), "fill");
});

test("TV-format, square and 3:4 clips fit whole", () => {
  assert.equal(getSwipVideoFit(1920, 1080), "fit");
  assert.equal(getSwipVideoFit(1080, 1080), "fit");
  assert.equal(getSwipVideoFit(1080, 1440), "fit");
});

test("unknown sizes give no fit yet", () => {
  assert.equal(getSwipVideoFit(0, 0), "");
  assert.equal(getSwipVideoFit(undefined, 1080), "");
});

test("known fit comes from stored size, then from a size seen on this device", () => {
  assert.equal(getKnownSwipVideoFit({ id: "a", media_meta: { width: 1280, height: 720 } }), "fit");
  assert.equal(getKnownSwipVideoFit({ id: "b" }), "");
  rememberSwipVideoSize("b", 720, 1280);
  assert.equal(getKnownSwipVideoFit({ id: "b" }), "fill");
});

test("a clip nobody paused shows the spinner while it loads, never the play button", () => {
  assert.equal(swipCentreIndicator({ active: true, loading: true, spinnerDue: true }), "spinner");
  // Paused by nobody, whatever is loaded so far: it is being started.
  for (const readyState of [0, 1, 2, 3, 4]) {
    const starting = swipClipIsStarting({ paused: true, ended: false, readyState }, {});
    assert.equal(starting, true);
    assert.equal(swipCentreIndicator({ active: true, starting }), "spinner");
    assert.equal(swipCentreIndicator({ active: true, starting, loading: true }), "spinner");
  }
  // Playing: nothing over the clip.
  assert.equal(swipClipIsStarting({ paused: false, ended: false }, {}), false);
  assert.equal(swipCentreIndicator({ active: true }), "none");
});

test("a clip held on purpose is not loading", () => {
  const paused = { paused: true, ended: false };
  assert.equal(swipClipIsStarting(paused, { userPaused: true }), false);
  assert.equal(swipClipIsStarting(paused, { covered: true }), false);
  assert.equal(swipClipIsStarting(paused, { held: true }), false);
  assert.equal(swipClipIsStarting(paused, { priming: true }), false);
  assert.equal(swipClipIsStarting(paused, { awaitingTap: true }), false);
  assert.equal(swipClipIsStarting({ paused: true, ended: true }, {}), false);
});

test("the play button shows for a clip the person paused, or one only a tap can start", () => {
  assert.equal(swipCentreIndicator({ active: true, pausedByTap: true }), "play");
  // Paused by a tap while it was still loading.
  assert.equal(swipCentreIndicator({ active: true, pausedByTap: true, loading: true, spinnerDue: true }), "play");
  // Autoplay off in Settings, or a phone that keeps refusing.
  assert.equal(swipCentreIndicator({ active: true, awaitingTap: true }), "play");
});

test("one refused start is not yet a clip waiting for a tap", () => {
  assert.equal(swipStartNeedsTap(0, 9000), false);
  assert.equal(swipStartNeedsTap(1000, 1000), false);
  assert.equal(swipStartNeedsTap(1000, 1000 + SWIP_REFUSED_FOR_MS - 1), false);
  assert.equal(swipStartNeedsTap(1000, 1000 + SWIP_REFUSED_FOR_MS), true);
});

test("an error or an off-screen clip shows no play button", () => {
  assert.equal(swipCentreIndicator({ active: true, mediaError: true, pausedByTap: true }), "none");
  assert.equal(swipCentreIndicator({ active: false, pausedByTap: true }), "none");
  assert.equal(swipCentreIndicator({ active: true, loading: true, spinnerDue: false }), "none");
});

test("the newest visibility report counts when several arrive together", () => {
  const sliding = { isIntersecting: true, intersectionRatio: 0.4 };
  const landed = { isIntersecting: true, intersectionRatio: 1 };
  assert.equal(swipCardOnScreen([sliding, landed]), true);
  assert.equal(swipCardOnScreen([landed, sliding]), false);
  assert.equal(swipCardOnScreen([]), false);
});

test("the clip Swip chose plays while it slides in; one in a list waits until most of it shows", () => {
  const sliding = { isIntersecting: true, intersectionRatio: 0.2 };
  assert.equal(swipCardOnScreen([sliding], { picked: true }), true);
  assert.equal(swipCardOnScreen([sliding]), false);
  assert.equal(swipCardOnScreen([{ isIntersecting: false, intersectionRatio: 0 }], { picked: true }), false);
});
