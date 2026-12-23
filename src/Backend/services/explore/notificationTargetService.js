export function getExplorePostTargetTab(post) {
  const feedScope = String(post?.feed_scope || "").toLowerCase();
  const postType = String(post?.post_type || "").toLowerCase();
  const category = String(post?.category || "").toLowerCase();
  return feedScope === "swip" || postType === "video" || category === "swip" ? "Swip" : "UrFeed";
}


const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COMMENT_NOTIFICATION_TYPES = new Set(["comment", "reply", "creator_reply", "thread_reply"]);

// The comment an alert is about, "" when it names none. A mention keeps it in
// its group key: "mention:<post>:<comment, or the word post>:<person>".
export function getNotificationCommentId(notification) {
  const direct = notification?.comment_id || "";
  if (direct) return String(direct);
  const [kind, , target] = String(notification?.group_key || "").split(":");
  return kind === "mention" && UUID.test(target || "") ? target : "";
}

// Where tapping an alert about a post lands: on the post or Swip itself, or on
// a comment under it. Someone mentioned in a post goes to that post; only a
// mention written in a comment opens the comments, at that comment.
export function getNotificationPostTarget(notification) {
  const postId = String(notification?.post_id || "");
  if (!postId) return null;
  const type = String(notification?.type || "");
  const mediaType = String(notification?.media_type || "").toLowerCase();
  const commentId = getNotificationCommentId(notification);
  return {
    postId,
    tab: mediaType.includes("video") || mediaType.includes("swip") ? "Swip" : "UrFeed",
    openComments: COMMENT_NOTIFICATION_TYPES.has(type) || (type === "mention" && (mediaType === "comment" || Boolean(commentId))),
    commentId,
  };
}
