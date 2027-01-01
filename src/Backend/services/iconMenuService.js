// Hands the KunThai icon's home-screen menu (iconMenu.js) to the phone, in
// KunThai's language and for the person who is signed in, and opens what they
// choose there. Who they are comes from what this phone already keeps about
// them, so it costs no request and works offline: the saved sign-in, the
// operator account UrRide last loaded and the business UrMall last opened
// (savedRoles.js). Looked at again whenever KunThai is left,
// which is when the menu can be seen.

import { App as CapacitorApp } from "@capacitor/app";
import { Capacitor, registerPlugin } from "@capacitor/core";

import supabase from "../lib/supabaseClient";
import { onLocaleChange, t } from "../../i18n/index";
import { ICON_MENU_ROUTES, iconMenuItems } from "./iconMenu";
import { savedSessionUserId } from "./notificationListCache";
import { savedOperator, savedSeller } from "./savedRoles";

const KunThaiShortcuts = registerPlugin("KunThaiShortcuts");

function available() {
  try {
    return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("KunThaiShortcuts");
  } catch {
    return false;
  }
}

let shown = "";

async function refreshIconMenu() {
  try {
    const userId = savedSessionUserId();
    const items = iconMenuItems({
      signedIn: Boolean(userId),
      operator: savedOperator(userId),
      seller: savedSeller(userId),
    }).map((id) => ({ id, title: t(`iconMenu.${id}`) }));
    const next = JSON.stringify(items);
    if (next === shown) return;
    await KunThaiShortcuts.set({ items });
    shown = next;
  } catch {
    // The menu stays as it was; the next time KunThai is left tries again.
  }
}

let started = false;

// open(route): shows a screen as a tapped notification does.
export function startIconMenu(open) {
  if (started || !available()) return;
  started = true;
  Promise.resolve(KunThaiShortcuts.addListener("chosen", ({ id } = {}) => {
    if (ICON_MENU_ROUTES[id]) open(ICON_MENU_ROUTES[id]);
  })).catch(() => {});
  onLocaleChange(refreshIconMenu);
  supabase.auth.onAuthStateChange(() => {
    setTimeout(refreshIconMenu, 0);
  });
  refreshIconMenu();
  Promise.resolve(CapacitorApp.addListener("appStateChange", ({ isActive }) => {
    if (!isActive) refreshIconMenu();
  })).catch(() => {});
}
