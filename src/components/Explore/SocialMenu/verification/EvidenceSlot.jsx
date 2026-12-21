import { useRef, useState } from "react";
import { HiOutlineDocumentText, HiOutlinePaperClip, HiOutlineTrash } from "react-icons/hi2";

import { useI18n } from "../../../../i18n";
import { inlineErrorMessage } from "../../../../Backend/services/friendlyErrorService";
import { removeVerificationEvidence, uploadVerificationEvidence } from "../../../../Backend/services/explore/exploreVerificationService";
import { EVIDENCE_LABEL_KEYS } from "../../../../Backend/services/explore/exploreVerificationModel";
import SelfieCapture from "./SelfieCapture";

function sizeLabel(bytes) {
  const value = Number(bytes) || 0;
  return value >= 1024 * 1024 ? `${(value / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(value / 1024))} KB`;
}

// One kind of document: what is attached, an upload button (or the selfie
// camera), and a remove button while the application can still be edited.
export default function EvidenceSlot({ application, kind, required = false, editable = true, onChange, hint = "" }) {
  const { t } = useI18n();
  const inputRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const files = (application?.evidence || []).filter((item) => item.kind === kind);

  function problemText(problem) {
    if (problem?.code === "evidence_size") return t("verificationApply.fileTooLarge");
    if (problem?.code === "evidence_type") return t("verificationApply.fileType");
    return inlineErrorMessage(problem, t("verificationApply.actionFailed"));
  }

  async function upload(file) {
    if (!file || busy) return;
    setBusy(true);
    setError("");
    try {
      onChange?.(await uploadVerificationEvidence(application.id, kind, file));
    } catch (problem) {
      setError(problemText(problem));
    } finally {
      setBusy(false);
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
              <HiOutlineDocumentText className="flex-none text-slate-500" />
              <span className="min-w-0 flex-1 truncate text-xs font-medium text-slate-700">
                {String(item.mimeType || "").split("/").pop().toUpperCase()} · {sizeLabel(item.sizeBytes)}
              </span>
              {editable ? (
                <button
                  type="button"
                  onClick={() => remove(item)}
                  disabled={busy}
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

      {editable ? (
        <div className="mt-2">
          {busy ? <p className="text-xs font-semibold text-sky-700">{t("verificationApply.uploading")}</p> : null}
          {!busy && kind === "selfie" ? <SelfieCapture disabled={busy} onCapture={upload} /> : null}
          {!busy && kind !== "selfie" ? (
            <>
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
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
