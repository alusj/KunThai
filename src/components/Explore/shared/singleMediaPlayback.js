// Voice comments (playing or recording) "duck" playing videos instead of
// stopping them, and the video comes back to its own volume afterwards:
//   playing a voice comment  the video drops to 5%
//   recording one            the video is silenced (muted), so the mic hears
//                            only the voice; muting works everywhere, iOS too
// iPhones and iPads ignore video.volume (some report the new value and still
// play at full volume), so there the video is silenced while a voice comment
// plays too, and keeps moving. It used to pause, or on those iPhones stay as
// loud as the voice. The volume comes back gently, not in one jump.
const DUCK_VOLUME = { playback: 0.05, recording: 0 };
const duckSources = new Map(); // source key/element -> "playback" | "recording"
// video -> { volume, target, muted? } | { paused: true }
const duckedVideos = new Map();

function duckTarget() {
  let target = DUCK_VOLUME.playback;
  duckSources.forEach((kind) => {
    target = Math.min(target, DUCK_VOLUME[kind] ?? DUCK_VOLUME.playback);
  });
  return target;
}

// iPhone, iPad (iPadOS reports a Mac with a touch screen) and the iOS app.
function volumeIsFixed() {
  if (typeof navigator === "undefined") return false;
  const agent = String(navigator.userAgent || "");
  return /iPad|iPhone|iPod/.test(agent) || (/Macintosh/.test(agent) && Number(navigator.maxTouchPoints) > 1);
}

const RESTORE_MS = 450;
// Videos whose volume is on its way back -> the volume they are going to.
const comingBack = new Map();

// From the ducked level back to `to` over RESTORE_MS; at once where there is
// no animation frame (tests, a page in the background).
function rampVolume(video, from, to) {
  if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") {
    setVolume(video, to);
    return;
  }
  const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
  const step = (now) => {
    // Something else changed the volume meanwhile (or it was turned down
    // again): leave it.
    if (!video.isConnected || comingBack.get(video) !== to || Math.abs(video.volume - expected) > 0.02) {
      comingBack.delete(video);
      return;
    }
    const progress = Math.min(1, (now - startedAt) / RESTORE_MS);
    expected = from + (to - from) * progress;
    setVolume(video, expected);
    if (progress < 1) window.requestAnimationFrame(step);
    else comingBack.delete(video);
  };
  let expected = from;
  comingBack.set(video, to);
  window.requestAnimationFrame(step);
}

function isAudible(video) {
  return !video.paused && !video.ended && !video.muted && (video.volume > 0 || comingBack.has(video));
}

function setVolume(video, value) {
  try {
    video.volume = value;
  } catch {
    // Some engines throw on volume writes.
  }
}

// The video's own volume, not the one it is turned down to or passing through
// on its way back.
function ownVolume(video, state) {
  const volume = state ? state.volume : comingBack.get(video) ?? video.volume;
  comingBack.delete(video);
  return volume;
}

// Lowers `video` to the current target; false when the platform fixes the
// volume (iOS). `state` is what is already known about this video.
function lowerVolume(video, state) {
  const volume = ownVolume(video, state);
  const target = Math.min(volume, duckTarget());
  if (state?.muted && video.muted) video.muted = false;
  setVolume(video, target);
  if (Math.abs(video.volume - target) < 0.01) {
    duckedVideos.set(video, { volume, target });
    return true;
  }
  setVolume(video, volume);
  return false;
}

function silence(video, state) {
  const volume = ownVolume(video, state);
  video.muted = true;
  duckedVideos.set(video, { volume, target: state ? state.target : volume, muted: true });
}

function duckVideo(video) {
  const known = duckedVideos.get(video);
  if (known?.paused) return;
  if (!known && !isAudible(video)) return;

  if (duckTarget() === 0 || volumeIsFixed()) {
    if (!known?.muted) silence(video, known);
    return;
  }
  if (lowerVolume(video, known)) return;

  // The volume did not change (fixed by the platform): silence it instead,
  // so the voice is heard and the video keeps moving.
  if (!known?.muted) silence(video, known);
}

// Duck for a video the person just started. Never pauses it. `known` is a
// video already turned down (one that loops): its own volume is remembered,
// not the lowered one.
function duckVideoVolumeOnly(video, known) {
  if (known?.muted) {
    video.muted = true;
    return true;
  }
  if (known && !video.muted && lowerVolume(video, known)) return true;
  if (video.muted || video.volume === 0) return true;
  if (duckTarget() === 0 || volumeIsFixed()) {
    silence(video, null);
    return true;
  }
  if (lowerVolume(video, null)) return true;
  silence(video, null);
  return true;
}

function duckAllVideos() {
  if (typeof document === "undefined") return;
  document.querySelectorAll("video").forEach(duckVideo);
}

function restoreVideos() {
  duckedVideos.forEach((state, video) => {
    if (!video.isConnected) return;
    if (state.paused) {
      // Only resume a video the app still considers active.
      if (video.dataset.exploreActive !== "false" && video.paused) video.play().catch(() => {});
      return;
    }
    // Leave the volume alone if something else changed it meanwhile.
    const own = Math.abs(video.volume - state.target) < 0.01;
    if (state.muted && video.muted) {
      // From silence, not in one loud jump (an iPhone's volume is fixed).
      if (own && !volumeIsFixed()) {
        setVolume(video, 0);
        video.muted = false;
        rampVolume(video, 0, state.volume);
        return;
      }
      video.muted = false;
    }
    if (own) rampVolume(video, state.target, state.volume);
  });
  duckedVideos.clear();
}

/**
 * A player turning its own sound on or off. While a voice comment is recorded
 * or played, a video asking for sound stays turned down and gets it afterwards:
 * a Swip clip asks each time it loops, and came back at full volume in the
 * middle of a recording.
 */
export function setVideoSound(video, soundOn) {
  if (!video) return;
  if (!duckSources.size) {
    comingBack.delete(video);
    setVolume(video, 1);
    video.muted = !soundOn;
    return;
  }
  if (!soundOn) {
    // Its own choice: it stays silent afterwards too.
    video.muted = true;
    setVolume(video, 1);
    comingBack.delete(video);
    duckedVideos.delete(video);
    return;
  }
  const state = { volume: 1, target: 1 };
  if (duckTarget() === 0 || volumeIsFixed()) {
    video.muted = true;
    setVolume(video, 1);
    silence(video, state);
    return;
  }
  // Lowered before it is heard.
  if (lowerVolume(video, state)) video.muted = false;
  else silence(video, state);
}

// Opening and closing the microphone makes the phone switch its sound over;
// a video that has sound at that moment stands still until it is done. So
// videos are silent before the microphone opens, and get their sound back a
// moment after it has closed.
const AFTER_MIC_MS = 350;
const micReleaseTimers = new Map();
// Videos that were running when the microphone was asked for.
let runningAtMic = new WeakSet();
let micQuietUntil = 0;

export function silenceVideosForRecording(source) {
  window.clearTimeout(micReleaseTimers.get(source));
  micReleaseTimers.delete(source);
  if (typeof document !== "undefined") {
    const running = Array.from(document.querySelectorAll("video")).filter((video) => !video.paused);
    if (running.length) runningAtMic = new WeakSet(running);
  }
  micQuietUntil = Infinity;
  duckExploreVideos(source, "recording");
}

export function endRecordingSilence(source) {
  window.clearTimeout(micReleaseTimers.get(source));
  micQuietUntil = Date.now() + 2500;
  micReleaseTimers.set(source, window.setTimeout(() => {
    micReleaseTimers.delete(source);
    releaseExploreVideoDuck(source);
  }, AFTER_MIC_MS));
}

// The phone, not the person, may have stopped this clip for the microphone.
export function stoppedForMicrophone(video) {
  return Boolean(video?.paused) && runningAtMic.has(video) && Date.now() < micQuietUntil;
}

// An <audio> source removed from the page (comment drawer closed, preview
// cleared) never fires pause, so sources are swept while any are held.
let sweepTimer = 0;

function sweepSources() {
  duckSources.forEach((_, source) => {
    // Only media elements; a Web Audio note releases itself when it stops.
    if (typeof source !== "object" || !source || !("paused" in source)) return;
    if (!source.isConnected) source.pause?.();
    if (!source.isConnected || source.paused) releaseExploreVideoDuck(source);
  });
}

// Start ducking for `source` (an audio element or any stable key). Returns a
// release function; videos come back once every source has been released.
export function duckExploreVideos(source, kind = "playback") {
  if (!source) return () => {};
  duckSources.set(source, kind);
  duckAllVideos();
  if (!sweepTimer && typeof window !== "undefined") sweepTimer = window.setInterval(sweepSources, 1000);

  return () => releaseExploreVideoDuck(source);
}

export function releaseExploreVideoDuck(source) {
  if (!duckSources.delete(source)) return;
  if (duckSources.size) {
    duckAllVideos();
    return;
  }
  window.clearInterval(sweepTimer);
  sweepTimer = 0;
  restoreVideos();
}

// Handlers for a voice-comment <audio>: duck videos while it plays.
export const voiceCommentAudioHandlers = {
  onPlay(event) {
    const audio = event.currentTarget;
    pauseOtherExploreMedia(audio, { includeVideos: false });
    duckExploreVideos(audio, "playback");
  },
  onPause(event) {
    releaseExploreVideoDuck(event.currentTarget);
  },
  onEnded(event) {
    releaseExploreVideoDuck(event.currentTarget);
  },
};

// A voice post kept playing with its padlock (postVoicePlayer.js): opening a
// screen, changing tabs or scrolling does not stop it, and videos stay quiet
// under it, also ones that start or get their sound turned on later. Any other
// voice note the person plays pauses it.
let keptAudio = null;
let keptAudioRules = false;

function keptAudioPlaying() {
  return Boolean(keptAudio && !keptAudio.paused);
}

function followKeptAudio(event) {
  const media = event.target;
  if (!keptAudioPlaying() || media === keptAudio) return;
  if (media.tagName === "AUDIO") {
    if (event.type === "play" && !media.muted) keptAudio.pause();
    return;
  }
  if (media.tagName !== "VIDEO") return;
  // After the video's own handlers have run.
  window.setTimeout(() => {
    if (!keptAudioPlaying()) return;
    if (duckedVideos.get(media)?.muted && !media.muted) media.muted = true;
    else duckVideo(media);
  }, 0);
}

export function keepExploreAudio(audio) {
  keptAudio = audio || null;
  if (keptAudioRules || !keptAudio || typeof document === "undefined") return;
  keptAudioRules = true;
  // These events do not bubble; listening on the way down catches them all.
  document.addEventListener("play", followKeptAudio, true);
  document.addEventListener("volumechange", followKeptAudio, true);
}

// True while a voice comment is holding this video paused (iOS ducking):
// autoplay must not restart it underneath the voice.
export function isExploreVideoHeld(video) {
  return Boolean(video && duckedVideos.get(video)?.paused);
}

export function pauseOtherExploreMedia(activeMedia, { muteVideos = true, includeVideos = true } = {}) {
  if (!activeMedia || typeof document === "undefined") {
    return;
  }

  // A video starting (or looping) while a voice comment is heard stays ducked
  // and leaves the voice comment playing. Where volume is fixed (iOS) the
  // person chose the video, so the voice comment stops as before.
  let keepVoice = false;
  if (activeMedia.tagName === "VIDEO" && duckSources.size) {
    const state = duckedVideos.get(activeMedia);
    if (state?.paused) duckedVideos.delete(activeMedia);
    keepVoice = duckVideoVolumeOnly(activeMedia, state?.paused ? null : state);
  }

  document.querySelectorAll("audio, video").forEach((media) => {
    if (media === activeMedia || media.paused) return;
    if (!includeVideos && media.tagName === "VIDEO") return;
    if (keepVoice && duckSources.has(media)) return;
    media.pause();
    if (muteVideos && media.tagName === "VIDEO") {
      media.muted = true;
    }
  });
}

// `rewind: false` only pauses: Swip moving from clip to clip, where a jump
// back to the first picture would show on the clip still sliding away.
export function stopAllExploreMedia(exceptMedia = null, { muteVideos = true, rewind = true } = {}) {
  if (typeof document === "undefined") {
    return;
  }

  duckSources.clear();
  // Videos turned down for a voice note get their own volume back before
  // the list is dropped. Cleared without this, a video that was at 5% (or
  // silenced on iPhone) when everything stopped stayed that quiet the next
  // time it played.
  duckedVideos.forEach((state, video) => {
    if (state.paused) return;
    if (state.muted && video.muted) video.muted = false;
    if (Math.abs(video.volume - state.target) < 0.01) setVolume(video, state.volume);
  });
  duckedVideos.clear();
  comingBack.clear();
  window.clearInterval(sweepTimer);
  sweepTimer = 0;

  document.querySelectorAll("audio, video").forEach((media) => {
    if (media === exceptMedia || (media === keptAudio && !media.paused)) {
      return;
    }

    media.pause();
    if (muteVideos && media.tagName === "VIDEO") {
      media.muted = true;
    }
    if (!rewind) return;
    // Only a clip that has played goes back to the start (a trimmed Swip
    // clip to its own start). Seeking one that is still downloading (Swip's
    // next clips) restarted its download on every swipe, so the next clip was
    // never ready when it was reached.
    const start = Number(media.dataset?.ktClipStart) || 0;
    if (Number.isFinite(media.currentTime) && !media.seeking && Math.abs(media.currentTime - start) > 0.25) {
      media.currentTime = start;
    }
  });
  // The next video that plays is still turned down for it.
  if (keptAudioPlaying()) duckExploreVideos(keptAudio, "playback");
}

// A video leaving the page lets go of its decoder now. Dropped without this,
// a phone keeps the hardware decoder until it next cleans up memory; with
// screens rebuilt on every tab switch, a Galaxy A06 held 12-17 at once and
// Android closed KunThai.
export function releaseVideoElement(video) {
  if (!video) return;
  try {
    video.pause();
    video.removeAttribute("src");
    video.load();
  } catch {
    // An element that cannot be reset is left to the browser.
  }
}

export function playExploreMedia(media, options) {
  if (!media) {
    return Promise.resolve();
  }

  pauseOtherExploreMedia(media, options);
  return media.play();
}

// Lock screen: a video or voice note that played with sound gave KunThai an
// iOS "Now Playing" card (title, play button, scrubber) as soon as the phone
// locked. Pausing is not enough, the card stays paused. Like TikTok and
// Reels, KunThai lets go of its media whenever it leaves the screen: each
// clip is paused, remembers where it was and drops its source, which ends the
// media session and removes the card. Back on screen the sources and
// positions return, and Swip's own resume loop starts the current clip again.
//
// Dropping the source also throws away everything loaded, so coming back
// means loading again (0.2-0.5 s on an iPhone even for a clip saved on the
// phone, about 1 s on a Galaxy A06). The Android app has no such lock-screen
// card, so there the clips are only paused and stay loaded. Where they must
// be let go, Swip keeps the last picture on screen meanwhile
// (BEFORE_RELEASE_EVENT, sent on each element just before).
const releasedMedia = new Map();
export const BEFORE_RELEASE_EVENT = "kt-before-release";
// Sent on the window once media may play again.
export const MEDIA_BACK_EVENT = "kt-media-back";
let pausedWhileHidden = false;

function keepsMediaLoaded() {
  return window.Capacitor?.getPlatform?.() === "android";
}

export function releaseMediaWhileHidden() {
  if (typeof document === "undefined") return 0;
  // The sound-effect engine too (feedbackService.js registers this).
  window.__ktSuspendSoundEffects?.();
  // Nothing for the lock screen to show: no title, no playback state, no
  // play / skip buttons.
  try {
    const session = navigator.mediaSession;
    if (session) {
      session.metadata = null;
      session.playbackState = "none";
      ["play", "pause", "seekbackward", "seekforward", "previoustrack", "nexttrack", "seekto", "stop"].forEach((action) => {
        try {
          session.setActionHandler(action, null);
        } catch {
          // An action this browser does not know.
        }
      });
    }
  } catch {
    // No Media Session support.
  }
  if (keepsMediaLoaded()) {
    pausedWhileHidden = true;
    document.querySelectorAll("audio, video").forEach((media) => {
      if (!media.paused) media.pause();
    });
    return 0;
  }
  document.querySelectorAll("audio, video").forEach((media) => {
    const src = media.getAttribute("src");
    if (!src || releasedMedia.has(media)) return;
    media.dispatchEvent(new Event(BEFORE_RELEASE_EVENT));
    releasedMedia.set(media, { src, time: Number.isFinite(media.currentTime) ? media.currentTime : 0 });
    try {
      media.pause();
      media.removeAttribute("src");
      media.load();
    } catch {
      // A media element that cannot be reset keeps its source.
    }
  });
  return releasedMedia.size;
}

// True while KunThai's media is let go (locked or in the background): Swip's
// resume loop must not start the clip again before the app is back.
export function mediaReleasedForHiding() {
  return pausedWhileHidden || releasedMedia.size > 0;
}

export function restoreReleasedMedia() {
  if (typeof document === "undefined") return;
  releasedMedia.forEach(({ src, time }, media) => {
    // A clip unmounted, or given a new source, while away is left as it is.
    if (!media.isConnected || media.getAttribute("src")) return;
    media.setAttribute("src", src);
    if (time > 0) {
      media.addEventListener("loadedmetadata", () => {
        try {
          media.currentTime = time;
        } catch {
          // Starts from the beginning instead.
        }
      }, { once: true });
    }
    media.load();
  });
  releasedMedia.clear();
  pausedWhileHidden = false;
  window.dispatchEvent(new Event(MEDIA_BACK_EVENT));
}

// The iPhone app holds every sound and picture back until it is active again,
// a moment after the page is told it is visible. A clip started in between
// was refused and then played silently, so the page waits for the app's word;
// if that never comes it carries on by itself after this long.
export const NATIVE_RESTORE_WAIT_MS = 1500;

export function installMediaReleaseOnHide() {
  if (typeof window === "undefined" || window.__ktReleaseMedia) return;
  // Also called by the iPhone app the moment KunThai stops being active
  // (KunThaiBridgeViewController), before the page itself is told.
  let heldByApp = false;
  let waitTimer = 0;
  const release = () => {
    window.clearTimeout(waitTimer);
    // Sound turned down for a voice note comes back first, and nothing is
    // muted or rewound: coming back carries on where it was.
    stopAllExploreMedia(null, { muteVideos: false, rewind: false });
    return releaseMediaWhileHidden();
  };
  const restore = () => {
    window.clearTimeout(waitTimer);
    heldByApp = false;
    restoreReleasedMedia();
  };
  window.__ktReleaseMedia = () => {
    heldByApp = true;
    return release();
  };
  window.__ktRestoreMedia = restore;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") release();
    else if (heldByApp) waitTimer = window.setTimeout(restore, NATIVE_RESTORE_WAIT_MS);
    else restore();
  });
  window.addEventListener("pagehide", release);
  // A page kept by the browser and shown again.
  window.addEventListener("pageshow", () => {
    if (document.visibilityState === "visible" && !heldByApp && mediaReleasedForHiding()) restore();
  });
}
