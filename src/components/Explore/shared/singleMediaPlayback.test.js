import assert from "node:assert/strict";
import test from "node:test";

// A video element: `fixedVolume` behaves like iOS, where writes to volume are ignored.
function fakeVideo({ fixedVolume = false, volume = 1 } = {}) {
  let current = volume;
  return {
    tagName: "VIDEO",
    paused: false,
    ended: false,
    muted: false,
    isConnected: true,
    dataset: {},
    get volume() {
      return current;
    },
    set volume(value) {
      if (!fixedVolume) current = value;
    },
    pause() {
      this.paused = true;
    },
    play() {
      this.paused = false;
      return Promise.resolve();
    },
  };
}

let videos = [];
globalThis.document = { querySelectorAll: () => videos };
globalThis.window = { setInterval: () => 1, clearInterval: () => {}, setTimeout: (run, ms) => setTimeout(run, ms), clearTimeout: (id) => clearTimeout(id) };

const {
  duckExploreVideos,
  endRecordingSilence,
  keepExploreAudio,
  pauseOtherExploreMedia,
  setVideoSound,
  silenceVideosForRecording,
  stopAllExploreMedia,
  stoppedForMicrophone,
  voiceCommentAudioHandlers,
} = await import("./singleMediaPlayback.js");

test("playing a voice comment drops the video to 5% and brings it back", () => {
  const video = fakeVideo({ volume: 0.8 });
  videos = [video];
  const release = duckExploreVideos("voice-a", "playback");
  assert.equal(video.volume, 0.05);
  assert.equal(video.paused, false);
  release();
  assert.equal(video.volume, 0.8);
});

test("recording silences the video, then restores it", () => {
  const video = fakeVideo({ volume: 0.7 });
  videos = [video];
  const release = duckExploreVideos("mic", "recording");
  assert.equal(video.muted, true);
  assert.equal(video.paused, false);
  release();
  assert.equal(video.muted, false);
  assert.equal(video.volume, 0.7);
});

test("recording during a playing voice comment: silenced, then back to 5%, then back to full", () => {
  const video = fakeVideo({ volume: 1 });
  videos = [video];
  const releasePlayback = duckExploreVideos("voice-b", "playback");
  const releaseRecording = duckExploreVideos("mic-b", "recording");
  assert.equal(video.muted, true);
  releaseRecording();
  assert.equal(video.muted, false);
  assert.equal(video.volume, 0.05);
  releasePlayback();
  assert.equal(video.volume, 1);
});

test("where the volume is fixed, a voice comment silences the video, which keeps playing", () => {
  const video = fakeVideo({ fixedVolume: true });
  videos = [video];
  const release = duckExploreVideos("voice-c", "playback");
  assert.equal(video.paused, false);
  assert.equal(video.muted, true);
  release();
  assert.equal(video.paused, false);
  assert.equal(video.muted, false);
});

test("on an iPhone a voice comment silences the video even where volume writes seem to work", () => {
  const before = globalThis.navigator;
  Object.defineProperty(globalThis, "navigator", { value: { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)", maxTouchPoints: 5 }, configurable: true });
  try {
    const video = fakeVideo({ volume: 1 });
    videos = [video];
    const release = duckExploreVideos("voice-d", "playback");
    assert.equal(video.muted, true);
    assert.equal(video.paused, false);
    release();
    assert.equal(video.muted, false);
    assert.equal(video.volume, 1);
  } finally {
    Object.defineProperty(globalThis, "navigator", { value: before, configurable: true });
  }
});

test("where the volume is fixed (iOS), recording mutes rather than pauses", () => {
  const video = fakeVideo({ fixedVolume: true });
  videos = [video];
  const release = duckExploreVideos("mic-c", "recording");
  assert.equal(video.paused, false);
  assert.equal(video.muted, true);
  release();
  assert.equal(video.muted, false);
});

test("stopping all media while a voice note plays gives the video its volume back", () => {
  const video = fakeVideo({ volume: 0.9 });
  video.currentTime = 0;
  videos = [video];
  duckExploreVideos("voice-stop", "playback");
  assert.equal(video.volume, 0.05);
  stopAllExploreMedia(null, { muteVideos: false });
  assert.equal(video.volume, 0.9);
  assert.equal(video.muted, false);
  assert.equal(video.paused, true);
});

test("stopping all media while recording unmutes the silenced video", () => {
  const video = fakeVideo({ volume: 1 });
  video.currentTime = 0;
  videos = [video];
  duckExploreVideos("mic-stop", "recording");
  assert.equal(video.muted, true);
  stopAllExploreMedia(null, { muteVideos: false });
  assert.equal(video.muted, false);
  assert.equal(video.volume, 1);
});

function fakeAudio() {
  return {
    tagName: "AUDIO", paused: false, muted: false, isConnected: true, dataset: {}, currentTime: 12,
    pause() { this.paused = true; },
  };
}

test("a voice post kept playing with the padlock is not stopped with everything else", () => {
  document.addEventListener = () => {};
  const audio = fakeAudio();
  const other = fakeAudio();
  videos = [audio, other];
  keepExploreAudio(audio);
  voiceCommentAudioHandlers.onPlay({ currentTarget: audio });
  other.paused = false;
  stopAllExploreMedia();
  assert.equal(audio.paused, false);
  assert.equal(audio.currentTime, 12);
  assert.equal(other.paused, true);

  // A video that starts afterwards is still turned down for it, and keeps
  // its own volume for later, also when it loops.
  const video = fakeVideo({ volume: 0.9 });
  videos = [audio, video];
  pauseOtherExploreMedia(video, { muteVideos: false });
  pauseOtherExploreMedia(video, { muteVideos: false });
  assert.equal(video.volume, 0.05);
  assert.equal(audio.paused, false);
  audio.pause();
  voiceCommentAudioHandlers.onPause({ currentTarget: audio });
  assert.equal(video.volume, 0.9);

  // Unlocked, it stops like any other.
  keepExploreAudio(null);
  audio.paused = false;
  stopAllExploreMedia();
  assert.equal(audio.paused, true);
  videos = [];
});

test("another voice note the person plays pauses the kept one", () => {
  const kept = fakeAudio();
  const reply = fakeAudio();
  videos = [kept, reply];
  keepExploreAudio(kept);
  voiceCommentAudioHandlers.onPlay({ currentTarget: reply });
  assert.equal(kept.paused, true);
  assert.equal(reply.paused, false);
  voiceCommentAudioHandlers.onPause({ currentTarget: reply });
  keepExploreAudio(null);
  videos = [];
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("a clip that loops and asks for its sound stays silent until the recording ends", async () => {
  const video = fakeVideo({ volume: 1 });
  videos = [video];
  silenceVideosForRecording("mic-loop");
  assert.equal(video.muted, true);
  setVideoSound(video, true);
  assert.equal(video.muted, true);
  pauseOtherExploreMedia(video);
  assert.equal(video.muted, true);
  endRecordingSilence("mic-loop");
  assert.equal(video.muted, true, "not while the phone is still closing the microphone");
  await wait(420);
  assert.equal(video.muted, false);
  assert.equal(video.volume, 1);
});

test("recording again straight away keeps the video silent and remembers its own volume", async () => {
  const video = fakeVideo({ volume: 0.6 });
  videos = [video];
  silenceVideosForRecording("mic-twice");
  endRecordingSilence("mic-twice");
  await wait(100);
  silenceVideosForRecording("mic-twice");
  await wait(420);
  assert.equal(video.muted, true);
  endRecordingSilence("mic-twice");
  await wait(420);
  assert.equal(video.muted, false);
  assert.equal(video.volume, 0.6);
});

test("a clip the person muted stays muted after a recording", async () => {
  const video = fakeVideo({ volume: 1 });
  videos = [video];
  silenceVideosForRecording("mic-muted");
  setVideoSound(video, false);
  endRecordingSilence("mic-muted");
  await wait(420);
  assert.equal(video.muted, true);
});

test("without a recording a clip gets its sound at once", () => {
  const video = fakeVideo({ volume: 0.2 });
  video.muted = true;
  videos = [video];
  setVideoSound(video, true);
  assert.equal(video.muted, false);
  assert.equal(video.volume, 1);
});

test("a clip the phone stops for the microphone may start again; one stopped before may not", async () => {
  const running = fakeVideo();
  const stopped = fakeVideo();
  stopped.paused = true;
  videos = [running, stopped];
  silenceVideosForRecording("mic-stop");
  assert.equal(stoppedForMicrophone(running), false);
  running.paused = true;
  assert.equal(stoppedForMicrophone(running), true);
  assert.equal(stoppedForMicrophone(stopped), false);
  endRecordingSilence("mic-stop");
  await wait(420);
});
