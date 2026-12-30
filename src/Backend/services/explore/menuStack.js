// Next Explore menu stack when a screen is opened. Opening a screen that is
// already further down the stack goes back to it instead of pushing a second
// copy, so links between two screens (Privacy <-> Permissions) cannot grow an
// endless back history.
// `without`: screens that stop making sense as this one opens (a deleted
// Space's dashboard) and must not be waiting behind it.
export function nextMenuStack(stack = [], screen, { fromMenu = false, without = [] } = {}) {
  const opened = Array.isArray(stack) ? stack : [];
  const current = opened.some((item) => without.includes(item))
    ? opened.filter((item) => !without.includes(item))
    : opened;
  if (!screen) return current;
  if (current.at(-1) === screen) return current;
  const existing = current.lastIndexOf(screen);
  if (existing !== -1) return current.slice(0, existing + 1);
  return fromMenu && current.at(-1) !== "Menu"
    ? [...current, "Menu", screen]
    : [...current, screen];
}

// Only make sense while acting as a Space, or while making one.
export const SPACE_ONLY_SCREENS = ["CreateSpace", "SpaceDashboard"];

// The stack after Back. A new Space's dashboard opens over the form that made
// it: Back leaves both, instead of landing on an empty form.
export function previousMenuStack(stack = []) {
  const current = Array.isArray(stack) ? stack : [];
  const next = current.slice(0, -1);
  return current.at(-1) === "SpaceDashboard" && next.at(-1) === "CreateSpace" ? next.slice(0, -1) : next;
}
