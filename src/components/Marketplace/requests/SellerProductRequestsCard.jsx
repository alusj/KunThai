// Seller dashboard: buyers looking for a product in this shop's category.
// "I have it" tells the buyer and shows their number; "I don't have it"
// sends nothing and takes the request off the list. Nothing shows when no
// request is open.
import SellerProductRequestItem from "./SellerProductRequestItem";
import { useSellerProductRequests } from "./useSellerProductRequests";
import { useI18n } from "../../../i18n";

export default function SellerProductRequestsCard({ businessId }) {
  const { t } = useI18n();
  const { items, busy, answer } = useSellerProductRequests(businessId);

  if (!items.length) return null;

  return (
    <section className="rounded-2xl border border-emerald-100 bg-white p-4 shadow-sm" aria-labelledby="seller-product-requests-title">
      <h3 id="seller-product-requests-title" className="text-base font-black text-gray-950">{t("productRequests.sellerTitle")}</h3>
      <p className="mt-0.5 text-xs font-semibold text-gray-500">{t("productRequests.sellerBody")}</p>
      <ul className="mt-3 space-y-3">
        {items.map((item) => <SellerProductRequestItem key={item.id} item={item} busy={busy} onAnswer={answer} />)}
      </ul>
    </section>
  );
}
