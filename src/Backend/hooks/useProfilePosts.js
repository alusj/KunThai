import { useCallback, useEffect, useRef, useState } from "react";

import { shortErrorToast } from "../services/friendlyErrorService";
import { haptics } from "../services/feedbackService";
import { showToast } from "../services/toastService";
import { EXPLORE_CACHE_EVENT, removePostFromAllCaches } from "../services/explore/cacheService";
import { keepCounted } from "../services/explore/postCounts.js";
import {
  PROFILE_POSTS_PAGE_SIZE,
  deleteExplorePost,
  fetchIdentityPosts,
  fetchSavedExplorePosts,
  updateExplorePost,
} from "../services/explore/postService";
import { mergePostPages } from "../services/explore/profilePostsModel";
import {
  clearProfilePostsMemory,
  readProfilePostsMemory,
  removePostFromProfilePostsMemory,
  writeProfilePostsMemory,
} from "../services/explore/profilePostsMemory";
import { EXPLORE_FEED_RESET_EVENT } from "./useExploreFeed";

// Each list remembers its last page for this app session, so a profile opened
// again shows its posts at once (see profilePostsMemory.js).
if (typeof window !== "undefined") {
  window.addEventListener(EXPLORE_FEED_RESET_EVENT, clearProfilePostsMemory);
  window.addEventListener(EXPLORE_CACHE_EVENT, (event) => {
    if (event?.detail?.type === "delete-post") removePostFromProfilePostsMemory(event.detail.postId);
  });
}

// A paginated server list of posts: an identity's posts (profile Feed/Swip
// tabs, My Posts) or the account's saved posts. `fetchPage({ offset, limit })`
// resolves to { posts, hasMore, nextOffset, total? }.
function usePagedPosts(fetchPage, key, enabled = true) {
  const remembered = enabled ? readProfilePostsMemory(key) : null;
  const [posts, setPosts] = useState(() => remembered?.posts || []);
  const [loading, setLoading] = useState(Boolean(enabled) && !remembered);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [hasMore, setHasMore] = useState(Boolean(remembered?.hasMore));
  const [total, setTotal] = useState(remembered ? remembered.total : null);
  // Goes up each time a post leaves this list (deleted or hidden), so counts
  // shown elsewhere can be read again.
  const [removedCount, setRemovedCount] = useState(0);
  const offsetRef = useRef(remembered?.nextOffset || 0);
  const requestRef = useRef(0);
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;
  const postsRef = useRef(posts);
  postsRef.current = posts;
  // The list key the posts on screen belong to. Another profile opened in the
  // same screen starts from its own remembered page, never the last one's.
  const keyRef = useRef(key);
  keyRef.current = key;
  const loadedKeyRef = useRef(remembered ? key : "");

  const reload = useCallback(async () => {
    const request = requestRef.current + 1;
    requestRef.current = request;
    if (!enabled) {
      setPosts([]);
      setLoading(false);
      setHasMore(false);
      return;
    }
    const listKey = keyRef.current;
    if (loadedKeyRef.current !== listKey) {
      const memory = readProfilePostsMemory(listKey);
      postsRef.current = memory?.posts || [];
      offsetRef.current = memory?.nextOffset || 0;
      loadedKeyRef.current = memory ? listKey : "";
      setPosts(postsRef.current);
      setHasMore(Boolean(memory?.hasMore));
      setTotal(memory ? memory.total : null);
    }
    // Posts already on screen (remembered from the last visit) stay while the
    // fresh page loads; the loading cards only show when there is nothing yet.
    const quiet = postsRef.current.length > 0;
    if (!quiet) setLoading(true);
    setError("");
    try {
      const page = await fetchRef.current({ offset: 0, limit: PROFILE_POSTS_PAGE_SIZE });
      if (request !== requestRef.current) return;
      offsetRef.current = page.nextOffset || 0;
      loadedKeyRef.current = listKey;
      setPosts(page.posts || []);
      setHasMore(Boolean(page.hasMore));
      setTotal(Number.isFinite(page.total) ? page.total : null);
    } catch {
      if (request !== requestRef.current) return;
      if (!quiet) setError("load-failed");
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, [enabled]);

  async function loadMore() {
    if (loadingMore || loading || !hasMore) return;
    const request = requestRef.current;
    setLoadingMore(true);
    try {
      const page = await fetchRef.current({ offset: offsetRef.current, limit: PROFILE_POSTS_PAGE_SIZE });
      if (request !== requestRef.current) return;
      offsetRef.current = page.nextOffset || offsetRef.current;
      setPosts((current) => mergePostPages(current, page.posts || []));
      setHasMore(Boolean(page.hasMore));
    } catch (loadError) {
      showToast(shortErrorToast(loadError, "Posts didn't load more"), "danger");
    } finally {
      setLoadingMore(false);
    }
  }

  useEffect(() => {
    reload();
  }, [key, reload]);

  // Remember what is on screen (likes, edits and deletes included) for the
  // next visit. Only a loaded list is remembered.
  useEffect(() => {
    if (!enabled || loading || error || loadedKeyRef.current !== key) return;
    writeProfilePostsMemory(key, { posts, hasMore, nextOffset: offsetRef.current, total });
  }, [enabled, key, posts, hasMore, total, loading, error]);

  // Another account signed in: never keep showing the previous one's list.
  useEffect(() => {
    function handleReset() {
      postsRef.current = [];
      loadedKeyRef.current = "";
      setPosts([]);
      reload();
    }
    window.addEventListener(EXPLORE_FEED_RESET_EVENT, handleReset);
    return () => window.removeEventListener(EXPLORE_FEED_RESET_EVENT, handleReset);
  }, [reload]);

  function patchPost(postId, patch) {
    setPosts((current) => current.map((post) => (post.id === postId ? { ...post, ...(typeof patch === "function" ? patch(post) : patch) } : post)));
  }

  function removePost(postId) {
    setPosts((current) => current.filter((post) => post.id !== postId));
    setTotal((current) => (Number.isFinite(current) ? Math.max(0, current - 1) : current));
    setRemovedCount((current) => current + 1);
  }

  async function editPost(postId, nextBody = "") {
    const post = posts.find((item) => item.id === postId);
    const body = String(nextBody || "").trim();
    if (!body && !post?.image_url && !post?.audio_url && !post?.video_url) return false;
    const previousBody = post?.body ?? "";
    patchPost(postId, { body });
    try {
      const updated = await updateExplorePost(postId, { body });
      if (updated) patchPost(postId, (post) => ({ ...updated, ...keepCounted(post, updated) }));
      return true;
    } catch (editError) {
      patchPost(postId, { body: previousBody });
      showToast(shortErrorToast(editError, "Post wasn't updated"), "danger");
      return false;
    }
  }

  async function deletePost(postId) {
    const previous = posts;
    removePost(postId);
    try {
      await deleteExplorePost(postId);
      removePostFromAllCaches(postId);
      showToast("Post has been deleted", "success");
      haptics.medium("explore");
      return true;
    } catch (deleteError) {
      setPosts(previous);
      setRemovedCount((current) => current + 1);
      showToast(shortErrorToast(deleteError, "Post wasn't deleted"), "danger");
      return false;
    }
  }

  return { posts, loading, loadingMore, error, hasMore, total, removedCount, reload, loadMore, patchPost, removePost, editPost, deletePost };
}

// Posts published by one identity (a person or a Space). surface: "feed",
// "swip" or "all". enabled: false holds the first request back (a tab that
// is not on screen yet).
export function useIdentityPosts(identity, surface = "all", { enabled = true } = {}) {
  const type = identity?.type || "";
  const id = identity?.id || "";
  const fetchPage = useCallback(
    (page) => fetchIdentityPosts({ type, id, key: id ? `${type}:${id}` : "" }, { ...page, surface }),
    [type, id, surface],
  );
  return usePagedPosts(fetchPage, `${type}:${id}:${surface}`, Boolean(id) && enabled);
}

// Posts the signed-in account saved.
export function useSavedPosts(userId = "") {
  const fetchPage = useCallback((page) => fetchSavedExplorePosts(page), []);
  return usePagedPosts(fetchPage, `saved:${userId}`, Boolean(userId));
}
