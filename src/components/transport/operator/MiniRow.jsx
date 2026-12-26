import { uiText as translateUi, useI18n as useUiLocale } from "../../../i18n/index.js";

export default function MiniRow({ label, value, stacked = false }) {
  useUiLocale();
  // Stacked rows carry long free text (full pickup/drop-off addresses): the
  // label sits above the value so a wrapped address never runs over it.
  if (stacked) {
    return (
      <div className="flex min-w-0 flex-col gap-1.5 rounded-2xl border border-gray-100 px-4 py-3">
        <span className="text-xs font-black uppercase tracking-wide text-gray-400">{translateUi(label)}</span>
        <span className="break-words text-sm font-black leading-6 text-gray-950">{value}</span>
      </div>
    );
  }
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl border border-gray-100 px-3 py-3">
      <span className="shrink-0 text-sm font-semibold text-gray-500">{translateUi(label)}</span>
      <span className="min-w-0 break-words text-right text-sm font-black text-gray-950">{value}</span>
    </div>
  );
}
