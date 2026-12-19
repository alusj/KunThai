import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { HiOutlineArrowLeft, HiOutlineArrowPath, HiOutlineEllipsisHorizontal, HiOutlinePhoto } from "react-icons/hi2";

import { resizedImageUrl } from "../../../Backend/lib/imageProxy";
import { forgetShownImage } from "../../../Backend/lib/imageMemory";
import { useShownImage } from "../../../Backend/hooks/useShownImage";
import { useBrowserBack } from "../../../Backend/hooks/useBrowserBack";
import { useI18n } from "../../../i18n";
import useImageViewerGestures from "../../shared/useImageViewerGestures";
import { usePhotoActions } from "../../shared/messageActions/usePhotoActions";
import { combineHandlers } from "../../shared/messageActions/messageActionDom.js";
import { t as i18nText } from "../../../i18n/index";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../i18n/index.js";

// Keep the portal mounted slightly longer than the CSS shared-image transition.
// Unmounting at 340ms while the 360ms zoom-back is still running cuts the final
// frame and exposes the feed's scroll-lock correction underneath.
const VIEWER_TRANSITION_MS = 340;
// The same window as Swip's double tap to like.
const DOUBLE_TAP_MS = 260;

function getContainedImageRect(image) {
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const margin = Math.min(16, Math.max(8, viewportWidth * 0.025));
  const availableWidth = Math.max(1, viewportWidth - margin * 2);
  const availableHeight = Math.max(1, viewportHeight - margin * 2);
  const naturalWidth = Math.max(1, Number(image?.naturalWidth || availableWidth));
  const naturalHeight = Math.max(1, Number(image?.naturalHeight || availableHeight));
  const scale = Math.min(availableWidth / naturalWidth, availableHeight / naturalHeight);
  const width = naturalWidth * scale;
  const height = naturalHeight * scale;

  return {
    left: (viewportWidth - width) / 2,
    top: (viewportHeight - height) / 2,
    width,
    height,
  };
}

// The closed viewer's photo, drawn at its open size but moved and scaled
// over the thumbnail and clipped to the thumbnail's crop (object-cover) and
// corners. Only transform and clip-path change between closed and open, so
// the zoom runs on the compositor instead of re-laying out every frame.
function sharedClosedStyle(origin, target, radius) {
  const scale = Math.max(origin.width / target.width, origin.height / target.height) || 1;
  const dx = origin.left + origin.width / 2 - (target.left + target.width / 2);
  const dy = origin.top + origin.height / 2 - (target.top + target.height / 2);
  const insetX = Math.max(0, (target.width - origin.width / scale) / 2);
  const insetY = Math.max(0, (target.height - origin.height / scale) / 2);
  return {
    transform: `translate3d(${dx}px, ${dy}px, 0) scale(${scale})`,
    clipPath: `inset(${insetY}px ${insetX}px ${insetY}px ${insetX}px round ${radius / scale}px)`,
  };
}

function readElementRect(element) {
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
  };
}

// A reusable full-screen image viewer with the shared-element zoom transition,
// pinch/pan gestures and swipe-down-to-dismiss. Tapping the thumbnail lifts the
// image into a portal viewer; the reader dismisses it by pulling it back toward
// the feed (or with the back button), so it never blocks the surrounding UI.
//
// `interactive` opts out of the viewer entirely (e.g. composer previews) and
// renders the plain thumbnail. Class-name props let each surface keep its own
// framing while sharing one viewer.
// The feed draws the small copy saved beside every photo (640 px wide).
// It used to draw camera originals: a 12-megapixel photo takes about 48 MB
// once decoded, a few of them filled the iPhone's memory, and iOS ended the
// page (the app "reloading" on UrFeed, seen in the reload log as a memory
// warning then webcontent-terminated). The full photo still opens on a tap,
// and a photo with no small copy falls back to its original by itself
// (smallImageCopy.js).
const FEED_PHOTO_WIDTH = 640;

export default function ZoomableImage({
  src,
  alt = "",
  interactive = true,
  eager = false,
  idKey = "zoomable-image",
  wrapperClassName = "max-w-full overflow-hidden px-4 pb-4",
  buttonClassName = "kt-pressable relative block aspect-[4/3] w-full overflow-hidden rounded-[20px] bg-slate-100 text-left",
  imgClassName = "h-full max-h-[520px] w-full max-w-full object-cover",
  restRadius = 20,
  allowSave = true,
  // With onDoubleTap, a second tap within DOUBLE_TAP_MS calls it instead of
  // opening the photo, so one tap opens the photo a moment later. The
  // overlay is drawn over the thumbnail (UrFeed's like thumb).
  onDoubleTap,
  overlay = null,
}) {
  const { t } = useI18n();
  const [imagePreviewOpen, setImagePreviewOpen] = useState(false);
  const [viewerPhase, setViewerPhase] = useState("closed");
  // False while the photo flies between the post and full screen (open and
  // close use the calmer flight curve); true once it has landed.
  const [viewerSettled, setViewerSettled] = useState(false);
  const [viewerOrigin, setViewerOrigin] = useState(null);
  const [viewerTarget, setViewerTarget] = useState(null);
  // A photo this session has already shown is drawn at once when its post is
  // built again (coming back to UrFeed from UrMall or Swip): no grey
  // placeholder and no fade, as the phone still has the file.
  const thumbnailImageRef = useRef(null);
  const thumbnailSrc = src ? resizedImageUrl(src, { width: FEED_PHOTO_WIDTH }) : "";
  const thumbnail = useShownImage(thumbnailSrc, thumbnailImageRef);
  const shownBefore = thumbnail.shownBefore;
  const [failedSrc, setFailedSrc] = useState("");
  const imageStatus = !src
    ? "idle"
    : failedSrc && failedSrc === thumbnailSrc
      ? "error"
      : thumbnail.loaded ? "loaded" : "loading";
  const [imageRetryKey, setImageRetryKey] = useState(0);
  // The full-size photo fades in over the feed's copy once it has loaded.
  const [fullImageLoaded, setFullImageLoaded] = useState(false);
  const [fullImageFailed, setFullImageFailed] = useState(false);
  const thumbnailButtonRef = useRef(null);
  const viewerTimerRef = useRef(null);
  const viewerFrameRef = useRef(null);
  const viewerSecondFrameRef = useRef(null);
  const tapTimerRef = useRef(null);
  const lastTapAtRef = useRef(0);

  const closeImagePreview = useCallback(() => {
    if (!imagePreviewOpen || viewerPhase === "exiting") return;

    window.clearTimeout(viewerTimerRef.current);
    // Fly back to where the post is now (the feed may have moved).
    const currentOrigin = readElementRect(thumbnailButtonRef.current);
    if (currentOrigin && currentOrigin.width > 0) setViewerOrigin(currentOrigin);
    setViewerSettled(false);
    setViewerPhase("exiting");
    viewerTimerRef.current = window.setTimeout(() => {
      setImagePreviewOpen(false);
      setViewerPhase("closed");
      setViewerOrigin(null);
      setViewerTarget(null);
    }, VIEWER_TRANSITION_MS);
  }, [imagePreviewOpen, viewerPhase]);

  // The arrow, Escape and a pull down close through Back, so the photo's
  // step leaves the history too (Back did nothing once after a photo closed).
  const requestCloseImagePreview = useBrowserBack(imagePreviewOpen, closeImagePreview, `image-preview-${idKey}`);

  // Long-press the opened photo: Save image, Copy image, Report. While the
  // card is up the photo stays still under the finger; a drag is never a hold.
  const releaseViewerGestureRef = useRef(null);
  const photo = usePhotoActions({
    url: imagePreviewOpen ? src : "",
    context: "post",
    allowSave,
    onHold: () => releaseViewerGestureRef.current?.(),
  });
  const viewerGestures = useImageViewerGestures({
    enabled: imagePreviewOpen && viewerPhase === "open",
    onClose: requestCloseImagePreview,
    onDragStart: photo.cancelHold,
    resetKey: src,
    // A plain tap should never close the viewer — the reader dismisses it by
    // pulling the image down toward the feed (or with the back button).
    tapToClose: false,
    dismissible: true,
  });
  useEffect(() => {
    releaseViewerGestureRef.current = viewerGestures.releaseGesture;
  }, [viewerGestures.releaseGesture]);

  useEffect(() => () => {
    window.clearTimeout(viewerTimerRef.current);
    window.clearTimeout(tapTimerRef.current);
    window.cancelAnimationFrame(viewerFrameRef.current);
    window.cancelAnimationFrame(viewerSecondFrameRef.current);
  }, []);

  // A different photo in this place starts over. Whether it is drawn yet
  // follows its address (useShownImage): resetting that here, which also
  // ran each time the post was built, hid photos the phone already had.
  useEffect(() => {
    setFailedSrc("");
    setImageRetryKey(0);
    setImagePreviewOpen(false);
    setViewerPhase("closed");
  }, [src]);

  useLayoutEffect(() => {
    if (!imagePreviewOpen || viewerPhase !== "entering") return undefined;

    viewerFrameRef.current = window.requestAnimationFrame(() => {
      viewerSecondFrameRef.current = window.requestAnimationFrame(() => setViewerPhase("open"));
    });

    return () => {
      window.cancelAnimationFrame(viewerFrameRef.current);
      window.cancelAnimationFrame(viewerSecondFrameRef.current);
    };
  }, [imagePreviewOpen, viewerPhase]);

  useEffect(() => {
    if (!imagePreviewOpen) return undefined;

    function updateViewerTarget() {
      setViewerTarget(getContainedImageRect(thumbnailImageRef.current));
    }

    function handleKeyDown(event) {
      if (event.key === "Escape") requestCloseImagePreview();
    }

    window.addEventListener("resize", updateViewerTarget);
    window.addEventListener("orientationchange", updateViewerTarget);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("resize", updateViewerTarget);
      window.removeEventListener("orientationchange", updateViewerTarget);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [imagePreviewOpen, requestCloseImagePreview]);

  function openImagePreview() {
    if (!interactive || imageStatus !== "loaded" || !thumbnailButtonRef.current || !thumbnailImageRef.current) return;

    const origin = readElementRect(thumbnailButtonRef.current);
    if (!origin) return;

    window.clearTimeout(viewerTimerRef.current);
    setViewerOrigin(origin);
    setViewerTarget(getContainedImageRect(thumbnailImageRef.current));
    setFullImageLoaded(false);
    setFullImageFailed(false);
    setViewerSettled(false);
    setViewerPhase("entering");
    setImagePreviewOpen(true);
  }

  function handleThumbnailClick() {
    if (!onDoubleTap) {
      openImagePreview();
      return;
    }
    const now = Date.now();
    window.clearTimeout(tapTimerRef.current);
    if (now - lastTapAtRef.current < DOUBLE_TAP_MS) {
      lastTapAtRef.current = 0;
      onDoubleTap();
      return;
    }
    lastTapAtRef.current = now;
    tapTimerRef.current = window.setTimeout(() => {
      lastTapAtRef.current = 0;
      openImagePreview();
    }, DOUBLE_TAP_MS);
  }

  if (!src) return null;

  return (
    <>
      <div className={wrapperClassName}>
        {imageStatus === "error" ? (
          <MediaFallback
            label={t("explore.mediaUnavailable")}
            onRetry={() => {
              setFailedSrc("");
              setImageRetryKey((value) => value + 1);
            }}
          />
        ) : (
          <button
            ref={thumbnailButtonRef}
            type="button"
            onClick={handleThumbnailClick}
            disabled={!interactive}
            className={`${buttonClassName} ${imagePreviewOpen ? "opacity-0" : "opacity-100"}`}
            aria-label={t("post.previewImage")}
            aria-hidden={imagePreviewOpen}
          >
            {imageStatus !== "loaded" ? <MediaSkeleton /> : null}
            <img
              ref={thumbnailImageRef}
              key={`${src}-${imageRetryKey}`}
              loading={eager ? "eager" : "lazy"}
              decoding={shownBefore ? "sync" : undefined}
              fetchpriority={eager ? "high" : "auto"}
              src={thumbnailSrc}
              alt={translateUi(alt)}
              onLoad={thumbnail.onLoad}
              onError={(event) => {
                // A missing small copy never gets here: smallImageCopy.js
                // swaps it for the original in place. This is the photo
                // itself failing.
                const asked = event.currentTarget.getAttribute("src") || thumbnailSrc;
                forgetShownImage(asked);
                setFailedSrc(resizedImageUrl(src, { width: FEED_PHOTO_WIDTH }));
              }}
              className={`${imgClassName} ${shownBefore ? "" : "transition-opacity duration-200"} ${
                imageStatus === "loaded" ? "opacity-100" : "opacity-0"
              }`}
            />
            {overlay ? <span className="pointer-events-none absolute inset-0 grid place-items-center">{overlay}</span> : null}
          </button>
        )}
      </div>

      {imagePreviewOpen && imageStatus === "loaded" && viewerOrigin && viewerTarget
        ? createPortal(
            <div
              ref={viewerGestures.viewportRef}
              className={`${viewerSettled ? "" : "kt-image-viewer-flight "}fixed inset-0 z-[1500] h-dvh w-full overflow-hidden overscroll-none [contain:strict]`}
              role="dialog"
              aria-modal="true"
              aria-label={t("post.fullScreenViewer")}
              style={{ touchAction: "none" }}
              // The viewer drives itself with pointer events; swallow the parallel
              // touch events so panning a zoomed image never bubbles up to the
              // Explore tab/drawer swipe.
              onTouchStart={(event) => event.stopPropagation()}
              onTouchMove={(event) => event.stopPropagation()}
              onTouchEnd={(event) => event.stopPropagation()}
              {...combineHandlers(viewerGestures.stageHandlers, photo.handlers)}
            >
              <div
                className="kt-image-viewer-backdrop absolute inset-0 h-full w-full bg-[#000000]"
                style={{
                  // Solid: only the photo is on screen. What is behind shows
                  // only once a swipe to close is well under way.
                  opacity: viewerPhase === "open" ? 1 - Math.max(0, viewerGestures.dismissProgress - 0.5) * 2 : 0,
                  transitionDuration: viewerGestures.isDragging ? "0ms" : undefined,
                }}
                aria-hidden="true"
              />

              <div
                className="kt-image-viewer-controls pointer-events-none fixed inset-x-0 top-0 z-20 flex items-center px-3 pt-[max(0.75rem,env(safe-area-inset-top))] text-white"
                style={{
                  opacity: viewerPhase === "open" ? 1 - viewerGestures.dismissProgress : 0,
                  transitionDuration: viewerGestures.isDragging ? "0ms" : undefined,
                }}
              >
                <button
                  type="button"
                  onClick={requestCloseImagePreview}
                  onPointerDown={(event) => event.stopPropagation()}
                  onPointerUp={(event) => event.stopPropagation()}
                  className="pointer-events-auto grid h-11 w-11 place-items-center rounded-full border border-white/15 bg-black/35 text-2xl text-white shadow-xl backdrop-blur-md"
                  aria-label={t("post.backToFeed")}
                >
                  <HiOutlineArrowLeft />
                </button>
                <button
                  type="button"
                  onClick={photo.openFromButton}
                  onPointerDown={(event) => event.stopPropagation()}
                  onPointerUp={(event) => event.stopPropagation()}
                  className={`pointer-events-auto ml-auto ${photo.hasActions ? "grid" : "hidden"} h-11 w-11 place-items-center rounded-full border border-white/15 bg-black/35 text-2xl text-white shadow-xl backdrop-blur-md`}
                  aria-label={i18nText("messageActions.moreOptions")}
                >
                  <HiOutlineEllipsisHorizontal />
                </button>
              </div>

              {(() => {
                const open = viewerPhase === "open";
                const closed = sharedClosedStyle(viewerOrigin, viewerTarget, restRadius);
                const dragging = viewerGestures.isDragging;
                return (
                  <div
                    ref={viewerGestures.imageRef}
                    className="kt-image-viewer-shared fixed z-10 select-none overflow-hidden shadow-2xl"
                    onTransitionEnd={(event) => {
                      if (event.target === event.currentTarget && event.propertyName === "transform" && open) setViewerSettled(true);
                    }}
                    onTransitionCancel={(event) => {
                      if (event.target === event.currentTarget && event.propertyName === "transform" && open) setViewerSettled(true);
                    }}
                    style={{
                      left: `${viewerTarget.left}px`,
                      top: `${viewerTarget.top}px`,
                      width: `${viewerTarget.width}px`,
                      height: `${viewerTarget.height}px`,
                      transform: open
                        ? `translate3d(${viewerGestures.pan.x + viewerGestures.dragOffset.x}px, ${viewerGestures.pan.y + viewerGestures.dragOffset.y}px, 0) scale(${viewerGestures.scale * (1 - viewerGestures.dismissProgress * 0.12)})`
                        : closed.transform,
                      clipPath: open
                        ? `inset(0px 0px 0px 0px round ${viewerGestures.dismissProgress * 24}px)`
                        : closed.clipPath,
                      WebkitClipPath: open
                        ? `inset(0px 0px 0px 0px round ${viewerGestures.dismissProgress * 24}px)`
                        : closed.clipPath,
                      transformOrigin: "center",
                      cursor: viewerGestures.scale > 1
                        ? dragging ? "grabbing" : "grab"
                        : "zoom-in",
                      touchAction: "none",
                      // Not the iPhone's own photo menu: holding opens KunThai's.
                      WebkitTouchCallout: "none",
                      transitionDuration: dragging ? "0ms" : undefined,
                    }}
                  >
                    {/* The copy already shown in the feed: decoded, so the zoom
                        never starts on a blank frame. */}
                    <img
                      src={resizedImageUrl(src, { width: FEED_PHOTO_WIDTH })}
                      alt={translateUi(alt)}
                      draggable="false"
                      className="pointer-events-none absolute inset-0 h-full w-full select-none object-contain"
                      style={{ WebkitTouchCallout: "none" }}
                    />
                    {fullImageFailed ? null : (
                      <img
                        src={src}
                        alt=""
                        aria-hidden="true"
                        draggable="false"
                        decoding="async"
                        onLoad={() => setFullImageLoaded(true)}
                        onError={() => setFullImageFailed(true)}
                        className="pointer-events-none absolute inset-0 h-full w-full select-none object-contain transition-opacity duration-200"
                        style={{ opacity: fullImageLoaded && open ? 1 : 0, WebkitTouchCallout: "none" }}
                      />
                    )}
                  </div>
                );
              })()}
              {/* The menu and Report sheet are portaled, but their events still
                  bubble here through React: keep them from the viewer's gestures. */}
              <div
                onClick={(event) => event.stopPropagation()}
                onPointerDown={(event) => event.stopPropagation()}
                onPointerMove={(event) => event.stopPropagation()}
                onPointerUp={(event) => event.stopPropagation()}
                onTouchStart={(event) => event.stopPropagation()}
              >
                {photo.layer}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

function MediaSkeleton({ dark = false }) {
  useUiLocale();
  return (
    <div className={`absolute inset-0 flex items-center justify-center overflow-hidden ${dark ? "bg-slate-900" : "bg-slate-100"}`}>
      <div className={`absolute inset-0 animate-pulse ${dark ? "bg-slate-800" : "bg-slate-200"}`} />
      <div className={`relative grid h-14 w-14 place-items-center rounded-2xl ${dark ? "bg-white/10 text-white/70" : "bg-white text-slate-400"} shadow-sm`}>
        <HiOutlinePhoto className="text-2xl" />
      </div>
    </div>
  );
}

function MediaFallback({ label, onRetry }) {
  useUiLocale();
  return (
    <div className="flex aspect-[4/3] w-full flex-col items-center justify-center rounded-[20px] border border-slate-200 bg-slate-50 px-4 text-center">
      <span className="grid h-12 w-12 place-items-center rounded-2xl bg-white text-slate-400 shadow-sm">
        <HiOutlinePhoto className="text-2xl" />
      </span>
      <p className="mt-3 text-sm font-black text-slate-900">{translateUi(label)}</p>
      <button
        type="button"
        onClick={onRetry}
        className="kt-pressable mt-3 inline-flex h-9 items-center gap-2 rounded-full border border-slate-200 bg-white px-3 text-xs font-black text-slate-700"
      >
        <HiOutlineArrowPath />
        {i18nText("ui.literals.k9f5cd8a2e880")}
      </button>
    </div>
  );
}
