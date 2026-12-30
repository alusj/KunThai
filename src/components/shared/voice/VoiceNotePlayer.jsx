import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Mic, Pause, Play } from "lucide-react";

import { useI18n } from "../../../i18n";
import { duckExploreVideos, releaseExploreVideoDuck, voiceCommentAudioHandlers } from "../../Explore/shared/singleMediaPlayback";
import { useVoiceSlider } from "./useVoiceSlider";
import { formatVoiceTime, voiceWaveform } from "./voiceNoteModel";
import { onVoiceAudioReset, onVoiceCaptureStart, prepareVoicePlayback } from "./voiceAudioSession";

// One voice note at a time across the app, including notes played through the
// Web Audio fallback (which has no <audio> element for others to pause).
let stopActiveFallback = null;

// Colours live in appearance.css (.kt-voice-*), out of reach of the dark
// theme's overrides of bg-white / bg-slate-*.
const TONES = new Set(["dark", "light", "emerald"]);

function stop(event) {
  event.stopPropagation();
}

// Playback speeds, in the order the speed button steps through them.
const VOICE_RATES = [1, 1.5, 2];

function rateLabel(rate) {
  return `${rate}×`;
}

/**
 * The speed button of a voice note card (top right corner): 1× → 1.5× → 2×.
 * The card keeps the speed and hands it to VoiceNotePlayer as `rate`; it
 * changes a note that is playing without stopping it.
 */
export function VoiceSpeedButton({ rate = 1, onChange, className = "" }) {
  const { t } = useI18n();
  const label = rateLabel(rate);
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        const index = VOICE_RATES.indexOf(rate);
        onChange?.(VOICE_RATES[(index + 1) % VOICE_RATES.length]);
      }}
      aria-label={t("voiceNotes.speed", { speed: label })}
      data-active={rate !== 1 ? "true" : "false"}
      className={`kt-pressable kt-voice-speed inline-flex h-7 min-w-[2.75rem] flex-none items-center justify-center rounded-full border px-2 text-xs font-black tabular-nums ${className}`}
    >
      {label}
    </button>
  );
}

/**
 * What a voice note looks like: play button, waveform with a round handle (tap
 * or slide it to another moment, useVoiceSlider.js) and time.
 * The sound itself belongs to whoever draws it: VoiceNotePlayer below, or the
 * shared player for voice posts (PostVoiceNote).
 */
export function VoiceNoteFace({ bars, busy = false, children = null, className = "", current = 0, duration = 0, fluid = false, onSeek, onToggle, playing = false, tone = "light" }) {
  const { t } = useI18n();
  const toneClass = `kt-voice kt-voice-${TONES.has(tone) ? tone : "light"}`;
  const progress = duration ? Math.min(1, current / duration) : 0;
  const { trackRef, sliding, shown, handlers } = useVoiceSlider({ progress, duration, onSeek });
  const shownTime = sliding
    ? `${formatVoiceTime(shown * duration)} / ${formatVoiceTime(duration)}`
    : formatVoiceTime(playing || current > 0 ? current : duration);

  return (
    <div
      className={`${toneClass} flex ${fluid ? "w-full" : "w-[min(16.5rem,62vw)]"} min-w-[12rem] items-center gap-3 ${className}`}
      onClick={stop}
      role="group"
      aria-label={t("voiceNotes.voiceNote")}
    >
      <button
        type="button"
        onClick={onToggle}
        disabled={busy}
        aria-label={playing ? t("voiceNotes.pause") : t("voiceNotes.play")}
        className="kt-pressable kt-voice-button grid h-10 w-10 flex-none place-items-center rounded-full shadow-sm transition disabled:opacity-60"
      >
        {busy ? (
          <Loader2 size={18} className="animate-spin" aria-hidden="true" />
        ) : playing ? (
          <Pause size={18} fill="currentColor" aria-hidden="true" />
        ) : (
          <Play size={18} fill="currentColor" className="translate-x-[1px]" aria-hidden="true" />
        )}
      </button>
      <div className="min-w-0 flex-1">
        {/* Left to right in every language, like the time it stands for. */}
        <div
          ref={trackRef}
          dir="ltr"
          className="kt-voice-track relative flex h-8 cursor-pointer items-center gap-[2px]"
          data-sliding={sliding ? "true" : undefined}
          data-playing={playing ? "true" : undefined}
          {...handlers}
          role="slider"
          tabIndex={-1}
          aria-label={t("voiceNotes.voiceNote")}
          aria-valuemin={0}
          aria-valuemax={Math.round(duration) || 0}
          aria-valuenow={Math.round(shown * duration)}
          aria-valuetext={formatVoiceTime(shown * duration)}
        >
          {bars.map((height, index) => (
            <span
              key={index}
              className="kt-voice-bar w-[3px] flex-1 rounded-full transition-colors"
              data-played={(index + 0.5) / bars.length <= shown ? "true" : "false"}
              style={{ height: `${Math.round(height * 100)}%` }}
            />
          ))}
          {duration ? <span aria-hidden="true" className="kt-voice-knob" style={{ "--kt-voice-at": shown }} /> : null}
        </div>
        <p dir="ltr" className="kt-voice-time mt-0.5 rtl:text-right text-[11px] font-bold tabular-nums">{shownTime}</p>
      </div>
      {children}
    </div>
  );
}

/**
 * The voice note bubble content used by every chat: a play button, a waveform
 * that fills as it plays (tap it or slide its handle), and the time. It fixes what
 * the bare <audio> control could not: recordings without a stored duration,
 * taps reaching the message menu, and WebM notes on phones that cannot play
 * them (decoded through Web Audio where possible, otherwise "Open file").
 */
export default function VoiceNotePlayer({ src = "", seed = "", durationHint = 0, tone = "light", loading = false, fluid = false, preload = "metadata", rate = 1, className = "" }) {
  const { t } = useI18n();
  const toneClass = `kt-voice kt-voice-${TONES.has(tone) ? tone : "light"}`;
  const bars = useMemo(() => voiceWaveform(seed || src, 30), [seed, src]);
  const audioRef = useRef(null);
  const fallbackRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(Number(durationHint) || 0);
  const [failed, setFailed] = useState(false);
  const [decoding, setDecoding] = useState(false);
  const rateRef = useRef(rate);
  // Where the handle was put before the sound was loaded.
  const wantedRef = useRef(null);

  useEffect(() => {
    setPlaying(false);
    setCurrent(0);
    wantedRef.current = null;
    setFailed(false);
    setDuration(Number(durationHint) || 0);
    fallbackRef.current?.stop?.();
    fallbackRef.current = null;
  }, [src, durationHint]);

  // The speed reaches the <audio> element (the default too: loading a file
  // resets the speed to it) or the Web Audio note that is playing. Voices
  // keep their pitch (browsers preserve it by default).
  useEffect(() => {
    rateRef.current = rate;
    const audio = audioRef.current;
    if (audio) {
      // Said out loud, not left to the default: a faster note keeps the
      // speaker's own voice instead of going high and thin.
      audio.preservesPitch = true;
      audio.webkitPreservesPitch = true;
      audio.defaultPlaybackRate = rate;
      audio.playbackRate = rate;
    }
    fallbackRef.current?.setRate?.(rate);
  }, [rate, src]);

  useEffect(() => () => {
    fallbackRef.current?.stop?.();
    fallbackRef.current?.context?.close?.().catch?.(() => {});
  }, []);

  // Leaving the screen (or locking the phone): the note stops and its audio
  // engine closes, so iOS keeps no lock-screen "Now Playing" card. The
  // decoded note stays; the next play opens a new engine.
  useEffect(() => {
    function release() {
      if (document.visibilityState !== "hidden" || !fallbackRef.current?.context) return;
      fallbackRef.current.stop?.();
      fallbackRef.current.context.close?.().catch?.(() => {});
      fallbackRef.current = { ...fallbackRef.current, context: null };
    }
    document.addEventListener("visibilitychange", release);
    window.addEventListener("pagehide", release);
    return () => {
      document.removeEventListener("visibilitychange", release);
      window.removeEventListener("pagehide", release);
    };
  }, []);

  // The microphone is opening: a note that is playing pauses, so the new
  // recording holds only the person's own voice.
  useEffect(() => onVoiceCaptureStart(() => {
    audioRef.current?.pause();
    if (stopActiveFallback && stopActiveFallback === fallbackRef.current?.stop) stopActiveFallback();
  }), []);

  // A recording just ended: an audio engine opened while the microphone was
  // on can stay on the iPhone's quiet call route, so it is closed (the
  // decoded note stays) and the next play opens a fresh one on the speaker.
  useEffect(() => onVoiceAudioReset(() => {
    const fallback = fallbackRef.current;
    if (!fallback?.context || stopActiveFallback === fallback.stop) return;
    fallback.context.close?.().catch?.(() => {});
    fallbackRef.current = { ...fallback, context: null };
  }), []);

  // MediaRecorder files often carry no duration (Infinity). Seeking far past
  // the end makes the browser work it out; then jump back to the start.
  const handleLoadedMetadata = useCallback((event) => {
    const audio = event.currentTarget;
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      setDuration(audio.duration);
      return;
    }
    const restore = () => {
      audio.removeEventListener("timeupdate", restore);
      if (Number.isFinite(audio.duration) && audio.duration > 0) setDuration(audio.duration);
      audio.currentTime = wantedRef.current ?? 0;
    };
    audio.addEventListener("timeupdate", restore);
    try {
      audio.currentTime = 1e7;
    } catch {
      audio.removeEventListener("timeupdate", restore);
    }
  }, []);

  // Web Audio fallback: decode the whole note and play it from memory.
  const playThroughWebAudio = useCallback(async (from = 0) => {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context || !src) throw new Error("no web audio");
    setDecoding(true);
    try {
      let decoded = fallbackRef.current?.buffer;
      const previous = fallbackRef.current?.context;
      const context = previous && previous.state !== "closed" ? previous : new Context();
      if (!decoded) {
        const response = await fetch(src);
        if (!response.ok) throw new Error("fetch failed");
        const bytes = await response.arrayBuffer();
        decoded = await new Promise((resolve, reject) => {
          const result = context.decodeAudioData(bytes, resolve, reject);
          if (result?.then) result.then(resolve, reject);
        });
      }
      if (context.state === "suspended") await context.resume();
      stopActiveFallback?.();
      audioRef.current?.pause();
      const source = context.createBufferSource();
      source.buffer = decoded;
      source.connect(context.destination);
      const startedAt = context.currentTime - from;
      // Where the note is: from the last speed change on, at that speed.
      const timing = { offset: from, at: context.currentTime, rate: rateRef.current };
      source.playbackRate.value = timing.rate;
      const positionNow = () => Math.min(decoded.duration, timing.offset + (context.currentTime - timing.at) * timing.rate);
      const setRate = (next) => {
        timing.offset = positionNow();
        timing.at = context.currentTime;
        timing.rate = next;
        source.playbackRate.value = next;
      };
      let frame = 0;
      const tick = () => {
        setCurrent(positionNow());
        frame = window.requestAnimationFrame(tick);
      };
      const halt = () => {
        window.cancelAnimationFrame(frame);
        try {
          source.onended = null;
          source.stop();
        } catch {
          // Already stopped.
        }
        setPlaying(false);
        releaseExploreVideoDuck(source);
        if (stopActiveFallback === halt) stopActiveFallback = null;
      };
      source.onended = () => {
        halt();
        setCurrent(0);
      };
      // Videos drop to 5% (silenced on iPhone) while the note plays, as with
      // the <audio> element.
      duckExploreVideos(source, "playback");
      source.start(0, from);
      fallbackRef.current = { context, buffer: decoded, stop: halt, startedAt, setRate };
      stopActiveFallback = halt;
      setDuration(decoded.duration);
      setPlaying(true);
      frame = window.requestAnimationFrame(tick);
    } finally {
      setDecoding(false);
    }
  }, [src]);

  const togglePlay = useCallback(async (event) => {
    event?.stopPropagation();
    if (!src || failed) return;
    if (playing) {
      if (fallbackRef.current?.stop && stopActiveFallback === fallbackRef.current.stop) fallbackRef.current.stop();
      else audioRef.current?.pause();
      return;
    }
    // Back to the speaker at full volume, in case a recording left the
    // phone in its quieter call mode.
    prepareVoicePlayback();
    if (fallbackRef.current?.buffer) {
      playThroughWebAudio(current).catch(() => setFailed(true));
      return;
    }
    const audio = audioRef.current;
    try {
      stopActiveFallback?.();
      await audio.play();
    } catch (error) {
      if (error?.name === "NotAllowedError") return;
      // From where the handle was put, if it was moved first.
      playThroughWebAudio(current).catch(() => setFailed(true));
    }
  }, [current, failed, playThroughWebAudio, playing, src]);

  const seekTo = useCallback((target) => {
    setCurrent(target);
    if (fallbackRef.current?.buffer) {
      if (playing) playThroughWebAudio(target).catch(() => setFailed(true));
      return;
    }
    const audio = audioRef.current;
    if (!audio) return;
    wantedRef.current = audio.readyState ? null : target;
    audio.currentTime = target;
  }, [playThroughWebAudio, playing]);

  const busy = loading || decoding || (!src && !failed);

  if (failed) {
    return (
      <div className={`${toneClass} flex min-w-[13rem] items-center gap-3 ${className}`} onClick={stop}>
        <span className="kt-voice-button grid h-10 w-10 flex-none place-items-center rounded-full opacity-70">
          <Mic size={18} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="kt-voice-time text-xs font-bold leading-5">{t("voiceNotes.unavailable")}</p>
          {src ? (
            <a href={src} target="_blank" rel="noreferrer" className="text-xs font-black underline underline-offset-2">
              {t("voiceNotes.openFile")}
            </a>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <VoiceNoteFace
      bars={bars}
      busy={busy}
      className={className}
      current={current}
      duration={duration}
      fluid={fluid}
      onSeek={seekTo}
      onToggle={togglePlay}
      playing={playing}
      tone={tone}
    >
      {src ? (
        <audio
          ref={audioRef}
          src={src}
          preload={preload}
          className="hidden"
          onLoadedMetadata={handleLoadedMetadata}
          onDurationChange={(event) => {
            const value = event.currentTarget.duration;
            if (Number.isFinite(value) && value > 0) setDuration(value);
          }}
          onTimeUpdate={(event) => {
            if (playing) setCurrent(event.currentTarget.currentTime);
          }}
          onPlay={(event) => {
            setPlaying(true);
            voiceCommentAudioHandlers.onPlay(event);
          }}
          onPlaying={(event) => {
            const wanted = wantedRef.current;
            wantedRef.current = null;
            if (wanted !== null && Math.abs(event.currentTarget.currentTime - wanted) > 0.5) event.currentTarget.currentTime = wanted;
          }}
          onPause={(event) => {
            setPlaying(false);
            voiceCommentAudioHandlers.onPause(event);
          }}
          onEnded={(event) => {
            setPlaying(false);
            setCurrent(0);
            voiceCommentAudioHandlers.onEnded(event);
          }}
        />
      ) : null}
    </VoiceNoteFace>
  );
}

/**
 * A voice note in a box with the speed button in its top right corner
 * (comments, reposts). className styles the box; speedClassName places the
 * button inside it (match the box's padding).
 */
export function VoiceNoteWithSpeed({ className = "", speedClassName = "end-2 top-2", ...playerProps }) {
  const [rate, setRate] = useState(1);
  return (
    <div className={`relative ${className}`}>
      {/* Room on the right so the waveform never runs under the button. */}
      <VoiceNotePlayer {...playerProps} rate={rate} className="pe-12" />
      <VoiceSpeedButton rate={rate} onChange={setRate} className={`absolute ${speedClassName}`} />
    </div>
  );
}

/** The "ready to send" row above a chat composer, with a preview player. */
export function VoiceNoteDraft({ dataUrl, seconds = 0, onRemove, removeLabel, className = "" }) {
  const { t } = useI18n();
  return (
    <div className={`flex items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-2 ${className}`}>
      <VoiceNotePlayer src={dataUrl} seed={dataUrl.slice(-64)} durationHint={seconds} tone="light" />
      <p className="sr-only">{t("voiceNotes.ready", { time: formatVoiceTime(seconds) })}</p>
      <button
        type="button"
        onClick={onRemove}
        className="ms-auto grid h-9 w-9 flex-none place-items-center rounded-full bg-white text-slate-500 shadow-sm"
        aria-label={removeLabel || t("voiceNotes.discard")}
      >
        <span aria-hidden="true" className="text-lg leading-none">×</span>
      </button>
    </div>
  );
}
