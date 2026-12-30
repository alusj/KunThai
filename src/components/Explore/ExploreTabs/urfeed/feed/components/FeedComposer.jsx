import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { inlineErrorMessage, isConnectionFailure, sanitizeUserMessage, shortErrorToast } from "../../../../../../Backend/services/friendlyErrorService";
import { keepPostForResume, releaseKeptPost, sendKeptPostLater } from "../../../../../../Backend/services/explore/postOutbox";
import { newClientPostId } from "../../../../../../Backend/services/explore/postOutboxCore";
import { createPortal } from "react-dom";
import {
  HiOutlineAdjustmentsHorizontal,
  HiOutlineArrowsUpDown,
  HiOutlineAtSymbol,
  HiOutlineExclamationTriangle,
  HiOutlineHashtag,
  HiOutlineMapPin,
  HiOutlineMinus,
  HiOutlinePaperAirplane,
  HiOutlinePlus,
  HiOutlinePhoto,
  HiOutlineSparkles,
  HiOutlineTag,
  HiOutlineVideoCamera,
  HiOutlineXMark,
} from "react-icons/hi2";

import { useBrowserBack } from "../../../../../../Backend/hooks/useBrowserBack";
import {
  MAX_EXPLORE_VIDEO_BYTES,
  SPACE_IDENTITY_TYPE,
  removeExploreVideoUpload,
  startPostAudio,
  startPostImage,
  startPostVideo,
  uploadExploreVideoForReview,
} from "../../../../../../Backend/services/exploreService";
import { guardGuestAction } from "../../../../../../Backend/services/guestModeService";
import { POSTING_CANCEL_EVENT, publishPostingNotice } from "../../../../../../Backend/services/explore/postingProgressService";
import { searchExplorePeople } from "../../../../../../Backend/services/explore/searchService";
import { readPrivacySettings } from "../../../../../../Backend/services/explore/safetyService";
import { showToast } from "../../../../../../Backend/services/toastService";
import { fetchHashtagSuggestions, normalizeHashtag } from "../../../../../../Backend/services/explore/hashtagService";
import { startPendingVideoReviewJob } from "../../../../../../Backend/services/explore/videoReviewService";
import { fetchExploreTopics } from "../../../../../../Backend/services/explore/topicService";
import Avatar from "../../../../shared/Avatar";
import VideoTrimmerScreen from "../../../../../shared/VideoTrimmerScreen";
import { formatVideoMb } from "../../../../../../Backend/services/media/videoTrimService";
import { canCompressVideosNatively } from "../../../../../../Backend/services/media/nativeVideoCompression";
import { prepareClipForUpload } from "../../../../../../Backend/services/media/clipPreparation";
import { beginHeavyUpload } from "../../../../../../Backend/services/uploadActivity";
import { holdEarlyUploads } from "../../../../../../Backend/services/media/earlyUpload";
import { useEarlyUploads } from "../../../../../../Backend/hooks/useEarlyUploads";
import { optimizeImageFile } from "../../../../../../Backend/services/marketplace/imageOptimization";
import useBodyScrollLock from "../../../../../shared/useBodyScrollLock";
import { getAdvertObjectiveRequirement, hasAdvertCoordinates } from "../../../../shared/advertUtils";
import { normalizeRegionSelection } from "../../../../../../Backend/services/regions/regionModel";
import { normalizeCountrySelection } from "../../../../../../Backend/services/regions/promotionTargeting";
import { upgradeNearbyAdvertDraft } from "../../../../../../Backend/services/explore/advertDraft";
import { haptics } from "../../../../../../Backend/services/feedbackService";
import AdvertComposerFields from "../composer/AdvertComposerFields";
import CompactComposer from "../composer/CompactComposer";
import PostMediaTile from "../composer/PostMediaTile";
import ComposerActions from "../composer/ComposerActions";
import MediaPreview from "../composer/MediaPreview";
import PostingProgress from "../composer/PostingProgress";
import PostCautionDialog from "../../../../shared/PostCautionDialog";
import VoiceCapsuleRecorder from "../composer/VoiceCapsuleRecorder";
import {
  clearDraft,
  extractVideoFramesFromDataUrl,
  fileToDataUrl,
  getVideoDuration,
  MAX_VIDEO_SECONDS,
  parseTags,
  prepareImageReviewDataUrl,
  readDraft,
  writeDraft,
} from "../composer/composerUtils";
import { runPostReviewPipeline } from "../composer/postReviewPipeline";
import { CONTENT_MODERATION_ENABLED } from "../../../../../../config/contentModeration";
import { getCountryCurrencyCode } from "../../../../../../data/globalCountryProfiles";
import { isFeatureAvailable } from "../../../../../../data/globalFeatureAvailability";
import { findExploreTopic } from "../../../../../../data/exploreTopics";
import {
  getMinimumExploreAdvertCredits,
  MINIMUM_EXPLORE_DUAL_MEDIA_VISIBILITY_CREDITS,
  normalizeVisibilityCreditSpend,
} from "../../../../../../Backend/services/visibilityCreditService";
import { t as i18nText } from "../../../../../../i18n/index";
import { checkOwnAccountDeactivated } from "../../../../../../Backend/services/accountLifecycleService";
import ExploreAiButton from "../../../../shared/ExploreAiButton";
import AdvancedPostSheet from "../../../../shared/postControls/AdvancedPostSheet";
import { countActiveControls, normalizePostControls } from "../../../../../../Backend/services/explore/postControls";
import { EXPLORE_COMPOSER_ACTIONS } from "../../../../../../Backend/services/ai/aiActionCatalog";
import { loadExploreTopicsForAi, prepareImageForAi } from "../../../../../../Backend/services/ai/exploreAi";
import { composerMediaKind, mergeHashtagsIntoText } from "../../../../../../Backend/services/ai/exploreAiModels";
import { kaiTextStillUsed, recordKaiInsert } from "../../../../../../Backend/services/ai/kaiLabel";
import { KAI_POST_EVENT } from "../../../../../../Backend/services/ai/kaiPostHandOff";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../../../../i18n/index.js";
import { rememberPostedVideoFile, waitForPostedVideoPlaying } from "../../../../../../Backend/services/explore/postedVideoPlayback";
import { openVoiceMicrophone } from "../../../../../shared/voice/voiceAudioSession";

const LARGE_VIDEO_BACKGROUND_REVIEW_BYTES = 24 * 1024 * 1024;
const LARGE_VIDEO_INITIAL_REVIEW_TIMEOUT_MS = 18_000;
const SUPPORTED_VIDEO_TYPES = ["video/mp4", "video/webm", "video/quicktime", "video/x-m4v"];
// Reading a video's length is normally instant; when it is not, the trimmer
// opens right away instead of keeping the person waiting.
const VIDEO_DURATION_PROBE_TIMEOUT_MS = 2500;
// A video is attached at once; if its length is not known this fast, the
// check finishes in the background (and opens the trimmer if it is too long).
const VIDEO_INSTANT_PROBE_MS = 400;
// Some Android galleries hand over videos without a MIME type.
const VIDEO_FILE_NAME_PATTERN = /\.(mp4|m4v|mov|webm|3gp|3g2|mkv|avi)$/i;
const MAX_EXPLORE_VIDEO_MB = Math.round(MAX_EXPLORE_VIDEO_BYTES / (1024 * 1024));
const MAX_POST_TITLE_LENGTH = 30;
const COMPOSER_SHEET_ANIMATION_MS = 300;
const COMPOSER_AREA_RETURN_KEY = "kuntai.explore.composerAreaReturn";
const COMPOSER_DISPLAY_RETURN_KEY = "kuntai.explore.composerDisplayReturn";
const DEFAULT_ADVERT = {
  setupComplete: false,
  placement: "urfeed",
  objective: "brand_awareness",
  audienceType: "recommended",
  ageRange: "everyone",
  minimumAge: 13,
  maximumAge: 65,
  genderTarget: "all",
  interests: [],
  targetArea: "",
  // "everywhere" = the advertiser's whole country, "regions" = only people in
  // targetRegions, "countries" = several whole countries (100+ credits).
  regionMode: "everywhere",
  targetRegions: [],
  targetCountries: [],
  durationPreset: "14",
  durationDays: 14,
  customStart: "",
  customEnd: "",
  budgetType: "total",
  budgetAmount: "5",
  creditPackage: "small",
  creditSpend: "5",
  currency: getCountryCurrencyCode(),
  type: "offer",
  title: "",
  ctaLabel: "Learn more",
  link: "",
  phone: "",
  whatsapp: "",
  showPhonePublicly: false,
  address: "",
  date: "",
  time: "",
  lat: null,
  lng: null,
  coordinatesLabel: "",
  source: "",
};

function normalizeAdvertDraft(value = {}) {
  const draft = {
    ...DEFAULT_ADVERT,
    ...(value && typeof value === "object" ? value : {}),
  };
  return upgradeNearbyAdvertDraft(draft);
}

function queueComposerAreaReturn(mode) {
  try {
    sessionStorage.setItem(COMPOSER_AREA_RETURN_KEY, mode === "advert" ? "advert" : "post");
  } catch {
    // The saved draft remains available if session storage is unavailable.
  }
}

function consumeComposerAreaReturn() {
  try {
    const mode = sessionStorage.getItem(COMPOSER_AREA_RETURN_KEY);
    sessionStorage.removeItem(COMPOSER_AREA_RETURN_KEY);
    return mode === "advert" || mode === "post" ? mode : "";
  } catch {
    return "";
  }
}

// The composer's size (full-screen vs half-screen sheet) and dock position live
// in component state, so they are lost when Explore unmounts during the Area
// View round-trip for "Locate Me". Persist them alongside the return mode so a
// full-screen composer comes back full-screen instead of collapsing to a sheet.
function queueComposerDisplayReturn(display, dock) {
  try {
    sessionStorage.setItem(
      COMPOSER_DISPLAY_RETURN_KEY,
      JSON.stringify({ display: display === "full" ? "full" : "sheet", dock: dock === "top" ? "top" : "bottom" }),
    );
  } catch {
    // Falls back to the default sheet size if session storage is unavailable.
  }
}

function consumeComposerDisplayReturn() {
  try {
    const raw = sessionStorage.getItem(COMPOSER_DISPLAY_RETURN_KEY);
    sessionStorage.removeItem(COMPOSER_DISPLAY_RETURN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return {
      display: parsed?.display === "full" ? "full" : "sheet",
      dock: parsed?.dock === "top" ? "top" : "bottom",
    };
  } catch {
    return null;
  }
}

function persistComposerLocationReturn(mode, location) {
  const draft = readDraft();
  const lat = Number(location?.lat ?? location?.latitude);
  const lng = Number(location?.lng ?? location?.longitude);
  const address = location?.address || location?.label || location?.name || formatLocationLabel(lat, lng);
  const coordinatesLabel = location?.coordinatesLabel || formatLocationLabel(lat, lng);

  if (mode === "advert") {
    const advert = normalizeAdvertDraft(draft.media_meta?.advert);
    writeDraft({
      ...draft,
      post_type: "advert",
      post_privacy: "public",
      media_meta: {
        ...(draft.media_meta || {}),
        advert: {
          ...advert,
          address: address || advert.address,
          lat: Number.isFinite(lat) ? lat : advert.lat,
          lng: Number.isFinite(lng) ? lng : advert.lng,
          coordinatesLabel,
          source: location?.source || "areaView",
        },
      },
    });
  } else {
    const { advert: _staleAdvert, ...postMediaMeta } = draft.media_meta || {};
    writeDraft({
      ...draft,
      post_type: "post",
      media_meta: {
        ...postMediaMeta,
        location: {
          label: address || "Tagged location",
          address: address || "Tagged location",
          lat: Number.isFinite(lat) ? lat : null,
          lng: Number.isFinite(lng) ? lng : null,
          coordinatesLabel,
          source: location?.source || "areaView",
        },
      },
    });
  }

  queueComposerAreaReturn(mode);
}

const COMPOSER_LOCATION_RESOLVED_EVENT = "kuntai-explore-composer-location-resolved";

// What the gallery offers for each media mode of the composer.
function pickerAcceptFor(mode) {
  if (mode === "video") return "video/*";
  if (mode === "image") return "image/*";
  return "image/*,video/*";
}

function sameComposerSpot(location, lat, lng) {
  return Number(location?.lat) === lat && Number(location?.lng) === lng;
}

// The map hands a pick back at once, sometimes before the street name is
// known. The name is read here afterwards and written into the saved draft
// (and the open composer, via the event) unless the place was changed since.
function fillComposerLocationAddress(mode, location) {
  if (typeof location?.resolveAddress !== "function") return;
  const lat = Number(location.lat ?? location.latitude);
  const lng = Number(location.lng ?? location.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
  Promise.resolve(location.resolveAddress()).then((resolved) => {
    const address = String(resolved?.address || "").trim();
    if (!address || address === location.address) return;
    const draft = readDraft();
    if (mode === "advert") {
      const advert = draft.media_meta?.advert;
      if (!advert || !sameComposerSpot(advert, lat, lng)) return;
      writeDraft({ ...draft, media_meta: { ...draft.media_meta, advert: { ...advert, address } } });
    } else {
      const tagged = draft.media_meta?.location;
      if (!tagged || !sameComposerSpot(tagged, lat, lng)) return;
      writeDraft({ ...draft, media_meta: { ...draft.media_meta, location: { ...tagged, label: address, address } } });
    }
    window.dispatchEvent(new CustomEvent(COMPOSER_LOCATION_RESOLVED_EVENT, { detail: { mode, lat, lng, address } }));
  }).catch(() => {});
}

function cleanAdvertForSubmit(advert = {}) {
  const normalized = normalizeAdvertDraft(advert);
  const hasCoordinates = hasAdvertCoordinates(normalized);
  const creditSpend = normalizeVisibilityCreditSpend(
    normalized.creditSpend || normalized.budgetAmount,
    getMinimumExploreAdvertCredits(normalized.placement),
  );
  return {
    // Placement remains with the creative as a routing hint for offline and
    // pre-migration clients. Targeting, budget, duration, and delivery state
    // live in the dedicated explore_ad_campaigns record.
    placement: ["urfeed", "swip", "both"].includes(normalized.placement) ? normalized.placement : DEFAULT_ADVERT.placement,
    type: String(normalized.type || DEFAULT_ADVERT.type).trim() || DEFAULT_ADVERT.type,
    title: String(normalized.title || "").trim().slice(0, MAX_POST_TITLE_LENGTH),
    ctaLabel: String(normalized.ctaLabel || DEFAULT_ADVERT.ctaLabel).trim() || DEFAULT_ADVERT.ctaLabel,
    link: String(normalized.link || "").trim(),
    phone: String(normalized.phone || "").trim().slice(0, 32),
    whatsapp: String(normalized.whatsapp || "").trim().slice(0, 40),
    showPhonePublicly: Boolean(String(normalized.phone || "").trim()),
    address: String(normalized.address || "").trim(),
    date: String(normalized.date || "").trim(),
    time: String(normalized.time || "").trim(),
    lat: hasCoordinates ? Number(normalized.lat) : null,
    lng: hasCoordinates ? Number(normalized.lng) : null,
    coordinatesLabel: String(normalized.coordinatesLabel || "").trim(),
    source: String(normalized.source || "").trim(),
    creditPackage: String(normalized.creditPackage || "small"),
    creditSpend,
  };
}

function cleanAdvertCampaignForSubmit(advert = {}) {
  const normalized = normalizeAdvertDraft(advert);
  const creditBudget = normalizeVisibilityCreditSpend(
    normalized.creditSpend || normalized.budgetAmount,
    getMinimumExploreAdvertCredits(normalized.placement),
  );
  return {
    placement: ["urfeed", "swip", "both"].includes(normalized.placement) ? normalized.placement : DEFAULT_ADVERT.placement,
    objective: String(normalized.objective || DEFAULT_ADVERT.objective),
    audienceType: String(normalized.audienceType || DEFAULT_ADVERT.audienceType),
    ageRange: String(normalized.ageRange || DEFAULT_ADVERT.ageRange),
    minimumAge: Math.max(13, Number(normalized.minimumAge) || 13),
    maximumAge: Math.max(13, Number(normalized.maximumAge) || 65),
    genderTarget: String(normalized.genderTarget || DEFAULT_ADVERT.genderTarget),
    interests: Array.isArray(normalized.interests) ? normalized.interests.slice(0, 20) : [],
    targetArea: String(normalized.targetArea || "").trim().slice(0, 80),
    regionMode: ["regions", "countries"].includes(normalized.regionMode) ? normalized.regionMode : "everywhere",
    targetRegions: normalized.regionMode === "regions" ? normalizeRegionSelection(normalized.targetRegions) : [],
    targetCountries: normalized.regionMode === "countries" ? normalizeCountrySelection(normalized.targetCountries) : [],
    durationPreset: String(normalized.durationPreset || DEFAULT_ADVERT.durationPreset),
    durationDays: Math.max(1, Math.min(Number(normalized.durationDays) || 14, 365)),
    customStart: String(normalized.customStart || ""),
    customEnd: String(normalized.customEnd || ""),
    budgetType: "total",
    budgetAmount: creditBudget,
    creditPackage: String(normalized.creditPackage || "small"),
    creditSpend: creditBudget,
    creditBudget,
    currency: String(normalized.currency || getCountryCurrencyCode()).toUpperCase().slice(0, 5),
  };
}

function formatLocationLabel(lat, lng) {
  const safeLat = Number(lat);
  const safeLng = Number(lng);
  if (!Number.isFinite(safeLat) || !Number.isFinite(safeLng)) return "";
  return `${safeLat.toFixed(6)}, ${safeLng.toFixed(6)}`;
}

// The upload owns 24-56% of the posting bar and follows the bytes the server
// has confirmed, so the bar never runs ahead of the real upload. A stuck
// request is detected and continued by the uploader itself (see
// mediaService), so a slow but moving upload is never cut off here.
async function uploadVideoWithProgress(file, onProgress, onResume) {
  const endHeavyUpload = beginHeavyUpload();
  let progress = 24;
  try {
    return await uploadExploreVideoForReview(file, (bytesUploaded, bytesTotal) => {
      if (!bytesTotal) return;
      const measuredProgress = 24 + Math.floor((Math.min(bytesUploaded, bytesTotal) / bytesTotal) * 32);
      if (measuredProgress <= progress) return;
      progress = Math.min(56, measuredProgress);
      onProgress?.(progress);
    }, onResume);
  } finally {
    endHeavyUpload();
  }
}

// A raw "Failed to fetch"/"Load failed" is a browser network error (the request
// never completed) - not a moderation or quota result. Show the traveller a
// clear, reassuring message instead of the raw string.
function friendlyPublishError(rawMessage, fallback) {
  const message = String(rawMessage || "").trim();
  const looksLikeNetwork =
    /failed to fetch|load failed|network request failed|networkerror|err_internet|err_network|err_timed_out|timed out|timeout/i.test(message) ||
    (typeof navigator !== "undefined" && navigator.onLine === false);

  if (looksLikeNetwork) {
    return "KunThai couldn't reach the network to finish uploading. Check your connection and try again — your draft is still here.";
  }
  // Never leak a raw runtime/technical error into the composer: sanitize it to
  // plain language (a real human message passes through unchanged).
  return sanitizeUserMessage(message) || fallback;
}

export default function FeedComposer({ profile, creating, onSubmit }) {
  useUiLocale();
  const draft = readDraft();
  const privacySettings = readPrivacySettings();

  const [open, setOpen] = useState(false);
  const [composerMode, setComposerMode] = useState(draft.post_type === "advert" ? "advert" : "post");
  const [postTitle, setPostTitle] = useState(String(draft.media_meta?.title || "").slice(0, MAX_POST_TITLE_LENGTH));
  // Text KAI put into the caption or title (kept with the draft). If enough of
  // it is still there when the post goes out, the post carries the KAI label.
  const [kaiInserts, setKaiInserts] = useState(() => (Array.isArray(draft.kai_inserts) ? draft.kai_inserts : []));
  const [value, setValue] = useState(draft.body || "");
  const kaiLabelled = useMemo(() => kaiTextStillUsed({ body: value, title: postTitle }, kaiInserts), [kaiInserts, postTitle, value]);
  const [feedback, setFeedback] = useState("");
  const [imagePreview, setImagePreview] = useState(draft.image_url || "");
  const [videoPreview, setVideoPreview] = useState(draft.video_url || "");
  const [audioPreview, setAudioPreview] = useState(draft.audio_url || "");
  const [audioDuration, setAudioDuration] = useState(draft.audio_duration_seconds || null);
  const [privacy, setPrivacy] = useState(draft.post_privacy || privacySettings.defaultPostPrivacy || "public");
  const [isRecording, setIsRecording] = useState(false);
  const [recordingPaused, setRecordingPaused] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordingStream, setRecordingStream] = useState(null);
  const [mediaMode, setMediaMode] = useState("image");
  const [attachmentMode, setAttachmentMode] = useState(() => (
    draft.video_url ? "video" : draft.image_url ? "image" : "text"
  ));
  const [mediaMeta, setMediaMeta] = useState(() => {
    if (draft.post_type === "advert") return draft.media_meta || {};
    const { advert: _staleAdvert, ...postMediaMeta } = draft.media_meta || {};
    return postMediaMeta;
  });
  const [advertForm, setAdvertForm] = useState(() => normalizeAdvertDraft(draft.media_meta?.advert));
  const [pendingVideoFile, setPendingVideoFile] = useState(null);
  const [pendingVideoUrl, setPendingVideoUrl] = useState("");
  const [videoDuration, setVideoDuration] = useState(0);
  const [videoTrimStart, setVideoTrimStart] = useState(0);
  const [videoTrimEnd, setVideoTrimEnd] = useState(MAX_VIDEO_SECONDS);
  const [trimmingVideo, setTrimmingVideo] = useState(false);
  const [trimError, setTrimError] = useState("");
  const [videoNotice, setVideoNotice] = useState(null);
  // The video open in the full-screen trimmer (null when it is closed).
  const [trimmerVideoFile, setTrimmerVideoFile] = useState(null);
  const [postingStage, setPostingStage] = useState("");
  const [postingProgress, setPostingProgress] = useState(0);
  const [cautionOpen, setCautionOpen] = useState(false);
  const [tagPickerOpen, setTagPickerOpen] = useState(false);
  const [tagDraft, setTagDraft] = useState("");
  const [hashtagTrigger, setHashtagTrigger] = useState(null);
  const [hashtagSuggestions, setHashtagSuggestions] = useState([]);
  const [hashtagSuggestionsLoading, setHashtagSuggestionsLoading] = useState(false);
  const [mentionPickerOpen, setMentionPickerOpen] = useState(false);
  const [mentionTrigger, setMentionTrigger] = useState(null);
  const [mentionQuery, setMentionQuery] = useState("");
  const [mentionResults, setMentionResults] = useState([]);
  const [mentionLoading, setMentionLoading] = useState(false);
  const [topicPickerOpen, setTopicPickerOpen] = useState(false);
  // Advanced Post Controls: kept with the draft until the post is published;
  // sent with the post itself, so nothing is written before then.
  const [postControls, setPostControls] = useState(() => normalizePostControls(draft.post_controls, { ownerId: profile?.userId || "" }));
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const activeControlCount = countActiveControls(postControls);
  const [topics, setTopics] = useState([]);
  const [topicsLoading, setTopicsLoading] = useState(false);
  const [primaryTopicSlug, setPrimaryTopicSlug] = useState(
    draft.primary_topic_slug || draft.media_meta?.primaryTopic?.slug || "",
  );
  const [composerDock, setComposerDock] = useState("bottom");
  // Sheet height toggle: false keeps the original half-screen (50dvh); true
  // maximises the dockable card to 75dvh via the +/- control.
  const [composerExpanded, setComposerExpanded] = useState(false);
  // "sheet" is the half-screen dockable panel used by the in-feed composer
  // bar; "full" covers the whole screen and is used when a post type is
  // picked from the header create menu.
  const [composerDisplay, setComposerDisplay] = useState("sheet");
  const [composerClosing, setComposerClosing] = useState(false);
  const [composerMotionClass, setComposerMotionClass] = useState("kt-composer-sheet-enter-bottom");

  const fileInputRef = useRef(null);
  // The attached clip's check (screenVideoClip): { status, bytes, seconds }
  // for the post card, and the upload the phone is preparing from it.
  const [videoCheck, setVideoCheck] = useState(null);
  const videoPrepRef = useRef(null);
  const videoPrepIdRef = useRef(0);
  useEffect(() => {
    if (videoPreview) return;
    videoPrepIdRef.current += 1;
    videoPrepRef.current = null;
    setVideoCheck(null);
  }, [videoPreview]);
  // The photo and clip exactly as they will be posted, once they are ready:
  // they go up while the caption is still being written.
  const [readyImageFile, setReadyImageFile] = useState(null);
  const [readyVideoFile, setReadyVideoFile] = useState(null);
  useEarlyUploads([
    [imagePreview ? readyImageFile : null, startPostImage],
    [videoPreview ? readyVideoFile : null, startPostVideo],
    // Not a recording left in an unfinished draft while the composer is shut.
    [open ? audioPreview : null, startPostAudio],
  ]);
  const voicePhotosInputRef = useRef(null);
  const textareaRef = useRef(null);
  const returnedFromAreaRef = useRef(false);
  const textPanelRef = useRef(null);
  const mediaPickerRef = useRef(null);
  const mediaPanelRef = useRef(null);
  const voiceCapsuleRef = useRef(null);
  const composerScrollRef = useRef(null);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const trimRequestRef = useRef(0);
  // One id for the whole posting session, and whether the person cancelled it.
  const postingSessionIdRef = useRef("");
  const postingCancelledRef = useRef(false);
  const recordingTimerRef = useRef(null);
  const discardRecordingRef = useRef(false);
  const trimmedVideoMetaRef = useRef(null);
  const originalVideoFileRef = useRef(null);
  // The full picked video a clip was trimmed from (the clip itself when it was
  // attached untrimmed), so it can be trimmed again.
  const sourceVideoFileRef = useRef(null);
  const originalImageFileRef = useRef(null);
  // The photo being prepared for posting (see handleMediaChange).
  const imagePrepRef = useRef(null);
  const openComposerRef = useRef(null);
  const kaiPostRef = useRef(null);
  const composerCloseTimerRef = useRef(null);
  const composerAfterCloseRef = useRef(null);
  const requestedComposerToolRef = useRef(attachmentMode);

  const isAdvertMode = composerMode === "advert";
  const hasContent = Boolean(postTitle.trim() || value.trim() || imagePreview || audioPreview || videoPreview || pendingVideoFile);
  const hasAdvertContent = Boolean(
    isAdvertMode &&
      (advertForm.title.trim() || value.trim() || advertForm.link.trim() || advertForm.phone.trim() || advertForm.address.trim() || imagePreview || videoPreview || pendingVideoFile),
  );
  const hasVideoAttachment = Boolean(videoPreview || pendingVideoFile || pendingVideoUrl);
  // A voice post takes one photo, never a video.
  const isVoicePost = !isAdvertMode && !hasVideoAttachment && (attachmentMode === "voice" || Boolean(audioPreview));
  const advertCreditSpend = normalizeVisibilityCreditSpend(
    advertForm.creditSpend || advertForm.budgetAmount,
    getMinimumExploreAdvertCredits(advertForm.placement),
  );
  const advertMinimumCredits = getMinimumExploreAdvertCredits(advertForm.placement);
  const advertHasDualMedia = hasVideoAttachment && Boolean(imagePreview);
  const advertMediaBudgetReady = advertCreditSpend >= advertMinimumCredits
    && (advertCreditSpend >= MINIMUM_EXPLORE_DUAL_MEDIA_VISIBILITY_CREDITS
      || (advertForm.placement !== "both" && !advertHasDualMedia));
  const advertPlacementReady = advertForm.placement === "swip"
    ? hasVideoAttachment
    : advertForm.placement === "both"
      ? hasVideoAttachment && Boolean(imagePreview)
      : !hasVideoAttachment || Boolean(imagePreview);
  const advertObjectiveRequirement = getAdvertObjectiveRequirement(advertForm, { hasVideo: hasVideoAttachment });
  const canSubmit = isAdvertMode
    ? Boolean(advertForm.setupComplete && hasAdvertContent && advertPlacementReady && advertMediaBudgetReady && !advertObjectiveRequirement)
    : hasContent;
  const normalizedTagDraft = normalizeHashtag(tagDraft);
  const visibleHashtagSuggestions = hashtagSuggestions
    .filter((item) => !normalizedTagDraft || item.tag.includes(normalizedTagDraft))
    .slice(0, 12);
  const selectedPrimaryTopic = topics.find((topic) => topic.slug === primaryTopicSlug) || findExploreTopic(primaryTopicSlug);

  openComposerRef.current = openComposer;
  kaiPostRef.current = openKaiPost;

  useEffect(() => {
    const returnMode = consumeComposerAreaReturn();
    if (!returnMode) return;
    // Back from the map: show the composer with the place attached, without
    // the keyboard popping up over it.
    returnedFromAreaRef.current = true;
    const displayReturn = consumeComposerDisplayReturn();
    setComposerClosing(false);
    if (displayReturn) {
      setComposerDisplay(displayReturn.display);
      setComposerDock(displayReturn.dock);
    }
    // No slide-in: the composer is simply there again when the map closes.
    setComposerMotionClass("");
    setComposerMode(returnMode);
    setOpen(true);
  }, []);

  useEffect(() => {
    function handleResolved(event) {
      const { mode, lat, lng, address } = event.detail || {};
      if (mode === "advert") {
        setAdvertForm((current) => (sameComposerSpot(current, lat, lng) ? { ...current, address } : current));
      } else {
        setMediaMeta((current) => (current.location && sameComposerSpot(current.location, lat, lng)
          ? { ...current, location: { ...current.location, label: address, address } }
          : current));
      }
    }
    window.addEventListener(COMPOSER_LOCATION_RESOLVED_EVENT, handleResolved);
    return () => window.removeEventListener(COMPOSER_LOCATION_RESOLVED_EVENT, handleResolved);
  }, []);

  // Forget the map return once the composer closes (not on the first render).
  const composerWasOpenRef = useRef(false);
  useEffect(() => {
    if (composerWasOpenRef.current && !open) returnedFromAreaRef.current = false;
    composerWasOpenRef.current = open;
  }, [open]);

  // Posting closes it without Back: its step goes with it.
  useBrowserBack(open, () => closeComposer(), "explore-composer", { transient: true });
  // Only the full-screen composer freezes the page. The half-screen sheet is
  // deliberately a companion panel, not a modal: it docks over the feed while
  // the feed behind it stays readable, scrollable and tappable, and the sheet
  // itself persists through all of that.
  useBodyScrollLock(open && composerDisplay === "full");

  useLayoutEffect(() => {
    if (!open) return undefined;

    const scrollToRequestedTool = () => {
      const requestedTool = requestedComposerToolRef.current || attachmentMode;
      const hasRequestedMediaPreview = Boolean(imagePreview || videoPreview || pendingVideoFile || pendingVideoUrl);
      const scrollTarget = requestedTool === "voice"
        ? voiceCapsuleRef.current
        : requestedTool === "image" || requestedTool === "video"
          ? hasRequestedMediaPreview ? mediaPanelRef.current : mediaPickerRef.current
          : textPanelRef.current;

      if (!scrollComposerNodeIntoView(scrollTarget)) {
        composerScrollRef.current?.scrollTo({ top: 0, left: 0, behavior: "auto" });
      }

      if (!isAdvertMode && requestedTool === "text" && !returnedFromAreaRef.current) {
        textareaRef.current?.focus();
      }
    };

    scrollToRequestedTool();
    const frame = window.requestAnimationFrame(scrollToRequestedTool);
    return () => window.cancelAnimationFrame(frame);
  }, [attachmentMode, composerMode, imagePreview, isAdvertMode, open, pendingVideoFile, pendingVideoUrl, videoPreview]);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent("kuntai-explore-composer-visibility", {
      detail: { open, blocking: false },
    }));

    return () => {
      if (open) {
        window.dispatchEvent(new CustomEvent("kuntai-explore-composer-visibility", {
          detail: { open: false, blocking: false },
        }));
      }
    };
  }, [open]);

  useEffect(() => {
    if (!open || isAdvertMode || topics.length) return;
    let active = true;
    setTopicsLoading(true);
    fetchExploreTopics()
      .then((items) => {
        if (active) setTopics(items);
      })
      .finally(() => {
        if (active) setTopicsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isAdvertMode, open, topics.length]);

  useEffect(() => {
    return () => {
      if (composerCloseTimerRef.current) {
        window.clearTimeout(composerCloseTimerRef.current);
      }

      if (recorderRef.current?.stream) {
        recorderRef.current.stream.getTracks().forEach((track) => track.stop());
      }

      stopRecordingTimer();

      if (pendingVideoUrl) {
        URL.revokeObjectURL(pendingVideoUrl);
      }
    };
  }, [pendingVideoUrl]);

  useEffect(() => {
    return () => {
      if (videoPreview?.startsWith?.("blob:")) {
        URL.revokeObjectURL(videoPreview);
      }
    };
  }, [videoPreview]);

  useEffect(() => {
    const { advert: _staleAdvert, primaryTopic: _stalePrimaryTopic, ...postMediaMeta } = mediaMeta || {};
    const primaryTopic = topics.find((topic) => topic.slug === primaryTopicSlug) || findExploreTopic(primaryTopicSlug);
    writeDraft({
      body: value,
      image_url: imagePreview,
      video_url: videoPreview,
      audio_url: audioPreview,
      audio_duration_seconds: audioDuration,
      post_privacy: isAdvertMode ? "public" : privacy,
      post_type: isAdvertMode ? "advert" : "post",
      post_controls: isAdvertMode ? null : postControls,
      kai_inserts: kaiInserts,
      media_meta: isAdvertMode
        ? { ...mediaMeta, advert: { ...advertForm } }
        : {
            ...postMediaMeta,
            title: postTitle.trim().slice(0, MAX_POST_TITLE_LENGTH),
            ...(primaryTopic ? { primaryTopic: { slug: primaryTopic.slug, name: primaryTopic.name } } : {}),
          },
    });
  }, [advertForm, audioDuration, audioPreview, imagePreview, isAdvertMode, kaiInserts, mediaMeta, postControls, postTitle, primaryTopicSlug, privacy, topics, value, videoPreview]);

  useEffect(() => {
    function handleCreatePost(event) {
      const type = event.detail?.type || "text";
      // The header create menu launches the composer full-screen; the in-feed
      // composer bar keeps the half-screen sheet.
      openComposerRef.current?.(type, { display: "full" });
    }

    window.addEventListener("explore-create-post", handleCreatePost);
    return () => window.removeEventListener("explore-create-post", handleCreatePost);
  }, []);

  // A post KAI wrote in the chat (kaiPostHandOff.js) opens here, filled in.
  useEffect(() => {
    function handleKaiPost(event) {
      const detail = event.detail;
      if (!detail?.post || detail.handled) return;
      detail.handled = true;
      kaiPostRef.current?.(detail.post);
    }

    window.addEventListener(KAI_POST_EVENT, handleKaiPost);
    return () => window.removeEventListener(KAI_POST_EVENT, handleKaiPost);
  }, []);

  useEffect(() => {
    if (!open || isAdvertMode) return undefined;
    let active = true;
    setHashtagSuggestionsLoading(true);
    fetchHashtagSuggestions(profile?.userId || "")
      .then((items) => {
        if (active) setHashtagSuggestions(items);
      })
      .catch(() => {
        if (active) setHashtagSuggestions([]);
      })
      .finally(() => {
        if (active) setHashtagSuggestionsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isAdvertMode, open, profile?.userId]);

  useEffect(() => {
    let active = true;
    const query = mentionQuery.trim().replace(/^@/, "");

    if (!mentionPickerOpen) {
      setMentionResults([]);
      setMentionLoading(false);
      return undefined;
    }

    // An empty query (the user just typed "@") still loads default people so
    // suggestions appear immediately and keep narrowing until a space ends
    // the mention.
    setMentionLoading(true);
    const timeout = window.setTimeout(() => {
      searchExplorePeople(query)
        .then((results) => {
          if (active) setMentionResults(results.filter((item) => item.type === "people"));
        })
        .catch(() => {
          if (active) setMentionResults([]);
        })
        .finally(() => {
          if (active) setMentionLoading(false);
        });
    }, query ? 180 : 0);

    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [mentionPickerOpen, mentionQuery]);

  function startRecordingTimer() {
    window.clearInterval(recordingTimerRef.current);
    recordingTimerRef.current = window.setInterval(() => {
      setRecordingSeconds((current) => current + 1);
    }, 1000);
  }

  function stopRecordingTimer() {
    window.clearInterval(recordingTimerRef.current);
    recordingTimerRef.current = null;
  }

  function clearAudioState() {
    setAudioPreview("");
    setAudioDuration(null);
    setRecordingSeconds(0);
    setMediaMeta((current) => ({
      ...current,
      audioName: "",
      audioType: "",
      audioSize: 0,
    }));
  }

  function pauseVoiceRecording() {
    if (recorderRef.current?.state === "recording") {
      recorderRef.current.pause();
      setRecordingPaused(true);
      stopRecordingTimer();
    }
  }

  function resumeVoiceRecording() {
    if (recorderRef.current?.state === "paused") {
      recorderRef.current.resume();
      setRecordingPaused(false);
      startRecordingTimer();
    }
  }

  function cancelVoiceRecording() {
    discardRecordingRef.current = true;
    stopRecordingTimer();

    if (recorderRef.current?.state === "recording" || recorderRef.current?.state === "paused") {
      haptics.recordStop("explore");
      recorderRef.current.stop();
    }

    recorderRef.current?.stream?.getTracks?.().forEach((track) => track.stop());
    recorderRef.current = null;
    chunksRef.current = [];

    setRecordingStream(null);
    setIsRecording(false);
    setRecordingPaused(false);
    clearAudioState();
    setFeedback("");
  }

  function showComposer(mode = composerMode) {
    if (composerCloseTimerRef.current) {
      window.clearTimeout(composerCloseTimerRef.current);
      composerCloseTimerRef.current = null;
    }
    composerAfterCloseRef.current = null;
    setComposerClosing(false);
    setComposerMotionClass(`kt-composer-sheet-enter-${composerDock}`);
    if (mode) setComposerMode(mode);
    setOpen(true);
  }

  function closeComposer({ afterClose } = {}) {
    if (!open) {
      afterClose?.();
      return;
    }

    if (composerCloseTimerRef.current) {
      window.clearTimeout(composerCloseTimerRef.current);
    }

    composerAfterCloseRef.current = afterClose || null;
    setComposerClosing(true);
    setComposerMotionClass(`kt-composer-sheet-exit-${composerDock}`);
    composerCloseTimerRef.current = window.setTimeout(() => {
      setOpen(false);
      setComposerClosing(false);
      // Reopen at the original half height rather than a lingering 75dvh.
      setComposerExpanded(false);
      composerCloseTimerRef.current = null;
      const callback = composerAfterCloseRef.current;
      composerAfterCloseRef.current = null;
      callback?.();
    }, COMPOSER_SHEET_ANIMATION_MS);
  }

  function moveComposerDock() {
    const nextDock = composerDock === "bottom" ? "top" : "bottom";
    setComposerClosing(false);
    setComposerDock(nextDock);
    setComposerMotionClass(nextDock === "top" ? "kt-composer-sheet-move-up" : "kt-composer-sheet-move-down");
  }

  function scrollComposerNodeIntoView(node) {
    const scroller = composerScrollRef.current;
    if (!node || !scroller) return false;

    const scrollerRect = scroller.getBoundingClientRect();
    const nodeRect = node.getBoundingClientRect();
    const nextTop = scroller.scrollTop + nodeRect.top - scrollerRect.top - 8;
    scroller.scrollTo({ top: Math.max(0, nextTop), left: 0, behavior: "auto" });
    return true;
  }

  function resetComposerToolPanels() {
    setTagPickerOpen(false);
    setMentionPickerOpen(false);
    setTopicPickerOpen(false);
    setHashtagTrigger(null);
    setMentionTrigger(null);
  }

  function suppressScreenshotPrompt(durationMs = 3_500) {
    window.dispatchEvent(new CustomEvent("kuntai-suppress-screenshot-prompt", {
      detail: { durationMs },
    }));
  }

  function openComposer(type = "text", options = {}) {
    if (guardGuestAction("create", "post")) return;

    if (type === "advert" && !isFeatureAvailable("adverts", profile?.countryCode || profile?.country || {})) {
      showToast("Ads not available here", "info", {
        title: i18nText("ui.literals.k6e9c5f193c1f"),
      });
      return;
    }

    setComposerDisplay(options.display === "full" ? "full" : "sheet");
    requestedComposerToolRef.current = type === "advert" ? "advert" : type;
    setComposerMode(type === "advert" ? "advert" : "post");
    showComposer(type === "advert" ? "advert" : "post");
    setFeedback("");

    if (type === "advert") {
      resetComposerToolPanels();
      setAdvertForm((current) => ({
        ...current,
        currency: getCountryCurrencyCode(profile?.countryCode || profile?.country),
      }));
      setFeedback("");
      return;
    }

    if (type === "text") {
      setAttachmentMode("text");
      resetComposerToolPanels();
      window.setTimeout(() => textareaRef.current?.focus(), 120);
      return;
    }

    if (type === "image" || type === "video") {
      resetComposerToolPanels();
      setAttachmentMode(type);
      setMediaMode(type);
      // Once the composer is on screen (its gallery input with it).
      setTimeout(() => openMediaPicker(type), 180);
      return;
    }

    if (type === "voice") {
      if (hasVideoAttachment) {
        setFeedback(i18nText("ui.literals.k1dc42531e8f5"));
        return;
      }
      resetComposerToolPanels();
      setAttachmentMode("voice");
    }
  }

  async function processVideoFile(file) {
    setAttachmentMode("video");
    if (!isAdvertMode) {
      originalImageFileRef.current = null;
      imagePrepRef.current = null;
    }
    trimRequestRef.current += 1;
    trimmedVideoMetaRef.current = null;
    cancelVoiceRecording();

    const looksLikeVideo = file.type.startsWith("video/") || (!file.type && VIDEO_FILE_NAME_PATTERN.test(file.name || ""));
    if (!looksLikeVideo) {
      throw new Error("This video format is not supported. Please use MP4, MOV, or WebM.");
    }

    // Same flow as UrMall products: anything Explore cannot publish as-is — too
    // heavy, too long, or a format other than MP4/MOV/WebM — goes straight to
    // the shared full-screen trimmer, which re-encodes just the chosen part.
    // What gets uploaded is that trimmed file, never the full camera video.
    // In the app the phone itself cuts, converts and shrinks the clip, so
    // every pick goes straight to the post card (below).
    const phonePrepares = canCompressVideosNatively();
    if (!phonePrepares && (file.size > MAX_EXPLORE_VIDEO_BYTES || !SUPPORTED_VIDEO_TYPES.includes(file.type))) {
      openVideoTrimmer(file);
      return;
    }

    // A length the phone cannot read (or that never arrives) also goes to the
    // trimmer, which handles unknown lengths and explains an undecodable file.
    const durationPromise = Promise.race([
      getVideoDuration(file).catch(() => Number.NaN),
      new Promise((resolve) => window.setTimeout(() => resolve(Number.NaN), VIDEO_DURATION_PROBE_TIMEOUT_MS)),
    ]);
    const quickDuration = await Promise.race([
      durationPromise,
      new Promise((resolve) => window.setTimeout(() => resolve(undefined), VIDEO_INSTANT_PROBE_MS)),
    ]);
    const fitsClip = (seconds) => Number.isFinite(seconds) && seconds > 0 && seconds <= MAX_VIDEO_SECONDS + 0.5;
    // One pick, then the post card: a longer video is attached with its
    // first seconds chosen, and "Trim" on it picks another part. Only a
    // video whose length cannot be read outside the app still opens the
    // trimmer, which explains a file that cannot be played.
    const attachPicked = (seconds) => {
      sourceVideoFileRef.current = file;
      if (fitsClip(seconds)) {
        acceptVideoClip(file, seconds);
        return;
      }
      const known = Number.isFinite(seconds) && seconds > 0;
      if (!known && !phonePrepares) {
        openVideoTrimmer(file);
        return;
      }
      acceptVideoClip(file, MAX_VIDEO_SECONDS, {
        trimStart: 0,
        trimEnd: MAX_VIDEO_SECONDS,
        sourceDurationSeconds: known ? seconds : MAX_VIDEO_SECONDS,
      });
    };

    if (quickDuration !== undefined) {
      attachPicked(quickDuration);
      return;
    }

    // Slow to read: show the video now and finish the check behind it.
    sourceVideoFileRef.current = file;
    acceptVideoClip(file, MAX_VIDEO_SECONDS, null, { provisional: true });
    const request = trimRequestRef.current;
    durationPromise.then((duration) => {
      if (trimRequestRef.current !== request || originalVideoFileRef.current !== file) return;
      attachPicked(duration);
    });
  }

  // Every attached clip is checked at once, so its real length and size show
  // on the post card before "Post" is pressed. In the app the phone prepares
  // the upload now (cut to the chosen part, shrunk, faststart) and posting
  // uses that file; elsewhere the picked file is what gets uploaded.
  function screenVideoClip(file, clipStart, clipEnd) {
    const id = videoPrepIdRef.current + 1;
    videoPrepIdRef.current = id;
    const seconds = Math.max(0.5, clipEnd - clipStart);
    setReadyVideoFile(null);
    if (!canCompressVideosNatively()) {
      videoPrepRef.current = null;
      if (file.size <= MAX_EXPLORE_VIDEO_BYTES) setReadyVideoFile(file);
      setVideoCheck({ status: file.size > MAX_EXPLORE_VIDEO_BYTES ? "too-large" : "ready", bytes: file.size, seconds });
      return;
    }
    setVideoCheck({ status: "checking", bytes: 0, seconds });
    const prep = { id, file, start: clipStart, end: clipEnd, onProgress: null, promise: null };
    prep.promise = prepareClipForUpload(file, {
      trimStart: clipStart,
      trimEnd: clipEnd,
      maxBytes: MAX_EXPLORE_VIDEO_BYTES,
      profile: "post",
      onProgress: (fraction) => {
        prep.onProgress?.(fraction);
        // Shown on the clip's tile as it is cut, as UrMall's trimmer does.
        if (videoPrepIdRef.current !== id) return;
        const progress = Math.max(0, Math.min(1, Number(fraction) || 0));
        setVideoCheck((current) => (
          current?.status === "checking" && Math.abs((current.progress || 0) - progress) >= 0.02 ? { ...current, progress } : current
        ));
      },
    });
    videoPrepRef.current = prep;
    prep.promise.then((prepared) => {
      if (videoPrepIdRef.current !== id) return;
      const uploadBytes = prepared.file?.size || 0;
      const tooLarge = uploadBytes > MAX_EXPLORE_VIDEO_BYTES;
      // What the phone made, when that is what was over the limit.
      const bytes = tooLarge && prepared.outputBytes ? prepared.outputBytes : uploadBytes;
      setVideoCheck({
        status: tooLarge ? "too-large" : "ready",
        bytes,
        seconds: prepared.compressed && prepared.durationSeconds ? prepared.durationSeconds : seconds,
      });
      if (!tooLarge) {
        setReadyVideoFile(prepared.compressed ? prepared.file : file);
        return;
      }
      const reason = String(prepared.error || "").slice(0, 140);
      setFeedback(prepared.outputBytes
        ? i18nText("videoScreening.tooLarge", { size: formatVideoMb(bytes), limit: MAX_EXPLORE_VIDEO_MB })
        : `${i18nText("videoScreening.notPrepared", { size: formatVideoMb(bytes) })}${reason ? ` (${reason})` : ""}`);
    });
  }

  // Opens the freeform trimmer for a picked video. The picked file is kept as
  // the trim source, so "Trim" on the attached clip can always start again from
  // the full original.
  function openVideoTrimmer(file) {
    if (!file) return;
    sourceVideoFileRef.current = file;
    showComposer();
    setTrimmerVideoFile(file);
  }

  // The clip already fits Explore's length and size limits (either as picked or
  // straight out of the trimmer), so it is attached exactly as it is.
  // `range` (instant trim): the file is the full original and only
  // trimStart..trimEnd of it is the clip; players show just that part.
  function acceptVideoClip(file, duration, range = null, { provisional = false } = {}) {
    // Never leave a trimmer mounted behind an attached clip.
    setTrimmerVideoFile(null);
    if (pendingVideoUrl) URL.revokeObjectURL(pendingVideoUrl);
    if (videoPreview?.startsWith?.("blob:")) URL.revokeObjectURL(videoPreview);

    const clipSeconds = Math.max(0.5, Number(duration) || MAX_VIDEO_SECONDS);
    const clipStart = range ? Math.max(0, Number(range.trimStart) || 0) : 0;
    const clipEnd = range ? Math.max(clipStart + 0.5, Number(range.trimEnd) || clipStart + clipSeconds) : clipSeconds;
    const sourceSeconds = range ? Math.max(clipEnd, Number(range.sourceDurationSeconds) || clipEnd) : clipSeconds;
    const nextVideoMeta = {
      ...mediaMeta,
      videoName: file.name || "swip-video.mp4",
      videoType: file.type || "video/mp4",
      videoSize: file.size || 0,
      videoDuration: clipSeconds,
      videoTrimStart: clipStart,
      videoTrimEnd: clipEnd,
      sourceVideoTrimStart: clipStart,
      sourceVideoTrimEnd: clipEnd,
      ...(!isAdvertMode ? { imageName: "", imageType: "", imageSize: 0 } : {}),
      audioName: "",
      audioType: "",
      audioSize: 0,
    };

    originalVideoFileRef.current = file;
    trimmedVideoMetaRef.current = nextVideoMeta;
    setMediaMeta(nextVideoMeta);
    setPendingVideoFile(null);
    setPendingVideoUrl("");
    setVideoDuration(sourceSeconds);
    setVideoTrimStart(clipStart);
    setVideoTrimEnd(clipEnd);
    setVideoPreview(URL.createObjectURL(file));
    if (!isAdvertMode) setImagePreview("");
    clearAudioState();
    showComposer();
    setTrimError("");
    setFeedback(i18nText("ui.literals.kd59c47ab5c49", { value0: clipSeconds.toFixed(1) }));
    // Not while the length is still being read: the clip is attached again.
    if (provisional) {
      videoPrepIdRef.current += 1;
      videoPrepRef.current = null;
      setReadyVideoFile(null);
      setVideoCheck({ status: "checking", bytes: 0, seconds: 0 });
    } else {
      screenVideoClip(file, clipStart, clipEnd);
    }
  }

  // The post's photo (a voice post's first photo): shows at once from the
  // picked file while the review copy and upload size are made behind it.
  function attachCoverImage(file) {
    // A voice post stays a voice post when a photo is added.
    setAttachmentMode((mode) => (mode === "voice" && !isAdvertMode ? mode : "image"));
    // The photo shows at once from the picked file; the review copy and
    // the display-sized upload (KunThai never shows it larger, and posting
    // finishes far sooner on a slow connection) are made behind it.
    // Posting waits for them (imagePrepRef).
    const blobUrl = URL.createObjectURL(file);
    const prep = (async () => {
      const nextPreview = await prepareImageReviewDataUrl(file);
      if (!nextPreview) throw new Error("Unable to prepare this image. Please choose it again.");
      const uploadFile = await optimizeImageFile(file, "post");
      return { blobUrl, nextPreview, uploadFile };
    })();
    imagePrepRef.current = prep;
    setReadyImageFile(null);
    prep.then(({ nextPreview, uploadFile }) => {
      if (imagePrepRef.current !== prep) return;
      originalImageFileRef.current = uploadFile;
      setReadyImageFile(uploadFile);
      setImagePreview((current) => (current === blobUrl ? nextPreview : current));
      setMediaMeta((current) => ({ ...current, imageName: uploadFile.name, imageType: uploadFile.type, imageSize: uploadFile.size }));
    }).catch((prepError) => {
      if (imagePrepRef.current !== prep) return;
      imagePrepRef.current = null;
      originalImageFileRef.current = null;
      setImagePreview((current) => (current === blobUrl ? "" : current));
      showToast(shortErrorToast(prepError, "Couldn't attach media"), "danger", {
        title: i18nText("ui.literals.ke248170a3849"),
        duration: 6200,
      });
    });
    originalImageFileRef.current = file;
    const nextPreview = blobUrl;
    const imageMetaPatch = {
      imageName: file.name,
      imageType: file.type,
      imageSize: file.size,
    };

    if (!isAdvertMode) {
      trimRequestRef.current += 1;
      trimmedVideoMetaRef.current = null;
      originalVideoFileRef.current = null;
      sourceVideoFileRef.current = null;
      setTrimmerVideoFile(null);
      setPendingVideoFile(null);
      if (pendingVideoUrl) {
        URL.revokeObjectURL(pendingVideoUrl);
        setPendingVideoUrl("");
      }
      if (videoPreview?.startsWith?.("blob:")) URL.revokeObjectURL(videoPreview);
      setVideoPreview("");
    }
    setImagePreview(nextPreview);
    if (isAdvertMode && trimmedVideoMetaRef.current) {
      trimmedVideoMetaRef.current = { ...trimmedVideoMetaRef.current, ...imageMetaPatch };
    }
    setMediaMeta((current) => ({
      ...current,
      ...imageMetaPatch,
      ...(!isAdvertMode ? { videoName: "", videoType: "", videoSize: 0 } : {}),
    }));
  }

  async function handleMediaChange(event) {
    const file = event.target.files?.[0];

    if (!file) return;

    try {
      const pickedVideo = file.type.startsWith("video/") ||
        (!file.type && VIDEO_FILE_NAME_PATTERN.test(file.name || "")) ||
        (mediaMode === "video" && !file.type.startsWith("image/"));
      if (pickedVideo && audioPreview && !isAdvertMode) {
        setFeedback(i18nText("voicePostPhotos.noVideo"));
        return;
      }
      if (pickedVideo) {
        await processVideoFile(file);
        return;
      } else {
        attachCoverImage(file);
      }

      showComposer();
      setFeedback("");
    } catch (error) {
      const message = inlineErrorMessage(error, "Unable to attach media.");
      const videoSpecError = error.name === "VideoSpecError";
      setFeedback("");
      if (videoSpecError) {
        setVideoNotice({ title: i18nText("ui.literals.k9243985fcda8"), message });
      } else {
        showToast(shortErrorToast(error, "Couldn't attach media"), "danger", {
          title: i18nText("ui.literals.ke248170a3849"),
          duration: 6200,
        });
      }
    } finally {
      event.target.value = "";
    }
  }

  function clampTrimWindow(startValue, endValue) {
    const duration = Math.max(0, Number(videoDuration || 0));
    const maxEnd = duration > 0 ? duration : MAX_VIDEO_SECONDS;
    let start = Math.max(0, Math.min(Number(startValue || 0), Math.max(0, maxEnd - 0.5)));
    let end = Math.max(start + 0.5, Number(endValue || start + Math.min(MAX_VIDEO_SECONDS, maxEnd - start)));

    end = Math.min(maxEnd, end);

    if (end - start > MAX_VIDEO_SECONDS) {
      const movingEnd = Number(endValue) !== Number(videoTrimEnd);
      if (movingEnd) {
        start = Math.max(0, end - MAX_VIDEO_SECONDS);
      } else {
        end = Math.min(maxEnd, start + MAX_VIDEO_SECONDS);
      }
    }

    if (end <= start) {
      end = Math.min(maxEnd, start + 0.5);
    }

    return { start, end, seconds: Math.max(0.5, end - start) };
  }

  async function trimPendingVideo(fileOverride = pendingVideoFile, startOverride = videoTrimStart, endOverride = videoTrimEnd) {
    const fileToTrim = fileOverride || pendingVideoFile;

    if (!fileToTrim) return "";

    try {
      const requestId = trimRequestRef.current + 1;
      trimRequestRef.current = requestId;
      setTrimmingVideo(true);
      setTrimError("");
      setFeedback("");

      const { start: safeStart, end: safeEnd, seconds: clipSeconds } = clampTrimWindow(startOverride, endOverride);

      // IMPORTANT MOBILE FIX:
      // Do not run a heavy browser-side video export here. On iPhone/Safari,
      // exporting long videos can crash the tab and cause the blank/reload bug.
      // We keep the original video data and save the selected trim window as metadata;
      // the Swip player then loops only the selected range.
      const sourcePreview = URL.createObjectURL(fileToTrim);

      if (requestId !== trimRequestRef.current) {
        if (sourcePreview && sourcePreview !== pendingVideoUrl) URL.revokeObjectURL(sourcePreview);
        return "";
      }

      const nextVideoMeta = {
        ...mediaMeta,
        videoName: fileToTrim.name || "swip-video.mp4",
        videoType: fileToTrim.type || "video/mp4",
        videoSize: fileToTrim.size || 0,
        videoDuration: videoDuration || clipSeconds,
        videoTrimStart: safeStart,
        videoTrimEnd: safeEnd,
        sourceVideoTrimStart: safeStart,
        sourceVideoTrimEnd: safeEnd,
        ...(!isAdvertMode ? { imageName: "", imageType: "", imageSize: 0 } : {}),
        audioName: "",
        audioType: "",
        audioSize: 0,
      };

      setVideoPreview(sourcePreview);
      if (!isAdvertMode) setImagePreview("");
      setPendingVideoFile(null);
      trimmedVideoMetaRef.current = nextVideoMeta;
      setMediaMeta(nextVideoMeta);

      setPendingVideoUrl("");

      setVideoTrimStart(safeStart);
      setVideoTrimEnd(safeEnd);
      clearAudioState();
      setFeedback(i18nText("ui.literals.kd59c47ab5c49", { value0: clipSeconds.toFixed(1) }));
      return sourcePreview;
    } catch (error) {
      if (trimRequestRef.current === 0) return "";
      const message = inlineErrorMessage(error, "Unable to prepare this clip. Try a shorter section or another video.");
      setTrimError(message);
      setFeedback(message);
      return "";
    } finally {
      setTrimmingVideo(false);
    }
  }

  function chooseTrimPreset(start) {
    const { start: nextStart, end: nextEnd } = clampTrimWindow(start, Number(start) + Math.min(MAX_VIDEO_SECONDS, videoDuration || MAX_VIDEO_SECONDS));
    trimRequestRef.current += 1;
    trimmedVideoMetaRef.current = null;
    setVideoTrimStart(nextStart);
    setVideoTrimEnd(nextEnd);
    setVideoPreview("");
    setTrimError("");
  }

  async function handleAudioClick() {
    showComposer();
    setAttachmentMode("voice");

    if (hasVideoAttachment) {
      setFeedback(i18nText("ui.literals.k1dc42531e8f5"));
      return;
    }

    if (isRecording) {
      discardRecordingRef.current = false;
      stopRecordingTimer();
      setRecordingPaused(false);
      haptics.recordStop("explore");
      recorderRef.current?.stop();
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setFeedback(i18nText("ui.literals.k7182e1db5d3a"));
      return;
    }

    let stream = null;
    try {
      stream = await openVoiceMicrophone({ audio: true });
      const recorder = new MediaRecorder(stream);

      discardRecordingRef.current = false;
      chunksRef.current = [];
      recorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data?.size) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = async () => {
        try {
          if (discardRecordingRef.current) {
            discardRecordingRef.current = false;
            chunksRef.current = [];
            setFeedback("");
            return;
          }

          const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
          const nextPreview = await fileToDataUrl(new File([blob], "voice-note.webm", { type: blob.type }));
          const seconds = Math.max(1, recordingSeconds || Math.round(blob.size / 16000));

          setAudioPreview(nextPreview);
          setAudioDuration(seconds);
          setMediaMeta((current) => ({
            ...current,
            audioName: "voice-note.webm",
            audioType: blob.type,
            audioSize: blob.size,
          }));
          setFeedback("");
        } catch (error) {
          setFeedback(inlineErrorMessage(error, i18nText("ui.literals.k1c586584698d")));
        } finally {
          setIsRecording(false);
          setRecordingPaused(false);
          setRecordingStream(null);
          stopRecordingTimer();
          stream.getTracks().forEach((track) => track.stop());
        }
      };

      recorder.start();
      setRecordingStream(stream);
      setIsRecording(true);
      setRecordingPaused(false);
      setRecordingSeconds(0);
      startRecordingTimer();
      // The live capsule shows the recording state; no status text needed.
      setFeedback("");
      haptics.recordStart("explore");
    } catch (error) {
      // A microphone opened for a recorder that never started is let go too.
      if (recorderRef.current?.state !== "recording") stream?.getTracks?.().forEach((track) => track.stop());
      setFeedback(inlineErrorMessage(error, i18nText("ui.literals.k6080e69708d6")));
      setIsRecording(false);
      setRecordingPaused(false);
      stopRecordingTimer();
    }
  }

  function appendComposerToken(prefix, rawValue) {
    const normalized = String(rawValue || "")
      .trim()
      .replace(/^[@#]+/, "")
      .replace(/[^a-zA-Z0-9_]/g, "");

    if (!normalized) return;

    const token = `${prefix}${normalized}`;
    setValue((current) => {
      const tokens = current.match(/(?:^|\s)[@#][a-zA-Z0-9_]+/g) || [];
      if (tokens.some((item) => item.trim().toLowerCase() === token.toLowerCase())) return current;
      return `${current.trimEnd()}${current.trim() ? " " : ""}${token} `;
    });
    setFeedback("");
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  }

  function handleComposerTextChange(event) {
    const nextValue = event.target.value;
    const cursor = event.target.selectionStart ?? nextValue.length;
    const beforeCursor = nextValue.slice(0, cursor);
    const activeHashtag = beforeCursor.match(/(?:^|\s)#([a-zA-Z0-9_]*)$/);
    const activeMention = beforeCursor.match(/(?:^|\s)@([a-zA-Z0-9_]*)$/);

    setValue(nextValue);
    setFeedback("");

    if (activeHashtag) {
      const query = activeHashtag[1] || "";
      setHashtagTrigger({ start: cursor - query.length - 1, end: cursor });
      setTagDraft(query);
      setTagPickerOpen(true);
      setMentionPickerOpen(false);
      setMentionTrigger(null);
      return;
    }

    // Typing "@" opens people suggestions inline; the mention stays active
    // until a space (or any non-word character) closes it.
    if (activeMention) {
      const query = activeMention[1] || "";
      setMentionTrigger({ start: cursor - query.length - 1, end: cursor });
      setMentionQuery(query);
      setMentionPickerOpen(true);
      setTagPickerOpen(false);
      setHashtagTrigger(null);
      return;
    }

    setMediaMeta((current) => {
      const { advert: _staleAdvert, ...postMediaMeta } = current || {};
      return postMediaMeta;
    });
    if (trimmedVideoMetaRef.current) {
      const { advert: _staleAdvert, ...postVideoMeta } = trimmedVideoMetaRef.current;
      trimmedVideoMetaRef.current = postVideoMeta;
    }

    if (hashtagTrigger) {
      setHashtagTrigger(null);
      setTagPickerOpen(false);
      setTagDraft("");
    }

    if (mentionTrigger) {
      setMentionTrigger(null);
      setMentionPickerOpen(false);
      setMentionQuery("");
    }
  }

  function selectHashtag(rawTag) {
    const tag = normalizeHashtag(rawTag);
    if (!tag) return;

    if (hashtagTrigger) {
      const nextCursor = hashtagTrigger.start + tag.length + 2;
      setValue((current) => `${current.slice(0, hashtagTrigger.start)}#${tag} ${current.slice(hashtagTrigger.end)}`);
      window.setTimeout(() => {
        textareaRef.current?.focus();
        textareaRef.current?.setSelectionRange?.(nextCursor, nextCursor);
      }, 0);
    } else {
      appendComposerToken("#", tag);
    }

    setHashtagTrigger(null);
    setTagDraft("");
    setTagPickerOpen(false);
  }

  function addHashtag() {
    selectHashtag(tagDraft);
  }

  // KAI hands a result back only after the person chooses to use it.
  // It lands in the same editable fields they type into, and nothing is
  // published until they press Post themselves.
  function applyAiResult(result, meta = {}) {
    setFeedback("");
    if (meta.task === "explore.title_suggest") {
      const title = String(result || "").slice(0, MAX_POST_TITLE_LENGTH);
      setPostTitle(title);
      setKaiInserts((list) => recordKaiInsert(list, "title", title));
      return;
    }
    if (meta.kind === "topic") {
      if (result?.slug) setPrimaryTopicSlug(result.slug);
      return;
    }
    if (meta.kind === "tags") {
      setValue((current) => mergeHashtagsIntoText(current, result));
      setHashtagTrigger(null);
      setTagPickerOpen(false);
    } else {
      const caption = String(result || "");
      setValue(caption);
      setKaiInserts((list) => recordKaiInsert(list, "body", caption));
    }
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  }

  // KAI wrote a whole post in the chat (postFlow.js). It opens on a fresh
  // composer, full screen, with the caption, title, topic and the person's own
  // photo or video. They check it and tap Post themselves; it carries the KAI
  // label while enough of KAI's words are still in it.
  function openKaiPost(post) {
    const body = String(post?.body || "");
    if (!body) return;
    const title = String(post.title || "").slice(0, MAX_POST_TITLE_LENGTH);
    resetComposer();
    openComposer("text", { display: "full" });
    setValue(body);
    setPostTitle(title);
    if (post.topicSlug) setPrimaryTopicSlug(post.topicSlug);
    setKaiInserts(recordKaiInsert(recordKaiInsert([], "body", body), "title", title));
    if (post.file) {
      setMediaMode(post.mediaKind === "video" ? "video" : "image");
      handleMediaChange({ target: { files: [post.file], value: "" } });
    }
  }

  function buildAiComposerRequest() {
    const title = postTitle.trim();
    const topicName = selectedPrimaryTopic?.name || "";
    const mediaKind = composerMediaKind({ imagePreview, videoPreview, pendingVideoFile, audioPreview });
    const photo = imagePreview;

    return {
      screen: "post composer",
      title: i18nText("ai.explore.composerTitle"),
      sourceLabel: i18nText("ai.explore.yourDraft"),
      text: value,
      actions: EXPLORE_COMPOSER_ACTIONS,
      buildInput: async (task) => {
        if (task === "explore.caption_generate") {
          // The photo is downscaled only when a caption is actually requested.
          const image = photo ? await prepareImageForAi(photo) : "";
          return { title, topic: topicName, mediaKind, ...(image ? { image } : {}) };
        }
        if (task === "explore.hashtags" || task === "explore.title_suggest") {
          return { title, topic: topicName };
        }
        if (task === "explore.topic_suggest") {
          return { title, topics: await loadExploreTopicsForAi() };
        }
        return {};
      },
      onInsert: applyAiResult,
    };
  }

  function addMention(profileResult) {
    const username = String(profileResult?.username || "").trim().replace(/^@+/, "");
    if (!username) return;

    if (mentionTrigger) {
      // Replace the "@query" the user is typing with the chosen person.
      const nextCursor = mentionTrigger.start + username.length + 2;
      setValue((current) => `${current.slice(0, mentionTrigger.start)}@${username} ${current.slice(mentionTrigger.end)}`);
      window.setTimeout(() => {
        textareaRef.current?.focus();
        textareaRef.current?.setSelectionRange?.(nextCursor, nextCursor);
      }, 0);
    } else {
      appendComposerToken("@", username);
    }

    setMentionTrigger(null);
    setMentionQuery("");
    setMentionResults([]);
    setMentionPickerOpen(false);
  }

  // Opens the phone's gallery for `mode`. The input's accept is set here, not
  // only from state: the click comes before React draws the new mode, so the
  // first tap on Video used to open the photo gallery (it still said
  // image/*), and only a second tap showed videos.
  function openMediaPicker(mode) {
    setMediaMode(mode);
    const input = fileInputRef.current;
    if (input) input.accept = pickerAcceptFor(mode);
    suppressScreenshotPrompt();
    input?.click();
  }

  function handleTool(type) {
    // The post card's media box: one gallery for photos and videos.
    if (type === "media") {
      // A voice post's gallery offers photos only.
      openMediaPicker(isVoicePost ? "image" : "any");
      return;
    }

    if (type === "video" && isVoicePost && audioPreview) {
      setFeedback(i18nText("voicePostPhotos.noVideo"));
      return;
    }

    if (type === "image" || type === "video") {
      setAttachmentMode(type);
      openMediaPicker(type);
      return;
    }

    if (type === "voice") {
      if (hasVideoAttachment) {
        setFeedback(i18nText("ui.literals.k1dc42531e8f5"));
        return;
      }
      setAttachmentMode("voice");
      setFeedback("");
      return;
    }

    if (type === "tag") {
      setTagPickerOpen((current) => !current);
      setMentionPickerOpen(false);
      setTopicPickerOpen(false);
      setFeedback("");
      return;
    }

    if (type === "mention") {
      setMentionPickerOpen((current) => !current);
      setTagPickerOpen(false);
      setTopicPickerOpen(false);
      setFeedback("");
      return;
    }

    if (type === "topic") {
      setTopicPickerOpen((current) => !current);
      setTagPickerOpen(false);
      setMentionPickerOpen(false);
      setFeedback("");
      return;
    }

    if (type === "location") {
      openPostLocationPicker();
    }
  }

  function clearImageAttachment() {
    imagePrepRef.current = null;
    setImagePreview("");
    originalImageFileRef.current = null;
    setMediaMeta((current) => ({ ...current, imageName: "", imageType: "", imageSize: 0 }));
  }

  // A voice post's one photo; picking again replaces it.
  function openVoicePhotoPicker() {
    setFeedback("");
    suppressScreenshotPrompt();
    voicePhotosInputRef.current?.click();
  }

  function handleVoicePhotoChange(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.type.startsWith("video/") || (!file.type && VIDEO_FILE_NAME_PATTERN.test(file.name || ""))) {
      setFeedback(i18nText("voicePostPhotos.noVideo"));
      return;
    }
    attachCoverImage(file);
    showComposer();
    setFeedback("");
  }

  function clearVideoAttachment() {
    trimRequestRef.current += 1;
    trimmedVideoMetaRef.current = null;
    originalVideoFileRef.current = null;
    sourceVideoFileRef.current = null;
    setTrimmerVideoFile(null);
    if (videoPreview?.startsWith?.("blob:")) URL.revokeObjectURL(videoPreview);
    setVideoPreview("");
    setPendingVideoFile(null);

    if (pendingVideoUrl) {
      URL.revokeObjectURL(pendingVideoUrl);
      setPendingVideoUrl("");
    }

    setVideoDuration(0);
    setVideoTrimStart(0);
    setVideoTrimEnd(MAX_VIDEO_SECONDS);
    setTrimError("");
    setMediaMeta((current) => ({ ...current, videoName: "", videoType: "", videoSize: 0 }));
  }

  function updateAdvertForm(field, nextValue) {
    const value = field === "title" ? String(nextValue || "").slice(0, MAX_POST_TITLE_LENGTH) : nextValue;

    // Placement decides which media types the advert may carry. Drop anything
    // the new placement disallows so the creative can never publish a video in
    // an image-only UrFeed slot (or an image in a video-only Swip slot).
    if (field === "placement") {
      if (value === "urfeed" && hasVideoAttachment) clearVideoAttachment();
      if (value === "swip" && imagePreview) clearImageAttachment();
    }

    setAdvertForm((current) => {
      if (field !== "type") {
        const next = { ...current, [field]: value };
        const currentCredits = normalizeVisibilityCreditSpend(
          current.creditSpend || current.budgetAmount,
          getMinimumExploreAdvertCredits(current.placement),
        );
        const nextMinimum = field === "placement" ? getMinimumExploreAdvertCredits(value) : 0;
        if (field === "placement" && currentCredits < nextMinimum) {
          next.creditPackage = value === "both" ? "strong" : "medium";
          next.creditSpend = String(nextMinimum);
          next.budgetAmount = String(nextMinimum);
        }
        return next;
      }

      const shouldSelectApply = value === "job-vacancy" && (!current.ctaLabel || current.ctaLabel === "Learn more");
      const shouldRestoreDefault = current.type === "job-vacancy" && current.ctaLabel === "Apply" && value !== "job-vacancy";
      return {
        ...current,
        type: value,
        ctaLabel: shouldSelectApply ? "Apply" : shouldRestoreDefault ? "Learn more" : current.ctaLabel,
      };
    });
    setFeedback("");
  }

  function openAdvertLocationPicker() {
    queueComposerAreaReturn("advert");
    queueComposerDisplayReturn(composerDisplay, composerDock);
    setOpen(false);
    window.dispatchEvent(
      new CustomEvent("kuntai-open-area-view", {
        detail: {
          action: "exploreAdvertLocation",
          autoRoute: false,
          destination: {
            id: "explore-advert-location",
            name: advertForm.title || "Advert location",
            label: advertForm.title || "Advert location",
            address: advertForm.address || "Use Locate Me or Drop Pin to choose the advert location.",
            type: "advert-location",
            status: "private",
          },
          mode: "businessLocationPicker",
          onLocationPicked: (location = {}) => {
            const lat = Number(location.lat ?? location.latitude);
            const lng = Number(location.lng ?? location.longitude);
            const address = location.address || location.label || location.name || formatLocationLabel(lat, lng);

            persistComposerLocationReturn("advert", location);
            fillComposerLocationAddress("advert", location);
            setComposerMode("advert");
            setAdvertForm((current) => ({
              ...current,
              address: address || current.address,
              lat: Number.isFinite(lat) ? lat : current.lat,
              lng: Number.isFinite(lng) ? lng : current.lng,
              coordinatesLabel: location.coordinatesLabel || formatLocationLabel(lat, lng),
              source: location.source || "areaView",
            }));
            window.setTimeout(() => {
              showComposer("advert");
              setFeedback("");
            }, 120);
          },
          pickerLabels: {
            historyKey: "explore-advert-location-picker",
            backLabel: "Back to advert form",
            eyebrow: "Explore advert",
            headerCurrentTitle: "Use current location",
            headerDropTitle: "Drop a pin",
            cardEyebrow: "Advert location",
            currentHeading: "Use your current location",
            dropHeading: "Place the advert pin",
            dropInstruction: "Move the map until the pin sits on the business, event, pickup point, or service area. Then add the location.",
            currentPreparing: "Your advert location is being prepared.",
            currentStatus: "Confirming your current location...",
            dropStatus: "Move the map until the pin is exactly where customers should go.",
            currentName: "Advert current location",
            droppedName: "Advert pinned location",
          },
          pickerStart: "current",
          instantPick: true,
          returnTo: "explore-advert",
          source: "explore-advert",
        },
      }),
    );
  }

  function openPostLocationPicker() {
    queueComposerAreaReturn("post");
    queueComposerDisplayReturn(composerDisplay, composerDock);
    setOpen(false);
    window.dispatchEvent(
      new CustomEvent("kuntai-open-area-view", {
        detail: {
          action: "explorePostLocation",
          autoRoute: false,
          destination: {
            id: "explore-post-location",
            name: mediaMeta.location?.label || "Post location",
            label: mediaMeta.location?.label || "Post location",
            address: mediaMeta.location?.address || "Use Locate Me or Drop Pin to tag this post.",
            type: "post-location",
            status: "private",
          },
          mode: "businessLocationPicker",
          onLocationPicked: (location = {}) => {
            const lat = Number(location.lat ?? location.latitude);
            const lng = Number(location.lng ?? location.longitude);
            const label = location.address || location.label || location.name || formatLocationLabel(lat, lng);

            persistComposerLocationReturn("post", location);
            fillComposerLocationAddress("post", location);
            setComposerMode("post");
            setMediaMeta((current) => ({
              ...current,
              location: {
                label: label || "Tagged location",
                address: label || "Tagged location",
                lat: Number.isFinite(lat) ? lat : null,
                lng: Number.isFinite(lng) ? lng : null,
                coordinatesLabel: location.coordinatesLabel || formatLocationLabel(lat, lng),
                source: location.source || "areaView",
              },
            }));
            window.setTimeout(() => {
              showComposer("post");
              setFeedback("");
            }, 120);
          },
          pickerLabels: {
            historyKey: "explore-post-location-picker",
            backLabel: "Back to post",
            eyebrow: "Explore post",
            headerCurrentTitle: "Use current location",
            headerDropTitle: "Drop a pin",
            cardEyebrow: "Post location",
            currentHeading: "Tag your current location",
            dropHeading: "Place the post pin",
            dropInstruction: "Move the map until the pin marks the place you want attached to this post, then add it.",
            currentPreparing: "Your post location is being prepared.",
            currentStatus: "Confirming your current location...",
            dropStatus: "Move the map until the pin is exactly where you want it.",
            currentName: "Current post location",
            droppedName: "Pinned post location",
          },
          pickerStart: "current",
          instantPick: true,
          returnTo: "explore-post",
          source: "explore-post",
        },
      }),
    );
  }

  function resetComposer() {
    trimRequestRef.current += 1;
    trimmedVideoMetaRef.current = null;
    setPostTitle("");
    setValue("");
    setKaiInserts([]);
    setFeedback("");
    setImagePreview("");
    if (videoPreview?.startsWith?.("blob:")) URL.revokeObjectURL(videoPreview);
    setVideoPreview("");
    setAudioPreview("");
    setAudioDuration(null);
    setMediaMeta({});
    setAttachmentMode("text");
    setComposerMode("post");
    setAdvertForm(normalizeAdvertDraft());
    setPendingVideoFile(null);
    originalVideoFileRef.current = null;
    sourceVideoFileRef.current = null;
    setTrimmerVideoFile(null);
    originalImageFileRef.current = null;

    if (pendingVideoUrl) {
      URL.revokeObjectURL(pendingVideoUrl);
      setPendingVideoUrl("");
    }

    setVideoDuration(0);
    setVideoTrimStart(0);
    setVideoTrimEnd(MAX_VIDEO_SECONDS);
    setTrimError("");
    setPostingStage("");
    setPostingProgress(0);
    setTagPickerOpen(false);
    setTagDraft("");
    setMentionPickerOpen(false);
    setMentionQuery("");
    setMentionResults([]);
    setTopicPickerOpen(false);
    setPrimaryTopicSlug("");
    setPostControls(normalizePostControls());
    setAdvancedOpen(false);
    setRecordingPaused(false);
    setRecordingSeconds(0);
    stopRecordingTimer();
    setPrivacy(privacySettings.defaultPostPrivacy || "public");
    clearDraft();
  }

  // Every update of one post carries the SAME id: the card keeps its place
  // (a collapsed card stays collapsed) instead of being replaced by a new card
  // on every progress tick, which is why a video's card never collapsed.
  function publishPostingUpdate(detail) {
    if (postingCancelledRef.current) return;
    publishPostingNotice({ id: postingSessionIdRef.current, ...detail });
  }

  // The person pressed X on the posting card: stop updating it and stop the
  // post itself (below, the upload is dropped and any uploaded file removed).
  useEffect(() => {
    function onCancel(event) {
      if (event.detail?.id && event.detail.id !== postingSessionIdRef.current) return;
      postingCancelledRef.current = true;
    }
    window.addEventListener(POSTING_CANCEL_EVENT, onCancel);
    return () => window.removeEventListener(POSTING_CANCEL_EVENT, onCancel);
  }, []);

  function handleSubmit(event) {
    event?.preventDefault?.();

    if (!canSubmit) {
      showComposer();
      if (!isAdvertMode) setAttachmentMode("text");
      setFeedback(
        isAdvertMode
          ? advertObjectiveRequirement || i18nText("ui.literals.k72606edfa25b")
          : i18nText("ui.literals.kddd21eed526a"),
      );
      return;
    }

    // Publishing is confirmed through the content-responsibility card first.
    // It opens on the tap: it used to wait for the account check below (a
    // round trip to the server), so it felt slow to come up.
    setCautionOpen(true);
    // A deactivated account cannot post (the database refuses it too); the
    // check (already started when the composer opened) says why before
    // anything is uploaded, taking the card back down.
    checkOwnAccountDeactivated().then((deactivated) => {
      if (!deactivated) return;
      setCautionOpen(false);
      haptics.warning("explore");
      setFeedback(`${i18nText("post.deactivatedNoComment")}. ${i18nText("post.deactivatedNoPostDesc")}`);
    });
  }

  // Start the account check while the post is being written, so it is
  // known by the time Post is pressed.
  useEffect(() => {
    checkOwnAccountDeactivated();
  }, []);

  async function performSubmit() {
    setCautionOpen(false);
    if (await checkOwnAccountDeactivated()) return;

    postingSessionIdRef.current = `posting-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    postingCancelledRef.current = false;
    let uploadedReviewVideoUrl = "";
    // The exact file uploaded, kept to play the new post from the phone.
    let postedVideoFile = null;
    // The post as saved on the phone before it uploads (keepForResume below).
    let keptPostId = "";
    let keptHandedOver = false;

    // Stops the post wherever it has got to, and leaves nothing behind.
    async function stopIfCancelled() {
      if (!postingCancelledRef.current) return false;
      if (uploadedReviewVideoUrl) {
        await removeExploreVideoUpload(uploadedReviewVideoUrl).catch(() => {});
        uploadedReviewVideoUrl = "";
      }
      setPostingStage("");
      setPostingProgress(0);
      return true;
    }

    try {
      let finalVideoPreview = videoPreview;

      // A just-picked photo may still be getting ready (handleMediaChange).
      let readyImagePreview = imagePreview;
      if (imagePrepRef.current) {
        const prepared = await imagePrepRef.current.catch(() => null);
        if (!prepared && imagePreview?.startsWith?.("blob:")) {
          showComposer();
          return;
        }
        if (prepared?.blobUrl === imagePreview) readyImagePreview = prepared.nextPreview;
      }

      if (pendingVideoFile && !finalVideoPreview) {
        finalVideoPreview = await trimPendingVideo(pendingVideoFile, videoTrimStart, videoTrimEnd);

        if (!finalVideoPreview) {
          showComposer();
          return;
        }
      }

      const advertMeta = isAdvertMode ? cleanAdvertForSubmit(advertForm) : null;
      const baseMediaMeta = trimmedVideoMetaRef.current || mediaMeta;
      const { advert: _staleAdvert, primaryTopic: _stalePrimaryTopic, ...postMediaMeta } = baseMediaMeta || {};
      const primaryTopic = topics.find((topic) => topic.slug === primaryTopicSlug) || findExploreTopic(primaryTopicSlug);
      const finalMediaMeta = {
        ...(isAdvertMode ? baseMediaMeta : postMediaMeta),
        ...(advertMeta ? { advert: advertMeta } : {}),
        ...(!advertMeta ? {
          title: postTitle.trim().slice(0, MAX_POST_TITLE_LENGTH),
          ...(primaryTopic ? { primaryTopic: { slug: primaryTopic.slug, name: primaryTopic.name } } : {}),
        } : {}),
      };
      // The KAI label travels in media_meta.kai (and the ai_assisted column).
      const kaiUsed = kaiTextStillUsed({ body: value, title: postTitle }, kaiInserts);
      if (kaiUsed) finalMediaMeta.kai = true;
      else delete finalMediaMeta.kai;
      const finalAudioPreview = finalVideoPreview ? "" : audioPreview;
      const finalAudioDuration = finalVideoPreview ? null : audioDuration;
      const actorType = profile?.identityType === SPACE_IDENTITY_TYPE || profile?.spaceId ? SPACE_IDENTITY_TYPE : "profile";
      const actorId = actorType === SPACE_IDENTITY_TYPE ? profile?.spaceId : profile?.userId;

      const postDraft = {
        body: value,
        author_name: profile?.displayName || "Profile",
        author_username: profile?.username || "user",
        author_avatar_url: profile?.avatarUrl || "",
        user_id: profile?.userId || "",
        actor_type: actorType,
        actor_id: actorId || "",
        space_id: actorType === SPACE_IDENTITY_TYPE ? profile?.spaceId || actorId || "" : null,
        actor_metadata: actorType === SPACE_IDENTITY_TYPE ? { spaceRole: profile?.memberRole || "" } : {},
        image_url: isAdvertMode ? readyImagePreview : finalVideoPreview ? "" : readyImagePreview,
        image_file: isAdvertMode || !finalVideoPreview ? originalImageFileRef.current : null,
        audio_url: finalAudioPreview,
        video_url: finalVideoPreview,
        audio_duration_seconds: finalAudioDuration,
        post_privacy: isAdvertMode ? "public" : privacy,
        feed_scope: "feed",
        post_type: isAdvertMode ? "advert" : finalVideoPreview ? "video" : "post",
        category: isAdvertMode ? "advert" : finalVideoPreview ? "swip" : "urfeed",
        primary_topic_slug: isAdvertMode ? null : primaryTopic?.slug || null,
        media_meta: finalMediaMeta,
        mediaMeta: finalMediaMeta,
        ai_assisted: kaiUsed,
        advertCampaign: isAdvertMode ? cleanAdvertCampaignForSubmit(advertForm) : null,
        post_controls: isAdvertMode ? null : postControls,
      };

      // Posting goes on after this screen has closed.
      holdEarlyUploads([postDraft.image_file, readyVideoFile, postDraft.audio_url]);
      setFeedback("");
      setPostingStage("preparing");
      setPostingProgress(5);

      // Move the user back to UrFeed immediately. Review/upload continues below
      // and the app shell can show the small floating publishing card.
      closeComposer();
      window.dispatchEvent(new CustomEvent("explore-open-tab", { detail: { tab: "UrFeed" } }));

      publishPostingUpdate({
        status: "posting",
        stage: "preparing",
        progress: 5,
        message: i18nText("ui.literals.k08106a54365f"),
      });

      let videoFrameDataUrls = [];
      let videoFrameExtractionFailed = false;

      // Saved on the phone before anything uploads: closing or restarting
      // KunThai no longer loses the post, the next start finishes it from
      // this copy. Adverts too: the copy carries the campaign, and the outbox
      // starts the boost after the post (publishExplorePost, useExploreFeed),
      // never charging twice. Not while posts are screened first.
      const keepForResume = async (videoFile) => {
        if (keptPostId || CONTENT_MODERATION_ENABLED) return;
        const tagsToKeep = parseTags(postDraft.body);
        const imageUrl = String(postDraft.image_url || "");
        keptPostId = await keepPostForResume({
          video_trim_start: postDraft.mediaMeta?.videoTrimStart || 0,
          video_trim_end: postDraft.mediaMeta?.videoTrimEnd || MAX_VIDEO_SECONDS,
          body: postDraft.body,
          author_name: postDraft.author_name,
          author_username: postDraft.author_username,
          author_avatar_url: postDraft.author_avatar_url,
          user_id: postDraft.user_id,
          actor_type: postDraft.actor_type,
          actor_id: postDraft.actor_id,
          space_id: postDraft.space_id,
          actor_metadata: postDraft.actor_metadata,
          // A blob: address means nothing after a restart; the file is kept.
          image_url: postDraft.image_file || imageUrl.startsWith("blob:") ? "" : imageUrl,
          image_file: postDraft.image_file || null,
          audio_url: postDraft.audio_url,
          video_url: "",
          video_file: videoFile || null,
          audio_duration_seconds: postDraft.audio_duration_seconds,
          post_privacy: postDraft.post_privacy,
          hashtags: tagsToKeep.hashtags,
          mentions: tagsToKeep.mentions,
          moderation_status: videoFile ? "approved" : "not_required",
          feed_scope: postDraft.feed_scope,
          post_type: postDraft.post_type,
          category: postDraft.category,
          primary_topic_slug: postDraft.primary_topic_slug,
          media_meta: postDraft.mediaMeta,
          mediaMeta: postDraft.mediaMeta,
          post_controls: postDraft.post_controls,
          advert_campaign: postDraft.advertCampaign,
        }, postDraft.feed_scope, newClientPostId());
      };

      if (finalVideoPreview) {
        // Frames are read from the clip's blob URL. The whole video is never
        // copied into a base64 string: that held up to ~64 MB in memory for the
        // entire post and could make phones reload the app mid-upload.
        // The server checks the saved video itself (videoPostReview.js), so
        // no frames are taken on the phone any more.
        const frameSourceUrls = [];

        for (const sourceUrl of Array.from(new Set(frameSourceUrls.filter(Boolean)))) {
          try {
            const isMobileVideoDevice =
  /iphone|ipad|ipod|android/i.test(navigator.userAgent || "") ||
  window.innerWidth <= 768;

if (!isMobileVideoDevice) {
  videoFrameDataUrls = await extractVideoFramesFromDataUrl(sourceUrl, 3, {
    start: postDraft.mediaMeta?.videoTrimStart || 0,
    end: postDraft.mediaMeta?.videoTrimEnd || MAX_VIDEO_SECONDS,
  });
} else {
  videoFrameDataUrls = [];
}
          } catch {
            videoFrameDataUrls = [];
          }

          if (videoFrameDataUrls.length) break;
        }

        videoFrameExtractionFailed = false;

        let videoUploadFile = originalVideoFileRef.current;
        if (videoUploadFile && canCompressVideosNatively()) {
          // In the app: compress on the phone first (only the trimmed part,
          // up to 1080p, ~5 Mbps, faststart) so the clip streams instantly.
          // Any failure keeps the original, exactly as before.
          setPostingStage("uploading-media");
          setPostingProgress(8);
          publishPostingUpdate({
            status: "posting",
            stage: "uploading-media",
            progress: 8,
            message: "Preparing your video for smooth playback.",
          });
          const reportPrepProgress = (fraction) => {
            const value = 8 + Math.round(Math.max(0, Math.min(1, fraction)) * 15);
            setPostingProgress(value);
            publishPostingUpdate({ status: "posting", stage: "uploading-media", progress: value });
          };
          const prepStart = postDraft.mediaMeta?.videoTrimStart || 0;
          const prepEnd = postDraft.mediaMeta?.videoTrimEnd;
          // Already prepared (or being prepared) when the clip was attached.
          const earlyPrep = videoPrepRef.current;
          const useEarlyPrep = Boolean(earlyPrep?.promise)
            && earlyPrep.file === videoUploadFile && earlyPrep.start === prepStart && earlyPrep.end === prepEnd;
          if (useEarlyPrep) earlyPrep.onProgress = reportPrepProgress;
          const prepared = useEarlyPrep
            ? await earlyPrep.promise
            : await prepareClipForUpload(videoUploadFile, {
              trimStart: prepStart,
              trimEnd: prepEnd,
              maxBytes: MAX_EXPLORE_VIDEO_BYTES,
              profile: "post",
              onProgress: reportPrepProgress,
            });
          if (await stopIfCancelled()) return;
          if (prepared.compressed) {
            videoUploadFile = prepared.file;
            const clipSeconds = prepared.durationSeconds || Math.max(0.5, (postDraft.mediaMeta?.videoTrimEnd || MAX_VIDEO_SECONDS) - (postDraft.mediaMeta?.videoTrimStart || 0));
            postDraft.mediaMeta = {
              ...postDraft.mediaMeta,
              videoName: videoUploadFile.name,
              videoType: videoUploadFile.type,
              videoSize: videoUploadFile.size,
              // The uploaded file is now just the clip: it plays from 0.
              ...(prepared.trimmed ? {
                videoTrimStart: 0,
                videoTrimEnd: clipSeconds,
                sourceVideoTrimStart: 0,
                sourceVideoTrimEnd: clipSeconds,
                videoDuration: clipSeconds,
              } : {}),
            };
            postDraft.media_meta = postDraft.mediaMeta;
          }
        }

        // A large pick is attached as a range for the phone to cut (above). If
        // that did not happen, the full original is still too big to post.
        if (videoUploadFile && videoUploadFile.size > MAX_EXPLORE_VIDEO_BYTES) {
          throw new Error(i18nText("videoScreening.notSmallEnough"));
        }

        // The clip as it will be uploaded (already cut and shrunk).
        if (videoUploadFile) await keepForResume(videoUploadFile);

        if (videoUploadFile) {
          postedVideoFile = videoUploadFile;
          setPostingStage("uploading-media");
          setPostingProgress(24);
          publishPostingUpdate({
            status: "posting",
            stage: "uploading-media",
            progress: 24,
            message: CONTENT_MODERATION_ENABLED
              ? "Uploading your original video securely before the safety scan."
              : "Uploading your video securely before publishing.",
          });
          let uploadProgress = 24;
          uploadedReviewVideoUrl = await uploadVideoWithProgress(videoUploadFile, (progress) => {
            uploadProgress = progress;
            setPostingProgress(progress);
            publishPostingUpdate({
              status: "posting",
              stage: "uploading-media",
              progress,
              message: i18nText("ui.literals.k7020c2243106"),
            });
          }, () => {
            publishPostingUpdate({
              status: "posting",
              stage: "uploading-media",
              progress: uploadProgress,
              message: "Connection slowed down. Continuing your upload from where it stopped.",
            });
          });
        }
      }

      if (await stopIfCancelled()) return;
      // A post with no video is saved here.
      if (!postDraft.video_url) await keepForResume(null);

      const tags = parseTags(postDraft.body);
      const uploadedVideoSize = Number(postDraft.mediaMeta?.videoSize || originalVideoFileRef.current?.size || 0);
      const shouldUseBackgroundReview = Boolean(
        CONTENT_MODERATION_ENABLED &&
        postDraft.video_url &&
        (uploadedVideoSize >= LARGE_VIDEO_BACKGROUND_REVIEW_BYTES || videoFrameExtractionFailed),
      );

      const review = await runPostReviewPipeline({
        body: postDraft.body,
        media: {
          ...postDraft.mediaMeta,
          hasMedia: Boolean(postDraft.image_url || postDraft.video_url || postDraft.audio_url),
          imageDataUrl: postDraft.image_url || "",
          videoDataUrl: "",
          videoUrl: uploadedReviewVideoUrl,
          videoFrameDataUrls,
          videoFrameExtractionFailed,
          videoReviewRequired: Boolean(postDraft.video_url),
          audioDataUrl: postDraft.audio_url || "",
        },
        onStage: (stage, progress) => {
          setPostingStage(stage);
          setPostingProgress(progress);
          publishPostingUpdate({
            status: "posting",
            stage,
            progress,
            message: stage === "media-scan" && postDraft.video_url
              ? "Scanning your original video for KunThai policy violations before publication."
              : undefined,
          });
        },
        reviewTimeoutMs: shouldUseBackgroundReview ? LARGE_VIDEO_INITIAL_REVIEW_TIMEOUT_MS : 0,
      });

      if (!review.ok) {
        if (postDraft.video_url && uploadedReviewVideoUrl && review.retryable) {
          setPostingStage("syncing");
          setPostingProgress(76);
          publishPostingUpdate({
            status: "reviewing",
            stage: "media-scan",
            progress: 76,
            persistent: true,
            message: i18nText("ui.literals.k135811cefc5f"),
          });

          const pendingResult = await onSubmit?.({
            video_trim_start: postDraft.mediaMeta?.videoTrimStart || 0,
            video_trim_end: postDraft.mediaMeta?.videoTrimEnd || MAX_VIDEO_SECONDS,
            body: postDraft.body,
            author_name: postDraft.author_name,
            author_username: postDraft.author_username,
            author_avatar_url: postDraft.author_avatar_url,
            user_id: postDraft.user_id,
            actor_type: postDraft.actor_type,
            actor_id: postDraft.actor_id,
            space_id: postDraft.space_id,
            actor_metadata: postDraft.actor_metadata,
            image_url: postDraft.image_url,
            image_file: postDraft.image_file,
            audio_url: postDraft.audio_url,
            video_url: uploadedReviewVideoUrl,
            video_file: null,
            audio_duration_seconds: postDraft.audio_duration_seconds,
            post_privacy: postDraft.post_privacy,
            hashtags: tags.hashtags,
            mentions: tags.mentions,
            moderation_status: "pending",
            feed_scope: postDraft.feed_scope,
            post_type: postDraft.post_type,
            category: postDraft.category,
            primary_topic_slug: postDraft.primary_topic_slug,
            media_meta: postDraft.mediaMeta,
            mediaMeta: postDraft.mediaMeta,
            advert_campaign: postDraft.advertCampaign,
            post_controls: postDraft.post_controls,
          });

          if (pendingResult?.ok && pendingResult.post?.id) {
            const reviewVideoUrl = uploadedReviewVideoUrl;
            uploadedReviewVideoUrl = "";
            startPendingVideoReviewJob({
              postId: pendingResult.post.id,
              userId: pendingResult.post.user_id || postDraft.user_id,
              videoUrl: reviewVideoUrl,
              body: postDraft.body,
              videoName: postDraft.mediaMeta?.videoName || "",
              videoSize: uploadedVideoSize,
              progress: 80,
              nextRunAt: Date.now() + 24_000,
              message: i18nText("ui.literals.k3b5369214b38"),
            });
            closeComposer({ afterClose: resetComposer });
            return;
          }

          const pendingMessage = pendingResult?.error || "Unable to save the video while review continues.";
          await removeExploreVideoUpload(uploadedReviewVideoUrl).catch(() => {});
          setPostingStage("");
          setPostingProgress(0);
          showComposer();
          setFeedback(pendingMessage);
          publishPostingUpdate({ status: "error", progress: 0, message: pendingMessage });
          return;
        }

        await removeExploreVideoUpload(uploadedReviewVideoUrl).catch(() => {});
        setPostingStage("");
        setPostingProgress(0);
        showComposer();
        setFeedback(review.reason);
        publishPostingUpdate({ status: "error", progress: 0, message: review.reason });
        return;
      }

      if (await stopIfCancelled()) return;

      const uploadedVideoUrl = uploadedReviewVideoUrl || postDraft.video_url;

      setPostingStage("syncing");
      setPostingProgress(92);
      publishPostingUpdate({ status: "posting", stage: "syncing", progress: 92 });

      const result = await onSubmit?.({
        ...(keptPostId ? { client_post_id: keptPostId } : {}),
        video_trim_start: postDraft.mediaMeta?.videoTrimStart || 0,
        video_trim_end: postDraft.mediaMeta?.videoTrimEnd || MAX_VIDEO_SECONDS,
        body: postDraft.body,
        author_name: postDraft.author_name,
        author_username: postDraft.author_username,
        author_avatar_url: postDraft.author_avatar_url,
        user_id: postDraft.user_id,
        actor_type: postDraft.actor_type,
        actor_id: postDraft.actor_id,
        space_id: postDraft.space_id,
        actor_metadata: postDraft.actor_metadata,
        image_url: postDraft.image_url,
        image_file: postDraft.image_file,
        audio_url: postDraft.audio_url,
        video_url: uploadedVideoUrl,
        video_file: uploadedReviewVideoUrl ? null : postDraft.video_url ? originalVideoFileRef.current : null,
        audio_duration_seconds: postDraft.audio_duration_seconds,
        post_privacy: postDraft.post_privacy,
        hashtags: tags.hashtags,
        mentions: tags.mentions,
        moderation_status: postDraft.video_url ? "approved" : "not_required",
        feed_scope: postDraft.feed_scope,
        post_type: postDraft.post_type,
        category: postDraft.category,
        primary_topic_slug: postDraft.primary_topic_slug,
        media_meta: postDraft.mediaMeta,
        mediaMeta: postDraft.mediaMeta,
        advert_campaign: postDraft.advertCampaign,
        post_controls: postDraft.post_controls,
      });

      if (result?.ok) {
        uploadedReviewVideoUrl = "";
        setPostingStage("complete");
        setPostingProgress(100);
        const publishedPostId = result.post?.id || "";
        const publishedTab = postDraft.video_url && (!isAdvertMode || !postDraft.image_url) ? "Swip" : "UrFeed";
        const publishedVideo = publishedTab === "Swip" && Boolean(publishedPostId);
        // The new video plays from the file on this phone (no download).
        if (publishedVideo && postedVideoFile) rememberPostedVideoFile(publishedPostId, postedVideoFile);

        // Explore opens the post only if the person is still on Explore; it
        // says so in `opened`. Otherwise the finished card offers Watch.
        const openRequest = { tab: publishedTab, postId: publishedPostId, post: result.post || null, source: "post-published", opened: false };
        if (publishedPostId) {
          window.dispatchEvent(new CustomEvent("explore-open-tab", { detail: openRequest }));
        }
        closeComposer({ afterClose: resetComposer });

        // A video keeps the ring up until it is actually playing in Swip, so
        // "posted" and the video starting are one moment (never more than a
        // few seconds).
        // (Only the floating card from here: the composer is closed and reset.)
        if (publishedVideo && openRequest.opened) {
          publishPostingUpdate({ status: "posting", stage: "syncing", progress: 98 });
          await waitForPostedVideoPlaying(publishedPostId, 6000);
        }

        const offerWatch = publishedVideo && !openRequest.opened;
        publishPostingUpdate({
          status: "complete",
          stage: "complete",
          progress: 100,
          postId: publishedPostId,
          tab: publishedTab,
          watch: offerWatch,
          // Long enough to reach Watch.
          ...(offerWatch ? { expiresAt: Date.now() + 10000 } : {}),
          message: result.warning || (isAdvertMode ? "Your sponsored campaign is now live in Explore. Share KunThai to gain more visibility." : "Your post is now live on Explore. Share KunThai to gain more visibility."),
        });
        return;
      }

      const message = friendlyPublishError(result?.error, isAdvertMode ? "Unable to publish this advertisement." : "Unable to publish post.");
      await removeExploreVideoUpload(uploadedReviewVideoUrl).catch(() => {});
      setPostingStage("");
      setPostingProgress(0);
      showComposer();
      setFeedback(message);
      publishPostingUpdate({ status: "error", progress: 0, message });
    } catch (error) {
      await removeExploreVideoUpload(uploadedReviewVideoUrl).catch(() => {});
      // No connection, or KunThai went to the background mid-upload: the post
      // is not lost and not to be done again, it finishes by itself.
      const lostConnection = (typeof navigator !== "undefined" && navigator.onLine === false)
        || isConnectionFailure(error)
        || (typeof document !== "undefined" && document.visibilityState === "hidden");
      if (keptPostId && lostConnection && sendKeptPostLater(keptPostId)) {
        keptHandedOver = true;
        setPostingStage("");
        setPostingProgress(0);
        closeComposer({ afterClose: resetComposer });
        publishPostingUpdate({
          status: "complete",
          stage: "complete",
          progress: 100,
          title: "Posting paused",
          message: "We'll finish posting this automatically as soon as your connection is back.",
          expiresAt: Date.now() + 8000,
        });
        return;
      }
      const message = friendlyPublishError(
        error.message,
        isAdvertMode ? "Unable to publish this advertisement. Your draft is still here." : "Unable to publish this post. Your draft is still here.",
      );
      setPostingStage("");
      setPostingProgress(0);
      showComposer();
      setFeedback(message);
      publishPostingUpdate({ status: "error", progress: 0, message });
    } finally {
      // Published, cancelled or refused here: the saved copy is not needed.
      if (keptPostId && !keptHandedOver) releaseKeptPost(keptPostId);
    }
  }

  return (
    <div className="scroll-mt-20">
      <CompactComposer
        profile={profile}
        creating={creating}
        onOpen={openComposer}
        onQuickMedia={openComposer}
        onQuickVoice={() => openComposer("voice")}
      />

      {trimmerVideoFile ? (
        <VideoTrimmerScreen
          file={trimmerVideoFile}
          maxSeconds={MAX_VIDEO_SECONDS}
          maxMb={MAX_EXPLORE_VIDEO_MB}
          eyebrow={i18nText("ui.literals.k25866d0c0f6e")}
          instantRange
          mediaProfile="post"
          // In the app the phone cuts and compresses the chosen range before
          // upload, so even a large pick skips the in-browser re-encode (its
          // fragmented MP4 starts slowly in Swip).
          instantRangeAnySize={canCompressVideosNatively()}
          onCancel={() => setTrimmerVideoFile(null)}
          onComplete={(trimmedFile, { durationSeconds, strategy, trimStart, trimEnd, sourceDurationSeconds } = {}) => {
            setTrimmerVideoFile(null);
            // The trimmer knows the clip length; a MediaRecorder WebM often
            // reports Infinity when measured, so it is not re-checked.
            // A range over a large original is fine: the phone shrinks it
            // before upload, and posting stops if it cannot.
            if (strategy !== "range" && trimmedFile.size > MAX_EXPLORE_VIDEO_BYTES) {
              showToast("Video is too large", "danger", { title: i18nText("ui.literals.ke248170a3849") });
              return;
            }
            trimRequestRef.current += 1;
            cancelVoiceRecording();
            acceptVideoClip(
              trimmedFile,
              durationSeconds,
              strategy === "range" ? { trimStart, trimEnd, sourceDurationSeconds } : null,
            );
          }}
        />
      ) : null}

      {videoNotice ? (
        <div className="pointer-events-none fixed inset-0 z-[90] flex items-center justify-center px-4">
          <section
            role="alertdialog"
            aria-label={i18nText("ui.literals.k5e6f37432cdc")}
            className="kt-route-transition pointer-events-auto w-full max-w-md rounded-[24px] border border-amber-200 bg-white p-4 shadow-2xl shadow-slate-950/20"
          >
            <div className="flex items-start gap-3">
              <span className="grid h-11 w-11 flex-none place-items-center rounded-2xl bg-amber-50 text-amber-600">
                <HiOutlineExclamationTriangle className="text-2xl" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-black text-slate-950">{translateUi(videoNotice.title)}</p>
                <p className="mt-1 text-sm font-semibold leading-6 text-slate-600">{translateUi(videoNotice.message)}</p>
              </div>
            </div>
            <div className="mt-3 flex justify-end">
              <button
                type="button"
                onClick={() => setVideoNotice(null)}
                className="h-10 rounded-2xl bg-slate-950 px-5 text-sm font-black text-white transition hover:bg-slate-800"
              >
                {i18nText("ui.literals.k5b8027fa0e81")}
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {open ? createPortal(
        // Rendered through a portal: the tab panels animate with transforms,
        // which would otherwise turn this fixed overlay into a panel-relative
        // box instead of a viewport one.
        <>
        {/* Only the full-screen composer dims the page behind it. The sheet
            leaves the feed clear and interactive. */}
        {composerDisplay === "full" ? (
          <div aria-hidden="true" className="fixed inset-0 z-[79] bg-slate-950/40 backdrop-blur-[1px]" />
        ) : null}
        <div
          className={`pointer-events-none fixed inset-x-0 z-[80] flex justify-center ${
            composerDisplay === "full"
              ? "inset-y-0 items-stretch px-0"
              : `px-2 sm:px-4 ${
                  composerDock === "top"
                    ? "top-[calc(env(safe-area-inset-top)+0.5rem)] items-start"
                    : "bottom-[calc(env(safe-area-inset-bottom)+0.5rem)] items-end"
                }`
          }`}
        >
          <form
            onSubmit={handleSubmit}
            role="dialog"
            aria-label={isAdvertMode ? i18nText("ui.literals.kb229a493759b") : i18nText("ui.literals.kfb3b119fb73c")}
            className={`pointer-events-auto flex min-h-0 w-full flex-col overflow-hidden bg-white shadow-2xl shadow-slate-950/25 ${
              composerDisplay === "full"
                ? "h-full max-h-full max-w-none rounded-none pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)]"
                : `${composerExpanded ? "h-[75dvh] max-h-[75dvh]" : "h-[50dvh] max-h-[50dvh]"} max-w-2xl border-2 border-sky-400/60 transition-[height,max-height] duration-[360ms] ease-[cubic-bezier(0.2,0.8,0.2,1)] ${
                    composerDock === "top" ? "rounded-b-[28px] rounded-t-[20px]" : "rounded-b-[20px] rounded-t-[28px]"
                  } sm:rounded-[28px]`
            } ${composerMotionClass} ${composerClosing ? "pointer-events-none" : ""}`}
          >
            <div className="flex h-14 flex-none items-center gap-2 border-b border-slate-100 px-3 sm:h-16 sm:px-4">
              <button
                type="button"
                onClick={() => closeComposer()}
                aria-label={i18nText("ui.literals.k77dfd2135f4d")}
                className="inline-flex h-10 w-10 flex-none items-center justify-center rounded-full border border-slate-300 text-slate-700 transition hover:bg-slate-100"
              >
                <HiOutlineXMark className="text-xl" />
              </button>

              <div className="min-w-0 flex-1 text-center">
                <h2 className="truncate text-sm font-black text-slate-950 sm:text-base">{isAdvertMode ? i18nText("ui.literals.ka1329a711dc6") : i18nText("ui.literals.k2864011414ba")}</h2>
                {composerDisplay === "full" ? null : (
                  <div className="mx-auto mt-0.5 flex max-w-full items-center justify-center gap-1.5">
                    <button
                      type="button"
                      onClick={moveComposerDock}
                      aria-label={composerDock === "bottom" ? i18nText("ui.literals.k0c70a9ec3cd7") : i18nText("ui.literals.k931805aa2760")}
                      className="inline-flex h-7 min-w-0 max-w-full items-center justify-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-0 text-[11px] font-black text-slate-500 transition hover:bg-slate-100 max-sm:w-7 sm:px-2.5"
                    >
                      <HiOutlineArrowsUpDown className="text-sm" />
                      <span className="hidden truncate sm:inline">{composerDock === "bottom" ? i18nText("ui.literals.k0c70a9ec3cd7") : i18nText("ui.literals.k931805aa2760")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setComposerExpanded((expanded) => !expanded)}
                      aria-label={composerExpanded ? i18nText("ui.literals.kComposerShrink") : i18nText("ui.literals.kComposerExpand")}
                      className="inline-flex h-7 w-7 flex-none items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-slate-500 transition hover:bg-slate-100"
                    >
                      {composerExpanded ? <HiOutlineMinus className="text-sm" /> : <HiOutlinePlus className="text-sm" />}
                    </button>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={creating || Boolean(postingStage) || !canSubmit}
                className="inline-flex h-10 min-w-[4.75rem] flex-none items-center justify-center gap-1.5 rounded-2xl bg-slate-950 px-3 text-sm font-black text-white transition hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-400 disabled:hover:bg-slate-200"
              >
                <HiOutlinePaperAirplane className="text-base" />
                {postingStage ? i18nText("ui.literals.kb5bb5e2a722d") : isAdvertMode ? i18nText("ui.literals.k031332b6e435") : i18nText("ui.literals.k7858ac3ff633")}
              </button>
            </div>

            {/* Scrolls up and down only. With overflow-y alone the sideways
                direction became scrollable too, so anything a little wider than
                the phone (the advert's last step: its date and time fields on
                iPhone) let the whole sheet slide left and right under a finger. */}
            <div ref={composerScrollRef} data-explore-composer-scroll className="min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden overscroll-x-none px-4 py-4 sm:px-5">
              {isAdvertMode ? (
              <div className="flex items-center gap-3">
                <Avatar name={profile?.displayName || "KunThai"} src={profile?.avatarUrl} size="md" />
                <div className="min-w-0">
                  <p className="truncate text-base font-black text-slate-950">{profile?.displayName || i18nText("ui.literals.kff4fc0276e96")}</p>
                  <p className="truncate text-sm font-semibold text-slate-500">@{profile?.username || i18nText("ui.literals.k12dea96fec20")}</p>
                </div>
              </div>
              ) : null}

              {isAdvertMode ? (
                <AdvertComposerFields
                  advert={advertForm}
                  imagePreview={imagePreview}
                  onChange={updateAdvertForm}
                  onPickLocation={openAdvertLocationPicker}
                  onSelectMedia={handleTool}
                  pendingVideoFile={pendingVideoFile}
                  videoPreview={videoPreview}
                />
              ) : null}

              {!isAdvertMode || advertForm.setupComplete ? (
              <div ref={textPanelRef} className="rounded-[24px] border border-slate-200 bg-slate-50 p-4">
                {!isAdvertMode ? (
                <div className="-mx-1 -mt-1 mb-4 flex items-start gap-2.5 rounded-[18px] border border-amber-200 bg-amber-50 px-3 py-2.5">
                  <HiOutlineExclamationTriangle className="mt-0.5 flex-none text-base text-amber-600" />
                  <p className="min-w-0 text-xs font-semibold leading-5 text-amber-900">
                    <span className="mr-1 font-black uppercase tracking-[0.12em] text-amber-700">{i18nText("postCard.cautionTitle")}</span>
                    {i18nText("postCard.caution")}
                  </p>
                </div>
                ) : null}
                {!isAdvertMode ? (
                  <div className="mb-4 flex items-start gap-3 border-b border-slate-200 pb-4">
                  <label className="block min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-3 text-xs font-bold uppercase tracking-[0.16em] text-slate-400">
                      <span>{i18nText("ui.literals.ka1cf7235e7ac")}</span>
                      <span>{postTitle.length}/{MAX_POST_TITLE_LENGTH}</span>
                    </span>
                    <input
                      value={postTitle}
                      maxLength={MAX_POST_TITLE_LENGTH}
                      onChange={(event) => {
                        setPostTitle(event.target.value.slice(0, MAX_POST_TITLE_LENGTH));
                        setFeedback("");
                      }}
                      placeholder={i18nText("ui.literals.k339d70639f12")}
                      className="mt-2 h-11 w-full bg-transparent text-base font-black text-slate-950 outline-none placeholder:text-sm placeholder:text-slate-400"
                    />
                  </label>
                  <div className="w-24 flex-none sm:w-28">
                    <PostMediaTile
                      imagePreview={imagePreview}
                      videoPreview={videoPreview}
                      trimStart={videoTrimStart}
                      videoCheck={videoPreview ? videoCheck : null}
                      onPick={() => handleTool("media")}
                      onRemove={videoPreview ? clearVideoAttachment : clearImageAttachment}
                      onTrim={() => openVideoTrimmer(sourceVideoFileRef.current || originalVideoFileRef.current)}
                    />
                  </div>
                  </div>
                ) : null}

                <div className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-slate-400">
                  <HiOutlineSparkles />
                  {isAdvertMode ? i18nText("ui.literals.kdd6abeb58ed1") : i18nText("ui.literals.k237000e69a9e")}
                </div>

                <div className="relative">
                <textarea
                  ref={textareaRef}
                  value={value}
                  onChange={handleComposerTextChange}
                  autoFocus={!isAdvertMode && attachmentMode === "text" && !returnedFromAreaRef.current}
                  placeholder={isAdvertMode ? i18nText("ui.literals.k72de600888e0") : i18nText("ui.literals.ka244e4a7b0d2")}
                  // Body text at reading size and weight (it was 20 px semibold,
                  // which looked heavier than the post title above it).
                  className={`w-full resize-none bg-transparent text-base font-normal leading-7 text-slate-900 outline-none placeholder:text-slate-400 ${
                    isAdvertMode ? "min-h-[96px] sm:min-h-[130px]" : "min-h-[140px] pb-12 sm:min-h-[170px]"
                  }`}
                />
                {!isAdvertMode ? (
                  <div className="absolute bottom-1 right-0">
                    <ComposerActions compact privacyOnly privacy={privacy} setPrivacy={setPrivacy} onTool={handleTool} />
                  </div>
                ) : null}
                </div>
                {!isAdvertMode ? (
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3">
                    <button
                      type="button"
                      onClick={() => handleTool("tag")}
                      className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-black transition ${
                        tagPickerOpen ? "bg-sky-700 text-white" : "bg-white text-sky-700 shadow-sm ring-1 ring-sky-100 hover:bg-sky-50"
                      }`}
                    >
                      <HiOutlineHashtag className="text-base" /> {i18nText("ui.literals.k2e3ebf747ff8")}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleTool("mention")}
                      className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-black transition ${
                        mentionPickerOpen ? "bg-violet-600 text-white" : "bg-white text-violet-700 shadow-sm ring-1 ring-violet-100 hover:bg-violet-50"
                      }`}
                    >
                      <HiOutlineAtSymbol className="text-base" /> {i18nText("ui.literals.k512580218163")}
                    </button>
                    <ExploreAiButton getRequest={buildAiComposerRequest} />
                    <button
                      type="button"
                      onClick={() => handleTool("location")}
                      className={`inline-flex h-9 min-w-0 max-w-full items-center gap-1.5 rounded-xl px-3 text-xs font-black transition ${
                        mediaMeta.location ? "bg-teal-700 text-white" : "bg-white text-teal-700 shadow-sm ring-1 ring-teal-100 hover:bg-teal-50"
                      }`}
                    >
                      <HiOutlineMapPin className="flex-none text-base" /> <span className="truncate">{i18nText("explore.cLocation")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleTool("topic")}
                      className={`inline-flex h-9 min-w-0 max-w-full items-center gap-1.5 rounded-xl px-3 text-xs font-black transition ${
                        topicPickerOpen ? "bg-emerald-700 text-white" : "bg-white text-emerald-700 shadow-sm ring-1 ring-emerald-100 hover:bg-emerald-50"
                      }`}
                    >
                      <HiOutlineTag className="flex-none text-base" /> <span className="truncate">{selectedPrimaryTopic?.name || i18nText("ui.literals.k7e13bd176f89")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        resetComposerToolPanels();
                        setAdvancedOpen(true);
                      }}
                      aria-haspopup="dialog"
                      aria-expanded={advancedOpen}
                      className={`inline-flex h-9 min-w-0 max-w-full items-center gap-1.5 rounded-xl px-3 text-xs font-black transition ${
                        activeControlCount ? "bg-sky-700 text-white" : "bg-white text-slate-700 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      <HiOutlineAdjustmentsHorizontal className="flex-none text-base" aria-hidden="true" />
                      <span className="truncate">{i18nText("postControls.advanced")}</span>
                      {activeControlCount ? (
                        <span className="flex-none rounded-full bg-white px-1.5 text-[10px] font-black leading-4 text-sky-800">{activeControlCount}</span>
                      ) : null}
                    </button>
                  </div>
                ) : null}
                {kaiLabelled ? (
                  <p data-kai-will-label className="mt-3 flex items-center gap-1.5 text-xs font-bold text-indigo-700">
                    <HiOutlineSparkles className="flex-none text-sm" aria-hidden="true" />
                    {i18nText("kaiLabel.willShowPost")}
                  </p>
                ) : null}
              </div>
              ) : null}

              {!isAdvertMode && topicPickerOpen ? (
                <div className="rounded-[24px] border border-emerald-100 bg-emerald-50/70 p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.16em] text-emerald-700">
                      <HiOutlineTag className="text-base" /> {i18nText("ui.literals.kf006b468fd06")}
                    </div>
                    {primaryTopicSlug ? (
                      <button type="button" onClick={() => setPrimaryTopicSlug("")} className="text-xs font-black text-slate-500">{i18nText("ui.literals.k719ea396ad92")}</button>
                    ) : null}
                  </div>
                  <p className="mt-2 text-xs font-semibold text-slate-500">{i18nText("ui.literals.kf926c0fb8f0f")}</p>
                  {topicsLoading ? <p className="mt-3 rounded-2xl bg-white px-4 py-3 text-sm font-bold text-slate-500">{i18nText("ui.literals.k039ccb135c12")}</p> : null}
                  <div className="mt-3 max-h-56 overflow-y-auto">
                    {Array.from(new Set(topics.map((topic) => topic.category))).map((topicCategory) => (
                      <div key={topicCategory} className="mb-4 last:mb-0">
                        <p className="mb-2 text-[11px] font-black uppercase tracking-[0.14em] text-slate-500">{topicCategory}</p>
                        <div className="flex flex-wrap gap-2">
                          {topics.filter((topic) => topic.category === topicCategory).map((topic) => (
                            <button
                              key={topic.slug}
                              type="button"
                              aria-pressed={primaryTopicSlug === topic.slug}
                              onClick={() => {
                                setPrimaryTopicSlug(topic.slug);
                                setTopicPickerOpen(false);
                              }}
                              className={`rounded-full border px-3 py-2 text-xs font-black transition ${
                                primaryTopicSlug === topic.slug
                                  ? "border-emerald-700 bg-emerald-700 text-white"
                                  : "border-emerald-100 bg-white text-slate-700 hover:border-emerald-300"
                              }`}
                            >
                              {topic.name}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}


              {!isAdvertMode && tagPickerOpen ? (
                <div className="rounded-[24px] border border-sky-100 bg-sky-50/70 p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.16em] text-sky-700">
                      <HiOutlineHashtag className="text-base" />
                      {i18nText("ui.literals.k66ec3413ed27")}
                    </div>
                    <span className="text-[11px] font-bold text-slate-500">{i18nText("ui.literals.kb54364d2f8ab")}</span>
                  </div>
                  {/* Suggestions sit above the field so the phone keyboard never covers them. */}
                  <div className="mt-3 max-h-56 space-y-2 overflow-y-auto">
                    {hashtagSuggestionsLoading ? (
                      <p className="rounded-2xl bg-white px-4 py-3 text-sm font-bold text-slate-500">{i18nText("ui.literals.k5513dbf0eec3")}</p>
                    ) : null}
                    {!hashtagSuggestionsLoading && visibleHashtagSuggestions.map((item) => (
                      <button
                        key={item.tag}
                        type="button"
                        onClick={() => selectHashtag(item.tag)}
                        className="flex w-full items-center justify-between gap-3 rounded-2xl bg-white px-4 py-3 text-left shadow-sm transition hover:bg-sky-50"
                      >
                        <span className="truncate text-sm font-black text-slate-900">#{item.tag}</span>
                        <span className="flex-none rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-black text-slate-600">
                          {item.saved && item.personalUsageCount ? i18nText("ui.literals.kc2bc87f7bb40", { value0: item.personalUsageCount, value1: item.personalUsageCount === 1 ? "" : "s" }) : i18nText("ui.literals.k4f25315bbbe5", { value0: item.usageCount, value1: item.usageCount === 1 ? "" : "s" })}
                        </span>
                      </button>
                    ))}
                    {!hashtagSuggestionsLoading && !visibleHashtagSuggestions.length ? (
                      <p className="rounded-2xl bg-white px-4 py-3 text-sm font-bold text-slate-500">
                        {normalizedTagDraft ? i18nText("ui.literals.kf67cc6b93476", { value0: normalizedTagDraft }) : i18nText("ui.literals.k87cdd863fa1f")}
                      </p>
                    ) : null}
                  </div>
                  <div className="mt-3 flex gap-2">
                    <input
                      value={tagDraft}
                      onChange={(event) => setTagDraft(normalizeHashtag(event.target.value))}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          addHashtag();
                        }
                      }}
                      autoFocus
                      placeholder={i18nText("ui.literals.k57eeecfa7fb3")}
                      className="h-11 min-w-0 flex-1 rounded-2xl border border-sky-100 bg-white px-4 text-sm font-bold text-slate-900 outline-none focus:border-sky-300"
                    />
                    <button
                      type="button"
                      onClick={addHashtag}
                      disabled={!tagDraft.trim()}
                      className="h-11 rounded-2xl bg-sky-700 px-4 text-sm font-black text-white disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {normalizedTagDraft && !visibleHashtagSuggestions.some((item) => item.tag === normalizedTagDraft) ? i18nText("ui.literals.k739262f57539", { value0: normalizedTagDraft }) : i18nText("ui.literals.k61cc55aa0453")}
                    </button>
                  </div>
                  <p className="mt-2 text-xs font-semibold text-slate-500">{i18nText("ui.literals.k2500fd296cf8")}</p>
                </div>
              ) : null}

              {!isAdvertMode && mentionPickerOpen ? (
                <div className="rounded-[24px] border border-violet-100 bg-violet-50/70 p-4">
                  <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.16em] text-violet-700">
                    <HiOutlineAtSymbol className="text-base" />
                    {i18nText("ui.literals.kc9aea155862e")}
                  </div>
                  {/* Suggestions sit above the field so the phone keyboard never covers them. */}
                  <div className="mt-3 max-h-56 space-y-2 overflow-y-auto">
                    {mentionLoading ? <p className="rounded-2xl bg-white px-4 py-3 text-sm font-bold text-slate-500">{i18nText("ui.literals.k06f00244d1dd")}</p> : null}
                    {!mentionLoading && !mentionResults.length ? (
                      <p className="rounded-2xl bg-white px-4 py-3 text-sm font-bold text-slate-500">
                        {mentionQuery.trim() ? i18nText("ui.literals.ka8ba71cefabb") : i18nText("ui.literals.k8177be324231")}
                      </p>
                    ) : null}
                    {mentionResults.map((result) => (
                      <button
                        key={result.id}
                        type="button"
                        onClick={() => addMention(result)}
                        className="flex w-full items-center gap-3 rounded-2xl bg-white p-3 text-left shadow-sm transition hover:bg-violet-50"
                      >
                        <Avatar name={result.title || result.username || "Profile"} src={result.avatarUrl} size="sm" />
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-black text-slate-950">{result.title}</span>
                          <span className="block truncate text-xs font-bold text-slate-500">@{result.username}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                  <input
                    value={mentionQuery}
                    onChange={(event) => setMentionQuery(event.target.value.replace(/^@/, ""))}
                    autoFocus
                    placeholder={i18nText("ui.literals.k9c923df6528e")}
                    className="mt-3 h-11 w-full rounded-2xl border border-violet-100 bg-white px-4 text-sm font-bold text-slate-900 outline-none focus:border-violet-300"
                  />
                  <p className="mt-2 text-xs font-semibold text-slate-500">{i18nText("ui.literals.kb456bd766c5b")}</p>
                </div>
              ) : null}

              {!isAdvertMode && mediaMeta.location ? (
                <div className="flex items-center gap-3 rounded-[22px] border border-emerald-100 bg-emerald-50/70 p-3">
                  <span className="grid h-10 w-10 flex-none place-items-center rounded-2xl bg-white text-emerald-700 shadow-sm">
                    <HiOutlineMapPin className="text-xl" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-black uppercase tracking-[0.14em] text-emerald-700">{i18nText("ui.literals.ke58280f33b41")}</p>
                    <p className="truncate text-sm font-bold text-slate-800">{mediaMeta.location.label || mediaMeta.location.address}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMediaMeta((current) => {
                      const { location: _location, ...rest } = current;
                      return rest;
                    })}
                    className="grid h-9 w-9 flex-none place-items-center rounded-2xl bg-white text-slate-500"
                    aria-label={i18nText("ui.literals.kb2eddbccc7c2")}
                  >
                    <HiOutlineXMark />
                  </button>
                </div>
              ) : null}

              {!isAdvertMode && attachmentMode === "voice" && !hasVideoAttachment ? (
                <div ref={voiceCapsuleRef}>
                  <VoiceCapsuleRecorder
                    isRecording={isRecording}
                    isPaused={recordingPaused}
                    stream={recordingStream}
                    duration={recordingSeconds || audioDuration || 0}
                    audioPreview={audioPreview}
                    onStart={handleAudioClick}
                    onStop={handleAudioClick}
                    onPause={pauseVoiceRecording}
                    onResume={resumeVoiceRecording}
                    onCancel={cancelVoiceRecording}
                  />
                </div>
              ) : null}

              {isVoicePost ? (
                <div className="flex items-center gap-3 rounded-[24px] border border-slate-200 bg-slate-50 p-3">
                  {imagePreview ? (
                    <div className="relative h-20 w-20 flex-none overflow-hidden rounded-2xl bg-slate-200">
                      <button type="button" onClick={openVoicePhotoPicker} aria-label={i18nText("postCard.change")} className="absolute inset-0">
                        <img src={imagePreview} alt="" className="h-full w-full object-cover" />
                      </button>
                      <button
                        type="button"
                        onClick={clearImageAttachment}
                        aria-label={i18nText("voicePostPhotos.remove")}
                        className="absolute right-1 top-1 grid h-6 w-6 place-items-center rounded-full bg-white/95 text-slate-800 shadow"
                      >
                        <HiOutlineXMark className="text-xs" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={openVoicePhotoPicker}
                      className="kt-pressable flex h-20 w-20 flex-none flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-sky-300 bg-white text-sky-700"
                    >
                      <HiOutlinePlus className="text-lg" />
                      <span className="px-1 text-center text-[10px] font-black leading-tight">{i18nText("voicePostPhotos.add")}</span>
                    </button>
                  )}
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-xs font-black uppercase tracking-[0.16em] text-slate-500">
                      <HiOutlinePhoto className="text-base" />
                      {i18nText("voicePostPhotos.title")}
                    </p>
                    <p className="mt-1 text-xs font-semibold text-slate-500">{i18nText("voicePostPhotos.hint")}</p>
                  </div>
                </div>
              ) : null}

              {/* A post shows its photo or video in the card's media box; the
                  full preview stays for adverts, voice notes and the older
                  inline trimmer. */}
              {(isAdvertMode ? advertForm.setupComplete : audioPreview || pendingVideoUrl || pendingVideoFile) ? (
              <div ref={mediaPanelRef}>
                <MediaPreview
                  imagePreview={isAdvertMode ? imagePreview : ""}
                  videoPreview={videoPreview}
                  audioPreview={audioPreview}
                  pendingVideoUrl={pendingVideoUrl}
                  videoDuration={videoDuration}
                  videoTrimStart={videoTrimStart}
                  videoTrimEnd={videoTrimEnd}
                  maxVideoSeconds={MAX_VIDEO_SECONDS}
                  trimmingVideo={trimmingVideo}
                  trimError={trimError}
                  onTrimStartChange={(start) => {
                    const { start: nextStart, end: nextEnd } = clampTrimWindow(start, videoTrimEnd);
                    setVideoTrimStart(nextStart);
                    setVideoTrimEnd(nextEnd);
                    setVideoPreview("");
                    setTrimError("");
                  }}
                  onTrimEndChange={(end) => {
                    const { start: nextStart, end: nextEnd } = clampTrimWindow(videoTrimStart, end);
                    setVideoTrimStart(nextStart);
                    setVideoTrimEnd(nextEnd);
                    setVideoPreview("");
                    setTrimError("");
                  }}
                  onTrimPreset={chooseTrimPreset}
                  onTrimVideo={() => trimPendingVideo(pendingVideoFile, videoTrimStart, videoTrimEnd)}
                  onRetryTrim={() => trimPendingVideo(pendingVideoFile, videoTrimStart, videoTrimEnd)}
                  onRemoveImage={clearImageAttachment}
                  onRemoveVideo={clearVideoAttachment}
                  onEditVideo={() => openVideoTrimmer(sourceVideoFileRef.current || originalVideoFileRef.current)}
                  onRemoveAudio={() => {
                    setAudioPreview("");
                    setAudioDuration(null);
                    setRecordingSeconds(0);
                    setMediaMeta((current) => ({ ...current, audioName: "", audioType: "", audioSize: 0 }));
                    setFeedback("");
                  }}
                />
              </div>
              ) : null}

              {postingStage ? <PostingProgress progress={postingProgress} stage={postingStage} /> : null}

              {feedback ? (
                <p className="text-sm font-semibold text-rose-600">
                  {translateUi(feedback)}
                </p>
              ) : null}
            </div>

            {isAdvertMode ? (
            <div className="flex-none space-y-3 border-t border-slate-100 bg-white px-3 py-2.5 sm:px-5 sm:py-3">
              <ComposerActions
                privacyOnly={!isAdvertMode}
                privacy={privacy}
                setPrivacy={setPrivacy}
                isRecording={isRecording}
                hasVideoAttachment={hasVideoAttachment}
                advertMode={isAdvertMode}
                advertConfigured={Boolean(advertForm.setupComplete)}
                advertPlacement={advertForm.placement}
                advertAudience={advertForm.audienceType}
                onTool={handleTool}
              />
            </div>
            ) : null}

            <input
              ref={voicePhotosInputRef}
              type="file"
              accept="image/*"
              onChange={handleVoicePhotoChange}
              className="hidden"
            />
            <input
              ref={fileInputRef}
              type="file"
              accept={pickerAcceptFor(mediaMode)}
              onChange={handleMediaChange}
              className="hidden"
            />
          </form>
        </div>
        </>,
        document.body,
      ) : null}

      <AdvancedPostSheet
        open={advancedOpen && open}
        initialControls={postControls}
        ownerId={profile?.userId || ""}
        onClose={() => setAdvancedOpen(false)}
        onSave={(next) => {
          setPostControls(next);
          setAdvancedOpen(false);
        }}
      />

      <PostCautionDialog
        open={cautionOpen}
        onCancel={() => setCautionOpen(false)}
        onConfirm={performSubmit}
        submitting={creating}
        scheduledAt={!isAdvertMode ? postControls.publishAt : null}
      />
    </div>
  );
}
