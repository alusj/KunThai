const SWIP_CATEGORIES = [
  { id: "entertainment", label: "Entertainment" },
  { id: "connections", label: "Connections" },
  { id: "religious", label: "Religious" },
  { id: "health", label: "Health" },
  { id: "education", label: "Education" },
];

export function getVideoCategory(post) {
  const text = [post?.swip_category, post?.category, post?.body, ...(post?.hashtags || [])]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  return SWIP_CATEGORIES.find((category) => text.includes(category.id))?.id || "";
}

export function getVideoCategoryLabel(post) {
  const category = getVideoCategory(post);
  return SWIP_CATEGORIES.find((item) => item.id === category)?.label || "";
}

export function getSwipContext(post, currentUserId = "") {
  const mediaMeta = post?.media_meta || post?.mediaMeta || {};
  if (post?.post_type === "advert" || post?.category === "advert" || mediaMeta?.advert) {
    return "Sponsored";
  }

  if (currentUserId && post?.user_id === currentUserId) {
    return "Your Swip";
  }

  if (post?.isFollowing || post?.feed_scope === "connections" || post?.source === "circle") {
    return "From your circle";
  }

  return "Suggested";
}

export function getSwipVideos(posts, onlyUserId = "") {
  return (posts || [])
    .map(normalizeSwipPost)
    .filter((post) => {
      if (!post?.id || !post.video_url) {
        return false;
      }

      if (onlyUserId && post.user_id !== onlyUserId) {
        return false;
      }

      return true;
    });
}

export function getSwipRepostSnapshot(post) {
  const snapshot = post?.media_meta?.repost || post?.mediaMeta?.repost || null;
  return snapshot?.videoUrl ? snapshot : null;
}

export function normalizeSwipPost(post) {
  if (!post || typeof post !== "object") {
    return null;
  }

  // A shared Swip carries the original video inside the repost snapshot so the
  // shared entry plays in place while crediting the original creator.
  const repost = getSwipRepostSnapshot(post);
  const ownVideoUrl = typeof post.video_url === "string" ? post.video_url.trim() : "";
  const videoUrl = ownVideoUrl || String(repost?.videoUrl || "").trim();
  if (!post.id || !videoUrl) {
    return null;
  }

  return {
    ...post,
    id: String(post.id),
    user_id: String(post.user_id || ""),
    author_name: String(post.author_name || post.profile?.display_name || post.profile?.name || "Profile"),
    author_username: String(post.author_username || post.profile?.username || "user").replace(/^@/, ""),
    author_avatar_url: String(post.author_avatar_url || post.profile?.avatar_url || ""),
    video_url: videoUrl,
    video_trim_start: post.video_trim_start ?? (ownVideoUrl ? null : repost?.videoTrimStart) ?? null,
    video_trim_end: post.video_trim_end ?? (ownVideoUrl ? null : repost?.videoTrimEnd) ?? null,
    swipRepost: ownVideoUrl ? null : repost,
    body: String(post.body || ""),
    created_at: post.created_at || new Date().toISOString(),
    likes_count: Number.isFinite(Number(post.likes_count)) ? Number(post.likes_count) : 0,
    comments_count: Number.isFinite(Number(post.comments_count)) ? Number(post.comments_count) : 0,
    saves_count: Number.isFinite(Number(post.saves_count)) ? Number(post.saves_count) : 0,
    hashtags: Array.isArray(post.hashtags) ? post.hashtags : [],
    mentions: Array.isArray(post.mentions) ? post.mentions : [],
  };
}

export function isRenderableSwipPost(post) {
  const normalized = normalizeSwipPost(post);
  if (!normalized) {
    return false;
  }

  try {
    const url = new URL(normalized.video_url, window.location.href);
    if (!["http:", "https:", "blob:", "data:"].includes(url.protocol)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

// Tall clips (9:16 and taller, give or take a little) fill the screen; anything
// wider (3:4, square, 16:9) shows whole over a blurred copy of itself, the way
// TikTok and Reels show TV-format video.
const SWIP_FILL_MAX_ASPECT = 0.68;
const swipVideoSizes = new Map();

function positiveNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

export function getSwipVideoFit(width, height) {
  const w = positiveNumber(width);
  const h = positiveNumber(height);
  if (!w || !h) return "";
  return w / h <= SWIP_FILL_MAX_ASPECT ? "fill" : "fit";
}

// The fit already known for a post: stored size, or one seen on this device.
export function getKnownSwipVideoFit(post) {
  const meta = post?.media_meta || post?.mediaMeta || {};
  const stored = getSwipVideoFit(
    meta.videoWidth ?? meta.width ?? post?.video_width,
    meta.videoHeight ?? meta.height ?? post?.video_height,
  );
  if (stored) return stored;
  const seen = post?.id ? swipVideoSizes.get(post.id) : null;
  return seen ? getSwipVideoFit(seen.width, seen.height) : "";
}

export function rememberSwipVideoSize(postId, width, height) {
  if (!postId || !getSwipVideoFit(width, height)) return;
  swipVideoSizes.set(postId, { width, height });
}

// A clip on screen that stands paused although nobody paused it: the player
// is still getting it going (loading, a start the phone dropped, coming back
// to the app). Swip starts it again by itself, so it counts as loading.
export function swipClipIsStarting(video, { userPaused = false, priming = false, covered = false, held = false, awaitingTap = false } = {}) {
  if (!video || userPaused || priming || covered || held || awaitingTap) return false;
  return Boolean(video.paused) && !video.ended;
}

// Some phones (low power mode in a browser) refuse every start without a
// touch. One refusal says little: the next try, 0.7 s later, usually works.
// Only a clip refused again and again for this long really needs a tap.
export const SWIP_REFUSED_FOR_MS = 4000;

export function swipStartNeedsTap(firstRefusedAt, now) {
  return firstRefusedAt > 0 && now - firstRefusedAt >= SWIP_REFUSED_FOR_MS;
}

// What sits over the clip in the middle: the play button, the spinner, or
// nothing. Never both. The play button is only for a clip the person paused,
// or one that cannot start without a tap (autoplay switched off in Settings,
// or a phone that keeps refusing). Anything else not playing yet is loading:
// the spinner.
export function swipCentreIndicator({ active = false, mediaError = false, loading = false, spinnerDue = false, pausedByTap = false, awaitingTap = false, starting = false } = {}) {
  if (mediaError) return "none";
  if (active && (pausedByTap || awaitingTap)) return "play";
  if ((loading && spinnerDue) || (active && starting)) return "spinner";
  return "none";
}

// Whether a clip's card counts as on screen, from its visibility reports.
// Several reports can arrive together when the phone is busy, so the last one
// counts: reading the first left a clip that had slid fully into view marked
// as off screen, paused under a spinner for good.
//
// `picked`: Swip and the profile viewer choose the one clip that plays, and
// it plays from the moment it is chosen, while it is still sliding in; only
// one that is really gone stops. In a list (saved posts, a profile's posts)
// a card plays once most of it shows.
export const SWIP_CARD_SHOWN = 0.72;
export const SWIP_CARD_GONE = 0.02;

export function swipCardOnScreen(reports, { picked = false } = {}) {
  const latest = reports?.[reports.length - 1];
  if (!latest?.isIntersecting) return false;
  return latest.intersectionRatio >= (picked ? SWIP_CARD_GONE : SWIP_CARD_SHOWN);
}
