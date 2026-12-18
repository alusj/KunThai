import assert from "node:assert/strict";
import test from "node:test";

import { chooseSheetStop, partStopOffset } from "./commentSheetStops.js";

const height = 780;
const rest = 290;

test("a sheet let go close to where it rests stays there", () => {
  assert.equal(chooseSheetStop({ y: rest + 40, rest, height }), "part");
  assert.equal(chooseSheetStop({ y: rest - 60, rest, height }), "part");
  assert.equal(chooseSheetStop({ y: 20, rest, height }), "full");
});

test("pulling a part-height sheet well down closes it", () => {
  assert.equal(chooseSheetStop({ y: rest + 170, rest, height }), "close");
});

test("a quick flick down closes it, a quick flick up opens it fully", () => {
  assert.equal(chooseSheetStop({ y: rest + 30, velocity: 1.2, rest, height }), "close");
  assert.equal(chooseSheetStop({ y: rest - 30, velocity: -1.4, rest, height }), "full");
});

test("a flick down from full height drops to the part stop, not closed", () => {
  assert.equal(chooseSheetStop({ y: 60, velocity: 0.9, rest, height }), "part");
});

test("a sheet with only its full stop closes or springs back", () => {
  assert.equal(chooseSheetStop({ y: 90, rest: 0, height }), "full");
  assert.equal(chooseSheetStop({ y: 180, rest: 0, height }), "close");
  assert.equal(chooseSheetStop({ y: 40, velocity: 1, rest: 0, height }), "close");
});

test("the part stop is skipped when it is barely shorter than the full sheet", () => {
  assert.equal(partStopOffset({ sheetHeight: 785, viewHeight: 844, fraction: 0.6 }), 279);
  assert.equal(partStopOffset({ sheetHeight: 785, viewHeight: 844, fraction: 0.9 }), 0);
  assert.equal(partStopOffset({ sheetHeight: 785, viewHeight: 844, fraction: 1 }), 0);
  // Never shorter than 360 px, so a small phone still shows a few comments.
  assert.equal(partStopOffset({ sheetHeight: 520, viewHeight: 568, fraction: 0.6 }), 160);
});
