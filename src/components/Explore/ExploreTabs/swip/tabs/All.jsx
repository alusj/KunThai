import { Component, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowLeft, Share2 } from "lucide-react";
import { Capacitor } from "@capacitor/core";

import { useBrowserBack } from "../../../../../Backend/hooks/useBrowserBack";
import { useExploreFeed } from "../../../../../Backend/hooks/useExploreFeed";
import { shareKunThaiLink } from "../../../../../Backend/services/shareCtaService";
import { getPostIdentity } from "../../../../../Backend/services/exploreService";
import EmptyState from "../../../shared/EmptyState";
import ErrorState from "../../../shared/ErrorState";
import { useI18n, t as translate } from "../../../../../i18n";
import { stopAllExploreMedia } from "../../../shared/singleMediaPlayback";
import { readExploreSettings } from "../../../../../Backend/services/explore/preferencesService";
import VideoCard from "../videos/VideoCard";
import { getSwipContext, getVideoCategoryLabel, getSwipVideos, isRenderableSwipPost } from "../videos/swipUtils";
import { SWIP_GLIDE_EASING, placeOfClip, swipGlideMs, swipeMovesOn, swipeReleaseSpeed } from "./swipSlide";
import { uiText as translateUi } from "../../../../../i18n/index.js";
import { isOnline } from "../../../../../Backend/services/networkService";
import { nextClipPreload, subscribeSwipStreamCalm, swipStreamStage, whenSwipStreamCalm } from "../../../../../Backend/services/explore/swipStreamPriority";
import { swipOrder } from "../../../../../Backend/services/explore/steadyOrder";
import { SAVED_CLIPS_AHEAD, isSavedSwipClipWatched, keepSwipClips, savedSwipClipsReady, savedSwipPosts } from "../../../../../Backend/services/explore/swipSavedClips";

const WHEEL_THRESHOLD_PX = 70;
const WHEEL_LOCK_MS = 720;

export default function All({ active = true, standby = false, placeRef, currentUserId = "", focusPostId = "", focusPost = null, focusRequest = null, onlyUserId = "", onReturnToRepost, onViewProfile, profile }) {
  const { t } = useI18n();
  const feed = useExploreFeed("swip", { heldIds: swipOrder.heldIds });
  // Clips removed here (deleted, or their video is gone) leave Swip at once
  // and stay out. The feed drops them too, but a clip that was opened
  // directly (just posted, a notification, a repost) is also held by that
  // request, which kept a deleted clip on screen and playing.
  // How far the clip being watched is (swipStreamPriority.js); the next clip
  // waits for it before it starts loading.
  const streamStage = useSyncExternalStore(subscribeSwipStreamCalm, swipStreamStage, swipStreamStage);
  const [removedIds, setRemovedIds] = useState(() => new Set());
  // Hidden or reported clips stay out too: the feed drops them from its own
  // list, but the copies below (clips saved on the phone, an opened clip)
  // would otherwise bring them back.
  const stillListed = (post) => !removedIds.has(post.id) && !feed.hiddenPosts?.has(post.id);
  // The clips saved on the phone (swipSavedClips) come first as Swip opens:
  // with no internet all of them, as they are the ones that can play; online
  // the ones not watched yet, so Swip starts at once from the phone even on a
  // weak signal while the rest streams. Decided as Swip opens and kept, so
  // the list never reorders under the person.
  const [savedFirst, setSavedFirst] = useState(() => (
    isOnline() ? savedSwipPosts().filter((post) => !isSavedSwipClipWatched(post?.id)) : savedSwipPosts()
  ));
  useEffect(() => {
    if (isOnline()) return undefined;
    let alive = true;
    savedSwipClipsReady().then(() => {
      if (alive) setSavedFirst((current) => (current.length ? current : savedSwipPosts()));
    });
    return () => {
      alive = false;
    };
  }, []);
  const savedIds = new Set(savedFirst.map((post) => String(post.id)));
  // The saved clips and an opened clip (focusPost) are copies taken when
  // Swip opened. Likes, saves and comments change the feed's own copy of a
  // post, so those copies show the feed's counts: before, a like on them lit
  // the thumb but its number stayed the same.
  const feedById = new Map(feed.posts.map((post) => [String(post.id), post]));
  const withLatestCounts = (post) => {
    const latest = post?.id ? feedById.get(String(post.id)) : null;
    if (!latest || latest === post) return post;
    const { likes_count, comments_count, saves_count, reactions, my_reaction, my_save } = latest;
    return { ...post, likes_count, comments_count, saves_count, reactions, my_reaction, my_save };
  };
  // The clip on screen and those before it keep their places; clips that
  // arrive or are ranked again come after the next one (steadyOrder.js).
  const feedVideos = swipOrder.apply(getSwipVideos(
    savedFirst.length ? [...savedFirst.map(withLatestCounts), ...feed.posts.filter((post) => !savedIds.has(String(post.id)))] : feed.posts,
    onlyUserId,
  ).filter(isRenderableSwipPost).filter(stillListed));
  useLayoutEffect(() => swipOrder.commit(feedVideos));
  const focusedVideos = getSwipVideos(focusPost ? [withLatestCounts(focusPost)] : [], onlyUserId).filter(isRenderableSwipPost).filter(stillListed);
  // A clip that is only one of those copies joins the feed before it is
  // liked, saved or commented on, so its count changes, is synced and is
  // corrected from the server like any other.
  function ensureInFeed(postId) {
    const id = String(postId || "");
    if (!id || feedById.has(id)) return;
    const copy = savedFirst.find((post) => String(post?.id) === id) || (String(focusPost?.id || "") === id ? focusPost : null);
    if (copy) feed.includePost(copy);
  }
  // A post opened from a notification or a reaction (focusRequest) goes
  // first and Swip opens straight on it, instead of scrolling past the clips
  // before it. Until the post has arrived its place is a plain dark card.
  const pinnedKey = focusRequest?.key && focusPostId && !removedIds.has(focusPostId) ? focusRequest.key : "";
  const pinnedVideo = pinnedKey
    ? focusedVideos.find((post) => post.id === focusPostId) || feedVideos.find((post) => post.id === focusPostId) || null
    : null;
  let videos = feedVideos;
  if (pinnedKey) {
    videos = [pinnedVideo || { id: `pending-${focusPostId}`, pending: true }, ...feedVideos.filter((post) => post.id !== focusPostId)];
  } else if (focusedVideos.length && !feedVideos.some((post) => post.id === focusedVideos[0].id)) {
    videos = [focusedVideos[0], ...feedVideos];
  }
  const focusedVideoIndex = focusPostId ? videos.findIndex((post) => post.id === focusPostId) : -1;

  function markRemoved(postId, removed = true) {
    setRemovedIds((current) => {
      if (current.has(postId) === removed) return current;
      const next = new Set(current);
      if (removed) next.add(postId);
      else next.delete(postId);
      return next;
    });
  }

  // Gone from the screen the moment delete is confirmed: its player is
  // stopped and unmounted now, and the next clip takes its place and plays.
  // It only comes back if the delete itself fails.
  async function deleteClip(postId) {
    stopAllExploreMedia(null, { muteVideos: false });
    markRemoved(postId);
    const deleted = await feed.deletePost(postId, { confirm: false });
    if (deleted === false) markRemoved(postId, false);
    return deleted;
  }

  // Reported: off the screen at once, like UrFeed (its player stops and the
  // next clip takes its place). It comes back only if the report fails.
  async function reportClip(postId, reason) {
    stopAllExploreMedia(null, { muteVideos: false });
    markRemoved(postId);
    const reported = await feed.reportPost(postId, reason);
    if (reported !== true) markRemoved(postId, false);
    return reported;
  }
  // iOS releases inactive panels to free decoders. Restore the clip by ID
  // before painting the incoming panel without keeping its player alive.
  const restorePlaceRef = useRef(placeRef?.current?.userId === currentUserId ? placeRef.current : null);
  // The clip on screen is known by its id, not only by its place: when a clip
  // before it leaves the list it moves up, and the place it had belonged to
  // another clip, which then started in the middle of this one.
  const [current, setCurrent] = useState(() => {
    const index = Math.max(0, videos.findIndex((post) => post.id === restorePlaceRef.current?.postId));
    return { index, id: videos[index]?.id || "" };
  });
  const videosRef = useRef(videos);
  videosRef.current = videos;
  // Until Swip has been opened its first clip is simply the first in the list.
  const enteredRef = useRef(false);
  if (active) enteredRef.current = true;
  const activeIndex = placeOfClip(videos, current, enteredRef.current);
  const setActiveIndex = useCallback((next) => {
    setCurrent((was) => {
      const list = videosRef.current;
      const index = typeof next === "function" ? next(placeOfClip(list, was, enteredRef.current)) : next;
      const id = list[index]?.id || "";
      return was.index === index && was.id === id ? was : { index, id };
    });
  }, []);
  const [fullscreen, setFullscreen] = useState(false);
  const scrollerRef = useRef(null);
  const itemRefs = useRef([]);
  const wheelLockedRef = useRef(false);
  const wheelUnlockTimerRef = useRef(null);
  const wheelDeltaRef = useRef(0);
  const scrollPlayTimerRef = useRef(null);
  const handledFocusKeyRef = useRef("");
  const glideRef = useRef(null);
  const trackRef = useRef(null);
  // True while Swip itself moves a clip into place: the clip it goes to is
  // already chosen.
  const glidingRef = useRef(false);
  const glideClipRef = useRef("");
  const flickRef = useRef(null);
  // The cards kept built follow the clip on screen a moment later, once the
  // slide has landed: building the next player during the slide made it
  // hitch (50-66 ms without a frame on a Galaxy A06). The card slid to is
  // built already. Two slides in a row catch up at once.
  const [settledIndex, setSettledIndex] = useState(activeIndex);
  useEffect(() => {
    if (settledIndex === activeIndex) return undefined;
    const timer = window.setTimeout(() => setSettledIndex(activeIndex), SWIP_SETTLED_MS);
    return () => window.clearTimeout(timer);
  }, [activeIndex, settledIndex]);
  const builtAround = Math.abs(activeIndex - settledIndex) <= 1 ? settledIndex : activeIndex;

  useEffect(() => {
    if (focusPost?.id) feed.includePost(focusPost);
    // focusRequest.key is the intentional insertion trigger; the feed hook
    // object changes as it stores the post and should not replay this effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest?.key, focusPost]);

  useBrowserBack(fullscreen, () => setFullscreen(false), "swip-fullscreen", { transient: true });

  // The clip on screen has another place in the list now: Swip is scrolled
  // along with it before the screen is drawn, so nothing is seen to move.
  const visiblePostId = videos[activeIndex]?.id;
  const placedRef = useRef({ id: "", index: 0 });
  useLayoutEffect(() => {
    const was = placedRef.current;
    placedRef.current = { id: visiblePostId, index: activeIndex };
    const scroller = scrollerRef.current;
    if (!scroller || !visiblePostId || was.id !== visiblePostId || was.index === activeIndex) return;
    const landing = glidingRef.current ? videos.findIndex((post) => post.id === glideClipRef.current) : activeIndex;
    const node = itemRefs.current[landing < 0 ? activeIndex : landing];
    if (!node) return;
    const drag = flickRef.current;
    if (drag) {
      drag.index += activeIndex - was.index;
      if (drag.dragging) drag.scrollTop += (activeIndex - was.index) * node.offsetHeight;
    }
    scroller.style.scrollBehavior = "auto";
    scroller.scrollTop = drag?.dragging ? drag.scrollTop - drag.dy : node.offsetTop;
    if (!drag?.dragging && !glidingRef.current) scroller.style.scrollBehavior = "";
  }, [visiblePostId, activeIndex, videos]);

  // What is on screen, and the clip a slide brings in, stay put.
  const nextPostId = videos[activeIndex + 1]?.id;
  useLayoutEffect(() => {
    if (active) swipOrder.setNear([visiblePostId, nextPostId]);
  }, [active, visiblePostId, nextPostId]);

  // Before the screen is drawn (and before Swip slides in), back to the top,
  // where the opened post now is: no smooth scroll, nothing passed on the way.
  useLayoutEffect(() => {
    if (!pinnedKey) return;
    const scroller = scrollerRef.current;
    if (scroller) {
      scroller.style.scrollBehavior = "auto";
      scroller.scrollTop = 0;
      scroller.style.scrollBehavior = "";
    }
    stopAllExploreMedia(null, { muteVideos: false });
    setActiveIndex(0);
  }, [pinnedKey, setActiveIndex]);

  useEffect(() => {
    setActiveIndex(activeIndex);
  }, [activeIndex, visiblePostId, setActiveIndex]);

  const restorePostId = restorePlaceRef.current?.postId;
  const restoreIndex = restorePostId ? videos.findIndex((post) => post.id === restorePostId) : -1;
  useLayoutEffect(() => {
    if (pinnedKey || focusPostId || restoreIndex < 0) return;
    const scroller = scrollerRef.current;
    const item = itemRefs.current[restoreIndex];
    if (scroller && item && scroller.clientHeight > 0) {
      scroller.scrollTo({ top: scroller.scrollTop + item.getBoundingClientRect().top - scroller.getBoundingClientRect().top, behavior: "instant" });
      setActiveIndex(restoreIndex);
      restorePlaceRef.current = null;
    }
  }, [active, pinnedKey, focusPostId, restoreIndex, setActiveIndex]);
  useEffect(() => {
    if (placeRef && active && visiblePostId) placeRef.current = { userId: currentUserId, postId: visiblePostId };
  }, [placeRef, active, currentUserId, visiblePostId]);

  // Clips 2-3 ahead are not mounted; only their first ~1 MB is fetched, so
  // they start quickly when reached (the network and CDN already have the
  // start) without the memory cost of more video players. The current and
  // next clip get the connection first: warming waits SWIP_WARM_DELAY_MS.
  const warmUrls = active
    ? videos.slice(activeIndex + SWIP_PRELOAD_AHEAD + 1, activeIndex + SWIP_WARM_AHEAD + 1).map((post) => post.video_url).filter(Boolean)
    : [];
  const warmKey = warmUrls.join("|");
  useEffect(() => {
    // Not on the iPhone: these clips are saved whole to the phone instead.
    if (!warmKey || SAVES_CLIPS || swipBufferAhead() < SWIP_PRELOAD_AHEAD || readExploreSettings().video.reduceData) return undefined;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      for (const url of warmKey.split("|")) {
        if (controller.signal.aborted) return;
        // Only once the clip being watched has enough loaded ahead.
        if (!(await whenSwipStreamCalm(() => controller.signal.aborted))) return;
        await warmSwipClip(url, controller.signal);
      }
    }, SWIP_WARM_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [warmKey]);

  // The clips ahead are saved to the phone, so they play from disk when
  // reached, and are there to watch should the internet go. On the iPhone
  // the very next clip is saved first: a streamed clip waits 1-2 s there to
  // load before it plays (Android starts at once), and its card changes to
  // the file once it is saved (VideoCard). Elsewhere the clips after the
  // next one (the next one streams and is primed).
  const keepKey = active
    ? videos.slice(Math.max(0, activeIndex - 1), activeIndex + SWIP_PRELOAD_AHEAD + 1 + SAVED_CLIPS_AHEAD).map((post) => post.id).join("|")
    : "";
  useEffect(() => {
    if (!keepKey) return undefined;
    const timer = window.setTimeout(() => {
      const from = activeIndex + (SAVES_CLIPS ? 1 : SWIP_PRELOAD_AHEAD + 1);
      keepSwipClips(videos.slice(from, from + SAVED_CLIPS_AHEAD), {
        inUseIds: videos.slice(Math.max(0, activeIndex - 1), from).map((post) => post.id),
      });
    }, SWIP_WARM_DELAY_MS);
    return () => window.clearTimeout(timer);
    // keepKey names the clips around the current one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keepKey]);

  useEffect(() => {
    if (!active || feed.loading || feed.refreshing || !feed.hasMore || activeIndex < videos.length - 8) return undefined;
    // Start while there are still clips to watch. A failed request retains
    // the cursor; retry after a delay instead of looping on loadingMore.
    const request = () => { if (isOnline()) void feed.loadMore(); };
    request();
    const retry = window.setInterval(request, 10000);
    window.addEventListener("online", request);
    return () => {
      window.clearInterval(retry);
      window.removeEventListener("online", request);
    };
    // nextPage changes only when a page was consumed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, activeIndex, videos.length, feed.nextPage, feed.hasMore, feed.loading, feed.refreshing]);

  useEffect(() => {
    if (!active) {
      stopAllExploreMedia(null, { muteVideos: false });
    }
  }, [active]);

  // Turns the header and tab blur off while Swip is open (see index.css).
  useEffect(() => {
    if (!active) return undefined;
    document.documentElement.setAttribute("data-kt-swip-open", "");
    return () => document.documentElement.removeAttribute("data-kt-swip-open");
  }, [active]);

  useEffect(() => () => {
    window.clearTimeout(wheelUnlockTimerRef.current);
    window.clearTimeout(scrollPlayTimerRef.current);
    glideRef.current?.cancel();
    glideRef.current = null;
    stopAllExploreMedia(null, { muteVideos: false });
  }, []);

  const dispatchSwipActivePlay = useCallback((sound = true) => {
    window.dispatchEvent(new CustomEvent("swip-active-play", { detail: { sound } }));
  }, []);

  const requestSwipActivePlay = useCallback((delay = 0, sound = true) => {
    window.clearTimeout(scrollPlayTimerRef.current);
    if (delay <= 0) {
      dispatchSwipActivePlay(sound);
      return;
    }

    scrollPlayTimerRef.current = window.setTimeout(() => {
      dispatchSwipActivePlay(sound);
    }, delay);
  }, [dispatchSwipActivePlay]);

  const clipsKey = videos.map((post) => post.id).join("|");
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) {
      return undefined;
    }

    // Each report holds only the cards that crossed a line, so a card sliding
    // out would win on its own: compare every card's latest share instead.
    const ratios = new Map();
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => ratios.set(entry.target, entry.isIntersecting ? entry.intersectionRatio : 0));
        let centered = null;
        let best = 0;
        ratios.forEach((ratio, target) => {
          if (ratio > best && target.isConnected) {
            best = ratio;
            centered = target;
          }
        });

        if (!centered || best < 0.55) {
          return;
        }

        // The card leaving is still the larger one as a glide begins; it must
        // not become current again for a moment.
        if (glidingRef.current) return;

        const nextIndex = Number(centered.getAttribute("data-swip-index") || 0);
        // The card that becomes current starts its own clip (VideoCard).
        setActiveIndex((current) => {
          if (current !== nextIndex) stopAllExploreMedia(null, { muteVideos: false, rewind: false });
          return nextIndex;
        });
      },
      // The clip coming in becomes current once it fills most of the screen,
      // so it starts playing as the swipe lands rather than after it settles.
      // The lower lines mirror the upper ones, so the card going out reports
      // in the same moment as the card coming in.
      { root: scroller, threshold: [0, 0.05, 0.25, 0.45, 0.55, 0.75, 0.95] },
    );

    itemRefs.current.forEach((node) => {
      if (node) observer.observe(node);
    });

    return () => observer.disconnect();
    // The clips themselves, not how many there are: after a new list of the
    // same length its cards were not watched, and a clip slid to never began.
  }, [clipsKey, setActiveIndex]);

  function lockWheel() {
    wheelLockedRef.current = true;
    window.clearTimeout(wheelUnlockTimerRef.current);
    wheelUnlockTimerRef.current = window.setTimeout(() => {
      wheelLockedRef.current = false;
      wheelDeltaRef.current = 0;
    }, WHEEL_LOCK_MS);
  }

  function scrollToIndex(index) {
    const next = Math.min(Math.max(index, 0), videos.length - 1);
    const node = itemRefs.current[next];
    if (!node) {
      return;
    }

    stopAllExploreMedia(null, { muteVideos: false, rewind: false });
    setActiveIndex(next);
    node.scrollIntoView({ behavior: "smooth", block: "start" });
    requestSwipActivePlay(160, true);
  }

  useEffect(() => {
    if (!active || focusedVideoIndex < 0) return undefined;
    const requestKey = focusRequest?.key || "";
    if (requestKey && handledFocusKeyRef.current === requestKey) return undefined;
    const timer = window.setTimeout(() => {
      const node = itemRefs.current[focusedVideoIndex];
      if (!node) return;
      // Everything but the clip being opened: it may have begun already, and
      // a stop here made a post just published start, halt and start again.
      stopAllExploreMedia(node.querySelector("video"), { muteVideos: false });
      setActiveIndex(focusedVideoIndex);
      // An opened post is already first and on screen (pinnedKey).
      if (!requestKey) node.scrollIntoView({ behavior: "smooth", block: "start" });
      if (requestKey) {
        handledFocusKeyRef.current = requestKey;
        const postNode = document.getElementById(`post-${focusPostId}`);
        postNode?.classList.remove("kt-notification-post-focus");
        if (postNode) void postNode.offsetWidth;
        postNode?.classList.add("kt-notification-post-focus");
        window.setTimeout(() => {
          if (focusRequest?.openComments) {
            window.dispatchEvent(new CustomEvent("explore-open-post-comments", {
              detail: { postId: focusPostId, commentId: focusRequest.commentId || "" },
            }));
          }
        }, 120);
        window.setTimeout(() => postNode?.classList.remove("kt-notification-post-focus"), 2200);
      }
      requestSwipActivePlay(160, true);
    }, requestKey ? 0 : 80);
    return () => window.clearTimeout(timer);
  }, [active, focusPostId, focusRequest, focusedVideoIndex, requestSwipActivePlay, setActiveIndex]);

 function handleWheel(event) {
  if (event.cancelable) {
    event.preventDefault();
  }

  if (wheelLockedRef.current) {
    return;
  }

    wheelDeltaRef.current += event.deltaY;
    if (Math.abs(wheelDeltaRef.current) < WHEEL_THRESHOLD_PX) {
      return;
    }

    const direction = wheelDeltaRef.current > 0 ? 1 : -1;
    wheelDeltaRef.current = 0;
    scrollToIndex(activeIndex + direction);
    lockWheel();
  }

  // Like TikTok and Reels, Swip moves the clips itself: the card follows the
  // finger and, on release, glides exactly one clip on (a clear flick or a
  // drag past half the screen) or back. The phone's own scrolling is held
  // off during the drag, because its fling kept going underneath and could
  // carry a hard swipe past a clip, and its snapping went back on swipes
  // that ended short of half the screen.
  const touchMoveRef = useRef(null);

  // A touch inside an expanded caption scrolls the caption, as before.
  function insideInnerScroll(target, scroller) {
    for (let node = target; node && node !== scroller; node = node.parentElement) {
      if (node.scrollHeight > node.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(node).overflowY)) return true;
    }
    return false;
  }

  function handleTouchStart(event) {
    if (!OWN_SWIPE) return;
    const scroller = scrollerRef.current;
    if (event.touches.length !== 1 || !scroller || insideInnerScroll(event.target, scroller)) {
      flickRef.current = null;
      return;
    }
    // Shown as the finger lands, so the next clip's picture is back before
    // the drag brings it into view.
    markSwipMoving();
    const touch = event.touches[0];
    flickRef.current = { x: touch.clientX, y: touch.clientY, index: cardOnScreen(), dragging: false, dy: 0, dx: 0, trail: [{ y: touch.clientY, at: performance.now() }] };
  }

  touchMoveRef.current = (event) => {
    const start = flickRef.current;
    const scroller = scrollerRef.current;
    const touch = event.touches[0];
    if (!start || !scroller || !touch) return;
    if (event.touches.length > 1) {
      flickRef.current = null;
      if (start.dragging) glideToIndex(cardOnScreen());
      return;
    }
    start.dy = touch.clientY - start.y;
    start.dx = touch.clientX - start.x;
    start.trail.push({ y: touch.clientY, at: performance.now() });
    if (start.trail.length > 12) start.trail.shift();
    if (!start.dragging) {
      if (Math.abs(start.dy) < SWIP_DRAG_SLOP_PX || Math.abs(start.dy) <= Math.abs(start.dx)) {
        if (Math.abs(start.dx) >= SWIP_DRAG_SLOP_PX) flickRef.current = null;
        // Held off from the first move, or the phone's scroll starts first.
        else if (event.cancelable && Math.abs(start.dy) > Math.abs(start.dx)) event.preventDefault();
        return;
      }
      // A finger that catches a gliding clip carries on from where it is.
      catchGlide();
      start.dragging = true;
      markSwipMoving();
      // The card picks up from where it is; the swipe still counts from
      // where the finger first went down.
      start.scrollTop = scroller.scrollTop + start.dy;
      scroller.style.scrollSnapType = "none";
      scroller.style.scrollBehavior = "auto";
    }
    if (event.cancelable) event.preventDefault();
    scroller.scrollTop = start.scrollTop - start.dy;
  };

  const scrollerShown = videos.length > 0;
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || !OWN_SWIPE) return undefined;
    // Not through React: its touch listeners are passive and cannot hold
    // the phone's scrolling off.
    const onMove = (event) => touchMoveRef.current?.(event);
    scroller.addEventListener("touchmove", onMove, { passive: false });
    return () => scroller.removeEventListener("touchmove", onMove);
  }, [scrollerShown]);

  // The card lined up with the top of Swip right now (activeIndex can run a
  // card ahead while the last glide settles).
  function cardOnScreen() {
    const scroller = scrollerRef.current;
    if (!scroller) return activeIndex;
    const top = scroller.getBoundingClientRect().top;
    let best = activeIndex;
    let bestGap = Infinity;
    itemRefs.current.forEach((node, index) => {
      if (!node) return;
      const gap = Math.abs(node.getBoundingClientRect().top - top);
      if (gap < bestGap) {
        bestGap = gap;
        best = index;
      }
    });
    return best;
  }

  function handleTouchEnd(event) {
    const start = flickRef.current;
    flickRef.current = null;
    const scroller = scrollerRef.current;
    if (!start?.dragging || !scroller) return;
    const lift = event.changedTouches?.[0];
    const dy = lift && event.type === "touchend" ? lift.clientY - start.y : start.dy;
    const height = scroller.clientHeight || 1;
    const speed = event.type === "touchend" ? swipeReleaseSpeed(start.trail, performance.now()) : 0;
    const target = swipeMovesOn({ dy, speed, height })
      ? Math.min(Math.max(start.index + (dy < 0 ? 1 : -1), 0), videos.length - 1)
      : start.index;
    glideToIndex(target);
  }

  // Stops a glide where it is on screen now (a finger caught the clip).
  function catchGlide() {
    const glide = glideRef.current;
    glideRef.current = null;
    glidingRef.current = false;
    const scroller = scrollerRef.current;
    const track = trackRef.current;
    if (!glide || !scroller || !track) return;
    let shift = 0;
    try {
      shift = new DOMMatrixReadOnly(getComputedStyle(track).transform).m42 || 0;
    } catch {
      // No position to read: the clip continues from where it was going.
    }
    glide.cancel();
    if (shift) scroller.scrollTop -= shift;
  }

  // The clip glides into place on its own (every touch move is held off from
  // the phone's scrolling), so a hard fling still moves exactly one clip.
  //
  // Swip is scrolled to the clip at once and the cards are drawn sliding
  // there by an animation the phone's graphics run by themselves. Moving the
  // scroll position frame by frame left out frames whenever the page was busy
  // starting the clip, which looked like the slide catching.
  function glideToIndex(index) {
    const scroller = scrollerRef.current;
    const track = trackRef.current;
    const node = itemRefs.current[index];
    if (!scroller || !track || !node) return;
    catchGlide();
    glidingRef.current = true;
    const clipId = videos[index]?.id;
    glideClipRef.current = clipId;
    markSwipMoving();
    scroller.style.scrollSnapType = "none";
    scroller.style.scrollBehavior = "auto";
    const from = scroller.scrollTop;
    // Where the card snaps: its top against the top of the scroller.
    scroller.scrollTop = from + node.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    const distance = scroller.scrollTop - from;
    const choose = () => {
      if (index === activeIndex) return;
      window.clearTimeout(scrollPlayTimerRef.current);
      stopAllExploreMedia(null, { muteVideos: false, rewind: false });
      const place = videosRef.current.findIndex((post) => post.id === clipId);
      setActiveIndex(place >= 0 ? place : index);
    };
    const land = () => {
      glideRef.current = null;
      glidingRef.current = false;
      scroller.style.scrollSnapType = "";
      scroller.style.scrollBehavior = "";
    };
    if (Math.abs(distance) < 1 || typeof track.animate !== "function") {
      choose();
      land();
      return;
    }
    const glide = track.animate(
      [{ transform: `translate3d(0, ${distance}px, 0)` }, { transform: "translate3d(0, 0, 0)" }],
      { duration: swipGlideMs(distance, scroller.clientHeight), easing: SWIP_GLIDE_EASING },
    );
    glideRef.current = glide;
    // The clip is chosen (and starts) once the glide is under way, so that
    // work does not hold up its first frame.
    glide.ready.then(() => {
      if (glideRef.current === glide) choose();
    }).catch(() => {});
    glide.finished.then(() => {
      if (glideRef.current === glide) land();
    }).catch(() => {});
  }

  // A safety retry once scrolling stops (the card already starts playing
  // as soon as it becomes current).
  function handleScroll() {
    markSwipMoving();
    // During a glide the clip being left is still the current one for a
    // moment; it must not be started again.
    if (!glidingRef.current) requestSwipActivePlay(60, true);
  }

  // At rest only the current clip's player is shown: on Android, two video
  // players on screen together (even one just below the edge) made the
  // WebView redraw every frame, about 90 a second while nothing moved,
  // which kept the phone busy and warm. The others stay loaded underneath
  // and show again the moment Swip moves.
  const stillTimerRef = useRef(null);
  function markSwipMoving() {
    const scroller = scrollerRef.current;
    if (!scroller || !OWN_SWIPE) return;
    if (scroller.classList.contains("kt-swip-still")) {
      scroller.classList.remove("kt-swip-still");
      // A paused player that was hidden shows black until it draws a frame
      // again: a seek to where it already is (buffered, so instant) does it.
      // Only for one without its still picture (VideoCard): the seeks held
      // the screen for 50-80 ms just as the finger began to move.
      scroller.querySelectorAll('video[data-explore-active="false"]:not([data-kt-still])').forEach((video) => {
        if (!video.paused || video.readyState < 2 || video.seeking) return;
        const at = video.currentTime;
        video.currentTime = at;
      });
    }
    window.clearTimeout(stillTimerRef.current);
    const settle = () => {
      if (flickRef.current?.dragging || glidingRef.current) {
        stillTimerRef.current = window.setTimeout(settle, SWIP_STILL_MS);
        return;
      }
      scroller.classList.add("kt-swip-still");
    };
    stillTimerRef.current = window.setTimeout(settle, SWIP_STILL_MS);
  }
  useEffect(() => () => window.clearTimeout(stillTimerRef.current), []);

  if (feed.error && !videos.length) {
    return (
      <div className="p-4">
        <ErrorState message={translateUi(feed.error)} onRetry={feed.reload} />
      </div>
    );
  }

  // The first page and clips are fetched at app start (swipStartupPrefetch),
  // but on a slow connection that can take seconds: show the same dark
  // loader as the startup screen (with a spinner) rather than a blank one.
  if ((feed.loading || feed.hasMore) && !videos.length) {
    return (
      <div className="relative h-full min-h-0 w-full overflow-hidden bg-slate-950" role="status" aria-busy="true" data-loading-region="explore-swip">
        <div className="absolute inset-0 animate-pulse bg-gradient-to-b from-slate-900 via-slate-800 to-slate-950" />
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-black/35">
            <span className="h-7 w-7 animate-spin rounded-full border-2 border-white/35 border-t-white" />
          </div>
        </div>
        <div className="absolute bottom-28 left-4 right-24 space-y-3">
          <div className="h-12 w-12 animate-pulse rounded-full bg-white/20" />
          <div className="h-5 w-48 animate-pulse rounded-full bg-white/20" />
          <div className="h-4 w-32 animate-pulse rounded-full bg-white/15" />
        </div>
      </div>
    );
  }

  if (!videos.length) {
    return (
      <div className="p-4">
        <EmptyState
          title={t("swip.noVideosTitle")}
          message={t("swip.noVideosMsg")}
        />
        <div className="mx-auto mt-4 max-w-md rounded-[24px] border border-slate-200 bg-white px-4 py-4 text-center shadow-sm">
          <p className="text-sm font-black text-slate-950">{t("swip.keepFunGoing")}</p>
          <p className="mt-1 text-sm font-semibold leading-6 text-slate-500">{t("swip.keepFunGoingMsg")}</p>
          <button
            type="button"
            onClick={shareKunThaiLink}
            className="kt-pressable mx-auto mt-3 inline-flex h-10 items-center justify-center gap-2 rounded-2xl bg-slate-950 px-4 text-sm font-black text-white"
          >
            <Share2 size={16} />
            {t("swip.shareKunThai")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-full min-h-0 w-full bg-black">
      {onReturnToRepost ? (
        <button
          type="button"
          onClick={onReturnToRepost}
          aria-label={t("swip.backToRepost")}
          className="kt-glass kt-glass-clear kt-pressable absolute left-3 top-3 z-40 flex h-11 items-center gap-2 px-4 text-sm font-black"
        >
          <ArrowLeft size={19} />
          {t("swip.back")}
        </button>
      ) : null}
      <div
        ref={scrollerRef}
        className={`${OWN_SWIPE ? "kt-swip-still kt-swip-still-ready " : ""}relative h-full min-h-0 w-full min-w-0 snap-y snap-mandatory overflow-y-auto overflow-x-hidden bg-black scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden`}
      onScroll={handleScroll}
      onWheel={handleWheel}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
      style={{
        "--swip-item-height": "calc(100dvh - var(--explore-top-chrome-height,57px))",
        touchAction: "pan-y",
        overscrollBehavior: "contain",
      }}
      >
      {/* Its own layer from the start: made only as a glide began, preparing
          it held the first frames of the glide for 80-200 ms. */}
      <div ref={trackRef} style={OWN_SWIPE ? { willChange: "transform" } : undefined}>
      {videos.map((post, index) => {
  // Three players at most: the clip before (paused), the current one and the
  // next one, which buffers and is primed (first frame ready) so a swipe
  // lands on a clip that plays at once. Four, plus players dropped without
  // being released, held up to 17 hardware decoders on a Galaxy A06 and
  // Android closed KunThai.
  const offset = index - builtAround;
  const onScreen = index === activeIndex;
  // Standby (Swip is built but another Explore tab is on show): one player
  // only, the clip Swip will open on, loaded and with its first frame ready,
  // so it plays the moment Swip is entered.
  const shouldMountVideo = standby ? onScreen : offset >= -1 && offset <= SWIP_PRELOAD_AHEAD;
  // The next clip starts loading only once the one being watched has enough
  // ahead of it (swipStreamPriority.js); until then the whole connection is
  // the playing clip's, so it does not stop to load.
  // Before that one has its first picture the next clip loads nothing at all.
  const aheadPreload = nextClipPreload(visiblePostId, streamStage);
  const isAhead = index > activeIndex;
  const mayBuffer = aheadPreload === "auto" && offset <= swipBufferAhead();
  const preloadMode = onScreen || (isAhead && mayBuffer) ? "auto" : active && isAhead && aheadPreload === "none" ? "none" : "metadata";
  const prime = swipBufferAhead() >= 1 && (standby ? onScreen : active && isAhead && index === activeIndex + 1 && mayBuffer);

  return (
    <section
      key={post.id}
      ref={(node) => {
        itemRefs.current[index] = node;
      }}
      data-swip-index={index}
      className="h-[var(--swip-item-height)] min-h-[var(--swip-item-height)] w-full snap-start snap-always"
    >
      {shouldMountVideo && !post.pending ? (
        <SwipPostBoundary postId={post.id}>
          <VideoCard
            profile={profile}
            post={post}
            active={active && index === activeIndex}
            picked
            stillWhenIdle={OWN_SWIPE}
            preloadMode={preloadMode}
            prime={prime}
            fullBleed
            fullscreen={fullscreen}
            contextLabel={getSwipContext(post, currentUserId)}
            categoryLabel={getVideoCategoryLabel(post)}
            currentUserId={currentUserId}
            liked={feed.likedPosts.has(post.id)}
            saved={feed.savedPosts.has(post.id)}
            isOwner={Boolean(currentUserId && post.user_id === currentUserId)}
            onLike={(reaction) => {
              ensureInFeed(post.id);
              feed.toggleLike(post.id, reaction);
            }}
            onSave={() => {
              ensureInFeed(post.id);
              feed.toggleSave(post.id);
            }}
            onComment={(delta) => {
              ensureInFeed(post.id);
              feed.bumpCommentCount(post.id, delta);
            }}
            onDelete={() => deleteClip(post.id)}
            onMediaUnavailable={() => {
              markRemoved(post.id);
              feed.dismissPostLocally(post.id);
            }}
            onHide={() => feed.hidePost(post.id)}
            onMuteAdvertiser={() => feed.muteAdvertiser(post.id)}
            onReport={(reason) => reportClip(post.id, reason)}
            onFullscreenToggle={() => setFullscreen((current) => !current)}
            onViewProfile={() =>
              onViewProfile?.({
                userId: post.user_id || "",
                ownerUserId: post.user_id || "",
                identityType: getPostIdentity(post).type,
                identityId: getPostIdentity(post).id,
                actorType: post.actor_type || "profile",
                actorId: post.actor_id || post.user_id || "",
                spaceId: post.space_id || (post.actor_type === "space" ? post.actor_id : ""),
                displayName: post.author_name || "Profile",
                username: post.author_username || "",
                avatarUrl: post.author_avatar_url || "",
                accountType: post.actor_type === "space" ? "space" : "personal",
              })
            }
          />
        </SwipPostBoundary>
      ) : (
        <div className="h-full w-full bg-black" />
      )}
    </section>
  );
})}
      </div>
      </div>
    </div>
  );
}

const SWIP_PRELOAD_AHEAD = 1;
// Android: Swip moves the clips itself (the phone's fling ran on under a
// swipe and skipped clips) and hides idle players (two on screen made the
// WebView redraw nonstop). The iPhone keeps its own smooth scrolling, which
// snap-always already stops at every clip; there a hidden player would not
// get its first frame ready, so the next clip started slower.
const OWN_SWIPE = Capacitor.getPlatform() === "android";
const SAVES_CLIPS = Capacitor.getPlatform() === "ios";
const SWIP_WARM_AHEAD = 3;
const SWIP_WARM_DELAY_MS = 1200;
// The next player is built this long after a clip was slid to (past the
// glide, or the iPhone's own snap).
const SWIP_SETTLED_MS = OWN_SWIPE ? 260 : 340;
// Quiet time after the last movement before the other clips are hidden.
const SWIP_STILL_MS = 300;
// Movement before a touch counts as a drag (below it, a tap).
const SWIP_DRAG_SLOP_PX = 8;
const SWIP_WARM_BYTES = 1024 * 1024;
const warmedSwipClips = new Set();

// Fetches the first ~1 MB of a clip once per session. Best-effort: any
// failure is ignored and the clip simply loads normally when reached.
async function warmSwipClip(url, signal) {
  if (!url || warmedSwipClips.has(url) || typeof fetch !== "function") return;
  warmedSwipClips.add(url);
  try {
    const response = await fetch(url, {
      headers: { Range: `bytes=0-${SWIP_WARM_BYTES - 1}` },
      credentials: "omit",
      signal,
    });
    // Read up to 1 MB so it is actually downloaded (and cached), then stop,
    // even if the server ignored the range and sent the whole file.
    const reader = response.body?.getReader?.();
    if (!reader) return;
    let received = 0;
    while (received < SWIP_WARM_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value?.byteLength || 0;
    }
    reader.cancel().catch(() => {});
  } catch {
    // Aborted (the person scrolled on or left Swip) or offline: try again later.
    if (signal?.aborted) warmedSwipClips.delete(url);
  }
}

// How many upcoming clips may buffer fully. On a slow or data-saving
// connection only the current clip does, so it is not starved.
function swipBufferAhead() {
  const connection = typeof navigator !== "undefined"
    ? navigator.connection || navigator.mozConnection || navigator.webkitConnection
    : null;
  const effectiveType = String(connection?.effectiveType || "").toLowerCase();
  if (connection?.saveData || effectiveType === "slow-2g" || effectiveType === "2g") return 0;
  return SWIP_PRELOAD_AHEAD;
}

class SwipPostBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    if (import.meta.env.DEV) {
      console.error("[Swip] Video card failed", { postId: this.props.postId, error });
    }
  }

  render() {
    if (this.state.failed) {
      return (
        <div className="flex h-full w-full items-center justify-center bg-black p-6 text-center">
          <div className="max-w-xs rounded-2xl border border-white/10 bg-white/10 px-4 py-5 text-white shadow-xl backdrop-blur">
            <p className="text-sm font-black">{translate("swip.couldNotLoad")}</p>
            <p className="mt-2 text-xs font-semibold leading-5 text-white/70">{translate("swip.couldNotLoadMsg")}</p>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
