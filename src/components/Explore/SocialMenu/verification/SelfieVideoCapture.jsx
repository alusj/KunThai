import { useCallback, useEffect, useRef, useState } from "react";
import { HiOutlineArrowPath, HiOutlineVideoCamera } from "react-icons/hi2";

import { useI18n } from "../../../../i18n";
import { inlineErrorMessage } from "../../../../Backend/services/friendlyErrorService";
import { haptics } from "../../../../Backend/services/feedbackService";
import { requestVideoInstruction } from "../../../../Backend/services/explore/exploreVerificationService";
import { VIDEO_SECONDS } from "../../../../Backend/services/explore/exploreVerificationModel";
import { pickRecorderMimeType } from "../../../../Backend/services/media/videoTrimService";
import { announceVoiceCapture } from "../../../shared/voice/voiceAudioSession";

// An instruction left waiting this long is asked for again before recording.
const INSTRUCTION_FRESH_MS = 5 * 60 * 1000;

/**
 * The short selfie video. Recorded here only (no gallery), for an
 * instruction the server picks at random, so it cannot be prepared before.
 * It records small on purpose: about 1 MB. An officer watches it; this is
 * not automatic liveness detection and the screen never says it is.
 */
export default function SelfieVideoCapture({ applicationId, onCapture }) {
  const { t } = useI18n();
  const v = (key) => t(`verificationApply.${key}`);
  const [mode, setMode] = useState("idle"); // idle | opening | ready | recording | preview
  const [instruction, setInstruction] = useState(null);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(null); // { url, file }
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const recorderRef = useRef(null);
  const timerRef = useRef(0);
  const askedAtRef = useRef(0);
  const aliveRef = useRef(true);
  const previewUrlRef = useRef("");

  const release = useCallback(() => {
    window.clearTimeout(timerRef.current);
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder && recorder.state !== "inactive") {
      recorder.onstop = null;
      recorder.stop();
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  const dropPreview = useCallback(() => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = "";
    setPreview(null);
  }, []);

  // Leaving the screen or the app turns the camera off.
  useEffect(() => {
    aliveRef.current = true;
    function onHidden() {
      if (document.visibilityState !== "hidden" || !streamRef.current) return;
      release();
      setMode("idle");
    }
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      aliveRef.current = false;
      document.removeEventListener("visibilitychange", onHidden);
      release();
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    };
  }, [release]);

  // The live picture is drawn once its element is on screen.
  useEffect(() => {
    if (mode !== "ready" || !videoRef.current || videoRef.current.srcObject === streamRef.current) return;
    videoRef.current.srcObject = streamRef.current;
    videoRef.current.play().catch(() => {});
  }, [mode]);

  async function open() {
    dropPreview();
    setError("");
    setMode("opening");
    try {
      if (!navigator.mediaDevices?.getUserMedia || !pickRecorderMimeType()) throw Object.assign(new Error("camera"), { camera: true });
      announceVoiceCapture();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24, max: 30 } },
        audio: true,
      }).catch(() => { throw Object.assign(new Error("camera"), { camera: true }); });
      if (!aliveRef.current) { stream.getTracks().forEach((track) => track.stop()); return; }
      streamRef.current = stream;
      const next = await requestVideoInstruction(applicationId);
      if (!aliveRef.current || streamRef.current !== stream) return;
      askedAtRef.current = Date.now();
      setInstruction(next);
      setMode("ready");
    } catch (problem) {
      if (!aliveRef.current) return;
      release();
      setMode("idle");
      setError(problem?.camera ? v("videoUnavailable") : inlineErrorMessage(problem, v("actionFailed")));
    }
  }

  function record() {
    const stream = streamRef.current;
    if (!stream) return;
    if (Date.now() - askedAtRef.current > INSTRUCTION_FRESH_MS) {
      release();
      open();
      return;
    }
    const chunks = [];
    const recorder = new MediaRecorder(stream, {
      mimeType: pickRecorderMimeType(),
      videoBitsPerSecond: 800_000,
      audioBitsPerSecond: 48_000,
    });
    recorderRef.current = recorder;
    recorder.ondataavailable = (event) => { if (event.data?.size) chunks.push(event.data); };
    recorder.onstop = () => {
      const type = String(recorder.mimeType || chunks[0]?.type || "").includes("mp4") ? "video/mp4" : "video/webm";
      release();
      if (!aliveRef.current) return;
      const file = new File(chunks, `selfie-video-${Date.now()}.${type === "video/mp4" ? "mp4" : "webm"}`, { type });
      if (!file.size) { setMode("idle"); setError(v("actionFailed")); return; }
      haptics.light("explore");
      previewUrlRef.current = URL.createObjectURL(file);
      setPreview({ url: previewUrlRef.current, file });
      setMode("preview");
    };
    recorder.start(500);
    haptics.light("explore");
    setMode("recording");
    timerRef.current = window.setTimeout(() => { if (recorder.state !== "inactive") recorder.stop(); }, VIDEO_SECONDS * 1000);
  }

  function use() {
    const { file } = preview || {};
    if (!file) return;
    dropPreview();
    setMode("idle");
    onCapture?.(file);
  }

  const live = mode === "ready" || mode === "recording";
  return (
    <div className="space-y-2" data-selfie-video={mode}>
      {live ? (
        <div className="overflow-hidden rounded-2xl bg-slate-950">
          <div className="px-4 py-3 text-center text-white">
            <p className="text-sm font-bold leading-5">{v(instruction?.turn === "right" ? "videoTurnRight" : "videoTurnLeft")}</p>
            <p dir="ltr" className="mt-1 text-[32px] font-black leading-9 tracking-[0.35em] ps-[0.35em]" data-video-digits>{instruction?.digits}</p>
          </div>
          <video ref={videoRef} playsInline muted autoPlay className="aspect-[3/4] w-full -scale-x-100 object-cover" />
          <div className="h-1.5 bg-white/15">
            {mode === "recording" ? <div className="kt-video-countdown h-full bg-rose-500" style={{ animationDuration: `${VIDEO_SECONDS}s` }} /> : null}
          </div>
          <div className="flex h-[68px] items-center justify-center">
            {mode === "recording" ? (
              <span role="status" className="flex items-center gap-2 text-sm font-bold text-white">
                <span className="h-3 w-3 animate-pulse rounded-full bg-rose-500" aria-hidden="true" /> {v("videoRecording")}
              </span>
            ) : (
              <button type="button" onClick={record} className="kt-pressable flex h-11 items-center gap-2 rounded-full bg-white px-5 text-sm font-bold text-slate-950">
                <span className="h-3.5 w-3.5 rounded-full bg-rose-600" aria-hidden="true" /> {v("startRecording")}
              </button>
            )}
          </div>
        </div>
      ) : null}

      {mode === "preview" && preview ? (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <video src={preview.url} controls playsInline className="aspect-[3/4] w-full bg-slate-950 object-cover" />
          <div className="grid grid-cols-2 gap-2 p-3">
            <button type="button" onClick={open} className="kt-pressable min-h-11 rounded-xl border border-slate-200 px-2 text-sm font-semibold text-slate-700">
              <HiOutlineArrowPath className="me-1 inline" /> {v("retake")}
            </button>
            <button type="button" onClick={use} className="kt-pressable min-h-11 rounded-xl bg-slate-950 px-2 text-sm font-semibold text-white">{v("useVideo")}</button>
          </div>
        </div>
      ) : null}

      {mode === "idle" || mode === "opening" ? (
        <button
          type="button"
          onClick={open}
          disabled={mode === "opening"}
          className="kt-pressable inline-flex h-10 items-center gap-2 rounded-xl bg-slate-950 px-4 text-sm font-semibold text-white disabled:opacity-60"
        >
          <HiOutlineVideoCamera className={mode === "opening" ? "animate-pulse" : ""} /> {v("recordVideo")}
        </button>
      ) : null}
      {error ? <p role="alert" className="text-xs font-semibold text-rose-700">{error}</p> : null}
    </div>
  );
}
