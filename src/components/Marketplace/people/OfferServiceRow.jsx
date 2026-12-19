// A slim row on the person's own profile: their Service profile lives in
// UrMall, this only points there.
import { ChevronRight, Wrench } from "lucide-react";

import { requestMarketplaceScreen } from "../../../Backend/services/notificationBannerService";
import { guardGuestAction } from "../../../Backend/services/guestModeService";
import { useI18n } from "../../../i18n";
import { t } from "../../../i18n/index.js";
import { useMyServiceStatus } from "./peopleHooks";
import ServiceStatusPill from "./ServiceStatusPill";

export default function OfferServiceRow() {
  useI18n();
  const myService = useMyServiceStatus();
  return (
    <button
      type="button"
      onClick={() => {
        if (guardGuestAction("offer", "service")) return;
        requestMarketplaceScreen("service-profile");
      }}
      className="kt-pressable flex w-full items-center gap-3 rounded-2xl border border-sky-100 bg-white p-3 text-left shadow-sm hover:border-sky-200 hover:bg-sky-50/40"
    >
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-sky-50 text-sky-700 ring-1 ring-sky-100">
        <Wrench size={18} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-black text-gray-950">{myService ? t("urmallPeople.choice.myService") : t("urmallPeople.profileRow.title")}</span>
        {myService ? (
          <ServiceStatusPill service={myService} className="mt-1" />
        ) : (
          <span className="block truncate text-xs font-semibold text-gray-500">{t("urmallPeople.profileRow.body")}</span>
        )}
      </span>
      <ChevronRight size={18} className="shrink-0 text-gray-400" />
    </button>
  );
}
