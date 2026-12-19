// Where my Service profile stands, shown on the buttons that open it:
// "Waiting for approval", "Approved" (+ "Verified" with a certified
// service), "Paused", "Needs changes", "Not sent yet".
import { CheckCircle2, Clock3, PauseCircle, ShieldCheck, TriangleAlert, PencilLine } from "lucide-react";

import { useI18n } from "../../../i18n";
import { t } from "../../../i18n/index.js";

const LOOKS = {
  pending_review: { icon: Clock3, className: "bg-amber-100 text-amber-900 ring-amber-200" },
  live: { icon: CheckCircle2, className: "bg-emerald-100 text-emerald-900 ring-emerald-200" },
  paused: { icon: PauseCircle, className: "bg-gray-100 text-gray-800 ring-gray-200" },
  rejected: { icon: TriangleAlert, className: "bg-red-100 text-red-900 ring-red-200" },
  draft: { icon: PencilLine, className: "bg-gray-100 text-gray-800 ring-gray-200" },
};

function Pill({ icon: Icon, className, children }) {
  return (
    <span className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] font-black ring-1 ${className}`}>
      <Icon size={12} strokeWidth={2.6} aria-hidden="true" />
      {children}
    </span>
  );
}

export default function ServiceStatusPill({ service, className = "" }) {
  useI18n();
  if (!service?.status) return null;
  const look = LOOKS[service.status] || LOOKS.draft;
  return (
    <span className={`inline-flex flex-wrap items-center gap-1 ${className}`}>
      <Pill icon={look.icon} className={look.className}>{t(`urmallPeople.serviceBadge.${LOOKS[service.status] ? service.status : "draft"}`)}</Pill>
      {service.verified && service.status === "live" ? (
        <Pill icon={ShieldCheck} className="bg-sky-100 text-sky-900 ring-sky-200">{t("urmallPeople.serviceBadge.verified")}</Pill>
      ) : null}
    </span>
  );
}
