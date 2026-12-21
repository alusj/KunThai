import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ChevronLeft, ChevronRight, MoreHorizontal } from "lucide-react";

import { resizedImageUrl } from "../../Backend/lib/imageProxy";
import { useBrowserBack } from "../../Backend/hooks/useBrowserBack";
import useBodyScrollLock from "./useBodyScrollLock";
import useImageViewerGestures from "./useImageViewerGestures";
import { uiText as translateUi, useI18n as useUiLocale } from "../../i18n/index.js";
import { usePhotoActions } from "./messageActions/usePhotoActions";
import { combineHandlers } from "./messageActions/messageActionDom.js";
import { t as i18nText } from "../../i18n/index";

// KunThai's one full-screen photo viewer. Explore posts, shared UrMall
// services and items, messages, profile and cover photos, UrMall product
// photos and every UrRide fleet, operator, company and rental photo open
// this, so a photo behaves the same everywhere:
//   - it is on screen at once: the small copy the screen behind already
//     drew is shown the moment it opens, and the full photo fades in over it
//     once it has loaded (no spinner, no blank frame);
//   - swipe sideways (the photos follow the finger) or tap the arrows to
//     slide through a gallery, and tap a thumbnail to jump;
//   - double-tap or pinch to zoom, drag a zoomed photo, pull down to close;
//   - hold the photo (or the ... button) to save, copy or report it.
//
// `images` takes plain URLs or { url, label, previewUrl } entries. previewUrl
// is the copy already on screen behind the viewer (a feed or card thumbnail).
// `labels` carries already-translated text, so each caller keeps its wording.
// `action`: an extra button in the header, e.g. the owner's "Change photo".
// `onQuickSecondTap`: a second tap that lands within a double-tap of the
// opening tap (UrFeed's double tap to like) closes the viewer and calls it.
const DEFAULT_LABELS = {
  aria: "Image viewer",
  close: "Close",
  counter: ({ index, total }) => `${index} / ${total}`,
  zoomHint: ({ pct }) => `${pct}%`,
  previous: "Previous image",
  next: "Next image",
  openImage: ({ index, label }) => label || `Open image ${index}`,
};

// The width feed and card photos are drawn at, so in most places this copy
// is already in the phone's memory when a photo opens.
const PREVIEW_WIDTH = 640;
const CLOSE_MS = 160;
const QUICK_SECOND_TAP_MS = 280;
const SLIDE_PADDING_PX = 8;

function canResize(url) {
  return /^https:\/\//i.test(String(url || ""));
}

export function normalizeViewerImages(images) {
  return (Array.isArray(images) ? images : [])
    .map((image) => (typeof image === "string" ? { url: image } : image || {}))
    .map((image) => {
      const url = String(image.url || "");
      return {
        url,
        label: image.label || "",
        previewUrl: image.previewUrl || (canResize(url) ? resizedImageUrl(url, { width: PREVIEW_WIDTH }) : url),
      };
    })
    .filter((image) => image.url);
}

function text(value, params) {
  return typeof value === "function" ? value(params) : value;
}

// Fit a photo of the given size inside the slide (object-contain), so the
// zoom and pan limits follow the photo and not the empty space around it.
function containedSize(natural, box) {
  if (!natural || !box) return null;
  const scale = Math.min(box.width / natural.width, box.height / natural.height);
  if (!Number.isFinite(scale) || scale <= 0) return null;
  return { width: Math.round(natural.width * scale), height: Math.round(natural.height * scale) };
}

function warm(url) {
  if (!url || typeof Image === "undefined") return;
  const image = new Image();
  image.decoding = "async";
  image.src = url;
}

export default function MediaGalleryViewer({
  activeIndex,
  images,
  labels = {},
  onChange,
  onClose,
  backKey = "kt-media-gallery-viewer",
  allowSave = true,
  context = "gallery",
  action = null,
  onQuickSecondTap,
}) {
  useUiLocale();
  const copy = { ...DEFAULT_LABELS, ...labels };
  const items = useMemo(() => normalizeViewerImages(images), [images]);
  const hasMultiple = items.length > 1;
  const open = activeIndex >= 0 && activeIndex < items.length;
  const [closing, setClosing] = useState(false);
  const closeTimerRef = useRef(null);
  const indexRef = useRef(activeIndex);
  indexRef.current = activeIndex;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const openedAtRef = useRef(0);
  // Natural sizes of the photos seen so far, by URL.
  const [sizes, setSizes] = useState({});
  // Full photos that have loaded (shown over their small copy).
  const [fullLoaded, setFullLoaded] = useState({});
  const [box, setBox] = useState(null);

  const requestClose = useCallback(() => {
    if (closing) return;
    setClosing(true);
    window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => {
      onClose?.();
      setClosing(false);
    }, CLOSE_MS);
  }, [closing, onClose]);

  const move = useCallback((direction) => {
    const total = items.length;
    if (total < 2) return;
    onChangeRef.current?.((indexRef.current + direction + total) % total);
  }, [items.length]);

  // Long-press the photo: Save image, Copy image, Report. While the card is
  // up the photo stays still under the finger; a drag is never a hold.
  const releaseGestureRef = useRef(null);
  const photo = usePhotoActions({
    url: open ? items[activeIndex]?.url : "",
    context,
    allowSave,
    onHold: () => releaseGestureRef.current?.(),
  });
  const gestures = useImageViewerGestures({
    enabled: open && !closing,
    onClose: requestClose,
    onDragStart: photo.cancelHold,
    onSwipe: hasMultiple ? move : undefined,
    resetKey: activeIndex,
    // One behaviour everywhere: a plain tap leaves the photo up (it used to
    // close UrMall and UrRide photos but not Explore's); pull it down or
    // press back to close.
    tapToClose: false,
    dismissible: true,
  });
  useEffect(() => {
    releaseGestureRef.current = gestures.releaseGesture;
  }, [gestures.releaseGesture]);
  const requestCloseFromBack = useBrowserBack(open, requestClose, backKey);
  useBodyScrollLock(open);

  useEffect(() => {
    if (open) setClosing(false);
    return () => window.clearTimeout(closeTimerRef.current);
  }, [activeIndex, open]);

  useLayoutEffect(() => {
    if (open) openedAtRef.current = Date.now();
  }, [open]);

  // The slide size, for fitting photos (the viewport less its padding).
  const viewportRef = gestures.viewportRef;
  useLayoutEffect(() => {
    if (!open) return undefined;
    function measure() {
      const viewport = viewportRef.current;
      const width = (viewport?.clientWidth || window.innerWidth) - SLIDE_PADDING_PX * 2;
      const height = (viewport?.clientHeight || window.innerHeight) - SLIDE_PADDING_PX * 2;
      setBox((current) => (current && current.width === width && current.height === height ? current : { width, height }));
    }
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("orientationchange", measure);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("orientationchange", measure);
    };
  }, [viewportRef, open, hasMultiple]);

  // The photos either side start loading now, so sliding never waits.
  useEffect(() => {
    if (!open || !hasMultiple) return;
    for (const offset of [1, -1]) {
      const neighbour = items[(activeIndex + offset + items.length) % items.length];
      warm(neighbour?.previewUrl);
      warm(neighbour?.url);
    }
  }, [activeIndex, hasMultiple, items, open]);

  useEffect(() => {
    if (!open) return undefined;
    function handleKeyDown(event) {
      if (event.key === "Escape") {
        requestCloseFromBack();
        return;
      }
      if (event.key === "ArrowLeft") move(-1);
      if (event.key === "ArrowRight") move(1);
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [move, open, requestCloseFromBack]);

  function rememberSize(url, element) {
    const width = element?.naturalWidth || 0;
    const height = element?.naturalHeight || 0;
    if (!width || !height) return;
    setSizes((current) => (current[url] ? current : { ...current, [url]: { width, height } }));
  }

  // The second tap of UrFeed's double tap to like lands here when the first
  // one has already opened the photo: it likes the post instead.
  function handleQuickSecondTap(event) {
    if (!onQuickSecondTap || Date.now() - openedAtRef.current > QUICK_SECOND_TAP_MS) return;
    event.preventDefault();
    event.stopPropagation();
    openedAtRef.current = 0;
    onQuickSecondTap();
    onClose?.();
  }

  if (!open || typeof document === "undefined") return null;
  const stageHandlers = combineHandlers(gestures.stageHandlers, photo.handlers);
  const current = items[activeIndex];
  const dismiss = gestures.dismissProgress;
  const dragging = gestures.isDragging;
  const fade = dragging ? "none" : "opacity 160ms ease-out";

  return createPortal(
    <div
      className={`${closing ? "kt-photo-viewer-exit" : "kt-photo-viewer-enter"} kt-mobile-screen fixed inset-0 z-[1500] flex flex-col overflow-hidden overscroll-none text-white`}
      role="dialog"
      aria-modal="true"
      aria-label={translateUi(copy.aria)}
      data-suppress-app-swipe="true"
      data-gesture-lock="media-gallery-viewer"
      onPointerDownCapture={handleQuickSecondTap}
      // The viewer drives itself with pointer events; the parallel touch
      // events must not reach the Explore tabs or a drawer behind it.
      onTouchStart={(event) => event.stopPropagation()}
      onTouchMove={(event) => event.stopPropagation()}
      onTouchEnd={(event) => event.stopPropagation()}
      // React passes portal events up to whatever opened the viewer (a chat
      // bubble's hold menu, a card's tap): they end here.
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onPointerMove={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
    >
      <div
        className="absolute inset-0 bg-[#000000]"
        style={{ opacity: 1 - Math.max(0, dismiss - 0.35) * 1.5, transition: fade }}
        aria-hidden="true"
      />
      <header
        className="pointer-events-none fixed inset-x-0 top-0 z-30 flex items-center gap-3 px-3 pt-[max(0.75rem,env(safe-area-inset-top))]"
        style={{ opacity: 1 - dismiss, transition: fade }}
      >
        <button
          type="button"
          onClick={requestCloseFromBack}
          onPointerDown={(event) => event.stopPropagation()}
          onPointerUp={(event) => event.stopPropagation()}
          className="pointer-events-auto grid h-11 w-11 flex-none place-items-center rounded-full border border-white/15 bg-black/35 text-white shadow-xl backdrop-blur-md transition hover:bg-black/55"
          aria-label={translateUi(copy.close)}
        >
          <ArrowLeft size={22} />
        </button>
        {hasMultiple || current.label ? (
          <div className="min-w-0 rounded-2xl border border-white/10 bg-black/30 px-3 py-2 shadow-lg backdrop-blur-md">
            {current.label ? <p className="truncate text-xs font-black">{current.label}</p> : null}
            {hasMultiple ? (
              <p className={`text-[11px] font-black tabular-nums ${current.label ? "mt-0.5 text-white/70" : ""}`}>
                {text(copy.counter, { index: activeIndex + 1, total: items.length })}
              </p>
            ) : null}
          </div>
        ) : null}
        <span className="ml-auto" />
        {gestures.scale > 1 ? (
          <div className="flex-none rounded-full border border-white/10 bg-black/30 px-3 py-2 text-[11px] font-bold text-white/80 shadow-lg backdrop-blur-md">
            {text(copy.zoomHint, { pct: Math.round(gestures.scale * 100) })}
          </div>
        ) : null}
        {action ? (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              action.onClick?.(current, activeIndex);
            }}
            onPointerDown={(event) => event.stopPropagation()}
            onPointerUp={(event) => event.stopPropagation()}
            className="pointer-events-auto inline-flex h-11 flex-none items-center gap-1.5 rounded-full border border-white/15 bg-black/35 px-4 text-xs font-black text-white shadow-xl backdrop-blur-md transition hover:bg-black/55"
          >
            {action.icon || null}
            {action.label}
          </button>
        ) : null}
        <button
          type="button"
          onClick={photo.openFromButton}
          onPointerDown={(event) => event.stopPropagation()}
          onPointerUp={(event) => event.stopPropagation()}
          className={`pointer-events-auto ${photo.hasActions === false ? "hidden" : "grid"} h-11 w-11 flex-none place-items-center rounded-full border border-white/15 bg-black/35 text-white shadow-xl backdrop-blur-md transition hover:bg-black/55`}
          aria-label={i18nText("messageActions.moreOptions")}
        >
          <MoreHorizontal size={22} />
        </button>
      </header>

      <div
        ref={gestures.viewportRef}
        className="relative min-h-0 flex-1 overflow-hidden"
        style={{ touchAction: "none" }}
        {...stageHandlers}
      >
        <div
          className="flex h-full"
          style={{
            // The track follows a sideways finger, then glides to the photo.
            transform: `translate3d(calc(${activeIndex * -100}% + ${gestures.swipeX}px), 0, 0)`,
            transition: dragging ? "none" : "transform 260ms cubic-bezier(0.2, 0.8, 0.2, 1)",
          }}
        >
          {items.map((image, index) => {
            const active = index === activeIndex;
            // Only the photo on screen and its neighbours are drawn: a
            // gallery of camera originals all decoded at once ran phones out
            // of memory.
            const distance = Math.abs(index - activeIndex);
            const near = distance <= 1 || (hasMultiple && distance === items.length - 1);
            const fitted = containedSize(sizes[image.url], box);
            const fullShown = Boolean(fullLoaded[image.url]);
            return (
              <div
                key={`${image.url}-${index}`}
                className="flex h-full w-full shrink-0 items-center justify-center overflow-hidden"
                style={{ padding: SLIDE_PADDING_PX }}
                aria-hidden={!active}
              >
                {near ? (
                  <div
                    ref={active ? gestures.imageRef : undefined}
                    className="relative select-none"
                    style={{
                      width: fitted ? `${fitted.width}px` : "100%",
                      height: fitted ? `${fitted.height}px` : "100%",
                      transform: active
                        ? `translate3d(${gestures.pan.x + gestures.dragOffset.x}px, ${gestures.pan.y + gestures.dragOffset.y}px, 0) scale(${gestures.scale * (1 - dismiss * 0.12)})`
                        : "translate3d(0, 0, 0) scale(1)",
                      transformOrigin: "center",
                      transition: active && dragging ? "none" : "transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1)",
                      willChange: active ? "transform" : undefined,
                      cursor: active && gestures.scale > 1 ? (dragging ? "grabbing" : "grab") : "zoom-in",
                      touchAction: "none",
                      // Not the iPhone's own photo menu: holding opens KunThai's.
                      WebkitTouchCallout: "none",
                    }}
                  >
                    {/* The copy already drawn behind the viewer: shown at once. */}
                    <img
                      src={image.previewUrl}
                      alt={image.label || ""}
                      draggable="false"
                      decoding="sync"
                      onLoad={(event) => rememberSize(image.url, event.currentTarget)}
                      className="pointer-events-none absolute inset-0 h-full w-full select-none object-contain"
                      style={{ WebkitTouchCallout: "none" }}
                    />
                    {image.previewUrl !== image.url ? (
                      <img
                        src={image.url}
                        alt=""
                        aria-hidden="true"
                        draggable="false"
                        decoding="async"
                        onLoad={(event) => {
                          rememberSize(image.url, event.currentTarget);
                          setFullLoaded((loaded) => (loaded[image.url] ? loaded : { ...loaded, [image.url]: true }));
                        }}
                        className="pointer-events-none absolute inset-0 h-full w-full select-none object-contain transition-opacity duration-150"
                        style={{ opacity: fullShown ? 1 : 0, WebkitTouchCallout: "none" }}
                      />
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>

        {hasMultiple ? (
          <>
            <button
              type="button"
              onClick={() => move(-1)}
              onPointerDown={(event) => event.stopPropagation()}
              onPointerUp={(event) => event.stopPropagation()}
              className="absolute left-3 top-1/2 z-20 inline-flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full border border-white/10 bg-black/30 text-white shadow-xl backdrop-blur-md transition hover:bg-black/55"
              style={{ opacity: 1 - dismiss }}
              aria-label={translateUi(copy.previous)}
            >
              <ChevronLeft size={24} />
            </button>
            <button
              type="button"
              onClick={() => move(1)}
              onPointerDown={(event) => event.stopPropagation()}
              onPointerUp={(event) => event.stopPropagation()}
              className="absolute right-3 top-1/2 z-20 inline-flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full border border-white/10 bg-black/30 text-white shadow-xl backdrop-blur-md transition hover:bg-black/55"
              style={{ opacity: 1 - dismiss }}
              aria-label={translateUi(copy.next)}
            >
              <ChevronRight size={24} />
            </button>
          </>
        ) : null}
      </div>

      {hasMultiple ? (
        <div
          className="relative z-20 border-t border-white/10 bg-black/25 p-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] backdrop-blur-md"
          style={{ opacity: 1 - dismiss }}
        >
          <div className="flex justify-center gap-2 overflow-x-auto pb-1">
            {items.map((image, index) => (
              <button
                key={`${image.url}-thumb-${index}`}
                type="button"
                onClick={() => index !== activeIndex && onChange?.(index)}
                className={`h-14 w-14 shrink-0 overflow-hidden rounded-xl border-2 transition ${
                  index === activeIndex ? "border-white shadow-lg" : "border-white/20 opacity-70"
                }`}
                aria-label={text(copy.openImage, { index: index + 1, label: image.label })}
              >
                <img
                  src={canResize(image.url) ? resizedImageUrl(image.url, { width: 160, quality: 70 }) : image.previewUrl}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover"
                />
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {/* The menu and Report sheet are portaled, but their events still bubble
          here through React: keep them from the viewer's gestures. */}
      <div
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
        onPointerMove={(event) => event.stopPropagation()}
        onPointerUp={(event) => event.stopPropagation()}
      >
        {photo.layer}
      </div>
    </div>,
    document.body,
  );
}
