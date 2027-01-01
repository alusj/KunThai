import { test } from "node:test";
import assert from "node:assert/strict";
import { operatorRequestState, pushAnswerLabels, pushAnswerTarget, withPushText } from "./pushAnswerLogic.js";
import { PUSH_ACTIONS, PUSH_ACTION_KEYS } from "../../i18n/pushActions.js";

const TRIP = "1b4e28ba-2fa1-11d2-883f-0016d3cca427";

test("an operator's ride request opens their request card", () => {
  assert.deepEqual(pushAnswerTarget({ actionId: "tap", data: { route: `urride:trip:${TRIP}`, kind: "urride_request" } }), {
    route: `urride:operator-request:${TRIP}`, accept: false, request: true,
  });
  // Android's Accept on a push that cannot be answered in place is a tap
  // carrying kt_action.
  assert.equal(pushAnswerTarget({ actionId: "tap", data: { route: `urride:trip:${TRIP}`, kind: "urride_request", kt_action: "accept" } }).accept, true);
  // Other operator alerts open the same card, without the "still open" check.
  assert.deepEqual(pushAnswerTarget({ actionId: "tap", data: { route: `urride:trip:${TRIP}`, kind: "urride_operator" } }), {
    route: `urride:operator-trip:${TRIP}`, accept: false, request: false,
  });
});

test("passenger pushes and everything else keep their route", () => {
  assert.deepEqual(pushAnswerTarget({ actionId: "tap", data: { route: `urride:trip:${TRIP}`, kind: "urride_arrival" } }), {
    route: `urride:trip:${TRIP}`, accept: false, request: false,
  });
  assert.equal(pushAnswerTarget({ actionId: "tap", data: { route: "conversation:abc", kind: "message" } }).route, "conversation:abc");
  assert.equal(pushAnswerTarget({ actionId: "tap", data: { route: "urride", kind: "urride_request" } }).route, "urride");
  assert.equal(pushAnswerTarget({}).route, "");
});

test("buttons the phone answers by itself open nothing", () => {
  for (const actionId of ["KT_ACCEPT", "KT_DECLINE", "KT_COMING", "KT_OK", "KT_REPLY", "KT_READ", "KT_AGAIN", "dismiss"]) {
    assert.equal(pushAnswerTarget({ actionId, data: { route: `urride:trip:${TRIP}`, kind: "urride_request" } }), null);
  }
});

test("data-message title and body reach the foreground banner", () => {
  const push = { id: "1", data: { title: "Aminata wants to book you", body: "From Lumley to Congo Town", route: "urride" } };
  assert.equal(withPushText(push).title, "Aminata wants to book you");
  assert.equal(withPushText(push).body, "From Lumley to Congo Town");
  const plain = { title: "Hi", body: "There", data: { title: "ignored" } };
  assert.equal(withPushText(plain), plain);
  assert.equal(withPushText(null), null);
});

test("labels come from the pushActions section, every locale has every key", () => {
  const labels = pushAnswerLabels((key) => `t:${key}`, PUSH_ACTION_KEYS);
  assert.equal(labels.accept, "t:pushActions.accept");
  assert.equal(Object.keys(labels).length, PUSH_ACTION_KEYS.length);
  assert.equal(Object.keys(PUSH_ACTIONS).length, 15);
  for (const [locale, words] of Object.entries(PUSH_ACTIONS)) {
    assert.deepEqual(Object.keys(words).sort(), [...PUSH_ACTION_KEYS].sort(), locale);
    for (const [key, value] of Object.entries(words)) assert.ok(value.trim(), `${locale}.${key}`);
    // Filled in by the phone.
    for (const key of ["pickUp", "collect"]) {
      assert.ok(words[key].includes("{name}") && words[key].includes("{place}"), `${locale}.${key}`);
    }
  }
});

test("a request opened from a push is gone once answered elsewhere, cancelled or expired", () => {
  const now = Date.parse("2026-12-11T10:00:00Z");
  assert.equal(operatorRequestState(null, now), "gone");
  assert.equal(operatorRequestState({ status: "requested" }, now), "open");
  assert.equal(operatorRequestState({ status: "accepted" }, now), "open");
  assert.equal(operatorRequestState({ status: "cancelled" }, now), "gone");
  assert.equal(operatorRequestState({ status: "completed" }, now), "gone");
  assert.equal(operatorRequestState({ status: "requested", broadcast_expires_at: "2026-12-11T09:59:00Z" }, now), "gone");
  assert.equal(operatorRequestState({ status: "requested", broadcast_expires_at: "2026-12-11T10:05:00Z" }, now), "open");
  // An expiry only matters while the request is open.
  assert.equal(operatorRequestState({ status: "accepted", broadcast_expires_at: "2026-12-11T09:00:00Z" }, now), "open");
});
