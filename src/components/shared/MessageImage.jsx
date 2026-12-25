import { useState } from "react";
import { ImageOff, Loader2 } from "lucide-react";

import { resizedImageUrl } from "../../Backend/lib/imageProxy";
import { photoPreviewRatio, photoPreviewUrl } from "../../Backend/lib/photoPreviewModel";
import { useShownImage } from "../../Backend/hooks/useShownImage";
import MediaGalleryViewer from "./MediaGalleryViewer";
import { t as i18nText } from "../../i18n/index";
import { useI18n as useUiLocale } from "../../i18n/index.js";
import "./photo.css";

// A message-attachment image with a premium feel: its tiny copy while it loads, a
// "Sending…" overlay for an in-flight upload, a graceful error state, and
// tap-to-open in KunThai's one photo viewer (MediaGalleryViewer). Shared by UrFeed and UrMall
// messaging. Data-URL previews (optimistic sends) are shown as-is; stored URLs
// are served through the resize proxy at a thumbnail size to save data.
export default function MessageImage({ mediaUrl, alt = "Photo", pending = false, className = "" }) {
  useUiLocale();
  const isData = String(mediaUrl || "").startsWith("data:");
  const thumb = !mediaUrl || isData ? mediaUrl || "" : resizedImageUrl(mediaUrl, { width: 720, quality: 74 });
  const full = isData ? mediaUrl : resizedImageUrl(mediaUrl, { width: 1600, quality: 88 });
  // A photo already shown in this chat is drawn at once when the chat is
  // opened again (no tiny copy, no fade).
  const photo = useShownImage(thumb);
  const loaded = photo.loaded;
  const tiny = photo.settled ? "" : photoPreviewUrl(mediaUrl);
  // The tiny copy knows the photo's shape, so the bubble is the right height
  // from the start.
  const ratio = loaded ? 0 : photoPreviewRatio(mediaUrl);
  const [failed, setFailed] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);

  if (!mediaUrl) return null;

  return (
    <>
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          if (!failed && !pending) setViewerOpen(true);
        }}
        aria-label={i18nText("ui.literals.k395a833785b5")}
        className={`group relative block w-full overflow-hidden rounded-2xl bg-slate-200/70 dark:bg-slate-700/40 ${className}`}
        style={loaded || failed ? undefined : ratio ? { aspectRatio: String(ratio), maxHeight: "18rem" } : { minHeight: "9rem" }}
      >
        {tiny && !failed ? (
          <img src={tiny} alt="" aria-hidden="true" draggable={false} className="kt-photo-tiny" />
        ) : null}

        {failed ? (
          <span className="flex h-36 w-full flex-col items-center justify-center gap-1.5 text-slate-400">
            <ImageOff size={22} />
            <span className="text-[11px] font-bold">{i18nText("ui.literals.kf2cca83ab2a4")}</span>
          </span>
        ) : (
          <img
            ref={photo.ref}
            src={thumb}
            alt={alt}
            loading="lazy"
            decoding={photo.shownBefore ? "sync" : "async"}
            onLoad={photo.onLoad}
            onError={() => setFailed(true)}
            className={`relative max-h-72 w-full object-cover kt-photo-real ${photo.shownBefore ? "is-instant" : ""} ${loaded ? "is-shown" : ""}`}
          />
        )}

        {pending ? (
          <span className="absolute inset-0 flex items-center justify-center bg-slate-950/35">
            <span className="inline-flex items-center gap-2 rounded-full bg-slate-950/75 px-3 py-1.5 text-xs font-black text-white">
              <Loader2 size={14} className="animate-spin" /> {i18nText("ui.literals.kcf765512cc6d")}
            </span>
          </span>
        ) : null}
      </button>

      {viewerOpen ? (
        <MediaGalleryViewer
          activeIndex={0}
          // The chat's copy is on screen at once; the larger one loads over it.
          images={[{ url: full, previewUrl: thumb, label: "" }]}
          labels={{ aria: alt }}
          onClose={() => setViewerOpen(false)}
          backKey="message-image-viewer"
          context="viewer"
        />
      ) : null}
    </>
  );
}
