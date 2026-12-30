// Likes are read and saved with their emoji (explore_post_likes.reaction). On
// a server that does not have the column yet they are plain likes, and the
// column is not asked for again until the app is opened anew.
let hasReactions = true;

export function isWithoutReactions(error) {
  const message = String(error?.message || "").toLowerCase();
  return message.includes("reaction") && (message.includes("does not exist") || message.includes("could not find"));
}

// select(columns) runs the request.
export async function selectLikes(select) {
  if (hasReactions) {
    const result = await select("post_id,reaction");
    if (!result.error || !isWithoutReactions(result.error)) return result;
    hasReactions = false;
  }
  return select("post_id");
}

// insert(extra) adds the like, or returns no row when the post is liked
// already; then update(extra) changes its emoji. `changed` news is only a new
// like, so an answer from update carries no rows.
export async function saveLike(reaction, insert, update) {
  if (!hasReactions) return insert({});
  const added = await insert({ reaction });
  if (added.error && isWithoutReactions(added.error)) {
    hasReactions = false;
    return insert({});
  }
  if (added.error || added.data?.length) return added;
  const { error } = await update({ reaction });
  return { data: [], error };
}
