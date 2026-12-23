import { useRef, useState } from "react";
import { HiOutlinePhoto, HiOutlineTrash } from "react-icons/hi2";

import { useI18n } from "../../../../i18n";
import { inlineErrorMessage } from "../../../../Backend/services/friendlyErrorService";
import { removeVerificationEvidence, uploadVerificationEmblem } from "../../../../Backend/services/explore/exploreVerificationService";
import { EMBLEM_TYPES, emblemOf, emblemUrl } from "../../../../Backend/services/explore/verificationEmblem";

// The optional small picture (logo) for business, private and NGO accounts.
export default function EmblemField({ application, editable, onChange }) {
  const { t } = useI18n();
  const s = (key) => t(`verificationSectors.${key}`);
  const inputRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const current = emblemOf(application);

  async function run(action) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      onChange?.(await action());
    } catch (problem) {
      if (problem?.code === "emblem_small") setError(s("pictureSmall"));
      else if (problem?.code === "emblem_type") setError(s("pictureType"));
      else setError(inlineErrorMessage(problem, t("verificationApply.actionFailed")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-start gap-3" data-emblem-field>
      <span className="grid h-14 w-14 flex-none place-items-center overflow-hidden rounded-xl border border-slate-200 bg-slate-50 text-xl text-slate-400">
        {current ? <img src={emblemUrl(current.storagePath)} alt="" className="h-full w-full bg-white object-contain" /> : <HiOutlinePhoto aria-hidden="true" />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-semibold text-slate-800">{s("picture")}</p>
        <p className="mt-0.5 text-xs font-medium leading-5 text-slate-500">{s("pictureHint")}</p>
        {editable ? (
          <div className="mt-2 flex items-center gap-2">
            <button type="button" disabled={busy} onClick={() => inputRef.current?.click()} className="kt-pressable h-10 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 disabled:opacity-60">
              {busy ? t("verificationApply.uploading") : s(current ? "pictureChange" : "pictureAdd")}
            </button>
            {current ? (
              <button type="button" disabled={busy} onClick={() => run(() => removeVerificationEvidence(current))} aria-label={t("verificationApply.remove")} className="kt-pressable grid h-10 w-10 place-items-center rounded-xl text-slate-500 disabled:opacity-60">
                <HiOutlineTrash />
              </button>
            ) : null}
            <input
              ref={inputRef}
              type="file"
              accept={EMBLEM_TYPES.join(",")}
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) run(() => uploadVerificationEmblem(application.id, file));
              }}
            />
          </div>
        ) : null}
        {error ? <p role="alert" className="mt-2 text-xs font-semibold text-rose-700">{error}</p> : null}
      </div>
    </div>
  );
}
