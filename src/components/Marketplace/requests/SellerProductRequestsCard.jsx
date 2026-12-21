// Seller dashboard: buyers looking for a product in this shop's category.
// "I have it" tells the buyer and shows their number; "I don't have it"
// sends nothing and takes the request off the list. Nothing shows when no
// request is open.
import { useCallback, useEffect, useState } from "react";
import { MessageCircle, PackageSearch, Phone } from "lucide-react";

import {
  PRODUCT_REQUESTS_CHANGED_EVENT,
  answerProductRequest,
  fetchBusinessProductRequests,
} from "../../../Backend/services/marketplace/productRequestService";
import { productRequestDaysLeft, telLink, whatsappLink } from "../../../Backend/services/marketplace/productRequestRules.js";
import { NATIVE_PUSH_RECEIVED_EVENT } from "../../../Backend/services/nativePushLogic.js";
import { resizedImageUrl } from "../../../Backend/lib/imageProxy";
import { showToast } from "../../../Backend/services/toastService";
import { shortErrorToast } from "../../../Backend/services/friendlyErrorService";
import { useI18n } from "../../../i18n";

export default function SellerProductRequestsCard({ businessId }) {
  const { t } = useI18n();
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    if (!businessId) {
      setItems([]);
      return;
    }
    try {
      setItems(await fetchBusinessProductRequests(businessId));
    } catch {
      // The card stays as it was; the next visit or notice tries again.
    }
  }, [businessId]);

  useEffect(() => {
    load();
    const onPush = (event) => {
      const kind = String(event?.detail?.kind || "");
      if (kind.startsWith("urmall_product_request") || String(event?.detail?.route || "").startsWith("urmall:business")) load();
    };
    const onVisible = () => {
      if (!document.hidden) load();
    };
    window.addEventListener(PRODUCT_REQUESTS_CHANGED_EVENT, load);
    window.addEventListener(NATIVE_PUSH_RECEIVED_EVENT, onPush);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener(PRODUCT_REQUESTS_CHANGED_EVENT, load);
      window.removeEventListener(NATIVE_PUSH_RECEIVED_EVENT, onPush);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  async function answer(item, choice) {
    setBusy(`${item.id}:${choice}`);
    try {
      const result = await answerProductRequest(item.id, businessId, choice);
      setItems((current) => (choice === "dont_have"
        ? current.filter((row) => row.id !== item.id)
        : current.map((row) => (row.id === item.id ? { ...row, answer: "have", phone: result.phone } : row))));
    } catch (err) {
      showToast(shortErrorToast(err, t("productRequests.errorGeneric")), "danger");
      load();
    } finally {
      setBusy("");
    }
  }

  if (!items.length) return null;

  return (
    <section className="rounded-2xl border border-emerald-100 bg-white p-4 shadow-sm" aria-labelledby="seller-product-requests-title">
      <h3 id="seller-product-requests-title" className="text-base font-black text-gray-950">{t("productRequests.sellerTitle")}</h3>
      <p className="mt-0.5 text-xs font-semibold text-gray-500">{t("productRequests.sellerBody")}</p>
      <ul className="mt-3 space-y-3">
        {items.map((item) => {
          const days = productRequestDaysLeft(item.expiresAt);
          const has = item.answer === "have";
          return (
            <li key={item.id} className="rounded-xl border border-gray-100 bg-gray-50/70 p-3">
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
                    onClick={() => answer(item, "dont_have")}
                    className="kt-pressable h-10 rounded-xl border border-gray-200 bg-white text-xs font-black text-gray-800 disabled:opacity-50"
                  >
                    {t("productRequests.iDontHaveIt")}
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={() => answer(item, "have")}
                    className="kt-pressable h-10 rounded-xl bg-emerald-600 text-xs font-black text-white disabled:opacity-50"
                  >
                    {t("productRequests.iHaveIt")}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
