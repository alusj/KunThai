import { useEffect, useMemo, useState } from "react";
import {
  BadgeCheck,
  Bell,
  BellRing,
  Megaphone,
  MessageSquare,
  PackageCheck,
  PackageSearch,
  Star,
  Store,
} from "lucide-react";

import { useCampaignInbox } from "../../../../../Backend/hooks/useCampaignInbox";
import { useNoticeList, useNoticeNews } from "../../../../../Backend/hooks/useNoticeList";
import { useSellerActivities } from "../../../../../Backend/hooks/useSellerActivities";
import { useSellerAttention } from "../../../../../Backend/hooks/useSellerAttention";
import { campaignContentFromRow } from "../../../../../Backend/services/campaigns/campaignModel";
import { formatRelativeTime } from "../../../../../Backend/services/explore/time";
import { shortErrorToast } from "../../../../../Backend/services/friendlyErrorService";
import {
  SELLER_NOTICE_SCOPE,
  buildSellerNotices,
  sellerNoticeListOpened,
} from "../../../../../Backend/services/marketplace/sellerNotices";
import { notificationDisplayText } from "../../../../../Backend/services/notificationText";
import { showToast } from "../../../../../Backend/services/toastService";
import { t, uiText as translateUi, useI18n } from "../../../../../i18n";
import NoticeCard, { NoNotices } from "../../../../shared/notifications/NoticeCard";

const ACTIVITY_ICONS = {
  message: MessageSquare,
  order: PackageCheck,
  product: BadgeCheck,
  promotion: Megaphone,
  review: Star,
  stock: PackageSearch,
};

const ACTIVITY_TONES = {
  active: "bg-blue-50 text-blue-700",
  completed: "bg-emerald-50 text-emerald-700",
  "needs-reply": "bg-red-50 text-red-700",
  new: "bg-blue-50 text-blue-700",
  warning: "bg-amber-50 text-amber-700",
};

// Activity buttons are stored in English ("View product"); show them in the
// seller's language.
const ACTION_LABEL_KEYS = {
  "view product": "urmall.biz.cat.viewProduct",
  "view insights": "sellerFix.viewInsights",
};

function actionLabelText(label) {
  const key = ACTION_LABEL_KEYS[String(label || "").trim().toLowerCase()];
  return key ? t(key) : translateUi(label);
}

// What one card shows, whichever of the three it is.
function cardOf(notice) {
  const { kind, source } = notice;
  if (kind === "campaign") {
    const content = campaignContentFromRow(source);
    return {
      Icon: BellRing,
      tone: "bg-emerald-50 text-emerald-700",
      text: notificationDisplayText(content.title, content.body),
      badge: content.badge || "",
      action: content.hasAction ? content.actionLabel : "",
    };
  }
  const text = notificationDisplayText(notice.title, notice.description);
  const translated = { title: translateUi(text.title), body: text.body ? translateUi(text.body) : "" };
  if (kind === "task") {
    return { Icon: Store, tone: "bg-red-50 text-red-700", text: translated, action: translateUi(source.actionLabel || "") };
  }
  return {
    Icon: ACTIVITY_ICONS[source.type] || Bell,
    tone: ACTIVITY_TONES[source.status] || ACTIVITY_TONES.active,
    text: translated,
    action: source.actionLabel ? actionLabelText(source.actionLabel) : "",
  };
}

/**
 * The seller's notifications: KunThai's news, tasks and everything that
 * happened in the shop in one list, the newest at the top. It only informs:
 * what was new when it opened is tinted, and nothing here buzzes.
 */
export default function SellerNotices({ onOpenNews, onOpenProduct, onOpenTask }) {
  useI18n();
  const { items: campaigns, setItems: setCampaigns } = useCampaignInbox("urmall.seller");
  const { items: attention, known: attentionKnown } = useSellerAttention();
  const { activities, known: activitiesKnown } = useSellerActivities();
  const [busyId, setBusyId] = useState("");

  const notices = useMemo(() => buildSellerNotices({ campaigns, attention, activities }), [activities, attention, campaigns]);

  useEffect(() => sellerNoticeListOpened(), []);

  const fresh = useNoticeList({ scope: SELLER_NOTICE_SCOPE, notices });
  const openNews = useNoticeNews({ campaigns, setCampaigns, onOpened: onOpenNews });

  async function open(notice) {
    if (busyId) return;
    if (notice.kind === "campaign") {
      openNews(notice.source);
      return;
    }
    if (notice.kind === "task") {
      onOpenTask?.(notice.source);
      return;
    }
    if (!notice.source.actionLabel) return;
    try {
      setBusyId(notice.id);
      await onOpenProduct?.(notice.source);
    } catch (error) {
      showToast(shortErrorToast(error, t("sellerFix.productOpenFailed")), "danger");
    } finally {
      setBusyId("");
    }
  }

  if (!notices.length) {
    // The very first time on this phone nothing is known yet: say nothing.
    if (!attentionKnown || !activitiesKnown) return null;
    return <NoNotices title={t("urmall.notifications.emptyTitle")} body={t("urmall.notifications.emptyBody")} />;
  }

  return (
    <div className="space-y-3">
      {notices.map((notice) => (
        <SellerNoticeCard
          key={notice.id}
          busy={busyId === notice.id}
          isNew={fresh.has(notice.id) || (notice.kind === "campaign" && notice.unread)}
          notice={notice}
          onOpen={() => open(notice)}
        />
      ))}
    </div>
  );
}

function SellerNoticeCard({ busy, isNew, notice, onOpen }) {
  const { Icon, action, badge, text, tone } = cardOf(notice);
  return (
    <NoticeCard
      action={action}
      badge={badge}
      busy={busy}
      busyLabel={t("urmall.biz.actv.opening")}
      details={[notice.created_at ? formatRelativeTime(notice.created_at) : "", notice.source.meta ? translateUi(notice.source.meta) : ""]}
      Icon={Icon}
      isNew={isNew}
      onOpen={onOpen}
      text={text}
      tone={tone}
    />
  );
}
