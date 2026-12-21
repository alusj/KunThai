import { useEffect, useRef, useState } from "react";
import { HiOutlineArrowPath, HiOutlinePhoto } from "react-icons/hi2";

import { resizedImageUrl } from "../../../Backend/lib/imageProxy";
import { forgetShownImage } from "../../../Backend/lib/imageMemory";
import { useShownImage } from "../../../Backend/hooks/useShownImage";
import { useI18n } from "../../../i18n";
import MediaGalleryViewer from "../../shared/MediaGalleryViewer";
import { t as i18nText } from "../../../i18n/index";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../i18n/index.js";

// The feed draws the small copy saved beside every photo (640 px wide).
// It used to draw camera originals: a 12-megapixel photo takes about 48 MB
// once decoded, a few of them filled the iPhone's memory, and iOS ended the
// page (the app "reloading" on UrFeed, seen in the reload log as a memory
// warning then webcontent-terminated). The full photo still opens on a tap,
// and a photo with no small copy falls back to its original by itself
// (smallImageCopy.js).
const FEED_PHOTO_WIDTH = 640;

// An Explore photo (UrFeed posts, reposts): the feed's copy, and a tap opens
// it in KunThai's one photo viewer (MediaGalleryViewer), the same viewer as
// UrMall and UrRide photos. It opens on the tap itself, showing the copy the
// feed already drew while the full photo loads over it. It used to wait for
// a possible second tap (double tap to like) and then fly across the screen
// for a third of a second, so it never felt instant.
//
// `interactive` opts out of the viewer entirely (e.g. composer previews) and
// renders the plain thumbnail. Class-name props let each surface keep its own
// framing while sharing one viewer.
// With onDoubleTap (UrFeed's like), a second tap right after the first one
// (which has already opened the photo) closes it again and likes the post.
// The overlay is drawn over the thumbnail (UrFeed's like thumb).
export default function ZoomableImage({
  src,
  alt = "",
  interactive = true,
  eager = false,
  idKey = "zoomable-image",
  wrapperClassName = "max-w-full overflow-hidden px-4 pb-4",
  buttonClassName = "kt-pressable relative block aspect-[4/3] w-full overflow-hidden rounded-[20px] bg-slate-100 text-left",
  imgClassName = "h-full max-h-[520px] w-full max-w-full object-cover",
  allowSave = true,
  onDoubleTap,
  overlay = null,
}) {
  const { t } = useI18n();
  const [viewerOpen, setViewerOpen] = useState(false);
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

  // A different photo in this place starts over. Whether it is drawn yet
  // follows its address (useShownImage): resetting that here, which also
  // ran each time the post was built, hid photos the phone already had.
  useEffect(() => {
    setFailedSrc("");
    setImageRetryKey(0);
    setViewerOpen(false);
  }, [src]);

  function openViewer() {
    if (!interactive || imageStatus === "error") return;
    setViewerOpen(true);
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
            type="button"
            onClick={openViewer}
            disabled={!interactive}
            className={buttonClassName}
            aria-label={t("post.previewImage")}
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

      {viewerOpen ? (
        <MediaGalleryViewer
          activeIndex={0}
          images={[{ url: src, previewUrl: thumbnailImageRef.current?.currentSrc || thumbnailSrc, label: "" }]}
          labels={{ aria: t("post.fullScreenViewer"), close: t("post.backToFeed") }}
          onClose={() => setViewerOpen(false)}
          backKey={`image-preview-${idKey}`}
          context="post"
          allowSave={allowSave}
          onQuickSecondTap={onDoubleTap}
        />
      ) : null}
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
