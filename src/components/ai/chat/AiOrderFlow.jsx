import { lazy, Suspense } from "react";
import { Package, ShoppingBag } from "lucide-react";

import {
  cancelOrderPicker,
  chooseOrderOption,
  editOrderAnswer,
  orderText,
  setOrderFlowServices,
  submitOrderPickedLocation,
  useOrderFlow,
} from "../../../Backend/services/ai/orderFlow";
import { openKaiOrder } from "../../../Backend/services/ai/aiEntityNavigation";
import {
  fetchBuyerDeliveryAddresses,
  fetchBuyerProductDetail,
} from "../../../Backend/services/marketplace/buyerMarketplaceService";
import { getOnboardingProfile } from "../../../Backend/services/onboardingService";
import { resizedImageUrl } from "../../../Backend/lib/imageProxy";
import {
  findPreferredBuyerAddress,
  mergeRemoteBuyerAddresses,
  readBuyerAddressList,
  writeBuyerAddressList,
} from "../../Marketplace/shared/buyerAddressPreferences";
import { mapSavedAddressToOrder } from "../../Marketplace/shared/orderAddressFill";
import { getAddressCategoryLabel, getAddressText } from "../../shared/savedAddresses/savedAddressModel";
import { formatInternationalPhone } from "../../../data/globalCountryProfiles";
import { getLocale, t } from "../../../i18n";
import { useI18n as useUiLocale } from "../../../i18n/index.js";
import { KaiCheckCard, KaiChoices, KaiThread } from "./KaiSession";
import Photo from "../../shared/Photo";

// KAI — the guided UrMall order, shown inside the chat as a route of stops:
// each answered question, the one KAI is waiting on, and what is left. Options
// are buttons, and free answers are typed in the normal chat box. The last
// step opens UrMall's own order form, filled in; the buyer sends it from there.

const AiTripPinPicker = lazy(() => import("./AiTripPinPicker"));

// The buyer's saved delivery addresses, as the order form lists them: the
// preferred one first.
async function loadOrderAddresses() {
  let list = readBuyerAddressList();
  try {
    list = mergeRemoteBuyerAddresses(await fetchBuyerDeliveryAddresses());
    writeBuyerAddressList(list);
  } catch {
    // The addresses on this phone are still offered.
  }
  const preferred = findPreferredBuyerAddress(list);
  const ordered = preferred ? [preferred, ...list.filter((address) => address !== preferred)] : list;
  return ordered
    .filter((address) => getAddressText(address))
    .map((address) => ({ label: getAddressCategoryLabel(address), text: getAddressText(address), fill: mapSavedAddressToOrder(address) }));
}

setOrderFlowServices({
  locale: getLocale,
  completeLabel: () => t("urmall.detail.completeOrder"),
  // A restaurant meal comes from UrMall's meals catalog, already in the shape
  // its order form uses; a shop product is loaded fresh, as its screen does.
  loadProduct: (product) => (product.isVertical ? product : fetchBuyerProductDetail(product.id)),
  loadAddresses: loadOrderAddresses,
  loadProfile: () => getOnboardingProfile(),
  // Shown and kept with its country code; a number that doesn't fit the
  // country is left as typed so KAI asks for it again.
  cleanPhone: (phone) => formatInternationalPhone(phone),
  openOrder: ({ product, order }) => openKaiOrder({ product, order, listing: product.kaiListing || null }),
});

function ProductCard({ card }) {
  useUiLocale();
  return (
    <div className="kai-card mt-3 flex items-center gap-3 rounded-2xl p-2">
      <span className="grid h-14 w-14 flex-none place-items-center overflow-hidden rounded-xl bg-white text-slate-400">
        {card.image ? (
          <Photo src={resizedImageUrl(card.image, { width: 112, quality: 70 })} alt="" loading="lazy" className="h-full w-full object-cover" />
        ) : (
          <Package size={18} />
        )}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-black text-slate-900">{card.name}</span>
        <span className="flex items-baseline gap-1.5">
          <span className="text-sm font-black text-emerald-700">{card.price}</span>
          {card.oldPrice ? <span className="text-[11px] font-bold text-slate-400 line-through">{card.oldPrice}</span> : null}
        </span>
        {card.seller ? <span className="block truncate text-[11px] font-semibold text-slate-500">{card.seller}</span> : null}
      </span>
    </div>
  );
}

export default function AiOrderFlow() {
  useUiLocale();
  const flow = useOrderFlow();
  if (!flow.transcript.length && !flow.busy) return null;
  const question = flow.active && !flow.busy && !flow.picker ? flow.question : null;
  const checking = question?.step === "summary";
  // Only the summary that is still waiting for an answer can be changed.
  const liveSummaryId = checking ? [...flow.transcript].reverse().find((entry) => entry.card?.type === "summary")?.id : null;

  return (
    <div data-kai-order-flow>
      <KaiThread
        transcript={flow.transcript}
        waiting={Boolean(question)}
        busy={flow.active ? flow.busy : ""}
        renderCard={(entry) => {
          if (entry.card?.type === "product") return <ProductCard card={entry.card} />;
          if (entry.card?.type === "summary") {
            return (
              <KaiCheckCard
                title={orderText("summaryTitle")}
                rows={entry.card.rows}
                editable={entry.id === liveSummaryId}
                onEdit={editOrderAnswer}
                changeLabel={(row) => `${orderText("change")}: ${row}`}
              />
            );
          }
          return null;
        }}
      >
        {question ? (
          <KaiChoices
            options={question.options}
            final={checking}
            onChoose={chooseOrderOption}
            iconFor={(option) => (option.primary ? ShoppingBag : null)}
          />
        ) : null}
      </KaiThread>

      {flow.active && flow.picker ? (
        <Suspense fallback={null}>
          <AiTripPinPicker
            picker={flow.picker}
            mode="delivery"
            onPicked={submitOrderPickedLocation}
            onClose={cancelOrderPicker}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
