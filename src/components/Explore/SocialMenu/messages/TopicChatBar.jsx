// The item or service a UrMall / Services chat is about, pinned under the
// chat's header. Tapping it opens the item or the provider in UrMall.
import { ChevronRight, Store, Wrench } from "lucide-react";

import { resizedImageUrl } from "../../../../Backend/lib/imageProxy";
import { requestMarketplaceScreen } from "../../../../Backend/services/notificationBannerService";
import { topicTitle } from "../../../../Backend/services/explore/topicChatText.js";
import { formatCurrency } from "../../../../Backend/utils/formatCurrency";
import { t } from "../../../../i18n/index.js";
import { useI18n as useUiLocale } from "../../../../i18n/index.js";
import Photo from "../../../shared/Photo";

export default function TopicChatBar({ conversation }) {
  useUiLocale();
  if (!conversation?.topicKind || !conversation.topicId) return null;
  const service = conversation.topicKind === "service";
  const Icon = service ? Wrench : Store;
  const topic = conversation.topic || {};
  const price = !service && topic.price != null ? formatCurrency(topic.price, topic.currency || undefined) : "";

  return (
    <button
      type="button"
      onClick={() => requestMarketplaceScreen(
        service ? "service-provider" : "people-listing",
        service ? { providerId: conversation.topicId } : { listingId: conversation.topicId },
      )}
      className="kt-pressable flex w-full min-w-0 items-center gap-3 border-b border-emerald-100 bg-emerald-50/70 px-4 py-2 text-left"
    >
      <span className="flex h-10 w-10 flex-none items-center justify-center overflow-hidden rounded-xl bg-white text-emerald-700">
        {topic.imageUrl ? (
          <Photo src={resizedImageUrl(topic.imageUrl, { width: 120, quality: 70 })} alt="" className="h-full w-full object-cover" />
        ) : (
          <Icon size={18} aria-hidden="true" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[10px] font-black uppercase tracking-[0.14em] text-emerald-700">
          {t(service ? "urmallPeople.inbox.aboutService" : "urmallPeople.inbox.aboutItem")}
        </span>
        <span className="block truncate text-sm font-black text-slate-950">
          {topicTitle(conversation)}
          {price ? <span className="font-bold text-slate-600"> · {price}</span> : null}
        </span>
      </span>
      <span className="flex flex-none items-center gap-0.5 text-xs font-black text-emerald-700">
        {t("urmallPeople.inbox.view")}
        <ChevronRight size={16} aria-hidden="true" />
      </span>
    </button>
  );
}
