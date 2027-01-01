import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRateLimits, requestIp } from "./rateLimit.js";

function fakeClient(answers) {
  const calls = [];
  return {
    calls,
    rpc: async (name, args) => {
      calls.push({ name, args });
      const next = answers.shift();
      if (next instanceof Error) throw next;
      return next;
    },
  };
}

test("passes when every rule is within its limit", async () => {
  const client = fakeClient([{ data: true }, { data: true }]);
  const result = await checkRateLimits([
    { bucket: "a", subject: "u1", windowSeconds: 60, max: 5 },
    { bucket: "b", subject: "1.2.3.4", windowSeconds: 60, max: 9 },
  ], { client });
  assert.equal(result.ok, true);
  assert.equal(client.calls.length, 2);
  assert.equal(client.calls[0].name, "kunthai_rate_limit_hit");
  assert.deepEqual(client.calls[0].args, { p_bucket: "a", p_subject: "u1", p_window_seconds: 60, p_max: 5 });
});

test("stops at the first rule over its limit", async () => {
  const client = fakeClient([{ data: false }, { data: true }]);
  const result = await checkRateLimits([
    { bucket: "a", subject: "u1", windowSeconds: 120, max: 5 },
    { bucket: "b", subject: "ip", windowSeconds: 60, max: 9 },
  ], { client });
  assert.equal(result.ok, false);
  assert.equal(result.retryAfterSeconds, 120);
  assert.equal(client.calls.length, 1);
});

test("allows when the database errors, has no client, or the subject is empty", async () => {
  assert.equal((await checkRateLimits([{ bucket: "a", subject: "u", windowSeconds: 1, max: 1 }], { client: fakeClient([{ error: { code: "x" } }]) })).ok, true);
  assert.equal((await checkRateLimits([{ bucket: "a", subject: "u", windowSeconds: 1, max: 1 }], { client: fakeClient([new Error("down")]) })).ok, true);
  assert.equal((await checkRateLimits([{ bucket: "a", subject: "u", windowSeconds: 1, max: 1 }], { client: null })).ok, true);
  const client = fakeClient([]);
  assert.equal((await checkRateLimits([{ bucket: "a", subject: "", windowSeconds: 1, max: 1 }], { client })).ok, true);
  assert.equal(client.calls.length, 0);
});

test("reads the caller IP from Vercel's headers first", () => {
  assert.equal(requestIp({ headers: { "x-vercel-forwarded-for": "9.9.9.9", "x-forwarded-for": "1.1.1.1, 2.2.2.2" } }), "9.9.9.9");
  assert.equal(requestIp({ headers: { "x-forwarded-for": "1.1.1.1, 2.2.2.2" } }), "1.1.1.1");
  assert.equal(requestIp({ headers: {}, socket: { remoteAddress: "3.3.3.3" } }), "3.3.3.3");
});

test("failClosed refuses when the count can't be checked", async () => {
  const rules = [{ bucket: "paid", subject: "all", windowSeconds: 60, max: 5 }];
  const quiet = console.warn;
  console.warn = () => {};
  try {
    for (const answer of [{ error: { code: "X" } }, new Error("down")]) {
      assert.equal((await checkRateLimits(rules, { client: fakeClient([answer]), failClosed: true })).ok, false);
    }
    assert.equal((await checkRateLimits(rules, { client: null, failClosed: true })).ok, false);
    assert.equal((await checkRateLimits(rules, { client: fakeClient([{ data: true }]), failClosed: true })).ok, true);
  } finally {
    console.warn = quiet;
  }
});
