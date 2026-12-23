const TEAM_LEADS = new Set(["owner", "administrator"]);

/** The Spaces (their ids) someone owns or administers. */
export function managedSpaceIds(spaces = []) {
  return new Set((spaces || [])
    .filter((space) => space?.spaceId && space.membershipStatus !== "pending" && TEAM_LEADS.has(space.memberRole))
    .map((space) => space.spaceId));
}

/** The Space a comment was written as, "" for a person's own comment. */
export function commentSpaceId(comment = {}) {
  if (comment.actor_type !== "space" && !comment.space_id) return "";
  return comment.space_id || comment.actor_id || "";
}
