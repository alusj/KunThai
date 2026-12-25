// The seller's requests screen: what "Open" on a product request notification
// and "See all" on the dashboard show. Every buyer's request, the unanswered
// ones first, then the ones this shop has. The request a notification named
// comes first and is marked; when that one was closed or answered meanwhile,
// the screen says so instead of looking empty.
import { useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";

import { EmptyNote, LoadRetry } from "../people/peopleUi";
import SellerProductRequestItem from "./SellerProductRequestItem";
import SellerProductRequestActions from "./SellerProductRequestActions";
import { useSellerProductRequests } from "./useSellerProductRequests";
import { PRODUCT_REQUESTS_CONTEXT } from "../../../Backend/services/marketplace/productRequestNotice.js";
import { markProductRequestsSeen } from "../../../Backend/services/marketplace/productRequestNoticeService";
import { setBannerContext } from "../../../Backend/services/notificationBannerService";
import { useI18n } from "../../../i18n";

export default function SellerProductRequestsScreen({ businessId, request = null }) {
  const { t } = useI18n();
  const { items, status, busy, leaving, answer, remove, reload } = useSellerProductRequests(businessId);
  const [answeredId, setAnsweredId] = useState("");
  // Answered or removed here: not "no longer open".
  function answerItem(item, choice) {
    setAnsweredId(item.id);
    return answer(item, choice);
  }
  function removeItem(item, options) {
    setAnsweredId(item.id);
    return remove(item, options);
  }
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
  // One answered on this visit stays where it is, now with the buyer's number.
  const waits = (item) => item.answer !== "have" || item.answeredHere;
  const groups = [
    { id: "waiting", title: t("productRequests.waitingTitle"), rows: ordered.filter(waits), count: ordered.filter((item) => item.answer !== "have").length },
    { id: "have", title: t("productRequests.answeredTitle"), rows: ordered.filter((item) => !waits(item)) },
  ].filter((group) => group.rows.length);

  return (
    <div className="space-y-4">
      {focusGone ? (
        <p role="status" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm font-bold text-amber-900">
          {t("productRequests.requestGone")}
        </p>
      ) : null}
      {ordered.length ? (
        <SellerProductRequestActions answer={answerItem} remove={removeItem}>
          {({ openMenu, openPhoto }) => (
            <>
              {/* Here in full: the top bar cuts it to one line. */}
              <p className="text-sm font-semibold leading-6 text-slate-600">{t("productRequests.sellerBody")}</p>
              {groups.map((group) => (
                <section key={group.id} aria-labelledby={`seller-requests-${group.id}`} className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
                  <h2 id={`seller-requests-${group.id}`} className="flex items-center justify-between gap-3 border-b border-gray-100 px-4 py-3 text-sm font-black text-gray-950">
                    <span className="min-w-0">{group.title}</span>
                    <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-black text-emerald-700">{group.count ?? group.rows.length}</span>
                  </h2>
                  <ul className="divide-y divide-gray-100">
                    {group.rows.map((item) => (
                      <SellerProductRequestItem
                        key={item.id}
                        item={item}
                        busy={busy === item.id}
                        focused={item.id === focusId}
                        leaving={leaving.has(item.id)}
                        onAnswer={answerItem}
                        onMenu={openMenu}
                        onPhoto={openPhoto}
                      />
                    ))}
                  </ul>
                </section>
              ))}
            </>
          )}
        </SellerProductRequestActions>
      ) : (
        <EmptyNote title={t("productRequests.sellerEmpty")} />
      )}
    </div>
  );
}
