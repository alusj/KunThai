import assert from "node:assert/strict";
import test from "node:test";

function phone() {
  const kept = new Map();
  globalThis.localStorage = {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => kept.set(key, value),
    removeItem: (key) => kept.delete(key),
  };
}
let page = 0;
const freshPage = () => import(`./tapAfterRestart.js?page=${(page += 1)}`);

test("a tap just before or after the restart is opened by the fresh start, once", async () => {
  phone();
  const before = await freshPage();
  before.noteTap({ route: "conversation:c1", url: "" }, 1_000);
  before.keepTapForRestart(1_500);
  const after = await freshPage();
  assert.deepEqual(after.takeTapAfterRestart(3_000), { route: "conversation:c1", url: "" });
  assert.equal(after.takeTapAfterRestart(3_100), null);

  const old = await freshPage();
  old.keepTapForRestart(10_000);
  old.noteTap({ route: "urride:book", url: "" }, 10_200);
  assert.equal((await freshPage()).takeTapAfterRestart(12_000).route, "urride:book");
});

test("an ordinary tap, an old one and a slow restart leave nothing behind", async () => {
  phone();
  const one = await freshPage();
  one.noteTap({ route: "orders" }, 1_000);
  assert.equal((await freshPage()).takeTapAfterRestart(1_200), null, "no restart");
  one.keepTapForRestart(60_000);
  assert.equal((await freshPage()).takeTapAfterRestart(60_500), null, "opened long before");
  one.noteTap({ route: "orders" }, 60_600);
  assert.equal((await freshPage()).takeTapAfterRestart(200_000), null, "found much later");
});
