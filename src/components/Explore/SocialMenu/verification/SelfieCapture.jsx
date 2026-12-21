import { useEffect, useRef, useState } from "react";
import { HiOutlineCamera, HiOutlineArrowPath } from "react-icons/hi2";

import { useI18n } from "../../../../i18n";

// Takes a selfie with the front camera (web and the app's WebView), or falls
// back to choosing a photo. Returns a JPEG File through onCapture. An
// officer compares it with the document by eye; this is not liveness
// detection and the screen never says it is.
export default function SelfieCapture({ disabled = false, onCapture }) {
  const { t } = useI18n();
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const fileRef = useRef(null);
  const [mode, setMode] = useState("idle"); // idle | live | preview | unavailable
  const [preview, setPreview] = useState(null); // { url, file }

  function stopStream() {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }

  const previewUrlRef = useRef("");
  previewUrlRef.current = preview?.url || "";

  // Leaving the screen turns the camera off and frees the preview.
  useEffect(() => () => {
    stopStream();
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
  }, []);

  async function startCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
      setMode("unavailable");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 1280 } }, audio: false });
      streamRef.current = stream;
      setMode("live");
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      });
    } catch {
      setMode("unavailable");
    }
  }

  function capture() {
    const video = videoRef.current;
    if (!video?.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    // Un-mirror: the live view is mirrored like a mirror, the photo is not.
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) return;
      stopStream();
      const file = new File([blob], `selfie-${Date.now()}.jpg`, { type: "image/jpeg" });
      setPreview({ url: URL.createObjectURL(blob), file });
      setMode("preview");
    }, "image/jpeg", 0.9);
  }

  function retake() {
    if (preview?.url) URL.revokeObjectURL(preview.url);
    setPreview(null);
    startCamera();
  }

  function confirm() {
    if (!preview?.file) return;
    onCapture?.(preview.file);
    if (preview.url) URL.revokeObjectURL(preview.url);
    setPreview(null);
    setMode("idle");
  }

  function pickFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) onCapture?.(file);
  }

  return (
    <div className="space-y-2">
      {mode === "live" ? (
        <div className="overflow-hidden rounded-2xl bg-slate-950">
          <video ref={videoRef} playsInline muted className="aspect-[3/4] w-full -scale-x-100 object-cover" />
          <div className="flex justify-center p-3">
            <button
              type="button"
              onClick={capture}
              className="kt-pressable h-11 rounded-full bg-white px-5 text-sm font-semibold text-slate-950"
            >
              {t("verificationApply.takeSelfie")}
            </button>
          </div>
        </div>
      ) : null}

      {mode === "preview" && preview ? (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <img src={preview.url} alt="" className="aspect-[3/4] w-full object-cover" />
          <div className="grid grid-cols-2 gap-2 p-3">
            <button type="button" onClick={retake} className="kt-pressable h-11 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700">
              <HiOutlineArrowPath className="mr-1 inline" /> {t("verificationApply.retake")}
            </button>
            <button type="button" onClick={confirm} disabled={disabled} className="kt-pressable h-11 rounded-xl bg-slate-950 text-sm font-semibold text-white disabled:opacity-60">
              {t("verificationApply.usePhoto")}
            </button>
          </div>
        </div>
      ) : null}

      {mode === "idle" || mode === "unavailable" ? (
        <div className="flex flex-wrap gap-2">
          {mode === "idle" ? (
            <button
              type="button"
              onClick={startCamera}
              disabled={disabled}
              className="kt-pressable inline-flex h-10 items-center gap-2 rounded-xl bg-slate-950 px-4 text-sm font-semibold text-white disabled:opacity-60"
            >
              <HiOutlineCamera /> {t("verificationApply.takeSelfie")}
            </button>
          ) : (
            <p className="w-full text-xs font-medium text-amber-700">{t("verificationApply.cameraUnavailable")}</p>
          )}
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={disabled}
            className="kt-pressable inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 disabled:opacity-60"
          >
            {t("verificationApply.chooseFile")}
          </button>
          <input ref={fileRef} type="file" accept="image/*" capture="user" className="hidden" onChange={pickFile} />
        </div>
      ) : null}
    </div>
  );
}
