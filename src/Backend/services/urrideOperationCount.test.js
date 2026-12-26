import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const saved = new Map();
globalThis.window = {
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent() {},
  localStorage: {
    getItem: (key) => (saved.has(key) ? saved.get(key) : null),
    setItem: (key, value) => saved.set(key, String(value)),
    removeItem: (key) => saved.delete(key),
  },
};

const { markNotificationsSeen } = await import("./notificationSeenStore.js");
const { lastOperationBookings, lastOperationCount, nextOperationCountOrder, rememberOperationCount } = await import("./urrideOperationCount.js");

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const notice = (id, scope) => ({ id, activityScope: scope, unread: true });
const stateOf = (bookings, notices) => ({
  bookingCount: bookings,
  notificationCount: notices.length,
  totalCount: bookings + notices.length,
  bookingItems: [],
  notificationItems: notices,
});

test("the count is there again on return, for these accounts only", () => {
  const operator = { id: "op-1" };
  assert.equal(lastOperationCount(operator, null), null);
  rememberOperationCount(operator, null, nextOperationCountOrder(), stateOf(1, [notice("a", "transport:op-1"), notice("b", "transport:op-1")]));
  assert.equal(lastOperationCount(operator, null).totalCount, 3);
  assert.equal(lastOperationCount({ id: "op-2" }, null), null);
  assert.equal(lastOperationCount(operator, { id: "co-1" }), null);
});

test("what was opened meanwhile does not come back", () => {
  const operator = { id: "op-3" };
  const company = { id: "co-3" };
  const own = [notice("a", "transport:op-3"), notice("b", "transport:op-3")];
  rememberOperationCount(operator, company, nextOperationCountOrder(), stateOf(0, [...own, notice("c", "transport:co-3")]));
  markNotificationsSeen("transport:op-3", own);
  const after = lastOperationCount(operator, company);
  assert.equal(after.notificationCount, 1);
  assert.equal(after.totalCount, 1);
});

test("an answer that was asked for earlier never replaces a newer one", () => {
  const operator = { id: "op-4" };
  const early = nextOperationCountOrder();
  const late = nextOperationCountOrder();
  rememberOperationCount(operator, null, late, stateOf(0, []));
  const visible = rememberOperationCount(operator, null, early, stateOf(2, []));
  assert.equal(visible.totalCount, 0);
  assert.equal(lastOperationCount(operator, null).totalCount, 0);
});

test("a queue fallback is confined to the same viewer, permissions, fleet and source", () => {
  const operator = { id: "op-5", fleetId: "fleet-A" };
  const company = { id: "co-5", access: { userId: "me", canViewAllBookings: true } };
  const pickup = { id: "ride", activitySource: "operator" };
  const delivery = { id: "parcel", activitySource: "company" };
  rememberOperationCount(operator, company, nextOperationCountOrder(), {
    ...stateOf(2, []), bookingItems: [pickup, delivery],
  });
  assert.deepEqual(lastOperationBookings(operator, company, "company"), [delivery]);
  assert.deepEqual(lastOperationBookings(operator, company, "operator"), [pickup]);
  assert.equal(lastOperationBookings({ ...operator, fleetId: "B" }, company, "operator"), undefined);
  assert.equal(lastOperationBookings(operator, { ...company, access: { userId: "me" } }, "company"), undefined);
  assert.equal(lastOperationBookings(operator, { ...company, access: { ...company.access, userId: "other" } }, "company"), undefined);
  rememberOperationCount(operator, company, nextOperationCountOrder(), stateOf(0, []));
  assert.deepEqual(lastOperationBookings(operator, company, "company"), []);
});

test("the header starts from the last count, and every count is kept", () => {
  const header = read("components/transport/header/Header.jsx");
  assert.match(header, /useState\(\(\) => lastOperationCount\(operatorAccount, companyAccount\) \|\| NO_ACTIVITY\)/);
  const service = read("components/services/transportHeaderService.js");
  assert.match(service, /rememberOperationCount\(operatorAccount, companyAccount, order, state\)/);
});
