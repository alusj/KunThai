import { useId, useState } from "react";
import { LockKeyhole, ShieldCheck } from "lucide-react";

import { NAME_REASON_MAX, nameReasonReady } from "../../../../Backend/services/explore/nameChangeService";
import { useI18n } from "../../../../i18n";
import CenteredModal from "../../../shared/CenteredModal";

// The reason for the new name, with a "?" that explains why it is asked.
export default function NameReasonField({ value, onChange }) {
  const { t } = useI18n();
  const [helpOpen, setHelpOpen] = useState(false);
  const id = useId();
  const short = Boolean(value.trim()) && !nameReasonReady(value);

  return (
    <div className="mt-4">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className="text-sm font-black leading-5 text-slate-950">{t("nameChange.reasonLabel")}</label>
        <button
          type="button"
          onClick={() => setHelpOpen(true)}
          aria-label={t("nameChange.reasonHelpTitle")}
          aria-haspopup="dialog"
          data-name-reason-help
          className="-m-2 grid h-11 w-11 flex-none place-items-center"
        >
          <span aria-hidden="true" className="grid h-6 w-6 place-items-center rounded-full border-2 border-sky-600 text-[13px] font-black leading-none text-sky-700">?</span>
        </button>
      </div>
      <textarea
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={3}
        maxLength={NAME_REASON_MAX}
        placeholder={t("nameChange.reasonExample")}
        className="mt-2 w-full resize-none rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-base leading-6 text-slate-900 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
      />
      <p className={`mt-1 flex justify-between gap-3 text-xs font-semibold ${short ? "text-amber-700" : "text-slate-400"}`}>
        <span>{t("nameChange.reasonShort")}</span>
        <span className="tabular-nums">{value.length}/{NAME_REASON_MAX}</span>
      </p>

      <CenteredModal open={helpOpen} onClose={() => setHelpOpen(false)} maxWidth="max-w-xs" labelledBy={`${id}-help`} quick>
        <div className="text-center" data-name-reason-card>
          <span className="mx-auto grid h-14 w-14 place-items-center rounded-full border border-sky-100 bg-sky-50 text-sky-600"><ShieldCheck size={28} strokeWidth={2.2} /></span>
          <h2 id={`${id}-help`} className="mt-4 text-base font-black leading-6 text-slate-950">{t("nameChange.reasonHelpTitle")}</h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">{t("nameChange.reasonHelp")}</p>
          <p className="mt-3 flex items-start justify-center gap-2 rounded-2xl bg-slate-50 px-3 py-2.5 text-start text-xs font-semibold leading-5 text-slate-600">
            <LockKeyhole size={14} className="mt-0.5 flex-none text-slate-500" /> {t("nameChange.reasonPrivate")}
          </p>
          <button type="button" onClick={() => setHelpOpen(false)} className="mt-5 min-h-12 w-full rounded-2xl bg-slate-950 px-4 py-2 text-sm font-black text-white">{t("nameChange.understood")}</button>
        </div>
      </CenteredModal>
    </div>
  );
}
