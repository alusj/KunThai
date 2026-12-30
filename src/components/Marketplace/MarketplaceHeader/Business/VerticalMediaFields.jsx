import { imageSelection } from "../../../../Backend/services/media/imageSelection";
import { AlertTriangle, CheckCircle2, Film, ImagePlus, X } from "lucide-react";
import { useState } from "react";

import {
  formatFileSize,
  MAX_EXTRA_IMAGE_COUNT,
  MAX_VERTICAL_VIDEO_BYTES,
  MAX_VERTICAL_VIDEO_SECONDS,
  REQUIRED_EXTRA_IMAGE_COUNT,
  validateVerticalVideo,
} from "../../../../Backend/services/marketplace/verticalMediaValidation";
import { verticalMediaUploads } from "../../../../Backend/services/marketplace/marketplaceVerticalService";
import { useEarlyUploads } from "../../../../Backend/hooks/useEarlyUploads";
import VideoTrimmerScreen from "../../../shared/VideoTrimmerScreen";
import { canCompressVideosNatively } from "../../../../Backend/services/media/nativeVideoCompression";
import { useI18n, t } from "../../../../i18n";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../../i18n/index.js";
import { inlineErrorMessage } from "../../../../Backend/services/friendlyErrorService";

const MAX_VERTICAL_VIDEO_MB = Math.round(MAX_VERTICAL_VIDEO_BYTES / (1024 * 1024));

const NOUN_KEYS = { meal: "nounMeal", hotel: "nounHotel", property: "nounProperty", listing: "nounListing" };

export default function VerticalMediaFields({ media, setMedia, accent = "emerald", noun = "listing" }) {
  useI18n();
  const nounLabel = t(`urmall.biz.vert.${NOUN_KEYS[noun] || "nounListing"}`);
  const [caution, setCaution] = useState("");
  const [trimmerFile, setTrimmerFile] = useState(null);
  const accentClass = accent === "orange" ? "border-orange-200 bg-orange-50" : accent === "blue" ? "border-blue-200 bg-blue-50" : "border-violet-200 bg-violet-50";
  const extraImages = Array.from(media.extraImageFiles || []);
  // Properties store the cover first. Meals keep it in a separate field.
  const savedCount = media.id ? (media.image_urls || []).slice(noun === "property" ? 1 : 0).filter(Boolean).length : 0;
  const galleryCount = savedCount + extraImages.length;
  const extrasFull = galleryCount >= MAX_EXTRA_IMAGE_COUNT;
  // Sent while the rest is filled in, so Add has little left to wait for.
  useEarlyUploads(verticalMediaUploads(noun, media));

  async function chooseVideo(file) {
    if (!file) return;
    // Oversized clips open the trimmer straight away (no need to read duration).
    if (file.size >= MAX_VERTICAL_VIDEO_BYTES) {
      setCaution("");
      setTrimmerFile(file);
      return;
    }
    try {
      const { duration } = await validateVerticalVideo(file);
      setCaution("");
      setMedia((current) => ({ ...current, videoFile: file, videoDuration: duration, videoTrimStart: null, videoTrimEnd: null }));
    } catch (error) {
      // A too-long (or too-large) clip is trimmable rather than rejected: open the
      // free-form trimmer so the seller can crop the segment they want to keep.
      if (error.code === "VIDEO_TOO_LONG" || error.code === "VIDEO_TOO_LARGE") {
        setCaution("");
        setTrimmerFile(file);
        return;
      }
      setMedia((current) => ({ ...current, videoFile: null, videoDuration: 0, videoTrimStart: null, videoTrimEnd: null }));
      setCaution(inlineErrorMessage(error));
    }
  }

  // Instant trim ("range"), as on Explore: the original is kept and only the
  // chosen window plays. A re-encoded clip is the whole file.
  function handleTrimComplete(trimmedFile, meta = {}) {
    setTrimmerFile(null);
    setCaution("");
    const instant = meta.strategy === "range";
    setMedia((current) => ({
      ...current,
      videoFile: trimmedFile,
      videoDuration: meta.durationSeconds || 0,
      // A re-recorded clip can run a little over what was chosen: only the
      // chosen length of it is the clip.
      // ("phone": the phone already cut it exactly, so it is the whole file.)
      videoTrimStart: instant ? meta.trimStart : meta.durationSeconds && meta.strategy !== "phone" ? 0 : null,
      videoTrimEnd: instant ? meta.trimEnd : meta.strategy !== "phone" ? meta.durationSeconds || null : null,
    }));
  }

  function addExtraImages(files) {
    const incoming = Array.from(files || []);
    if (!incoming.length) return;
    setMedia((current) => {
      const existing = Array.from(current.extraImageFiles || []);
      const room = MAX_EXTRA_IMAGE_COUNT - savedCount - existing.length;
      const accepted = incoming.slice(0, Math.max(room, 0));
      const combined = [...existing, ...accepted];
      // Extra images are optional now, so the only caution is the upper limit.
      if (incoming.length > room) {
        setCaution(t("urmall.biz.vert.onlyExtraImages", { max: MAX_EXTRA_IMAGE_COUNT, noun: nounLabel }));
      } else {
        setCaution("");
      }
      return { ...current, extraImageFiles: combined };
    });
  }

  function removeExtraImage(index) {
    setMedia((current) => ({
      ...current,
      extraImageFiles: Array.from(current.extraImageFiles || []).filter((_, itemIndex) => itemIndex !== index),
    }));
  }

  return (
    <>
      <div className={`grid gap-3 rounded-2xl border p-4 sm:col-span-2 sm:grid-cols-3 ${accentClass}`}>
        <MediaInput label={t("urmall.biz.vert.coverImageOne")} detail={media.coverImageFile?.name || (media.image_url || media.image_urls?.length ? t("urmall.biz.vert.currentCoverKept") : t("urmall.biz.vert.required"))} icon={ImagePlus} accept="image/*" onFiles={(files) => setMedia((current) => ({ ...current, coverImageFile: files[0] || null }))} />
        <MediaInput
          label={t("urmall.biz.vert.extraImagesRange", { min: REQUIRED_EXTRA_IMAGE_COUNT, max: MAX_EXTRA_IMAGE_COUNT })}
          detail={extrasFull ? t("urmall.biz.vert.allImagesAdded", { max: MAX_EXTRA_IMAGE_COUNT }) : extraImages.length ? t("urmall.biz.vert.mediaNOfMSelected", { count: galleryCount, max: MAX_EXTRA_IMAGE_COUNT }) : media.image_urls?.length ? t("urmall.biz.vert.currentGalleryKept") : t("urmall.biz.vert.fiveOrSix", { max: MAX_EXTRA_IMAGE_COUNT })}
          icon={extrasFull ? CheckCircle2 : ImagePlus}
          accept="image/*"
          selection={imageSelection(MAX_EXTRA_IMAGE_COUNT, galleryCount)}
          disabled={extrasFull}
          onFiles={addExtraImages}
        />
        <MediaInput label={t("urmall.biz.vert.videoOne")} detail={media.videoFile ? t("urmall.biz.vert.videoDetail", { size: formatFileSize(media.videoFile.size), sec: Math.ceil(media.videoDuration) }) : media.video_url ? t("urmall.biz.vert.currentVideoKept") : t("urmall.biz.vert.videoLimit")} icon={Film} accept="video/*" onFiles={(files) => chooseVideo(files[0])} />
        {extraImages.length ? (
          <div className="flex flex-wrap gap-2 sm:col-span-3">
            {extraImages.map((file, index) => (
              <span key={`${file.name}-${index}`} className="flex items-center gap-1.5 rounded-full border border-white/80 bg-white px-2.5 py-1 text-[11px] font-black text-gray-700 shadow-sm">
                <span className="max-w-28 truncate">{file.name}</span>
                <button type="button" onClick={() => removeExtraImage(index)} className="grid h-4 w-4 place-items-center rounded-full bg-gray-100 text-gray-600" aria-label={t("urmall.biz.pform.removeFile", { name: file.name })}>
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
        ) : null}
      </div>

      {caution ? (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950 shadow-sm sm:col-span-2" role="alert">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-amber-200"><AlertTriangle size={20} /></span>
            <div className="min-w-0 flex-1"><p className="text-sm font-black">{t("urmall.biz.vert.mediaCaution")}</p><p className="mt-1 text-sm font-semibold leading-5">{caution}</p></div>
            <button type="button" onClick={() => setCaution("")} className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/80" aria-label={t("urmall.biz.vert.closeCaution")}><X size={16} /></button>
          </div>
        </div>
      ) : null}

      {trimmerFile ? (
        <VideoTrimmerScreen
          file={trimmerFile}
          onCancel={() => setTrimmerFile(null)}
          onComplete={handleTrimComplete}
          maxSeconds={MAX_VERTICAL_VIDEO_SECONDS}
          maxMb={MAX_VERTICAL_VIDEO_MB}
          eyebrow={t("urmall.biz.pform.trimVideo")}
          instantRange
          mediaProfile="product"
          // In the app the phone cuts and shrinks the chosen part as the
          // listing uploads, whatever the original weighs. Re-recording it
          // here instead (what a video over the limit used to get) ran long
          // on the iPhone: a 10-second choice came out 13 seconds and the
          // listing was then refused.
          instantRangeAnySize={canCompressVideosNatively()}
        />
      ) : null}
    </>
  );
}

function MediaInput({ accept, detail, disabled = false, icon: Icon, label, selection, onFiles }) {
  useUiLocale();
  return (
    <label className={`rounded-xl border border-white/80 bg-white p-3 shadow-sm ${disabled ? "cursor-not-allowed opacity-75" : "cursor-pointer"}`}>
      <span className="flex items-center gap-2 text-xs font-black text-gray-800"><Icon size={17} /> {translateUi(label)}</span>
      <span className="mt-2 block truncate text-xs font-semibold text-gray-500">{translateUi(detail)}</span>
      <input
        type="file"
        accept={accept}
        disabled={disabled}
        {...selection}
        // Not on the page at all (the label still opens it): a hidden-but-
        // focusable picker made Android scroll the sheet to it, pushing the
        // sheet's header and its Add button out of view.
        className="hidden"
        onChange={(event) => {
          // A copy, taken before the picker is cleared: the picker's own
          // list empties when it is cleared, and the cover image was read
          // from it afterwards, so no cover was ever picked up.
          const files = Array.from(event.target.files || []);
          event.target.value = "";
          onFiles(files);
        }}
      />
    </label>
  );
}
