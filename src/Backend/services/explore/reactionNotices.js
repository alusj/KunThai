// Like and save notices follow the likes: a like that is taken back takes its
// notice with it. These are the app's part of that.

function madeAt(item) {
  return new Date(item?.created_at || 0).getTime();
}

export function isWithdrawnNotice(item) {
  return Boolean(item?.withdrawn_at);
}

// The notices kept on the phone, less the ones the server no longer has. It
// can only say so for the stretch it just answered for: from the first notice
// to the last of its page (or to the very first, when the page was not full).
export function dropGoneNotices(stored, rows, { askedAt = Date.now(), before = "", limit = 0 } = {}) {
  const here = new Set(rows.map((row) => row.id));
  const newest = before ? new Date(before).getTime() : askedAt;
  const oldest = rows.length >= limit ? Math.min(...rows.map(madeAt)) : -Infinity;
  return stored.filter((item) => {
    if (here.has(item.id) || item._notification_source === "platform") return true;
    const at = madeAt(item);
    return at >= newest || at < oldest;
  });
}

// One line per post for likes, saves and shares, counting each person once.
export function groupNotices(notices, identityOf) {
  const groups = new Map();
  notices.forEach((item) => {
    const canGroup = ["like", "reaction", "share", "save"].includes(item.type);
    const key = canGroup ? item.group_key || `${item.type}:${item.post_id || item.media_type || "account"}` : item.id;
    const person = identityOf(item) || item.id;
    const current = groups.get(key);
    if (!current) {
      groups.set(key, { ...item, groupedItems: [item], groupedCount: 1, people: new Set([person]) });
      return;
    }
    current.people.add(person);
    // Every notice of the group, so that opening it marks them all as read.
    current.groupedItems.push(item);
    current.groupedCount = current.people.size;
    current.read = Boolean(current.read && item.read);
    if (madeAt(item) > madeAt(current)) {
      current.created_at = item.created_at;
      current.time_label = item.time_label;
    }
  });
  return Array.from(groups.values(), ({ people: _people, ...group }) => group)
    .sort((first, second) => madeAt(second) - madeAt(first));
}
