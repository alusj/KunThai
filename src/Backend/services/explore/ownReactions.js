// What this person liked and saved since the app was opened, with when the
// server had it. A list of their likes that was asked for before that is old
// news, however late it arrives.
const own = new Map();

// value: "" for off, "save", or the emoji of the like.
export function noteOwnReaction(type, postId, value) {
  own.set(`${type}:${postId}`, { type, postId, value, settledAt: Infinity });
}

// The server has answered: this is what it holds now.
export function settleOwnReaction(type, postId, value, now = Date.now()) {
  own.set(`${type}:${postId}`, { type, postId, value, settledAt: now });
}

export function forgetOwnReactions() {
  own.clear();
}

// remote: { likes: [postId], saves: [postId], reactions: { postId: emoji },
// askedAt } as fetchCurrentUserReactions returns it. Call it at the moment
// the lists are put to use.
export function withOwnReactions(remote) {
  const likes = new Set(remote?.likes);
  const saves = new Set(remote?.saves);
  const reactions = { ...(remote?.reactions || {}) };
  const askedAt = Number(remote?.askedAt) || 0;
  own.forEach(({ type, postId, value, settledAt }) => {
    if (settledAt < askedAt) return;
    const list = type === "like" ? likes : saves;
    if (value) list.add(postId);
    else list.delete(postId);
    if (type !== "like") return;
    if (value && value !== "like") reactions[postId] = value;
    else delete reactions[postId];
  });
  return { ...remote, likes, saves, reactions };
}
