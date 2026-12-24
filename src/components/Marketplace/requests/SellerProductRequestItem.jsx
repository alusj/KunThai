// One buyer request as a shop sees it: what is wanted, how far away, and the
// two answers; after "I have it", the buyer's number. Used by the dashboard
// card and the requests screen.
import { useEffect, useRef } from "react";
import { MessageCircle, PackageSearch, Phone } from "lucide-react";

import { productRequestDaysLeft, telLink, whatsappLink } from "../../../Backend/services/marketplace/productRequestRules.js";
import { resizedImageUrl } from "../../../Backend/lib/imageProxy";
import { useI18n } from "../../../i18n";

export default function SellerProductRequestItem({ item, busy = "", focused = false, onAnswer }) {
  const { t } = useI18n();
  const rowRef = useRef(null);
  const days = productRequestDaysLeft(item.expiresAt);
  const has = item.answer === "have";

  // The request a notification named.
  useEffect(() => {
    if (focused) rowRef.current?.scrollIntoView({ block: "nearest" });
  }, [focused]);

  return (
    <li
      ref={rowRef}
      className={`rounded-xl border p-3 ${focused ? "border-emerald-400 bg-emerald-50/60 ring-2 ring-emerald-100" : "border-gray-100 bg-gray-50/70"}`}
    >
      <div className="flex gap-3">
        <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white text-gray-400">
          {item.photoUrl ? (
            <img src={resizedImageUrl(item.photoUrl, { width: 140, quality: 70 })} alt="" className="h-full w-full object-cover" />
          ) : (
            <PackageSearch size={22} />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-black text-gray-950">{item.productName}</p>
          <p className="truncate text-xs font-bold text-gray-500">{item.category}</p>
          <p className="mt-0.5 text-xs font-semibold text-gray-500">
            {[
              item.distanceKm != null ? t("productRequests.kmAway", { km: item.distanceKm }) : "",
              item.areaLabel || "",
              days > 0 ? t("productRequests.daysLeft", { days }) : t("productRequests.lastDay"),
            ].filter(Boolean).join(" · ")}
          </p>
        </div>
      </div>
      {has ? (
        <div className="mt-3 rounded-lg bg-emerald-50 p-2.5">
          <p className="text-[11px] font-black uppercase text-emerald-700">{t("productRequests.buyerPhone")}</p>
          <p className="mt-0.5 font-black text-gray-950" dir="ltr">{item.phone}</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <a href={telLink(item.phone)} className="kt-pressable inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 text-xs font-black text-white">
              <Phone size={15} /> {t("productRequests.call")}
            </a>
            <a
              href={whatsappLink(item.phone, t("productRequests.whatsappText", { name: item.productName }))}
              target="_blank"
              rel="noreferrer"
              className="kt-pressable inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-white text-xs font-black text-emerald-700"
            >
              <MessageCircle size={15} /> WhatsApp
            </a>
          </div>
        </div>
      ) : (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => onAnswer(item, "dont_have")}
            className="kt-pressable h-10 rounded-xl border border-gray-200 bg-white text-xs font-black text-gray-800 disabled:opacity-50"
          >
            {t("productRequests.iDontHaveIt")}
          </button>
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => onAnswer(item, "have")}
            className="kt-pressable h-10 rounded-xl bg-emerald-600 text-xs font-black text-white disabled:opacity-50"
          >
            {t("productRequests.iHaveIt")}
          </button>
        </div>
      )}
    </li>
  );
}
