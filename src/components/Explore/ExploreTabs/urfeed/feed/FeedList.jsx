import { Fragment, startTransition, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Share2, UserRoundPlus } from "lucide-react";

import { useExploreFollows } from "../../../../../Backend/hooks/useExploreFollows";
import { readExploreSettings } from "../../../../../Backend/services/explore/preferencesService";
import { shareKunThaiLink } from "../../../../../Backend/services/shareCtaService";
import { isAdvertPost } from "../../../shared/advertUtils";
import { initialFeedPostCount } from "../../../../../Backend/services/explore/feedMountHint";
import { fetchExploreConnections, getPostIdentity, recordExploreAdvertEvent, recordRecommendationSignal } from "../../../../../Backend/services/exploreService";
import { useI18n } from "../../../../../i18n";
import Avatar from "../../../shared/Avatar";
import EmptyState from "../../../shared/EmptyState";
import { isPostAuthorFollowed, togglePostAuthorFollow } from "../../../../../Backend/services/explore/followState";
import FeedPost from "./components/FeedPost";
import SuggestionFilterMenu from "../../../shared/SuggestionFilterMenu";
import {
  applySuggestionFilter,
  readSuggestionFilter,
  suggestionReason,
  suggestionSlotAfterPost,
  suggestionsForSlot,
  writeSuggestionFilter,
} from "../../../../../Backend/services/explore/suggestionFilters";
import { t as i18nText } from "../../../../../i18n/index";
import { useI18n as useUiLocale } from "../../../../../i18n/index.js";

export default function FeedList({
  posts,
  loading,
  error,
  likedPosts,
  savedPosts,
  onLike,
  onSave,
  onCommentCountChange,
  onEdit,
  onDelete,
  onHide,
  onMuteAdvertiser,
  onReport,
  onViewActivity,
  onViewProfile,
  currentUserId,
  actionsByScope,
  profile,
  emptyTitle = null,
  emptyMessage = null,
  showEmpty = false,
  activeStore,
  onLoadMore,
  paginationReady,
  paginationBusy,
  feedCursor,
  circleCursor,
  hasMore = false,
  loadingMore = false,
  progressive = false,
  onRetry = null,
  // Told as a post comes near the screen or leaves it (steadyOrder.js).
  onPostNear = null,
}) {
  const { t } = useI18n();
  const { followedUsers, toggleFollow } = useExploreFollows(currentUserId);
  // Progressive: the first frame draws only the posts around where the feed
  // opens (feedMountHint.js), so the screen shows sooner; the rest are added
  // straight after as a transition, which React builds in small pieces.
  const [mountLimit, setMountLimit] = useState(() => (progressive ? initialFeedPostCount() : Infinity));
  useEffect(() => {
    if (mountLimit !== Infinity) startTransition(() => setMountLimit(Infinity));
    // Once, right after the first frame.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const partial = progressive && mountLimit < (posts?.length || 0);
  // Scrolled close to the end of the part drawn so far before the rest has
  // arrived: draw the rest now rather than show an empty end.
  const [partialEnd, partialEndRef] = useState(null);
  useEffect(() => {
    if (!partialEnd || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) setMountLimit(Infinity);
    }, { rootMargin: "0px 0px 700px 0px" });
    observer.observe(partialEnd);
    return () => observer.disconnect();
  }, [partialEnd]);
  const shownPosts = partial ? posts.slice(0, mountLimit) : posts;
  const pager = hasMore ? (
    <FeedPageLoader
      activeStore={activeStore}
      onLoadMore={onLoadMore}
      busy={paginationBusy}
      feedCursor={feedCursor}
      circleCursor={circleCursor}
      loadingMore={loadingMore}
    />
  ) : null;

  function handleFollow(post) {
    return togglePostAuthorFollow(post, { followedUsers, toggleFollow, connectedText: t("feed.connectedToast") });
  }

  if ((loading || error) && !hasMore && !posts?.length) {
    // The feed could not load and is not trying right now: the loading cards
    // stay, with a way to try again at once (it also retries by itself).
    if (error && !loading && onRetry) {
      return (
        <>
          <div className="mt-4 flex justify-center px-4">
            <button
              type="button"
              onClick={() => onRetry()}
              className="h-10 rounded-full bg-slate-950 px-5 text-sm font-black text-white shadow-sm active:scale-[0.98]"
            >
              {i18nText("ui.literals.k042c862e4467")}
            </button>
          </div>
          <FeedListSkeleton />
        </>
      );
    }
    return <FeedListSkeleton />;
  }

  if (!posts?.length) {
    if (pager || !showEmpty) {
      return pager;
    }

    return (
      <div className="mt-4 w-full overflow-x-clip px-4 sm:px-5 lg:px-8">
        <EmptyState title={emptyTitle || t("feed.emptyTitle")} message={emptyMessage || t("feed.emptyMessage")} />
      </div>
    );
  }

  const suggestionsEnabled = readExploreSettings().feed.showSuggestedAccounts !== false;

  return (
    <div className="mt-4 w-full overflow-x-clip px-4 pb-8 sm:px-5 lg:px-8">
      <div className="w-full max-w-full space-y-4 overflow-x-clip">
        {(shownPosts || []).map((post, postIndex) => (
          <Fragment key={post.id}>
          <ObservedFeedPost post={post} onNear={onPostNear}>
            <FeedPost
            post={post}
            profile={profile}
            currentUserId={currentUserId}
            liked={(actionsByScope?.[post.feed_scope || "feed"]?.likedPosts || likedPosts)?.has?.(post.id)}
            saved={(actionsByScope?.[post.feed_scope || "feed"]?.savedPosts || savedPosts)?.has?.(post.id)}
            onLike={(reaction) => (actionsByScope?.[post.feed_scope || "feed"]?.onLike || onLike)?.(post.id, reaction)}
            onSave={() => (actionsByScope?.[post.feed_scope || "feed"]?.onSave || onSave)?.(post.id)}
            onCommentCountChange={(delta) => (actionsByScope?.[post.feed_scope || "feed"]?.onCommentCountChange || onCommentCountChange)?.(post.id, delta)}
            onEdit={(body) => (actionsByScope?.[post.feed_scope || "feed"]?.onEdit || onEdit)?.(post.id, body)}
            onDelete={() => (actionsByScope?.[post.feed_scope || "feed"]?.onDelete || onDelete)?.(post.id, { confirm: false })}
            onHide={() => (actionsByScope?.[post.feed_scope || "feed"]?.onHide || onHide)?.(post.id)}
            onMuteAdvertiser={() => (actionsByScope?.[post.feed_scope || "feed"]?.onMuteAdvertiser || onMuteAdvertiser)?.(post.id)}
            onReport={(reason) => (actionsByScope?.[post.feed_scope || "feed"]?.onReport || onReport)?.(post.id, reason)}
            onViewActivity={() => (actionsByScope?.[post.feed_scope || "feed"]?.onViewActivity || onViewActivity)?.(post.id)}
            onViewProfile={() =>
              onViewProfile?.({
                userId: post.user_id || "",
                ownerUserId: post.user_id || "",
                identityType: getPostIdentity(post).type,
                identityId: getPostIdentity(post).id,
                actorType: post.actor_type || "profile",
                actorId: post.actor_id || post.user_id || "",
                spaceId: post.space_id || (post.actor_type === "space" ? post.actor_id : ""),
                displayName: post.author_name || t("explore.profileFallback"),
                username: post.author_username || "",
                avatarUrl: post.author_avatar_url || "",
                accountType: post.actor_type === "space" ? "space" : "personal",
              })
            }
            followed={isPostAuthorFollowed(followedUsers, post)}
            onFollow={() => handleFollow(post)}
            isOwner={Boolean(currentUserId && post.user_id === currentUserId)}
            />
          </ObservedFeedPost>
          {suggestionsEnabled && suggestionSlotAfterPost(postIndex) >= 0 ? (
            <SuggestedAccountsCard
              slot={suggestionSlotAfterPost(postIndex)}
              currentUserId={currentUserId}
              followedUsers={followedUsers}
              onToggleFollow={toggleFollow}
              onViewProfile={onViewProfile}
            />
          ) : null}
          </Fragment>
        ))}
      </div>

      {partial ? <div ref={partialEndRef} aria-hidden="true" className="h-px" /> : hasMore || !paginationReady ? pager : (
        <div className="mx-auto mt-5 max-w-xl rounded-[24px] border border-slate-200 bg-white px-4 py-4 text-center shadow-sm">
          <p className="text-sm font-black text-slate-950">{t("feed.caughtUp")}</p>
          <p className="mt-1 text-sm font-semibold leading-6 text-slate-500">{t("feed.caughtUpShare")}</p>
          <button
            type="button"
            onClick={shareKunThaiLink}
            className="kt-pressable mx-auto mt-3 inline-flex h-10 items-center justify-center gap-2 rounded-2xl bg-slate-950 px-4 text-sm font-black text-white"
          >
            <Share2 size={16} />
            {t("feed.shareKunThai")}
          </button>
        </div>
      )}
    </div>
  );
}

// Only the footer follows tab visibility, so switching tabs never redraws all the cards.
function FeedPageLoader({ activeStore, onLoadMore, busy, loadingMore, feedCursor, circleCursor }) {
  const { t } = useI18n();
  const active = useSyncExternalStore(activeStore.subscribe, activeStore.get);
  const sentinel = useRef(null);
  const [nearEnd, setNearEnd] = useState(false);
  const [failures, setFailures] = useState(0);
  const loadRef = useRef(onLoadMore);
  const inFlight = useRef(false);
  loadRef.current = onLoadMore;

  useEffect(() => {
    if (!active || !sentinel.current) return undefined;
    const node = sentinel.current;
    // A few viewports of runway let readers continue through already loaded posts.
    const distance = Math.max(1800, window.innerHeight * 4);
    const observer = new IntersectionObserver(([entry]) => setNearEnd(entry.isIntersecting), {
      rootMargin: `0px 0px ${distance}px 0px`,
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
      setNearEnd(false);
    };
  }, [active]);

  useEffect(() => setFailures(0), [feedCursor, circleCursor]);

  useEffect(() => {
    if (!active || !nearEnd || busy || inFlight.current || failures >= 3) return undefined;
    const timer = window.setTimeout(async () => {
      inFlight.current = true;
      try {
        const progress = await loadRef.current();
        setFailures((current) => progress ? 0 : current + 1);
      } finally {
        inFlight.current = false;
      }
    }, failures ? 1000 * failures : 0);
    return () => window.clearTimeout(timer);
  }, [active, nearEnd, busy, failures, feedCursor, circleCursor]);

  return (
    <div ref={sentinel} className="mx-auto mt-5 flex min-h-12 items-center justify-center">
      {failures >= 3 && !loadingMore ? (
        <button type="button" onClick={() => setFailures(0)}
          className="rounded-full border border-slate-200 bg-white px-5 py-2.5 text-sm font-black text-sky-700 shadow-sm">
          {t("feed.showMore")}
        </button>
      ) : (
        <span role="status" aria-label={t("feed.loadingMore")}
          className={`h-7 w-7 rounded-full border-2 border-slate-200 border-t-sky-600 ${loadingMore ? "animate-spin" : "opacity-0"}`} />
      )}
    </div>
  );
}

const SUGGESTIONS_PER_PAGE = 5;
const SUGGESTIONS_CACHE_MS = 120_000;
// Every suggestions card in the feed shares one request (per account, for
// two minutes) instead of each card fetching the same list.
let suggestionsCache = { userId: "", at: 0, promise: null };
// The people last shown, so the cards are there at once when Explore opens
// again and the posts below them do not move.
let lastSuggestions = { userId: "", profiles: [] };

function loadSuggestions(currentUserId) {
  const fresh = suggestionsCache.promise
    && suggestionsCache.userId === currentUserId
    && Date.now() - suggestionsCache.at < SUGGESTIONS_CACHE_MS;
  if (!fresh) {
    const promise = fetchExploreConnections("discover", currentUserId).catch((error) => {
      if (suggestionsCache.promise === promise) suggestionsCache = { userId: "", at: 0, promise: null };
      throw error;
    });
    suggestionsCache = { userId: currentUserId, at: Date.now(), promise };
  }
  return suggestionsCache.promise;
}
const SUGGESTIONS_AUTO_SLIDE_MS = 6000;

function SuggestedAccountsCard({ slot = 0, currentUserId, followedUsers, onToggleFollow, onViewProfile }) {
  const { t } = useI18n();
  const [profiles, setProfiles] = useState(() => (lastSuggestions.userId === currentUserId ? lastSuggestions.profiles : []));
  // The card may take its place: always when it was there from the start,
  // otherwise only while its place is still below the screen. (It used to
  // push in between the posts being read when its people arrived late.)
  const [placed, setPlaced] = useState(() => profiles.length > 0);
  const placeRef = useRef(null);
  const [pendingIds, setPendingIds] = useState(() => new Set());
  const [pageIndex, setPageIndex] = useState(0);
  const [filter, setFilter] = useState(readSuggestionFilter);
  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const viewportRef = useRef(null);
  const dragRef = useRef(null);
  // Auto-advance ping-pongs between the first and last page so the loop point
  // is always a single-page slide instead of a long rewind.
  const autoDirRef = useRef(1);
  const interactingRef = useRef(false);

  useEffect(() => {
    let alive = true;

    loadSuggestions(currentUserId)
      .then((items) => {
        const people = (items || [])
            .filter((item) => item.identity_type !== "space" && item.user_id)
            .map((item) => ({
              user_id: item.user_id,
              display_name: item.name || item.display_name || "Profile",
              username: item.username || "user",
              avatar_url: item.avatar_url || "",
              account_type: item.account_type || "personal",
              reasonKind: item.reasonKind || "",
              mutual_count: Number(item.mutual_count) || 0,
              followsYou: Boolean(item.followsYou),
              chatted: Boolean(item.chatted),
              nearby: Boolean(item.nearby),
              isNew: Boolean(item.isNew),
              follower_count: Number(item.follower_count) || 0,
            }));
        lastSuggestions = { userId: currentUserId, profiles: people };
        if (alive) setProfiles(people);
      })
      .catch(() => {});

    return () => {
      alive = false;
    };
  }, [currentUserId]);

  const unfollowed = profiles.filter((profile) => !followedUsers.has(profile.user_id));
  // Later cards in the feed show the next group of people, not the same ones.
  const candidates = suggestionsForSlot(applySuggestionFilter(unfollowed, filter), slot);
  const pages = [];
  for (let index = 0; index < candidates.length; index += SUGGESTIONS_PER_PAGE) {
    pages.push(candidates.slice(index, index + SUGGESTIONS_PER_PAGE));
  }
  const safePageIndex = Math.min(pageIndex, Math.max(0, pages.length - 1));

  useEffect(() => {
    if (pages.length < 2) return undefined;

    const interval = window.setInterval(() => {
      if (interactingRef.current) return;
      setPageIndex((current) => {
        let direction = autoDirRef.current;
        let next = current + direction;
        if (next > pages.length - 1) {
          direction = -1;
          next = current - 1;
        } else if (next < 0) {
          direction = 1;
          next = current + 1;
        }
        autoDirRef.current = direction;
        return Math.min(pages.length - 1, Math.max(0, next));
      });
    }, SUGGESTIONS_AUTO_SLIDE_MS);

    return () => window.clearInterval(interval);
  }, [pages.length]);

  // Hide the card only when there is nobody to suggest at all; an empty
  // filter result keeps the card so the filter can be changed back.
  // Nobody to suggest, or a later card with nobody new left: no card.
  const empty = !unfollowed.length || (slot > 0 && !suggestionsForSlot(unfollowed, slot).length);
  useLayoutEffect(() => {
    const place = placeRef.current;
    if (empty || placed || !place) return undefined;
    const belowScreen = (box) => !box.width || box.top >= window.innerHeight;
    if (belowScreen(place.getBoundingClientRect()) || typeof IntersectionObserver === "undefined") {
      setPlaced(true);
      return undefined;
    }
    const observer = new IntersectionObserver((reports) => {
      if (belowScreen(reports[reports.length - 1].boundingClientRect)) setPlaced(true);
    });
    observer.observe(place);
    return () => observer.disconnect();
  }, [empty, placed]);

  if (empty) return null;
  if (!placed) return <div ref={placeRef} aria-hidden="true" style={{ height: 0, margin: 0 }} />;

  function changeFilter(next) {
    setFilter(next);
    writeSuggestionFilter(next);
    setPageIndex(0);
  }

  function goToPage(nextIndex) {
    setPageIndex(Math.min(pages.length - 1, Math.max(0, nextIndex)));
  }

  function handlePointerDown(event) {
    if (pages.length < 2) return;
    interactingRef.current = true;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      width: viewportRef.current?.clientWidth || 1,
      active: false,
    };
  }

  function handlePointerMove(event) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - drag.startX;
    const deltaY = event.clientY - drag.startY;

    if (!drag.active) {
      if (Math.hypot(deltaX, deltaY) < 8) return;
      // A mostly-vertical gesture is the feed scrolling — let it pass through.
      if (Math.abs(deltaX) <= Math.abs(deltaY)) {
        dragRef.current = null;
        interactingRef.current = false;
        return;
      }
      drag.active = true;
      setDragging(true);
      viewportRef.current?.setPointerCapture?.(event.pointerId);
    }

    event.preventDefault();
    event.stopPropagation();
    const atStart = safePageIndex === 0 && deltaX > 0;
    const atEnd = safePageIndex === pages.length - 1 && deltaX < 0;
    setDragX(atStart || atEnd ? deltaX * 0.35 : deltaX);
  }

  function handlePointerUp(event) {
    const drag = dragRef.current;
    dragRef.current = null;
    interactingRef.current = false;
    if (!drag) return;
    if (!drag.active) return;

    viewportRef.current?.releasePointerCapture?.(event.pointerId);
    setDragging(false);
    const deltaX = event.clientX - drag.startX;
    const threshold = Math.min(90, drag.width * 0.22);
    if (deltaX <= -threshold) goToPage(safePageIndex + 1);
    else if (deltaX >= threshold) goToPage(safePageIndex - 1);
    setDragX(0);
  }

  async function followSuggestion(userId) {
    setPendingIds((current) => new Set(current).add(userId));
    try {
      await onToggleFollow(userId);
    } finally {
      setPendingIds((current) => {
        const next = new Set(current);
        next.delete(userId);
        return next;
      });
    }
  }

  return (
    <section className="overflow-hidden rounded-[24px] border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-2">
        <span className="grid h-9 w-9 place-items-center rounded-2xl bg-sky-50 text-sky-700">
          <UserRoundPlus size={17} />
        </span>
        <h3 className="min-w-0 flex-1 truncate text-sm font-black text-slate-950">{t("feed.suggestedAccounts")}</h3>
        <SuggestionFilterMenu value={filter} onChange={changeFilter} />
      </div>
      {!pages.length ? (
        <p className="mt-3 rounded-2xl bg-slate-50 px-4 py-6 text-center text-sm font-semibold text-slate-500">{t("feed.filterEmpty")}</p>
      ) : null}
      <div
        ref={viewportRef}
        // Own the horizontal gesture: this carousel slides its own cards, so the
        // Explore tab swipe must ignore drags that start here (see Explore.jsx).
        data-suppress-tab-swipe="true"
        className="mt-3 overflow-hidden"
        style={{ touchAction: "pan-y" }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <div
          className="flex"
          style={{
            transform: `translate3d(calc(${-safePageIndex * 100}% + ${dragX}px), 0, 0)`,
            transition: dragging ? "none" : "transform 460ms cubic-bezier(0.22, 0.61, 0.36, 1)",
          }}
        >
          {pages.map((page, index) => (
            <ul key={index} className="w-full flex-none space-y-2" aria-hidden={index !== safePageIndex}>
              {page.map((profile) => (
                <li key={profile.user_id} className="flex items-center gap-3 rounded-2xl bg-slate-50 px-3 py-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      onViewProfile?.({
                        userId: profile.user_id,
                        displayName: profile.display_name || t("explore.profileFallback"),
                        username: profile.username || "",
                        avatarUrl: profile.avatar_url || "",
                        accountType: profile.account_type || "personal",
                      })
                    }
                    className="kt-pressable flex min-w-0 flex-1 items-center gap-3 rounded-2xl text-left"
                  >
                    <Avatar name={profile.display_name || profile.username} src={profile.avatar_url} size="sm" />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-black text-slate-950">{profile.display_name || t("feed.profileFallback")}</span>
                      <span className="block truncate text-xs font-bold text-slate-500">@{profile.username || i18nText("ui.literals.k12dea96fec20")}</span>
                      {suggestionReason(profile) ? (
                        <span className="block truncate text-[11px] font-black text-sky-700">
                          {t(suggestionReason(profile).key, suggestionReason(profile).vars)}
                        </span>
                      ) : null}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={pendingIds.has(profile.user_id)}
                    onClick={() => followSuggestion(profile.user_id)}
                    className="kt-pressable h-9 flex-none rounded-2xl bg-sky-700 px-4 text-xs font-black text-white transition hover:bg-sky-800 disabled:opacity-60"
                  >
                    {t("feed.connect")}
                  </button>
                </li>
              ))}
            </ul>
          ))}
        </div>
      </div>
      {pages.length > 1 ? (
        <div className="mt-3 flex items-center justify-center gap-1.5" aria-label={t("feed.suggestedAccountPages")}>
          {pages.map((_, index) => (
            <button
              key={index}
              type="button"
              aria-label={t("feed.suggestionsPage", { page: index + 1 })}
              onClick={() => goToPage(index)}
              className={`h-2 rounded-full transition-all duration-300 ${
                index === safePageIndex ? "w-5 bg-sky-600" : "w-2 bg-slate-300 hover:bg-slate-400"
              }`}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}

const IMPRESSION_SESSION = new Set();
const VIEW_SESSION = new Set();

function ObservedFeedPost({ children, post, onNear }) {
  useUiLocale();
  const containerRef = useRef(null);

  const postId = post?.id;
  useEffect(() => {
    const node = containerRef.current;
    if (!node || !postId || !onNear || typeof IntersectionObserver === "undefined") return undefined;
    // Three quarters of a screen ahead: a quick scroll has not got there yet.
    const observer = new IntersectionObserver(
      (reports) => onNear(postId, reports[reports.length - 1].isIntersecting),
      { rootMargin: "0px 0px 75% 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [postId, onNear]);

  useEffect(() => {
    const node = containerRef.current;
    if (!node || !post?.id || typeof IntersectionObserver === "undefined") return undefined;

    let viewTimer = null;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) {
          window.clearTimeout(viewTimer);
          viewTimer = null;
          return;
        }

        if (!IMPRESSION_SESSION.has(post.id)) {
          IMPRESSION_SESSION.add(post.id);
          recordRecommendationSignal(post, "impression", { surface: "urfeed" }).catch(() => false);
          if (isAdvertPost(post)) recordExploreAdvertEvent(post, "impression", { surface: "urfeed" }).catch(() => false);
        }

        if (!VIEW_SESSION.has(post.id) && !viewTimer) {
          viewTimer = window.setTimeout(() => {
            VIEW_SESSION.add(post.id);
            recordRecommendationSignal(post, "view", { surface: "urfeed" }).catch(() => false);
            if (isAdvertPost(post)) recordExploreAdvertEvent(post, "view", { surface: "urfeed" }).catch(() => false);
          }, 1200);
        }
      },
      { threshold: 0.55 },
    );

    observer.observe(node);
    return () => {
      window.clearTimeout(viewTimer);
      observer.disconnect();
    };
  }, [post]);

  return <div ref={containerRef}>{children}</div>;
}

function FeedListSkeleton() {
  useUiLocale();
  return (
    <div className="mt-4 w-full overflow-x-clip px-4 pb-8 sm:px-5 lg:px-8">
      <div className="space-y-4">
        {[1, 2, 3].map((item) => (
          <article key={item} className="rounded-[24px] border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center gap-3">
              <div className="h-11 w-11 animate-pulse rounded-full bg-slate-200" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="h-4 w-40 max-w-full animate-pulse rounded-full bg-slate-200" />
                <div className="h-3 w-24 animate-pulse rounded-full bg-slate-100" />
              </div>
            </div>
            <div className="mt-4 space-y-2">
              <div className="h-3 w-full animate-pulse rounded-full bg-slate-100" />
              <div className="h-3 w-4/5 animate-pulse rounded-full bg-slate-100" />
            </div>
            <div className="mt-4 h-40 animate-pulse rounded-[22px] bg-slate-100" />
          </article>
        ))}
      </div>
    </div>
  );
}
