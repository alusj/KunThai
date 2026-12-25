import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { voiceConstraints } from "./voiceBoost.js";

const ANDROID = "Mozilla/5.0 (Linux; Android 15; SM-A065F; wv) AppleWebKit/537.36 Chrome/142.0 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";

test("Android records without call mode; an iPhone records as before", () => {
  assert.deepEqual(voiceConstraints(ANDROID).audio, { echoCancellation: false, noiseSuppression: true, autoGainControl: true });
  assert.deepEqual(voiceConstraints(IPHONE).audio, { echoCancellation: true, noiseSuppression: true, autoGainControl: true });
});

test("a playing voice note pauses when the microphone opens", () => {
  const player = readFileSync(new URL("./VoiceNotePlayer.jsx", import.meta.url), "utf8");
  assert.match(player, /onVoiceCaptureStart\(\(\) => \{\s+audioRef\.current\?\.pause\(\);/);
});
