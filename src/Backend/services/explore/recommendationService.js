import supabase from "../../lib/supabaseClient";
import { fetchRecommendedExploreAds, hydrateOwnedExploreAdverts } from "./advertService";
import { feedPage } from "./feedPagination.js";
import { fetchExplorePostPage } from "./postService";
import { hydrateLiveReposts } from "./postControlsService";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RECOMMENDED_SCOPES = new Set(["feed", "swip"]);

async function getCurrentUserId() {
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return user?.id || "";
}

function normalizePageOptions(options = {}, defaultLimit = 24) {
  const limit = Math.max(1, Math.min(Number(options.limit) || defaultLimit, 50));
  const offset = Math.max(0, Number(options.offset) || 0);
  return { limit, offset };
}

function markRecommendedPost(post, surface) {
  const score = Number(post?.score);

  return {
    ...post,
    score: Number.isFinite(score) ? score : null,
    recommendation_score: Number.isFinite(score) ? score : null,
    recommendation_surface: surface,
  };
}

function isAdvertPost(post = {}) {
  return post.post_type === "advert" || post.category === "advert" || Boolean(post.media_meta?.advert);
}

function advertSupportsScope(post, scope) {
  const placement = post.media_meta?.advert?.placement || "urfeed";
  if (scope === "swip") return ["swip", "both"].includes(placement) && Boolean(post.video_url);
  return ["urfeed", "both"].includes(placement) && (!post.video_url || Boolean(post.image_url));
}

// The ranked-feed RPCs return a fixed column list without the actor fields,
// so a Space post arrived looking like a personal post by the Space owner
// (opening it showed the owner's profile). Fill them in from explore_posts.
const ACTOR_COLUMNS = "id, actor_type, actor_id, space_id, actor_metadata";

async function attachPostActors(posts = []) {
  const ids = posts.filter((post) => post?.id && !("actor_type" in post)).map((post) => post.id);
  if (!ids.length) return posts;

  const { data, error } = await supabase.from("explore_posts").select(ACTOR_COLUMNS).in("id", ids);
  if (error || !data?.length) return posts;

  const actorsById = new Map(data.map((row) => [row.id, row]));
  return posts.map((post) => {
    const actor = actorsById.get(post.id);
    if (!actor) return post;
    const { id: _id, ...fields } = actor;
    return { ...post, ...fields };
  });
}

// The first page does not wait long for its sponsored posts: they are added
// to the page when they come in time, and the next page brings its own.
const FIRST_PAGE_ADS_WAIT_MS = 1500;

function adsInTime(promise, waitMs) {
  if (!waitMs) return promise;
  let timer;
  return Promise.race([
    promise,
    new Promise((resolve) => {
      timer = setTimeout(() => resolve([]), waitMs);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function attachDedicatedAdvertisements(posts, scope, userId, { adsWaitMs = 0 } = {}) {
  try {
    const [hydratedPosts, adverts] = await Promise.all([
      hydrateOwnedExploreAdverts(posts, userId),
      adsInTime(fetchRecommendedExploreAds(scope === "swip" ? "swip" : "urfeed", { limit: scope === "swip" ? 5 : 6 }), adsWaitMs),
    ]);
    // A null result means the advertising migration is not installed yet.
    // Keep legacy adverts visible rather than breaking an older deployment.
    if (adverts === null) return hydratedPosts;

    const organicAndOwned = hydratedPosts.filter((post) => !isAdvertPost(post) || (post.user_id === userId && advertSupportsScope(post, scope)));
    const merged = new Map(organicAndOwned.map((post) => [post.id, post]));
    adverts.forEach((advert) => merged.set(advert.id, advert));
    return Array.from(merged.values());
  } catch (error) {
    if (import.meta.env.DEV) {
      console.info("[ExploreAds] dedicated delivery unavailable; preserving current feed", error?.code || error?.message);
    }
    return posts;
  }
}

/**
 * Fetches a ranked page and always preserves the established chronological
 * query as a compatibility fallback. Callers therefore do not need to know
 * whether a deployment has received the recommendation migration yet.
 */
export async function fetchRecommendedExplorePosts(scope = "feed", options = {}) {
  return (await fetchRecommendedExplorePage(scope, options)).posts;
}

export async function fetchRecommendedExplorePage(scope = "feed", options = {}) {
  const { limit, offset } = normalizePageOptions(options, scope === "swip" ? 18 : 24);

  if (!RECOMMENDED_SCOPES.has(scope)) {
    return fetchExplorePostPage(scope, { limit, offset });
  }

  const userId = await getCurrentUserId();
  if (!userId) {
    return fetchExplorePostPage(scope, { limit, offset: options.fallbackOffset ?? offset });
  }

  const functionNames = scope === "swip"
    ? ["get_recommended_swip_v2", "get_recommended_swip"]
    : ["get_recommended_feed_v2", "get_recommended_feed"];
  let data = null;
  let error = null;

  for (const functionName of functionNames) {
    const result = await supabase.rpc(functionName, {
      p_user_id: userId,
      p_limit: limit,
      p_offset: offset,
    });
    data = result.data;
    error = result.error;
    if (!error) break;
  }

  if (!error) {
    const recommended = await hydrateLiveReposts(await attachPostActors((data || []).map((post) => markRecommendedPost(post, scope))));
    const adsWaitMs = offset === 0 ? FIRST_PAGE_ADS_WAIT_MS : 0;
    return feedPage(await attachDedicatedAdvertisements(recommended, scope, userId, { adsWaitMs }), "ranked", offset, data?.length || 0, limit);
  }

  if (import.meta.env.DEV) {
    console.info("[ExploreRecommendations] ranked query unavailable; using recent feed", {
      scope,
      code: error.code,
      message: error.message,
    });
  }

  const recent = await fetchExplorePostPage(scope, { limit, offset: options.fallbackOffset ?? offset });
  return { ...recent, posts: await attachDedicatedAdvertisements(recent.posts, scope, userId) };
}

export async function fetchRecommendedPeople(userId, limit = 20) {
  if (!UUID_PATTERN.test(String(userId || ""))) {
    return null;
  }

  let data = null;
  let error = null;
  const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 200));

  for (const functionName of ["get_people_you_may_know_v2", "get_people_you_may_know"]) {
    const result = await supabase.rpc(functionName, {
      p_user_id: userId,
      p_limit: safeLimit,
    });
    data = result.data;
    error = result.error;
    if (!error) break;
  }

  if (error) {
    if (import.meta.env.DEV) {
      console.info("[ExploreRecommendations] people suggestions unavailable; using discover fallback", {
        code: error.code,
        message: error.message,
      });
    }
    return null;
  }

  return (data || []).map((profile) => {
    const reason = profile.reason === "Follows you" ? "Connected with you" : profile.reason;
    return {
      id: profile.user_id,
      user_id: profile.user_id,
      name: profile.display_name || "Profile",
      username: profile.username || "user",
      avatar_url: profile.avatar_url || "",
      bio: profile.bio || "",
      account_type: profile.account_type || "personal",
      verified: Boolean(profile.verified),
      status: reason || "Suggested for you",
      isFollowing: false,
      followsYou: Boolean(profile.follows_you) || profile.reason === "Follows you" || profile.reason === "Connected with you",
      mutual_count: Number(profile.mutual_count) || 0,
      recommendation_score: Number(profile.score) || 0,
      // Signals behind the suggestion (v2): drive the reason label and the
      // suggestion filter. Absent on older databases, which is fine.
      reasonKind: profile.reason_kind || "",
      chatted: Boolean(profile.chatted),
      nearby: Boolean(profile.is_nearby),
      isNew: Boolean(profile.is_new),
      follower_count: Number(profile.follower_count) || 0,
    };
  });
}

/**
 * Records only a bounded aggregate signal. Local/optimistic post ids are
 * ignored, and failures never interrupt playback or a user action.
 */
export async function recordRecommendationSignal(postOrId, signalType, options = {}) {
  const postId = typeof postOrId === "string" ? postOrId : postOrId?.id;
  if (!UUID_PATTERN.test(String(postId || ""))) {
    return false;
  }

  const value = Math.max(0, Math.min(Number(options.value) || 1, 60));
  const completionRate = options.completionRate == null
    ? null
    : Math.max(0, Math.min(Number(options.completionRate) || 0, 1));
  const { error } = await supabase.rpc("record_explore_recommendation_signal", {
    p_post_id: postId,
    p_signal_type: signalType,
    p_value: value,
    p_completion_rate: completionRate,
    p_surface: options.surface || null,
  });

  if (error && import.meta.env.DEV) {
    console.info("[ExploreRecommendations] signal was not recorded", {
      postId,
      signalType,
      code: error.code,
    });
  }

  return !error;
}
