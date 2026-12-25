import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

// Exercise the actual notification reader against deferred, account-scoped
// query results without requiring a live recipient or sending a notification.
const account = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const thread = "00000000-0000-4000-8000-000000000003";
const space = "00000000-0000-4000-8000-000000000004";
const rows = [{ id: "message", conversation_id: thread, sender_id: other, body: "latest" }];
const storage = new Map();
globalThis.localStorage = {
  get length() { return storage.size; },
  key: (index) => Array.from(storage.keys())[index],
  getItem: (key) => storage.get(key) || null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = { dispatchEvent() {}, setTimeout() {}, clearTimeout() {} };
let readRows;
let conversation;
globalThis.__chatDb = {
  auth: { getSession: async () => ({ data: { session: { user: { id: account } } } }) },
  rpc: () => readRows(),
  from: (table) => ({
    select() { return this; },
    eq() { return this; },
    maybeSingle: async () => ({ data: conversation }),
    in: async () => ({ data: table === "explore_profiles" ? [{ user_id: other, display_name: "Jay" }] : [] }),
  }),
};
const bundle = await build({
  stdin: {
    contents: 'export { prefetchConversationMessages, requestConversationOpen, takePrefetchedMessagePage, clearExploreMessageCache, fetchNotificationConversation } from "./messageService.js";',
    resolveDir: fileURLToPath(new URL("./", import.meta.url)),
  },
  bundle: true, write: false, platform: "neutral", mainFields: ["module", "main"], format: "esm", logLevel: "silent",
  plugins: [{
    name: "chat-fixtures",
    setup(builder) {
      const stubs = {
        supabaseClient: "export default globalThis.__chatDb;",
        mediaService: "export const dataUrlToBlob = null, uploadMediaDataUrl = null;",
        spaceService: "export const normalizeSpaceResponsibilities = null;",
        identityService: 'export const SPACE_IDENTITY_TYPE = "space";',
      };
      builder.onResolve({ filter: /\/(supabaseClient|mediaService|spaceService|identityService)$/ }, ({ path }) => ({
        path: path.split("/").at(-1), namespace: "stub",
      }));
      builder.onLoad({ filter: /.*/, namespace: "stub" }, ({ path }) => ({ contents: stubs[path] }));
    },
  }],
});
const service = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);

test("a push read persists only in the consuming account and Space", async () => {
  readRows = async () => ({ data: rows });
  const saved = service.prefetchConversationMessages(thread);
  await saved.promise;
  assert.equal(storage.size, 0);
  service.requestConversationOpen(thread, saved);
  assert.equal(await service.takePrefetchedMessagePage(thread, other, other), null);
  assert.equal(storage.size, 0);
  service.requestConversationOpen(thread, saved);
  const key = `${account}-space-${space}`;
  assert.equal((await service.takePrefetchedMessagePage(thread, account, key)).messages[0].body, "latest");
  assert.deepEqual([...storage.keys()], [`explore-message-items-${key}`]);
  service.clearExploreMessageCache();
});

test("sign-out discards a push read still in flight", async () => {
  let resolveRows;
  readRows = () => new Promise((resolve) => { resolveRows = resolve; });
  const saved = service.prefetchConversationMessages(thread);
  service.requestConversationOpen(thread, saved);
  const consuming = service.takePrefetchedMessagePage(thread, account, account);
  await Promise.resolve();
  service.clearExploreMessageCache();
  resolveRows({ data: rows });
  assert.equal(await consuming, null);
  assert.equal(storage.size, 0);
});

test("a direct tap resolves the intended inbox without fetching the inbox list", async () => {
  conversation = { id: thread, participant_ids: [account, other] };
  const direct = await service.fetchNotificationConversation(thread, account, space);
  assert.equal(direct.id, thread);
  assert.equal(direct.participants[other].displayName, "Jay");
  conversation = { id: thread, participant_ids: [other], space_id: space };
  const team = await service.fetchNotificationConversation(thread, account);
  assert.equal(team.spaceInbox, true);
  assert.equal(team.counterpart.userId, other);
  const customer = await service.fetchNotificationConversation(thread, other);
  assert.equal(customer.counterpart.spaceId, space);
  assert.equal(customer.spaceInbox, undefined);
  conversation = null;
  assert.equal(await service.fetchNotificationConversation(thread, account), null);
});
