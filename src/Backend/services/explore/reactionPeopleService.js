import supabase from "../../lib/supabaseClient";

export const REACTION_PAGE = 30;

// Who reacted to a post, newest first; `reaction` keeps to one emoji. People
// the reader may not see (hidden like counts) are left out by the database.
export async function fetchPostReactions(postId, { reaction = "", offset = 0 } = {}) {
  let request = supabase.from("explore_post_likes").select("user_id, reaction").eq("post_id", postId);
  if (reaction) request = request.eq("reaction", reaction);
  const { data, error } = await request
    .order("created_at", { ascending: false })
    .order("id", { ascending: true })
    .range(offset, offset + REACTION_PAGE - 1);
  if (error) throw error;
  return { rows: data || [], more: (data || []).length === REACTION_PAGE };
}

export async function fetchReactionProfiles(userIds) {
  const ids = Array.from(new Set((userIds || []).filter(Boolean)));
  if (!ids.length) return new Map();
  const { data, error } = await supabase
    .from("explore_profiles")
    .select("user_id, display_name, username, avatar_url, account_type, verified")
    .in("user_id", ids);
  if (error) throw error;
  return new Map((data || []).map((profile) => [profile.user_id, profile]));
}
