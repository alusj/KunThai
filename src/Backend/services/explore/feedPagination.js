// The server offset counts rows before client-side visibility checks and ad insertion.
export function feedPage(posts, source, offset, rowCount, limit) {
  let next = null;
  if (rowCount === limit) next = { source, offset: offset + rowCount };
  else if (source === "ranked") next = { source: "recent", offset: 0 };
  return { posts, next };
}

export async function readNextFeedPage(cursor, seenIds, fetchPage, isCurrent) {
  while (cursor && isCurrent()) {
    const page = await fetchPage(cursor);
    if (!isCurrent()) return null;
    const posts = page.posts.filter((post) => !seenIds.has(post.id));
    if (posts.length || !page.next) return { posts, next: page.next };
    cursor = page.next;
  }
  return null;
}
