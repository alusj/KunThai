// A post's video can be a longer original file played only between a start and
// an end time (an instant trim: no re-encoding on the phone). Every player
// keeps playback inside that window.

export const MAX_CLIP_SECONDS = 15;

// How close to its end a clip counts as finished. A player stops a hair short
// of the length it gives, so waiting for the exact end could wait for ever.
export const CLIP_END_SLACK_SECONDS = 0.02;

const lengthsSeen = new WeakMap();

// The clip's real length, remembered per player. An iPhone short of video
// decoders gives a finished clip a length of almost nothing (0.000009 s): the
// window then shrank to nothing and the clip stood still on its first picture
// for good. A length only ever grows for the same file, so the longest is it.
export function knownClipLength(video) {
  if (!video) return 0;
  const source = video.currentSrc || video.src || "";
  const now = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
  const seen = lengthsSeen.get(video);
  const length = seen?.source === source ? Math.max(seen.length, now) : now;
  if (length && length !== seen?.length) lengthsSeen.set(video, { source, length });
  return length;
}

// { start, end } inside the real duration (when known), at most `maxSeconds`
// long and at least half a second.
export function clipWindow(rawStart, rawEnd, duration = 0, maxSeconds = MAX_CLIP_SECONDS) {
  const known = Number.isFinite(Number(duration)) && Number(duration) > 0 ? Number(duration) : 0;
  const startValue = Number(rawStart);
  const start = Math.max(0, Math.min(Number.isFinite(startValue) ? startValue : 0, known ? Math.max(0, known - 0.25) : Infinity));
  const endValue = rawEnd == null || rawEnd === "" ? Number.NaN : Number(rawEnd);
  const requestedEnd = Number.isFinite(endValue) ? endValue : start + maxSeconds;
  const limit = known || start + maxSeconds;
  const end = Math.min(limit, Math.max(start + 0.5, requestedEnd), start + maxSeconds);
  return { start, end };
}

// The trim window stored on a post, whichever shape the post came in.
export function postClipRange(post) {
  return {
    start: post?.video_trim_start ?? post?.videoTrimStart ?? post?.media_meta?.videoTrimStart ?? post?.mediaMeta?.videoTrimStart ?? 0,
    end: post?.video_trim_end ?? post?.videoTrimEnd ?? post?.media_meta?.videoTrimEnd ?? post?.mediaMeta?.videoTrimEnd ?? null,
  };
}

// Video element handlers that keep playback inside the window and loop it.
export function clipWindowHandlers(rawStart, rawEnd, maxSeconds = MAX_CLIP_SECONDS) {
  const windowFor = (video) => clipWindow(rawStart, rawEnd, knownClipLength(video), maxSeconds);
  return {
    onLoadedMetadata: (event) => {
      const video = event.currentTarget;
      const { start } = windowFor(video);
      if (start > 0 && Math.abs(video.currentTime - start) > 0.2) video.currentTime = start;
    },
    onTimeUpdate: (event) => {
      const video = event.currentTarget;
      const { start, end } = windowFor(video);
      if (video.currentTime >= end - 0.05 || video.currentTime < start - 0.3) {
        video.currentTime = start;
        if (!video.paused || video.loop) video.play?.().catch?.(() => {});
      }
    },
  };
}
