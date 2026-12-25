import assert from "node:assert/strict";
import test from "node:test";

// Leaving the app and coming back (installMediaReleaseOnHide).
class FakeMedia extends EventTarget {
  constructor(src) {
    super();
    Object.assign(this, { tagName: "VIDEO", paused: false, ended: false, muted: false, volume: 1, isConnected: true, dataset: {}, currentTime: 6.4, loads: 0, attributes: { src } });
  }
  getAttribute(name) { return this.attributes[name] ?? null; }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; }
  pause() { this.paused = true; }
  load() { this.loads += 1; this.currentTime = 0; }
}

let platform = "android";
let media = [];
const timers = new Map();
let nextTimer = 1;
const page = Object.assign(new EventTarget(), { visibilityState: "visible", querySelectorAll: () => media });
const view = Object.assign(new EventTarget(), {
  Capacitor: { getPlatform: () => platform },
  setInterval: () => 1,
  clearInterval: () => {},
  setTimeout: (run) => { timers.set(nextTimer, run); return nextTimer++; },
  clearTimeout: (id) => timers.delete(id),
});
globalThis.document = page;
globalThis.window = view;

const { BEFORE_RELEASE_EVENT, MEDIA_BACK_EVENT, installMediaReleaseOnHide, mediaReleasedForHiding, stopAllExploreMedia } = await import("./singleMediaPlayback.js");
installMediaReleaseOnHide();

function show(state) {
  page.visibilityState = state;
  page.dispatchEvent(new Event("visibilitychange"));
}

test("Android: a clip left behind is only paused, and carries on where it was", () => {
  platform = "android";
  const clip = new FakeMedia("clip.mp4");
  media = [clip];
  let back = 0;
  const onBack = () => { back += 1; };
  view.addEventListener(MEDIA_BACK_EVENT, onBack);

  show("hidden");
  assert.equal(clip.paused, true);
  assert.equal(clip.getAttribute("src"), "clip.mp4");
  assert.equal(clip.loads, 0);
  assert.equal(clip.currentTime, 6.4);
  assert.equal(clip.muted, false);
  assert.equal(mediaReleasedForHiding(), true);

  show("visible");
  assert.equal(mediaReleasedForHiding(), false);
  assert.equal(clip.loads, 0);
  assert.equal(clip.muted, false);
  assert.equal(back, 1);
  view.removeEventListener(MEDIA_BACK_EVENT, onBack);
});

test("iPhone: a clip is let go, after a moment to keep its picture, and returns with its place and sound", () => {
  platform = "ios";
  const clip = new FakeMedia("clip.mp4");
  media = [clip];
  let srcWhenAsked = "";
  clip.addEventListener(BEFORE_RELEASE_EVENT, () => { srcWhenAsked = clip.getAttribute("src"); });

  view.__ktReleaseMedia();
  assert.equal(srcWhenAsked, "clip.mp4");
  assert.equal(clip.getAttribute("src"), null);

  // The page is told it is visible before the app lets media play again:
  // starting now would be refused, and the clip came back silent.
  show("hidden");
  show("visible");
  assert.equal(clip.getAttribute("src"), null);
  assert.equal(mediaReleasedForHiding(), true);

  view.__ktRestoreMedia();
  assert.equal(clip.getAttribute("src"), "clip.mp4");
  clip.dispatchEvent(new Event("loadedmetadata"));
  assert.equal(clip.currentTime, 6.4);
  assert.equal(clip.muted, false);
  assert.equal(mediaReleasedForHiding(), false);
});

test("iPhone: the page carries on by itself should the app never answer", () => {
  platform = "ios";
  timers.clear();
  const clip = new FakeMedia("clip.mp4");
  media = [clip];
  view.__ktReleaseMedia();
  show("hidden");
  show("visible");
  assert.equal(timers.size, 1);
  [...timers.values()][0]();
  assert.equal(clip.getAttribute("src"), "clip.mp4");
});

test("the website brings its clips back as soon as it is visible", () => {
  platform = "web";
  const clip = new FakeMedia("clip.mp4");
  media = [clip];
  show("hidden");
  assert.equal(clip.getAttribute("src"), null);
  show("visible");
  assert.equal(clip.getAttribute("src"), "clip.mp4");
});

test("sliding to the next clip pauses the last one without jumping back", () => {
  const clip = new FakeMedia("clip.mp4");
  media = [clip];
  stopAllExploreMedia(null, { muteVideos: false, rewind: false });
  assert.equal(clip.paused, true);
  assert.equal(clip.currentTime, 6.4);
  stopAllExploreMedia(null, { muteVideos: false });
  assert.equal(clip.currentTime, 0);
});
