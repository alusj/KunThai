// The item or service a "From people" / Services chat or shared post is about.
// Tapping it opens the listing or the provider in UrMall.
import { ChevronRight, Store, Wrench } from "lucide-react";

import { resizedImageUrl } from "../../../Backend/lib/imageProxy";
import { requestMarketplaceScreen } from "../../../Backend/services/notificationBannerService";
import { formatCurrency } from "../../../Backend/utils/formatCurrency";
import { t } from "../../../i18n/index.js";

export default function UrMallChatCard({ card, mine = false, variant = "chat" }) {
  if (!card?.id) return null;
  const service = card.kind === "service";
  const Icon = service ? Wrench : Store;
  const post = variant === "post";
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        requestMarketplaceScreen(service ? "service-provider" : "people-listing", service ? { providerId: card.id } : { listingId: card.id });
      }}
      className={`flex w-full min-w-0 items-center gap-2.5 text-left ${
        post
          ? "rounded-2xl border border-emerald-100 bg-emerald-50/60 p-2.5 transition hover:border-emerald-200"
          : `mb-2 rounded-2xl p-2 ${mine ? "bg-white/10" : "bg-white"}`
      }`}
    >
      <span className={`flex ${post ? "h-16 w-16" : "h-12 w-12"} shrink-0 items-center justify-center overflow-hidden rounded-xl ${mine ? "bg-white/10 text-white" : "bg-white text-emerald-700"}`}>
        {card.imageUrl ? <img src={resizedImageUrl(card.imageUrl, { width: 160, quality: 70 })} alt="" className="h-full w-full object-cover" /> : <Icon size={20} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block text-[10px] font-black uppercase tracking-[0.14em] ${mine ? "text-white/60" : "text-emerald-700"}`}>
          {service ? t("urmallPeople.chat.cardService") : t("urmallPeople.chat.cardItem")}
        </span>
        <span className={`block truncate text-sm font-black ${post ? "text-slate-950" : ""}`}>{card.title}</span>
        {card.price != null && !service ? (
          <span className={`block text-xs font-black ${mine ? "text-white/80" : "text-gray-600"}`}>{formatCurrency(card.price, card.currency || undefined)}</span>
        ) : null}
      </span>
      {post ? (
        <span className="inline-flex shrink-0 items-center gap-0.5 text-xs font-black text-emerald-700">
          {t("urmallPeople.chat.openInUrMall")}
          <ChevronRight size={14} />
        </span>
      ) : null}
    </button>
  );
}
