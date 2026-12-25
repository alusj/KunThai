import assert from "node:assert/strict";
import test from "node:test";

import {
  buildMessageMediaPath,
  conversationCacheSlot,
  conversationSection,
  conversationTopicFields,
  isDirectConversationWith,
  splitMessageSections,
  topicSides,
  newMessageCount,
  withArrivedMessages,
  unreadTotal,
  filterBlockedConversations,
  filterBlockedMessages,
  isBlockedMessageError,
  isPrivateMediaRef,
  locationMessageParts,
  mediaExtension,
  mergeMessagePages,
  messagePreviewParts,
  normalizeInboxRow,
  openingConversationMessages,
  reconcileLatestMessagePage,
  oldestMessageCursor,
  privateMediaPath,
  signedUrlIsFresh,
  toPrivateMediaRef,
} from "./messageInboxModels.js";

const CONVERSATION = "10000000-0000-4000-8000-000000000001";
const ME = "00000000-0000-4000-8000-0000000000a1";
const THEM = "00000000-0000-4000-8000-0000000000b2";

test("private media paths put the conversation, then the sender, first", () => {
  const path = buildMessageMediaPath({ conversationId: CONVERSATION, userId: ME, type: "audio", mimeType: "audio/webm;codecs=opus", stamp: "1-abc" });
  assert.equal(path, `${CONVERSATION}/${ME}/audio-1-abc.webm`);
  assert.equal(buildMessageMediaPath({ conversationId: "local__id", userId: ME }), "");
  assert.equal(mediaExtension("image/png"), "png");
  assert.equal(mediaExtension("", "video"), "mp4");
});

test("private media references round-trip and never match public URLs", () => {
  const ref = toPrivateMediaRef(`${CONVERSATION}/${ME}/image-1.jpg`);
  assert.ok(isPrivateMediaRef(ref));
  assert.equal(privateMediaPath(ref), `${CONVERSATION}/${ME}/image-1.jpg`);
  assert.equal(isPrivateMediaRef("https://x.supabase.co/storage/v1/object/public/explore-media/a.jpg"), false);
  assert.equal(privateMediaPath("data:image/png;base64,AAAA"), "");
});

test("signed URLs are renewed shortly before they expire", () => {
  const now = 1_000_000;
  assert.equal(signedUrlIsFresh({ url: "u", expiresAt: now + 60 * 60 * 1000 }, now), true);
  assert.equal(signedUrlIsFresh({ url: "u", expiresAt: now + 60 * 1000 }, now), false);
  assert.equal(signedUrlIsFresh(null, now), false);
});

test("blocked people's conversations and messages are hidden", () => {
  const direct = { id: "1", participantIds: [ME, THEM] };
  const space = { id: "2", spaceId: "s1", participantIds: [ME] };
  const inbox = { id: "3", spaceInbox: true, customerId: THEM, participantIds: [THEM] };
  const other = { id: "4", participantIds: [ME, "x"] };
  assert.deepEqual(filterBlockedConversations([direct, space, inbox, other], new Set([THEM]), ME).map((c) => c.id), ["2", "4"]);
  assert.deepEqual(filterBlockedConversations([direct, space], new Set(["space:s1"]), ME).map((c) => c.id), ["1"]);
  assert.deepEqual(filterBlockedConversations([direct], new Set([`profile:${THEM}`]), ME), []);
  const messages = [{ id: "a", senderId: ME }, { id: "b", senderId: THEM }];
  assert.deepEqual(filterBlockedMessages(messages, new Set([THEM]), ME).map((m) => m.id), ["a"]);
  assert.equal(filterBlockedMessages(messages, new Set(), ME).length, 2);
});

test("the server's block refusal is recognised", () => {
  assert.ok(isBlockedMessageError({ hint: "explore_blocked", message: "x" }));
  assert.ok(isBlockedMessageError(new Error("You can't message this account.")));
  assert.equal(isBlockedMessageError(new Error("Network down")), false);
});

test("inbox rows carry the last message and unread count", () => {
  const row = normalizeInboxRow({
    id: CONVERSATION,
    created_by: ME,
    participant_ids: [],
    member_ids: [ME, THEM],
    request: false,
    space_id: null,
    updated_at: "2026-10-09T10:00:00Z",
    last_message: { id: "m", conversation_id: CONVERSATION, sender_id: THEM, body: "hi", media_type: "text", metadata: "{\"a\":1}", read: false, created_at: "2026-10-09T10:00:00Z" },
    unread_count: "3",
  });
  assert.deepEqual(row.participantIds, [ME, THEM]);
  assert.equal(row.unreadCount, 3);
  assert.equal(row.lastMessage.body, "hi");
  assert.deepEqual(row.lastMessage.metadata, { a: 1 });
  assert.equal(normalizeInboxRow({ id: "x", last_message: null }).lastMessage, null);
});

test("older pages merge in order without duplicates", () => {
  const current = [{ id: "c", createdAt: "2026-01-03" }, { id: "d", createdAt: "2026-01-04" }];
  const older = [{ id: "a", createdAt: "2026-01-01" }, { id: "b", createdAt: "2026-01-02" }, { id: "c", createdAt: "2026-01-03" }];
  assert.deepEqual(mergeMessagePages(current, older).map((m) => m.id), ["a", "b", "c", "d"]);
  const uuidA = "20000000-0000-4000-8000-000000000001";
  assert.equal(oldestMessageCursor([{ id: "pending-1", pending: true, createdAt: "2025-01-01" }, { id: uuidA, createdAt: "2026-01-02" }]), "2026-01-02");
  assert.equal(oldestMessageCursor([]), "");
});

test("open immediately includes the inbox's latest message, even without a thread page", () => {
  const lastMessage = { id: "b", conversationId: CONVERSATION, body: "received while away", createdAt: "2026-10-09" };
  const conversation = { id: CONVERSATION, lastMessage };
  const earlier = { ...lastMessage, id: "a", createdAt: "2026-10-08" };
  assert.deepEqual(openingConversationMessages(conversation, []), [lastMessage]);
  assert.deepEqual(openingConversationMessages(conversation, [earlier, lastMessage]), [earlier, lastMessage]);
  assert.deepEqual(openingConversationMessages({ ...conversation, id: "another" }, []), []);
  const deleted = { ...lastMessage, deletedAt: "2026-10-10", body: "" };
  assert.deepEqual(openingConversationMessages(conversation, [deleted]), [deleted]);
});

test("a thread read keeps newer arrivals, hides, edits and loaded history while applying server changes", () => {
  const row = (id, day) => ({ id, createdAt: `2026-01-0${day}` });
  const [older, deleted, changed, unchanged, incoming] = ["a","b","c","d","e"].map((id, i) => row(id, i + 1));
  const edited = { ...changed, body: "live edit" };
  const read = { ...unchanged, read: true };
  const snapshot = [older, deleted, changed, unchanged];
  const current = [older, edited, unchanged, incoming];
  assert.deepEqual(reconcileLatestMessagePage(snapshot, current, { messages: [deleted, changed, read], hasMore: true }, true),
    [older, edited, read, incoming]);
  assert.deepEqual(reconcileLatestMessagePage(snapshot, current, { messages: [read], hasMore: false }), [edited, read, incoming]);
});

test("previews and location messages are rendered from keys", () => {
  assert.deepEqual(messagePreviewParts({ type: "image", body: "" }), { key: "previewPhoto" });
  assert.deepEqual(messagePreviewParts({ type: "audio" }), { key: "previewVoiceNote" });
  assert.deepEqual(messagePreviewParts({ type: "text", body: "hello" }), { text: "hello" });
  assert.deepEqual(messagePreviewParts({ type: "location_request", body: "Ama is requesting your location." }), { key: "previewLocationRequest" });
  assert.deepEqual(locationMessageParts({ metadata: { textKey: "locationRequest", requesterName: "Ama" } }), { key: "locationRequestBody", vars: { name: "Ama" } });
  assert.deepEqual(
    locationMessageParts({ metadata: { textKey: "locationShare", address: "Market", coordinatesLabel: "1, 2" } }),
    { key: "sharedLocationWithCoordinates", vars: { label: "Market", coordinates: "1, 2" } },
  );
  assert.equal(locationMessageParts({ body: "old message" }), null);
});

import { acceptsInstantDelivery, locationRequestAnswers } from "./messageInboxModels.js";

test("an instant copy is shown only from the other person in a known direct thread", () => {
  const conversations = [{ id: "c1", participantIds: ["me", "jay"] }, { id: "s1", spaceId: "space", participantIds: ["me", "jay"] }];
  const row = { id: "m1", conversation_id: "c1", sender_id: "jay", body: "Hi" };
  assert.equal(acceptsInstantDelivery(row, conversations, "me"), true);
  assert.equal(acceptsInstantDelivery({ ...row, sender_id: "me" }, conversations, "me"), false);
  assert.equal(acceptsInstantDelivery({ ...row, sender_id: "stranger" }, conversations, "me"), false);
  assert.equal(acceptsInstantDelivery({ ...row, conversation_id: "unknown" }, conversations, "me"), false);
  assert.equal(acceptsInstantDelivery({ ...row, conversation_id: "s1" }, conversations, "me"), false);
  assert.equal(acceptsInstantDelivery({ ...row, media_url: "x" }, conversations, "me"), false);
  assert.equal(acceptsInstantDelivery(row, conversations, "me", new Set(["jay"])), false);
});

test("a location request shows the answer that names it", () => {
  const answers = locationRequestAnswers([
    { id: "r1", type: "location_request" },
    { id: "a1", type: "location_share", metadata: { respondsTo: "r1" } },
    { id: "d1", type: "text", metadata: { textKey: "locationDeclined", respondsTo: "r2" } },
    { id: "x1", type: "text", metadata: { respondsTo: "r3" }, deletedAt: "now" },
  ]);
  assert.deepEqual(answers, { r1: "approved", r2: "declined" });
});

test("inbox rows carry the item or service a chat is about", () => {
  const row = normalizeInboxRow({
    id: CONVERSATION,
    participant_ids: [ME, THEM],
    topic_kind: "item",
    topic_id: "20000000-0000-4000-8000-000000000002",
    topic_owner_id: THEM,
    topic: { title: "iPhone 13", price: "650", currency: "SLE", imageUrl: "https://x/a.jpg" },
  });
  assert.equal(row.topicKind, "item");
  assert.equal(row.topicOwnerId, THEM);
  assert.deepEqual(row.topic, { title: "iPhone 13", imageUrl: "https://x/a.jpg", price: 650, currency: "SLE", categories: [] });
  assert.equal(conversationSection(row), "urmall");
  assert.equal(normalizeInboxRow({ id: CONVERSATION, participant_ids: [ME, THEM] }).topicKind, "");
  assert.equal(conversationTopicFields({ topic_kind: "other", topic_id: "x" }).topicKind, "");
  assert.equal(conversationTopicFields({ topicKind: "service", topicId: THEM, topicOwnerId: THEM, topic: '{"categories":["plumbing"]}' }).topic.categories[0], "plumbing");
});

test("Messages sections: UrMall and Services chats never become requests", () => {
  const chats = [
    { id: "a", request: false, createdBy: ME, unreadCount: 1 },
    { id: "b", request: true, createdBy: THEM, unreadCount: 2 },
    { id: "c", request: false, createdBy: THEM, topicKind: "item", topicOwnerId: ME, unreadCount: 3 },
    { id: "d", request: true, createdBy: THEM, topicKind: "service", topicOwnerId: THEM, unreadCount: 0 },
  ];
  const sections = splitMessageSections(chats, ME);
  assert.deepEqual(sections.inbox.map((item) => item.id), ["a"]);
  assert.deepEqual(sections.requests.map((item) => item.id), ["b"]);
  assert.deepEqual(sections.urmall.map((item) => item.id), ["c"]);
  assert.deepEqual(sections.services.map((item) => item.id), ["d"]);
  assert.equal(unreadTotal(sections.urmall), 3);
  assert.deepEqual(splitMessageSections(chats, ME, { spaceInbox: true }).inbox.length, 4);
  const sides = topicSides([chats[2], chats[3]], ME);
  assert.deepEqual(sides.mine.map((item) => item.id), ["c"]);
  assert.deepEqual(sides.theirs.map((item) => item.id), ["d"]);
});

test("a personal chat and an item chat with the same person are kept apart", () => {
  const direct = { id: "p", participantIds: [THEM, ME] };
  const item = { id: "i", participantIds: [ME, THEM], topicKind: "item", topicId: "L1" };
  const otherItem = { id: "j", participantIds: [ME, THEM], topicKind: "item", topicId: "L2" };
  assert.notEqual(conversationCacheSlot(direct), conversationCacheSlot(item));
  assert.notEqual(conversationCacheSlot(item), conversationCacheSlot(otherItem));
  assert.equal(conversationCacheSlot({ ...direct, id: "p2" }), conversationCacheSlot(direct));
  assert.equal(isDirectConversationWith(direct, ME, THEM), true);
  assert.equal(isDirectConversationWith(item, ME, THEM), false);
  assert.equal(isDirectConversationWith({ ...direct, spaceId: "s" }, ME, THEM), false);
});

test("the Explore number leaves out messages already looked at and blocked chats", () => {
  const chats = [
    { id: "seen", participantIds: [ME, THEM], unreadCount: 1, updatedAt: "2026-12-23T20:40:07Z" },
    { id: "new", participantIds: [ME, "other"], unreadCount: 2, updatedAt: "2026-12-23T22:00:00Z" },
    { id: "blocked", participantIds: [ME, "blocked-person"], unreadCount: 4, updatedAt: "2026-12-23T22:10:00Z" },
  ];
  const visitedAt = Date.parse("2026-12-23T21:38:19Z");
  const blocked = new Set(["blocked-person"]);
  assert.equal(newMessageCount(chats, { visitedAt, blocked, currentUserId: ME }), 2);
  assert.equal(newMessageCount(chats, { currentUserId: ME }), 7);
  assert.equal(newMessageCount([chats[0]], { visitedAt, currentUserId: ME }), 0);
  assert.equal(newMessageCount(), 0);
});

test("a message that arrived during an inbox read stays counted until a read knows it", () => {
  const inbox = [
    { id: "a", unreadCount: 1, updatedAt: "2026-12-25T02:00:00Z", lastMessage: { createdAt: "2026-12-25T02:00:00Z" } },
    { id: "b", unreadCount: 0, updatedAt: "2026-12-25T01:00:00Z", lastMessage: { createdAt: "2026-12-25T01:00:00Z" } },
  ];
  const known = { conversationId: "a", createdAt: "2026-12-25T02:00:00.000Z" };
  const missed = { conversationId: "a", createdAt: "2026-12-25T02:00:03.000Z" };
  const next = withArrivedMessages(inbox, [known, missed]);
  assert.equal(next[0].unreadCount, 2);
  assert.equal(next[0].updatedAt, missed.createdAt);
  assert.equal(next[1], inbox[1]);
  assert.equal(withArrivedMessages(inbox, []), inbox);
});
