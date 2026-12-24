// The seller's requests screen: what "Open" on a product request notification
// shows. The request it named comes first and is marked; when that one was
// closed or answered meanwhile, the screen says so instead of looking empty.
import { useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";

import { EmptyNote, LoadRetry } from "../people/peopleUi";
import SellerProductRequestItem from "./SellerProductRequestItem";
import { useSellerProductRequests } from "./useSellerProductRequests";
import { PRODUCT_REQUESTS_CONTEXT } from "../../../Backend/services/marketplace/productRequestNotice.js";
import { markProductRequestsSeen } from "../../../Backend/services/marketplace/productRequestNoticeService";
import { setBannerContext } from "../../../Backend/services/notificationBannerService";
import { useI18n } from "../../../i18n";

export default function SellerProductRequestsScreen({ businessId, request = null }) {
  const { t } = useI18n();
  const { items, status, busy, answer, reload } = useSellerProductRequests(businessId);
  const [answeredId, setAnsweredId] = useState("");
  const focusId = request?.requestId || "";

  // This list shows new requests itself, so no banner covers it.
  useEffect(() => {
    setBannerContext(PRODUCT_REQUESTS_CONTEXT, true);
    return () => setBannerContext(PRODUCT_REQUESTS_CONTEXT, false);
  }, []);

  // Seen here: their notices are read, the one that opened this included.
  const listedIds = items.map((item) => item.id).join(",");
  useEffect(() => {
    if (status !== "ready") return;
    markProductRequestsSeen([focusId, ...listedIds.split(",")]).catch(() => {});
  }, [focusId, listedIds, status]);

  if (status === "loading") {
    return (
      <div className="flex justify-center py-16 text-emerald-700" role="status" aria-label={t("urmall.notifications.loadingTitle")}>
        <LoaderCircle size={28} className="animate-spin" aria-hidden="true" />
      </div>
    );
  }
  if (status === "failed") return <LoadRetry onRetry={reload} />;

  const focusGone = Boolean(focusId) && focusId !== answeredId && !items.some((item) => item.id === focusId);
  const ordered = focusId ? [...items].sort((a, b) => (b.id === focusId) - (a.id === focusId)) : items;

  async function answerItem(item, choice) {
    if (await answer(item, choice)) setAnsweredId(item.id);
  }

  return (
    <div className="space-y-4">
      {focusGone ? (
        <p role="status" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm font-bold text-amber-900">
          {t("productRequests.requestGone")}
        </p>
      ) : null}
      {ordered.length ? (
        <>
          {/* Here in full: the top bar cuts it to one line. */}
          <p className="text-sm font-semibold leading-6 text-slate-600">{t("productRequests.sellerBody")}</p>
          <ul className="space-y-3">
            {ordered.map((item) => (
              <SellerProductRequestItem key={item.id} item={item} busy={busy} focused={item.id === focusId} onAnswer={answerItem} />
            ))}
          </ul>
        </>
      ) : (
        <EmptyNote title={t("productRequests.sellerEmpty")} />
      )}
    </div>
  );
}
