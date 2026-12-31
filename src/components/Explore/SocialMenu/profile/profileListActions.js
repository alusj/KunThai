import { reactionKey, readMyReaction } from "../../../../Backend/services/explore/reactions.js";
import { rememberCounted } from "../../../../Backend/services/explore/postCounts.js";

// Like/save/comment for a server list: the shared feed hook keeps the account's
// reaction state and syncs it; the list's posts show it on top of their own
// numbers (postCounts.js).
export function buildListActions(list, reactions) {
  return {
    likedPosts: reactions.likedPosts,
    savedPosts: reactions.savedPosts,
    // reaction: the emoji chosen by holding Like; a plain tap has none.
    toggleLike(postId, reaction) {
      const before = reactions.likedPosts.has(postId) ? readMyReaction(postId) : "";
      if (reactions.toggleLike(postId, reactionKey(reaction)) === false) return;
      list.patchPost(postId, (post) => rememberCounted(post, "like", before));
    },
    toggleSave(postId) {
      const before = reactions.savedPosts.has(postId);
      reactions.toggleSave(postId);
      list.patchPost(postId, (post) => rememberCounted(post, "save", before));
    },
    bumpCommentCount(postId, delta = 1) {
      list.patchPost(postId, (post) => ({ comments_count: Math.max(0, Number(post.comments_count || 0) + delta) }));
    },
    editPost: (postId, body) => list.editPost(postId, body),
    deletePost: (postId) => list.deletePost(postId),
  };
}
