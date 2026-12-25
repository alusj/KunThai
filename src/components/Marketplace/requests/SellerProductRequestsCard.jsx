// Seller dashboard: buyers looking for a product in this shop's category.
// "I have it" tells the buyer and shows their number; "I don't have it"
// sends nothing and takes the request off the list. Every buyer's request is
// its own row, unanswered ones first and newest on top; the dashboard shows
// the first few and "See all" opens the rest. Nothing shows when no request
// is open.
import { ChevronRight } from "lucide-react";

import SellerProductRequestItem, { RequestMenuButton } from "./SellerProductRequestItem";
import SellerProductRequestActions from "./SellerProductRequestActions";
import { useSellerProductRequests } from "./useSellerProductRequests";
import { useI18n } from "../../../i18n";

const SHOWN_ON_DASHBOARD = 3;

export default function SellerProductRequestsCard({ businessId, onSeeAll }) {
  const { t } = useI18n();
  const { items, busy, leaving, answer, remove } = useSellerProductRequests(businessId);

  if (!items.length) return null;

  const single = items.length === 1;

  return (
    <SellerProductRequestActions answer={answer} remove={remove}>
      {({ openMenu, openPhoto }) => (
        <section className="overflow-hidden rounded-2xl border border-emerald-100 bg-white shadow-sm" aria-labelledby="seller-product-requests-title">
          <div className="flex items-start gap-3 px-4 pt-4">
            <div className="min-w-0 flex-1">
              <h3 id="seller-product-requests-title" className="flex items-center gap-2 text-base font-black text-gray-950">
                <span className="min-w-0">{t("productRequests.sellerTitle")}</span>
                {single ? null : (
                  <span className="inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-emerald-600 px-1.5 text-xs font-black text-white">{items.length}</span>
                )}
              </h3>
              <p className="mt-0.5 text-xs font-semibold text-gray-500">{t("productRequests.sellerBody")}</p>
            </div>
            {/* One request: its button sits in the card's corner. Several: each has its own. */}
            {single ? <RequestMenuButton item={items[0]} onOpen={openMenu} className="-mr-1 -mt-1" /> : null}
          </div>
          <ul className={`divide-y divide-gray-100 ${single ? "" : "mt-3 border-t border-gray-100"}`}>
            {items.slice(0, SHOWN_ON_DASHBOARD).map((item) => (
              <SellerProductRequestItem
                key={item.id}
                item={item}
                busy={busy === item.id}
                leaving={leaving.has(item.id)}
                showMenu={!single}
                onAnswer={answer}
                onMenu={openMenu}
                onPhoto={openPhoto}
              />
            ))}
          </ul>
          {items.length > SHOWN_ON_DASHBOARD ? (
            <button
              type="button"
              onClick={onSeeAll}
              className="kt-pressable flex h-12 w-full items-center justify-center gap-1 border-t border-gray-100 text-sm font-black text-emerald-700 hover:bg-emerald-50"
            >
              {t("productRequests.seeAll", { count: items.length })}
              <ChevronRight size={17} className="rtl:rotate-180" aria-hidden="true" />
            </button>
          ) : null}
        </section>
      )}
    </SellerProductRequestActions>
  );
}
