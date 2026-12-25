// One buyer request as a shop sees it: what is wanted, how far away and when,
// and the two answers; after "I have it", the buyer's number. The ... button
// opens what else can be done with it (SellerProductRequestList).
import { useEffect, useRef } from "react";
import { MessageCircle, MoreHorizontal, PackageSearch, Phone } from "lucide-react";

import { daysLeftKey, productRequestDaysLeft, telLink, whatsappLink } from "../../../Backend/services/marketplace/productRequestRules.js";
import { formatRelativeTime } from "../../../Backend/services/explore/time.js";
import { resizedImageUrl } from "../../../Backend/lib/imageProxy";
import { useI18n } from "../../../i18n";
import Photo from "../../shared/Photo";

export function RequestMenuButton({ item, onOpen, className = "" }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-label={t("productRequests.moreOptions", { name: item.productName })}
      onClick={() => onOpen(item)}
      className={`kt-touchable flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-700 shadow-sm transition hover:border-emerald-200 hover:bg-emerald-50 hover:text-emerald-700 ${className}`}
    >
      <MoreHorizontal size={20} strokeWidth={2.8} aria-hidden="true" />
    </button>
  );
}

export default function SellerProductRequestItem({ item, busy = false, focused = false, leaving = false, showMenu = true, onAnswer, onMenu, onPhoto }) {
  const { t } = useI18n();
  const rowRef = useRef(null);
  const days = productRequestDaysLeft(item.expiresAt);
  const has = item.answer === "have";
  const photo = item.photoUrl
    ? <Photo src={resizedImageUrl(item.photoUrl, { width: 160, quality: 70 })} alt="" className="h-full w-full object-cover" />
    : <PackageSearch size={24} aria-hidden="true" />;
  // The ... button sits beside the first two lines; the others run full width.
  const besideMenu = showMenu ? "pe-11" : "";
  const photoBox = "flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-gray-100 text-gray-400";

  // The request a notification named.
  useEffect(() => {
    if (focused) rowRef.current?.scrollIntoView({ block: "nearest" });
  }, [focused]);

  return (
    // The row folds away when it is removed, so the ones below glide up.
    <li
      ref={rowRef}
      inert={leaving ? "true" : undefined}
      className={`grid transition-all duration-300 ease-out motion-reduce:transition-none ${leaving ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100"}`}
    >
      <div className="min-h-0 overflow-hidden">
        <div className={`px-4 py-3.5 ${focused ? "bg-emerald-50/70" : ""}`}>
          <div className="relative flex gap-3">
            {item.photoUrl ? (
              <button type="button" onClick={() => onPhoto(item)} aria-label={t("productRequests.viewPhoto")} className={`kt-pressable ${photoBox}`}>
                {photo}
              </button>
            ) : <span className={photoBox}>{photo}</span>}
            <div className="min-w-0 flex-1">
              <p className={`line-clamp-2 break-words font-black leading-5 text-gray-950 ${besideMenu}`}>{item.productName}</p>
              {item.category ? <p className={`mt-0.5 truncate text-xs font-bold text-emerald-700 ${besideMenu}`}>{item.category}</p> : null}
              {/* Where the buyer is, on its own line: it tells two buyers apart. */}
              <p className="mt-0.5 truncate text-xs font-bold text-gray-700">
                {[
                  item.distanceKm != null ? t("productRequests.kmAway", { km: item.distanceKm }) : "",
                  item.areaLabel || "",
                ].filter(Boolean).join(" · ")}
              </p>
              <p className="mt-0.5 truncate text-xs font-semibold text-gray-500">
                {[
                  formatRelativeTime(item.createdAt),
                  t(`productRequests.${daysLeftKey(days)}`, { days }),
                ].join(" · ")}
              </p>
            </div>
            {showMenu ? <RequestMenuButton item={item} onOpen={onMenu} className="absolute -right-1 top-0 rtl:-left-1 rtl:right-auto" /> : null}
          </div>

          {has ? (
            <div className="mt-3 rounded-xl bg-emerald-50 p-2.5">
              <p className="text-[11px] font-black uppercase text-emerald-700">{t("productRequests.buyerPhone")}</p>
              <p className="mt-0.5 font-black text-gray-950"><bdi dir="ltr">{item.phone}</bdi></p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <a href={telLink(item.phone)} className="kt-pressable inline-flex h-10 min-w-0 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-2 text-xs font-black text-white">
                  <Phone size={15} aria-hidden="true" /> {t("productRequests.call")}
                </a>
                <a
                  href={whatsappLink(item.phone, t("productRequests.whatsappText", { name: item.productName }))}
                  target="_blank"
                  rel="noreferrer"
                  className="kt-pressable inline-flex h-10 min-w-0 items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-white px-2 text-xs font-black text-emerald-700"
                >
                  <MessageCircle size={15} aria-hidden="true" /> WhatsApp
                </a>
              </div>
            </div>
          ) : (
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => onAnswer(item, "dont_have")}
                className="kt-pressable min-h-10 rounded-xl border border-gray-200 bg-white px-2 text-xs font-black text-gray-800 disabled:opacity-50"
              >
                {t("productRequests.iDontHaveIt")}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onAnswer(item, "have")}
                className="kt-pressable min-h-10 rounded-xl bg-emerald-600 px-2 text-xs font-black text-white disabled:opacity-50"
              >
                {t("productRequests.iHaveIt")}
              </button>
            </div>
          )}
        </div>
      </div>
    </li>
  );
}
