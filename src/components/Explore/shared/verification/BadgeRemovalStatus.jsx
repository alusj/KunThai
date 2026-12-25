import { useEffect, useState } from "react";
import { Clock3 } from "lucide-react";

import { BADGE_REMOVALS_CHANGED_EVENT, cancelBadgeRemoval, fetchMyBadgeRemovals } from "../../../../Backend/services/explore/badgeRemovalService";
import { shortErrorToast } from "../../../../Backend/services/friendlyErrorService";
import { showToast } from "../../../../Backend/services/toastService";
import { useI18n } from "../../../../i18n";

// Under the owner's own badge: ask for it to be removed, or the request that
// is waiting. Nobody else sees it.
export default function BadgeRemovalStatus({ category = "", credentialId = "", onAsk, className = "" }) {
  const { t } = useI18n();
  const [badges, setBadges] = useState(null);
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    let active = true;
    fetchMyBadgeRemovals().then((list) => { if (active) setBadges(list); }, () => { if (active) setBadges([]); });
    function onChanged(event) { setBadges(event.detail || []); }
    window.addEventListener(BADGE_REMOVALS_CHANGED_EVENT, onChanged);
    return () => {
      active = false;
      window.removeEventListener(BADGE_REMOVALS_CHANGED_EVENT, onChanged);
    };
  }, []);

  const badge = (badges || []).find((item) => (credentialId ? item.credentialId === credentialId : item.category === category)) || null;
  const request = badge?.request;

  if (request?.status === "pending") {
    return (
      <div className={`rounded-xl bg-amber-50 p-3 ${className}`} data-badge-removal-status="pending">
        <p className="flex items-center gap-1.5 text-[13px] font-black text-amber-900"><Clock3 size={14} className="flex-none" /> {t("badgeRemoval.waiting")}</p>
        <p className="mt-0.5 text-[12px] font-medium leading-4 text-amber-900">{t("badgeRemoval.waitingBody")}</p>
        <button
          type="button"
          disabled={cancelling}
          onClick={async () => {
            setCancelling(true);
            try {
              await cancelBadgeRemoval(request.id);
            } catch (problem) {
              showToast(shortErrorToast(problem, t("badgeRemoval.cancelFailed")), "danger");
              fetchMyBadgeRemovals().then(setBadges, () => {});
            } finally {
              setCancelling(false);
            }
          }}
          className="kt-pressable mt-1 min-h-9 text-[13px] font-black text-amber-900 underline disabled:opacity-50"
        >
          {t("badgeRemoval.cancel")}
        </button>
      </div>
    );
  }

  return (
    <div className={className} data-badge-removal-status={request?.status || "none"}>
      {request?.status === "declined" ? (
        <p className="mb-2 text-[12px] font-medium leading-4 text-slate-600">{t("badgeRemoval.declined")}{request.note ? ` ${request.note}` : ""}</p>
      ) : null}
      <button
        type="button"
        disabled={badges === null}
        onClick={() => onAsk?.(badge?.credentialId || "")}
        className="kt-pressable min-h-11 w-full rounded-xl border border-rose-200 bg-white px-3 py-2 text-[13px] font-black text-rose-700 disabled:opacity-50"
      >
        {t("badgeRemoval.ask")}
      </button>
    </div>
  );
}
