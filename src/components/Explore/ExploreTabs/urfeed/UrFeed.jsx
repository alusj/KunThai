import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { useExploreFeed } from "../../../../Backend/hooks/useExploreFeed";
import { useReturnRefresh } from "../../../../Backend/hooks/useReturnRefresh";
import { paceExploreAdvertPosts } from "../../../../Backend/services/exploreService";
import { urFeedOrder } from "../../../../Backend/services/explore/steadyOrder";
import PullToRefresh from "../../../shared/PullToRefresh";
import FeedComposer from "./feed/components/FeedComposer";
import FeedList from "./feed/FeedList";
import { t } from "../../../../i18n";
import { useI18n as useUiLocale } from "../../../../i18n/index.js";

import { useLifecycleAudit } from "../../../../Backend/services/lifecycleAudit";
function feedActions(feed) {
  return {
    likedPosts: feed.likedPosts,
    savedPosts: feed.savedPosts,
    onLike: feed.toggleLike,
    onSave: feed.toggleSave,
    onComment: feed.addComment,
    onCommentCountChange: feed.bumpCommentCount,
    onEdit: feed.editPost,
    onDelete: feed.deletePost,
    onHide: feed.hidePost,
    onMuteAdvertiser: feed.muteAdvertiser,
    onReport: feed.reportPost,
    onViewActivity: feed.viewActivity,
  };
}

const ALWAYS_ON_SHOW = { get: () => true, subscribe: () => () => {} };

// Scrolls to a post opened from a notification once UrFeed is on show. Its
// own small component: it alone is drawn again when UrFeed is shown or
// hidden (activeStore), instead of every post in the feed.
function FeedFocusRequest({ activeStore, focusRequest, posts }) {
  const active = useSyncExternalStore(activeStore.subscribe, activeStore.get);
  const handledFocusKeyRef = useRef("");

  useEffect(() => {
    const requestKey = focusRequest?.key || "";
    const postId = focusRequest?.postId || "";
    if (!active || !requestKey || !postId || handledFocusKeyRef.current === requestKey) return undefined;
    if (!posts.some((post) => post.id === postId)) return undefined;

    // Wait until the notification screen and tab transition have released
    // their scroll restoration. A deterministic jump is more reliable than a
    // long smooth scroll whose destination shifts as media finishes laying out.
    const focusTimer = window.setTimeout(() => {
      const node = document.getElementById(`post-${postId}`);
      if (!node) return;

      handledFocusKeyRef.current = requestKey;
      node.scrollIntoView({ behavior: "auto", block: "center" });
      node.classList.remove("kt-notification-post-focus");
      void node.offsetWidth;
      node.classList.add("kt-notification-post-focus");

      window.setTimeout(() => {
        node.scrollIntoView({ behavior: "auto", block: "center" });
        if (focusRequest.openComments) {
          window.dispatchEvent(new CustomEvent("explore-open-post-comments", {
            detail: { postId, commentId: focusRequest.commentId || "" },
          }));
        }
      }, 120);
      window.setTimeout(() => node.classList.remove("kt-notification-post-focus"), 2200);
    }, 420);

    return () => window.clearTimeout(focusTimer);
  }, [active, focusRequest, posts]);

  return null;
}

export default function UrFeed({ activeStore = ALWAYS_ON_SHOW, focusRequest = null, profile, onViewProfile }) {
  useLifecycleAudit("section", "UrFeed");
  const { locale: memoLocale } = useUiLocale();
  const feed = useExploreFeed("feed", { heldIds: urFeedOrder.heldIds });
  const circleFeed = useExploreFeed("connections", { heldIds: urFeedOrder.heldIds });
  useEffect(() => {
    const focusedPost = focusRequest?.post;
    if (!focusedPost?.id) return;

    if (focusedPost.feed_scope === "connections") {
      circleFeed.includePost(focusedPost);
    } else {
      feed.includePost(focusedPost);
    }
    // The request key is the deliberate insertion trigger. Feed hook objects
    // are recreated as their state changes and must not replay this effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest?.key, focusRequest?.post]);
  // A pull to refresh asks for a new list, so it is ranked anew once both
  // feeds have answered. Anything else that arrives leaves the posts being
  // read where they are (steadyOrder.js).
  const [refreshCount, setRefreshCount] = useState(0);
  async function reloadFeeds() {
    await Promise.all([feed.reload(), circleFeed.reload()]);
    urFeedOrder.reset();
    setRefreshCount((count) => count + 1);
  }
  // Back after a few minutes: the same new list, under the skeleton. Should it
  // come after the skeleton has gone, the posts being read stay in place.
  useReturnRefresh("UrFeed", async ({ covered }) => {
    await Promise.all([feed.reload(), circleFeed.reload()]);
    if (!covered()) return;
    urFeedOrder.reset();
    setRefreshCount((count) => count + 1);
  });
  const posts = useMemo(
    () => {
      const combined = [
        ...feed.posts.map((post) => ({ ...post, contextLabel: "UrFeed" })),
        ...circleFeed.posts.map((post) => ({ ...post, contextLabel: t("explore.fromCircle") })),
      ];
      const deduped = Array.from(new Map(combined.map((post) => [post.id, post])).values());

      const ranked = deduped.sort((first, second) => {
        const firstPinnedAt = Date.parse(first.client_pinned_at || "");
        const secondPinnedAt = Date.parse(second.client_pinned_at || "");
        const firstPinned = Number.isFinite(firstPinnedAt) && Date.now() - firstPinnedAt < 24 * 60 * 60 * 1000;
        const secondPinned = Number.isFinite(secondPinnedAt) && Date.now() - secondPinnedAt < 24 * 60 * 60 * 1000;
        if (firstPinned !== secondPinned) return secondPinned ? 1 : -1;
        if (firstPinned && secondPinned && secondPinnedAt !== firstPinnedAt) return secondPinnedAt - firstPinnedAt;

        const firstScore = Number(first.recommendation_score ?? first.score);
        const secondScore = Number(second.recommendation_score ?? second.score);
        if (Number.isFinite(firstScore) || Number.isFinite(secondScore)) {
          const difference = (Number.isFinite(secondScore) ? secondScore : 0) - (Number.isFinite(firstScore) ? firstScore : 0);
          if (difference !== 0) return difference;
        }
        return new Date(second.created_at || 0) - new Date(first.created_at || 0);
      });
      return urFeedOrder.apply(paceExploreAdvertPosts(ranked, "feed", profile?.userId || ""));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [feed.posts, circleFeed.posts, profile?.userId, memoLocale, refreshCount],
  );
  useLayoutEffect(() => urFeedOrder.commit(posts), [posts]);
  // The person's own post goes in at the top. If they are further down by
  // then, what they read stays where it is on the screen.
  const firstPostId = posts[0]?.id || "";
  const firstPostRef = useRef({ id: firstPostId, top: 0 });
  const topOfPost = (id) => document.getElementById(`post-${id}`)?.getBoundingClientRect().top;
  if (firstPostRef.current.id !== firstPostId) firstPostRef.current.top = topOfPost(firstPostRef.current.id);
  useLayoutEffect(() => {
    const { id: before, top } = firstPostRef.current;
    firstPostRef.current.id = firstPostId;
    if (!before || before === firstPostId || !activeStore.get()) return;
    // At the top of UrFeed the new post is what they want to see.
    const added = document.getElementById(`post-${firstPostId}`)?.getBoundingClientRect();
    if (!added || added.bottom > 0) return;
    // How far the post that was first has moved: nothing where the browser
    // has moved the page along by itself.
    const moved = topOfPost(before) - top;
    if (moved > 0) window.scrollBy(0, moved);
  }, [activeStore, firstPostId]);

  // Either timeline can continue while the other is loading, offline, or exhausted.
  const readyFeeds = [feed, circleFeed].filter((source) =>
    source.hasMore && !source.loading && !source.refreshing && !source.loadingMore
  );
  return (
    <PullToRefresh onRefresh={reloadFeeds}>
      <FeedFocusRequest activeStore={activeStore} focusRequest={focusRequest} posts={posts} />
      <FeedComposer
        profile={profile}
        creating={feed.creating}
        onSubmit={(postInput) => feed.submitPost(postInput)}
      />
      <FeedList
        profile={profile}
        posts={posts}
        // The first frame holds the posts near the top; the rest follow at
        // once in the background. A post being opened needs the whole list.
        progressive={!focusRequest}
        loading={(feed.loading || circleFeed.loading) && posts.length === 0}
        error={feed.error || circleFeed.error}
        onRetry={reloadFeeds}
        onPostNear={urFeedOrder.note}
        activeStore={activeStore}
        onLoadMore={() => Promise.race(readyFeeds.map((source) => source.loadMore()))}
        paginationReady={feed.nextPage !== undefined && circleFeed.nextPage !== undefined}
        paginationBusy={readyFeeds.length === 0}
        feedCursor={feed.nextPage}
        circleCursor={circleFeed.nextPage}
        hasMore={feed.hasMore || circleFeed.hasMore}
        loadingMore={feed.loadingMore || circleFeed.loadingMore}
        currentUserId={profile?.userId}
        onViewProfile={onViewProfile}
        emptyTitle={t("explore.noPostsYet")}
        emptyMessage={t("explore.feedEmptyMsg")}
        actionsByScope={{
          feed: feedActions(feed),
          connections: feedActions(circleFeed),
        }}
        {...feedActions(feed)}
      />
    </PullToRefresh>
  );
}
