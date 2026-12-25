import { AlertTriangle, BadgeCheck, Clock, PencilLine, Store } from "lucide-react";

import { useSellerOverview } from "../../../../../../Backend/hooks/useSellerOverview";
import { resizedImageUrl } from "../../../../../../Backend/lib/imageProxy";
import { useI18n, t } from "../../../../../../i18n";
import { uiText as translateUi } from "../../../../../../i18n/index.js";
import Photo from "../../../../../shared/Photo";

function getVerificationTone(status, verified) {
  const value = String(status || "").toLowerCase();
  if (verified || ["verified", "recommended"].includes(value)) {
    return {
      icon: BadgeCheck,
      label: t("urmall.verification.verifiedLabel"),
      className: "border-emerald-300/30 bg-emerald-400/15 text-emerald-100",
    };
  }
  if (["pending", "submitted", "under_review", "pending_review", "in_review"].includes(value)) {
    return {
      icon: Clock,
      label: t("urmall.biz.menu.verificationPending"),
      className: "border-amber-300/30 bg-amber-300/15 text-amber-100",
    };
  }
  return {
    icon: AlertTriangle,
    label: t("urmall.verification.notVerifiedLabel"),
    className: "border-red-300/30 bg-red-400/15 text-red-100",
  };
}

export default function SellerDrawerProfile({ onOpenProfile }) {
  useI18n();
  const { business, health, storeStatus, loading } = useSellerOverview();

  if (loading) return null;

  if (!business) {
    return null;
  }

  const statusLabel = storeStatus?.open ? t("urmall.biz.menu.storeOpen") : t("urmall.biz.menu.storeClosed");
  const verification = getVerificationTone(business.verificationStatus, business.verified);
  const VerificationIcon = verification.icon;

  return (
    <button
      type="button"
      onClick={onOpenProfile}
      className="kt-touchable mx-4 mt-4 w-[calc(100%-2rem)] rounded-2xl bg-gradient-to-br from-gray-950 via-gray-900 to-emerald-950 p-4 text-left text-white shadow-lg shadow-gray-950/15 transition hover:from-gray-900"
    >
      <div className="flex items-center gap-3">
        <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white/10 text-sm font-black">
          {business.logoUrl ? (
            <Photo
              src={resizedImageUrl(business.logoUrl, { width: 112, quality: 70 })}
              alt=""
              className="h-full w-full object-cover"
            />
          ) : (
            business.logoInitials || <Store size={22} />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <p className="truncate text-base font-black">{business.name}</p>
            {business.verified ? (
              <BadgeCheck className="shrink-0 text-emerald-300" size={17} />
            ) : null}
          </div>
          <p className="mt-1 truncate text-sm font-semibold text-white/70">
            {business.category || t("urmall.biz.menu.businessProfile")}
          </p>
          <p className="mt-1 truncate text-xs font-semibold text-white/55">
            {business.location || statusLabel}
          </p>
          <span className={`mt-2 inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-black ${verification.className}`}>
            <VerificationIcon size={13} strokeWidth={2.5} />
            <span className="truncate">{business.verificationLabel || verification.label}</span>
          </span>
        </div>

        <span className="inline-flex shrink-0 items-center gap-1 self-start rounded-full bg-white px-3 py-1.5 text-xs font-black text-gray-950 shadow-sm">
          <PencilLine size={13} strokeWidth={2.5} />
          {t("profile.edit")}
        </span>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2 text-xs font-bold">
        <span className="rounded-lg bg-white/10 px-3 py-2">
          {translateUi(statusLabel)}
        </span>
        <span className="rounded-lg bg-white/10 px-3 py-2">
          {t("urmall.biz.menu.percentReady", { score: health?.score ?? 0 })}
        </span>
      </div>
    </button>
  );
}
