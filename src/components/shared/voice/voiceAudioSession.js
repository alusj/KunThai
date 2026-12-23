// The phone's audio mode around voice recording.
//
// On an iPhone the microphone switches the whole app into a call-like mode:
// sound goes through voice processing, other sound is turned down, and Web
// Audio can move to the earpiece. When recording stopped, WebKit often left
// KunThai in that mode, so videos and voice notes played very quietly until
// the app was restarted. Here KunThai says out loud which mode it wants:
// "play-and-record" only while the microphone is on, "playback" (the loud
// speaker, full volume) as soon as it is off or a note is played. Sound
// engines opened while the microphone was on are closed, so the next sound
// opens a fresh one on the speaker.
//
// Every step is best effort: phones and browsers without the Audio Session
// API (navigator.audioSession, iOS 17+ / Safari 17+) skip it.

let activeCaptures = 0;
const RESET_EVENT = "kt-voice-audio-reset";
const CAPTURE_EVENT = "kt-voice-capture-start";

function audioSession() {
  if (typeof navigator === "undefined") return null;
  const session = navigator.audioSession;
  return session && typeof session === "object" && "type" in session ? session : null;
}

function setSessionType(type) {
  const session = audioSession();
  if (!session) return false;
  try {
    if (session.type !== type) session.type = type;
    return true;
  } catch {
    return false;
  }
}

// Before asking for the microphone.
export function beginVoiceCapture() {
  activeCaptures += 1;
  announceVoiceCapture();
  setSessionType("play-and-record");
}

// The microphone is opening (a video with sound calls this itself): a voice
// post that is playing pauses, so it is not recorded.
export function announceVoiceCapture() {
  if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
  try {
    window.dispatchEvent(new Event(CAPTURE_EVENT));
  } catch {
    // Old engines without the Event constructor.
  }
}

export function onVoiceCaptureStart(listener) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(CAPTURE_EVENT, listener);
  return () => window.removeEventListener(CAPTURE_EVENT, listener);
}

// After every microphone track has been stopped (call once per begin).
export function endVoiceCapture() {
  activeCaptures = Math.max(0, activeCaptures - 1);
  if (activeCaptures) return;
  setSessionType("playback");
  // Sound engines that ran during the recording (the sound effects, a voice
  // note decoded through Web Audio) can stay on the quiet route: they close
  // now and the next sound opens a new one.
  try {
    window.__ktSuspendSoundEffects?.();
  } catch {
    // Best effort.
  }
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    try {
      window.dispatchEvent(new Event(RESET_EVENT));
    } catch {
      // Old engines without the Event constructor.
    }
  }
}

// Before a voice note plays: back to the speaker at full volume unless a
// recording is going on right now.
export function prepareVoicePlayback() {
  if (activeCaptures) return;
  setSessionType("playback");
}

export function voiceCaptureActive() {
  return activeCaptures > 0;
}

// For players holding a Web Audio engine: run `reset` when a recording ends.
export function onVoiceAudioReset(reset) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(RESET_EVENT, reset);
  return () => window.removeEventListener(RESET_EVENT, reset);
}

// Ends the capture once every track of `stream` has stopped. Stopping a track
// ourselves fires no "ended" event, so stop() is wrapped too: every recorder
// already stops its tracks when it is done, and that is the signal.
export function watchVoiceStream(stream) {
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    endVoiceCapture();
  };
  const tracks = typeof stream?.getTracks === "function" ? stream.getTracks() : [];
  if (!tracks.length) {
    finish();
    return;
  }
  let left = tracks.length;
  tracks.forEach((track) => {
    let stopped = false;
    const mark = () => {
      if (stopped) return;
      stopped = true;
      left -= 1;
      if (left <= 0) finish();
    };
    if (track.readyState === "ended") {
      mark();
      return;
    }
    const stop = typeof track.stop === "function" ? track.stop.bind(track) : null;
    if (stop) {
      try {
        track.stop = () => {
          stop();
          mark();
        };
      } catch {
        // A track that cannot be wrapped still reports "ended" below.
      }
    }
    track.addEventListener?.("ended", mark);
  });
}

// getUserMedia for a voice recording, with the audio mode handled: the
// session is set to record before the microphone opens, and back to the
// speaker once every track of the returned stream has been stopped.
export async function openVoiceMicrophone(constraints = { audio: true }) {
  beginVoiceCapture();
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia(constraints);
  } catch (error) {
    endVoiceCapture();
    throw error;
  }
  watchVoiceStream(stream);
  return stream;
}

// Tests only.
export function resetVoiceAudioSessionForTests() {
  activeCaptures = 0;
}
