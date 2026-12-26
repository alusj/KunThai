// What a person is looking at stays where it is.
//
// The feeds rank their posts again whenever something arrives (the fresh list
// after opening, the next page, a new or changed post), so posts could land
// above or in place of the one being read, and Swip, which goes by position,
// moved on to another clip in the middle of one. Everything from the top of
// the list down to what is on screen (and just below it) now keeps its order;
// new and re-ranked posts take their places after that, out of sight. A pull
// to refresh, which asks for a new list, starts the order again.
//
// The order lives outside the screens: Explore is built again on each return
// to it, and the list must come back as it was left.

const JUST_MADE_MS = 5 * 60 * 1000;

// The person's own post, made a moment ago: it goes to the top of UrFeed.
export function isJustMadePost(post, now = Date.now()) {
  if (String(post?.id || "").startsWith("local-")) return true;
  const pinnedAt = Date.parse(post?.client_pinned_at || "");
  return Number.isFinite(pinnedAt) && now - pinnedAt < JUST_MADE_MS;
}

// previous: the order on screen, [{ id, clientId }]
// ranked: the posts as ranked now
// nearIds: ids of the posts on screen or just below it
export function steadyOrder(previous, ranked, nearIds, { ownFirst = false, now = Date.now() } = {}) {
  let last = -1;
  previous.forEach((entry, index) => {
    if (nearIds.has(entry.id)) last = index;
  });
  if (last < 0) return ranked;

  const byId = new Map(ranked.map((post) => [post.id, post]));
  // A post that was still being sent comes back under its server id.
  const byClientId = new Map(ranked.filter((post) => post.client_post_id).map((post) => [post.client_post_id, post]));
  const held = [];
  const heldPosts = new Set();
  for (const entry of previous.slice(0, last + 1)) {
    const post = byId.get(entry.id) || (entry.clientId ? byClientId.get(entry.clientId) : null);
    if (!post || heldPosts.has(post)) continue;
    held.push(post);
    heldPosts.add(post);
  }
  const rest = ranked.filter((post) => !heldPosts.has(post));
  if (!ownFirst) return [...held, ...rest];
  const own = rest.filter((post) => isJustMadePost(post, now));
  return own.length ? [...own, ...held, ...rest.filter((post) => !own.includes(post))] : [...held, ...rest];
}

export function createSteadyOrder(options = {}) {
  let shown = [];
  let near = new Set();
  let lastNear = new Set();
  const nearNow = () => (near.size ? near : lastNear);

  return {
    // The posts in the order to show them. Pure: called while rendering.
    apply: (ranked) => steadyOrder(shown, ranked, nearNow(), options),
    // That order is on screen now.
    commit(posts) {
      shown = posts.map((post) => ({ id: post.id, clientId: post.client_post_id || "" }));
    },
    // A post came near the screen, or left it. When all of them leave (another
    // tab, another screen) the last place still counts.
    note(id, isNear) {
      if (isNear) {
        near.add(id);
        return;
      }
      if (near.size === 1 && near.has(id)) lastNear = new Set(near);
      near.delete(id);
    },
    setNear(ids) {
      near = new Set(ids.filter(Boolean));
    },
    // The posts that must stay in the list, whatever a fresh list holds.
    heldIds() {
      const now = nearNow();
      let last = -1;
      shown.forEach((entry, index) => {
        if (now.has(entry.id)) last = index;
      });
      return new Set(shown.slice(0, last + 1).map((entry) => entry.id));
    },
    // A new list was asked for: the next one shows exactly as ranked.
    reset() {
      shown = [];
    },
  };
}

// A fresh list plus the posts being looked at that it no longer holds. Those
// rank last, so they do not come first again the next time the feed opens.
export function withHeldPosts(freshPosts, currentPosts, heldIds) {
  if (!heldIds?.size) return freshPosts;
  const fresh = new Set(freshPosts.map((post) => post.id));
  const missing = currentPosts.filter((post) => post?.id && heldIds.has(post.id) && !fresh.has(post.id));
  if (!missing.length) return freshPosts;
  const scores = freshPosts
    .map((post) => Number(post.recommendation_score ?? post.score))
    .filter(Number.isFinite);
  const lowest = Math.min(0, ...scores);
  return [...freshPosts, ...missing.map((post) => ({ ...post, recommendation_score: lowest, score: lowest }))];
}

export const urFeedOrder = createSteadyOrder({ ownFirst: true });
export const swipOrder = createSteadyOrder();
