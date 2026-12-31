import { useCallback, useEffect, useRef, useState } from "react";

import { haptics } from "../../../Backend/services/feedbackService";
import { t } from "../../../i18n/index";
import { boostVoiceStream, voiceConstraints } from "./voiceBoost";
import { pickVoiceMimeType } from "./voiceNoteModel";
import { createVoiceRecorder } from "./voiceRecorderCore";
import { openVoiceMicrophone } from "./voiceAudioSession";

const MAX_SECONDS = 5 * 60;
const IDLE = { phase: "idle", paused: false, seconds: 0, stream: null };
const FAILED = { blocked: "voiceNotes.micBlocked", unsupported: "voiceNotes.notSupported", short: "voiceNotes.tooShort" };

function readBlobAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Unable to read the recording."));
    reader.readAsDataURL(blob);
  });
}

function createRecorder(stream) {
  const mimeType = pickVoiceMimeType((type) => MediaRecorder.isTypeSupported?.(type));
  try {
    return mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
  } catch {
    return new MediaRecorder(stream);
  }
}

function voiceRecordingSupported() {
  return typeof navigator !== "undefined"
    && Boolean(navigator.mediaDevices?.getUserMedia)
    && typeof MediaRecorder !== "undefined";
}

/**
 * The one voice recorder of the app: chats, comments, posts and Your Voice. It
 * answers on the tap (voiceRecorderCore.js), records in the most widely
 * playable format the device offers (MP4/AAC before WebM), stops by itself at
 * maxSeconds, and hands back the note.
 *
 * recording is true from the tap on; starting while the microphone is still
 * opening; saving between Stop and the finished note.
 *
 * onRecorded({ blob, dataUrl, mimeType, seconds }) runs after a recording is
 * kept (dataUrl only without `file`); onError(message, error, reason) gets a
 * translated, user-facing reason; onSilence(on) quietens what else is playing.
 */
export function useVoiceRecorder({ boost = false, file = false, maxSeconds = MAX_SECONDS, module = "messages", onActivity, onError, onRecorded, onSilence } = {}) {
  const [state, setState] = useState(IDLE);
  const coreRef = useRef(null);
  const phaseRef = useRef("idle");
  const callbacksRef = useRef({});
  callbacksRef.current = { onActivity, onError, onRecorded, onSilence };

  const core = useCallback(() => {
    coreRef.current ||= createVoiceRecorder({
      openMicrophone: () => openVoiceMicrophone(voiceConstraints()),
      createRecorder,
      boost: boost ? boostVoiceStream : null,
      maxSeconds,
      onChange: (next) => {
        // The phone answers the finger, not the microphone.
        const before = phaseRef.current;
        phaseRef.current = next.phase;
        if (before === "idle" && next.phase === "opening") haptics.recordStart(module);
        else if ((before === "opening" || before === "recording") && (next.phase === "saving" || next.phase === "idle")) haptics.recordStop(module);
        setState(next);
      },
      onBegin: () => callbacksRef.current.onActivity?.("recording"),
      onEnd: () => callbacksRef.current.onActivity?.("active"),
      onFail: (reason, error) => callbacksRef.current.onError?.(t(FAILED[reason]), error, reason),
      onSaved: async (note) => {
        const dataUrl = file ? "" : await readBlobAsDataUrl(note.blob);
        if (coreRef.current) callbacksRef.current.onRecorded?.({ ...note, dataUrl });
      },
      onSilence: (on) => callbacksRef.current.onSilence?.(on),
    });
    return coreRef.current;
  }, [boost, file, maxSeconds, module]);

  // Leaving the screen mid-recording throws the recording away.
  useEffect(() => () => {
    const leaving = coreRef.current;
    coreRef.current = null;
    leaving?.dispose();
  }, []);

  const start = useCallback(() => {
    if (voiceRecordingSupported()) core().start();
    else callbacksRef.current.onError?.(t(FAILED.unsupported), null, "unsupported");
  }, [core]);
  const stop = useCallback(() => coreRef.current?.stop(), []);
  const discard = useCallback(() => coreRef.current?.stop({ discard: true }), []);

  return {
    supported: voiceRecordingSupported(),
    recording: state.phase === "opening" || state.phase === "recording",
    starting: state.phase === "opening",
    saving: state.phase === "saving",
    paused: state.paused,
    seconds: state.seconds,
    stream: state.stream,
    start,
    stop,
    discard,
    pause: useCallback(() => coreRef.current?.pause(), []),
    resume: useCallback(() => coreRef.current?.resume(), []),
    // By the recorder's own state, not by what was last drawn.
    toggle: () => ((coreRef.current?.state.phase || "idle") === "idle" ? start() : stop()),
  };
}
