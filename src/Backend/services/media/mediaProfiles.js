// How each upload place (gateway) prepares photos and videos before they are
// stored. Every upload goes through prepareMedia.js (or, for a trimmed clip,
// the video helpers) with one of these names.
//
// image.maxSide     longest side in pixels after resizing
// image.quality     JPEG/WebP quality, 0..1
// image.skipBelow   files this light keep their pixels (only location is
//                   removed): a re-encode would save almost nothing
// video.maxShortSide  e.g. 720 for 720p (the short side, so portrait and
//                     landscape clips are treated alike)
// video.bitrate     target video bits per second
// maxBytes          the bucket's own size limit: a file still heavier after
//                   preparing is refused with a clear message instead of a
//                   storage error
//
// Documents keep the highest quality so ID numbers, plates and stamps stay
// readable for verification.

const MB = 1024 * 1024;
const SKIP_BELOW = 320 * 1024;

export const MEDIA_PROFILES = Object.freeze({
  // Swip and UrFeed posts (explore-media).
  post: {
    image: { maxSide: 1080, quality: 0.8, skipBelow: SKIP_BELOW },
    video: { maxShortSide: 720, bitrate: 1_500_000 },
    maxBytes: 50 * MB,
  },
  // Explore, UrMall and Customer Care chat photos.
  message: {
    image: { maxSide: 1080, quality: 0.8, skipBelow: SKIP_BELOW },
    maxBytes: 50 * MB,
  },
  // UrMall products, vertical media, logos and banners (marketplace-business-media).
  product: {
    image: { maxSide: 1600, quality: 0.85, skipBelow: SKIP_BELOW },
    video: { maxShortSide: 720, bitrate: 1_200_000 },
    maxBytes: 50 * MB,
  },
  // UrRide fleet, rental and operator photos (transport-public-media).
  transport: {
    image: { maxSide: 1600, quality: 0.85, skipBelow: SKIP_BELOW },
    maxBytes: 10 * MB,
  },
  // Verification documents: UrMall registration and UrRide (20 MB buckets),
  // Join applications (its own 10 MB check, joinKunThaiService.js).
  document: {
    image: { maxSide: 2000, quality: 0.9, skipBelow: SKIP_BELOW },
    maxBytes: 20 * MB,
  },
  // The verification selfie video (explore-verification-evidence): a face and
  // a voice for seven seconds, small enough for a slow connection.
  selfieVideo: {
    image: { maxSide: 1600, quality: 0.85, skipBelow: SKIP_BELOW },
    video: { maxShortSide: 480, bitrate: 800_000 },
    maxBytes: 10 * MB,
  },
  // User Care screenshots (user-care-screenshots).
  care: {
    image: { maxSide: 1600, quality: 0.85, skipBelow: SKIP_BELOW },
    maxBytes: 5 * MB,
  },
  // Profile and Space pictures.
  avatar: {
    image: { maxSide: 512, quality: 0.8, skipBelow: 96 * 1024 },
    maxBytes: 50 * MB,
  },
  // Profile and Space covers.
  cover: {
    image: { maxSide: 1280, quality: 0.8, skipBelow: 200 * 1024 },
    maxBytes: 50 * MB,
  },
  // Anything not yet assigned a gateway: the settings used before profiles.
  default: {
    image: { maxSide: 1600, quality: 0.82, skipBelow: SKIP_BELOW },
    video: { maxShortSide: 1080, bitrate: 5_000_000 },
    maxBytes: Infinity,
  },
});

/** The named profile, or the default one for an unknown or missing name. */
export function mediaProfile(name) {
  if (name && typeof name === "object") return name;
  return MEDIA_PROFILES[name] || MEDIA_PROFILES.default;
}

/** Video settings for a profile: always present (falls back to the default). */
export function videoSettings(name) {
  return mediaProfile(name).video || MEDIA_PROFILES.default.video;
}
