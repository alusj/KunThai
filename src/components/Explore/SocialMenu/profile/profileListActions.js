import { moveReaction, reactionKey, readMyReaction } from "../../../../Backend/services/explore/reactions.js";

// Like/save/comment for a server list: the shared feed hook keeps the account's
// reaction state and syncs it; the list's own counts move with it.
export function buildListActions(list, reactions) {
  function bump(postId, key, delta) {
    list.patchPost(postId, (post) => ({ [key]: Math.max(0, Number(post[key] || 0) + delta) }));
  }
  return {
    likedPosts: reactions.likedPosts,
    savedPosts: reactions.savedPosts,
    // reaction: the emoji chosen by holding Like; a plain tap has none.
    toggleLike(postId, reaction) {
      const chosen = reactionKey(reaction);
      const liked = reactions.likedPosts.has(postId);
      const before = liked ? readMyReaction(postId) : "";
      const after = chosen || (liked ? "" : "like");
      if (reactions.toggleLike(postId, chosen) === false) return;
      list.patchPost(postId, (post) => ({
        likes_count: Math.max(0, Number(post.likes_count || 0) + (after ? 1 : 0) - (before ? 1 : 0)),
        reactions: moveReaction(post.reactions, before, after),
      }));
    },
    toggleSave(postId) {
      bump(postId, "saves_count", reactions.savedPosts.has(postId) ? -1 : 1);
      reactions.toggleSave(postId);
    },
    bumpCommentCount(postId, delta = 1) {
      bump(postId, "comments_count", delta);
    },
    editPost: (postId, body) => list.editPost(postId, body),
    deletePost: (postId) => list.deletePost(postId),
  };
}
