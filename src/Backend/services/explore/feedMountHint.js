// How many posts UrFeed draws in its first frame.
//
// Opening Explore used to draw every saved post (24-36 cards) before anything
// showed. Now the first frame holds only the posts around where the feed will
// be scrolled to; the rest follow right after, in the background (FeedList).
// Whoever is about to show the feed says where it will be scrolled to.

const SHORTEST_POST_PX = 200;
const SCREENS_AHEAD = 2.5;
const FEWEST_POSTS = 6;

// Opening the area view goes around App's memory of each main screen's
// scroll (App.jsx), so Explore puts the feed back itself when it is built
// again on the way back. Used for that one return only, then dropped.
const AREA_VIEW_SCROLL_KEY = "exploreAreaViewScrollY";

let scrollTarget = 0;

export function rememberAreaViewScroll(scrollY) {
  try {
    window.sessionStorage.setItem(AREA_VIEW_SCROLL_KEY, String(Math.max(0, Number(scrollY) || 0)));
  } catch {
    // No storage: the feed opens at App's remembered offset.
  }
}

export function peekAreaViewScroll() {
  try {
    return Math.max(0, Number(window.sessionStorage.getItem(AREA_VIEW_SCROLL_KEY)) || 0);
  } catch {
    return 0;
  }
}

export function forgetAreaViewScroll() {
  try {
    window.sessionStorage.removeItem(AREA_VIEW_SCROLL_KEY);
  } catch {
    // Nothing stored.
  }
}

export function setFeedScrollTarget(scrollY) {
  scrollTarget = Math.max(0, Number(scrollY) || 0);
}

export function initialFeedPostCount() {
  if (typeof window === "undefined") return Infinity;
  // Coming back from the area view, Explore restores this offset itself.
  const target = Math.max(scrollTarget, peekAreaViewScroll());
  const screen = window.innerHeight || 800;
  return Math.max(FEWEST_POSTS, Math.ceil((target + SCREENS_AHEAD * screen) / SHORTEST_POST_PX));
}
