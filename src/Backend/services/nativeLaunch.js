import { Capacitor, registerPlugin } from "@capacitor/core";

// Tells the native app that KunThai has drawn its first real screen (the
// loading skeleton or the page itself), so the native splash can leave.
// Until then the splash stays up (at most a few seconds), so reopening the
// app never shows a blank screen while the web content loads or, on iPhone,
// reloads after iOS cleared it in the background.
// Native: ios/App/App/KunThaiBridgeViewController.swift (KunThaiLaunchPlugin)
// and android/app/src/main/java/app/kunthai/mobile/KunThaiLaunchPlugin.java.

const KunThaiLaunch = registerPlugin("KunThaiLaunch");

export function notifyNativeAppReady() {
  if (typeof window === "undefined") return;
  // Read by the iPhone app when KunThai returns from the background: missing
  // means iOS cleared the page and it is reloading.
  window.__ktReady = true;
  try {
    if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable("KunThaiLaunch")) return;
  } catch {
    return;
  }
  KunThaiLaunch.ready().catch(() => {});
}

// The iPhone's logo waits for the screen's content before it leaves
// (launchContentWait.js); Android keeps its own timing.
export function nativeLaunchWaitsForContent() {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "ios";
  } catch {
    return false;
  }
}

// While a chat is open the native page keeps its full height and the web app
// moves the message box with the keyboard (chatKeyboardGlide.js).
export function setNativeChatKeyboard(active) {
  try {
    if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable("KunThaiLaunch")) return Promise.resolve();
  } catch {
    return Promise.resolve();
  }
  return KunThaiLaunch.setChatKeyboard({ active: Boolean(active) }).catch(() => {});
}

// The native logo hands off to the welcome on a fresh install and directly
// to the app after the welcome or sign-in has completed.
export function setNativeReturning(returning) {
  try {
    if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable("KunThaiLaunch")) return Promise.resolve();
  } catch {
    return Promise.resolve();
  }
  return KunThaiLaunch.setReturning({ returning: Boolean(returning) }).catch(() => {});
}

// A signed-in member: the native app shows the logo splash at the next start
// and when the app resumes after a long absence.
export function setNativeSignedIn(signedIn) {
  try {
    if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable("KunThaiLaunch")) return Promise.resolve();
  } catch {
    return Promise.resolve();
  }
  return KunThaiLaunch.setSignedIn({ signedIn: Boolean(signedIn) }).catch(() => {});
}

// How long away counts as "a long time" (dashboardResume.js, the one
// setting) and whether a live trip or navigation holds the restart off. The
// native app reads both when KunThai comes back, so it knows before the page
// shows whether to put the splash up (longAwayRestart.js).
export function setNativeLongAway({ afterMinutes, held = false } = {}) {
  try {
    if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable("KunThaiLaunch")) return Promise.resolve();
  } catch {
    return Promise.resolve();
  }
  return KunThaiLaunch.setLongAway({ afterMinutes: Number(afterMinutes) || 30, held: Boolean(held) }).catch(() => {});
}

// KunThai's Appearance (dark or light, "System" already resolved). The native
// app paints the background behind the page in it, so a frame the WebView has
// not drawn yet (a screen switch, a swipe) is never the other theme's colour,
// and uses it behind the splash at the next start.
let lastNativeAppearance = null;
export function setNativeAppearance(dark) {
  const value = Boolean(dark);
  if (lastNativeAppearance === value) return Promise.resolve();
  try {
    if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable("KunThaiLaunch")) return Promise.resolve();
  } catch {
    return Promise.resolve();
  }
  lastNativeAppearance = value;
  return KunThaiLaunch.setAppearance({ dark: value }).catch(() => {
    lastNativeAppearance = null;
  });
}
