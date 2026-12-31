// Activity for the identity being used: acting as a Space, only the
// notifications tagged for that Space (recipient_space_id); otherwise all.
export function filterActivityForIdentity(notifications = [], spaceId = "") {
  if (!spaceId) return notifications;
  return notifications.filter((item) => (item.recipient_space_id || item.recipientSpaceId || "") === spaceId);
}

/** The Space's notices written to teammates, put between one's own by time. */
export function withTeamNotices(own = [], team = []) {
  if (!team.length) return own;
  const mine = new Set(own.map((item) => item.id));
  return [...own, ...team.filter((item) => !mine.has(item.id))]
    .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
}
