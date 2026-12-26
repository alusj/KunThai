// The seller's notifications as one list. Admin news, tasks for the shop and
// everything that happened in it (a product paused, a review, a promotion)
// stand together, newest first, and the bell counts exactly what the list
// shows. Used by the bell (sellerHeaderService), the screen (SellerNotices)
// and the in-app banner (CrossServiceActivityHost). No imports, so tests can
// load it.

export const SELLER_NOTICE_SCOPE = "urmall:seller:notifications";

function timeOf(value) {
  const time = new Date(value || 0).getTime();
  return Number.isFinite(time) ? time : 0;
}

/**
 * One notice: { id, kind, created_at, unread, title, description, source }.
 * `source` is the campaign, task or activity it came from.
 */
export function buildSellerNotices({ campaigns, attention, activities } = {}) {
  const notices = [
    ...(campaigns || []).map((item) => ({
      id: `seller-campaign:${item.id}`,
      kind: "campaign",
      created_at: item.created_at || null,
      unread: item.status === "unread",
      title: item.title || "",
      description: item.body || "",
      source: item,
    })),
    // Only urgent tasks are notices.
    ...(attention || []).filter((item) => item.priority === "high").map((item) => ({
      id: `seller-alert:${item.id}`,
      kind: "task",
      created_at: item.createdAt || item.created_at || null,
      unread: true,
      title: item.title || "",
      description: item.description || "",
      source: item,
    })),
    ...(activities || []).map((item) => ({
      id: `seller-activity:${item.id}`,
      kind: "activity",
      created_at: item.createdAt || null,
      unread: true,
      title: item.title || "",
      description: item.description || "",
      source: item,
    })),
  ];
  return notices
    .map((notice) => ({ notice, time: timeOf(notice.created_at) }))
    .sort((a, b) => b.time - a.time)
    .map(({ notice }) => notice);
}

// --- What may make a sound -------------------------------------------------

// Products this person paused, resumed, priced... on this phone. They are
// listed and counted like every notice, but nobody needs a banner, a sound and
// a vibration about what they have just done themselves.
const OWN_LIMIT = 100;
const ownActivityIds = new Set();

export function noteOwnSellerActivity(activityId) {
  if (!activityId) return;
  ownActivityIds.add(String(activityId));
  if (ownActivityIds.size > OWN_LIMIT) ownActivityIds.delete(ownActivityIds.values().next().value);
}

let listsOpen = 0;

/** The notifications list is on screen; returns how to say it closed. */
export function sellerNoticeListOpened() {
  listsOpen += 1;
  let closed = false;
  return () => {
    if (closed) return;
    closed = true;
    listsOpen -= 1;
  };
}

/**
 * Whether a new notice may also show a banner, with its sound and vibration:
 * only news from somebody else, and only while the list itself is not open.
 */
export function sellerNoticeMayInterrupt(notice) {
  if (!notice || listsOpen > 0) return false;
  if (notice.kind === "campaign") return true;
  if (notice.kind !== "activity" || notice.source?.synthetic) return false;
  return !ownActivityIds.has(String(notice.source?.id || ""));
}
