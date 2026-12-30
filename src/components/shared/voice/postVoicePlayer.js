// The one player behind every voice POST (replies, comments and chat notes keep
// their own, VoiceNotePlayer). One <audio> element for the whole app, outside
// the feed:
//   - a voice post starts by itself once it is properly on screen, one at a
//     time, and stops when it is scrolled away;
//   - after the person pauses one, the next stay quiet until they press play;
//   - the padlock keeps one playing while they scroll or use the rest of
//     KunThai (LockedVoiceBar has its pause and close);
//   - leaving KunThai or locking the phone stops it.
// One shared element also means a phone that wants a touch before any sound is
// asked only once.

import { keepExploreAudio, voiceCommentAudioHandlers } from "../../Explore/shared/singleMediaPlayback";
import { VOICE_KEEP_RATIO, VOICE_START_RATIO, canLockVoicePost, mayStartByItself, pickVoicePost, voicePostLeft } from "./postVoiceRules";
import { onVoiceCaptureStart, prepareVoicePlayback, voiceCaptureActive } from "./voiceAudioSession";
import { voiceSourceType } from "./voiceNoteModel";

// A post passed at speed does not start.
const SETTLE_MS = 350;
const IDLE = Object.freeze({ postId: "", playing: false, starting: false, current: 0, duration: 0, locked: false, post: null });

const listeners = new Set();
const entries = new Map(); // node -> { post, autoplay, ratio }
const positions = new Map(); // postId -> seconds, for a post scrolled back to
const heard = new Set(); // played to the end since KunThai opened
const failed = new Set(); // this phone cannot play the file here
const rates = new Map();
let state = IDLE;
let audio = null;
let observer = null;
let settleTimer = 0;
let quiet = false;
let waitingForTouch = false;

function update(patch) {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

function reset() {
  state = IDLE;
  listeners.forEach((listener) => listener());
}

export function subscribePostVoice(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** What one post's card shows; the same object while nothing about it changes. */
export function postVoiceSnapshot(postId) {
  return state.postId === postId ? state : IDLE;
}

/** Where a post is now, or where it goes on from when it plays again. */
export function postVoicePlace(postId) {
  return state.postId === postId ? state.current : positions.get(postId) || 0;
}

export function lockedVoiceSnapshot() {
  return state.locked ? state : IDLE;
}

/** True when this phone cannot play the file with the shared player (old WebM on iPhone). */
export function postVoiceUnplayable(postId, src) {
  if (failed.has(postId)) return true;
  const type = voiceSourceType(src);
  return Boolean(type) && ensureAudio()?.canPlayType(type) === "";
}

/** What the player needs to know about a voice post (the bar shows who it is from). */
export function voicePostOf(post = {}) {
  return {
    id: String(post.id || ""),
    src: post.audio_url || "",
    seconds: Number(post.audio_duration_seconds) || 0,
    name: post.author_name || "",
    avatarUrl: post.author_avatar_url || "",
  };
}

/** Does this post get a padlock? Voice posts over 10 seconds this phone can play. */
export function voicePostCanLock(post) {
  return Boolean(post?.audio_url) && canLockVoicePost(post.audio_duration_seconds) && !postVoiceUnplayable(String(post.id), post.audio_url);
}

export function postVoiceRate(postId) {
  return rates.get(postId) || 1;
}

export function setPostVoiceRate(postId, rate) {
  rates.set(postId, rate);
  if (state.postId === postId) applyRate();
}

function applyRate() {
  const rate = postVoiceRate(state.postId);
  audio.preservesPitch = true;
  audio.webkitPreservesPitch = true;
  audio.defaultPlaybackRate = rate;
  audio.playbackRate = rate;
}

function ensureAudio() {
  if (audio || typeof document === "undefined") return audio;
  audio = document.createElement("audio");
  audio.preload = "none";
  audio.hidden = true;
  audio.dataset.ktPostVoice = "true";
  document.body.appendChild(audio);
  audio.addEventListener("play", () => {
    voiceCommentAudioHandlers.onPlay({ currentTarget: audio });
    update({ playing: true, starting: false });
  });
  audio.addEventListener("pause", () => {
    voiceCommentAudioHandlers.onPause({ currentTarget: audio });
    if (state.postId) update({ playing: false });
  });
  audio.addEventListener("timeupdate", () => {
    // Only while it plays: when everything stops, the element is put back to
    // its start, and the place reached must not be lost.
    if (audio.paused || !state.postId) return;
    positions.set(state.postId, audio.currentTime);
    update({ current: audio.currentTime });
  });
  audio.addEventListener("durationchange", () => {
    if (state.postId && Number.isFinite(audio.duration) && audio.duration > 0) update({ duration: audio.duration });
  });
  audio.addEventListener("ended", () => {
    voiceCommentAudioHandlers.onEnded({ currentTarget: audio });
    heard.add(state.postId);
    positions.delete(state.postId);
    keepExploreAudio(null);
    reset();
    settle();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") stopPostVoice();
  });
  window.addEventListener("pagehide", stopPostVoice);
  onVoiceCaptureStart(() => audio.pause());
  return audio;
}

async function start(post, { byItself = false } = {}) {
  const element = ensureAudio();
  if (!element || !post?.src) return;
  const reached = positions.get(post.id) || 0;
  // Slid to its very end before playing: play then means from the beginning.
  const from = post.seconds && reached >= post.seconds - 0.3 ? 0 : reached;
  if (state.postId !== post.id) {
    element.pause();
    state = { ...IDLE, postId: post.id, post, duration: Number(post.seconds) || 0, current: from };
  }
  update({ starting: true, post });
  if (element.getAttribute("src") !== post.src) element.src = post.src;
  applyRate();
  prepareVoicePlayback();
  if (Math.abs((element.currentTime || 0) - from) > 0.3) {
    try {
      element.currentTime = from;
    } catch {
      // Starts from the beginning instead.
    }
  }
  try {
    await element.play();
  } catch (error) {
    if (state.postId !== post.id) return;
    update({ starting: false, playing: !element.paused });
    if (error?.name === "AbortError") return; // Paused before it began.
    if (error?.name === "NotAllowedError") {
      if (byItself) waitForTouch();
      return;
    }
    failed.add(post.id);
    keepExploreAudio(null);
    reset();
  }
}

// Phones allow sound only after the person has touched the page once: the post
// on screen then starts with that touch, whatever it was for.
function waitForTouch() {
  if (waitingForTouch) return;
  waitingForTouch = true;
  const go = () => {
    waitingForTouch = false;
    window.removeEventListener("pointerup", go, true);
    window.removeEventListener("keydown", go, true);
    // After the tap has done its own work (a tap on play or pause wins).
    window.setTimeout(evaluate, 0);
  };
  window.addEventListener("pointerup", go, true);
  window.addEventListener("keydown", go, true);
}

function listEntries() {
  return [...entries.entries()].map(([node, entry]) => {
    const box = node.getBoundingClientRect();
    return { node, post: entry.post, postId: entry.post.id, autoplay: entry.autoplay, ratio: entry.ratio, center: box.top + box.height / 2 };
  });
}

// A menu, a chat or a sheet can cover the feed while its posts still count as
// on screen: only a card that can be touched starts.
function onTop(node) {
  const box = node.getBoundingClientRect();
  const y = box.top + box.height / 2;
  return [0.3, 0.7].some((part) => {
    const hit = document.elementFromPoint(box.left + box.width * part, y);
    return Boolean(hit && node.contains(hit));
  });
}

function otherSoundPlaying() {
  return [...document.querySelectorAll("audio")].some((item) => item !== audio && !item.paused && !item.muted);
}

function evaluate() {
  if (typeof document === "undefined") return;
  if (!mayStartByItself({
    locked: state.locked,
    quiet,
    playing: state.playing || state.starting,
    otherSound: otherSoundPlaying(),
    recording: voiceCaptureActive(),
    hidden: document.visibilityState === "hidden",
  })) return;
  const reachable = listEntries().filter((entry) => entry.ratio >= VOICE_START_RATIO && !failed.has(entry.postId) && onTop(entry.node));
  const next = pickVoicePost(reachable, { heard, middle: window.innerHeight / 2 });
  if (next) start(next.post, { byItself: true });
}

function settle() {
  window.clearTimeout(settleTimer);
  settleTimer = window.setTimeout(evaluate, SETTLE_MS);
}

function stopIfLeft() {
  if (!state.postId || state.locked) return;
  if (voicePostLeft([...entries.values()].map((entry) => ({ postId: entry.post.id, ratio: entry.ratio })), state.postId)) {
    audio?.pause();
    reset();
  }
}

/** A voice post's card is on the page. Returns what to call when it leaves. */
export function watchVoicePost(node, post, { autoplay = false } = {}) {
  if (!node || typeof IntersectionObserver === "undefined") return () => {};
  if (!observer) {
    observer = new IntersectionObserver((changes) => {
      changes.forEach((change) => {
        const entry = entries.get(change.target);
        if (entry) entry.ratio = change.isIntersecting ? change.intersectionRatio : 0;
      });
      stopIfLeft();
      settle();
      // The bars at the top and bottom of the screen cover what is under them.
    }, { threshold: [0, VOICE_KEEP_RATIO, VOICE_START_RATIO], rootMargin: "-56px 0px -56px 0px" });
  }
  entries.set(node, { post, autoplay, ratio: entries.get(node)?.ratio || 0 });
  observer.observe(node);
  return () => {
    entries.delete(node);
    observer.unobserve(node);
    // The card may be drawn again at once (new settings, a refreshed post).
    window.setTimeout(stopIfLeft, 150);
  };
}

/** Play or pause, pressed by the person. */
export function togglePostVoice(post) {
  if (state.postId === post.id && state.playing) {
    quiet = true;
    audio.pause();
    return;
  }
  quiet = false;
  heard.delete(post.id);
  if (state.postId !== post.id) {
    // Another post was kept playing: this one takes over, unlocked.
    keepExploreAudio(null);
  }
  start(post);
}

/** The handle was put somewhere: it goes on from there, now or when it plays. */
export function seekPostVoice(post, seconds) {
  positions.set(post.id, seconds);
  heard.delete(post.id);
  if (state.postId === post.id) {
    audio.currentTime = seconds;
    update({ current: seconds });
  } else {
    update({}); // Its card moves the handle there.
  }
}

/** The padlock: keep this post playing everywhere, or let it follow the scroll again. */
export function togglePostVoiceLock(post) {
  if (state.locked && state.postId === post.id) {
    keepExploreAudio(null);
    update({ locked: false });
    stopIfLeft();
    return;
  }
  quiet = false;
  heard.delete(post.id);
  const playing = state.postId === post.id && state.playing;
  ensureAudio();
  if (!playing) start(post);
  keepExploreAudio(audio);
  update({ locked: true });
}

/** Play / pause on the small player bar. */
export function toggleLockedVoice() {
  if (!state.locked) return;
  if (state.playing) audio.pause();
  else start(state.post);
}

/** Close on the small player bar: it stops, and the next posts stay quiet. */
export function closeLockedVoice() {
  quiet = true;
  stopPostVoice();
}

/** Everything about voice posts stops (leaving KunThai, signing out). */
export function stopPostVoice() {
  window.clearTimeout(settleTimer);
  if (!state.postId) return;
  keepExploreAudio(null);
  audio?.pause();
  reset();
}
