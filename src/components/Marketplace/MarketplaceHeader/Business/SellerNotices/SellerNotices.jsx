import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  BadgeCheck,
  Bell,
  BellRing,
  ChevronRight,
  Megaphone,
  MessageSquare,
  PackageCheck,
  PackageSearch,
  Star,
  Store,
} from "lucide-react";

import { useCampaignInbox } from "../../../../../Backend/hooks/useCampaignInbox";
import { useSellerActivities } from "../../../../../Backend/hooks/useSellerActivities";
import { useSellerAttention } from "../../../../../Backend/hooks/useSellerAttention";
import {
  recordCampaignClick,
  recordCampaignRead,
  recordCampaignSeenInInbox,
} from "../../../../../Backend/services/campaigns/campaignDeliveryService";
import { campaignContentFromRow } from "../../../../../Backend/services/campaigns/campaignModel";
import { formatRelativeTime } from "../../../../../Backend/services/explore/time";
import { shortErrorToast } from "../../../../../Backend/services/friendlyErrorService";
import {
  SELLER_NOTICE_SCOPE,
  buildSellerNotices,
  sellerNoticeListOpened,
} from "../../../../../Backend/services/marketplace/sellerNotices";
import { markNotificationsSeen, unseenNotifications } from "../../../../../Backend/services/notificationSeenStore";
import { notificationDisplayText } from "../../../../../Backend/services/notificationText";
import { mapSurfacePlatformNotification } from "../../../../../Backend/services/surfaceNotificationModels";
import { showToast } from "../../../../../Backend/services/toastService";
import { openUnifiedNotification } from "../../../../../Backend/services/unifiedNotificationService";
import { t, uiText as translateUi, useI18n } from "../../../../../i18n";
import ExpandableText from "../../../../shared/ExpandableText";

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
  // New since the last visit; they keep their tint while the list is open.
  const [fresh, setFresh] = useState(() => new Set());
  const reported = useRef(new Set());

  const notices = useMemo(() => buildSellerNotices({ campaigns, attention, activities }), [activities, attention, campaigns]);

  useEffect(() => sellerNoticeListOpened(), []);

  // On the list is seen: the bell stops counting them, on every phone.
  useLayoutEffect(() => {
    const unseen = unseenNotifications(SELLER_NOTICE_SCOPE, notices, { unreadOnly: true });
    if (!unseen.length) return;
    setFresh((current) => new Set([...current, ...unseen.map((notice) => notice.id)]));
    markNotificationsSeen(SELLER_NOTICE_SCOPE, unseen);
  }, [notices]);

  useEffect(() => {
    campaigns.forEach((item) => {
      if (item.seen_at || reported.current.has(item.id)) return;
      reported.current.add(item.id);
      recordCampaignSeenInInbox(item).catch(() => {});
    });
  }, [campaigns]);

  function openCampaign(item) {
    if (item.action_target) {
      if (!openUnifiedNotification(mapSurfacePlatformNotification(item))) return;
      recordCampaignClick(item, { cta: true }).catch(() => {});
    } else {
      if (item.status !== "unread") return;
      recordCampaignRead(item).catch(() => {});
    }
    setCampaigns((current) => current.map((known) => (known.id === item.id ? { ...known, status: "read" } : known)));
    if (item.action_target) onOpenNews?.(item);
  }

  async function open(notice) {
    if (busyId) return;
    if (notice.kind === "campaign") {
      openCampaign(notice.source);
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
    return (
      <div className="rounded-2xl border border-dashed border-gray-200 bg-white p-8 text-center">
        <Bell size={22} className="mx-auto text-gray-400" aria-hidden="true" />
        <p className="mt-3 text-sm font-black text-gray-950">{t("urmall.notifications.emptyTitle")}</p>
        <p className="mt-1 text-sm font-semibold text-gray-500">{t("urmall.notifications.emptyBody")}</p>
      </div>
    );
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
  const details = [notice.created_at ? formatRelativeTime(notice.created_at) : "", notice.source.meta ? translateUi(notice.source.meta) : ""];

  return (
    <article className={`rounded-2xl border p-3 ${isNew ? "kt-notif-unread kt-notif-tone-emerald" : "border-gray-100 bg-white"}`}>
      <div className="flex items-start gap-3">
        <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-2xl ${tone}`}>
          <Icon size={18} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-2">
            <h3 className="min-w-0 flex-1 break-words text-sm font-black text-gray-950">{text.title}</h3>
            {badge ? <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-black text-amber-800">{badge}</span> : null}
            {isNew ? <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-emerald-600" aria-label={t("urmall.biz.actv.stNew")} /> : null}
          </div>
          {text.body ? <ExpandableText text={text.body} className="mt-1 text-sm font-semibold leading-5 text-gray-600" /> : null}
          <div className="mt-2 flex items-center justify-between gap-3">
            <p className="min-w-0 text-xs font-bold leading-5 text-gray-400">{details.filter(Boolean).join(" · ")}</p>
            {action ? (
              <button
                type="button"
                data-kt-feedback="off"
                disabled={busy}
                onClick={onOpen}
                className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-xl border border-gray-200 bg-white px-3 text-xs font-black text-gray-800"
              >
                {busy ? t("urmall.biz.actv.opening") : action}
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </article>
  );
}
