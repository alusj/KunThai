import { moveReaction } from "./reactions.js";

// The likes and saves a post shows. The server counts them together with this
// person's own (`my_reaction`: "" for none, or the emoji; `my_save`), so the
// numbers always say whether their own is in them already. What they have
// tapped since is added on top when drawn, never written into the numbers:
// an answer that was on its way while they tapped can come late and is still
// right.
//
// A post without `my_reaction` was not counted (a new post, a list saved by
// an older version): its numbers are taken as they are.

export function shownReactions(post, mine = "") {
  const counted = post?.my_reaction ?? mine;
  const total = (Number(post?.likes_count) || 0) + (mine ? 1 : 0) - (counted ? 1 : 0);
  const counts = moveReaction(post?.reactions, counted, mine) || {};
  return {
    total: Math.max(mine ? 1 : 0, total),
    counts: mine && !counts[mine] ? { ...counts, [mine]: 1 } : counts,
  };
}

export function shownSaves(post, saved = false) {
  const counted = post?.my_save ?? Boolean(saved);
  return Math.max(saved ? 1 : 0, (Number(post?.saves_count) || 0) + (saved ? 1 : 0) - (counted ? 1 : 0));
}

// The person is about to change their like or save: what the numbers of a
// post that was not counted hold of them is what they had until now.
export function rememberCounted(post, type, before) {
  if (type === "like") return post.my_reaction === undefined ? { ...post, my_reaction: before } : post;
  return post.my_save === undefined ? { ...post, my_save: Boolean(before) } : post;
}

// `fresh` about to replace `current`: a plain row of the posts table does not
// say whose likes it holds, so it never replaces numbers that do.
export function keepCounted(current, fresh) {
  if (!current || current.my_reaction === undefined || fresh?.my_reaction !== undefined) return {};
  const { likes_count, saves_count, reactions, my_reaction, my_save } = current;
  return { likes_count, saves_count, reactions, my_reaction, my_save };
}
