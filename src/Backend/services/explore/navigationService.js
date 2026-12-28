import { LAST_EXPLORE_TAB_KEY } from "./accountCache.js";

const EXPLORE_NAVIGATION_KEY = "exploreNavigation";
const SESSION_STARTED_KEY = "exploreSessionStarted";
export const EXPLORE_TAB_ORDER = ["UrFeed", "Swip", "Connections"];

const DEFAULT_NAVIGATION = {
  activeTab: "UrFeed",
  menuStack: [],
};

export function readExploreNavigation() {
  try {
    const saved = JSON.parse(
      localStorage.getItem(EXPLORE_NAVIGATION_KEY) || "null"
    );

    return saved && typeof saved === "object"
      ? { ...DEFAULT_NAVIGATION, ...saved }
      : DEFAULT_NAVIGATION;
  } catch {
    return DEFAULT_NAVIGATION;
  }
}

// Startup previews read the same tab as Explore without starting its session.
// Only a same-session return restores a menu such as Settings or Messages.
export function readInitialExploreNavigation(defaultTab, { startSession = false } = {}) {
  const saved = readExploreNavigation();
  let freshSession;
  try {
    freshSession = !sessionStorage.getItem(SESSION_STARTED_KEY);
    if (startSession) sessionStorage.setItem(SESSION_STARTED_KEY, "1");
  } catch {
    freshSession = false;
  }

  const pinned = EXPLORE_TAB_ORDER.includes(defaultTab) ? defaultTab : DEFAULT_NAVIGATION.activeTab;
  if (!freshSession) {
    return { ...saved, activeTab: EXPLORE_TAB_ORDER.includes(saved.activeTab) ? saved.activeTab : pinned };
  }
  if (defaultTab === "auto") {
    // Login restoration resets transient navigation, including activeTab.
    try {
      const tab = localStorage.getItem(LAST_EXPLORE_TAB_KEY);
      if (EXPLORE_TAB_ORDER.includes(tab)) return { activeTab: tab, menuStack: [] };
    } catch {
      // A device blocking local storage opens the standard tab.
    }
  }
  return { activeTab: pinned, menuStack: [] };
}

export function writeExploreNavigation(nextNavigation, { rememberTab = true } = {}) {
  const navigation = {
    ...DEFAULT_NAVIGATION,
    ...nextNavigation,
  };

  try {
    if (rememberTab && EXPLORE_TAB_ORDER.includes(navigation.activeTab)) {
      localStorage.setItem(LAST_EXPLORE_TAB_KEY, navigation.activeTab);
    }
    localStorage.setItem(
      EXPLORE_NAVIGATION_KEY,
      JSON.stringify(navigation)
    );
  } catch {
    // Keep the in-memory route working if localStorage is unavailable.
  }
}

export function clearExploreScreenStack() {
  const current = readExploreNavigation();
  writeExploreNavigation({ ...current, menuStack: [] }, { rememberTab: false });
}
