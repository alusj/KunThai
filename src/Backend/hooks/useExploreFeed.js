import { useEffect, useRef, useState } from "react";
import { friendlyErrorMessage, inlineErrorMessage, isConnectionFailure, shortErrorToast } from "../services/friendlyErrorService";
import { announceConnectionTrouble } from "../services/networkService";

import supabase from "../lib/supabaseClient";
import { refreshPostsInPlace } from "../services/explore/refreshPostsInPlace.js";
import { withHeldPosts } from "../services/explore/steadyOrder.js";
import { forgetMyReactions, holdMyReaction, moveReaction, reactionKey, readMyReaction, replaceMyReactions, setMyReaction } from "../services/explore/reactions.js";
import { markOwnArrival } from "../services/explore/ownPostArrival.js";
import {
  EXPLORE_CACHE_EVENT,
  getPostsStorageKey,
  HIDE_STORAGE_KEY,
  LIKE_STORAGE_KEY,
  readStoredPosts,
  readStoredSet,
  removePostFromAllCaches,
  SAVE_STORAGE_KEY,
  writeStoredPosts,
  writeStoredSet,
} from "../services/explore/cacheService";
import { subscribeToCurrentUserReactions, subscribeToExplorePosts } from "../services/explore/realtimeService";
import { haptics } from "../services/feedbackService";
import { forgetSavedSwipClips } from "../services/explore/swipSavedClips";
import { guardGuestAction } from "../services/guestModeService";
import { canRunSafetyAction, contentHasModerationFlags, readBlockedUsers } from "../services/explore/safetyService";
import { isPersonalPostOf } from "../services/explore/profileService";
import {
  POST_OUTBOX_EVENT,
  enqueuePost,
  isPostOutboxReady,
  setOutboxPublisher,
  startOutboxAutoDrain,
} from "../services/explore/postOutbox";
import { newClientPostId } from "../services/explore/postOutboxCore";
import { postControlErrorCode } from "../services/explore/postControls";
import { fetchRecommendedExplorePage } from "../services/explore/recommendationService";
import { readNextFeedPage } from "../services/explore/feedPagination.js";
import { readStoredProfile } from "../services/explore/profileStorage";
import { fetchExplorePostPage, isScheduledForLater } from "../services/explore/postService";
import { startPendingVideoReviewJob } from "../services/explore/videoReviewService";
import { t as i18nText } from "../../i18n/index";
import { showToast } from "../services/toastService";
import {
  createExploreNotification,
  createExploreComment,
  createExploreAdvertCampaign,
  createExplorePost,
  deleteExplorePost,
  fetchExploreAdvertAnalytics,
  fetchExploreFollowers,
  fetchCurrentUserRecentExplorePosts,
  fetchCurrentUserReactions,
  fetchExplorePostCounts,
  getCurrentUserProfile,
  isExplorePostVisibleInFeed,
  paceExploreAdvertPosts,
  readMutedExploreAdvertisers,
  reportExplorePost,
  recordExploreAdvertEvent,
  recordRecommendationSignal,
  setExploreAdvertUserControl,
  SPACE_IDENTITY_TYPE,
  storeMutedExploreAdvertiser,
  syncExploreReaction,
  updateExplorePost,
} from "../services/exploreService";

import { recordLifecycle } from "../services/lifecycleAudit";
// 1234 -> "1.2K". Keeps counts short enough for a toast.
function compactCount(value) {
  return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(Number(value) || 0);
}

function isLocalPost(post) {
  return String(post?.id || "").startsWith("local-");
}

const CLIENT_POST_PIN_MS = 24 * 60 * 60 * 1000;

function isPendingReviewPost(post) {
  return String(post?.moderation_status || "").toLowerCase() === "pending";
}

function isLocallyVisiblePost(post) {
  return isExplorePostVisibleInFeed(post) || isPendingReviewPost(post);
}

function isClientPinnedPost(post) {
  if (isLocalPost(post)) return true;
  const pinnedAt = Date.parse(post?.client_pinned_at || "");
  return Number.isFinite(pinnedAt) && Date.now() - pinnedAt < CLIENT_POST_PIN_MS;
}

function logExploreFeed(event, detail = {}) {
  if (import.meta.env.DEV) {
    console.info(`[ExploreFeed] ${event}`, detail);
  }
}

function mergePosts(remotePosts, localPosts) {
  const merged = new Map();

  [...localPosts, ...remotePosts].forEach((post) => {
    if (!post?.id) {
      return;
    }

    const existing = merged.get(post.id);
    merged.set(post.id, existing ? { ...existing, ...post } : post);
  });

  return Array.from(merged.values()).sort((a, b) => {
    const pinnedDifference = Number(isClientPinnedPost(b)) - Number(isClientPinnedPost(a));
    if (pinnedDifference !== 0) return pinnedDifference;
    if (isClientPinnedPost(a) && isClientPinnedPost(b)) {
      const pinTimeDifference = Date.parse(b.client_pinned_at || b.created_at || "") - Date.parse(a.client_pinned_at || a.created_at || "");
      if (Number.isFinite(pinTimeDifference) && pinTimeDifference !== 0) return pinTimeDifference;
    }

    const aScore = Number(a.recommendation_score ?? a.score);
    const bScore = Number(b.recommendation_score ?? b.score);
    const hasRankedPost = Number.isFinite(aScore) || Number.isFinite(bScore);

    if (hasRankedPost) {
      const scoreDifference = (Number.isFinite(bScore) ? bScore : 0) - (Number.isFinite(aScore) ? aScore : 0);
      if (scoreDifference !== 0) return scoreDifference;
    }

    return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
  });
}

function getPostMediaType(post) {
  if (post?.post_type === "advert" || post?.category === "advert" || post?.media_meta?.advert) {
    return "advert";
  }

  if (post?.audio_url) {
    return "voice note";
  }

  if (post?.video_url) {
    return post.body ? "video post" : "video";
  }

  if (post?.image_url) {
    return post.body ? "photo post" : "photo";
  }

  return "post";
}

function getDraftMediaMeta(draft = {}) {
  const mediaMeta = draft.media_meta || draft.mediaMeta || {};
  return mediaMeta && typeof mediaMeta === "object" ? mediaMeta : {};
}

function isAdvertDraft(draft = {}) {
  const mediaMeta = getDraftMediaMeta(draft);
  return draft.post_type === "advert" || draft.category === "advert" || Boolean(mediaMeta.advert);
}

// Publishes a post and, for an advert, starts its boost (Visibility Credits).
// The post outbox uses this same routine for a post it finishes later, after a
// lost connection or a restart of the app: it used to create the post only, so
// adverts were never kept for a restart (their boost would not start) and an
// advert finished by the outbox had no boost. Both steps are safe to repeat:
// the post by its client_post_id (one row per id), the boost by its post (one
// campaign per creative; only credits not spent yet are charged,
// create_explore_ad_campaign).
async function publishExplorePost(postInput, scope) {
  const createdPost = await createExplorePost(postInput, scope);
  if (!isAdvertDraft(createdPost)) return createdPost;
  try {
    const campaign = await createExploreAdvertCampaign(
      createdPost,
      postInput?.advert_campaign || getDraftMediaMeta(createdPost).advert,
    );
    if (!campaign) {
      throw new Error("Unable to start this advert boost. Check your Visibility Credits and try again.");
    }
    return {
      ...createdPost,
      ad_campaign_id: campaign.id,
      media_meta: {
        ...getDraftMediaMeta(createdPost),
        advert: {
          ...(getDraftMediaMeta(createdPost).advert || {}),
          campaign: {
            id: campaign.id,
            placement: campaign.placement,
            objective: campaign.objective,
            audienceType: campaign.audience_type,
            startsAt: campaign.starts_at,
            endsAt: campaign.ends_at,
            creditBudget: Number(campaign.credit_budget || campaign.budget_amount || 0),
            creditsSpent: Number(campaign.credits_spent || 0),
            reason: "Your Explore advertisement campaign",
          },
        },
      },
    };
  } catch (campaignError) {
    logExploreFeed("advert campaign setup deferred", {
      post_id: createdPost.id,
      message: campaignError?.message || "Campaign setup unavailable",
    });
    throw campaignError;
  }
}

function postBelongsInScope(post = {}, scope = "feed") {
  const hasVideo = Boolean(post.video_url);
  const hasImage = Boolean(post.image_url);
  const isAdvert = isAdvertDraft(post);
  const feedScope = post.feed_scope || "feed";

  if (isAdvert) {
    const placement = getDraftMediaMeta(post).advert?.placement || "urfeed";
    if (scope === "swip") return hasVideo && ["swip", "both"].includes(placement);
    if (scope === "feed") return ["urfeed", "both"].includes(placement) && (!hasVideo || hasImage);
    return false;
  }

  if (scope === "swip") return hasVideo;
  if (scope === "feed" && post.recommendation_surface === "feed") {
    return !hasVideo || (isAdvert && hasImage);
  }
  if (feedScope !== scope) return false;
  if (!hasVideo) return true;
  return isAdvert && hasImage;
}

function getPostTargetScopes(post = {}, fallbackScope = "feed") {
  const feedScope = post.feed_scope || fallbackScope || "feed";
  const candidates = Array.from(new Set([feedScope, "feed", "swip"]));
  return candidates.filter((scope) => postBelongsInScope(post, scope));
}

function isCurrentUserPost(post, profile) {
  if (!post || !profile) {
    return false;
  }

  if (post.actor_type === SPACE_IDENTITY_TYPE || post.space_id) {
    return false;
  }

  if (profile.id && post.user_id === profile.id) {
    return true;
  }

  return isLocalPost(post) && !post.user_id;
}

function buildLocalPost(postInput, scope, id = `local-${scope}-${Date.now()}`) {
  const draft = typeof postInput === "string" ? { body: postInput } : postInput || {};
  const hasVideo = Boolean(draft.video_url);
  const isAdvert = isAdvertDraft(draft);
  const mediaMeta = getDraftMediaMeta(draft);
  const feedScope = isAdvert ? (draft.feed_scope || (scope === "connections" ? "connections" : "feed")) : hasVideo ? "swip" : scope;

  return {
    id,
    body: String(draft.body || "").trim(),
    created_at: new Date().toISOString(),
    feed_scope: feedScope,
    post_type: isAdvert ? "advert" : hasVideo ? "video" : "post",
    category: isAdvert ? "advert" : hasVideo ? "swip" : feedScope === "connections" ? "connections" : "urfeed",
    user_id: draft.user_id || "",
    actor_type: draft.actor_type || draft.actorType || (draft.space_id || draft.spaceId ? SPACE_IDENTITY_TYPE : "profile"),
    actor_id: draft.actor_id || draft.actorId || draft.space_id || draft.spaceId || draft.user_id || "",
    space_id: draft.space_id || draft.spaceId || null,
    actor_metadata: draft.actor_metadata || draft.actorMetadata || {},
    author_name: draft.author_name || "You",
    author_username: draft.author_username || "you",
    author_avatar_url: draft.author_avatar_url || "",
    image_url: draft.image_url || "",
    audio_url: draft.audio_url || "",
    video_url: draft.video_url || "",
    video_trim_start: hasVideo ? Math.max(0, Number(draft.video_trim_start || 0)) : null,
    video_trim_end: hasVideo ? Math.max(0.5, Number(draft.video_trim_end || 15)) : null,
    moderation_status:
  hasVideo
    ? draft.moderation_status || "approved"
    : "not_required",
    audio_duration_seconds: draft.audio_duration_seconds ?? null,
    post_privacy: draft.post_privacy || "public",
    hashtags: Array.isArray(draft.hashtags) ? draft.hashtags : [],
    mentions: Array.isArray(draft.mentions) ? draft.mentions : [],
    media_meta: mediaMeta,
    client_pinned_at: new Date().toISOString(),
    likes_count: 0,
    comments_count: 0,
    saves_count: 0,
  };
}

function applyCurrentProfileToPost(post, profile) {
  if (!isCurrentUserPost(post, profile)) {
    return post;
  }

  return {
    ...post,
    user_id: post.user_id || profile.id,
    author_name: profile.name || post.author_name,
    author_username: profile.username || post.author_username,
    author_avatar_url: profile.avatar_url || post.author_avatar_url,
  };
}

// In-memory feed state shared by every feed hook, keyed by the signed-in
// account so one account never sees another's posts, likes or saves.
const FEED_MEMORY = new Map();
// Feeds (per account) that have loaded successfully in this app session. One
// that loaded fine but is simply empty (e.g. no connections' posts yet) then
// refreshes quietly instead of showing its loading cards on every refresh.
const FEED_LOADED = new Set();
const FEED_MEMORY_TTL = 900_000;
const FEED_OWNER_STORAGE_KEY = "explore-feed-owner";
export const EXPLORE_FEED_RESET_EVENT = "explore-feed-reset";

function readFeedOwner() {
  try {
    return localStorage.getItem(FEED_OWNER_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

let feedMemoryUserId = readFeedOwner();

function feedMemoryKey(scope) {
  return `${feedMemoryUserId || "signed-out"}:${scope}`;
}

// Forgets every cached feed (memory and this device's storage). Call it when
// the account changes or signs out; the feed hooks also do this themselves
// when Supabase reports a different user.
export function clearFeedMemory(nextUserId = "") {
  FEED_MEMORY.clear();
  FEED_LOADED.clear();
  forgetMyReactions();
  feedMemoryUserId = nextUserId || "";
  try {
    ["feed", "connections", "swip"].forEach((feedScope) => localStorage.removeItem(getPostsStorageKey(feedScope)));
    [LIKE_STORAGE_KEY, SAVE_STORAGE_KEY, HIDE_STORAGE_KEY].forEach((key) => localStorage.removeItem(key));
    if (feedMemoryUserId) localStorage.setItem(FEED_OWNER_STORAGE_KEY, feedMemoryUserId);
    else localStorage.removeItem(FEED_OWNER_STORAGE_KEY);
  } catch {
    // Storage can be unavailable; the in-memory reset still applies.
  }
  forgetSavedSwipClips();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(EXPLORE_FEED_RESET_EVENT, { detail: { userId: feedMemoryUserId } }));
  }
}

// The feeds about to load are this account's: forget another one's first.
export function adoptFeedAccount(userId = "") {
  if ((userId || "") !== feedMemoryUserId) clearFeedMemory(userId);
}

let feedAuthWatchStarted = false;

function watchFeedAccount() {
  if (feedAuthWatchStarted) return;
  feedAuthWatchStarted = true;
  try {
    supabase.auth.onAuthStateChange((_event, session) => {
      const nextUserId = session?.user?.id || "";
      if (nextUserId === feedMemoryUserId) return;
      // Leave the auth callback before touching state (Supabase advises not
      // to await inside it).
      window.setTimeout(() => {
        if (nextUserId !== feedMemoryUserId) clearFeedMemory(nextUserId);
      }, 0);
    });
  } catch {
    feedAuthWatchStarted = false;
  }
}
const FEED_PAGE_SIZE = 24;
function firstFeedPage(scope) {
  const options = { limit: FEED_PAGE_SIZE, offset: 0 };
  return scope === "feed" || scope === "swip"
    ? fetchRecommendedExplorePage(scope, options)
    : fetchExplorePostPage(scope, options);
}

const FEED_BACKGROUND_REFRESH_MS = 90_000;
const FEED_FOCUS_REFRESH_GAP_MS = 20_000;
// A first load that failed with nothing to show tries again by itself, sooner
// at first, so the loading cards never stay up for good.
const FEED_EMPTY_RETRY_DELAYS_MS = [4_000, 10_000, 20_000, 40_000];
const NETWORK_TOAST_DEDUP_MS = 4_000;
let lastFeedFailureToastAt = 0;

function isNetworkUnavailable(error) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  const message = String(error?.message || error || "").toLowerCase();
  return error?.name === "TypeError" || [
    "failed to fetch",
    "network request failed",
    "networkerror",
    "load failed",
    "offline",
  ].some((fragment) => message.includes(fragment));
}

// Only for a refresh that failed with the connection up; a lost connection is
// announced by the global network toast instead.
function showFeedRefreshToast(showingSavedPosts) {
  const now = Date.now();
  if (now - lastFeedFailureToastAt < NETWORK_TOAST_DEDUP_MS) return;
  lastFeedFailureToastAt = now;

  showToast(
    showingSavedPosts ? "Showing your saved feed." : "Feed refresh delayed.",
    "warning",
    { title: "Feed update", duration: 3200 },
  );
}

function readFeedMemory(scope) {
  const cached = FEED_MEMORY.get(feedMemoryKey(scope));
  if (!cached) {
    return null;
  }

  return cached;
}

function writeFeedMemory(scope, patch) {
  const key = feedMemoryKey(scope);
  const current = FEED_MEMORY.get(key) || {};
  FEED_MEMORY.set(key, { ...current, ...patch, savedAt: Date.now() });
}

function buildRemoteReactionSet(remoteIds = []) {
  return new Set(Array.isArray(remoteIds) ? remoteIds.filter(Boolean) : []);
}

// First pages fetched before any feed hook mounted (Swip at app start, behind
// the splash), keyed like FEED_MEMORY. A hook mounting meanwhile waits for it
// instead of asking for the same page again.
const FEED_PREFETCHES = new Map();

// Loads a feed's first page into the shared memory (and this device's
// storage), so its hook starts with the posts. Resolves with the posts, or []
// when it could not load; never throws.
export function prefetchExploreFeed(scope = "feed") {
  const key = feedMemoryKey(scope);
  const inFlight = FEED_PREFETCHES.get(key);
  if (inFlight) return inFlight;
  const cached = readFeedMemory(scope);
  if (cached?.posts?.length && Date.now() - cached.savedAt < FEED_MEMORY_TTL) {
    return Promise.resolve(cached.posts);
  }

  const task = (async () => {
    const [page, reactions, currentProfile, ownRecentPosts] = await Promise.all([
      firstFeedPage(scope),
      fetchCurrentUserReactions(),
      getCurrentUserProfile(),
      fetchCurrentUserRecentExplorePosts(scope, { limit: 12 }).catch(() => []),
    ]);
    // Another account signed in meanwhile: these posts are not theirs.
    if (key !== feedMemoryKey(scope)) return [];
    const pinnedOwnPosts = ownRecentPosts.map((post) => ({
      ...post,
      client_pinned_at: post.client_pinned_at || post.created_at,
    }));
    const localPosts = readStoredPosts(scope).filter((post) => (
      isLocalPost(post) ||
      isClientPinnedPost(post) ||
      (isPendingReviewPost(post) && post.user_id === currentProfile?.id)
    ));
    const posts = mergePosts(mergePosts(page.posts, pinnedOwnPosts), localPosts)
      .filter((post) => postBelongsInScope(post, scope))
      .filter(isLocallyVisiblePost)
      .map((post) => applyCurrentProfileToPost(post, currentProfile));
    const likedPosts = buildRemoteReactionSet(reactions.likes);
    const savedPosts = buildRemoteReactionSet(reactions.saves);
    replaceMyReactions(reactions.reactions);
    writeFeedMemory(scope, {
      posts,
      likedPosts,
      savedPosts,
      currentUserId: currentProfile?.id || "",
      nextPage: page.next,
    });
    writeStoredPosts(scope, posts);
    writeStoredSet(LIKE_STORAGE_KEY, likedPosts);
    writeStoredSet(SAVE_STORAGE_KEY, savedPosts);
    FEED_LOADED.add(key);
    return posts;
  })()
    .catch(() => [])
    .finally(() => FEED_PREFETCHES.delete(key));
  FEED_PREFETCHES.set(key, task);
  return task;
}

// "Content language" (Settings > Feed) was removed on 2026-11-17: it only
// moved posts guessed to be in another language to the end of the feed, never
// translated anything, and read as a translator. Posts keep their order;
// a single post is translated through KAI.

// heldIds: the posts the screen is showing (steadyOrder.js). They stay in the
// list when a fresh one arrives, so nothing disappears from under the reader.
export function useExploreFeed(scope = "feed", { heldIds } = {}) {
  const heldIdsRef = useRef(heldIds);
  heldIdsRef.current = heldIds;
  const withHeld = (freshPosts, current) => withHeldPosts(freshPosts, current, heldIdsRef.current?.());
  const guestGateTarget = scope === "swip" ? "video" : "post";
  const memory = readFeedMemory(scope);
  const [posts, setPosts] = useState(() => (memory?.posts || readStoredPosts(scope))
    .filter((post) => postBelongsInScope(post, scope))
    .filter(isLocallyVisiblePost));
  const [loading, setLoading] = useState(() => posts.length === 0);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [nextPage, setNextPage] = useState(memory?.nextPage);
  const [likedPosts, setLikedPosts] = useState(() => memory?.likedPosts || readStoredSet(LIKE_STORAGE_KEY));
  const [savedPosts, setSavedPosts] = useState(() => memory?.savedPosts || readStoredSet(SAVE_STORAGE_KEY));
  const [hiddenPosts, setHiddenPosts] = useState(() => readStoredSet(HIDE_STORAGE_KEY));
  const [mutedAdvertisers, setMutedAdvertisers] = useState(() => readMutedExploreAdvertisers());
  const [currentUserId, setCurrentUserId] = useState(() => memory?.currentUserId || "");
  const postsRef = useRef(posts);
  const likedPostsRef = useRef(likedPosts);
  const savedPostsRef = useRef(savedPosts);
  const loadIdRef = useRef(0);
  const lastLoadAttemptRef = useRef(0);
  const activeLoadRef = useRef(null);
  // key `${type}:${postId}` -> { desired, synced, running } reaction sync state.
  const pendingReactionRef = useRef(new Map());
  const nextPageRef = useRef(nextPage);
  const pageRequestRef = useRef(null);
  const emptyRetryTimerRef = useRef(0);
  const emptyRetryCountRef = useRef(0);

  function scheduleEmptyRetry() {
    window.clearTimeout(emptyRetryTimerRef.current);
    const delays = FEED_EMPTY_RETRY_DELAYS_MS;
    const delay = delays[Math.min(emptyRetryCountRef.current, delays.length - 1)];
    emptyRetryCountRef.current += 1;
    emptyRetryTimerRef.current = window.setTimeout(() => {
      if (postsRef.current.length) return;
      load({ force: true });
    }, delay);
  }

  function saveNextPage(next) {
    nextPageRef.current = next;
    setNextPage(next);
  }

  useEffect(() => {
    postsRef.current = posts;
    // A remounted reader must resume from the cursor belonging to these
    // exact rows, including when another feed hook is mounted for a profile.
    writeFeedMemory(scope, { posts, nextPage });
  }, [posts, nextPage, scope]);

  // Post outbox (Phase 0). When enabled, teach the outbox how to publish, start
  // the automatic drain (reconnect / focus / next open), and reconcile a
  // background-published post into this feed by swapping the optimistic entry
  // for the real server row. No-op entirely when the flag is off.
  useEffect(() => {
    if (!isPostOutboxReady()) return undefined;
    setOutboxPublisher(publishExplorePost);
    startOutboxAutoDrain();

    function handleOutboxEvent(event) {
      const detail = event.detail || {};

      // A user discarded a queued post — drop its optimistic entry from the feed.
      if (detail.type === "discarded" && detail.id) {
        setPosts((current) => current.filter((post) => post.client_post_id !== detail.id));
        return;
      }

      if (detail.type !== "published" || !detail.serverPost) return;
      const clientId = detail.record?.id;
      // Theirs, and just published: first in the feed it belongs to (a video
      // is Swip's; it used to turn up among UrFeed's posts too).
      const published = {
        ...detail.serverPost,
        client_post_id: detail.serverPost.client_post_id || clientId,
        outbox_pending: false,
        client_pinned_at: new Date().toISOString(),
      };
      const belongs = postBelongsInScope(published, scope) && isLocallyVisiblePost(published);
      setPosts((current) => {
        const isThisPost = (post) => post.id === published.id || Boolean(clientId && post.client_post_id === clientId);
        const waiting = current.find(isThisPost);
        if (!waiting && !belongs) return current;
        const others = current.filter((post) => !isThisPost(post));
        return belongs ? mergePosts([{ ...waiting, ...published }], others) : others;
      });
    }

    window.addEventListener(POST_OUTBOX_EVENT, handleOutboxEvent);
    return () => window.removeEventListener(POST_OUTBOX_EVENT, handleOutboxEvent);
  }, [scope]);

  useEffect(() => {
    likedPostsRef.current = likedPosts;
    writeFeedMemory(scope, { likedPosts });
  }, [likedPosts, scope]);

  useEffect(() => {
    savedPostsRef.current = savedPosts;
    writeFeedMemory(scope, { savedPosts });
  }, [savedPosts, scope]);

  useEffect(() => {
    writeFeedMemory(scope, { currentUserId });
  }, [currentUserId, scope]);

  async function load(options = {}) {
    // Background timers must not supersede an active foreground refresh.
    if (options.background && activeLoadRef.current) return;
    const token = {};
    activeLoadRef.current = token;
    try {
      return await performLoad(options);
    } finally {
      if (activeLoadRef.current === token) activeLoadRef.current = null;
    }
  }

  async function performLoad(options = {}) {
    lastLoadAttemptRef.current = Date.now();
    window.clearTimeout(emptyRetryTimerRef.current);
    const loadId = loadIdRef.current + 1;
    loadIdRef.current = loadId;
    const force = Boolean(options.force);
    // A quiet refresh (the 90-second timer, the app coming back to the front)
    // never changes which posts are listed or their order: see below.
    const background = Boolean(options.background);
    if (!background) {
      pageRequestRef.current = null;
      setLoadingMore(false);
    }
    // The first page is already on its way (fetched at app start): use it.
    const prefetch = !force && FEED_PREFETCHES.get(feedMemoryKey(scope));
    if (prefetch) {
      const prefetched = await prefetch;
      if (loadId !== loadIdRef.current) return;
      const memory = readFeedMemory(scope);
      if (prefetched.length && memory?.posts?.length) {
        postsRef.current = withHeld(memory.posts, postsRef.current);
        likedPostsRef.current = memory.likedPosts || likedPostsRef.current;
        savedPostsRef.current = memory.savedPosts || savedPostsRef.current;
        saveNextPage(memory.nextPage);
        setPosts((current) => withHeld(memory.posts, current));
        setLikedPosts(likedPostsRef.current);
        setSavedPosts(savedPostsRef.current);
        setCurrentUserId(memory.currentUserId || "");
        setError("");
        setLoading(false);
        setRefreshing(false);
        return;
      }
    }
    const cached = readFeedMemory(scope);
    const cachedScopePosts = (cached?.posts || []).filter((post) => postBelongsInScope(post, scope));
    const storedScopePosts = readStoredPosts(scope).filter((post) => postBelongsInScope(post, scope));
    const hasCachedPosts = Boolean(cachedScopePosts.length || postsRef.current.length || storedScopePosts.length)
      || FEED_LOADED.has(feedMemoryKey(scope));
    const cacheFresh = Boolean(cachedScopePosts.length && Date.now() - cached.savedAt < FEED_MEMORY_TTL);

    if (cacheFresh && cached.nextPage !== undefined && !force) {
      refreshCurrentReactions();
      setLoading(false);
      setRefreshing(false);
      setError("");
      return;
    }

    let skeletonShownAt = 0;
    if (hasCachedPosts) {
      setLoading(false);
      setRefreshing(true);
    } else {
      // Nothing saved to show: the loading cards are visible.
      recordLifecycle("section-skeleton", scope);
      skeletonShownAt = Date.now();
      setLoading(true);
      setRefreshing(false);
    }

    let keepLoading = false;
    try {
      setError("");
      const pagePromise = firstFeedPage(scope);
      const extrasPromise = Promise.all([
        fetchCurrentUserReactions(),
        getCurrentUserProfile(),
        fetchCurrentUserRecentExplorePosts(scope, { limit: 12 }).catch(() => []),
      ]);
      // With only the loading cards up (a new account, a fresh sign-in), the
      // posts show the moment they arrive. Likes, saves and the person's own
      // newest posts follow when they come; before, the cards stayed up until
      // the slowest of the four requests had answered.
      if (!hasCachedPosts && !background) {
        pagePromise
          .then((firstPage) => {
            if (loadId !== loadIdRef.current || postsRef.current.length) return;
            const firstPosts = (firstPage?.posts || [])
              .filter((post) => postBelongsInScope(post, scope))
              .filter(isLocallyVisiblePost);
            if (!firstPosts.length) return;
            recordLifecycle("section-first-posts", scope, `${Date.now() - skeletonShownAt} ms`);
            setPosts(firstPosts);
            setLoading(false);
          })
          .catch(() => {});
      }
      const [page, [reactions, currentProfile, ownRecentPosts]] = await Promise.all([pagePromise, extrasPromise]);
      if (loadId !== loadIdRef.current) {
        return;
      }
      logExploreFeed("hook load completed", {
        scope,
        user_id: currentProfile?.id || "",
        feed_query_result_count: page.posts.length,
      });
      const pinnedOwnPosts = ownRecentPosts.map((post) => ({
        ...post,
        client_pinned_at: post.client_pinned_at || post.created_at,
      }));
      const nextPosts = mergePosts(page.posts, pinnedOwnPosts)
        .map((post) => applyCurrentProfileToPost(post, currentProfile));
      // A quiet refresh with posts on show only brings their details up to
      // date. Swapping the list for the newly ranked first page dropped every
      // page loaded by scrolling and put other posts under the reader: back
      // from Swip, UrFeed looked reloaded, and Swip itself had moved to
      // another clip that then had to load. New posts arrive with a pull to
      // refresh or the next time Explore is opened.
      const keepInPlace = background && postsRef.current.some((post) => !isLocalPost(post));
      if (!keepInPlace || nextPageRef.current === undefined) saveNextPage(page.next);
      setCurrentUserId(currentProfile?.id || "");

      const nextLikedPosts = buildRemoteReactionSet(reactions.likes);
      const nextSavedPosts = buildRemoteReactionSet(reactions.saves);

      replaceMyReactions(reactions.reactions);
      setLikedPosts(nextLikedPosts);
      setSavedPosts(nextSavedPosts);
      writeStoredSet(LIKE_STORAGE_KEY, nextLikedPosts);
      writeStoredSet(SAVE_STORAGE_KEY, nextSavedPosts);

      setPosts((current) => {
        if (keepInPlace && current.length) {
          const refreshed = refreshPostsInPlace(current, nextPosts, hasPendingReactionSync);
          if (refreshed !== current) writeStoredPosts(scope, refreshed);
          return refreshed;
        }
        const localPosts = (current.length ? current : readStoredPosts(scope))
          .filter((post) => (
            isLocalPost(post) ||
            isClientPinnedPost(post) ||
            (isPendingReviewPost(post) && post.user_id === currentProfile?.id)
          ))
          .filter((post) => postBelongsInScope(post, scope))
          .map((post) => applyCurrentProfileToPost(post, currentProfile));
        const mergedPosts = mergePosts(nextPosts, localPosts);
        writeStoredPosts(scope, mergedPosts);
        return withHeld(mergedPosts, current);
      });
      FEED_LOADED.add(feedMemoryKey(scope));
      emptyRetryCountRef.current = 0;
    } catch (err) {
      const connectionLost = isNetworkUnavailable(err) || isConnectionFailure(err);
      const currentProfile = connectionLost
        ? null
        : await getCurrentUserProfile().catch(() => null);
      if (loadId !== loadIdRef.current) {
        return;
      }
      if (currentProfile?.id) setCurrentUserId(currentProfile.id);
      // A quiet refresh that failed leaves the posts on show exactly as they
      // are (the saved copy holds fewer posts than a scrolled feed).
      if (background && postsRef.current.length) return;
      // So does any other: only the reason is told.
      const postsOnShow = postsRef.current.length > 0;
      const cachedPosts = postsOnShow ? [] : readStoredPosts(scope).map((post) => applyCurrentProfileToPost(post, currentProfile));
      const visibleFallbackPosts = cachedPosts
        .filter((post) => postBelongsInScope(post, scope))
        .filter(isExplorePostVisibleInFeed);
      if (connectionLost) {
        announceConnectionTrouble();
      } else {
        showFeedRefreshToast(postsOnShow || visibleFallbackPosts.length > 0);
      }
      if (postsOnShow) {
        setError("");
        return;
      }
      if (visibleFallbackPosts.length) {
        setPosts(visibleFallbackPosts);
        setError("");
      } else if (connectionLost) {
        // Nothing saved to show yet: stay in the loading skeleton rather than
        // an error. The `online` listener below loads the feed on reconnect.
        setError("");
        keepLoading = true;
      } else {
        setError("feed-refresh-delayed");
      }
      if (!visibleFallbackPosts.length) scheduleEmptyRetry();
    } finally {
      if (loadId === loadIdRef.current) {
        setLoading(keepLoading);
        setRefreshing(false);
      }
    }
  }

  async function refreshCurrentReactions() {
    try {
      const reactions = await fetchCurrentUserReactions();
      const nextLikedPosts = buildRemoteReactionSet(reactions.likes);
      const nextSavedPosts = buildRemoteReactionSet(reactions.saves);
      likedPostsRef.current = nextLikedPosts;
      savedPostsRef.current = nextSavedPosts;
      replaceMyReactions(reactions.reactions);
      setLikedPosts(nextLikedPosts);
      setSavedPosts(nextSavedPosts);
      writeStoredSet(LIKE_STORAGE_KEY, nextLikedPosts);
      writeStoredSet(SAVE_STORAGE_KEY, nextSavedPosts);
    } catch {
      // Keep local reaction state if the network is unavailable.
    }
  }

  async function loadMore() {
    const cursor = nextPageRef.current;
    if (!cursor || pageRequestRef.current || loading || refreshing) return;
    const request = {};
    const key = feedMemoryKey(scope);
    pageRequestRef.current = request;
    setLoadingMore(true);
    const isCurrent = () => pageRequestRef.current === request && feedMemoryKey(scope) === key;
    try {
      const seenIds = new Set(postsRef.current.map((post) => post.id));
      const page = await readNextFeedPage(cursor, seenIds, ({ source, offset }) => {
        const options = { limit: FEED_PAGE_SIZE, offset };
        return source === "ranked"
          ? fetchRecommendedExplorePage(scope, { ...options, fallbackOffset: 0 })
          : fetchExplorePostPage(scope, options);
      }, isCurrent);
      if (!page || !isCurrent()) return;
      // The profile was already resolved on the first page. Opening another
      // page should not wait for another auth/profile round trip.
      const owner = currentUserId && readStoredProfile(currentUserId);
      const profile = owner && { id: currentUserId, name: owner.displayName, username: owner.username, avatar_url: owner.avatarUrl };
      const additions = page.posts.map((post) => applyCurrentProfileToPost(post, profile));
      if (additions.length) {
        setPosts((current) => mergePosts(additions, current));
      }
      saveNextPage(page.next);
      return true;
    } catch {
      // The same cursor remains available for retry.
      return false;
    } finally {
      if (pageRequestRef.current === request) {
        pageRequestRef.current = null;
        setLoadingMore(false);
      }
    }
  }

  async function refreshPostCounts(postIds) {
    const ids = Array.from(new Set((postIds || []).filter(Boolean)));
    if (!ids.length) {
      return;
    }

    try {
      const counts = await fetchExplorePostCounts(ids);
      if (!counts.size) {
        return;
      }

      setPosts((current) => {
        const nextPosts = current.map((post) => {
          const count = counts.get(post.id);
          // A post with an unsettled like/save toggle keeps its optimistic
          // counts; the sync worker refreshes it again once it settles.
          if (!count || hasPendingReactionSync(post.id)) {
            return post;
          }
          return { ...post, ...count };
        });
        writeStoredPosts(scope, nextPosts);
        return nextPosts;
      });
    } catch {
      // Keep optimistic counts if the exact count lookup is unavailable.
    }
  }

  useEffect(() => {
    load();
    return () => {
      loadIdRef.current += 1;
      pageRequestRef.current = null;
      window.clearTimeout(emptyRetryTimerRef.current);
    };
    // load captures feed scope/cache refs intentionally; scope is the reload trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  // A different account (or none) is signed in: drop everything this hook
  // holds for the previous one and load again.
  useEffect(() => {
    watchFeedAccount();
    function handleFeedReset() {
      loadIdRef.current += 1;
      pendingReactionRef.current.clear();
      nextPageRef.current = undefined;
      setNextPage(undefined);
      postsRef.current = [];
      likedPostsRef.current = new Set();
      savedPostsRef.current = new Set();
      setPosts([]);
      setLikedPosts(new Set());
      setSavedPosts(new Set());
      setHiddenPosts(new Set());
      setCurrentUserId("");
      setError("");
      load({ force: true });
    }
    window.addEventListener(EXPLORE_FEED_RESET_EVENT, handleFeedReset);
    return () => window.removeEventListener(EXPLORE_FEED_RESET_EVENT, handleFeedReset);
    // load is recreated each render; the listener only needs the latest scope.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  useEffect(() => {
    let returnTimer = 0;

    function refreshSilently() {
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      if (Date.now() - lastLoadAttemptRef.current < FEED_FOCUS_REFRESH_GAP_MS) return;
      load({ force: true, background: true });
    }

    // Just after: back after a few minutes, or with the internet back, the
    // refresh of returnRefresh.js goes first, and the same list is not asked
    // for twice.
    function refreshOnReturn() {
      window.clearTimeout(returnTimer);
      returnTimer = window.setTimeout(refreshSilently, 60);
    }

    function handleVisibilityChange() {
      if (document.visibilityState === "visible") refreshOnReturn();
    }

    function handleOnline() {
      lastLoadAttemptRef.current = 0;
      refreshOnReturn();
    }

    // Going offline is announced by the global network toast, not the feed.
    const refreshTimer = window.setInterval(refreshSilently, FEED_BACKGROUND_REFRESH_MS);
    window.addEventListener("online", handleOnline);
    window.addEventListener("focus", refreshOnReturn);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.clearInterval(refreshTimer);
      window.clearTimeout(returnTimer);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("focus", refreshOnReturn);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
    // The refresh worker intentionally tracks only this feed scope.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  useEffect(() => {
    return subscribeToExplorePosts(scope, {
      onDelete(payload) {
          const deletedId = payload.old?.id;
          logExploreFeed("realtime delete delivered", { scope, post_id: deletedId });
          if (!deletedId) {
            return;
          }

          setPosts((current) => {
            const nextPosts = current.filter((post) => post.id !== deletedId);
            writeStoredPosts(scope, nextPosts);
            return nextPosts;
          });
      },
      onInsert(payload) {
          const nextPost = payload.new;
          logExploreFeed("realtime insert delivered", {
            scope,
            post_id: nextPost?.id,
            user_id: nextPost?.user_id,
            visibility: nextPost?.post_privacy || "public",
            feed_scope: nextPost?.feed_scope || "",
          });
          const belongsInScope = postBelongsInScope(nextPost, scope);

          if (!nextPost || !belongsInScope || !isExplorePostVisibleInFeed(nextPost)) {
            return;
          }

          setPosts((current) => {
  if (!nextPost?.id || current.some((post) => post.id === nextPost.id)) {
    return current;
  }
  const own = markOwnArrival(nextPost, current, feedMemoryUserId);
  if (own.sending) return current;

  const nextPosts = mergePosts([own.post], current);
  writeStoredPosts(scope, nextPosts);
  return nextPosts;
});
      },
      onUpdate(payload) {
          const nextPost = payload.new;
          logExploreFeed("realtime update delivered", {
            scope,
            post_id: nextPost?.id,
            user_id: nextPost?.user_id,
            visibility: nextPost?.post_privacy || "public",
            feed_scope: nextPost?.feed_scope || "",
          });
          if (!nextPost) {
            return;
          }

          setPosts((current) => {
  const belongsInScope = postBelongsInScope(nextPost, scope);
  // Keep the optimistic like/save counts while this user's own toggle is
  // still syncing, otherwise the realtime snapshot rolls the number back
  // for a beat and rapid taps compound into a wrong total.
  const existing = current.find((post) => post.id === nextPost.id);
  // Realtime rows are the raw table snapshot — they carry no computed
  // recommendation score. Merging the row on its own drops the score for this
  // post, so mergePosts re-sorts it to a different slot and the card the reader
  // just tapped visibly jumps up/down or scrolls out of view. Preserve the
  // existing ranking fields (and the optimistic counts of an in-flight toggle)
  // so a like/save/comment update refreshes the card in place.
  const incoming = existing
    ? {
        ...existing,
        ...nextPost,
        recommendation_score: existing.recommendation_score ?? nextPost.recommendation_score,
        score: existing.score ?? nextPost.score,
        recommendation_surface: existing.recommendation_surface ?? nextPost.recommendation_surface,
        ...(hasPendingReactionSync(nextPost.id)
          ? { likes_count: existing.likes_count, saves_count: existing.saves_count }
          : {}),
      }
    : nextPost;
  const withoutUpdatedPost = current.filter((post) => post.id !== nextPost.id);
  const nextPosts = belongsInScope && isExplorePostVisibleInFeed(incoming)
    ? mergePosts([incoming], withoutUpdatedPost)
    : withoutUpdatedPost;

  writeStoredPosts(scope, nextPosts);
  return nextPosts;
});
      },
    });
  }, [scope]);

  useEffect(() => {
    let active = true;
    let unsubscribe = () => {};

    supabase.auth.getUser().then(({ data }) => {
      if (!active || !data?.user?.id) {
        return;
      }

      unsubscribe = subscribeToCurrentUserReactions(data.user.id, {
        async onChange() {
          try {
            const reactions = await fetchCurrentUserReactions();
            const nextLikedPosts = buildRemoteReactionSet(reactions.likes);
            const nextSavedPosts = buildRemoteReactionSet(reactions.saves);
            replaceMyReactions(reactions.reactions);
            setLikedPosts(nextLikedPosts);
            setSavedPosts(nextSavedPosts);
            writeStoredSet(LIKE_STORAGE_KEY, nextLikedPosts);
            writeStoredSet(SAVE_STORAGE_KEY, nextSavedPosts);
          } catch {
            // Keep optimistic state if a realtime refresh fails.
          }
        },
      });
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    function handleProfileUpdated(event) {
      const detail = event.detail || {};
      if (!detail.userId) {
        return;
      }

      // Only this person's own posts take the new name: posts they published
      // as a Space keep the Space's name and picture.
      setPosts((current) =>
        current.map((post) =>
          isPersonalPostOf(post, detail.userId)
            ? {
                ...post,
                user_id: post.user_id || detail.userId,
                author_name: detail.author_name || post.author_name,
                author_username: detail.author_username || post.author_username,
                author_avatar_url: detail.author_avatar_url || post.author_avatar_url,
              }
            : post,
        ),
      );
    }

    window.addEventListener("explore-profile-updated", handleProfileUpdated);
    return () => window.removeEventListener("explore-profile-updated", handleProfileUpdated);
  }, []);

  useEffect(() => {
    writeStoredPosts(scope, posts);
  }, [posts, scope]);

  useEffect(() => {
    // The list on this phone changed elsewhere: the posts shown take its
    // details, and the post it was about joins them if it is new. (The saved
    // list is cut to 50 posts; putting it in place of the one on screen threw
    // the reader back.)
    function mergeStoredPosts(postId = "") {
      const stored = readStoredPosts(scope).filter((post) => postBelongsInScope(post, scope)).filter(isLocallyVisiblePost);
      setPosts((current) => {
        if (!current.length) return stored;
        const refreshed = refreshPostsInPlace(current, stored, hasPendingReactionSync);
        const added = postId && !current.some((post) => post.id === postId) ? stored.find((post) => post.id === postId) : null;
        return added ? mergePosts([added], refreshed) : refreshed;
      });
    }

    function handleStorage(event) {
      // Another browser tab saved its list: only the details of the posts
      // here follow, never which posts there are.
      if (event.key === getPostsStorageKey(scope)) mergeStoredPosts();
      if (event.key === HIDE_STORAGE_KEY) setHiddenPosts(readStoredSet(HIDE_STORAGE_KEY));
    }

    function handleCacheEvent(event) {
      const detail = event.detail || {};
      // Post settings changed (Advanced Post Controls): merge them in place
      // in this feed and its in-memory copy, so the change shows at once.
      if (detail.type === "update-post" && detail.postId && detail.patch) {
        const merge = (list = []) => list.map((post) => (post?.id === detail.postId ? { ...post, ...detail.patch } : post));
        setPosts((current) => merge(current));
        const memory = readFeedMemory(scope);
        if (memory?.posts?.some((post) => post?.id === detail.postId)) writeFeedMemory(scope, { posts: merge(memory.posts) });
        return;
      }
      // Deleted from a profile: gone here too, also when it is on the screen.
      if (detail.type === "delete-post" && detail.postId) {
        setPosts((current) => (current.some((post) => post.id === detail.postId) ? current.filter((post) => post.id !== detail.postId) : current));
        return;
      }
      // A like, save or comment count changed: take only that post's counts.
      // Reloading the whole list from storage cut it to the 50 posts kept
      // there, so a post further down vanished as it was liked.
      if (detail.scope === scope && detail.postId && /-(count|rollback)$/.test(String(detail.type || ""))) {
        const stored = readStoredPosts(scope).find((post) => post?.id === detail.postId);
        if (!stored) return;
        setPosts((current) => current.map((post) => (
          post.id === detail.postId
            ? {
                ...post,
                likes_count: stored.likes_count ?? post.likes_count,
                comments_count: stored.comments_count ?? post.comments_count,
                saves_count: stored.saves_count ?? post.saves_count,
                reactions: stored.reactions ?? post.reactions,
              }
            : post
        )));
        return;
      }
      if (detail.key === getPostsStorageKey(scope) || detail.scope === scope) {
        mergeStoredPosts(detail.postId);
      }
    }

    window.addEventListener("storage", handleStorage);
    window.addEventListener(EXPLORE_CACHE_EVENT, handleCacheEvent);
    return () => {
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener(EXPLORE_CACHE_EVENT, handleCacheEvent);
    };
  }, [scope]);

  async function submitPost(postInput) {
    haptics.medium("explore");
    const localId = `local-${scope}-${Date.now()}`;
    // With the outbox on, the first attempt and any retry share one idempotency
    // key so a lost-response retry can never create a duplicate post.
    const outboxOn = isPostOutboxReady();
    // The composer may already have saved this post under an id (kept in
    // case the app closes): the same id is used, so it is never posted twice.
    const clientPostId = outboxOn ? postInput?.client_post_id || newClientPostId() : "";
    const optimisticPost = buildLocalPost(postInput, scope, localId);
    if (clientPostId) optimisticPost.client_post_id = clientPostId;
    const optimisticScopes = getPostTargetScopes(optimisticPost, scope);
    const optimisticVisible = isLocallyVisiblePost(optimisticPost);

    try {
      setCreating(true);
      logExploreFeed("optimistic post routed", {
        local_id: localId,
        current_scope: scope,
        target_scopes: optimisticScopes,
        has_video: Boolean(optimisticPost.video_url),
      });

      if (optimisticScopes.includes(scope) && optimisticVisible) {
        setPosts((current) => mergePosts([optimisticPost], current));
      }

      let created = await publishExplorePost(
        clientPostId ? { ...postInput, client_post_id: clientPostId } : postInput,
        scope,
      );
      const createdScopes = getPostTargetScopes(created, scope);
      created = {
        ...created,
        client_pinned_at: new Date().toISOString(),
      };
      const createdVisible = isLocallyVisiblePost(created);
      // A new video is saved as "pending" (only its author sees it) until the
      // server's safety review approves it. Start that review now; it also
      // resumes after a restart (resumePendingVideoReviewJobs).
      if (created.video_url && isPendingReviewPost(created)) {
        startPendingVideoReviewJob({
          postId: created.id,
          userId: created.user_id || "",
          videoUrl: created.video_url,
          body: created.body || "",
          progress: 80,
          // The server also reviews it right after the faststart check
          // (api/explore-video-fix); this first look waits for that.
          nextRunAt: Date.now() + 20_000,
          message: i18nText("safetyReview.videoChecking"),
        });
      }

      setPosts((current) => {
        const withoutOptimisticPost = current.filter((post) => post.id !== localId);
        const nextPosts = createdVisible && createdScopes.includes(scope)
          ? mergePosts([created], withoutOptimisticPost)
          : withoutOptimisticPost;
        writeStoredPosts(scope, nextPosts);
        return nextPosts;
      });

      createdScopes
        .filter((targetScope) => targetScope !== scope)
        .forEach((targetScope) => {
          const currentTargetPosts = (readFeedMemory(targetScope)?.posts || readStoredPosts(targetScope))
          .filter((post) => post.id !== localId)
          .filter(isLocallyVisiblePost);
          const targetPosts = createdVisible ? mergePosts([created], currentTargetPosts) : currentTargetPosts;

          writeStoredPosts(targetScope, targetPosts);
          writeFeedMemory(targetScope, { posts: targetPosts });
        });

      // A scheduled post: followers hear about it when it goes live (the
      // server's publishing job), never before.
      const scheduledForLater = isScheduledForLater(created);
      if (scheduledForLater) showToast(i18nText("postControls.scheduledToast"), "success");
      if (isExplorePostVisibleInFeed(created) && !isAdvertDraft(created) && !scheduledForLater) {
        const followerTarget = created.actor_type === SPACE_IDENTITY_TYPE
          ? { identityType: SPACE_IDENTITY_TYPE, identityId: created.actor_id || created.space_id }
          : created.user_id;
        const followers = await fetchExploreFollowers(followerTarget).catch(() => []);
        await Promise.all(
          followers.map((followerId) =>
            createExploreNotification({
              user_id: followerId,
              actor_type: created.actor_type || "profile",
              actor_id: created.actor_id || created.user_id,
              actor_space_id: created.space_id || null,
              actor_name: created.author_name,
              actor_avatar_url: created.author_avatar_url,
              type: "post",
              post_id: created.id,
              post_preview: created.body,
              media_type: getPostMediaType(created),
            }),
          ),
        );
      }
      createdScopes.forEach((targetScope) => {
        window.dispatchEvent(new CustomEvent(EXPLORE_CACHE_EVENT, { detail: { scope: targetScope, postId: created.id, type: "post-created" } }));
      });
      logExploreFeed("published post routed", {
        post_id: created.id,
        current_scope: scope,
        target_scopes: createdScopes,
        has_video: Boolean(created.video_url),
      });
      // Published (any type: text, photo, voice, video, advert, Swip).
      haptics.success("explore");
      return {
        ok: true,
        post: created,
        warning: "",
      };
    } catch (err) {
      const message = friendlyErrorMessage(err, "Unable to sync post to backend right now.");
      const hasMediaUpload = Boolean(postInput?.image_url || postInput?.audio_url || postInput?.video_url);
      const isAdvertInput = isAdvertDraft(postInput);

      // Offline, the outbox below finishes the post on reconnect, so the feed
      // keeps showing it instead of an error; the global toast says why.
      setError(inlineErrorMessage(err, "Unable to sync post to backend right now."));

      // Durable retry: hand the post to the outbox to finish automatically when
      // the connection returns, and KEEP the optimistic post instead of
      // discarding it. Falls through to the legacy behaviour if the outbox is
      // off or the enqueue itself fails. An advert only when the connection
      // failed: a refused boost (not enough credits) would be refused again on
      // every retry, so the person is told now and keeps the draft.
      if (outboxOn && (!isAdvertInput || isNetworkUnavailable(err))) {
        try {
          await enqueuePost(postInput, scope, { id: clientPostId });
          setPosts((current) => {
            const next = current.map((post) => (post.id === localId ? { ...post, outbox_pending: true } : post));
            writeStoredPosts(scope, next);
            return next;
          });
          return {
            ok: true,
            warning: "We'll finish posting this automatically as soon as your connection is back.",
          };
        } catch {
          // Outbox unavailable — continue to the original handling below.
        }
      }

      if (hasMediaUpload || isAdvertInput) {
        setPosts((current) => {
          const nextPosts = current.filter((post) => post.id !== localId);
          writeStoredPosts(scope, nextPosts);
          return nextPosts;
        });
        return { ok: false, error: message };
      }

      return { ok: true, warning: message || "Saved locally for now." };
    } finally {
      setCreating(false);
    }
  }

  // Rapid like/unlike taps are coalesced per post: the UI flips instantly on
  // every tap while a single worker syncs only the latest desired state to the
  // backend. Counts are never written from the client — database triggers keep
  // explore_posts counts accurate — so interleaved requests can no longer push
  // a stale total that overshoots the real one.
  // What is wanted and what the server has are kept as one word each: "" for
  // off, "save", or the emoji of the like ("like", "love", ...).
  function getReactionTools(type) {
    return type === "like"
      ? { stateSetter: setLikedPosts, stateRef: likedPostsRef, storageKey: LIKE_STORAGE_KEY, countKey: "likes_count" }
      : { stateSetter: setSavedPosts, stateRef: savedPostsRef, storageKey: SAVE_STORAGE_KEY, countKey: "saves_count" };
  }

  function hasPendingReactionSync(postId) {
    return ["like", "save"].some((type) => {
      const entry = pendingReactionRef.current.get(`${type}:${postId}`);
      return Boolean(entry && (entry.running || entry.desired !== entry.synced));
    });
  }

  function applyReactionState(postId, type, active) {
    const { stateSetter, stateRef, storageKey } = getReactionTools(type);
    const nextSet = new Set(stateRef.current);
    if (active) {
      nextSet.add(postId);
    } else {
      nextSet.delete(postId);
    }
    stateRef.current = nextSet;
    stateSetter(nextSet);
    writeStoredSet(storageKey, nextSet);
    window.dispatchEvent(new CustomEvent(EXPLORE_CACHE_EVENT, { detail: { key: storageKey, type: `${type}-state` } }));
  }

  function reactionValue(postId, type) {
    if (!getReactionTools(type).stateRef.current.has(postId)) return "";
    return type === "like" ? readMyReaction(postId) : type;
  }

  // Draws the change from one word to the other: the button, the count and
  // the emojis of the post.
  function applyReactionValue(postId, type, before, after) {
    if (type === "like" && after) setMyReaction(postId, after);
    if (Boolean(before) !== Boolean(after)) applyReactionState(postId, type, Boolean(after));
    const delta = (after ? 1 : 0) - (before ? 1 : 0);
    const { countKey } = getReactionTools(type);
    setPosts((current) => {
      const nextPosts = current.map((post) => (
        post.id === postId
          ? {
              ...post,
              [countKey]: Math.max(0, (post[countKey] ?? 0) + delta),
              ...(type === "like" ? { reactions: moveReaction(post.reactions, before, after) } : {}),
            }
          : post
      ));
      writeStoredPosts(scope, nextPosts);
      window.dispatchEvent(new CustomEvent(EXPLORE_CACHE_EVENT, { detail: { scope, postId, type: `${type}-count` } }));
      return nextPosts;
    });
  }

  // chosen: the emoji picked by holding Like. It puts the like on, or changes
  // the emoji of one that is there; a plain tap switches it on or off.
  function toggleReaction(postId, type, chosen = "") {
    haptics.light("explore");

    const before = reactionValue(postId, type);
    const after = chosen || (before ? "" : type);
    if (before === after) return;
    if (type === "like") holdMyReaction(postId, true);
    applyReactionValue(postId, type, before, after);

    const key = `${type}:${postId}`;
    const entry = pendingReactionRef.current.get(key) || { desired: before, synced: before, running: false };
    entry.desired = after;
    pendingReactionRef.current.set(key, entry);
    runReactionSync(key, postId, type);
  }

  async function runReactionSync(key, postId, type) {
    const entry = pendingReactionRef.current.get(key);
    if (!entry || entry.running) {
      return;
    }
    entry.running = true;

    try {
      while (entry.desired !== entry.synced) {
        const target = entry.desired;
        const syncResult = await syncExploreReaction(postId, type, type === "like" ? target : Boolean(target));
        entry.synced = target;

        if (target && syncResult?.changed !== false) {
          const targetPost = postsRef.current.find((post) => post.id === postId);
          if (isAdvertDraft(targetPost)) {
            recordExploreAdvertEvent(targetPost, type, { surface: scope === "swip" ? "swip" : "urfeed" }).catch(() => false);
          }
          // The server tells the post's owner, and takes the notice back
          // when the like is taken back (explore_notify_post_reaction).
        }
      }

      entry.running = false;
      pendingReactionRef.current.delete(key);
      if (type === "like") holdMyReaction(postId, false);
      refreshPostCounts([postId]);
    } catch (err) {
      const shown = reactionValue(postId, type);
      entry.desired = entry.synced;
      entry.running = false;
      pendingReactionRef.current.delete(key);
      if (type === "like") holdMyReaction(postId, false);

      if (shown !== entry.synced) {
        applyReactionValue(postId, type, shown, entry.synced);
        window.dispatchEvent(new CustomEvent(EXPLORE_CACHE_EVENT, { detail: { scope, postId, type: `${type}-rollback` } }));
      }

      refreshPostCounts([postId]);
      dropPostIfUnavailable(err, postId);
      setError(inlineErrorMessage(err, `Unable to update ${type}.`));
      showToast(shortErrorToast(err, "Couldn't update post"), "danger");
    }
  }

  // The server said this account may no longer see the post (it was
  // excluded after this device cached it): forget it everywhere here.
  function dropPostIfUnavailable(err, postId) {
    if (postControlErrorCode(err) !== "KT_POST_UNAVAILABLE") return;
    setPosts((current) => current.filter((post) => post.id !== postId));
    removePostFromAllCaches(postId);
  }

  async function addComment(postId, body) {
    const content = typeof body === "string" || body?.body || body?.audio_url ? body : "";
    const hasCommentContent = typeof content === "string" ? content.trim() : String(content?.body || "").trim() || content?.audio_url;

    if (!hasCommentContent) {
      return;
    }

    haptics.light("explore");
    const targetPost = posts.find((post) => post.id === postId);
    const nextCount = (targetPost?.comments_count ?? 0) + 1;

    setPosts((current) => {
      const nextPosts = current.map((post) => {
        if (post.id !== postId) {
          return post;
        }

        return {
          ...post,
          comments_count: nextCount,
        };
      });
      writeStoredPosts(scope, nextPosts);
      window.dispatchEvent(new CustomEvent(EXPLORE_CACHE_EVENT, { detail: { scope, postId, type: "comment-count" } }));
      return nextPosts;
    });

    try {
      await createExploreComment(typeof content === "string" ? { post_id: postId, body: content } : { post_id: postId, ...content });
      if (isAdvertDraft(targetPost)) {
        recordExploreAdvertEvent(targetPost, "comment", { surface: scope === "swip" ? "swip" : "urfeed" }).catch(() => false);
      }
      refreshPostCounts([postId]);
      showToast("Comment posted.", "success");
      if (targetPost?.user_id && targetPost.user_id !== currentUserId) {
        await createExploreNotification({
          user_id: targetPost.user_id,
          type: "comment",
          post_id: targetPost.id,
          post_preview: targetPost.body,
          media_type: getPostMediaType(targetPost),
        });
      }
    } catch (err) {
      dropPostIfUnavailable(err, postId);
      setError(inlineErrorMessage(err, "Unable to add comment."));
      showToast(shortErrorToast(err, "Comment wasn't posted"), "danger");
    }
  }

  function bumpCommentCount(postId, delta = 1) {
    setPosts((current) => {
      const nextPosts = current.map((post) => {
        if (post.id !== postId) {
          return post;
        }

        return {
          ...post,
          comments_count: Math.max(0, (post.comments_count ?? 0) + delta),
        };
      });
      writeStoredPosts(scope, nextPosts);
      window.dispatchEvent(new CustomEvent(EXPLORE_CACHE_EVENT, { detail: { scope, postId, type: "comment-count" } }));
      return nextPosts;
    });
  }

  async function editPost(postId, nextBodyValue = "") {
    const post = posts.find((item) => item.id === postId);
    const nextBody = String(nextBodyValue);

    const trimmedBody = nextBody.trim();

    if (!trimmedBody && !post?.image_url && !post?.audio_url && !post?.video_url) {
      setError("A post needs text, an image, a video, or a voice note.");
      return;
    }

    const previousBody = post?.body ?? "";
    setPosts((current) => current.map((item) => (item.id === postId ? { ...item, body: trimmedBody } : item)));

    try {
      const updated = await updateExplorePost(postId, { body: trimmedBody });

      if (updated) {
        setPosts((current) => current.map((item) => (item.id === postId ? { ...item, ...updated } : item)));
      }
      return true;
    } catch (err) {
      setPosts((current) => current.map((item) => (item.id === postId ? { ...item, body: previousBody } : item)));
      showToast(shortErrorToast(err, "Post wasn't updated"), "danger");
      return false;
    }
  }

  async function deletePost(postId, options = {}) {
    if (options.confirm === true) {
      return false;
    }

    const previousPosts = posts;
    setPosts((current) => current.filter((post) => post.id !== postId));

    try {
      await deleteExplorePost(postId);
      removePostFromAllCaches(postId);
      showToast("Post has been deleted", "success");
      haptics.medium("explore");
      return true;
    } catch (err) {
      setPosts(previousPosts);
      showToast(shortErrorToast(err, "Post wasn't deleted"), "danger");
      return false;
    }
  }

  function hidePost(postId) {
    const targetPost = postsRef.current.find((post) => post.id === postId);
    if (targetPost) {
      recordRecommendationSignal(targetPost, "hide", { surface: scope }).catch(() => false);
      if (isAdvertDraft(targetPost)) {
        setExploreAdvertUserControl(targetPost, "hide").catch(() => false);
        recordExploreAdvertEvent(targetPost, "hide", { surface: scope === "swip" ? "swip" : "urfeed" }).catch(() => false);
      }
    }

    setHiddenPosts((current) => {
      const next = new Set(current);
      next.add(postId);
      writeStoredSet(HIDE_STORAGE_KEY, next);
      showToast(isAdvertDraft(targetPost) ? "Advertisement hidden." : "Post has been hidden", "info");
      return next;
    });
  }

  function muteAdvertiser(postId) {
    const targetPost = postsRef.current.find((post) => post.id === postId);
    if (!targetPost?.user_id || !isAdvertDraft(targetPost)) return;

    setExploreAdvertUserControl(targetPost, "mute_advertiser").catch(() => false);
    recordExploreAdvertEvent(targetPost, "mute", { surface: scope === "swip" ? "swip" : "urfeed" }).catch(() => false);
    const nextMuted = storeMutedExploreAdvertiser(targetPost.user_id);
    setMutedAdvertisers(nextMuted);
    showToast("Ads from account muted", "info");
  }

  function dismissPostLocally(postId) {
    if (!postId) return;

    setPosts((current) => {
      const nextPosts = current.filter((post) => post.id !== postId);
      writeStoredPosts(scope, nextPosts);
      return nextPosts;
    });
    removePostFromAllCaches(postId);
  }

  function includePost(post) {
    if (!post?.id || !postBelongsInScope(post, scope) || !isLocallyVisiblePost(post)) {
      return false;
    }

    setPosts((current) => {
      const nextPosts = mergePosts([post], current);
      writeStoredPosts(scope, nextPosts);
      writeFeedMemory(scope, { posts: nextPosts });
      return nextPosts;
    });
    return true;
  }

  // True once the report is sent (and the post hidden), false otherwise, so a
  // screen that took the post away at once can bring it back.
  async function reportPost(postId, reasonValue = "") {
    if (!canRunSafetyAction("report-post")) {
      setError("You are reporting too quickly. Please slow down for a moment.");
      return false;
    }

    const reason = String(reasonValue || "").trim();

    if (!reason) {
      return false;
    }

    try {
      const post = posts.find((item) => item.id === postId);
      const flags = contentHasModerationFlags(`${post?.body || ""} ${reason}`);
      await reportExplorePost(postId, flags.length ? `${reason} | flags: ${flags.join(", ")}` : reason);
      if (isAdvertDraft(post)) {
        await setExploreAdvertUserControl(post, "report", reason).catch(() => false);
        recordExploreAdvertEvent(post, "report", { surface: scope === "swip" ? "swip" : "urfeed" }).catch(() => false);
      }
      hidePost(postId);
      showToast(isAdvertDraft(post) ? "Reported, ad hidden" : "Reported, post hidden", "success");
      haptics.medium("explore");
      return true;
    } catch (err) {
      setError(inlineErrorMessage(err, "Unable to report post."));
      showToast(shortErrorToast(err, "Unable to report post."), "danger");
      return false;
    }
  }

  async function viewActivity(postId) {
    const post = posts.find((item) => item.id === postId);

    if (!post) {
      return;
    }

    if (isAdvertDraft(post)) {
      const analytics = await fetchExploreAdvertAnalytics(post).catch(() => null);
      if (analytics) {
        // Toasts are 25 characters at most, so this carries the two figures
        // that matter most; compact numbers keep it inside even at millions.
        showToast(`${compactCount(analytics.impressions)} views, ${compactCount(analytics.clicks)} clicks`, "info");
        return;
      }
    }

    showToast(`${compactCount(post.likes_count)} likes, ${compactCount(post.comments_count)} comments`, "info");
  }

  const blockedUsers = readBlockedUsers();
  return {
    posts: (paceExploreAdvertPosts(posts.filter((post) => {
      const isOwnPost = Boolean(currentUserId && post.user_id === currentUserId);
      const isMutedAdvert = isAdvertDraft(post) && mutedAdvertisers.has(post.user_id);
      return isOwnPost || (!isMutedAdvert && !hiddenPosts.has(post.id) && !blockedUsers.has(post.user_id));
    }), scope, currentUserId)),
    loading,
    isInitialLoading: loading && posts.length === 0,
    refreshing,
    isRefreshing: refreshing,
    error,
    creating,
    loadingMore,
    hasMore: Boolean(nextPage),
    nextPage,
    likedPosts,
    savedPosts,
    hiddenPosts,
    reload() {
      return load({ force: true });
    },
    loadMore,
    submitPost(...args) {
      if (guardGuestAction("publish", guestGateTarget)) return Promise.resolve(false);
      return submitPost(...args);
    },
    toggleLike(postId, reaction) {
      if (guardGuestAction("like", guestGateTarget)) return false;
      return toggleReaction(postId, "like", reactionKey(reaction));
    },
    toggleSave(postId) {
      if (guardGuestAction("save", guestGateTarget)) return false;
      return toggleReaction(postId, "save");
    },
    addComment(...args) {
      if (guardGuestAction("comment on", guestGateTarget)) return Promise.resolve(false);
      return addComment(...args);
    },
    bumpCommentCount,
    editPost,
    deletePost,
    hidePost,
    muteAdvertiser,
    includePost,
    dismissPostLocally,
    reportPost(...args) {
      if (guardGuestAction("report", guestGateTarget)) return Promise.resolve(false);
      return reportPost(...args);
    },
    viewActivity,
  };
}
