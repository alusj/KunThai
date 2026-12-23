import assert from "node:assert/strict";
import test from "node:test";

const events = [];
let suspended = 0;
globalThis.window = {
  dispatchEvent: (event) => events.push(event.type),
  addEventListener: () => {},
  removeEventListener: () => {},
  __ktSuspendSoundEffects: () => {
    suspended += 1;
  },
};
const session = { type: "auto" };
let nextStream = null;
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: {
    audioSession: session,
    mediaDevices: {
      getUserMedia: async () => {
        if (!nextStream) throw Object.assign(new Error("blocked"), { name: "NotAllowedError" });
        return nextStream;
      },
    },
  },
});

const {
  openVoiceMicrophone,
  prepareVoicePlayback,
  resetVoiceAudioSessionForTests,
  voiceCaptureActive,
} = await import("./voiceAudioSession.js");

function fakeTrack() {
  return {
    readyState: "live",
    stopCalls: 0,
    stop() {
      this.stopCalls += 1;
      this.readyState = "ended";
    },
    addEventListener() {},
  };
}

function fakeStream(tracks) {
  return { getTracks: () => tracks };
}

test("the session records while the mic is open and goes back to the speaker once every track stops", async () => {
  resetVoiceAudioSessionForTests();
  session.type = "auto";
  suspended = 0;
  events.length = 0;
  const tracks = [fakeTrack(), fakeTrack()];
  nextStream = fakeStream(tracks);
  const stream = await openVoiceMicrophone({ audio: true });
  assert.equal(session.type, "play-and-record");
  assert.equal(voiceCaptureActive(), true);
  stream.getTracks()[0].stop();
  assert.equal(session.type, "play-and-record");
  stream.getTracks()[1].stop();
  assert.equal(tracks[1].stopCalls, 1);
  assert.equal(session.type, "playback");
  assert.equal(voiceCaptureActive(), false);
  assert.equal(suspended, 1);
  // Opening it tells a playing voice post to pause.
  assert.deepEqual(events, ["kt-voice-capture-start", "kt-voice-audio-reset"]);
  // Stopping again changes nothing.
  stream.getTracks()[1].stop();
  assert.equal(suspended, 1);
});

test("a blocked microphone puts the session back at once", async () => {
  resetVoiceAudioSessionForTests();
  session.type = "auto";
  nextStream = null;
  await assert.rejects(openVoiceMicrophone({ audio: true }));
  assert.equal(session.type, "playback");
  assert.equal(voiceCaptureActive(), false);
});

test("playing a note returns to the speaker, but not in the middle of a recording", async () => {
  resetVoiceAudioSessionForTests();
  nextStream = fakeStream([fakeTrack()]);
  const stream = await openVoiceMicrophone({ audio: true });
  prepareVoicePlayback();
  assert.equal(session.type, "play-and-record");
  stream.getTracks()[0].stop();
  session.type = "play-and-record";
  prepareVoicePlayback();
  assert.equal(session.type, "playback");
});
