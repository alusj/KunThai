import assert from "node:assert/strict";
import test from "node:test";

import { dropGoneNotices, groupNotices, isWithdrawnNotice } from "./reactionNotices.js";

const at = (minute) => new Date(Date.UTC(2026, 11, 25, 10, minute)).toISOString();
const like = (id, person, minute, more = {}) => ({ id, type: "reaction", post_id: "p1", group_key: "reaction:p1", actor_user_id: person, created_at: at(minute), read: false, ...more });
const who = (item) => item.actor_user_id;

test("a group counts people, not notices", () => {
  const [group] = groupNotices([like("a", "ann", 1), like("b", "ann", 2), like("c", "ben", 3)], who);
  assert.equal(group.groupedCount, 2);
  assert.equal(group.groupedItems.length, 3);
  assert.equal(group.created_at, at(3));
});

test("one person liking many times is one person", () => {
  const [group] = groupNotices([like("a", "ann", 1), like("b", "ann", 2), like("c", "ann", 3)], who);
  assert.equal(group.groupedCount, 1);
});

test("a group is read only when all of it is", () => {
  const [group] = groupNotices([like("a", "ann", 1, { read: true }), like("b", "ben", 2)], who);
  assert.equal(group.read, false);
});

test("comments are never grouped", () => {
  assert.equal(groupNotices([{ id: "a", type: "comment", post_id: "p1" }, { id: "b", type: "comment", post_id: "p1" }], who).length, 2);
});

test("a notice the server no longer has leaves the phone", () => {
  const stored = [like("a", "ann", 1), like("b", "ben", 2), like("c", "cat", 3)];
  const kept = dropGoneNotices(stored, [stored[2]], { askedAt: Date.parse(at(9)), limit: 30 });
  assert.deepEqual(kept.map((item) => item.id), ["c"]);
});

test("a full page says nothing about older notices", () => {
  const stored = [like("old", "ann", 1), like("gone", "ben", 4), like("c", "cat", 3), like("d", "dan", 5)];
  const kept = dropGoneNotices(stored, [stored[3], stored[2]], { askedAt: Date.parse(at(9)), limit: 2 });
  assert.deepEqual(kept.map((item) => item.id), ["old", "c", "d"]);
});

test("an older page says nothing about newer notices, nor about one that just came", () => {
  const stored = [like("new", "ann", 8), like("gone", "ben", 2)];
  assert.deepEqual(dropGoneNotices(stored, [], { before: at(5), limit: 30 }).map((item) => item.id), ["new"]);
  assert.deepEqual(dropGoneNotices([like("just", "ann", 9)], [], { askedAt: Date.parse(at(8)), limit: 30 }).length, 1);
});

test("KunThai's own announcements are left alone", () => {
  assert.equal(dropGoneNotices([{ id: "k", _notification_source: "platform", created_at: at(1) }], [], { askedAt: Date.parse(at(9)), limit: 30 }).length, 1);
});

test("a withdrawn notice is known by its date", () => {
  assert.equal(isWithdrawnNotice({ withdrawn_at: at(1) }), true);
  assert.equal(isWithdrawnNotice({ withdrawn_at: null }), false);
  assert.equal(isWithdrawnNotice({}), false);
});
