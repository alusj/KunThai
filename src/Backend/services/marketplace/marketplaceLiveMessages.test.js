import assert from "node:assert/strict";
import test from "node:test";

import { addDeliveredMessage, conversationsWithReads, conversationsWithRow, customerCareFor, marketplaceMessageFromRow } from "./marketplaceLiveMessages.js";

const sellerRow = { id: "m1", sender_role: "seller", preview: "Hello", created_at: "2026-11-10T10:00:00Z", business_id: "b1" };

test("a delivered row becomes a thread message", () => {
  const message = marketplaceMessageFromRow(sellerRow);
  assert.equal(message.id, "m1");
  assert.equal(message.from, "seller");
  assert.equal(message.text, "Hello");
  assert.equal(message.mediaType, "text");
});

test("the other side's message is added once; my own is not", () => {
  const once = addDeliveredMessage([], "c1", sellerRow, "buyer");
  assert.equal(once.length, 1);
  assert.equal(once[0].conversationId, "c1");
  assert.equal(addDeliveredMessage(once, "c1", sellerRow, "buyer"), once);
  assert.deepEqual(addDeliveredMessage([], "c1", { ...sellerRow, sender_role: "buyer" }, "buyer"), []);
  assert.deepEqual(addDeliveredMessage([], "", sellerRow, "buyer"), []);
});

const labels = { deleted: "Message deleted", voiceNote: "Voice note" };
const seller = {
  myRole: "seller",
  timeKey: "time",
  labels,
  matches: (chat, row) => Boolean(row.buyer_id) && chat.id === row.buyer_id,
  create: (row) => (row.buyer_id ? { id: row.buyer_id, buyerId: row.buyer_id, buyerName: row.buyer_name, messages: [] } : null),
};
const buyerRow = (id, buyer, at, extra = {}) => ({ id, buyer_id: buyer, buyer_name: buyer, business_id: "b1", sender_role: "buyer", preview: `text ${id}`, unread: true, created_at: `2026-12-25T10:${at}:00Z`, ...extra });
const twoChats = () => [buyerRow("m1", "ama", "01", { unread: false }), buyerRow("m2", "ben", "02", { unread: false })]
  .reduce((chats, row) => conversationsWithRow(chats, row, seller), []);

test("a new message shows on its chat at once and moves it to the top", () => {
  const chats = conversationsWithRow(twoChats(), buyerRow("m3", "ama", "05"), seller);
  assert.deepEqual(chats.map((chat) => chat.id), ["ama", "ben"]);
  assert.equal(chats[0].preview, "text m3");
  assert.equal(chats[0].time, "2026-12-25T10:05:00Z");
  assert.equal(chats[0].unread, true);
  assert.equal(chats[0].messages.length, 2);
});

test("a buyer who writes for the first time gets a chat; without a buyer there is none", () => {
  assert.equal(conversationsWithRow(twoChats(), buyerRow("m3", "cee", "05"), seller)[0].id, "cee");
  const chats = twoChats();
  assert.equal(conversationsWithRow(chats, buyerRow("m3", "", "05"), seller), chats);
});

test("the store's own reply does not make the chat unread", () => {
  const chats = conversationsWithRow(twoChats(), buyerRow("m3", "ama", "05", { sender_role: "seller" }), seller);
  assert.equal(chats[0].unread, false);
  assert.equal(chats[0].preview, "text m3");
});

test("the same row over a second live line changes nothing", () => {
  const row = buyerRow("m3", "ama", "05");
  const chats = conversationsWithRow(twoChats(), row, seller);
  assert.equal(conversationsWithRow(chats, row, seller), chats);
  assert.equal(conversationsWithRow(chats, row, { ...seller, type: "UPDATE" }), chats);
});

test("edits, deletes and read receipts change the message; one hidden here stays away", () => {
  const chats = conversationsWithRow(twoChats(), buyerRow("m3", "ama", "05"), seller);
  const update = { ...seller, type: "UPDATE" };
  assert.equal(conversationsWithRow(chats, buyerRow("m3", "ama", "05", { preview: "new words", edited_at: "x" }), update)[0].preview, "new words");
  assert.equal(conversationsWithRow(chats, buyerRow("m3", "ama", "05", { preview: "", deleted_at: "x" }), update)[0].preview, "Message deleted");
  assert.equal(conversationsWithRow(chats, buyerRow("m3", "ama", "05", { unread: false }), update)[0].unread, false);
  assert.equal(conversationsWithRow(chats, buyerRow("hidden", "ama", "05"), update), chats);
});

test("a voice note says so on the list", () => {
  const chats = conversationsWithRow(twoChats(), buyerRow("m3", "ben", "05", { preview: "", media_type: "audio", media_url: "x" }), seller);
  assert.equal(chats[0].preview, "Voice note");
});

test("an opened chat stays read when an older answer says it is not; newer messages count", () => {
  const chats = conversationsWithRow(twoChats(), buyerRow("m3", "ama", "05"), seller);
  const readAt = new Map([["ama", new Date("2026-12-25T10:05:00Z").getTime()]]);
  assert.equal(conversationsWithReads(chats, readAt, "seller").find((chat) => chat.id === "ama").unread, false);
  const newer = conversationsWithRow(chats, buyerRow("m4", "ama", "06"), seller);
  assert.equal(conversationsWithReads(newer, readAt, "seller").find((chat) => chat.id === "ama").unread, true);
});

test("the buyer's list works the same way, by store", () => {
  const list = [{ id: "test store", businessId: "b1", createdAt: "2026-12-25T09:00:00Z", messages: [] }];
  const options = { myRole: "buyer", timeKey: "createdAt", labels, matches: (chat, row) => chat.businessId === row.business_id };
  const chats = conversationsWithRow(list, { ...sellerRow, unread: true, created_at: "2026-12-25T10:00:00Z" }, options);
  assert.equal(chats[0].unread, true);
  assert.equal(chats[0].createdAt, "2026-12-25T10:00:00Z");
  assert.equal(conversationsWithRow(list, { ...sellerRow, business_id: "other" }, options), list);
});

test("Customer Care counts the chats on the list", () => {
  const care = customerCareFor([{ id: "a", unread: true, type: "question" }, { id: "b", supportDispute: true, preview: "help" }]);
  assert.equal(care.metrics.unreadMessages, 1);
  assert.equal(care.metrics.buyerQuestionsWaiting, 1);
  assert.equal(care.supportThreads.length, 1);
});
