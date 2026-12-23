import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BarChart3, CircleHelp, Copy, Download, Eye, EyeOff, Flag, Link, Repeat2, Send, SlidersHorizontal, Sparkles, Trash2, VolumeX, X } from "lucide-react";

import { useBrowserBack } from "../../../../../Backend/hooks/useBrowserBack";
import {
  createExploreNotification,
  getExploreAdvertReason,
  recordExploreAdvertEvent,
  recordRecommendationSignal,
} from "../../../../../Backend/services/exploreService";
import CommentsDrawer from "../../urfeed/feed/comments/CommentsDrawer";
import PublishedPostSettings from "../../../shared/postControls/PublishedPostSettings";
import { formatPostTime, postControlsOf, postInteractionRules, postLifecycle } from "../../../../../Backend/services/explore/postControls";
import { copyPostLink, sharePost } from "../../urfeed/feed/post/postUtils";
import { haptics } from "../../../../../Backend/services/feedbackService";
import { isGuestMode } from "../../../../../Backend/services/guestModeService";
import { useI18n } from "../../../../../i18n";
import { readExploreSettings } from "../../../../../Backend/services/explore/preferencesService";
import { isExploreVideoHeld, mediaReleasedForHiding, pauseOtherExploreMedia, playExploreMedia, releaseVideoElement, stopAllExploreMedia } from "../../../shared/singleMediaPlayback";
import ExploreActionDrawer from "../../../shared/ExploreActionDrawer";
import PostAnalyticsPanel from "../../../shared/PostAnalyticsPanel";
import RepostComposer from "../../../shared/RepostComposer";
import ReportPostSheet from "../../../shared/ReportPostSheet";
import { LikeBurst } from "../../../shared/LikeMotion";
import { isAdvertPost } from "../../../shared/advertUtils";
import { useAiAvailability } from "../../../../../Backend/hooks/useAiTask";
import { openPostReaderAi } from "../../../../../Backend/services/ai/exploreAi";
import { isTranslatableText } from "../../../../../Backend/services/ai/exploreAiModels";
import SwipActionRail from "./SwipActionRail";
import SwipCaption from "./SwipCaption";
import VideoProgress from "./VideoProgress";
import { getKnownSwipVideoFit, getSwipVideoFit, rememberSwipVideoSize, swipCentreIndicator, swipClipStandsReady } from "./swipUtils";
import { t as i18nText } from "../../../../../i18n/index";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../../../i18n/index.js";
import { inlineErrorMessage } from "../../../../../Backend/services/friendlyErrorService";
import { dropPostedVideoFile, notifyPostedVideoPlaying, postedVideoLocalUrl } from "../../../../../Backend/services/explore/postedVideoPlayback";
import { recordLifecycle } from "../../../../../Backend/services/lifecycleAudit";
import { SWIP_STARTUP_VIDEO_EVENT, dropSwipStartupVideo, swipStartupVideoUrl } from "../../../../../Backend/services/explore/swipStartupPrefetch";
import { markSavedSwipClipWatched } from "../../../../../Backend/services/explore/swipSavedClips";
import { endSwipStream, readBufferState, reportSwipStream } from "../../../../../Backend/services/explore/swipStreamPriority";
import { probeConnectivity } from "../../../../../Backend/services/networkService";

const MAX_SWIP_SECONDS = 15;

function logSwipPlayback(event, detail = {}) {
  if (import.meta.env.DEV) {
    console.info(`[Swip] ${event}`, detail);
  }
}

function getClipWindow(post, realDuration = 0) {
  const rawStart =
    post?.video_trim_start ??
    post?.videoTrimStart ??
    post?.media_meta?.videoTrimStart ??
    post?.mediaMeta?.videoTrimStart ??
    0;

  const rawEnd =
    post?.video_trim_end ??
    post?.videoTrimEnd ??
    post?.media_meta?.videoTrimEnd ??
    post?.mediaMeta?.videoTrimEnd ??
    null;

  const videoDuration = Number.isFinite(realDuration) && realDuration > 0 ? realDuration : 0;
  // Before the clip's length is known its trimmed start stands as saved:
  // clamping it to 0 then made one part of the card seek to 0 and another
  // to the trimmed start, over and over, re-downloading the clip.
  const savedStart = Math.max(0, Number(rawStart || 0));
  const start = videoDuration > 0 ? Math.min(savedStart, Math.max(0, videoDuration - 0.25)) : savedStart;
  const requestedEnd = rawEnd == null ? start + MAX_SWIP_SECONDS : Number(rawEnd);
  const maxEnd = videoDuration > 0 ? videoDuration : start + MAX_SWIP_SECONDS;
  const end = Math.min(maxEnd, Math.max(start + 0.5, requestedEnd), start + MAX_SWIP_SECONDS);

  return { start, end, duration: Math.max(0.5, end - start) };
}

export default function VideoCard({
  post,
  active = true,
  categoryLabel = "",
  contextLabel = "",
  currentUserId = "",
  fullBleed = false,
  fullscreen = false,
  liked,
  saved,
  isOwner,
  onLike,
  onSave,
  onComment,
  onDelete,
  onHide,
  onMediaUnavailable,
  onMuteAdvertiser,
  onReport,
  onFullscreenToggle,
  onViewProfile,
  profile,
  // "auto" buffers the clip before it is reached (the next videos in Swip);
  // "metadata" only reads its size and length.
  preloadMode = "metadata",
  // The next clip(s): started silently for a moment and paused, so their
  // first frames are decoded and buffered before the swipe (iOS does not
  // buffer a video that never played, whatever `preload` says).
  prime = false,
}) {
  const { t, locale } = useI18n();
  const [commentOpen, setCommentOpen] = useState(false);
  // The comment an alert led to, shown first when the comments open.
  const [focusCommentId, setFocusCommentId] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [warningRevealed, setWarningRevealed] = useState(false);
  const interactionRules = postInteractionRules(post, { isOwner, followsAuthor: true });
  // The author sees that this clip is not live yet (or has ended); nobody
  // else can load it at all.
  const ownLifecycle = isOwner ? postLifecycle(post) : "live";
  // The author's content warning covers the clip, which stays paused until
  // the viewer chooses to watch.
  const warningGateActive = Boolean(interactionRules.contentWarning) && !warningRevealed;
  const warningGateRef = useRef(warningGateActive);
  warningGateRef.current = warningGateActive;
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [mediaError, setMediaError] = useState("");
  const [progress, setProgress] = useState({ currentTime: 0, duration: MAX_SWIP_SECONDS });
  const [message, setMessage] = useState("");
  const [needsSoundUnlock, setNeedsSoundUnlock] = useState(false);
  const [videoLoading, setVideoLoading] = useState(true);
  // Until the clip has drawn its first picture the card shows a soft
  // placeholder instead of a black screen (a slow first load after a restart
  // used to look like an empty Swip).
  const [firstFrameReady, setFirstFrameReady] = useState(false);
  // A video its author has just posted plays from the file on their phone
  // (postedVideoPlayback), so it starts at once; otherwise the uploaded copy.
  const [localCopyFailed, setLocalCopyFailed] = useState(false);
  const localCopyUrl = localCopyFailed ? "" : postedVideoLocalUrl(post.id);
  // A clip saved on the phone (swipSavedClips, iPhone) plays from its file:
  // at once, and with no internet. Chosen when the card appears, never
  // mid-play.
  const [startupCopyUrl, setStartupCopyUrl] = useState(() => swipStartupVideoUrl(post.id, post.video_url));
  // Watched clips are the first to make room for new ones.
  useEffect(() => {
    if (active) markSavedSwipClipWatched(post.id);
  }, [active, post.id]);
  // No connection: the clip waits here and loads again once it is back. (It
  // used to be taken as a missing video and removed from Swip for good, so
  // with no internet Swip emptied itself.)
  const [waitingForConnection, setWaitingForConnection] = useState(false);
  useEffect(() => {
    if (!waitingForConnection) return undefined;
    const retry = () => {
      setWaitingForConnection(false);
      setMediaError("");
      setVideoLoading(true);
      videoRef.current?.load();
    };
    window.addEventListener("online", retry);
    // Wi-Fi that was on but not connected says nothing when it recovers.
    const timer = window.setInterval(() => {
      probeConnectivity().then((reachable) => {
        if (reachable) retry();
      });
    }, 8000);
    return () => {
      window.removeEventListener("online", retry);
      window.clearInterval(timer);
    };
  }, [waitingForConnection]);
  const videoSrc = localCopyUrl || startupCopyUrl || post.video_url;
  // The spinner waits a moment: a clip that starts quickly (already buffered,
  // or a short network hiccup) never flashes it.
  const [showSpinner, setShowSpinner] = useState(false);
  const [actionMenuOpen, setActionMenuOpen] = useState(false);
  const [actionMenuClosing, setActionMenuClosing] = useState(false);
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const [quickDeckOpen, setQuickDeckOpen] = useState(false);
  const [quickDeckClosing, setQuickDeckClosing] = useState(false);
  const [repostOpen, setRepostOpen] = useState(false);
  const [displayMinimal, setDisplayMinimal] = useState(false);
  const [likeBurst, setLikeBurst] = useState(false);
  const [whyAdvertOpen, setWhyAdvertOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const advertPost = isAdvertPost(post);
  const aiAvailability = useAiAvailability();

  const videoRef = useRef(null);
  // Leaving Swip's window of cards: the player lets go of its decoder at once.
  useEffect(() => {
    const video = videoRef.current;
    return () => releaseVideoElement(video);
  }, []);
  const holdTimerRef = useRef(null);
  const holdStartRef = useRef(null);
  const tapTimerRef = useRef(null);
  const lastTapAtRef = useRef(0);
  const likeBurstTimerRef = useRef(null);
  const actionMenuTimerRef = useRef(null);
  const quickDeckTimerRef = useRef(null);
  const holdTriggeredRef = useRef(false);
  const activeRef = useRef(false);
  // True while a clip is being primed (see `prime`): its play/playing/time
  // events must not pause the clip on screen, count a view or move progress.
  const primingRef = useRef(false);
  // The person tapped to pause this clip: autoplay leaves it paused.
  const userPausedRef = useRef(false);
  // Shows the play button over a clip the person paused, until it plays again.
  const [pausedByTap, setPausedByTap] = useState(false);
  // Waiting for a tap: autoplay is off, or the phone refused to start the
  // clip. Nothing is loading then, so the play button shows, not the spinner.
  const [awaitingTap, setAwaitingTap] = useState(false);
  // A start (play()) on its way: the clip is starting, not standing still.
  const playPendingRef = useRef(false);
  // The clip on screen standing still for any other reason (the phone would
  // not start it by itself): the same button, but only once the clip could
  // really play and has stood still for two checks in a row. A clip that is
  // still loading (only its first frame there, or a start on its way) keeps
  // the spinner and never shows the play button.
  const [standingReady, setStandingReady] = useState(false);
  const videoLoadingRef = useRef(true);
  // A sheet or menu over the clip holds it paused on purpose (not loading).
  const coveredRef = useRef(false);
  useEffect(() => {
    if (!active) return undefined;
    let standingChecks = 0;
    const timer = window.setInterval(() => {
      const video = videoRef.current;
      // The content warning holds the clip on purpose: neither button nor spinner.
      if (!video || primingRef.current || warningGateRef.current) {
        standingChecks = 0;
        setStandingReady(false);
        return;
      }
      const ready = swipClipStandsReady(video, {
        loading: videoLoadingRef.current,
        playPending: playPendingRef.current,
        userPaused: userPausedRef.current,
      });
      standingChecks = ready ? standingChecks + 1 : 0;
      setStandingReady(standingChecks >= 2);
      // Paused by nobody, not waiting for a tap and not ready to play: it is
      // loading, so the spinner shows (canplay / playing clear it again).
      if (!ready && !coveredRef.current && video.paused && !video.ended && !userPausedRef.current && video.readyState < 3) {
        setVideoLoading(true);
      }
    }, 900);
    return () => {
      window.clearInterval(timer);
      setStandingReady(false);
    };
  }, [active]);
  const primedUrlRef = useRef("");
  const playbackSignalRef = useRef({
    started: false,
    viewed: false,
    completionSent: false,
    watchedSeconds: 0,
    maxCompletionRate: 0,
    lastMediaTime: null,
  });
  const trackingPostRef = useRef(post);
  const trackingClipDurationRef = useRef(MAX_SWIP_SECONDS);
  // Phone-format clips fill the screen; wider ones show whole over a blurred
  // copy of themselves. Decided from the clip's real size once it is known.
  // Keyed by post so a card reused for another clip does not keep the old fit.
  const [measuredFit, setMeasuredFit] = useState({ postId: "", fit: "" });
  const videoFit = measuredFit.postId === post.id ? measuredFit.fit : getKnownSwipVideoFit(post);
  const backdropRef = useRef(null);
  const backdropDrawnAtRef = useRef(0);
  const videoContained = !(fullBleed || fullscreen) || videoFit === "fit";
  const videoFitClass = videoContained ? "object-contain" : "object-cover";

  const readVideoSize = useCallback((video) => {
    const fit = getSwipVideoFit(video?.videoWidth, video?.videoHeight);
    if (!fit) return;
    rememberSwipVideoSize(post.id, video.videoWidth, video.videoHeight);
    setMeasuredFit({ postId: post.id, fit });
  }, [post.id]);

  const drawBackdrop = useCallback((video, force = false) => {
    const canvas = backdropRef.current;
    if (!canvas || !video || video.readyState < 2) return;
    const now = performance.now();
    if (!force && now - backdropDrawnAtRef.current < 1000) return;
    backdropDrawnAtRef.current = now;
    try {
      canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
    } catch {
      // A frame that cannot be drawn leaves the dark backdrop.
    }
  }, []);

  useEffect(() => {
    // A clip downloaded at startup may already know its size when this mounts.
    readVideoSize(videoRef.current);
  }, [readVideoSize, videoSrc]);

  useEffect(() => {
    if (videoContained) drawBackdrop(videoRef.current, true);
  }, [drawBackdrop, videoContained]);

  const clip = useMemo(() => getClipWindow(post, progress.realDuration || 0), [post, progress.realDuration]);
  trackingPostRef.current = post;
  trackingClipDurationRef.current = clip.duration;

  useBrowserBack(commentOpen, () => setCommentOpen(false), `swip-comments-${post.id}`);
  useBrowserBack(actionMenuOpen, closeActionMenu, `swip-actions-${post.id}`);
  useBrowserBack(quickDeckOpen, closeQuickDeck, `swip-quick-tools-${post.id}`);
  useBrowserBack(reportOpen, () => setReportOpen(false), `swip-report-${post.id}`);

  const startPlaybackSignals = useCallback(() => {
    const tracking = playbackSignalRef.current;
    if (tracking.started) return;

    playbackSignalRef.current = {
      started: true,
      viewed: false,
      completionSent: false,
      watchedSeconds: 0,
      maxCompletionRate: 0,
      lastMediaTime: null,
    };
    recordRecommendationSignal(trackingPostRef.current, "impression", { surface: "swip" }).catch(() => false);
    if (isAdvertPost(trackingPostRef.current)) recordExploreAdvertEvent(trackingPostRef.current, "impression", { surface: "swip" }).catch(() => false);
  }, []);

  const markPlaybackViewed = useCallback(() => {
    const tracking = playbackSignalRef.current;
    if (!tracking.started || tracking.viewed) return;
    tracking.viewed = true;
    recordRecommendationSignal(trackingPostRef.current, "view", { surface: "swip" }).catch(() => false);
    if (isAdvertPost(trackingPostRef.current)) recordExploreAdvertEvent(trackingPostRef.current, "video_view", { surface: "swip" }).catch(() => false);
  }, []);

  const trackPlaybackProgress = useCallback((video, nextClip) => {
    const tracking = playbackSignalRef.current;
    if (!tracking.started || !activeRef.current) return;

    const relativeTime = Math.max(0, video.currentTime - nextClip.start);
    const previousTime = tracking.lastMediaTime;
    if (Number.isFinite(previousTime) && relativeTime >= previousTime) {
      const delta = relativeTime - previousTime;
      if (delta <= 2) tracking.watchedSeconds += delta;
    }
    tracking.lastMediaTime = relativeTime;
    tracking.maxCompletionRate = Math.max(
      tracking.maxCompletionRate,
      Math.min(1, relativeTime / Math.max(nextClip.duration, 0.5)),
    );
  }, []);

  const markPlaybackLoopCompleted = useCallback(() => {
    const tracking = playbackSignalRef.current;
    if (!tracking.started) return;

    tracking.maxCompletionRate = 1;
    tracking.lastMediaTime = 0;
    if (!tracking.completionSent) {
      tracking.completionSent = true;
      recordRecommendationSignal(trackingPostRef.current, "complete", {
        completionRate: 1,
        surface: "swip",
      }).catch(() => false);
      if (isAdvertPost(trackingPostRef.current)) recordExploreAdvertEvent(trackingPostRef.current, "complete", { completionRate: 1, surface: "swip" }).catch(() => false);
      return;
    }

    recordRecommendationSignal(trackingPostRef.current, "rewatch", {
      completionRate: 1,
      surface: "swip",
    }).catch(() => false);
  }, []);

  const flushPlaybackSignals = useCallback(() => {
    const tracking = playbackSignalRef.current;
    if (!tracking.started) return;

    tracking.started = false;
    if (tracking.watchedSeconds >= 0.2) {
      recordRecommendationSignal(trackingPostRef.current, "watch", {
        value: Math.min(60, tracking.watchedSeconds),
        completionRate: tracking.maxCompletionRate,
        surface: "swip",
      }).catch(() => false);
      if (isAdvertPost(trackingPostRef.current)) recordExploreAdvertEvent(trackingPostRef.current, "watch", {
        value: Math.min(60, tracking.watchedSeconds),
        completionRate: tracking.maxCompletionRate,
        surface: "swip",
      }).catch(() => false);
    }

    const skipThreshold = Math.max(1.5, trackingClipDurationRef.current * 0.2);
    if (!tracking.completionSent && tracking.watchedSeconds < skipThreshold) {
      recordRecommendationSignal(trackingPostRef.current, "skip", {
        completionRate: tracking.maxCompletionRate,
        surface: "swip",
      }).catch(() => false);
    }
  }, []);

  const pauseInactiveVideo = useCallback((video) => {
    video.pause();
    video.muted = false;
    video.volume = 1;
    // Seeking drops what the phone buffered (the next clip then stalls on
    // arrival), so a clip already at its start is left where it is.
    if (Math.abs(video.currentTime - clip.start) > 0.25) video.currentTime = clip.start;
    setProgress((current) => ({
      ...current,
      currentTime: 0,
      duration: MAX_SWIP_SECONDS,
    }));
  }, [clip.start]);

  // userGesture: the person tapped this video. Every other call (opening
  // Swip, swiping to the next clip, the profile viewer) is automatic and
  // follows Settings > Swip videos: "Autoplay videos" and "Default sound".
  const requestActivePlayback = useCallback(async ({ sound, userGesture = false } = {}) => {
    if (!activeRef.current) return;

    const video = videoRef.current;
    if (!video) return;

    if (warningGateRef.current) {
      video.pause();
      return;
    }

    if (video.currentTime < clip.start || video.currentTime >= clip.end) {
      video.currentTime = clip.start;
    }

    const videoSettings = readExploreSettings().video;
    const wantSound = userGesture ? sound ?? true : !videoSettings.defaultMuted && sound !== false;

    if (!videoSettings.autoplay && !userGesture) {
      // Autoplay is off: position the clip and wait for a tap on it.
      video.autoplay = false;
      video.pause();
      video.muted = !wantSound;
      setNeedsSoundUnlock(false);
      setAwaitingTap(true);
      return;
    }

    // iOS ignores video.volume, so sound off is always `muted`. With sound
    // wanted, some iOS/Safari builds block unmuted playback until a gesture;
    // the fallback keeps the clip moving silently and the next tap adds sound.
    video.volume = 1;
    video.muted = !wantSound;
    video.autoplay = true;

    // Leaving Swip while a start is still pending must win: a play() that
    // resolves after the person left is paused again, and a start that the
    // leaving pause interrupted (AbortError) is not retried muted, which kept
    // a clip playing in the background.
    const leftMeanwhile = () => {
      if (activeRef.current) return false;
      video.pause();
      return true;
    };

    playPendingRef.current = true;
    try {
      await playExploreMedia(video, { muteVideos: false });
      if (leftMeanwhile()) return;
      video.muted = !wantSound;
      setNeedsSoundUnlock(false);
      logSwipPlayback(wantSound ? "active video playing with sound" : "active video playing muted", { post_id: post.id });
    } catch (error) {
      if (leftMeanwhile() || error?.name === "AbortError") return;
      logSwipPlayback("unmuted autoplay deferred by browser", { post_id: post.id, error });

      try {
        video.muted = true;
        await video.play();
        if (leftMeanwhile()) return;
        setNeedsSoundUnlock(wantSound);
      } catch (fallbackError) {
        setNeedsSoundUnlock(wantSound);
        // The phone will not start it without a touch: waiting for a tap,
        // not loading, so the play button shows instead of the spinner.
        if (fallbackError?.name === "NotAllowedError" && activeRef.current) setAwaitingTap(true);
        logSwipPlayback("muted autoplay deferred by browser", { post_id: post.id, error: fallbackError });
      }
    } finally {
      playPendingRef.current = false;
    }
  }, [clip.end, clip.start, post.id]);

  useEffect(() => {
    function handleOpenPostComments(event) {
      if (String(event.detail?.postId || "") !== String(post.id)) return;
      setFocusCommentId(String(event.detail?.commentId || ""));
      setCommentOpen(true);
    }

    window.addEventListener("explore-open-post-comments", handleOpenPostComments);
    return () => window.removeEventListener("explore-open-post-comments", handleOpenPostComments);
  }, [post.id]);

  useEffect(() => {
    function handleStartupCopy(event) {
      if (event.detail?.postId !== post.id) return;
      const video = videoRef.current;
      if (video && (video.currentTime > 0 || video.readyState >= 3)) return;
      setStartupCopyUrl(swipStartupVideoUrl(post.id, post.video_url));
    }
    window.addEventListener(SWIP_STARTUP_VIDEO_EVENT, handleStartupCopy);
    return () => window.removeEventListener(SWIP_STARTUP_VIDEO_EVENT, handleStartupCopy);
  }, [post.id, post.video_url]);

  useEffect(() => {
    setMediaError("");
    setNeedsSoundUnlock(false);
    setVideoLoading(true);
    setAwaitingTap(false);
    setFirstFrameReady(false);
    setActionMenuOpen(false);
    setActionMenuClosing(false);
    setQuickDeckOpen(false);
    setQuickDeckClosing(false);
    setRepostOpen(false);
    setDisplayMinimal(false);
    setProgress({ currentTime: 0, duration: MAX_SWIP_SECONDS, realDuration: 0 });
  }, [post.video_url]);

  useEffect(
    () => () => {
      window.clearTimeout(holdTimerRef.current);
      window.clearTimeout(tapTimerRef.current);
      window.clearTimeout(likeBurstTimerRef.current);
      window.clearTimeout(actionMenuTimerRef.current);
      window.clearTimeout(quickDeckTimerRef.current);
      flushPlaybackSignals();
      stopAllExploreMedia(null, { muteVideos: false });
    },
    [flushPlaybackSignals]
  );

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    activeRef.current = active;

    if (active) {
      primingRef.current = false;
      userPausedRef.current = false;
      setPausedByTap(false);
      setAwaitingTap(false);
      startPlaybackSignals();
      // Keep the buffered (or primed) start: only rewind a clip that moved.
      if (video.ended || Math.abs(video.currentTime - clip.start) > 0.25) video.currentTime = clip.start;
      requestActivePlayback();
      return;
    }

    flushPlaybackSignals();
    pauseInactiveVideo(video);
  }, [active, post.video_url, clip.start, flushPlaybackSignals, pauseInactiveVideo, requestActivePlayback, startPlaybackSignals]);

  useEffect(() => {
  if (!active) return undefined;

  function handleSwipActivePlay(event) {
    // Automatic (open / scroll): Settings decide; `sound: false` can only mute.
    requestActivePlayback({ sound: event.detail?.sound === false ? false : undefined });
  }

  window.addEventListener("swip-active-play", handleSwipActivePlay);
  return () => window.removeEventListener("swip-active-play", handleSwipActivePlay);
}, [active, post.video_url, clip.start, requestActivePlayback]);

  async function handleShare() {
    const nextMessage = await sharePost(post);
    recordRecommendationSignal(post, "share", { surface: "swip" }).catch(() => false);
    if (advertPost) recordExploreAdvertEvent(post, "share", { surface: "swip" }).catch(() => false);
    if (post.user_id && post.user_id !== currentUserId) {
      await createExploreNotification({
        user_id: post.user_id,
        type: "share",
        post_id: post.id,
        post_preview: post.body,
        media_type: "Swip video",
      }).catch(() => null);
    }
    closeActionMenu();
    closeQuickDeck();
    setMessage(nextMessage);
  }

  async function handleCopyLink() {
    const nextMessage = await copyPostLink(post.id, { swip: true });
    closeActionMenu();
    closeQuickDeck();
    setMessage(nextMessage);
  }

  async function handleCopyCaption() {
    const caption = String(post.body || "").trim();
    if (!caption) {
      setMessage(t("swip.noCaptionToCopy"));
      closeActionMenu();
      return;
    }

    try {
      await navigator.clipboard.writeText(caption);
      setMessage(t("swip.captionCopied"));
    } catch {
      setMessage(caption);
    }
    closeActionMenu();
    closeQuickDeck();
  }

  function handleDownload() {
    if (!post.video_url) {
      setMessage(t("swip.videoNotReady"));
      return;
    }

    const link = document.createElement("a");
    link.href = post.video_url;
    link.download = `kunthai-swip-${post.id}.mp4`;
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
    closeActionMenu();
    closeQuickDeck();
    setMessage(t("swip.saveStarted"));
  }

  function handleRepost() {
    closeActionMenu();
    closeQuickDeck();
    setRepostOpen(true);
  }

  function handleWhyAdvert() {
    closeActionMenu(() => setWhyAdvertOpen(true));
  }

  function handleHideAdvert() {
    closeActionMenu();
    onHide?.();
  }

  function handleMuteAdvertiser() {
    closeActionMenu();
    onMuteAdvertiser?.();
  }

  // Report works as in UrFeed: the report card opens first (reason and an
  // optional note). Sending it takes the clip off Swip at once (All.jsx), and
  // it only comes back if the report could not be sent.
  function handleReport() {
    if (isOwner) {
      closeActionMenu();
      closeQuickDeck();
      setMessage(t("swip.yourSwip"));
      return;
    }
    // The card opens once the menu it was chosen from has closed (as in
    // UrFeed), so the two never share the back button.
    const openCard = () => setReportOpen(true);
    if (actionMenuOpen) closeActionMenu(openCard);
    else if (quickDeckOpen) closeQuickDeck(openCard);
    else openCard();
  }

  function submitReport(reason) {
    setReportOpen(false);
    onReport?.(reason);
  }

  function toggleDisplayMinimal() {
    setDisplayMinimal((current) => !current);
    closeActionMenu();
    closeQuickDeck();
  }

  function openDeleteFromActions() {
    closeActionMenu();
    closeQuickDeck();
    setDeleteOpen(true);
  }

  function closeActionMenu(afterClose) {
    if (!actionMenuOpen || actionMenuClosing) return;
    setActionMenuClosing(true);
    window.clearTimeout(actionMenuTimerRef.current);
    actionMenuTimerRef.current = window.setTimeout(() => {
      setActionMenuOpen(false);
      setActionMenuClosing(false);
      afterClose?.();
    }, 280);
  }

  function closeQuickDeck(afterClose) {
    if (!quickDeckOpen || quickDeckClosing) return;
    setQuickDeckClosing(true);
    window.clearTimeout(quickDeckTimerRef.current);
    quickDeckTimerRef.current = window.setTimeout(() => {
      setQuickDeckOpen(false);
      setQuickDeckClosing(false);
      afterClose?.();
    }, 280);
  }

  async function confirmDelete() {
    try {
      setDeleting(true);
      const deleted = await onDelete?.();
      if (deleted === false) {
        setMessage(t("swip.unableToDelete"));
        return;
      }
      setDeleteOpen(false);
    } catch (error) {
      setMessage(inlineErrorMessage(error, i18nText("ui.literals.k0a3558c86a73")));
    } finally {
      setDeleting(false);
    }
  }

  function updateVideoProgress(video) {
    if (!video) return;

    const realDuration = Number.isFinite(video.duration) ? video.duration : 0;
    const nextClip = getClipWindow(post, realDuration);

    // A seek on its way is not repeated (each one drops buffered data).
    if (!video.seeking && (video.currentTime < nextClip.start || video.currentTime >= nextClip.end)) {
      video.currentTime = nextClip.start;
    }

    setProgress({
      currentTime: Math.max(0, video.currentTime - nextClip.start),
      duration: nextClip.duration,
      realDuration,
    });
  }

  function handleTimeUpdate(event) {
    if (primingRef.current) return;
    const video = event.currentTarget;
    const realDuration = Number.isFinite(video.duration) ? video.duration : 0;
    const nextClip = getClipWindow(post, realDuration);
    trackPlaybackProgress(video, nextClip);

    if (video.currentTime >= nextClip.end) {
      markPlaybackLoopCompleted();
      video.currentTime = nextClip.start;
      // Loop only the clip on screen; one left behind stops here.
      if (activeRef.current) video.play().catch(() => {});
      else video.pause();
      setProgress({ currentTime: 0, duration: nextClip.duration, realDuration });
      return;
    }

    if (video.currentTime < nextClip.start) {
      if (!video.seeking) video.currentTime = nextClip.start;
      setProgress({ currentTime: 0, duration: nextClip.duration, realDuration });
      return;
    }

    setProgress({
      currentTime: Math.max(0, video.currentTime - nextClip.start),
      duration: nextClip.duration,
      realDuration,
    });
  }

  function handleSeek(nextTime) {
    const video = videoRef.current;
    if (!video || !Number.isFinite(nextTime)) return;

    const realDuration = Number.isFinite(video.duration) ? video.duration : 0;
    const nextClip = getClipWindow(post, realDuration);
    const clampedRelative = Math.min(Math.max(nextTime, 0), nextClip.duration);

    video.currentTime = nextClip.start + clampedRelative;
    playbackSignalRef.current.lastMediaTime = clampedRelative;

    setProgress({
      currentTime: clampedRelative,
      duration: nextClip.duration,
      realDuration,
    });
  }

  function shouldIgnoreVideoGesture(event) {
    return Boolean(event.target.closest("button, a, input, textarea, [role='button'], [data-scroll-region]"));
  }

  function handleVideoTap() {
    if (!activeRef.current) return;

    const video = videoRef.current;
    if (!video) return;

    // A plain tap simply toggles play/pause. The options deck is reserved for
    // tap-and-hold; double-tap stays reserved for Like.
    if (video.paused) {
      // Resuming also lifts any pending mute lock so the clip returns with
      // sound rather than silently.
      if (needsSoundUnlock || video.muted || video.volume === 0) {
        video.muted = false;
        video.volume = 1;
        setNeedsSoundUnlock(false);
      }
      userPausedRef.current = false;
      setPausedByTap(false);
      setAwaitingTap(false);
      setStandingReady(false);
      requestActivePlayback({ sound: true, userGesture: true });
    } else {
      userPausedRef.current = true;
      setPausedByTap(true);
      video.pause();
    }
  }

  function triggerDoubleTapLike() {
    window.clearTimeout(tapTimerRef.current);
    lastTapAtRef.current = 0;
    setActionMenuOpen(false);
    setActionMenuClosing(false);
    setQuickDeckOpen(false);
    setQuickDeckClosing(false);
    if (!interactionRules.canLike) return;
    // A guest is asked to join instead (onLike below); no thumb for them.
    if (isGuestMode()) {
      onLike?.();
      return;
    }
    // A double tap during the burst starts it again.
    setLikeBurst(Date.now());
    window.clearTimeout(likeBurstTimerRef.current);
    likeBurstTimerRef.current = window.setTimeout(() => setLikeBurst(false), 780);

    if (!liked) {
      onLike?.();
    }
  }

  function handleVideoSurfaceClick(event) {
    if (holdTriggeredRef.current) {
      holdTriggeredRef.current = false;
      return;
    }
    if (shouldIgnoreVideoGesture(event)) return;

    const now = Date.now();
    if (now - lastTapAtRef.current < 280) {
      triggerDoubleTapLike();
      return;
    }

    lastTapAtRef.current = now;
    window.clearTimeout(tapTimerRef.current);
    tapTimerRef.current = window.setTimeout(() => {
      lastTapAtRef.current = 0;
      handleVideoTap();
    }, 240);
  }

  function handlePointerDown(event) {
    if (shouldIgnoreVideoGesture(event)) return;
    window.clearTimeout(holdTimerRef.current);
    holdStartRef.current = { x: event.clientX, y: event.clientY };
    holdTriggeredRef.current = false;
    holdTimerRef.current = window.setTimeout(() => {
      holdTriggeredRef.current = true;
      setActionMenuOpen(false);
      setActionMenuClosing(false);
      setQuickDeckClosing(false);
      setQuickDeckOpen(true);
      haptics.medium("explore");
    }, 520);
  }

  function handlePointerUp(event) {
    window.clearTimeout(holdTimerRef.current);
    holdStartRef.current = null;
    if (shouldIgnoreVideoGesture(event)) return;
  }

  function handlePointerMove(event) {
    const start = holdStartRef.current;
    if (!start) return;

    const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y);
    if (moved > 12) {
      window.clearTimeout(holdTimerRef.current);
      holdStartRef.current = null;
    }
  }

  useEffect(() => {
    if (!active) {
      setActionMenuOpen(false);
      setActionMenuClosing(false);
      setQuickDeckOpen(false);
      setQuickDeckClosing(false);
    }
  }, [active]);

  useEffect(() => {
    videoLoadingRef.current = videoLoading;
    if (!videoLoading) {
      setShowSpinner(false);
      return undefined;
    }
    const timer = window.setTimeout(() => setShowSpinner(true), 450);
    return () => window.clearTimeout(timer);
  }, [videoLoading]);

  // While this clip is on screen it says how its stream is doing, so Swip's
  // other downloads (the next clip, saved clips) wait until it has enough
  // loaded ahead and step back when it has to stop and load.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !active) return undefined;
    const streamId = `${post.id}:${videoSrc}`;
    const needsNetwork = /^https?:/i.test(videoSrc) && !/^https?:\/\/localhost\b/i.test(videoSrc);
    const report = (stalled = false) => reportSwipStream(streamId, { needsNetwork, ...readBufferState(video), stalled });
    const onProgress = () => report(false);
    // "waiting" is the player stopping for lack of data. ("stalled" also
    // fires on the iPhone while a clip plays fine, so it is not used.)
    const onWaiting = () => {
      if (!primingRef.current && video.currentTime > 0.3) report(true);
      else report(false);
    };
    report(false);
    video.addEventListener("progress", onProgress);
    video.addEventListener("canplaythrough", onProgress);
    video.addEventListener("waiting", onWaiting);
    const timer = window.setInterval(onProgress, 1000);
    return () => {
      video.removeEventListener("progress", onProgress);
      video.removeEventListener("canplaythrough", onProgress);
      video.removeEventListener("waiting", onWaiting);
      window.clearInterval(timer);
      endSwipStream(streamId);
    };
  }, [active, post.id, videoSrc]);

  // Prime the next clip(s): play muted until the first frame is shown, then
  // pause. Once per clip; never for the clip on screen, never with reduced data.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !prime || active || readExploreSettings().video.reduceData) return undefined;
    if (primedUrlRef.current === post.video_url) return undefined;
    primedUrlRef.current = post.video_url;
    let cancelled = false;
    primingRef.current = true;
    video.muted = true;
    const stop = () => {
      if (!primingRef.current) return;
      primingRef.current = false;
      if (!activeRef.current) {
        video.pause();
        video.muted = false;
      }
    };
    const timer = window.setTimeout(stop, 1500);
    video.play().then(() => {
      if (cancelled) return;
      // Let a frame or two decode, then hold it.
      window.setTimeout(stop, 120);
    }).catch(stop);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (primingRef.current) stop();
    };
  }, [prime, active, post.video_url]);

  // Autoplay never waits for a touch: while this clip is on screen with
  // autoplay on, a pause nobody asked for (the app returning from the
  // background, a play() the browser dropped while loading, an interrupted
  // start) is retried at once on return and then every 0.7 s. A pause the
  // person tapped, an open sheet or menu, and a voice comment holding the
  // video are left alone.
  useEffect(() => {
    if (!active) return undefined;
    const video = videoRef.current;
    if (!video) return undefined;

    function shouldResume() {
      if (!activeRef.current || userPausedRef.current || primingRef.current) return false;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return false;
      // Locking the iPhone lets go of the media before the page is hidden;
      // starting the clip again then brought back the lock-screen player.
      if (mediaReleasedForHiding()) return false;
      if (commentOpen || actionMenuOpen || quickDeckOpen || repostOpen || settingsOpen) return false;
      if (!readExploreSettings().video.autoplay) return false;
      if (isExploreVideoHeld(video)) return false;
      return video.paused && !video.ended;
    }

    // Sound running on while the picture stands still (iPhone, mostly as iOS
    // warns KunThai about memory: no new frames reach the screen while the
    // sound plays on). Detected from the frames really shown on screen
    // (requestVideoFrameCallback), not from decoded-frame counts: the iPhone
    // reports those in bursts, so a clip playing normally looked frozen and
    // was nudged, which made playback visibly skip. Recovery: a jump of a
    // twentieth of a second (setting the clip to the moment it is already at
    // does not restart the picture), then, if the picture is still stuck,
    // the player is reloaded at that moment. A phone without frame callbacks
    // is left alone. Never while a sheet or menu covers the clip.
    const FROZEN_AFTER_S = 1.5;
    const canWatchFrames = typeof video.requestVideoFrameCallback === "function";
    let frameCallbackId = 0;
    let lastShown = null;
    let lastRecoveryAt = 0;
    let recoveryStep = 0;
    const noteFrame = (now, metadata) => {
      lastShown = { at: performance.now(), mediaTime: Number(metadata?.mediaTime) || video.currentTime };
      if (recoveryStep) {
        recordLifecycle("swip-frozen", "recovered", `after step ${recoveryStep}`);
        recoveryStep = 0;
      }
      frameCallbackId = video.requestVideoFrameCallback(noteFrame);
    };
    // A jump, a loop or a fresh start begins a new count.
    const restartCount = () => {
      lastShown = lastShown ? { at: performance.now(), mediaTime: video.currentTime } : null;
    };
    if (canWatchFrames) {
      frameCallbackId = video.requestVideoFrameCallback(noteFrame);
      video.addEventListener("seeked", restartCount);
      video.addEventListener("playing", restartCount);
    }
    function restartFrozenPicture() {
      if (!canWatchFrames || !lastShown) return;
      const covered = commentOpen || actionMenuOpen || quickDeckOpen || repostOpen || settingsOpen;
      const playing = !video.paused && !video.seeking && video.readyState >= 3
        && document.visibilityState === "visible" && !primingRef.current && !covered;
      if (!playing) {
        restartCount();
        return;
      }
      const time = video.currentTime;
      if (time < lastShown.mediaTime) {
        restartCount();
        return;
      }
      const now = performance.now();
      const frozen = time - lastShown.mediaTime > FROZEN_AFTER_S && now - lastShown.at > FROZEN_AFTER_S * 1000;
      if (!frozen || now - lastRecoveryAt < 2000) return;
      lastRecoveryAt = now;
      recoveryStep = recoveryStep ? 2 : 1;
      recordLifecycle("swip-frozen", "restart", `step ${recoveryStep} at ${time.toFixed(1)} s`);
      logSwipPlayback("picture stood still while the sound ran: restarted", { post_id: post.id, step: recoveryStep });
      const resumeAt = Math.min(time + 0.05, Math.max(clip.start, clip.end - 0.1));
      if (recoveryStep === 1) {
        video.currentTime = resumeAt;
        return;
      }
      const onLoaded = () => {
        video.removeEventListener("loadedmetadata", onLoaded);
        video.currentTime = resumeAt;
        requestActivePlayback();
      };
      video.addEventListener("loadedmetadata", onLoaded);
      video.load();
    }

    function resumeIfStuck() {
      if (shouldResume()) requestActivePlayback();
      else restartFrozenPicture();
    }

    const timer = window.setInterval(resumeIfStuck, 700);
    const onVisible = () => {
      if (document.visibilityState === "visible") window.setTimeout(resumeIfStuck, 60);
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onVisible);
      window.removeEventListener("focus", onVisible);
      if (canWatchFrames) {
        video.cancelVideoFrameCallback?.(frameCallbackId);
        video.removeEventListener("seeked", restartCount);
        video.removeEventListener("playing", restartCount);
      }
    };
  }, [active, actionMenuOpen, clip.end, clip.start, commentOpen, post.id, quickDeckOpen, repostOpen, requestActivePlayback, settingsOpen]);

  // A clip buffered ahead of time may already be playable when this card
  // mounts or becomes active.
  useEffect(() => {
    const video = videoRef.current;
    if (video && video.readyState >= 3) setVideoLoading(false);
  }, [active]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return undefined;

    const observer = new IntersectionObserver(
      ([entry]) => {
        // Mostly on screen, not merely still in view: a card sliding out
        // under the finger crosses the threshold too, and must not restart.
        if (entry.isIntersecting && entry.intersectionRatio >= 0.72 && active) {
          activeRef.current = true;
          startPlaybackSignals();
          // Seeking throws away buffered data; only rewind when needed.
          if (video.ended || Math.abs(video.currentTime - clip.start) > 0.25) video.currentTime = clip.start;
          requestActivePlayback();
          return;
        }

        activeRef.current = false;
        flushPlaybackSignals();
        // A clip being primed off screen is paused by the priming itself.
        if (primingRef.current) return;
        pauseInactiveVideo(video);
      },
      { threshold: 0.72 }
    );

    observer.observe(video);

    return () => {
      observer.disconnect();
      // Not on screen any more: a start still in flight must see that.
      activeRef.current = false;
      pauseInactiveVideo(video);
    };
  }, [active, post.video_url, clip.start, flushPlaybackSignals, pauseInactiveVideo, requestActivePlayback, startPlaybackSignals]);



  useEffect(() => {
    function unlockSoundOnGesture() {
      const video = videoRef.current;
      if (!video || !activeRef.current || !needsSoundUnlock) return;

      video.muted = false;
      video.volume = 1;
      video.play().then(() => setNeedsSoundUnlock(false)).catch(() => {});
    }

    window.addEventListener("pointerdown", unlockSoundOnGesture, { passive: true });
    window.addEventListener("touchstart", unlockSoundOnGesture, { passive: true });

    return () => {
      window.removeEventListener("pointerdown", unlockSoundOnGesture);
      window.removeEventListener("touchstart", unlockSoundOnGesture);
    };
  }, [needsSoundUnlock]);

  coveredRef.current = commentOpen || actionMenuOpen || quickDeckOpen || repostOpen || settingsOpen;

  // The play button or the spinner over the clip, never both at once.
  const centreIndicator = swipCentreIndicator({
    active,
    mediaError: Boolean(mediaError),
    loading: videoLoading,
    spinnerDue: showSpinner,
    pausedByTap,
    awaitingTap,
    standingReady,
  });

  return (
    <article
      id={`post-${post.id}`}
      onClick={handleVideoSurfaceClick}
      onContextMenu={(event) => {
        event.preventDefault();
        closeActionMenu();
        setQuickDeckClosing(false);
        setQuickDeckOpen(true);
      }}
      onPointerCancel={handlePointerUp}
      onPointerDown={handlePointerDown}
      onPointerLeave={handlePointerUp}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      className="relative h-full w-full min-w-0 select-none overflow-hidden rounded-none border-0 bg-slate-950 shadow-sm"
      style={{ WebkitTouchCallout: "none" }}
    >
      {videoContained ? (
        <canvas
          ref={backdropRef}
          width={32}
          height={32}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full scale-125 opacity-60 blur-2xl brightness-75"
        />
      ) : null}
      <video
        ref={videoRef}
        src={videoSrc}
        autoPlay={active && readExploreSettings().video.autoplay}
        data-explore-active={active ? "true" : "false"}
        data-kt-clip-start={clip.start || undefined}
        controls={false}
        muted={false}
        playsInline
        preload={readExploreSettings().video.reduceData ? "none" : preloadMode}
        loop={false}
        onError={() => {
          if (localCopyUrl) {
            // The phone's copy is gone or unreadable: play the uploaded one.
            setLocalCopyFailed(true);
            dropPostedVideoFile(post.id);
            return;
          }
          if (startupCopyUrl) {
            // The downloaded copy did not play: stream the clip instead.
            setStartupCopyUrl("");
            dropSwipStartupVideo(post.id);
            return;
          }
          setVideoLoading(false);
          // Only a clip that fails while the internet works is really gone.
          probeConnectivity().then((reachable) => {
            if (!reachable) {
              setMediaError(i18nText("common.offlineBanner"));
              setWaitingForConnection(true);
              return;
            }
            setMediaError(i18nText("ui.literals.kb17dd3bd9917"));
            onMediaUnavailable?.();
          });
        }}
        onCanPlay={() => {
          setVideoLoading(false);
          if (primingRef.current) return;
          updateVideoProgress(videoRef.current);
          if (activeRef.current || active) requestActivePlayback();
        }}
        onLoadStart={() => setVideoLoading(true)}
        onPlaying={() => {
          setVideoLoading(false);
          setFirstFrameReady(true);
          if (!primingRef.current) {
            setPausedByTap(false);
            setAwaitingTap(false);
            setStandingReady(false);
          }
          if (!primingRef.current) markPlaybackViewed();
          if (!primingRef.current && (activeRef.current || active)) notifyPostedVideoPlaying(post.id);
          if (startupCopyUrl && !primingRef.current && (activeRef.current || active)) {
            recordLifecycle("swip-prefetch", "playing", `downloaded copy at ${Math.round(performance.now())} ms`);
          }
        }}
        onStalled={() => setVideoLoading(true)}
        onWaiting={() => setVideoLoading(true)}
        onDurationChange={(event) => updateVideoProgress(event.currentTarget)}
        onLoadedMetadata={(event) => {
          readVideoSize(event.currentTarget);
          updateVideoProgress(event.currentTarget);
        }}
        onLoadedData={(event) => {
          setFirstFrameReady(true);
          drawBackdrop(event.currentTarget, true);
        }}
        onSeeked={(event) => drawBackdrop(event.currentTarget, true)}
        onPlay={(event) => {
          if (primingRef.current) return;
          pauseOtherExploreMedia(event.currentTarget, { muteVideos: false });
        }}
        onTimeUpdate={(event) => {
          if (videoContained) drawBackdrop(event.currentTarget);
          handleTimeUpdate(event);
        }}
        className={`absolute inset-0 h-full w-full ${videoFitClass}`}
      />

      {mediaError ? (
        <div className="absolute inset-0 z-[1] flex items-center justify-center bg-slate-950 px-6 text-center">
          <p className="max-w-xs text-sm font-bold leading-6 text-white/70">{mediaError}</p>
        </div>
      ) : null}
      <div className={`absolute inset-0 ${fullscreen ? "bg-transparent" : "bg-slate-950/10"}`} />

      {!firstFrameReady && !mediaError ? (
        <div className="pointer-events-none absolute inset-0 z-[1] bg-slate-950" aria-hidden="true">
          <div className="absolute inset-0 animate-pulse bg-gradient-to-b from-slate-900 via-slate-800 to-slate-950" />
        </div>
      ) : null}

      {centreIndicator === "spinner" ? (
        <div className="pointer-events-none absolute inset-0 z-[2] flex items-center justify-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-black/35">
            <span className="h-7 w-7 animate-spin rounded-full border-2 border-white/35 border-t-white" />
          </div>
        </div>
      ) : null}

      {/* A clip waiting to be played (paused by a tap, waiting for a tap, or
          standing ready): the play button, so it is clear a tap starts it.
          Never while the clip is loading: then only the spinner shows.
          Taps pass through to the clip. */}
      <PausedPlayButton shown={centreIndicator === "play"} />

      {ownLifecycle !== "live" ? (
        <p className={`pointer-events-none absolute left-4 top-4 z-20 rounded-full px-3 py-1.5 text-xs font-black shadow-lg ${ownLifecycle === "scheduled" ? "bg-sky-600 text-white" : "bg-slate-800 text-white"}`}>
          {ownLifecycle === "scheduled"
            ? t("postControls.scheduledBadge", { time: formatPostTime(postControlsOf(post).publishAt) })
            : t("postControls.expiredBadge")}
        </p>
      ) : null}

      {warningGateActive ? (
        <div
          className="absolute inset-0 z-[15] flex items-center justify-center bg-slate-950/95 px-8 text-center"
          onClick={(event) => event.stopPropagation()}
        >
          <div className="max-w-xs">
            <p className="text-lg font-black text-white">
              {t(`postControls.warnTitle${interactionRules.contentWarning[0].toUpperCase()}${interactionRules.contentWarning.slice(1)}`)}
            </p>
            <p className="mt-2 text-sm font-semibold leading-6 text-slate-300">{t("postControls.warningBody")}</p>
            <button
              type="button"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                warningGateRef.current = false;
                setWarningRevealed(true);
                requestActivePlayback({ userGesture: true });
              }}
              className="mt-5 min-h-12 rounded-2xl bg-white px-6 text-sm font-black text-slate-950"
            >
              {t("postControls.warningShow")}
            </button>
          </div>
        </div>
      ) : null}

      {likeBurst ? (
        // The same thumb as the Like button, filled; no blur over the video.
        <div className="pointer-events-none absolute inset-0 z-[6] grid place-items-center">
          <LikeBurst key={likeBurst} />
        </div>
      ) : null}

      {!displayMinimal ? (
        <SwipActionRail
          fullscreen={fullscreen}
          isOwner={isOwner}
          post={post}
          liked={liked}
          saved={saved}
          onLike={onLike}
          onSave={onSave}
          onComment={() => setCommentOpen(true)}
          onFullscreen={onFullscreenToggle}
          onMore={() => {
            setActionMenuClosing(false);
            setActionMenuOpen(true);
          }}
        />
      ) : (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            setDisplayMinimal(false);
          }}
          onPointerDown={(event) => event.stopPropagation()}
          className="absolute right-4 top-20 z-20 rounded-full border border-white/15 bg-slate-950/35 px-3 py-2 text-xs font-black text-white shadow-2xl backdrop-blur-md"
        >
          {i18nText("ui.literals.k40251d5b05ca")}
        </button>
      )}

      {!fullscreen && !displayMinimal ? (
        <SwipCaption
          post={post}
          categoryLabel={categoryLabel}
          contextLabel={contextLabel}
          onViewProfile={() => {
            if (advertPost) recordExploreAdvertEvent(post, "profile_visit", { surface: "swip" }).catch(() => false);
            onViewProfile?.();
          }}
        />
      ) : null}

      {!displayMinimal ? <VideoProgress currentTime={progress.currentTime} duration={progress.duration} onSeek={handleSeek} /> : null}

      {isOwner && settingsOpen ? (
        <PublishedPostSettings
          open={settingsOpen}
          post={post}
          ownerId={currentUserId}
          onClose={() => setSettingsOpen(false)}
        />
      ) : null}

      <CommentsDrawer
        currentUserId={currentUserId}
        open={commentOpen}
        post={post}
        focusCommentId={focusCommentId}
        onClose={() => {
          setCommentOpen(false);
          setFocusCommentId("");
        }}
        onCountChange={onComment}
        onViewProfile={onViewProfile}
      />

      <ReportPostSheet
        open={reportOpen}
        title={advertPost ? t("swip.reportAdvert") : t("swip.reportSwip")}
        onClose={() => setReportOpen(false)}
        onSubmit={submitReport}
      />

      {message && !fullscreen ? (
        <p className="absolute left-4 top-16 z-10 rounded-full bg-white/95 px-3 py-1 text-xs font-black text-sky-700">
          {translateUi(message)}
        </p>
      ) : null}

    {actionMenuOpen ? (
  <ExploreActionDrawer closing={actionMenuClosing} onClose={() => closeActionMenu()} title={t("swip.manageVideo")}>
    <div className="overflow-hidden rounded-[26px] border border-white/70 bg-white/90 p-2 shadow-[0_24px_70px_rgba(15,23,42,0.28)] backdrop-blur-2xl">
      <SwipActionItem icon={Send} title={t("swip.shareSwip")} onClick={handleShare} />
      <SwipActionItem icon={Link} title={t("swip.copyLink")} onClick={handleCopyLink} />
      {interactionRules.canDownload ? <SwipActionItem icon={Download} title={t("swip.saveVideo")} onClick={handleDownload} /> : null}
      <SwipActionItem icon={Copy} title={t("swip.copyCaption")} onClick={handleCopyCaption} />
      {aiAvailability.available && !isOwner && isTranslatableText(post.body) ? (
        <SwipActionItem
          icon={Sparkles}
          title={t("ai.explore.translateCaption")}
          onClick={() => closeActionMenu(() => openPostReaderAi(post, { locale, swip: true }))}
        />
      ) : null}
      {isOwner ? (
        <SwipActionItem
          icon={BarChart3}
          title={t("swip.viewInsights")}
          onClick={() => closeActionMenu(() => setAnalyticsOpen(true))}
        />
      ) : null}
      {isOwner && !advertPost ? (
        <SwipActionItem
          icon={SlidersHorizontal}
          title={t("postControls.editTitle")}
          onClick={() => closeActionMenu(() => setSettingsOpen(true))}
        />
      ) : null}
      {!advertPost && interactionRules.canRepost ? <SwipActionItem icon={Repeat2} title={t("swip.repost")} onClick={handleRepost} /> : null}
      <SwipActionItem icon={displayMinimal ? Eye : EyeOff} title={displayMinimal ? t("swip.showDisplay") : t("swip.clearDisplay")} onClick={toggleDisplayMinimal} />

      {advertPost && !isOwner ? <SwipActionItem icon={CircleHelp} title={t("swip.whySeeing")} onClick={handleWhyAdvert} /> : null}
      {advertPost && !isOwner ? <SwipActionItem icon={EyeOff} title={t("swip.hideAdvert")} onClick={handleHideAdvert} /> : null}
      {advertPost && !isOwner ? <SwipActionItem icon={VolumeX} title={t("swip.muteAdvertiser")} onClick={handleMuteAdvertiser} /> : null}

      {isOwner ? (
        <SwipActionItem danger icon={Trash2} title={t("swip.deleteSwip")} onClick={openDeleteFromActions} />
      ) : null}

      {!isOwner ? (
        <SwipActionItem danger icon={Flag} title={advertPost ? t("swip.reportAdvert") : t("swip.reportSwip")} onClick={handleReport} />
      ) : null}
    </div>
  </ExploreActionDrawer>
) : null}

      {quickDeckOpen ? (
        <div
          className="absolute inset-0 z-30 flex items-center justify-center bg-slate-950/25 px-5 backdrop-blur-[2px]"
          onClick={(event) => {
            // The synthetic click emitted when a long press is released must
            // not immediately close the deck it just opened.
            if (holdTriggeredRef.current) {
              holdTriggeredRef.current = false;
              event.stopPropagation();
              return;
            }
            closeQuickDeck();
          }}
        >
          <section
            className={`${quickDeckClosing ? "kt-toast-collapse-out" : "kt-toast-expand-in"} w-full max-w-sm rounded-[28px] border-2 border-white/35 bg-slate-950/82 p-4 text-white shadow-2xl backdrop-blur-xl`}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-lg font-black">{t("swip.quickDeck")}</h3>
              </div>
              <button
                type="button"
                onClick={() => closeQuickDeck()}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-white/25 bg-white/10 text-white"
                aria-label={t("swip.closeQuickDeck")}
              >
                <X size={17} />
              </button>
            </div>
            <div className="mt-4 grid grid-cols-3 gap-2">
              {interactionRules.canDownload ? <SwipQuickAction icon={Download} label={t("swip.save")} onClick={handleDownload} /> : null}
              <SwipQuickAction icon={displayMinimal ? Eye : EyeOff} label={displayMinimal ? t("swip.show") : t("swip.focus")} onClick={toggleDisplayMinimal} />
              {!advertPost && interactionRules.canRepost ? <SwipQuickAction icon={Repeat2} label={t("swip.repost")} onClick={handleRepost} /> : null}
              <SwipQuickAction icon={Link} label={t("swip.copyLink")} onClick={handleCopyLink} />
              <SwipQuickAction icon={Send} label={t("swip.share")} onClick={handleShare} />
              {!isOwner ? <SwipQuickAction danger icon={Flag} label={t("swip.report")} onClick={handleReport} /> : <SwipQuickAction icon={Copy} label={t("swip.caption")} onClick={handleCopyCaption} />}
            </div>
          </section>
        </div>
      ) : null}

      {deleteOpen ? (
        <div className="absolute inset-0 z-30 flex items-end bg-slate-950/45 px-4 pb-5 backdrop-blur-sm" onClick={() => !deleting && setDeleteOpen(false)}>
          <div className="w-full rounded-[24px] border border-white/10 bg-white p-4 text-slate-950 shadow-2xl" onClick={(event) => event.stopPropagation()}>
            <p className="text-xs font-black uppercase tracking-[0.18em] text-rose-600">{t("swip.deleteSwip")}</p>
            <h3 className="mt-1 text-lg font-black">{t("swip.removeVideoTitle")}</h3>
            <p className="mt-2 text-sm font-semibold leading-6 text-slate-600">
              {t("swip.removeVideoBody")}
            </p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button type="button" disabled={deleting} onClick={() => setDeleteOpen(false)} className="h-11 rounded-2xl bg-slate-100 text-sm font-black text-slate-700 disabled:opacity-60">
                {t("swip.cancel")}
              </button>
              <button type="button" disabled={deleting} onClick={confirmDelete} className="h-11 rounded-2xl bg-rose-600 text-sm font-black text-white disabled:opacity-60">
                {deleting ? t("swip.deleting") : t("swip.delete")}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {whyAdvertOpen ? (
        <div className="absolute inset-0 z-40 flex items-end bg-slate-950/45 px-4 pb-5 backdrop-blur-sm" onClick={() => setWhyAdvertOpen(false)}>
          <section className="w-full rounded-[24px] bg-white p-4 text-slate-950 shadow-2xl" onClick={(event) => event.stopPropagation()}>
            <p className="text-xs font-black uppercase tracking-[0.18em] text-sky-700">{t("swip.whySponsoredSwip")}</p>
            <h3 className="mt-1 text-lg font-black">{t("swip.sponsoredReason")}</h3>
            <p className="mt-2 text-sm font-semibold leading-6 text-slate-600">{getExploreAdvertReason(post)}</p>
            <p className="mt-3 rounded-2xl bg-slate-50 px-3 py-2 text-xs font-bold leading-5 text-slate-500">{t("swip.whyAdvertPrivacy")}</p>
            <button type="button" onClick={() => setWhyAdvertOpen(false)} className="mt-4 h-11 w-full rounded-2xl bg-slate-950 text-sm font-black text-white">{t("swip.gotIt")}</button>
          </section>
        </div>
      ) : null}
      {repostOpen ? (
        <RepostComposer
          profile={profile}
          sourcePost={post}
          onClose={() => setRepostOpen(false)}
          onSuccess={() => setMessage(t("swip.repostSuccess"))}
        />
      ) : null}
      {analyticsOpen ? <PostAnalyticsPanel post={post} onClose={() => setAnalyticsOpen(false)} /> : null}
    </article>
  );
}

// The play button over a paused clip: fades in calmly from its centre, and
// fades out (instead of vanishing) when the clip plays again.
function PausedPlayButton({ shown }) {
  const [mounted, setMounted] = useState(shown);
  if (shown && !mounted) setMounted(true);
  if (!mounted) return null;
  return (
    <div className="pointer-events-none absolute inset-0 z-[2] flex items-center justify-center" aria-hidden="true">
      <div
        className={`${shown ? "kt-swip-play-in" : "kt-swip-play-out"} flex h-[72px] w-[72px] items-center justify-center rounded-full bg-black/45`}
        onAnimationEnd={() => {
          if (!shown) setMounted(false);
        }}
      >
        <svg viewBox="0 0 24 24" className="ml-1 h-9 w-9 text-white" fill="currentColor">
          <path d="M8 5.14v13.72a1 1 0 0 0 1.52.86l11.14-6.86a1 1 0 0 0 0-1.72L9.52 4.28A1 1 0 0 0 8 5.14z" />
        </svg>
      </div>
    </div>
  );
}

function SwipActionItem({ danger = false, icon, onClick, title }) {
  useUiLocale();
  const ActionIcon = icon;

  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center gap-3 rounded-[18px] px-3 py-3 text-left text-sm font-black transition ${
        danger
          ? "bg-rose-500/10 text-rose-700 hover:bg-rose-500/15"
          : "text-slate-800 hover:bg-slate-100/80"
      }`}
    >
      <span
        className={`grid h-10 w-10 flex-none place-items-center rounded-2xl ${
          danger ? "bg-rose-500/10 text-rose-700" : "bg-slate-100 text-slate-700"
        }`}
      >
        <ActionIcon size={18} />
      </span>

      <span className="truncate">{translateUi(title)}</span>
    </button>
  );
}

function SwipQuickAction({ danger = false, icon, label, onClick }) {
  useUiLocale();
  const ActionIcon = icon;

  return (
    <button
      type="button"
      aria-label={translateUi(label)}
      onClick={(event) => {
        event.stopPropagation();
        onClick?.(event);
      }}
      onPointerDown={(event) => event.stopPropagation()}
      className={`kt-pressable flex min-h-20 min-w-0 flex-col items-center justify-center gap-2 rounded-2xl border px-2 py-3 text-center text-[11px] font-black leading-tight transition ${
        danger
          ? "border-rose-300/25 bg-rose-500/15 text-rose-100 hover:bg-rose-500/25"
          : "border-white/15 bg-white/10 text-white hover:bg-white/15"
      }`}
    >
      <ActionIcon size={20} aria-hidden="true" />
      <span className="w-full truncate">{translateUi(label)}</span>
    </button>
  );
}
