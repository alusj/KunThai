// The network half of UrMall photo search's extra sources (the pure half is
// photoSearch.js): items people sell, and business posts in Explore (adverts
// and "For sale on UrMall" posts). Each one is best-effort: a failure gives
// no listings, never an error, so the shop products are still searched.

import supabase from "../../lib/supabaseClient";
import { fetchPeopleListings } from "./peopleMarketService";
import { keepPeopleList, peopleListKey, recallPeopleList } from "./peopleListCache.js";
import { getActiveCountryProfile } from "../../../data/globalCountryProfiles";
import { explorePostAsPhotoCandidate, peopleListingAsPhotoCandidate } from "./photoSearch.js";

const BUSINESS_POST_COLUMNS = "id, author_name, body, image_url, video_url, post_type, media_meta, hashtags, expires_at, created_at";
const BUSINESS_POST_LIMIT = 80;
const BUSINESS_POSTS_FRESH_MS = 5 * 60 * 1000;
const VISIBLE_MODERATION = ["not_required", "approved", "legacy"];

let businessPosts = { at: 0, rows: null, pending: null };

// The latest public adverts and "For sale on UrMall" posts, kept for a few
// minutes so a second photo does not fetch them again.
export async function fetchExploreBusinessPosts() {
  if (businessPosts.rows && Date.now() - businessPosts.at < BUSINESS_POSTS_FRESH_MS) return businessPosts.rows;
  if (businessPosts.pending) return businessPosts.pending;
  businessPosts.pending = (async () => {
    const { data, error } = await supabase
      .from("explore_posts")
      .select(BUSINESS_POST_COLUMNS)
      .or("post_type.eq.advert,media_meta->urmallCard.not.is.null")
      .eq("post_privacy", "public")
      .in("moderation_status", VISIBLE_MODERATION)
      .order("created_at", { ascending: false })
      .limit(BUSINESS_POST_LIMIT);
    if (error) throw error;
    const now = Date.now();
    const rows = (data || []).filter((post) => !post.expires_at || new Date(post.expires_at).getTime() > now);
    businessPosts = { at: now, rows, pending: null };
    return rows;
  })().catch(() => {
    businessPosts.pending = null;
    return businessPosts.rows || [];
  });
  return businessPosts.pending;
}

// Items people sell: the list UrMall already keeps, plus a server search for
// each of KAI's words (older items past the first page).
export async function recallPeoplePhotoListings(queries = []) {
  const key = peopleListKey("people", getActiveCountryProfile()?.iso2, "", "");
  const kept = recallPeopleList(key)?.rows;
  const [base, ...searched] = await Promise.all([
    kept ? Promise.resolve(kept) : fetchPeopleListings({}).then((rows) => {
      keepPeopleList(key, rows);
      return rows;
    }).catch(() => []),
    ...queries.map((search) => fetchPeopleListings({ search, limit: 20 }).catch(() => [])),
  ]);
  return [...base, ...searched.flat()].map(peopleListingAsPhotoCandidate).filter(Boolean);
}

export async function recallExploreBusinessListings() {
  const posts = await fetchExploreBusinessPosts();
  return posts.map(explorePostAsPhotoCandidate).filter(Boolean);
}
