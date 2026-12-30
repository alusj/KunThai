// Where the emojis stand around the finger: a quarter of a circle that opens
// up and towards the middle of the screen, so the thumb never covers it.
// Angles are in degrees, 0 to the right and 90 up.
const SWEEP = 90;
const START = 97;
const RADIUS = 156;
const MARGIN = 10;

const rad = (degrees) => (degrees * Math.PI) / 180;
const deg = (radians) => (radians * 180) / Math.PI;

// x, y: the middle of the Like button. Returns the middle of every emoji,
// measured from there, and what aimAt needs.
export function fanLayout({ x, y, width, height, count, size = 46, safeTop = 0, safeBottom = 0 }) {
  const side = x <= width / 2 ? 1 : -1;
  const reach = size / 2 + MARGIN;
  const above = y - safeTop - reach;
  const below = height - safeBottom - y - reach;
  const up = above >= RADIUS || above >= below;
  const sideways = (side === 1 ? width - x : x) - reach;
  const radius = Math.max(size * 1.6, Math.min(RADIUS, up ? above : below, sideways));
  // Next to the edge of the screen the first emoji may not lean outwards.
  const room = (side === 1 ? x : width - x) - reach;
  const lean = room >= 0 ? Math.min(START, 90 + deg(Math.asin(Math.min(1, room / radius)))) : 90 - deg(Math.asin(Math.min(1, -room / radius)));
  const start = Math.max(60, lean);
  const end = Math.max(0, start - SWEEP);
  const step = count > 1 ? (start - end) / (count - 1) : 0;
  const items = Array.from({ length: count }, (_, index) => {
    const angle = rad(start - step * index);
    return {
      x: Math.round(Math.cos(angle) * radius * side * 10) / 10,
      y: Math.round(Math.sin(angle) * radius * (up ? -1 : 1) * 10) / 10,
    };
  });
  return { items, radius, side, up, start, step };
}

// The emoji a sliding finger points at: only the direction counts, so the
// finger does not have to reach it. dx, dy: how far the finger is from the
// middle of the button. -1 near the button, behind it, or far past the curve.
export function aimAt(layout, dx, dy) {
  const distance = Math.hypot(dx, dy);
  if (distance < layout.radius * 0.38 || distance > layout.radius + 90) return -1;
  const angle = deg(Math.atan2(layout.up ? -dy : dy, dx * layout.side));
  const slack = Math.max(layout.step / 2, 12);
  const last = layout.start - layout.step * (layout.items.length - 1);
  if (angle > layout.start + slack || angle < last - slack) return -1;
  const index = layout.step ? Math.round((layout.start - angle) / layout.step) : 0;
  return Math.min(layout.items.length - 1, Math.max(0, index));
}
