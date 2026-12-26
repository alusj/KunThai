// A light, still copy of the part of a main screen (Explore, UrMall, UrRide)
// that is on the phone's screen as it is left. A finger slide back to that
// screen shows the copy beside the current one, so the slide never uncovers
// an empty background. The real neighbour is not kept: two whole screens
// alive at once got the page ended by iOS (see isPageMounted in App.jsx).
// Everything off screen is copied as an empty box of the same size, so even
// the long feed becomes a few hundred elements.

// More than this many elements on screen is not worth copying: the slide
// shows the screen's skeleton instead.
export const SNAPSHOT_MAX_ELEMENTS = 1800;
const MEDIA_MAX_WIDTH = 480;

export function rectOnScreen(rect, view) {
  return rect.bottom > view.top && rect.top < view.bottom
    && rect.right > view.left && rect.left < view.right;
}

// An element with no box of its own can still hold something that shows (a
// fixed bar, an overflowing child), so only a real box is judged off screen.
export function isOffScreenBox(rect, view) {
  return rect.width > 0 && rect.height > 0 && !rectOnScreen(rect, view);
}

function emptyBox(element, rect) {
  const box = element.cloneNode(false);
  box.removeAttribute("id");
  box.removeAttribute("src");
  box.removeAttribute("srcset");
  Object.assign(box.style, {
    boxSizing: "border-box",
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    minHeight: "0",
    flex: "none",
    visibility: "hidden",
  });
  return box;
}

// A video or a drawing cannot be cloned with its picture: draw what it shows.
function stillPicture(element, rect) {
  const canvas = element.ownerDocument.createElement("canvas");
  canvas.className = element.getAttribute("class") || "";
  canvas.style.cssText = element.style.cssText;
  const sourceWidth = element.videoWidth || element.width || 0;
  const sourceHeight = element.videoHeight || element.height || 0;
  if (sourceWidth && sourceHeight && rect.width) {
    const scale = Math.min(1, MEDIA_MAX_WIDTH / sourceWidth);
    canvas.width = Math.max(1, Math.round(sourceWidth * scale));
    canvas.height = Math.max(1, Math.round(sourceHeight * scale));
    try {
      canvas.getContext("2d")?.drawImage(element, 0, 0, canvas.width, canvas.height);
    } catch {
      // Nothing to draw yet: the box keeps its background.
    }
  }
  return canvas;
}

// Remembers the copied element nearest the middle of the screen that scrolls
// with the page, to set the copy exactly where the original stood.
function considerAnchor(copy, rect, view, state) {
  if (rect.height <= 0 || rect.width <= 0 || rect.top < view.top) return;
  const distance = Math.abs(rect.top - (view.top + view.bottom) / 2);
  if (state.anchor && state.anchor.distance <= distance) return;
  state.anchor = { copy, distance, top: rect.top };
}

function copyElement(element, view, state, pinned = false) {
  if (state.count > SNAPSHOT_MAX_ELEMENTS) return null;
  const tag = String(element.tagName || "").toLowerCase();
  if (tag === "script" || tag === "style" || tag === "template") return null;
  const rect = element.getBoundingClientRect();
  state.count += 1;
  if (element !== state.root && isOffScreenBox(rect, view)) return emptyBox(element, rect);
  // Icons are copied whole.
  if (tag === "svg") return element.cloneNode(true);
  if (tag === "video" || tag === "canvas") return stillPicture(element, rect);
  if (tag === "iframe" || tag === "audio") return emptyBox(element, rect);

  const copy = element.cloneNode(false);
  // A sticky or fixed bar, or anything scrolled on its own, does not tell
  // where the page is.
  const position = state.win.getComputedStyle(element).position;
  const stays = pinned || position === "sticky" || position === "fixed" || position === "absolute";
  if (!stays && element !== state.root) considerAnchor(copy, rect, view, state);
  copy.removeAttribute("id");
  copy.removeAttribute("autofocus");
  if (tag === "img") {
    const shown = element.currentSrc || element.src;
    copy.removeAttribute("srcset");
    copy.removeAttribute("sizes");
    copy.setAttribute("loading", "eager");
    copy.setAttribute("decoding", "sync");
    if (shown) copy.src = shown;
    return copy;
  }
  if (tag === "input" || tag === "textarea") copy.value = element.value;

  if (element.scrollLeft || element.scrollTop) {
    if (element !== state.root) state.scrolled.push([copy, element.scrollLeft, element.scrollTop]);
  }
  for (const child of element.childNodes) {
    if (child.nodeType === 3) copy.appendChild(child.cloneNode(false));
    else if (child.nodeType === 1) {
      const childCopy = copyElement(child, view, state, stays || Boolean(element !== state.root && element.scrollTop));
      if (childCopy) copy.appendChild(childCopy);
    }
  }
  return copy;
}

// Copies what `section` shows now, or returns null when there is nothing
// worth showing (or a screen inside asks not to be copied: it opens
// differently the next time). `always`: it opens again just as it is now.
export function captureMainScreen(section, { win = globalThis.window, always = false } = {}) {
  if (!section || !win) return null;
  if (!always && section.querySelector('[data-main-snapshot="off"]')) return null;
  try {
    const box = section.getBoundingClientRect();
    if (!box.width || !box.height) return null;
    // Measured from the screen itself, which may stand slid off to the side.
    const view = { left: box.left, right: box.left + box.width, top: 0, bottom: win.innerHeight || 0 };
    const state = { root: section, win, count: 0, scrolled: [], anchor: null };
    const copy = copyElement(section, view, state);
    if (!copy || state.count > SNAPSHOT_MAX_ELEMENTS) return null;
    copy.removeAttribute("style");
    copy.removeAttribute("inert");
    copy.removeAttribute("aria-hidden");
    copy.className = "kt-main-panel block min-h-screen";
    return { node: copy, scrollTop: Math.max(0, -box.top), scrolled: state.scrolled, anchor: state.anchor };
  } catch {
    return null;
  }
}

// Puts a copy into its window, at the place it was left.
export function mountMainSnapshot(host, snapshot) {
  if (!host || !snapshot) return;
  host.replaceChildren(snapshot.node);
  host.scrollTop = snapshot.scrollTop;
  // An emptied box can lose a margin its content gave it, which moves all
  // that follows by a few pixels: line the copy up on what is on screen.
  if (snapshot.anchor) {
    const top = snapshot.anchor.copy.getBoundingClientRect().top - host.getBoundingClientRect().top;
    host.scrollTop += top - snapshot.anchor.top;
  }
  snapshot.scrolled.forEach(([element, left, top]) => {
    element.scrollLeft = left;
    element.scrollTop = top;
  });
}
