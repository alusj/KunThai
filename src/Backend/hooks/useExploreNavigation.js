import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { readExploreSettings } from "../services/explore/preferencesService";
import { EXPLORE_TAB_ORDER, readInitialExploreNavigation, writeExploreNavigation } from "../services/explore/navigationService";
import { nextMenuStack, previousMenuStack } from "../services/explore/menuStack.js";

/**
 * The tab Explore will open on, read without starting the session (no side
 * effects), so the startup skeleton can draw the right tab before Explore
 * itself loads: Swip's dark loader rather than UrFeed's cards.
 */
export function peekInitialExploreTab() {
  return readInitialExploreNavigation(readExploreSettings().feed.defaultTab).activeTab;
}

export function useExploreNavigation(menuScreens) {
  const savedScrollRef = useRef(Number(sessionStorage.getItem("exploreFeedScrollY") || 0));
  const [navigation, setNavigation] = useState(() => {
    return readInitialExploreNavigation(readExploreSettings().feed.defaultTab, { startSession: true });
  });
  const activeMenuScreen = navigation.menuStack[navigation.menuStack.length - 1] || null;
  const menuScreen = activeMenuScreen ? menuScreens[activeMenuScreen] : null;

  useEffect(() => {
    writeExploreNavigation(navigation);
  }, [navigation]);

  const rememberScrollPosition = useCallback(() => {
    const nextScroll = window.scrollY || 0;
    savedScrollRef.current = nextScroll;
    sessionStorage.setItem("exploreFeedScrollY", String(nextScroll));
  }, []);

  const restoreScrollPosition = useCallback(() => {
    const nextScroll = savedScrollRef.current || Number(sessionStorage.getItem("exploreFeedScrollY") || 0);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.scrollTo({ top: nextScroll, behavior: "instant" });
      });
    });
    // The immediate restore is a no-op while the overlay's body scroll lock
    // is still held (the exit animation keeps it for ~280ms), so re-apply
    // once the lock has released and the page can actually scroll again.
    window.setTimeout(() => {
      window.scrollTo({ top: nextScroll, behavior: "instant" });
    }, 360);
  }, []);

  return useMemo(
    () => ({
      activeTab: EXPLORE_TAB_ORDER.includes(navigation.activeTab) ? navigation.activeTab : "UrFeed",
      menuStack: navigation.menuStack,
      activeMenuScreen,
      menuScreen,
      isFullScreen: Boolean(activeMenuScreen && menuScreen),
      rememberScrollPosition,
      setActiveTab(tab) {
        if (!EXPLORE_TAB_ORDER.includes(tab)) {
          return;
        }

        rememberScrollPosition();
        setNavigation((current) => ({ ...current, activeTab: tab, menuStack: [] }));
      },
      openMenuScreen(screen, options = {}) {
        if (!menuScreens[screen]) {
          return;
        }

        rememberScrollPosition();
        setNavigation((current) => {
          const stack = nextMenuStack(current.menuStack, screen, options);
          return stack === current.menuStack ? current : { ...current, menuStack: stack };
        });
        // The window deliberately keeps its scroll position: menu screens
        // render in a fixed overlay with their own scroll container, and the
        // body scroll lock captures the true feed offset so closing the
        // screen returns to the exact content the user left.
      },
      goBackMenuScreen() {
        setNavigation((current) => {
          const nextStack = previousMenuStack(current.menuStack);
          if (!nextStack.length) {
            restoreScrollPosition();
          } else {
            window.scrollTo({ top: 0, behavior: "instant" });
          }
          return { ...current, menuStack: nextStack };
        });
      },
      closeMenuScreens() {
        setNavigation((current) => ({ ...current, menuStack: [] }));
        restoreScrollPosition();
      },
      openComposer(type) {
        rememberScrollPosition();
        setNavigation((current) => ({ ...current, activeTab: "UrFeed", menuStack: [] }));
        window.scrollTo({ top: 0, behavior: "instant" });
        window.dispatchEvent(new CustomEvent("kuntai-explore-composer-visibility", {
          detail: { open: true },
        }));
        setTimeout(() => {
          window.dispatchEvent(new CustomEvent("explore-create-post", { detail: { type } }));
        }, 80);
      },
    }),
    [activeMenuScreen, menuScreen, menuScreens, navigation.activeTab, navigation.menuStack, rememberScrollPosition, restoreScrollPosition],
  );
}
