import { useEffect, useRef, useState } from "react";
import { HiOutlineArrowPath, HiOutlineDocumentText, HiOutlinePaperClip, HiOutlineTrash, HiOutlineVideoCamera } from "react-icons/hi2";

import { useI18n } from "../../../../i18n";
import { inlineErrorMessage } from "../../../../Backend/services/friendlyErrorService";
import { removeVerificationEvidence, uploadVerificationEvidence } from "../../../../Backend/services/explore/exploreVerificationService";
import { EVIDENCE_LABEL_KEYS } from "../../../../Backend/services/explore/exploreVerificationModel";
import SelfieCapture from "./SelfieCapture";
import SelfieVideoCapture from "./SelfieVideoCapture";

function sizeLabel(bytes) {
  const value = Number(bytes) || 0;
  return value >= 1024 * 1024 ? `${(value / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(value / 1024))} KB`;
}

// The file on its way, shown the moment it is chosen or recorded: its picture,
// how far along it is, and "Try again" with the same file if it fails.
function UploadCard({ upload, onRetry, t }) {
  const percent = Math.max(3, Math.round(upload.progress * 100));
  const type = String(upload.file.type || "");
  return (
    <div role="status" data-upload={upload.failed ? "failed" : "uploading"} className="mt-2 flex items-center gap-3 rounded-xl bg-slate-50 p-2">
      <span className="relative grid h-14 w-14 flex-none place-items-center overflow-hidden rounded-lg bg-slate-200 text-xl text-slate-500">
        {type.startsWith("video/") ? <video src={`${upload.url}#t=0.1`} muted playsInline preload="auto" className="h-full w-full object-cover" />
          : type.startsWith("image/") ? <img src={upload.url} alt="" className="h-full w-full object-cover" />
            : <HiOutlineDocumentText />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2 text-xs font-bold">
          <span className={`truncate ${upload.failed ? "text-rose-700" : "text-sky-700"}`}>{t(upload.failed ? "exploreMessagesFix.actionFailedToast" : "verificationApply.uploading")}</span>
          {upload.failed ? null : <span className="tabular-nums text-slate-600">{percent}%</span>}
        </span>
        {upload.failed ? (
          <button type="button" onClick={onRetry} className="kt-pressable mt-1.5 inline-flex min-h-8 items-center gap-1 rounded-lg bg-white px-3 text-xs font-bold text-slate-800 ring-1 ring-slate-200">
            <HiOutlineArrowPath /> {t("exploreSettingsFix.retry")}
          </button>
        ) : (
          <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-slate-200">
            <span className="block h-full rounded-full bg-[#2583EF] transition-[width] duration-300 ease-out" style={{ width: `${percent}%` }} />
          </span>
        )}
      </span>
    </div>
  );
}

// One kind of document: what is attached, an upload button (or the selfie
// camera), and a remove button while the application can still be edited.
export default function EvidenceSlot({ application, kind, required = false, editable = true, onChange, hint = "" }) {
  const { t } = useI18n();
  const inputRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(null); // { file, url, progress, failed }
  const urlRef = useRef("");
  const files = (application?.evidence || []).filter((item) => item.kind === kind);
  const video = kind === "selfie_video";
  const uploading = Boolean(sending && !sending.failed);

  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);

  function problemText(problem) {
    if (problem?.code === "evidence_size") return t("verificationApply.fileTooLarge");
    if (problem?.code === "evidence_type") return t("verificationApply.fileType");
    return inlineErrorMessage(problem, t("verificationApply.actionFailed"));
  }

  function clearSending() {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = "";
    setSending(null);
  }

  async function upload(file) {
    if (!file || busy || uploading) return;
    setError("");
    // On screen first, work after: they see it is being saved at once.
    if (!sending || sending.file !== file) {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = URL.createObjectURL(file);
    }
    setSending({ file, url: urlRef.current, progress: 0, failed: false });
    const onProgress = (progress) => setSending((current) => (current?.file === file ? { ...current, progress: Math.max(current.progress, progress) } : current));
    try {
      onChange?.(await uploadVerificationEvidence(application.id, kind, file, { onProgress }));
      clearSending();
    } catch (problem) {
      setError(problemText(problem));
      // Another try with the same file only helps when the upload broke off.
      if (problem?.code || /expired/i.test(String(problem?.message))) clearSending();
      else setSending((current) => (current ? { ...current, failed: true } : current));
    }
  }

  async function remove(item) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      onChange?.(await removeVerificationEvidence(item));
    } catch (problem) {
      setError(problemText(problem));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-3" data-evidence-slot={kind}>
      <p className="text-sm font-semibold text-slate-900">
        {t(`verificationApply.${EVIDENCE_LABEL_KEYS[kind] || "evOther"}`)}
        {required ? <span className="text-rose-600"> *</span> : null}
      </p>
      {hint ? <p className="mt-0.5 text-xs font-medium leading-5 text-slate-500">{hint}</p> : null}

      {files.length ? (
        <ul className="mt-2 space-y-1.5">
          {files.map((item) => (
            <li key={item.id} className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2">
              {video ? <HiOutlineVideoCamera className="flex-none text-slate-500" /> : <HiOutlineDocumentText className="flex-none text-slate-500" />}
              <span className="min-w-0 flex-1 truncate text-xs font-medium text-slate-700">
                {String(item.mimeType || "").split("/").pop().toUpperCase()} · {sizeLabel(item.sizeBytes)}
              </span>
              {editable ? (
                <button
                  type="button"
                  onClick={() => remove(item)}
                  disabled={busy || uploading}
                  aria-label={t("verificationApply.remove")}
                  className="kt-pressable grid h-8 w-8 flex-none place-items-center rounded-full text-slate-500 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
                >
                  <HiOutlineTrash />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {sending ? <UploadCard upload={sending} t={t} onRetry={() => upload(sending.file)} /> : null}

      {editable ? (
        <div className="mt-2">
          {!uploading && kind === "selfie" ? <SelfieCapture disabled={busy} onCapture={upload} /> : null}
          {!uploading && video ? <SelfieVideoCapture applicationId={application.id} onCapture={upload} /> : null}
          {!uploading && !video && kind !== "selfie" ? (
            <>
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                disabled={busy}
                className="kt-pressable inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700"
              >
                <HiOutlinePaperClip /> {t("verificationApply.chooseFile")}
              </button>
              <input
                ref={inputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  upload(file);
                }}
              />
            </>
          ) : null}
        </div>
      ) : null}
      {error ? <p role="alert" className="mt-2 text-xs font-semibold text-rose-700">{error}</p> : null}
    </div>
  );
}
