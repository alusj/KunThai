// UrMall's "+" when the person has no business workspace: sell one item,
// offer a service, or (business accounts) register a business.
import { ClipboardList, PackagePlus, Store, Tag, Wrench } from "lucide-react";

import { useI18n } from "../../../i18n";
import { t } from "../../../i18n/index.js";
import { PeopleSheet } from "./peopleUi";
import { useMyServiceStatus } from "./peopleHooks";
import ServiceStatusPill from "./ServiceStatusPill";

const ACCENTS = {
  emerald: "border-emerald-200 bg-emerald-50/70 hover:border-emerald-300 [&_.kt-choice-icon]:text-emerald-700 [&_.kt-choice-icon]:ring-emerald-100",
  sky: "border-sky-200 bg-sky-50/70 hover:border-sky-300 [&_.kt-choice-icon]:text-sky-700 [&_.kt-choice-icon]:ring-sky-100",
  amber: "border-amber-200 bg-amber-50/70 hover:border-amber-300 [&_.kt-choice-icon]:text-amber-700 [&_.kt-choice-icon]:ring-amber-100",
  slate: "border-gray-200 bg-white hover:border-gray-300 [&_.kt-choice-icon]:text-gray-700 [&_.kt-choice-icon]:ring-gray-100",
};

function ChoiceRow({ icon: Icon, accent = "slate", title, body, extra = null, badge = 0, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`kt-pressable flex w-full items-center gap-3 rounded-[22px] border-2 p-3.5 text-left shadow-sm shadow-slate-900/[0.04] ${ACCENTS[accent]}`}
    >
      <span className="kt-choice-icon grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-white ring-1">
        <Icon size={20} strokeWidth={2.3} absoluteStrokeWidth />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-base font-black text-slate-950">{title}</span>
        {body ? <span className="mt-0.5 block text-xs font-bold leading-5 text-slate-500">{body}</span> : null}
        {extra}
      </span>
      {badge ? (
        <span className="inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-amber-500 px-1.5 text-xs font-black text-white">{badge}</span>
      ) : null}
    </button>
  );
}

export default function SellChoiceSheet({
  open,
  onClose,
  onSellItem,
  onMyListings,
  onOfferService,
  onServiceJobs,
  onRegisterBusiness,
  canRegisterBusiness = false,
  attentionCount = 0,
  jobsAttentionCount = 0,
}) {
  useI18n();
  // With a Service profile already sent, the row is "My service" and says
  // where it stands (waiting for approval, approved, verified...).
  const myService = useMyServiceStatus();
  return (
    <PeopleSheet open={open} onClose={onClose} labelledBy="urmall-sell-choice-title" eyebrow="UrMall" title={t("urmallPeople.choice.title")}>
      <div className="mt-4 space-y-2">
        <ChoiceRow icon={PackagePlus} accent="emerald" title={t("urmallPeople.choice.sellItem")} body={t("urmallPeople.choice.sellItemBody")} onClick={onSellItem} />
        <ChoiceRow
          icon={Wrench}
          accent="sky"
          title={myService ? t("urmallPeople.choice.myService") : t("urmallPeople.choice.offerService")}
          body={myService ? t("urmallPeople.choice.myServiceBody") : t("urmallPeople.choice.offerServiceBody")}
          extra={myService ? <ServiceStatusPill service={myService} className="mt-1.5" /> : null}
          onClick={onOfferService}
        />
        {canRegisterBusiness ? (
          <ChoiceRow icon={Store} accent="amber" title={t("urmall.header.registerBusiness")} body={t("urmallPeople.choice.registerBody")} onClick={onRegisterBusiness} />
        ) : null}
        <div className="grid grid-cols-2 gap-2 pt-1">
          <button type="button" onClick={onMyListings} className="kt-pressable relative inline-flex h-11 items-center justify-center gap-1.5 rounded-2xl border border-gray-200 bg-white px-3 text-xs font-black text-gray-900">
            <Tag size={15} /> {t("urmallPeople.mine.title")}
            {attentionCount ? <span className="absolute -right-1 -top-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-500 px-1 text-[11px] font-black text-white">{attentionCount}</span> : null}
          </button>
          <button type="button" onClick={onServiceJobs} className="kt-pressable relative inline-flex h-11 items-center justify-center gap-1.5 rounded-2xl border border-gray-200 bg-white px-3 text-xs font-black text-gray-900">
            <ClipboardList size={15} /> {t("urmallPeople.jobs.title")}
            {jobsAttentionCount ? <span className="absolute -right-1 -top-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-500 px-1 text-[11px] font-black text-white">{jobsAttentionCount}</span> : null}
          </button>
        </div>
      </div>
    </PeopleSheet>
  );
}
