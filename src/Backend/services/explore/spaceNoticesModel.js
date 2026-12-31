// News of the Spaces a person runs while they use another account. Pure, so
// tests can run it.

const time = (value) => new Date(value || 0).getTime() || 0;

/** The Spaces with something new, newest first, without the one being used. */
export function spacesWithNews(spaces = [], activity = {}, activeSpaceId = "") {
  return spaces
    .filter((space) => space.spaceId && space.spaceId !== activeSpaceId && space.membershipStatus !== "pending")
    .map((space) => ({ space, activity: activity[space.spaceId] }))
    .filter((item) => item.activity?.total > 0)
    .sort((a, b) => time(b.activity.latestAt) - time(a.activity.latestAt));
}

/**
 * Which news to announce now, and what to remember as announced. News is
 * announced once: opening the app again does not repeat it. The Space being
 * used counts as told.
 */
export function newSpaceNews(spaces, activity, activeSpaceId, announced = {}) {
  const next = { ...announced };
  const news = spacesWithNews(spaces, activity, activeSpaceId).filter(({ space, activity: item }) => {
    if (time(item.latestAt) <= time(announced[space.spaceId])) return false;
    next[space.spaceId] = item.latestAt;
    return true;
  });
  const active = activity[activeSpaceId];
  if (active?.latestAt && time(active.latestAt) > time(next[activeSpaceId])) next[activeSpaceId] = active.latestAt;
  const changed = Object.keys(next).some((key) => next[key] !== announced[key]);
  return { news, announced: changed ? next : announced };
}

/**
 * Spaces the bell should count: news since it was last opened, which is not
 * already counted as one of the person's own notices.
 */
export function spaceNewsBesides(news = [], unseenNotices = [], visitedAt = 0) {
  const counted = new Set(unseenNotices.map((item) => item.recipient_space_id).filter(Boolean));
  return news.filter(({ space, activity }) => !counted.has(space.spaceId) && time(activity.latestAt) > visitedAt).length;
}
