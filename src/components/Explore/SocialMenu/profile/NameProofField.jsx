import { useRef, useState } from "react";
import { FileText, ImageIcon, LockKeyhole, Paperclip, X } from "lucide-react";

import { useEarlyUploads } from "../../../../Backend/hooks/useEarlyUploads";
import { NAME_PROOF_ACCEPT, NAME_PROOF_MAX, nameProofProblem, startNameProof } from "../../../../Backend/services/explore/nameChangeProof";
import { useI18n } from "../../../../i18n";

// Up to 2 photos or PDFs that show why the name changed. Nobody has to.
export default function NameProofField({ files, onChange }) {
  const { t } = useI18n();
  const inputRef = useRef(null);
  const [problem, setProblem] = useState("");
  useEarlyUploads(files.map((file) => [file, startNameProof]));

  function add(event) {
    const picked = Array.from(event.target.files || []);
    event.target.value = "";
    if (!picked.length) return;
    const bad = picked.map(nameProofProblem).find(Boolean) || "";
    setProblem(bad);
    const good = picked.filter((file) => !nameProofProblem(file));
    if (good.length) onChange([...files, ...good].slice(0, NAME_PROOF_MAX));
  }

  return (
    <div className="mt-3" data-name-proof>
      <p className="text-sm font-black leading-5 text-slate-950">{t("nameChange.proofLabel")}</p>
      <p className="mt-0.5 text-xs font-semibold leading-5 text-slate-500">{t("nameChange.proofHint")}</p>
      {files.length ? (
        <ul className="mt-2 space-y-1.5">
          {files.map((file, index) => {
            const Icon = file.type === "application/pdf" ? FileText : ImageIcon;
            return (
              <li key={`${file.name}-${file.size}-${file.lastModified}`} className="flex items-center gap-2 rounded-2xl bg-slate-100 ps-3">
                <Icon size={16} className="flex-none text-slate-500" />
                <span className="min-w-0 flex-1 truncate text-xs font-semibold text-slate-700">{file.name}</span>
                <button type="button" onClick={() => { setProblem(""); onChange(files.filter((_, at) => at !== index)); }} aria-label={t("nameChange.proofRemove", { name: file.name })} className="grid h-11 w-11 flex-none place-items-center text-slate-500">
                  <X size={16} />
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {files.length < NAME_PROOF_MAX ? (
        <button type="button" onClick={() => inputRef.current?.click()} className="mt-2 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-slate-300 px-4 text-sm font-black text-slate-800">
          <Paperclip size={16} /> {t("nameChange.proofAdd")}
        </button>
      ) : null}
      <input ref={inputRef} type="file" multiple accept={NAME_PROOF_ACCEPT} onChange={add} className="hidden" />
      {problem ? <p role="alert" className="mt-1.5 text-xs font-semibold text-rose-700">{t(problem === "size" ? "nameChange.proofSize" : "nameChange.proofType")}</p> : null}
      <p className="mt-2 flex items-start gap-1.5 text-xs font-semibold leading-5 text-slate-500">
        <LockKeyhole size={13} className="mt-1 flex-none" /> {t("nameChange.proofPrivate")}
      </p>
    </div>
  );
}
