// The person's own post, the moment it is published.
//
// Published straight from the composer, it opens at once: at the top of
// UrFeed, or playing in Swip. A post the sending queue finishes (the
// connection was lost, the app was left) now does the same while they still
// wait for it. One that finishes long after goes to the top of UrFeed and the
// finished card says so (with Watch for a video): it does not take the place
// of what they are looking at by then.

export const STILL_WAITING_MS = 2 * 60 * 1000;

export function tabForPost(post) {
  const advert = post?.post_type === "advert" || post?.category === "advert";
  return post?.video_url && !(advert && post?.image_url) ? "Swip" : "UrFeed";
}

export function stillWaitingFor(record, now = Date.now()) {
  const madeAt = Number(record?.createdAt) || 0;
  return madeAt > 0 && now - madeAt <= STILL_WAITING_MS;
}

// A post row that arrived on its own (sent by the queue, or from the person's
// other phone). Marked as made just now, so it goes to the top of their feed.
// Not while the same post is still being sent from here: that one is already
// on screen and becomes this row in a moment.
export function markOwnArrival(post, currentPosts, ownerId, now = Date.now()) {
  if (!post?.id || !ownerId || post.user_id !== ownerId) return { post, sending: false };
  const sending = (currentPosts || []).some((entry) => (
    String(entry?.id || "").startsWith("local-")
    && (!entry.client_post_id || !post.client_post_id || entry.client_post_id === post.client_post_id)
  ));
  if (sending) return { post, sending: true };
  const madeAt = Date.parse(post.created_at || "");
  // An older post that only became visible now (a changed setting) is no news.
  if (Number.isFinite(madeAt) && now - madeAt > 24 * 60 * 60 * 1000) return { post, sending: false };
  return { post: { ...post, client_pinned_at: new Date(now).toISOString() }, sending: false };
}

export function showFinishedOwnPost(record, post, { notify, now = Date.now(), win = globalThis.window } = {}) {
  if (!post?.id || !win) return false;
  const tab = tabForPost(post);
  const request = { tab, postId: post.id, post, source: "post-published", opened: false };
  if (stillWaitingFor(record, now)) {
    win.dispatchEvent(new CustomEvent("explore-open-tab", { detail: request }));
  }
  const offerWatch = tab === "Swip" && !request.opened;
  notify?.({
    id: `outbox-${record?.id || post.id}`,
    status: "complete",
    stage: "complete",
    progress: 100,
    postId: post.id,
    tab,
    watch: offerWatch,
    ...(offerWatch ? { expiresAt: now + 10_000 } : {}),
    message: "Your post is now live on Explore. Share KunThai to gain more visibility.",
  });
  return request.opened;
}
