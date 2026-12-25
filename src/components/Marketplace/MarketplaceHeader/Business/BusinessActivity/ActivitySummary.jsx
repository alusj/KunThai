import { useI18n, t } from "../../../../../i18n";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../../../i18n/index.js";

export default function ActivitySummary({ summary }) {
  useI18n();
  return (
    <div className="grid grid-cols-3 gap-2">
      <SummaryItem label={t("urmall.biz.actv.total")} value={summary.total} />
      <SummaryItem label={t("urmall.biz.actv.action")} value={summary.needsAction} />
      <SummaryItem label={t("urmall.biz.actv.warnings")} value={summary.warnings} />
    </div>
  );
}

function SummaryItem({ label, value }) {
  useUiLocale();
  return (
    <div className="flex min-w-0 flex-col justify-between rounded-lg bg-gray-50 px-2.5 py-3">
      <p className="text-[10px] font-black uppercase leading-4 text-gray-400 [overflow-wrap:anywhere]">{translateUi(label)}</p>
      <p className="mt-1 text-xl font-black text-gray-950">{value}</p>
    </div>
  );
}
