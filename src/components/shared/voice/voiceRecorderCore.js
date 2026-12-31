// One voice recording, from the tap to the finished note (no React; tested).
//
// A phone takes up to two seconds to open its microphone. The screen must not
// wait for it: the phase changes on the tap, the screen paints, and only then
// is the microphone asked for.
//
//   idle       nothing
//   opening    tapped; the microphone is on its way (not recording yet)
//   recording  the microphone is on
//   saving     stopped; the note is being put together

// A page that is not drawing at all is not waited for longer than this. Long
// enough that a busy phone still draws first.
export const PAINT_MS = 500;
// A recorder that never says it stopped is not waited for longer than this.
const STOP_GUARD_MS = 4000;
const IDLE = Object.freeze({ phase: "idle", paused: false, seconds: 0, stream: null });

/**
 * Runs `next` once the screen has really been drawn. Opening the microphone can
 * hold the whole page still for half a second on an iPhone: asked for a moment
 * too early, the answer to the tap waits for it as well. Returns a cancel.
 */
export function afterPaint(next) {
  let frame = 0;
  let timer = 0;
  const cancel = () => {
    clearTimeout(timer);
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  };
  const go = () => {
    cancel();
    next();
  };
  timer = setTimeout(go, PAINT_MS);
  if (typeof requestAnimationFrame === "function") {
    // The first frame draws it, the second one starts after that.
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        clearTimeout(timer);
        timer = setTimeout(go, 0);
      });
    });
  }
  return cancel;
}

function stopTracks(media) {
  media?.getTracks?.().forEach((track) => track.stop());
}

/**
 * openMicrophone() -> Promise<MediaStream>; createRecorder(stream) -> a
 * MediaRecorder; boost(stream) -> Promise<{ stream, close }> makes it louder.
 * onChange(state), onBegin() when the microphone is really on, onEnd() when it
 * is off again, onSaved({ blob, mimeType, seconds }) (may return a promise),
 * onFail(reason, error) with "blocked" | "unsupported" | "short", and
 * onSilence(on) around the time the microphone is wanted.
 */
export function createVoiceRecorder({ openMicrophone, createRecorder, boost = null, maxSeconds = Infinity, minSeconds = 1, onBegin, onChange, onEnd, onFail, onSaved, onSilence }) {
  let state = IDLE;
  let attempt = null;
  let asking = false; // a microphone is on its way
  let silent = false;
  let disposed = false;

  function change(next) {
    state = { ...state, ...next };
    if (!disposed) onChange?.(state);
  }

  function silence(on) {
    if (silent === on) return;
    silent = on;
    onSilence?.(on);
  }

  function elapsed(own) {
    return (own.before + (own.paused ? 0 : Date.now() - own.since)) / 1000;
  }

  function fail(reason, error) {
    attempt = null;
    silence(false);
    change(IDLE);
    if (!disposed) onFail?.(reason, error);
  }

  function start() {
    if (attempt || disposed) return;
    const own = { before: 0, chunks: [], paused: false, since: 0 };
    attempt = own;
    change({ ...IDLE, phase: "opening" });
    own.wait = afterPaint(() => {
      own.wait = null;
      silence(true);
      ask();
    });
  }

  // Only one microphone is ever asked for at a time: tapping off and on again
  // while it opens uses the one that is already coming.
  function ask() {
    if (asking) return;
    asking = true;
    let request;
    try {
      request = Promise.resolve(openMicrophone());
    } catch (error) {
      request = Promise.reject(error);
    }
    request.then((media) => {
      asking = false;
      const own = attempt;
      if (!own || own.media) {
        stopTracks(media);
        return;
      }
      own.wait?.();
      own.wait = null;
      silence(true);
      begin(own, media);
    }, (error) => {
      asking = false;
      // One that is still waiting to ask does so itself.
      if (attempt && !attempt.media && !attempt.wait) fail("blocked", error);
    });
  }

  async function begin(own, media) {
    own.media = media;
    if (boost) own.boosted = await boost(media).catch(() => null);
    if (attempt !== own) {
      // Given up meanwhile.
      own.boosted?.close();
      stopTracks(media);
      return;
    }
    const listen = (stream) => {
      const recorder = createRecorder(stream);
      recorder.ondataavailable = (event) => {
        if (event.data?.size) own.chunks.push(event.data);
      };
      // Also when the phone ends it, as for a call coming in.
      recorder.onstop = () => finish(own);
      // A timeslice keeps data flowing, so a long note survives an interruption.
      recorder.start(1000);
      own.recorder = recorder;
    };
    try {
      try {
        listen(own.boosted?.stream || media);
      } catch (error) {
        if (!own.boosted) throw error;
        own.boosted.close();
        own.boosted = null;
        listen(media);
      }
    } catch (error) {
      stopTracks(media);
      fail("unsupported", error);
      return;
    }
    own.since = Date.now();
    own.clock = setInterval(() => {
      const seconds = Math.floor(elapsed(own));
      if (seconds !== state.seconds) change({ seconds });
      if (seconds >= maxSeconds) stop();
    }, 250);
    change({ phase: "recording", stream: media });
    onBegin?.();
  }

  function stop({ discard = false } = {}) {
    const own = attempt;
    if (!own || (state.phase === "saving" && !discard)) return;
    if (state.phase === "opening") {
      // Nothing recorded yet: the microphone is closed as soon as it comes.
      own.wait?.();
      attempt = null;
      silence(false);
      change(IDLE);
      return;
    }
    own.length ??= elapsed(own);
    clearInterval(own.clock);
    if (discard) {
      own.discard = true;
      own.recorder.onstop = null;
    }
    change(discard ? IDLE : { phase: "saving", paused: false, stream: null });
    try {
      if (own.recorder.state !== "inactive") own.recorder.stop();
    } catch {
      finish(own);
    }
    if (discard) finish(own);
    else own.guard = setTimeout(() => finish(own), STOP_GUARD_MS);
  }

  async function finish(own) {
    if (own.finished) return;
    own.finished = true;
    clearInterval(own.clock);
    clearTimeout(own.guard);
    own.length ??= elapsed(own);
    own.boosted?.close();
    stopTracks(own.media);
    silence(false);
    onEnd?.();
    if (own.discard) {
      if (attempt === own) attempt = null;
      return;
    }
    change({ phase: "saving", paused: false, stream: null });
    const mimeType = String(own.recorder.mimeType || own.chunks[0]?.type || "audio/webm").split(";")[0];
    const blob = new Blob(own.chunks, { type: mimeType });
    if (!blob.size || own.length < minSeconds) {
      fail("short");
      return;
    }
    try {
      await onSaved?.({ blob, mimeType, seconds: Math.floor(own.length) });
      attempt = null;
      change(IDLE);
    } catch (error) {
      fail("unsupported", error);
    }
  }

  function setPaused(paused) {
    const own = attempt;
    if (!own || state.phase !== "recording" || own.paused === paused) return;
    if (paused) {
      own.before += Date.now() - own.since;
      own.recorder.pause();
    } else {
      own.since = Date.now();
      own.recorder.resume();
    }
    own.paused = paused;
    change({ paused });
  }

  return {
    get state() {
      return state;
    },
    start,
    stop,
    pause: () => setPaused(true),
    resume: () => setPaused(false),
    toggle: () => (state.phase === "idle" ? start() : stop()),
    // Leaving the screen throws the recording away and closes the microphone.
    dispose() {
      disposed = true;
      if (state.phase !== "idle") stop({ discard: true });
    },
  };
}
