// The buyer's product requests: what was asked, how many shops it went to,
// and the shops that said "I have it" (open the shop from there).
import { useCallback, useEffect, useState } from "react";
import { PackageSearch, Plus, Store } from "lucide-react";

import { EmptyNote, InlineError, LoadRetry, PeoplePanel, primaryButtonClass, secondaryButtonClass } from "../people/peopleUi";
import {
  PRODUCT_REQUESTS_CHANGED_EVENT,
  closeProductRequest,
  fetchMyProductRequests,
} from "../../../Backend/services/marketplace/productRequestService";
import { productRequestDaysLeft } from "../../../Backend/services/marketplace/productRequestRules.js";
import { openMarketplaceSeller } from "../../../Backend/services/ai/aiEntityNavigation";
import { NATIVE_PUSH_RECEIVED_EVENT } from "../../../Backend/services/nativePushLogic.js";
import { resizedImageUrl } from "../../../Backend/lib/imageProxy";
import { showToast } from "../../../Backend/services/toastService";
import { shortErrorToast } from "../../../Backend/services/friendlyErrorService";
import { useI18n } from "../../../i18n";
import Photo from "../../shared/Photo";

const STATUS_TONE = {
  open: "bg-emerald-50 text-emerald-700",
  closed: "bg-gray-100 text-gray-600",
  expired: "bg-amber-50 text-amber-700",
};

export default function MyProductRequestsScreen({ open, focusId = "", onClose, onNewRequest }) {
  const { t } = useI18n();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [closing, setClosing] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setItems(await fetchMyProductRequests());
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    load();
    // A shop's "I have it" arrives as a notification: reload on it, and when
    // the app comes back to the front.
    const reload = () => load();
    const onVisible = () => {
      if (!document.hidden) load();
    };
    window.addEventListener(PRODUCT_REQUESTS_CHANGED_EVENT, reload);
    window.addEventListener(NATIVE_PUSH_RECEIVED_EVENT, reload);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener(PRODUCT_REQUESTS_CHANGED_EVENT, reload);
      window.removeEventListener(NATIVE_PUSH_RECEIVED_EVENT, reload);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load, open]);

  // The request a notification named comes first.
  const ordered = focusId ? [...items].sort((a, b) => (a.id === focusId ? -1 : b.id === focusId ? 1 : 0)) : items;

  async function close(item) {
    setClosing(item.id);
    try {
      await closeProductRequest(item.id);
      showToast(t("productRequests.closedToast"), "success");
      setItems((current) => current.map((row) => (row.id === item.id ? { ...row, status: "closed" } : row)));
    } catch (err) {
      showToast(shortErrorToast(err, t("productRequests.toastFailed")), "danger");
    } finally {
      setClosing("");
    }
  }

  return (
    <PeoplePanel
      open={open}
      onClose={onClose}
      title={t("productRequests.myRequests")}
      subtitle={t("productRequests.myRequestsBody")}
      historyKey="urmall-product-requests"
      zClass="z-[1280]"
      footer={(
        <button type="button" onClick={onNewRequest} className={`${primaryButtonClass} w-full`}>
          <Plus size={17} /> {t("productRequests.formTitle")}
        </button>
      )}
    >
      <div className="mx-auto max-w-2xl space-y-3 p-4">
        {failed && !items.length ? <LoadRetry onRetry={load} /> : null}
        {!loading && !failed && !items.length ? (
          <EmptyNote title={t("productRequests.emptyMine")} body={t("productRequests.cantFindBody")} />
        ) : null}
        {ordered.map((item) => {
          const days = productRequestDaysLeft(item.expiresAt);
          const status = item.status || "open";
          const haveIt = Array.isArray(item.haveIt) ? item.haveIt : [];
          return (
            <article key={item.id} className={`rounded-2xl border bg-white p-3 shadow-sm ${item.id === focusId ? "border-emerald-300" : "border-gray-200"}`}>
              <div className="flex gap-3">
                <span className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-gray-100 text-gray-400">
                  {item.photoUrl ? (
                    <Photo src={resizedImageUrl(item.photoUrl, { width: 160, quality: 70 })} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <PackageSearch size={24} />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="truncate font-black text-gray-950">{item.productName}</p>
                    <span className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-black ${STATUS_TONE[status] || STATUS_TONE.open}`}>
                      {t(`productRequests.status${status.charAt(0).toUpperCase()}${status.slice(1)}`)}
                    </span>
                  </div>
                  <p className="truncate text-xs font-bold text-gray-500">{item.category}</p>
                  <p className="mt-1 text-xs font-semibold text-gray-500">
                    {t("productRequests.sentTo", { count: Number(item.sentCount || 0) })}
                    {status === "open" ? ` · ${days > 0 ? t("productRequests.daysLeft", { days }) : t("productRequests.lastDay")}` : ""}
                  </p>
                </div>
              </div>

              {haveIt.length ? (
                <ul className="mt-3 space-y-2">
                  {haveIt.map((shop) => (
                    <li key={shop.businessId} className="flex items-center gap-3 rounded-xl bg-emerald-50/70 p-2">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white text-emerald-700">
                        {shop.logoUrl ? <Photo src={resizedImageUrl(shop.logoUrl, { width: 96, quality: 70 })} alt="" className="h-full w-full object-cover" /> : <Store size={17} />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-black text-gray-950">{shop.name}</p>
                        <p className="text-xs font-bold text-emerald-700">
                          {t("productRequests.hasIt")}
                          {shop.distanceKm != null ? ` · ${t("productRequests.kmAway", { km: shop.distanceKm })}` : ""}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onClose?.();
                          window.setTimeout(() => openMarketplaceSeller({ id: shop.businessId }), 0);
                        }}
                        className="kt-pressable h-9 shrink-0 rounded-xl bg-emerald-600 px-3 text-xs font-black text-white"
                      >
                        {t("productRequests.openShop")}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : status === "open" ? (
                <p className="mt-3 rounded-xl bg-gray-50 px-3 py-2 text-xs font-bold text-gray-500">{t("productRequests.waiting")}</p>
              ) : null}

              {status === "open" ? (
                <button type="button" disabled={closing === item.id} onClick={() => close(item)} className={`${secondaryButtonClass} mt-3 h-10 w-full`}>
                  {t("productRequests.closeRequest")}
                </button>
              ) : null}
            </article>
          );
        })}
        {failed && items.length ? <InlineError message={t("productRequests.errorLoad")} /> : null}
      </div>
    </PeoplePanel>
  );
}
