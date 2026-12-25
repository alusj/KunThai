import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { ACCOUNT_COPY_KEYS, ACCOUNT_SESSION_KEYS, DEVICE_ACCOUNT_KEY, claimDeviceForAccount, savedAccountId } from "./deviceAccountGuard.js";

function memoryStorage(entries = {}) {
  const map = new Map(Object.entries(entries));
  return {
    get length() { return map.size; },
    key: (index) => [...map.keys()][index] ?? null,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}
const everything = () => Object.fromEntries(ACCOUNT_COPY_KEYS.map((key) => [key, "old account"]));

test("after a switch, nothing of the previous account is left for a screen to read", () => {
  const local = memoryStorage({
    ...everything(),
    [DEVICE_ACCOUNT_KEY]: "account-a",
    "sb-project-auth-token": JSON.stringify({ access_token: "t", user: { id: "account-b" } }),
    "marketplace-buyer-addresses": "kept: only on this phone",
    "kunthai.urmall.productDraft": "kept: a draft",
  });
  const session = memoryStorage(Object.fromEntries(ACCOUNT_SESSION_KEYS.map((key) => [key, "x"])));

  assert.equal(claimDeviceForAccount(savedAccountId(local), { local, session }), true);
  ACCOUNT_COPY_KEYS.forEach((key) => assert.equal(local.getItem(key), null, key));
  ACCOUNT_SESSION_KEYS.forEach((key) => assert.equal(session.getItem(key), null, key));
  assert.equal(local.getItem(DEVICE_ACCOUNT_KEY), "account-b");
  assert.ok(local.getItem("marketplace-buyer-addresses"));
  assert.ok(local.getItem("kunthai.urmall.productDraft"));
});

test("the same account, an update from an older version, or signed out: nothing is dropped", () => {
  const same = memoryStorage({ ...everything(), [DEVICE_ACCOUNT_KEY]: "account-a" });
  assert.equal(claimDeviceForAccount("account-a", { local: same }), false);
  assert.equal(same.getItem(ACCOUNT_COPY_KEYS[0]), "old account");

  const updated = memoryStorage(everything());
  assert.equal(claimDeviceForAccount("account-a", { local: updated }), false);
  assert.equal(updated.getItem(ACCOUNT_COPY_KEYS[0]), "old account");
  assert.equal(updated.getItem(DEVICE_ACCOUNT_KEY), "account-a");

  const signedOut = memoryStorage({ ...everything(), [DEVICE_ACCOUNT_KEY]: "account-a" });
  assert.equal(claimDeviceForAccount(savedAccountId(signedOut), { local: signedOut }), false);
  assert.equal(signedOut.getItem(DEVICE_ACCOUNT_KEY), "account-a");
});

test("the guard is the first thing the app runs", () => {
  const main = readFileSync(new URL("../../main.jsx", import.meta.url), "utf8");
  const firstImport = main.match(/^import .*$/m)[0];
  assert.match(firstImport, /deviceAccountStart/);
  const guard = readFileSync(new URL("./deviceAccountGuard.js", import.meta.url), "utf8");
  assert.doesNotMatch(guard, /^import /m);
});
