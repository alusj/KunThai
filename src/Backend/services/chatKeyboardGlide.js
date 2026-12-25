// The keyboard in a chat: the screen stays still and the message box rides up
// and down with the keyboard, as in WhatsApp and TikTok.
//
// The native page resizes in one jump, and never in step with the keyboard
// (Android grows it about 270 ms before the keyboard has gone down). So while
// a chat is open the page keeps its full height (setNativeChatKeyboard), and
// the message box and the thread move with transforms, which the phone draws
// without laying anything out. Android reports the keyboard's height on every
// frame of its slide, and they follow that; iOS reports only the start, and
// they run the same curve as the keyboard.
//
// When the keyboard has arrived the transforms are swapped, within one frame,
// for real room at the bottom of the screen, so the whole thread can be
// scrolled while typing. Closing starts with the opposite swap.
//
// Other fields in a chat (a report form) are not tied to the message box and
// get the normal native resize back while they have the focus.

import { Capacitor } from "@capacitor/core";
import { Keyboard } from "@capacitor/keyboard";
import { setNativeChatKeyboard } from "./nativeLaunch.js";

// Gap between the message box's own row and the keyboard.
const KEYBOARD_GAP = 8;
const LAST_MESSAGE_GAP = 16;
const SETTLE_EXTRA_MS = 40;
// The first keyboard after the app starts can be most of the way up before the
// page hears of it. The message box then catches up in a short slide.
const CATCH_UP_FROM = 0.3;
const CATCH_UP_MS = 120;

// Android (frames) settles when the keyboard says it has landed; the long
// times there only cover a landing that is never reported.
const MOTION = {
  ios: { open: 250, close: 250, ease: "cubic-bezier(0.38, 0.7, 0.125, 1)", frames: false },
  android: { open: 700, close: 700, ease: "linear", frames: true },
};

/** How far the message box rises so its row sits just above the keyboard. */
export function composerLift({ keyboardHeight, composerPaddingBottom, viewportHeight, screenBottom }) {
  const belowScreen = Math.max(0, viewportHeight - screenBottom);
  return Math.max(0, Math.round(keyboardHeight - composerPaddingBottom + KEYBOARD_GAP - belowScreen));
}

/**
 * How far the messages must rise to stay clear of the risen message box. A
 * short conversation that already clears it stays put instead of going under
 * the header.
 */
export function threadShift({ lastMessageBottom, threadBottom, lift }) {
  if (lastMessageBottom == null) return 0;
  return Math.min(lift, Math.max(0, Math.round(lastMessageBottom + LAST_MESSAGE_GAP - (threadBottom - lift))));
}

/** The offset that keeps the messages in place when the thread regains its room. */
export function closingOffset(scrollTopBefore, scrollTopAfter) {
  return Math.min(0, scrollTopAfter - scrollTopBefore);
}

function isField(element) {
  return Boolean(element?.matches?.("textarea, input, [contenteditable='true'], [contenteditable='']"));
}

function translateY(element) {
  const value = window.getComputedStyle(element).transform;
  if (!value || value === "none") return 0;
  return new DOMMatrixReadOnly(value).m42;
}

function move(element, y, ms, ease) {
  if (!element) return;
  element.style.transition = ms ? `transform ${ms}ms ${ease}` : "none";
  element.style.transform = `translate3d(0, ${y}px, 0)`;
}

function clearMotion(element) {
  if (!element) return;
  element.style.transition = "";
  element.style.transform = "";
}

// The open chats, newest last. While one chat slides away another may already
// be open: only the newest decides how the page meets the keyboard, and the
// page goes back to normal when the last chat has closed.
const openChats = [];
let nativeActive = false;
// The native side keeps the chat mode when the page is loaded again (the phone
// cleared it to free memory, an account switch); the page then finds it here.
const LEFT_ON_KEY = "kunthai.chatKeyboardOn";
const SHRINK_CHECK_MS = 320;

function applyNative(platform, active, { force = false } = {}) {
  if (nativeActive === active && !force) return;
  nativeActive = active;
  if (active) document.documentElement.dataset.ktChatKeyboard = "true";
  else delete document.documentElement.dataset.ktChatKeyboard;
  try {
    if (active) window.localStorage.setItem(LEFT_ON_KEY, "1");
    else window.localStorage.removeItem(LEFT_ON_KEY);
  } catch {
    // Only the reload case needs it.
  }
  if (platform === "ios") Keyboard.setResizeMode({ mode: active ? "none" : "native" }).catch(() => {});
  setNativeChatKeyboard(active);
}

/**
 * At start-up, once: no chat is open yet, so a chat mode left on by the
 * previous page is ended. And whenever the keyboard is up for a field outside
 * a chat while the page kept its full height, the page gets its room back.
 */
export function installChatKeyboardGuard() {
  if (typeof window === "undefined" || !Capacitor.isNativePlatform()) return () => {};
  const platform = Capacitor.getPlatform();
  try {
    if (window.localStorage.getItem(LEFT_ON_KEY)) applyNative(platform, false, { force: true });
  } catch {
    // Storage unavailable: the check below still applies.
  }

  let width = window.innerWidth;
  let fullHeight = window.innerHeight;
  const measure = () => {
    if (window.innerWidth !== width) {
      width = window.innerWidth;
      fullHeight = 0;
    }
    fullHeight = Math.max(fullHeight, window.innerHeight);
  };
  let timer = 0;
  const onShown = (event) => {
    const keyboardHeight = Number(event?.keyboardHeight || 0);
    window.clearTimeout(timer);
    if (keyboardHeight < 120) return;
    timer = window.setTimeout(() => {
      measure();
      const field = document.activeElement;
      if (!isField(field) || field.closest(".kt-message-composer")) return;
      if (window.innerHeight > fullHeight - keyboardHeight / 2) applyNative(platform, false, { force: true });
    }, SHRINK_CHECK_MS);
  };
  window.addEventListener("resize", measure);
  window.addEventListener("keyboardDidShow", onShown);
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener("resize", measure);
    window.removeEventListener("keyboardDidShow", onShown);
  };
}

export function startChatKeyboardGlide(getThread) {
  const platform = Capacitor.getPlatform();
  const motion = MOTION[platform] || MOTION.android;
  let lift = 0; // Current rise of the message box.
  let padded = false; // The screen has real room for the keyboard.
  let raising = false;
  let shift = 0;
  let threadTravel = 0; // Where the thread is when the keyboard is fully up.
  let keyboardTarget = 0;
  let framesSeen = false;
  let catchUpUntil = 0;
  let settleTimer = 0;
  const chat = {};
  let focusTimer = 0;

  function parts() {
    const thread = getThread();
    const screen = thread?.closest(".kt-conversation-screen") || null;
    const composer = screen?.querySelector(".kt-message-composer") || null;
    return thread && screen && composer ? { thread, screen, composer } : null;
  }

  // A closed chat has no say any more: held at full height, the page would
  // leave every other field (KAI, forms) under the keyboard.
  function setNative(active) {
    if (openChats[openChats.length - 1] === chat) applyNative(platform, active);
  }

  function composerHasFocus() {
    return Boolean(document.activeElement?.closest?.(".kt-message-composer"));
  }

  function settleOpen() {
    raising = false;
    const found = parts();
    if (!found) return;
    const { thread, screen, composer } = found;
    clearMotion(composer);
    clearMotion(thread);
    screen.style.paddingBottom = `${lift}px`;
    thread.scrollTop += shift;
    padded = true;
  }

  function settleClosed() {
    lift = 0;
    shift = 0;
    const found = parts();
    if (!found) return;
    clearMotion(found.composer);
    clearMotion(found.thread);
  }

  function open(keyboardHeight) {
    if (!keyboardHeight || !composerHasFocus()) return;
    const found = parts();
    if (!found) return;
    const { thread, screen, composer } = found;
    const nextLift = composerLift({
      keyboardHeight,
      composerPaddingBottom: parseFloat(window.getComputedStyle(composer).paddingBottom) || 0,
      viewportHeight: window.innerHeight,
      screenBottom: screen.getBoundingClientRect().bottom,
    });

    if (padded) {
      // The keyboard changed height (suggestions, emoji) while open.
      if (Math.abs(nextLift - lift) < 1) return;
      const change = nextLift - lift;
      lift = nextLift;
      screen.style.paddingBottom = `${lift}px`;
      thread.scrollTop += change;
      return;
    }

    // The same height again (Android repeats it when the keyboard has landed).
    if (raising && Math.abs(nextLift - lift) < 1) return;

    const threadOffset = translateY(thread);
    const messages = thread.querySelectorAll("[data-message-id]");
    const last = messages[messages.length - 1];
    lift = nextLift;
    // Reading the newest message: it stays exactly at the end of the thread.
    const atEnd = thread.scrollHeight > thread.clientHeight + 1
      && thread.scrollTop + thread.clientHeight >= thread.scrollHeight - 2;
    shift = atEnd ? lift : threadShift({
      lastMessageBottom: last ? last.getBoundingClientRect().bottom - threadOffset : null,
      threadBottom: thread.getBoundingClientRect().bottom - threadOffset,
      lift,
    });
    raising = true;
    framesSeen = false;
    keyboardTarget = keyboardHeight;
    threadTravel = -shift;
    if (!motion.frames) {
      move(composer, -lift, motion.open, motion.ease);
      move(thread, -shift, motion.open, motion.ease);
    }
    window.clearTimeout(settleTimer);
    settleTimer = window.setTimeout(settleOpen, motion.open + SETTLE_EXTRA_MS);
  }

  function close() {
    window.clearTimeout(settleTimer);
    const found = parts();
    if (!found) return;
    const { thread, screen, composer } = found;
    raising = false;
    if (padded) {
      padded = false;
      const before = thread.scrollTop;
      screen.style.paddingBottom = "";
      thread.scrollTop = before - lift;
      threadTravel = closingOffset(before, thread.scrollTop);
      move(composer, -lift, 0);
      move(thread, threadTravel, 0);
      void composer.offsetHeight;
    } else if (!lift) {
      return;
    }
    if (!motion.frames) {
      move(composer, 0, motion.close, motion.ease);
      move(thread, 0, motion.close, motion.ease);
    }
    settleTimer = window.setTimeout(settleClosed, motion.close + SETTLE_EXTRA_MS);
  }

  function frame(height) {
    if (!lift || !keyboardTarget) return;
    const found = parts();
    if (!found || (padded && height >= keyboardTarget)) return;
    const part = Math.min(1, Math.max(0, height / keyboardTarget));
    const now = performance.now();
    if (raising && !framesSeen && part > CATCH_UP_FROM) {
      framesSeen = true;
      catchUpUntil = now + CATCH_UP_MS;
      move(found.composer, -lift * part, CATCH_UP_MS, "ease-out");
      move(found.thread, threadTravel * part, CATCH_UP_MS, "ease-out");
      return;
    }
    framesSeen = true;
    if (now < catchUpUntil) return;
    move(found.composer, -lift * part, 0);
    move(found.thread, threadTravel * part, 0);
  }

  const onShow = (event) => open(Number(event?.keyboardHeight || 0));
  const onDidShow = (event) => {
    open(Number(event?.keyboardHeight || 0));
    if (motion.frames && raising) {
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(settleOpen, Math.max(0, catchUpUntil - performance.now()));
    }
  };
  const onHide = () => close();
  const onDidHide = () => {
    if (!motion.frames || !lift || padded || raising) return;
    window.clearTimeout(settleTimer);
    settleClosed();
  };

  const onFocusIn = (event) => {
    if (isField(event.target)) setNative(Boolean(event.target.closest(".kt-message-composer")));
  };
  // Closing the chat takes the focus off its message box as well: this then
  // arrives after the chat has stopped, and must change nothing.
  const onFocusOut = () => {
    window.clearTimeout(focusTimer);
    focusTimer = window.setTimeout(() => {
      if (!isField(document.activeElement)) setNative(true);
    }, 0);
  };

  // Before the tap on a field gives it the focus and the keyboard starts: a
  // field outside the message box (KAI over an open chat) needs the page to
  // make room, and the phone hears of the change a moment later.
  const onPointerDown = (event) => {
    const field = event.target?.closest?.("textarea, input, [contenteditable='true'], [contenteditable='']");
    if (field) setNative(Boolean(field.closest(".kt-message-composer")));
  };

  openChats.push(chat);
  setNative(true);
  window.addEventListener("keyboardWillShow", onShow);
  window.addEventListener("keyboardDidShow", onDidShow);
  window.addEventListener("keyboardWillHide", onHide);
  window.addEventListener("keyboardDidHide", onDidHide);
  if (motion.frames) window.__ktChatKeyboardFrame = frame;
  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("focusin", onFocusIn, true);
  document.addEventListener("focusout", onFocusOut, true);

  return () => {
    window.clearTimeout(settleTimer);
    window.clearTimeout(focusTimer);
    window.removeEventListener("keyboardWillShow", onShow);
    window.removeEventListener("keyboardDidShow", onDidShow);
    window.removeEventListener("keyboardWillHide", onHide);
    window.removeEventListener("keyboardDidHide", onDidHide);
    if (window.__ktChatKeyboardFrame === frame) delete window.__ktChatKeyboardFrame;
    document.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("focusin", onFocusIn, true);
    document.removeEventListener("focusout", onFocusOut, true);
    const found = parts();
    if (found) {
      found.screen.style.paddingBottom = "";
      clearMotion(found.composer);
      clearMotion(found.thread);
    }
    openChats.splice(openChats.indexOf(chat), 1);
    applyNative(platform, openChats.length > 0);
  };
}
