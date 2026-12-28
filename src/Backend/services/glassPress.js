// How KunThai's glass buttons move (the look is in styles/glass.css).
//
// "liquid" (iPhone): light blooms under the finger while the button swells
// softly; letting go melts the light away as the button settles like a drop.
// A quick tap still gets the whole bloom (MIN_LIGHT_MS).
// "solid" (Android and other browsers): it dips at once and snaps back.
//
// One listener for the whole app, installed from main.jsx, so a button only
// needs the kt-glass class. The motion uses the CSS `scale` property and never
// `transform`, which screens use for their own layout and animations.

const GLASS_SELECTOR = ".kt-glass, .kt-glass-tint, .kt-glass-bar";
const LIQUID_GROW_PX = 9;
const LIQUID_GROW_MAX = 0.15;
// How long a quick tap stays lit before the light starts to fade.
const MIN_LIGHT_MS = 90;

export function glassKind(platform, { userAgent = "", maxTouchPoints = 0 } = {}) {
  if (platform === "ios") return "liquid";
  if (platform !== "web") return "solid";
  // iPadOS introduces itself as a Mac, but no Mac has a touch screen.
  const appleTouch = /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
  return appleTouch ? "liquid" : "solid";
}

// Wide buttons grow by the same few pixels as small ones, not the same share.
export function liquidGrowth(size) {
  return Math.min(LIQUID_GROW_MAX, LIQUID_GROW_PX / Math.max(1, Number(size) || 1));
}

const scaleOf = (x, y = x) => `${Number(x.toFixed(4))} ${Number(y.toFixed(4))}`;

function liquidSwell({ width, height = width }) {
  return { x: liquidGrowth(width), y: liquidGrowth(height * 1.4) };
}

export function pressMotion(kind, size) {
  if (kind !== "liquid") {
    return { keyframes: [{ scale: "1 1" }, { scale: "0.94 0.94" }], options: { duration: 60, easing: "ease-out", fill: "forwards" } };
  }
  const swell = liquidSwell(size);
  return {
    keyframes: [{ scale: "1 1" }, { scale: scaleOf(1 + swell.x, 1 + swell.y) }],
    options: { duration: 110, easing: "cubic-bezier(0.2, 0.9, 0.3, 1)", fill: "forwards" },
  };
}

// From wherever the press had got to: a quick tap lets go half-way through it.
export function releaseMotion(kind, size, from = "1 1") {
  const start = !from || from === "none" ? "1 1" : from;
  if (kind !== "liquid") {
    return {
      keyframes: [{ scale: start }, { scale: "1.025 1.025", offset: 0.6 }, { scale: "1 1" }],
      options: { duration: 150, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
    };
  }
  const swell = liquidSwell(size);
  // Every step eases in and out, so the drop never changes direction sharply.
  const step = (offset, x, y) => ({ scale: scaleOf(1 + swell.x * x, 1 + swell.y * y), offset, easing: "ease-in-out" });
  // A quick tap first finishes its swell; a held button is already there.
  const swollen = Number.parseFloat(start) >= 1 + swell.x * 0.8;
  return {
    keyframes: [
      { scale: start, offset: 0, easing: swollen ? "ease-in-out" : "ease-out" },
      ...(swollen ? [] : [step(0.16, 1, 1)]),
      step(swollen ? 0.42 : 0.52, -0.3, -0.18),
      step(swollen ? 0.74 : 0.78, 0.1, 0.05),
      { scale: "1 1", offset: 1 },
    ],
    options: { duration: swollen ? 340 : 420, easing: "linear" },
  };
}

export function prefersStillness() {
  return Boolean(globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
}

export function currentGlass() {
  return globalThis.document?.documentElement?.dataset?.ktGlass === "liquid" ? "liquid" : "solid";
}

export function hasSlidingTabs() {
  return currentGlass() === "liquid" || globalThis.document?.documentElement?.dataset?.ktPlatform === "android";
}

// The iOS 26 shell draws a clear UIKit lens over the touched control. Keep
// taps and navigation in the web view. Only send geometry to the renderer.
function showHomeLens(button, event, bar) {
  const renderer = globalThis.webkit?.messageHandlers?.kunthaiGlass;
  if (!renderer || prefersStillness() || currentGlass() !== "liquid") return null;
  const control = bar ? event.target.closest(".kt-glass-tab") : button;
  if (!control || (!bar && !button.matches(".kt-premium-icon-button"))) return null;
  const box = control.getBoundingClientRect();
  const bounds = bar && button.getBoundingClientRect();
  // Read the *visible* center before the tab handles pointerdown. On a
  // rapid reversal the indicator may still be between two buttons.
  const indicator = bar && button.querySelector(".kt-glass-drop")?.getBoundingClientRect();
  const send = (data) => {
    try {
      renderer.postMessage(data);
      return true;
    } catch {
      // The native view can disappear during a reload.
      return false;
    }
  };
  if (!send({
    action: "show", x: box.left + box.width / 2, y: box.top + box.height / 2,
    ...(indicator && { fromX: indicator.left + indicator.width / 2 }),
    width: box.width, height: box.height, viewport: globalThis.innerWidth,
  })) return null;
  button.dataset.nativeLens = "";
  let moving = false;
  return {
    move(x) {
      if (!bar || (!moving && Math.abs(x - event.clientX) < 5)) return;
      moving = true;
      const half = box.width / 2;
      send({ action: "move", x: Math.max(bounds.left + half, Math.min(bounds.right - half, x)) });
    },
    hide() {
      delete button.dataset.nativeLens;
      send({ action: "hide" });
    },
  };
}

export function installGlassPress(root = globalThis.document) {
  if (!root?.addEventListener) return () => {};
  let press = null; // { button, pointerId, animation, at }
  const fading = new WeakMap(); // button -> timer that puts its light out

  function placeLight(button, event) {
    const box = button.getBoundingClientRect();
    button.style.setProperty("--kt-glass-x", `${Math.round(event.clientX - box.left)}px`);
    button.style.setProperty("--kt-glass-y", `${Math.round(event.clientY - box.top)}px`);
  }

  const sizeOf = (button) => ({ width: button.offsetWidth, height: button.offsetHeight });

  function letGo(settle) {
    const { button, animation, at, lens } = press;
    press = null;
    lens?.hide();
    const litFor = settle && !lens && (currentGlass() === "liquid" || button.matches?.(".kt-glass-bar"))
      ? MIN_LIGHT_MS - (Date.now() - at) : 0;
    if (litFor > 0) fading.set(button, setTimeout(() => delete button.dataset.glassPressed, litFor));
    else delete button.dataset.glassPressed;
    if (!animation) return;
    const from = globalThis.getComputedStyle(button).scale;
    animation.cancel();
    const { keyframes, options } = releaseMotion(settle ? currentGlass() : "solid", sizeOf(button), from);
    button.animate(keyframes, options);
  }

  function onDown(event) {
    if (event.isPrimary === false || event.button > 0) return;
    const button = event.target?.closest?.(GLASS_SELECTOR);
    if (!button || button.disabled) return;
    const bar = button.matches?.(".kt-glass-bar");
    if (bar && !hasSlidingTabs()) return;
    if (press) letGo(false);
    clearTimeout(fading.get(button));
    const lens = showHomeLens(button, event, bar);
    if (!lens && !bar) placeLight(button, event);
    button.dataset.glassPressed = "";
    let animation = null;
    if (!bar && !prefersStillness() && typeof button.animate === "function") {
      const { keyframes, options } = pressMotion(currentGlass(), sizeOf(button));
      animation = button.animate(keyframes, options);
    }
    press = { button, pointerId: event.pointerId, animation, at: Date.now(), lens, bar };
  }

  function onMove(event) {
    if (!press || event.pointerId !== press.pointerId) return;
    if (press.lens) press.lens.move(event.clientX);
    else if (!press.bar) placeLight(press.button, event);
  }

  function onUp(event) {
    if (press && event.pointerId === press.pointerId) letGo(true);
  }

  // The press turned into a scroll or a swipe: go back without the bloom.
  function onCancel(event) {
    if (press && event.pointerId === press.pointerId) letGo(false);
  }

  // Captured, so a screen that stops pointer events (the photo viewer) still
  // gets the motion.
  const options = { capture: true, passive: true };
  const handlers = { pointerdown: onDown, pointermove: onMove, pointerup: onUp, pointercancel: onCancel };
  Object.entries(handlers).forEach(([type, handler]) => root.addEventListener(type, handler, options));
  return () => {
    if (press) letGo(false);
    Object.entries(handlers).forEach(([type, handler]) => root.removeEventListener(type, handler, options));
  };
}
