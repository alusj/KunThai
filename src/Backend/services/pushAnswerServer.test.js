import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { transform } from "esbuild";

// send-native-push and push-action as they run on the server, with a pretend
// database, Apple and Google: what each phone receives, and what its answer
// then asks the database to do.
const functions = new URL("../../../supabase/functions/", import.meta.url);
const [PERSON, TRIP, PUSH, CHAT, STORE, BUYER, REPLY] = [1, 2, 3, 4, 5, 6, 7].map((n) => `0000000${n}-0000-4000-8000-000000000000`);
const pem = (type, options) => generateKeyPairSync(type, options).privateKey.export({ type: "pkcs8", format: "pem" });

async function loadServer() {
  const folder = mkdtempSync(join(tmpdir(), "kunthai-push-"));
  const world = { rows: [], tables: {}, calls: [], answer: { data: { ok: true }, error: null } };
  const settings = {
    SUPABASE_URL: "https://project.test", SUPABASE_SERVICE_ROLE_KEY: "service-key",
    APNS_KEY_P8: pem("ec", { namedCurve: "P-256" }), APNS_KEY_ID: "key", APNS_TEAM_ID: "team",
    FCM_SERVICE_ACCOUNT_JSON: JSON.stringify({ project_id: "kunthai", client_email: "push@kunthai.test", private_key: pem("rsa", { modulusLength: 2048 }) }),
  };
  const handlers = [];
  globalThis.Deno = { env: { get: (name) => settings[name] }, serve: (handler) => handlers.push(handler) };
  globalThis.kunthaiPretendClient = () => ({
    rpc: async (name, args) => {
      if (name === "push_outbox_claim") return { data: world.rows.splice(0), error: null };
      world.calls.push([name, args]);
      return name === "push_outbox_record" ? { error: null } : world.answer;
    },
    from: (table) => {
      const query = {
        select: () => query, eq: () => query, gt: () => query, is: () => query,
        maybeSingle: async () => ({ data: world.tables[table]?.[0] || null, error: null }),
        then: (done) => done({ data: world.tables[table] || [], count: 1, error: null }),
      };
      return query;
    },
  });
  for (const name of ["_shared/pushActionToken", "send-native-push/index", "push-action/index"]) {
    const { code } = await transform(readFileSync(new URL(`${name}.ts`, functions), "utf8"), { loader: "ts", format: "esm" });
    writeFileSync(join(folder, `${name.replace("/", "-")}.mjs`), code
      .replace(/import \{ createClient \} from "npm:[^"]+";/, "const createClient = globalThis.kunthaiPretendClient;")
      .replace("../_shared/pushActionToken.ts", "./_shared-pushActionToken.mjs"));
  }
  await import(pathToFileURL(join(folder, "send-native-push-index.mjs")));
  await import(pathToFileURL(join(folder, "push-action-index.mjs")));
  const tokens = await import(pathToFileURL(join(folder, "_shared-pushActionToken.mjs")));
  rmSync(folder, { recursive: true, force: true });

  const [send, answer] = handlers;
  return {
    world, tokens,
    // Sends one push to one phone; resolves with what Apple or Google was given.
    async push(row, { platform, features = [] }) {
      const token = `${platform}-token`;
      world.tables.push_device_tokens = [{ token, features }];
      world.rows = [{ id: PUSH, user_id: PERSON, title: "", body: "", attempts: 1, devices: [{ token, platform }], ...row }];
      let sent = null;
      const real = globalThis.fetch;
      globalThis.fetch = async (url, init) => {
        if (String(url).includes("oauth2")) return Response.json({ access_token: "a", expires_in: 3600 });
        sent = JSON.parse(init.body);
        return Response.json({});
      };
      const wait = globalThis.setTimeout;
      globalThis.setTimeout = (done, ms, ...rest) => wait(done, ms === 1000 ? 0 : ms, ...rest);
      try {
        const response = await send(new Request("https://x.test", { method: "POST", headers: { Authorization: "Bearer service-key" } }));
        assert.equal((await response.json()).delivered, 1);
      } finally {
        globalThis.fetch = real;
        globalThis.setTimeout = wait;
      }
      return sent.message || sent;
    },
    async answer(body, result = { data: { ok: true }, error: null }) {
      world.calls = [];
      world.answer = result;
      const response = await answer(new Request("https://x.test", { method: "POST", body: JSON.stringify(body) }));
      return { status: response.status, body: await response.json(), calls: world.calls };
    },
  };
}

const server = await loadServer();
const phone = (platform) => server.tokens.deviceTag(`${platform}-token`);
const request = { kind: "urride_request", route: `urride:trip:${TRIP}`, title: "New booking request", body: "x" };
const message = { kind: "messages", route: `conversation:${CHAT}`, title: "Ama", body: "Are you there?" };

test("a ride request carries its own Accept for each phone, and older phones ignore it", async () => {
  server.world.tables.transport_trips = [{ id: TRIP, status: "requested", passenger_id: BUYER, passenger_name: "Aminata", pickup_label: "Lumley", destination_label: "Congo Town", trip_type: "ride" }];
  const iphone = await server.push(request, { platform: "ios" });
  assert.equal(iphone.aps.category, "KT_RIDE_REQUEST");
  assert.equal(iphone.aps.alert.title, "Aminata wants to book you");
  const galaxy = await server.push(request, { platform: "android", features: ["trip_actions"] });
  assert.equal(galaxy.data.kt_actions, "request");
  assert.notEqual(galaxy.data.kt_accept_token, iphone.kt_accept_token);

  const accepted = await server.answer({ token: galaxy.data.kt_accept_token }, { data: { ok: true, name: "Aminata", place: "Lumley", delivery: false, scheduled_at: null }, error: null });
  assert.deepEqual(accepted.calls, [["push_trip_accept", { p_trip: TRIP, p_user: PERSON, p_device: await phone("android") }]]);
  assert.deepEqual(accepted.body, { ok: true, name: "Aminata", place: "Lumley", delivery: false, scheduled_at: null, reason: null });
  const late = await server.answer({ token: iphone.kt_accept_token }, { data: { ok: false, reason: "taken" }, error: null });
  assert.deepEqual([late.status, late.body], [200, { ok: false, reason: "taken" }]);
  const declined = await server.answer({ token: iphone.kt_action_token });
  assert.deepEqual(declined.calls, [["push_trip_action", { p_action: "decline", p_trip: TRIP, p_user: PERSON }]]);

  // Someone else took it before the push went out: no buttons at all.
  server.world.tables.transport_trips[0].status = "accepted";
  const gone = await server.push(request, { platform: "ios" });
  assert.equal(gone.aps.category, undefined);
  assert.equal(gone.kt_accept_token, undefined);
});

test("a chat message can be answered and marked as read; only new Android builds get it as data", async () => {
  const iphone = await server.push(message, { platform: "ios" });
  assert.equal(iphone.aps.category, "KT_MESSAGE");
  assert.equal(iphone.aps["thread-id"], message.route);
  const older = await server.push(message, { platform: "android", features: ["message_receipts", "trip_actions"] });
  assert.equal(older.notification.title, "Ama");
  assert.deepEqual(Object.keys(older.data).sort(), ["kind", "kt_receipt_token", "kt_receipt_url", "route"]);
  const { data, notification } = await server.push(message, { platform: "android", features: ["message_answers", "message_receipts", "trip_actions"] });
  assert.equal(notification, undefined);
  assert.deepEqual([data.title, data.body, data.kt_actions, data.kt_tag, data.kt_channel], ["Ama", "Are you there?", "chat", message.route, "kunthai_messages"]);
  assert.ok(data.kt_receipt_token);
  assert.ok(Object.values(data).every((value) => typeof value === "string"));

  const token = data.kt_chat_token;
  const base = { p_outbox: PUSH, p_user: PERSON, p_device: await phone("android") };
  const replied = await server.answer({ token, text: "  On my way ", id: REPLY });
  assert.deepEqual(replied.calls, [["push_message_answer", { p_action: "reply", ...base, p_text: "On my way", p_reply: REPLY }]]);
  assert.deepEqual(replied.body, { ok: true, reason: null });
  const read = await server.answer({ token });
  assert.deepEqual(read.calls, [["push_message_answer", { p_action: "read", ...base, p_text: null, p_reply: null }]]);
  for (const bad of [{ text: " ", id: REPLY }, { text: "Hi" }, { text: "x".repeat(4001), id: REPLY }]) {
    const refused = await server.answer({ token, ...bad });
    assert.deepEqual([refused.body, refused.calls], [{ ok: false, reason: "invalid" }, []]);
  }
  assert.equal((await server.answer({ token }, { data: null, error: { code: "XX000" } })).status, 500);

  for (const route of [`urmall:messages:${STORE}`, `urmall:business-messages:${STORE}:${BUYER}`]) {
    assert.ok((await server.push({ ...message, kind: "urmall_message", route }, { platform: "ios" })).kt_chat_token, route);
  }
  // A request to chat is answered inside KunThai, where it can be refused.
  for (const row of [{ body: "Sent you a message request" }, { route: "messages" }]) {
    const plain = await server.push({ ...message, ...row }, { platform: "ios" });
    assert.deepEqual([plain.aps.category, plain.kt_chat_token], [undefined, undefined]);
  }
});

test("a token only does what it was signed for", async () => {
  const { signPushActionToken: sign, verifyPushActionToken: verify } = server.tokens;
  const claims = { a: "chat", t: PUSH, u: PERSON, e: Math.floor(Date.now() / 1000) + 60, d: await phone("ios") };
  assert.deepEqual(await verify(await sign(claims, "s"), "s"), claims);
  assert.equal(await verify(await sign(claims, "s"), "other"), null);
  assert.equal(await verify(await sign({ ...claims, e: 1 }, "s"), "s"), null);
  for (const d of [undefined, "", "not a phone"]) assert.equal(await verify(await sign({ ...claims, d }, "s"), "s"), null);
  assert.equal(await verify(await sign({ ...claims, a: "delete" }, "s"), "s"), null);
  const [, , signature] = (await sign(claims, "s")).split(".");
  const [head, payload] = (await sign({ ...claims, u: BUYER }, "s")).split(".");
  assert.equal(await verify(`${head}.${payload}.${signature}`, "s"), null);
  assert.equal((await server.answer({ token: "v1.x.y" })).status, 401);
});
