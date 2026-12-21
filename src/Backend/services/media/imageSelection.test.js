import test from "node:test";
import assert from "node:assert/strict";
import { imageSelection } from "./imageSelection.js";

test("each screen stops at its own limit and reopens after removal", () => {
  for (const max of [1, 4, 6, 8]) {
    assert.equal(imageSelection(max, max).disabled, true);
    assert.equal(imageSelection(max, max + 1).disabled, true);
    assert.equal(imageSelection(max, max - 1).disabled, false);
    assert.equal(imageSelection(max, max - 1).multiple, false);
    assert.equal(imageSelection(max, 0, true).disabled, true);
  }
});

test("both native pickers receive the remaining slots", (t) => {
  let sent;
  globalThis.window = { webkit: { messageHandlers: { ktVideoPick: { postMessage: msg => { sent = msg; } } } } };
  t.after(() => { delete globalThis.window; });
  imageSelection(6, 4).onClickCapture({});
  assert.equal(sent.photoLimit, 2);
  assert.equal(window.ktPhotoSelection.remaining, 2);
});

test("excess files never reach the upload handler", (t) => {
  const old = globalThis.DataTransfer;
  globalThis.DataTransfer = class {
    files = [];
    items = { add: file => this.files.push(file) };
  };
  t.after(() => { globalThis.DataTransfer = old; });
  const input = { files: [1, 2, 3, 4] };
  imageSelection(4, 2).onChangeCapture({ currentTarget: input });
  assert.deepEqual(input.files, [1, 2]);
  let stopped = false;
  imageSelection(4, 4).onChangeCapture({ currentTarget: input, stopPropagation: () => { stopped = true; } });
  assert.ok(stopped);
});
