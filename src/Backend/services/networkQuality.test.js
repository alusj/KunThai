import assert from "node:assert/strict";
import test from "node:test";

import { barsForLevel, classifyNetworkQuality, isWorseLevel, levelForTime } from "./networkQuality.js";

test("response times map to Strong, Good, Slow and Poor", () => {
  assert.equal(levelForTime(180), "strong");
  assert.equal(levelForTime(499), "strong");
  assert.equal(levelForTime(800), "good");
  assert.equal(levelForTime(1800), "slow");
  assert.equal(levelForTime(2500), "poor");
  assert.equal(levelForTime(6000), "poor");
});

test("no reading yet is Checking, and a phone without a connection is Offline", () => {
  assert.equal(classifyNetworkQuality({ samples: [] }), "checking");
  assert.equal(classifyNetworkQuality({ online: false, samples: [200, 200] }), "offline");
});

test("the faster of the first two checks counts, since the first sets up the connection", () => {
  assert.equal(classifyNetworkQuality({ samples: [1400, 220] }), "strong");
});

test("one slow spike among good checks does not lower the level", () => {
  assert.equal(classifyNetworkQuality({ samples: [200, 3000, 240] }), "strong");
});

test("failed checks lower the level, and two in a row read as Offline", () => {
  assert.equal(classifyNetworkQuality({ samples: [200, null] }), "slow");
  assert.equal(classifyNetworkQuality({ samples: [200, null, 210] }), "slow");
  assert.equal(classifyNetworkQuality({ samples: [200, null, null] }), "offline");
  assert.equal(classifyNetworkQuality({ samples: [null] }), "poor");
});

test("the phone's own speed estimate can only lower the level", () => {
  assert.equal(classifyNetworkQuality({ samples: [200], effectiveType: "2g" }), "slow");
  assert.equal(classifyNetworkQuality({ samples: [200], effectiveType: "slow-2g" }), "poor");
  assert.equal(classifyNetworkQuality({ samples: [200], downlink: 0.3 }), "slow");
  assert.equal(classifyNetworkQuality({ samples: [3000], effectiveType: "4g", downlink: 10 }), "poor");
});

test("bars and getting-worse follow the level order", () => {
  assert.deepEqual(["offline", "poor", "slow", "good", "strong", "checking"].map(barsForLevel), [0, 1, 2, 3, 4, 0]);
  assert.equal(isWorseLevel("slow", "strong"), true);
  assert.equal(isWorseLevel("strong", "slow"), false);
  assert.equal(isWorseLevel("slow", "checking"), false);
});
