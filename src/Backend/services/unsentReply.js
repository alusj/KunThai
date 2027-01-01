// A reply written in a notification that could not be sent (no internet) goes
// back into its chat's message box (pushAnswerButtons.collectUnsentReplies,
// hooks/useUnsentReply.js), whenever that chat is next opened. Kept on the
// phone until then, by the chat's notification route: "conversation:<id>",
// "urmall:messages:<store>" or "urmall:business-messages:<store>:<buyer>".

export const UNSENT_REPLY_EVENT = "kunthai-unsent-reply";
const KEY = "kunthai.unsent-replies";

function read() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "null") || {};
  } catch {
    return {};
  }
}

function write(replies) {
  try {
    if (Object.keys(replies).length) localStorage.setItem(KEY, JSON.stringify(replies));
    else localStorage.removeItem(KEY);
  } catch {
    // Storage blocked: the words cannot be kept.
  }
}

export function keepUnsentReply(route, words) {
  const value = typeof words === "string" ? words.trim() : "";
  if (!route || !value) return;
  const replies = read();
  write({ ...replies, [route]: replies[route] ? `${replies[route]}\n${value}` : value });
  window.dispatchEvent(new CustomEvent(UNSENT_REPLY_EVENT));
}

// Once: the words then belong to the message box.
export function takeUnsentReply(route) {
  const { [route]: words = "", ...others } = read();
  if (words) write(others);
  return words;
}

// Signing out: the next person on this phone must not find them.
export function forgetUnsentReplies() {
  write({});
}
