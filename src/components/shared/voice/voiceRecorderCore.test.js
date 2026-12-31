import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";

import { createVoiceRecorder, PAINT_MS } from "./voiceRecorderCore.js";

// A microphone that opens when the test says so, and a recorder with one
// second of sound for every second it runs.
function setup(options = {}) {
  const log = [];
  const mics = [];
  const asked = [];
  const states = [];
  const open = () => new Promise((resolve, reject) => {
    asked.push({
      give() {
        const mic = { live: true, getTracks: () => [{ stop: () => { mic.live = false; } }] };
        mics.push(mic);
        resolve(mic);
        return mic;
      },
      refuse: () => reject(Object.assign(new Error("no"), { name: "NotAllowedError" })),
    });
  });
  const createRecorder = (stream) => {
    if (options.broken?.(stream)) throw new Error("no recorder");
    const recorder = {
      state: "inactive", mimeType: "audio/mp4;codecs=mp4a.40.2",
      start() { this.state = "recording"; },
      pause() { this.state = "paused"; },
      resume() { this.state = "recording"; },
      stop() {
        this.state = "inactive";
        this.ondataavailable({ data: new Blob(["sound"]) });
        if (!options.silentStop) queueMicrotask(() => this.onstop?.());
      },
    };
    options.recorders?.push(recorder);
    return recorder;
  };
  const voice = createVoiceRecorder({
    openMicrophone: open,
    createRecorder,
    boost: options.boost,
    maxSeconds: options.maxSeconds,
    onChange: (state) => states.push(state.phase),
    onBegin: () => log.push("begin"),
    onEnd: () => log.push("end"),
    onFail: (reason) => log.push(`fail ${reason}`),
    onSaved: ({ mimeType, seconds, blob }) => { log.push(`saved ${seconds}s ${mimeType} ${blob.size > 0}`); },
    onSilence: (on) => log.push(on ? "quiet" : "sound"),
  });
  return { asked, log, mics, states, voice };
}

const settle = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};
const pass = async (ms) => {
  mock.timers.tick(ms);
  await settle();
};

beforeEach(() => mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_000_000 }));
afterEach(() => mock.timers.reset());

test("the tap answers before the microphone is even asked for", async () => {
  const { asked, log, voice } = setup();
  voice.toggle();
  assert.equal(voice.state.phase, "opening");
  assert.equal(asked.length, 0);
  await pass(PAINT_MS);
  assert.equal(asked.length, 1);
  assert.deepEqual(log, ["quiet"]);
});

test("the clock counts only what is recorded", async () => {
  const { asked, log, mics, voice } = setup();
  voice.start();
  await pass(PAINT_MS);
  await pass(1800);
  assert.equal(voice.state.seconds, 0);
  asked[0].give();
  await settle();
  assert.equal(voice.state.phase, "recording");
  await pass(3000);
  assert.equal(voice.state.seconds, 3);
  voice.stop();
  assert.equal(voice.state.phase, "saving", "Stop answers at once");
  await settle();
  assert.equal(voice.state.phase, "idle");
  assert.equal(mics[0].live, false);
  assert.deepEqual(log, ["quiet", "begin", "sound", "end", "saved 3s audio/mp4 true"]);
});

test("the microphone waits until the screen has been drawn", async () => {
  const frames = [];
  globalThis.requestAnimationFrame = (next) => frames.push(next);
  globalThis.cancelAnimationFrame = () => {};
  try {
    const { asked, voice } = setup();
    voice.start();
    await pass(30);
    frames.shift()();
    await pass(0);
    assert.equal(asked.length, 0, "the first frame is only being drawn");
    frames.shift()();
    await pass(1);
    assert.equal(asked.length, 1);
    await pass(PAINT_MS);
    assert.equal(asked.length, 1);
  } finally {
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  }
});

test("a second tap while the microphone opens gives it up", async () => {
  const { asked, log, voice } = setup();
  voice.toggle();
  await pass(PAINT_MS);
  voice.toggle();
  assert.equal(voice.state.phase, "idle");
  const mic = asked[0].give();
  await settle();
  assert.equal(mic.live, false);
  assert.deepEqual(log, ["quiet", "sound"]);
});

test("off and on again while it opens uses the microphone that is coming", async () => {
  const { asked, mics, voice } = setup();
  voice.toggle();
  await pass(PAINT_MS);
  voice.toggle();
  voice.toggle();
  await pass(PAINT_MS);
  assert.equal(asked.length, 1);
  asked[0].give();
  await settle();
  assert.equal(voice.state.phase, "recording");
  assert.deepEqual(mics.map((mic) => mic.live), [true]);
});

test("a refused microphone says so and brings the sound back", async () => {
  const { asked, log, voice } = setup();
  voice.start();
  await pass(PAINT_MS);
  asked[0].refuse();
  await settle();
  assert.equal(voice.state.phase, "idle");
  assert.deepEqual(log, ["quiet", "sound", "fail blocked"]);
});

test("too short, thrown away, and leaving the screen keep nothing", async () => {
  const short = setup();
  short.voice.start();
  await pass(PAINT_MS);
  short.asked[0].give();
  await settle();
  await pass(400);
  short.voice.stop();
  await settle();
  assert.equal(short.log.at(-1), "fail short");

  for (const leave of ["stop", "dispose"]) {
    const { asked, log, mics, voice } = setup();
    voice.start();
    await pass(PAINT_MS);
    asked[0].give();
    await settle();
    await pass(2000);
    voice[leave]({ discard: true });
    await settle();
    assert.equal(mics[0].live, false);
    assert.deepEqual(log, ["quiet", "begin", "sound", "end"]);
  }
});

test("a pause does not count, and a long one stops at the limit", async () => {
  const { asked, log, voice } = setup({ maxSeconds: 5 });
  voice.start();
  await pass(PAINT_MS);
  asked[0].give();
  await settle();
  await pass(2000);
  voice.pause();
  assert.equal(voice.state.paused, true);
  await pass(9000);
  assert.equal(voice.state.seconds, 2);
  voice.resume();
  await pass(1000);
  assert.equal(voice.state.seconds, 3);
  await pass(2000);
  await settle();
  assert.equal(log.at(-1), "saved 5s audio/mp4 true");
});

test("a recorder that never answers Stop is not waited for", async () => {
  const { asked, log, voice } = setup({ silentStop: true });
  voice.start();
  await pass(PAINT_MS);
  asked[0].give();
  await settle();
  await pass(2000);
  voice.stop();
  await pass(4000);
  assert.equal(voice.state.phase, "idle");
  assert.equal(log.at(-1), "saved 2s audio/mp4 true");
});

test("a phone that ends the recording itself keeps what was said", async () => {
  const recorders = [];
  const { asked, log, voice } = setup({ recorders });
  voice.start();
  await pass(PAINT_MS);
  asked[0].give();
  await settle();
  await pass(4000);
  recorders[0].stop();
  await settle();
  assert.equal(voice.state.phase, "idle");
  assert.equal(log.at(-1), "saved 4s audio/mp4 true");
});

test("a louder voice that cannot be recorded falls back to the plain microphone", async () => {
  const louder = { name: "louder" };
  let closed = 0;
  const { asked, voice } = setup({
    boost: async () => ({ stream: louder, close: () => { closed += 1; } }),
    broken: (stream) => stream === louder,
  });
  voice.start();
  await pass(PAINT_MS);
  asked[0].give();
  await settle();
  assert.equal(voice.state.phase, "recording");
  assert.equal(closed, 1);
});

test("no recorder at all closes the microphone", async () => {
  const { asked, log, mics, voice } = setup({ broken: () => true });
  voice.start();
  await pass(PAINT_MS);
  asked[0].give();
  await settle();
  assert.equal(mics[0].live, false);
  assert.deepEqual(log, ["quiet", "sound", "fail unsupported"]);
});
