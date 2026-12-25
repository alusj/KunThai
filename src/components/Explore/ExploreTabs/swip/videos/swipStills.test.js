import assert from "node:assert/strict";
import test from "node:test";

function fakeCanvas({ refuses = false } = {}) {
  return { width: 0, height: 0, drawn: [], getContext() { return { drawImage: (...args) => { if (refuses) throw new Error("no picture"); this.drawn.push(args); } }; } };
}
let refuses = false;
globalThis.document = { createElement: () => fakeCanvas({ refuses }) };
const { drawKeptSwipStill, keepSwipStill } = await import("./swipStills.js");

test("a clip slid back to shows its first picture, in its own shape", () => {
  keepSwipStill("a", "video a", 1080, 1920);
  const card = fakeCanvas();
  assert.equal(drawKeptSwipStill("a", card), true);
  assert.deepEqual([card.width, card.height, card.drawn.length], [360, 640, 1]);
  assert.equal(drawKeptSwipStill("never seen", fakeCanvas()), false);
});

test("only the last six are kept, the newest use counting", () => {
  for (const key of ["b", "c", "d", "e", "f"]) keepSwipStill(key, key, 100, 100);
  keepSwipStill("a", "again", 1080, 1920);
  keepSwipStill("g", "g", 100, 100);
  assert.equal(drawKeptSwipStill("b", fakeCanvas()), false);
  assert.equal(drawKeptSwipStill("a", fakeCanvas()), true);
  assert.equal(drawKeptSwipStill("g", fakeCanvas()), true);
});

test("a clip without a picture yet keeps nothing", () => {
  refuses = true;
  keepSwipStill("h", "h", 100, 100);
  keepSwipStill("i", "i", 0, 0);
  refuses = false;
  assert.equal(drawKeptSwipStill("h", fakeCanvas()), false);
  assert.equal(drawKeptSwipStill("i", fakeCanvas()), false);
});
