import assert from "node:assert/strict";
import test from "node:test";

import { getKnownSwipVideoFit, getSwipVideoFit, rememberSwipVideoSize, swipCentreIndicator, swipClipStandsReady } from "./swipUtils.js";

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

test("a loading clip shows only the spinner, never the play button", () => {
  // Paused with only its first frame (readyState 2): still loading.
  const firstFrameOnly = { paused: true, ended: false, readyState: 2 };
  const standingReady = swipClipStandsReady(firstFrameOnly, {});
  assert.equal(standingReady, false);
  assert.equal(swipCentreIndicator({ active: true, loading: true, spinnerDue: true, standingReady }), "spinner");
  // Enough loaded but a start still on its way, or the player loading again.
  const ready = { paused: true, ended: false, readyState: 4 };
  assert.equal(swipClipStandsReady(ready, { playPending: true }), false);
  assert.equal(swipClipStandsReady(ready, { loading: true }), false);
  assert.equal(swipClipStandsReady(ready, { priming: true }), false);
  // Buffering mid-play: not paused, so spinner only.
  assert.equal(swipClipStandsReady({ paused: false, ended: false, readyState: 2 }, {}), false);
  assert.equal(swipCentreIndicator({ active: true, loading: true, spinnerDue: true }), "spinner");
  // Loading again (a new source) wins over an earlier "standing ready".
  assert.equal(swipCentreIndicator({ active: true, loading: true, spinnerDue: true, standingReady: true }), "spinner");
});

test("the play button shows for a clip that is waiting to be played", () => {
  assert.equal(swipCentreIndicator({ active: true, pausedByTap: true }), "play");
  // Paused by a tap while it was still loading: the play button, not the spinner.
  assert.equal(swipCentreIndicator({ active: true, pausedByTap: true, loading: true, spinnerDue: true }), "play");
  // Autoplay off, or the phone refused to start it: waiting for a tap.
  assert.equal(swipCentreIndicator({ active: true, awaitingTap: true, loading: true, spinnerDue: true }), "play");
  // Fully loaded and standing still with nothing on its way.
  const standingReady = swipClipStandsReady({ paused: true, ended: false, readyState: 4 }, {});
  assert.equal(standingReady, true);
  assert.equal(swipCentreIndicator({ active: true, standingReady }), "play");
  // A finished clip or one the person paused is not "standing".
  assert.equal(swipClipStandsReady({ paused: true, ended: true, readyState: 4 }, {}), false);
  assert.equal(swipClipStandsReady({ paused: true, ended: false, readyState: 4 }, { userPaused: true }), false);
});

test("an error or an off-screen clip shows no play button", () => {
  assert.equal(swipCentreIndicator({ active: true, mediaError: true, pausedByTap: true }), "none");
  assert.equal(swipCentreIndicator({ active: false, pausedByTap: true }), "none");
  assert.equal(swipCentreIndicator({ active: true, loading: true, spinnerDue: false }), "none");
});
