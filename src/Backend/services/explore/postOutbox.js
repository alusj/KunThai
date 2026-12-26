// Post outbox service (Phase 0, foreground drain).
//
// Ties the pure state machine (postOutboxCore) to IndexedDB persistence
// (postOutboxStore) and the browser's connectivity events. When enabled, a
// post that can't be published right now is persisted and retried
// automatically on reconnect / focus / next app open — so it is never lost to a
// bad network, a screen change, or the app closing.
//
// The publish routine is injected (setOutboxPublisher) so this module stays free
// of heavy imports and so Phase 1's Service Worker drain can reuse the same core
// with its own publisher.

import { isPostOutboxEnabled } from "./postOutboxConfig";
import {
  OUTBOX_STATUS,
  createOutboxRecord,
  isReady,
  isTerminal,
  markAttemptFailed,
  markDone,
  markSending,
  publishInputFor,
} from "./postOutboxCore";
import {
  deleteOutboxRecord,
  getAllOutboxRecords,
  isOutboxStorageAvailable,
  putOutboxRecord,
} from "./postOutboxStore";

import { showFinishedOwnPost } from "./ownPostArrival";
import { publishPostingNotice } from "./postingProgressService";
import { loadRecordFiles, removeOrphanFiles, removeRecordFiles, storeRecordFiles } from "./postOutboxFiles";

export const POST_OUTBOX_EVENT = "kunthai-post-outbox";

// A record leaving the outbox takes its files on disk with it
// (postOutboxFiles.js, iPhone).
async function removeRecord(id) {
  await deleteOutboxRecord(id);
  await removeRecordFiles(id);
}

// Kept in the phone's own log (lifecycleAudit), so a post that would not
// finish after a restart can be looked into afterwards: before this, the
// reason was gone as soon as the person dismissed the card.
function noteOutbox(name, note) {
  import("../lifecycleAudit")
    .then(({ recordLifecycle }) => recordLifecycle("post-outbox", name, String(note || "").slice(0, 300)))
    .catch(() => {});
}

// A scheduled post is saved now and goes live later: nothing to show yet.
function isScheduled(post) {
  const at = Date.parse(post?.publish_at || "");
  return Number.isFinite(at) && at > Date.now();
}

function describeRecord(record) {
  const input = record?.postInput || {};
  const video = input.video_file;
  const image = input.image_file;
  return [
    `try ${record?.attempts || 0}`,
    video ? `video ${Math.round((Number(video.size) || 0) / 1024)} KB` : "",
    image ? `photo ${Math.round((Number(image.size) || 0) / 1024)} KB` : "",
  ].filter(Boolean).join(", ");
}
export const OUTBOX_SYNC_TAG = "kunthai-post-outbox";

// Posts this page is sending itself right now. Each is also kept in the
// outbox (keepPostForResume) in case the app is closed first; the drain leaves
// them alone while this page still has them in hand.
const liveIds = new Set();
const KEPT_FLAG_KEY = "kunthai.postKept";

function setKeptFlag(id) {
  try {
    if (id) localStorage.setItem(KEPT_FLAG_KEY, id);
    else localStorage.removeItem(KEPT_FLAG_KEY);
  } catch {
    // Storage unavailable: only the "interrupted" notice is affected.
  }
}

function clearKeptFlag(id) {
  try {
    if (localStorage.getItem(KEPT_FLAG_KEY) === id) localStorage.removeItem(KEPT_FLAG_KEY);
  } catch {
    // Storage unavailable.
  }
}

// A post from an earlier start of the app is waiting to be finished.
export function hasKeptPostToResume() {
  try {
    return Boolean(localStorage.getItem(KEPT_FLAG_KEY));
  } catch {
    return false;
  }
}

// Saves a post (its text and its media files) before it starts uploading. If
// the app is closed or restarted before it is published, the next start
// finishes it from this copy instead of losing it. Resolves the id to post
// under ("" when it could not be saved; the post then goes on as before).
export async function keepPostForResume(postInput, scope, id) {
  if (!isPostOutboxReady()) return "";
  try {
    // iPhone: the photo and video go to disk first (see postOutboxFiles.js).
    const fresh = createOutboxRecord(postInput, scope, { id });
    // Named as in hand before its files are written, so the start-up tidy
    // (removeOrphanFiles) never takes them for leftovers.
    liveIds.add(fresh.id);
    const record = await storeRecordFiles(fresh);
    await putOutboxRecord(record);
    // The phone can refuse to store the copy (no room for the video) without
    // saying so. Only a copy that is really there counts as kept: otherwise
    // the next start would wait for a post that does not exist.
    const stored = (await getAllOutboxRecords()).some((item) => item.id === record.id);
    if (!stored) {
      liveIds.delete(record.id);
      noteOutbox("not-kept", describeRecord(record));
      return "";
    }
    setKeptFlag(record.id);
    return record.id;
  } catch (error) {
    liveIds.delete(id);
    noteOutbox("not-kept", error?.message || error);
    return "";
  }
}

// The page finished with the post itself (published, cancelled, or refused):
// the saved copy goes.
export async function releaseKeptPost(id) {
  if (!id || !liveIds.has(id)) return;
  liveIds.delete(id);
  clearKeptFlag(id);
  await removeRecord(id).catch(() => {});
}

// The page could not finish the post (no connection, the app went to the
// background): the saved copy is sent as soon as it can be.
export function sendKeptPostLater(id) {
  if (!id || !liveIds.has(id)) return false;
  liveIds.delete(id);
  emit("queued", { id });
  registerBackgroundSync();
  scheduleDrain(1500);
  return true;
}

let publisher = null;
let draining = false;
let orphansCleared = false;
let scheduled = null;
let wired = false;

// publisher: (postInput, scope) => Promise<serverPost>
export function setOutboxPublisher(fn) {
  if (typeof fn === "function") publisher = fn;
}

// A post is being sent right now (the app must not reload under it).
export function isPostOutboxDraining() {
  return draining;
}

export function isPostOutboxReady() {
  return isPostOutboxEnabled() && isOutboxStorageAvailable();
}

function emit(type, detail) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(POST_OUTBOX_EVENT, { detail: { type, ...detail } }));
}

function isOffline() {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

// KunThai is in the background: the phone holds uploads there, so a try
// made now only fails.
function isHidden() {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

function looksLikeNoConnection(error) {
  const message = String(error?.message || error || "").toLowerCase();
  return isOffline() || isHidden() || error?.name === "TypeError"
    || /failed to fetch|network|load failed|timed? ?out|connection/.test(message);
}

// Best-effort Service Worker Background Sync registration (Phase 1). When the
// browser supports it (Chromium), the SW is woken on reconnect and asks any
// client to drain. Unsupported browsers (iOS Safari, Firefox) simply skip this
// and rely on the foreground drains — the post is never lost either way.
function registerBackgroundSync() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker.ready
    .then((registration) => registration.sync?.register(OUTBOX_SYNC_TAG))
    .catch(() => {
      // Background Sync unavailable or blocked — foreground drains still cover it.
    });
}

// Persist a post for durable, retried delivery. Returns the created record (its
// id doubles as the post's client_post_id).
export async function enqueuePost(postInput, scope, { id } = {}) {
  const record = await storeRecordFiles(createOutboxRecord(postInput, scope, { id }));
  await putOutboxRecord(record);
  // From here it is an ordinary queued post, sent by the drain.
  liveIds.delete(record.id);
  emit("queued", { record });
  registerBackgroundSync();
  scheduleDrain(0);
  return record;
}

// Read the current queue for the pending-posts UI.
export function listOutboxRecords() {
  if (!isPostOutboxReady()) return Promise.resolve([]);
  // Posts this page is sending itself have their own progress card.
  return getAllOutboxRecords().then((records) => (records || []).filter((record) => !liveIds.has(record.id)));
}

// User-initiated retry of a failed post: reset it to pending and drain now.
export async function retryOutboxRecord(id) {
  const records = await getAllOutboxRecords();
  const record = records.find((item) => item.id === id);
  if (!record) return;
  await putOutboxRecord({
    ...record,
    status: OUTBOX_STATUS.PENDING,
    attempts: 0,
    nextAttemptAt: Date.now(),
    lastError: "",
    updatedAt: Date.now(),
  });
  emit("queued", { record });
  registerBackgroundSync();
  scheduleDrain(0);
}

// User-initiated discard: drop the queued post entirely.
export async function discardOutboxRecord(id) {
  await removeRecord(id);
  clearKeptFlag(id);
  emit("discarded", { id });
}

async function scheduleForPending() {
  const records = await getAllOutboxRecords();
  const now = Date.now();
  let soonest = Infinity;
  for (const record of records) {
    if (isTerminal(record)) continue;
    soonest = Math.min(soonest, Math.max(now, record.nextAttemptAt || now));
  }
  if (soonest !== Infinity) {
    scheduleDrain(Math.max(1000, soonest - now + 250));
  }
}

export async function drainOutbox() {
  if (!isPostOutboxReady() || draining || typeof publisher !== "function" || isOffline() || isHidden()) return;
  draining = true;
  try {
    const records = await getAllOutboxRecords();
    const now = Date.now();
    if (!orphansCleared) {
      orphansCleared = true;
      removeOrphanFiles([...records.map((record) => record.id), ...liveIds]);
    }
    for (const record of records) {
      if (isTerminal(record)) {
        // A completed record is cleared once seen; failed records are kept so
        // the user can retry them by hand.
        if (record.status === OUTBOX_STATUS.DONE) await removeRecord(record.id);
        continue;
      }
      if (liveIds.has(record.id) || !isReady(record, now)) continue;

      const sending = markSending(record, Date.now());
      await putOutboxRecord(sending);
      noteOutbox("resuming", describeRecord(sending));
      try {
        const serverPost = await publisher(await loadRecordFiles(publishInputFor(sending)), sending.scope);
        const done = markDone(sending, serverPost, Date.now());
        await putOutboxRecord(done);
        emit("published", { record: done, serverPost });
        if (!isScheduled(serverPost)) showFinishedOwnPost(done, serverPost, { notify: publishPostingNotice });
        await removeRecord(done.id);
        clearKeptFlag(done.id);
        noteOutbox("published", describeRecord(done));
      } catch (error) {
        // A try lost to the connection (or to the app going to the
        // background) is not counted: only real refusals use up the tries,
        // so a post is never given up on for being offline a while.
        const counted = looksLikeNoConnection(error)
          ? { ...sending, attempts: Math.max(1, (sending.attempts || 1) - 1) }
          : sending;
        const next = markAttemptFailed(counted, error, Date.now());
        await putOutboxRecord(next);
        noteOutbox(next.status === OUTBOX_STATUS.FAILED ? "gave-up" : "try-failed", `${describeRecord(next)}: ${error?.name || ""} ${error?.message || error || ""}`);
        emit(next.status === OUTBOX_STATUS.FAILED ? "failed" : "retry", { record: next });
        if (next.status === OUTBOX_STATUS.FAILED) clearKeptFlag(next.id);
      }
    }
  } finally {
    draining = false;
  }
  await scheduleForPending();
}

export function scheduleDrain(delay = 0) {
  if (!isPostOutboxReady() || scheduled) return;
  scheduled = setTimeout(() => {
    scheduled = null;
    drainOutbox();
  }, Math.max(0, delay));
}

// Wire the automatic drains once. Safe to call from multiple mounts.
export function startOutboxAutoDrain() {
  if (wired || typeof window === "undefined" || !isPostOutboxReady()) return;
  wired = true;
  window.addEventListener("online", () => scheduleDrain(300));
  window.addEventListener("focus", () => scheduleDrain(300));
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) scheduleDrain(300);
  });
  // The Service Worker's Background Sync handler asks the app to drain when the
  // browser wakes it on reconnect (Phase 1). Publishing always runs through the
  // real, correct app code path — the SW only nudges.
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", (event) => {
      if (event.data?.type === "kunthai-drain-outbox") scheduleDrain(0);
    });
  }
  // Drain anything left over from a previous session on startup.
  scheduleDrain(1200);
}
