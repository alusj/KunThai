import assert from "node:assert/strict";
import test from "node:test";
import { closingOffset, composerLift, startChatKeyboardGlide, threadShift } from "./chatKeyboardGlide.js";

test("the message box row lands just above the keyboard", () => {
  assert.equal(composerLift({ keyboardHeight: 358, composerPaddingBottom: 16, viewportHeight: 853, screenBottom: 853 }), 350);
});

test("a screen ending above the page bottom rises less", () => {
  assert.equal(composerLift({ keyboardHeight: 358, composerPaddingBottom: 16, viewportHeight: 853, screenBottom: 803 }), 300);
});

test("a long conversation rises with the message box", () => {
  assert.equal(threadShift({ lastMessageBottom: 760, threadBottom: 776, lift: 350 }), 350);
});

test("a short conversation clear of the message box stays where it is", () => {
  assert.equal(threadShift({ lastMessageBottom: 300, threadBottom: 776, lift: 350 }), 0);
});

test("a conversation partly in the way rises only as far as needed", () => {
  assert.equal(threadShift({ lastMessageBottom: 500, threadBottom: 776, lift: 350 }), 90);
});

test("an empty conversation does not move", () => {
  assert.equal(threadShift({ lastMessageBottom: null, threadBottom: 776, lift: 350 }), 0);
});

test("closing holds the messages exactly where they were", () => {
  assert.equal(closingOffset(1725, 1375), -350);
  assert.equal(closingOffset(100, 0), -100);
});

// A chat screen without a browser: enough to open, focus and close chats.
function fakePage() {
  const listeners = new Map();
  const target = {
    addEventListener: (type, handler) => listeners.set(type, [...(listeners.get(type) || []), handler]),
    removeEventListener: (type, handler) => listeners.set(type, (listeners.get(type) || []).filter((item) => item !== handler)),
  };
  const dataset = {};
  globalThis.window = { ...target, setTimeout, clearTimeout };
  globalThis.document = { ...target, documentElement: { dataset }, activeElement: null };
  const field = (inChat) => {
    const element = { matches: () => true };
    element.closest = (selector) => (selector.includes("kt-message-composer") && !inChat ? null : element);
    return element;
  };
  return {
    chatMode: () => dataset.ktChatKeyboard === "true",
    messageBox: field(true),
    otherField: field(false),
    fire: (type, event) => (listeners.get(type) || []).forEach((handler) => handler(event)),
    listening: () => [...listeners.values()].reduce((sum, list) => sum + list.length, 0),
  };
}
const nextTimers = () => new Promise((resolve) => setTimeout(resolve, 5));

test("closing a chat with its message box focused gives the page back to every other field", async () => {
  const page = fakePage();
  const stop = startChatKeyboardGlide(() => null);
  assert.equal(page.chatMode(), true);
  document.activeElement = page.messageBox;
  // The message box goes away with the chat, and the focus with it.
  document.activeElement = null;
  page.fire("focusout", {});
  stop();
  await nextTimers();
  assert.equal(page.chatMode(), false);
  assert.equal(page.listening(), 0);
});

test("a tap on a field over an open chat (KAI) leaves the chat mode before the keyboard starts", async () => {
  const page = fakePage();
  const stop = startChatKeyboardGlide(() => null);
  page.fire("pointerdown", { target: page.otherField });
  assert.equal(page.chatMode(), false);
  document.activeElement = page.otherField;
  page.fire("focusin", { target: page.otherField });
  assert.equal(page.chatMode(), false);
  document.activeElement = null;
  page.fire("focusout", {});
  await nextTimers();
  assert.equal(page.chatMode(), true);
  stop();
  assert.equal(page.chatMode(), false);
});

test("the chat that opens while another slides away keeps the chat mode", () => {
  const page = fakePage();
  const stopFirst = startChatKeyboardGlide(() => null);
  const stopSecond = startChatKeyboardGlide(() => null);
  stopFirst();
  assert.equal(page.chatMode(), true);
  stopSecond();
  assert.equal(page.chatMode(), false);
});
