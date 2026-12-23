// Which profile the Switch button leads to (no React; unit-tested).

const LAST_SPACE_KEY = "kunthai-last-space";

/** The Spaces a person can act as: invitations not answered yet are left out. */
export function switchableSpaces(spaces = []) {
  return (spaces || []).filter((space) => space?.spaceId && space.membershipStatus !== "pending");
}

/**
 * The button and its list. On a Space, the button goes back to the personal
 * profile. On the personal profile it goes to the Space, with several to the
 * one used last. `null` when there is nothing to switch to.
 */
export function profileSwitchState({ spaces = [], activeSpaceId = "", lastSpaceId = "", activity = {} } = {}) {
  const available = switchableSpaces(spaces);
  if (!available.length && !activeSpaceId) return null;
  const target = activeSpaceId
    ? null
    : available.find((space) => space.spaceId === lastSpaceId) || available[0];
  const waiting = (space) => Number(activity?.[space?.spaceId]?.total || 0);
  return {
    // null: back to the personal profile.
    target,
    spaces: available,
    showList: available.length > 1,
    // Something new in a Space the button itself does not lead to.
    othersWaiting: available.some((space) => space.spaceId !== activeSpaceId && space !== target && waiting(space) > 0),
  };
}

export function readLastSpaceId() {
  try {
    return localStorage.getItem(LAST_SPACE_KEY) || "";
  } catch {
    return "";
  }
}

export function rememberLastSpaceId(spaceId) {
  if (!spaceId) return;
  try {
    localStorage.setItem(LAST_SPACE_KEY, spaceId);
  } catch {
    // Without storage the button leads to the first Space.
  }
}
