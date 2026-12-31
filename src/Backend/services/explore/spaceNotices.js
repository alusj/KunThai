import supabase from "../../lib/supabaseClient";

export { newSpaceNews, spaceNewsBesides, spacesWithNews } from "./spaceNoticesModel";

const ANNOUNCED_KEY_PREFIX = "kunthai.explore.spaceNewsAnnounced.";

/** { [spaceId]: ISO time } of the newest news already announced on this phone. */
export function readAnnouncedSpaceNews(userId) {
  try {
    const value = JSON.parse(localStorage.getItem(`${ANNOUNCED_KEY_PREFIX}${userId}`) || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

export function rememberAnnouncedSpaceNews(userId, announced) {
  try {
    localStorage.setItem(`${ANNOUNCED_KEY_PREFIX}${userId}`, JSON.stringify(announced));
  } catch {
    // Storage is optional: the banner may then come once more.
  }
}

/** The Space's likes, comments and connections, also those written to a teammate. */
export async function fetchSpaceNotices(spaceId, { before = null, limit = 60 } = {}) {
  if (!spaceId) return [];
  const { data, error } = await supabase.rpc("list_explore_space_notices", { p_space: spaceId, p_before: before, p_limit: limit });
  // Before the migration is live, the person's own notices are shown alone.
  if (error) return [];
  return data || [];
}
