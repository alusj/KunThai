import { imageSelection } from "../../../../../Backend/services/media/imageSelection";
import { useState } from "react";
import { Scissors } from "lucide-react";

import ProductFormField from "./ProductFormField";
import ProductFormInput from "./ProductFormInput";
import ProductVideoTrimmer from "./ProductVideoTrimmer";
import { MAX_PRODUCT_VIDEO_MB, MAX_PRODUCT_VIDEO_SECONDS, formatVideoMb } from "./productVideoLimits";
import { showToast } from "../../../../../Backend/services/toastService";
import { useI18n, t } from "../../../../../i18n";
import Photo from "../../../../shared/Photo";

function readVideoDuration(file) {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    const url = URL.createObjectURL(file);

    function finish(duration) {
      URL.revokeObjectURL(url);
      resolve(duration || 0);
    }

    video.preload = "metadata";
    video.onloadedmetadata = () => {
      if (Number.isFinite(video.duration)) {
        finish(video.duration);
        return;
      }

      // Some recorded videos (screen captures, chat exports) report Infinity
      // until the element is seeked far past the end.
      video.ontimeupdate = () => {
        video.ontimeupdate = null;
        finish(Number.isFinite(video.duration) ? video.duration : 0);
      };
      video.currentTime = Number.MAX_SAFE_INTEGER;
    };
    video.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Unable to read video length."));
    };
    video.src = url;
  });
}

const MAX_EXTRA_IMAGES = 6;
// Reading a video's length is normally instant; when it is not, the trimmer
// opens instead of keeping the seller waiting (as on Explore).
const VIDEO_DURATION_PROBE_TIMEOUT_MS = 2500;

function formatClipClock(seconds) {
  const safe = Math.max(0, Number(seconds) || 0);
  const mins = Math.floor(safe / 60);
  return `${mins}:${(safe - mins * 60).toFixed(1).padStart(4, "0")}`;
}

export default function ProductMediaStep({ productForm }) {
  useI18n();
  const { form, errors, updateSection } = productForm;
  const [coverGuideOpen, setCoverGuideOpen] = useState(false);
  const [videoGuideOpen, setVideoGuideOpen] = useState(false);
  const [videoError, setVideoError] = useState("");
  const [videoTrimCandidate, setVideoTrimCandidate] = useState(null);
  const [trimmerOpen, setTrimmerOpen] = useState(false);
  // The full video the attached clip came from, so "Trim" can start again.
  const [videoSource, setVideoSource] = useState(null);
  const [extraImagesNote, setExtraImagesNote] = useState("");
  const extraImages = form.media.extraImageFiles || [];
  // When editing, the photos already in the gallery are kept unless removed,
  // and they count toward the six.
  const existingImageUrls = Array.isArray(form.media.extraImageUrls) ? form.media.extraImageUrls : [];
  const galleryCount = existingImageUrls.length + extraImages.length;
  const extraImagesFull = galleryCount >= MAX_EXTRA_IMAGES;

  return (
    <div className="space-y-5">
      <ProductFormField label={t("urmall.biz.pform.coverImage")} error={errors.coverImage}>
        <div className="mb-3 rounded-xl border border-blue-100 bg-blue-50 p-3">
          <p className="text-sm font-black text-blue-900">{t("urmall.biz.pform.coverTip")}</p>
          <button type="button" onClick={() => setCoverGuideOpen((current) => !current)} className="mt-1 text-sm font-black text-blue-700">
            {coverGuideOpen ? t("urmall.biz.pform.hideDetails") : t("urmall.biz.pform.readMore")}
          </button>
          {coverGuideOpen ? (
            <p className="mt-2 text-sm font-semibold leading-6 text-blue-700">
              {t("urmall.biz.pform.coverGuide")}
            </p>
          ) : null}
        </div>
        <ProductFormInput
          type="file"
          accept="image/*"
          onChange={(event) => {
            const file = event.target.files?.[0] || null;
            updateSection("media", { coverImageFile: file, coverImageName: file?.name || "" });
          }}
        />
        {form.media.coverImageUrl ? (
          <p className="mt-2 text-xs font-bold text-gray-500">
            {t("urmall.biz.pform.currentCover")}
          </p>
        ) : null}
      </ProductFormField>

      <ProductFormField label={t("urmall.biz.pform.extraImages")} error={extraImagesNote}>
        <ProductFormInput
          type="file"
          accept="image/*"
          {...imageSelection(MAX_EXTRA_IMAGES, galleryCount)}
          onClick={(event) => {
            // Stop the picker from even opening once six are chosen.
            if (extraImagesFull) {
              event.preventDefault();
              showToast("Image limit reached", "danger", { title: "UrMall" });
            }
          }}
          onChange={(event) => {
            const incoming = Array.from(event.target.files || []);
            event.target.value = "";
            if (!incoming.length) return;
            const room = Math.max(MAX_EXTRA_IMAGES - galleryCount, 0);
            const accepted = incoming.slice(0, room);
            // Six is a hard stop: extra selections are dropped and the seller is
            // told with a toast, whether they were already full or just went over.
            if (incoming.length > room) {
              setExtraImagesNote(t("urmall.biz.pform.onlyNImages", { max: MAX_EXTRA_IMAGES }));
              showToast("Too many images added", "danger", { title: "UrMall" });
            } else {
              setExtraImagesNote("");
            }
            if (accepted.length) {
              updateSection("media", { extraImageFiles: [...extraImages, ...accepted] });
            }
          }}
        />
        {extraImagesFull ? (
          <p className="mt-2 text-xs font-bold text-emerald-700">
            {t("urmall.biz.pform.extraImagesFull", { max: MAX_EXTRA_IMAGES })}
          </p>
        ) : (
          <p className="mt-2 text-xs font-bold text-gray-500">
            {t("urmall.biz.pform.nOfMSelected", { count: galleryCount, max: MAX_EXTRA_IMAGES })}
          </p>
        )}
        {existingImageUrls.length ? (
          <div className="mt-2 flex flex-wrap gap-2">
            {existingImageUrls.map((url, index) => (
              <span key={url} className="relative h-14 w-14 overflow-hidden rounded-xl border border-gray-200 bg-gray-100">
                <Photo src={url} alt="" className="h-full w-full object-cover" />
                <button
                  type="button"
                  aria-label={t("postCard.remove")}
                  onClick={(event) => {
                    event.preventDefault();
                    setExtraImagesNote("");
                    updateSection("media", { extraImageUrls: existingImageUrls.filter((_, itemIndex) => itemIndex !== index) });
                  }}
                  className="absolute right-0.5 top-0.5 grid h-5 w-5 place-items-center rounded-full bg-white/95 text-xs font-black text-gray-700 shadow"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        ) : null}
        {extraImages.length ? (
          <div className="mt-2 flex flex-wrap gap-2">
            {extraImages.map((file, index) => (
              <span key={`${file.name}-${index}`} className="flex items-center gap-1.5 rounded-full border border-gray-200 bg-white px-2.5 py-1 text-xs font-bold text-gray-700">
                <span className="max-w-32 truncate">{file.name}</span>
                <button
                  type="button"
                  onClick={(event) => {
                    event.preventDefault();
                    setExtraImagesNote("");
                    updateSection("media", { extraImageFiles: extraImages.filter((_, itemIndex) => itemIndex !== index) });
                  }}
                  className="grid h-4 w-4 place-items-center rounded-full bg-gray-100 text-gray-600"
                  aria-label={t("urmall.biz.pform.removeFile", { name: file.name })}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        ) : null}
      </ProductFormField>

      <ProductFormField label={t("urmall.biz.pform.shortVideo")}>
        <div className="mb-3 rounded-xl border border-amber-100 bg-amber-50 p-3">
          <p className="text-sm font-black text-amber-900">{t("urmall.biz.pform.videoTip")}</p>
          <button type="button" onClick={() => setVideoGuideOpen((current) => !current)} className="mt-1 text-sm font-black text-amber-700">
            {videoGuideOpen ? t("urmall.biz.pform.hideDetails") : t("urmall.biz.pform.readMore")}
          </button>
          {videoGuideOpen ? (
            <p className="mt-2 text-sm font-semibold leading-6 text-amber-800">
              {t("urmall.biz.pform.videoGuide")}
            </p>
          ) : null}
        </div>
        <ProductFormInput
          type="file"
          accept="video/*"
          onChange={async (event) => {
            const file = event.target.files?.[0] || null;
            setVideoError("");
            setVideoTrimCandidate(null);
            setTrimmerOpen(false);

            if (!file) {
              setVideoSource(null);
              updateSection("media", { videoFile: null, videoName: "", videoTrimStart: null, videoTrimEnd: null });
              return;
            }

            // Same flow as Explore: a video that is too heavy, too long, or whose
            // length the phone cannot read goes straight to the trimmer. The
            // message and Trim button stay behind in case the trimmer is closed.
            function sendToTrimmer(message) {
              setVideoError(message);
              setVideoTrimCandidate(file);
              setTrimmerOpen(true);
              event.target.value = "";
              updateSection("media", { videoFile: null, videoName: "", videoTrimStart: null, videoTrimEnd: null });
            }

            if (file.size > MAX_PRODUCT_VIDEO_MB * 1024 * 1024) {
              sendToTrimmer(t("urmall.biz.pform.videoTooBig", { mb: formatVideoMb(file.size), max: MAX_PRODUCT_VIDEO_MB }));
              return;
            }

            const duration = await Promise.race([
              readVideoDuration(file).catch(() => Number.NaN),
              new Promise((resolve) => window.setTimeout(() => resolve(Number.NaN), VIDEO_DURATION_PROBE_TIMEOUT_MS)),
            ]);
            if (!Number.isFinite(duration) || duration <= 0) {
              sendToTrimmer(t("urmall.biz.pform.videoCheckFail", { max: MAX_PRODUCT_VIDEO_SECONDS }));
              return;
            }
            if (duration > MAX_PRODUCT_VIDEO_SECONDS + 0.5) {
              sendToTrimmer(t("urmall.biz.pform.videoTooLong", { sec: Math.round(duration), max: MAX_PRODUCT_VIDEO_SECONDS }));
              return;
            }

            setVideoSource(file);
            updateSection("media", { videoFile: file, videoName: file.name || "", videoTrimStart: null, videoTrimEnd: null });
          }}
        />
        {videoError ? (
          <div className="mt-2 space-y-2">
            <p className="text-xs font-bold text-red-600">{videoError}</p>
            {videoTrimCandidate ? (
              <button
                type="button"
                onClick={() => setTrimmerOpen(true)}
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-gray-900 px-4 text-sm font-black text-white transition hover:bg-gray-800"
              >
                <Scissors size={15} />
                {t("urmall.biz.pform.trim")}
              </button>
            ) : null}
          </div>
        ) : null}
        {!videoError && form.media.videoFile && videoSource ? (
          // An attached clip can be trimmed again, always from the full original.
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setVideoTrimCandidate(videoSource);
                setTrimmerOpen(true);
              }}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-gray-900 px-4 text-sm font-black text-white transition hover:bg-gray-800"
            >
              <Scissors size={15} />
              {t("urmall.biz.pform.trim")}
            </button>
            {form.media.videoTrimEnd != null ? (
              <span className="text-xs font-black text-emerald-700">
                {formatClipClock(form.media.videoTrimStart)} → {formatClipClock(form.media.videoTrimEnd)}
              </span>
            ) : null}
            {/* The clip as it will be uploaded: its real length and size. */}
            <span className="text-xs font-black text-emerald-700">
              {form.media.videoTrimEnd == null && form.media.videoClipSeconds ? `${formatClipClock(form.media.videoClipSeconds)} · ` : ""}
              {formatVideoMb(form.media.videoFile.size)} MB
            </span>
          </div>
        ) : null}
      </ProductFormField>

      {trimmerOpen && videoTrimCandidate ? (
        <ProductVideoTrimmer
          file={videoTrimCandidate}
          onCancel={() => setTrimmerOpen(false)}
          onComplete={(trimmedFile, { strategy, trimStart, trimEnd, durationSeconds } = {}) => {
            const source = videoTrimCandidate;
            setTrimmerOpen(false);
            setVideoTrimCandidate(null);
            setVideoError("");
            setVideoSource(source);
            // Instant trim ("range"): the original is kept and only the chosen
            // window plays. A re-encoded clip is the whole file.
            const instant = strategy === "range";
            updateSection("media", {
              videoFile: trimmedFile,
              videoName: trimmedFile.name,
              videoClipSeconds: strategy === "phone" ? durationSeconds || 0 : 0,
              // A re-recorded clip can run a little over what was chosen:
              // only the chosen length of it is the clip.
              // ("phone": the phone already cut it exactly, so it is the whole file.)
              videoTrimStart: instant ? trimStart : durationSeconds && strategy !== "phone" ? 0 : null,
              videoTrimEnd: instant ? trimEnd : strategy !== "phone" ? durationSeconds || null : null,
            });
          }}
        />
      ) : null}

      <div className="rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm font-medium text-gray-600 [overflow-wrap:anywhere]">
        <p className="break-all">{t("urmall.biz.pform.coverSummary", { value: form.media.coverImageName || t("urmall.biz.pform.notSelected") })}</p>
        <p className="mt-1">
          {t("urmall.biz.pform.extraSummary", { count: form.media.extraImageFiles.length || form.media.extraImageUrls?.length || 0 })}
        </p>
        <p className="mt-1 break-all">{t("urmall.biz.pform.videoSummary", { value: form.media.videoName || t("urmall.biz.pform.notSelected") })}</p>
      </div>
    </div>
  );
}
