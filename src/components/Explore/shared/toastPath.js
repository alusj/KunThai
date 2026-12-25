// The way a toast travels: out of the menu button (top left), across to its
// place, and at the end into the notification bell (top right).

const EDGE = 34;

function centreOf(rect) {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

// The middle of the menu button or the bell when it is on screen and on its
// own side, else the corner it would be in: UrMall's menu button is on the
// right, and a toast still comes from the left there. In Arabic and Urdu the
// sides change.
export function toastAnchor(name, rects, view) {
  const left = (name === "menu") !== Boolean(view.rtl);
  const shown = rects.find((rect) => rect.width > 0 && rect.height > 0
    && rect.bottom > 0 && rect.top < view.height && rect.right > 0 && rect.left < view.width
    && (centreOf(rect).x < view.width / 2) === left);
  if (shown) return centreOf(shown);
  return { x: left ? EDGE : view.width - EDGE, y: (view.safeTop || 0) + EDGE };
}

// How far the toast is from there, and how small it is when it gets there.
export function toastShift(card, point) {
  const centre = centreOf(card);
  return {
    x: Math.round(point.x - centre.x),
    y: Math.round(point.y - centre.y),
    scale: Number(Math.max(0.06, Math.min(0.2, 40 / (card.width || 400))).toFixed(3)),
  };
}

function anchorsOnPage(name) {
  return [...document.querySelectorAll(`[data-kt-anchor="${name}"]`)].filter((node) => !node.closest("[inert]"));
}

// Tells the card where it comes from ("menu") or goes to ("bell"). The card's
// own place is read from its layout, which its motion does not change.
export function aimToast(card, name) {
  const stack = card?.offsetParent;
  if (!stack) return null;
  const nodes = anchorsOnPage(name);
  const rects = nodes.map((node) => node.getBoundingClientRect());
  const stackBox = stack.getBoundingClientRect();
  const box = { left: stackBox.left + card.offsetLeft, top: stackBox.top + card.offsetTop, width: card.offsetWidth, height: card.offsetHeight };
  const point = toastAnchor(name, rects, {
    width: window.innerWidth,
    height: window.innerHeight,
    rtl: document.documentElement.dir === "rtl",
    safeTop: Math.max(0, stackBox.top - 12),
  });
  const shift = toastShift(box, point);
  card.style.setProperty("--kt-toast-x", `${shift.x}px`);
  card.style.setProperty("--kt-toast-y", `${shift.y}px`);
  card.style.setProperty("--kt-toast-scale", String(shift.scale));
  return nodes.find((node, index) => {
    const middle = centreOf(rects[index]);
    return Math.abs(middle.x - point.x) < 1 && Math.abs(middle.y - point.y) < 1;
  }) || null;
}
