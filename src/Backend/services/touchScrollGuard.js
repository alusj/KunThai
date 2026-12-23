// Keeps a finger drag inside an open overlay from moving the screen behind it,
// without making the overlay's own lists and tab strips feel stuck.
// Used by overlayScrollLock.js (every overlay) and useBodyScrollLock.js.
//
// iPhone decides on the FIRST touchmove of a drag: cancel that one and the
// whole drag is dead, however far the finger goes. The guards used to ask "can
// something scroll exactly this way right now?" on every move, so a drag whose
// first pixel leaned the wrong way (a hair up on a tab strip, a hair down on a
// list at its top) never scrolled, and each move measured the layout again.
//
// Now the overlay is measured once, when the finger lands, and a drag is
// cancelled only when nothing in the overlay can take it. Lists stop at their
// own ends with overscroll-behavior, which the phone handles by itself.

// Movement before the direction of a drag is trusted, in pixels.
const DIRECTION_MIN = 4;

const SCROLLS = /(auto|scroll|overlay)/;

function supportsContain() {
  try {
    return Boolean(globalThis.CSS?.supports?.("overscroll-behavior", "contain"));
  } catch {
    return false;
  }
}

function canMoveDown(element, deltaY) {
  return deltaY < 0
    ? element.scrollTop > 0
    : element.scrollTop + element.clientHeight < element.scrollHeight - 1;
}

/**
 * Starts a drag at `target`. `boundary` is the overlay (included), or null to
 * go up to the page itself (never included: that is what must stay still).
 * Returns shouldBlock(deltaX, deltaY); a positive delta scrolls down / right.
 */
export function createTouchScrollGuard(target, boundary = null) {
  const vertical = [];
  let horizontal = false;
  for (let element = target instanceof Element ? target : null; element; element = element.parentElement) {
    if (element === document.body || element === document.documentElement) break;
    const style = window.getComputedStyle(element);
    if (SCROLLS.test(style.overflowY) && element.scrollHeight > element.clientHeight + 1) vertical.push({ element, style });
    if (SCROLLS.test(style.overflowX) && element.scrollWidth > element.clientWidth + 1) horizontal = true;
    if (element === boundary) break;
  }

  // The outermost list keeps its scrolling to itself from now on. The phone
  // may not have picked that up for this very drag, so its ends are still
  // checked here once.
  let guardEnds = false;
  const outer = vertical.at(-1);
  if (outer) {
    const contained = /(contain|none)/.test(outer.style.overscrollBehaviorY || "");
    guardEnds = !contained;
    if (!contained && outer.element.style && supportsContain()) outer.element.style.overscrollBehaviorY = "contain";
  }

  let verdict = null;
  return function shouldBlock(deltaX, deltaY) {
    if (verdict !== null) return verdict;
    if (!vertical.length && !horizontal) {
      verdict = true;
      return verdict;
    }
    const x = Math.abs(deltaX);
    const y = Math.abs(deltaY);
    if (Math.max(x, y) < DIRECTION_MIN) return false;
    if (y <= x) verdict = false; // The page never moves sideways.
    else if (!vertical.length) verdict = true; // Only a tab strip here: up / down is the page's.
    else verdict = guardEnds && !vertical.some(({ element }) => canMoveDown(element, deltaY));
    return verdict;
  };
}
