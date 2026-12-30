import { useSyncExternalStore } from "react";

import { MY_REACTIONS_STORAGE_KEY } from "./cacheService.js";

// The emojis that open when Like is held, in the order of the curve. A
// reaction is a like with an emoji: same row, same count. The keys are saved
// in explore_post_likes.reaction (its check lists the same six).
export const REACTIONS = [
  { key: "like", emoji: "👍", label: "post.like" },
  { key: "love", emoji: "❤️", label: "reactions.love" },
  { key: "funny", emoji: "😂", label: "reactions.funny" },
  { key: "fire", emoji: "🔥", label: "reactions.fire" },
  { key: "well_done", emoji: "👏", label: "reactions.wellDone" },
  { key: "respect", emoji: "🙏", label: "reactions.respect" },
];

const BY_KEY = new Map(REACTIONS.map((item) => [item.key, item]));

// "" for anything that is not one of the six (a click event, an old value).
export function reactionKey(value) {
  return typeof value === "string" && BY_KEY.has(value) ? value : "";
}

export function reactionInfo(key) {
  return BY_KEY.get(key) || BY_KEY.get("like");
}

// { love: 2, like: 5 } with one reaction taken from `from` and put on `to`
// ("" for none). The same object comes back when nothing changes.
export function moveReaction(counts, from, to) {
  if (from === to) return counts;
  const next = { ...(counts || {}) };
  if (from) {
    next[from] = Math.max(0, (Number(next[from]) || 0) - 1);
    if (!next[from]) delete next[from];
  }
  if (to) next[to] = (Number(next[to]) || 0) + 1;
  return next;
}

// The emojis a post shows, most used first. A post with only plain likes
// shows none: its thumb already says so.
export function topReactions(counts, limit = 3) {
  const used = REACTIONS.filter((item) => Number(counts?.[item.key]) > 0);
  if (!used.some((item) => item.key !== "like")) return [];
  return used
    .sort((first, second) => Number(counts[second.key]) - Number(counts[first.key]))
    .slice(0, limit)
    .map((item) => item.key);
}

// Which emoji this person chose, for the posts where it is not the plain
// thumb. Shared by every screen that shows the post; whether they like it at
// all stays with the feed's liked posts.
let mine = read();
const held = new Set();
const listeners = new Set();

function read() {
  try {
    const value = JSON.parse(localStorage.getItem(MY_REACTIONS_STORAGE_KEY) || "{}");
    return new Map(Object.entries(value || {}).filter(([, key]) => reactionKey(key)));
  } catch {
    return new Map();
  }
}

function publish(next) {
  mine = next;
  try {
    localStorage.setItem(MY_REACTIONS_STORAGE_KEY, JSON.stringify(Object.fromEntries(next)));
  } catch {
    // Kept in memory only.
  }
  listeners.forEach((listener) => listener());
}

export function readMyReaction(postId) {
  return mine.get(postId) || "like";
}

export function setMyReaction(postId, key) {
  const chosen = reactionKey(key) || "like";
  if (readMyReaction(postId) === chosen) return;
  const next = new Map(mine);
  if (chosen === "like") next.delete(postId);
  else next.set(postId, chosen);
  publish(next);
}

// While a choice is being sent, an answer from the server that was already on
// its way must not put the old emoji back.
export function holdMyReaction(postId, holding) {
  if (holding) held.add(postId);
  else held.delete(postId);
}

// What the server has for this account: { postId: key }.
export function replaceMyReactions(remote) {
  const next = new Map(Object.entries(remote || {}).filter(([, key]) => reactionKey(key) && key !== "like"));
  held.forEach((postId) => {
    if (mine.has(postId)) next.set(postId, mine.get(postId));
    else next.delete(postId);
  });
  const same = next.size === mine.size && Array.from(next).every(([postId, key]) => mine.get(postId) === key);
  if (!same) publish(next);
}

export function forgetMyReactions() {
  held.clear();
  if (mine.size) publish(new Map());
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// This person's emoji on a post, or "" when they do not like it.
export function useMyReaction(postId, liked) {
  const key = useSyncExternalStore(subscribe, () => readMyReaction(postId), () => "like");
  return liked ? key : "";
}
