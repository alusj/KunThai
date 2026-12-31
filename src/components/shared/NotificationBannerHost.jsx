import { useEffect, useRef, useState } from "react";
import { HiOutlineArrowsRightLeft, HiOutlineBellAlert, HiOutlineChatBubbleLeftRight, HiOutlineXMark } from "react-icons/hi2";

import {
  BANNER_DISMISS_EVENT,
  BANNER_EVENT,
  isBannerContextActive,
  markBannerShown,
  requestExploreScreen,
  requestExploreSpace,
  runNotificationAction,
  showNotificationBanner,
  wasBannerShownRecently,
  wasSameBannerShown,
} from "../../Backend/services/notificationBannerService";
import {
  fetchExploreConversations,
  fetchNotificationConversation,
  readCachedExploreConversations,
  requestConversationOpen,
  subscribeToExploreInstantDelivery,
  subscribeToExploreMessages,
} from "../../Backend/services/explore/messageService";
import { acceptsInstantDelivery } from "../../Backend/services/explore/messageInboxModels.js";
import { readBlockedUsers } from "../../Backend/services/explore/safetyService";
import { topicMessageLine } from "../../Backend/services/explore/topicChatText.js";
import { subscribeToExploreNotifications } from "../../Backend/services/explore/realtimeService";
import { readExploreSettings } from "../../Backend/services/explore/preferencesService";
import { readActiveExploreIdentity, readCachedExploreSpaces } from "../../Backend/services/explore/spaceService";
import { haptics, sounds } from "../../Backend/services/feedbackService";
import { getUrMallBuyerSettings } from "../../Backend/services/marketplace/marketplaceBuyerSettings";
import supabase from "../../Backend/lib/supabaseClient";
import { t as i18nText } from "../../i18n/index";
import {
  COMPANY_NOTIFICATION_WORKSPACE,
  isDashboardWorkspaceNotification,
  isLegacyMisroutedExploreNotification,
  mapSurfacePlatformNotification,
  notificationWorkspace,
} from "../../Backend/services/surfaceNotificationModels";
import { openUnifiedNotification } from "../../Backend/services/unifiedNotificationService";
import { openSharedExplorePost } from "../../Backend/services/ai/aiEntityNavigation";
import { getNotificationPostTarget } from "../../Backend/services/explore/notificationTargetService";
import { announceCelebration } from "../../Backend/services/explore/verificationCelebration";
import { uiText as translateUi, useI18n as useUiLocale } from "../../i18n/index.js";
import Photo from "./Photo";

const BANNER_EXIT_MS = 280;
const BANNER_DURATION_MS = 6000;
const PER_SOURCE_COOLDOWN_MS = 4000;
const MAX_BANNERS = 3;
const REFERRAL_NOTIFICATION_TYPES = new Set(["visibility_credit_reward", "visibility_invite_success"]);
const NOTIFICATION_LABELS = {
  reaction: "liked your post",
  comment: "commented on your post",
  reply: "replied to you",
  mention: "mentioned you",
  follow: "started following you",
  post: "shared a new post",
  share: "shared your post",
  save: "saved your post",
};

const NOTIFICATION_SETTING_KEYS = {
  reaction: "reactions",
  save: "reactions",
  comment: "comments",
  reply: "comments",
  mention: "mentions",
  follow: "follows",
  post: "followedPosts",
  share: "comments",
};

function getPartnerName(conversation, currentUserId) {
  const otherId = conversation?.participantIds?.find((id) => id !== currentUserId);
  return conversation?.participants?.[otherId]?.displayName || "";
}

function messagePreview(row) {
  const type = String(row?.media_type || row?.type || "text");
  if (type === "audio") return "Voice note";
  if (type === "image") return "Photo";
  if (type === "video") return "Video";
  return String(row?.body || "New message");
}

// At most three on screen. One that waits for an answer keeps its place; the
// oldest passing one makes room.
function keepNewest(items) {
  const kept = [...items];
  while (kept.length > MAX_BANNERS) {
    let drop = kept.length - 1;
    while (drop > 0 && kept[drop].persistent) drop -= 1;
    kept.splice(drop > 0 ? drop : kept.length - 1, 1);
  }
  return kept;
}

// One of the person's own Spaces, while they use another account.
function otherOwnSpace(userId, spaceId) {
  if (!spaceId) return null;
  const active = readActiveExploreIdentity();
  if (active?.type === "space" && active.id === spaceId) return null;
  return readCachedExploreSpaces(userId).find((space) => space.spaceId === spaceId) || null;
}

export default function NotificationBannerHost({ userId = "" }) {
  useUiLocale();
  const [items, setItems] = useState([]);
  const timersRef = useRef(new Map());
  const cooldownRef = useRef(new Map());
  const platformFloatingEnabledRef = useRef(true);

  function dismissBanner(id) {
    if (!id) return;
    const existingTimer = timersRef.current.get(id);
    if (existingTimer) window.clearTimeout(existingTimer);

    setItems((current) => current.map((item) => (item.id === id ? { ...item, leaving: true } : item)));
    const removalTimer = window.setTimeout(() => {
      setItems((current) => current.filter((item) => item.id !== id));
      timersRef.current.delete(id);
    }, BANNER_EXIT_MS);
    timersRef.current.set(id, removalTimer);
  }

  useEffect(() => {
    const timers = timersRef.current;

    function handleBanner(event) {
      const banner = { ...(event.detail || {}), leaving: false };
      setItems((current) => keepNewest([banner, ...current.filter((item) => item.contextKey !== banner.contextKey || !banner.contextKey)]));
      if (banner.persistent) return;
      const timer = window.setTimeout(() => dismissBanner(banner.id), BANNER_DURATION_MS);
      timers.set(banner.id, timer);
    }

    // What a banner said was handled somewhere else (answered on its screen).
    function handleDismiss(event) {
      const contextKey = event.detail?.contextKey;
      setItems((current) => {
        const gone = current.filter((item) => item.contextKey === contextKey && !item.leaving);
        gone.forEach((item) => window.setTimeout(() => dismissBanner(item.id), 0));
        return current;
      });
    }

    window.addEventListener(BANNER_EVENT, handleBanner);
    window.addEventListener(BANNER_DISMISS_EVENT, handleDismiss);
    return () => {
      window.removeEventListener(BANNER_EVENT, handleBanner);
      window.removeEventListener(BANNER_DISMISS_EVENT, handleDismiss);
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, []);

  useEffect(() => {
    if (!userId) return undefined;
    const cooldowns = cooldownRef.current;

    supabase
      .from("user_notification_preferences")
      .select("floating_enabled")
      .eq("user_id", userId)
      .maybeSingle()
      .then(({ data }) => {
        platformFloatingEnabledRef.current = data?.floating_enabled !== false;
      })
      .catch(() => {});

    function underCooldown(key) {
      const now = Date.now();
      if (now - (cooldowns.get(key) || 0) < PER_SOURCE_COOLDOWN_MS) return true;
      cooldowns.set(key, now);
      return false;
    }

    // A message comes twice: the sender's instant copy, then its saved row.
    const announcedMessages = new Set();

    async function handleIncomingMessage(row) {
      const conversationId = row?.conversation_id;
      if (!row?.id || !conversationId || row.sender_id === userId) return;
      if (announcedMessages.has(row.id)) return;
      announcedMessages.add(row.id);

      if (isBannerContextActive(`conversation:${conversationId}`)) {
        // Already reading this conversation: the message renders inline,
        // so only a light tap — no banner, no sound.
        haptics.light("messages");
        return;
      }
      if (readExploreSettings().notifications.messages === false) return;
      if (underCooldown(`message:${conversationId}`)) return;
      // Its phone notification got here first and is on screen.
      if (wasBannerShownRecently([`conversation:${conversationId}`], PER_SOURCE_COOLDOWN_MS)) return;

      let title = "New message";
      let avatarUrl = "";
      let space = null;
      let customer = "";
      try {
        // The inbox saved on this phone names the sender at once; only a
        // brand-new conversation waits for the inbox to load.
        let conversation = readCachedExploreConversations(userId).find((item) => item.id === conversationId);
        if (!conversation) conversation = await fetchNotificationConversation(conversationId, userId).catch(() => null);
        if (!conversation) {
          const conversations = await fetchExploreConversations(userId);
          conversation = conversations.find((item) => item.id === conversationId);
        }
        // A teammate answering for the Space is not news to the team.
        if (conversation?.spaceInbox && row.metadata?.actor?.spaceId === conversation.spaceId) return;
        const partnerName = conversation?.counterpart?.displayName || getPartnerName(conversation, userId);
        space = conversation?.spaceInbox ? otherOwnSpace(userId, conversation.spaceId) : null;
        customer = partnerName;
        if (partnerName) title = partnerName;
        // A UrMall / Services chat says what it is about:
        // "Abu sent you a message about iPhone 13".
        if (conversation?.topicKind) title = topicMessageLine(partnerName, conversation);
        const otherId = conversation?.participantIds?.find((id) => id !== userId);
        avatarUrl = conversation?.counterpart?.avatarUrl || conversation?.participants?.[otherId]?.avatarUrl || "";
      } catch {
        // The generic title still identifies the banner.
      }
      // The conversation may have been opened while the name was looked up.
      if (isBannerContextActive(`conversation:${conversationId}`)) return;

      haptics.light("messages");
      sounds.notification("messages");
      const text = messagePreview(row);
      if (space) markBannerShown(`space:${space.spaceId}`);
      showNotificationBanner({
        title: space ? space.displayName : title,
        body: !space ? text : customer
          ? i18nText("spaceNotices.messageFrom", { name: customer, text })
          : i18nText("spaceNotices.message", { text }),
        avatarUrl: space ? space.avatarUrl : avatarUrl,
        tone: "message",
        contextKey: `conversation:${conversationId}`,
        openLabel: space ? i18nText("spaceNotices.switch") : "Reply",
        switches: Boolean(space),
        onOpen: () => {
          requestConversationOpen(conversationId);
          requestExploreScreen("Messages");
        },
      });
    }

    function handleExploreNotification(payload) {
      const row = payload?.new;
      if (!row?.id || row.user_id !== userId || row.actor_user_id === userId) return;
      if (isLegacyMisroutedExploreNotification(row)) return;

      const type = String(row.type || "");
      const settings = readExploreSettings().notifications;
      const settingKey = NOTIFICATION_SETTING_KEYS[type];
      if (settingKey && settings[settingKey] === false) return;
      if (underCooldown(`notification:${type}:${row.actor_user_id || ""}`)) return;

      const actor = String(row.actor_name || "Someone");
      const action = NOTIFICATION_LABELS[type] || "sent you a notification";
      const preview = String(row.message || row.post_preview || "").slice(0, 90);

      haptics.light("explore");
      const space = otherOwnSpace(userId, row.recipient_space_id);
      if (space) {
        markBannerShown(`space:${space.spaceId}`);
        showNotificationBanner({
          title: space.displayName,
          body: preview || `${actor} ${action}`,
          avatarUrl: space.avatarUrl,
          tone: "activity",
          contextKey: `explore-notification:${type}`,
          openLabel: i18nText("spaceNotices.switch"),
          switches: true,
          onOpen: () => requestExploreSpace(space.spaceId, "Activity"),
        });
        return;
      }
      showNotificationBanner({
        title: `${actor} ${action}`,
        body: preview,
        avatarUrl: row.actor_avatar_url || "",
        tone: "activity",
        contextKey: `explore-notification:${type}`,
        openLabel: "View",
        onOpen: () => {
          // A mention opens the post, Swip or comment it was written in.
          const target = type === "mention" ? getNotificationPostTarget(row) : null;
          if (!target) {
            requestExploreScreen("Notifications");
            return;
          }
          openSharedExplorePost(target);
          supabase.from("explore_notifications").update({ read: true }).eq("id", row.id).eq("user_id", userId).then(() => {}, () => {});
        },
      });
    }

    function handlePlatformNotification(payload) {
      const row = payload?.new;
      if (!row?.id || row.user_id !== userId || row.status !== "unread") return;
      // Campaign rows have richer presentation, animation, frequency, snooze,
      // and dismiss rules handled by CampaignPresentationHost.
      if (row.campaign_id || row.notification_type === "admin_test") return;
      // Direct verification gets its own congratulations card, not a banner.
      if (announceCelebration(row)) return;
      const referralNotification = REFERRAL_NOTIFICATION_TYPES.has(row.notification_type);

      // Referral rewards are stored in the notification inbox by default. The
      // wallet must refresh even when the user's floating-banner preference or
      // the row's presentation mode means no banner should be rendered.
      if (row.notification_type === "visibility_credit_reward") {
        window.dispatchEvent(new CustomEvent("kuntai-visibility-credits-updated"));
      }

      // UrMall Settings > Order & booking alerts.
      if (String(row.sector || "") === "marketplace" && /order|booking/i.test(String(row.notification_type || ""))
        && getUrMallBuyerSettings().orderAlerts === false && !["urgent", "critical"].includes(row.priority)) return;
      if (!platformFloatingEnabledRef.current && !["urgent", "critical"].includes(row.priority)) return;
      // UrRide / UrMall notices (verification results, rental reviews, support
      // replies...) show as a banner with their own text wherever you are in
      // KunThai, even when stored as "inbox" only, so they are not hidden
      // behind the notification tab. Fleet HQ, operator and seller dashboard
      // notices are announced by CrossServiceActivityHost; growth tips stay
      // quiet in the inbox.
      const serviceNotice = ["transport", "marketplace"].includes(String(row.sector || ""))
        && notificationWorkspace(row) !== COMPANY_NOTIFICATION_WORKSPACE
        && !isDashboardWorkspaceNotification(row)
        && !/growth_tip/i.test(String(row.notification_type || ""));
      if (!referralNotification && !serviceNotice && !["floating", "urgent"].includes(row.presentation) && !["urgent", "critical"].includes(row.priority)) return;
      if (underCooldown(`platform:${row.notification_type}:${row.id}`)) return;
      const title = row.title || "KunThai update";
      const body = row.body || "Your KunThai account has a new update.";
      const contextKey = `platform-notification:${row.id}`;
      // The push for this row got here first: no second banner, no second sound.
      if (wasSameBannerShown({ title, body, contextKey })) return;

      haptics.light(row.sector || "explore");
      sounds.notification(row.sector || "explore");
      const shown = showNotificationBanner({
        title,
        body,
        tone: "activity",
        contextKey,
        openLabel: "View",
        onOpen: () => {
          if (!openUnifiedNotification(mapSurfacePlatformNotification(row))) return false;
          supabase.from("platform_notifications").update({ actioned_at: new Date().toISOString(), status: "read", read_at: new Date().toISOString() }).eq("id", row.id).then(() => {});
          return true;
        },
      });
      if (shown) {
        supabase.from("platform_notifications").update({ displayed_at: new Date().toISOString(), seen_at: new Date().toISOString() }).eq("id", row.id).then(() => {});
      }
    }

    const unsubscribeMessages = subscribeToExploreMessages(userId, (payload) => {
      if (payload?.table === "explore_messages" && payload.eventType === "INSERT") handleIncomingMessage(payload.new);
    });
    const unsubscribeInstant = subscribeToExploreInstantDelivery(userId, (row) => {
      if (acceptsInstantDelivery(row, readCachedExploreConversations(userId), userId, readBlockedUsers())) handleIncomingMessage(row);
    });
    const unsubscribeNotifications = subscribeToExploreNotifications(userId, handleExploreNotification);
    const referralChannel = supabase
      .channel(`platform-referral-notifications-${userId}-${crypto.randomUUID()}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "platform_notifications",
          filter: `user_id=eq.${userId}`,
        },
        handlePlatformNotification,
      )
      .subscribe();
    return () => {
      unsubscribeMessages();
      unsubscribeInstant();
      unsubscribeNotifications();
      supabase.removeChannel(referralChannel);
    };
  }, [userId]);

  if (!items.length) return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+0.75rem)] z-[1300] flex flex-col items-center gap-2 px-3 sm:top-5">
      {items.map((item) => {
        const Icon = item.tone === "message" ? HiOutlineChatBubbleLeftRight : HiOutlineBellAlert;
        const motionClass = item.leaving ? i18nText("ui.literals.k13bd821f82c9") : i18nText("ui.literals.k4745c745e373");
        return (
          <div
            key={item.id}
            role="status"
            className={`${motionClass} pointer-events-auto relative flex w-full max-w-[min(92vw,420px)] overflow-hidden rounded-[26px] border border-white/70 bg-white/95 p-1 text-slate-900 shadow-[0_24px_70px_rgba(15,23,42,0.20)] ring-1 ring-slate-950/5 backdrop-blur-xl`}
          >
            <button
              type="button"
              onClick={() => {
                if (runNotificationAction(() => item.onOpen?.())) dismissBanner(item.id);
              }}
              className="flex min-w-0 flex-1 items-start gap-3 px-3 py-3 text-left"
            >
              <span className="mt-0.5 flex h-10 w-10 flex-none items-center justify-center overflow-hidden rounded-2xl bg-sky-50 text-sky-700 ring-1 ring-sky-100">
                {item.avatarUrl ? (
                  <Photo src={item.avatarUrl} alt="" className="h-full w-full object-cover" />
                ) : (
                  <Icon className="text-xl" />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-black text-slate-950">{translateUi(item.title)}</span>
                {item.body ? <span className="kuntai-break mt-0.5 block text-sm font-semibold leading-5 text-slate-600">{item.body}</span> : null}
                {item.onOpen && item.switches ? (
                  <span className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-slate-950 px-3.5 py-1.5 text-xs font-black text-white">
                    <HiOutlineArrowsRightLeft className="text-sm" aria-hidden="true" />
                    {item.openLabel}
                  </span>
                ) : item.onOpen ? (
                  <span className="mt-1.5 inline-block text-xs font-black uppercase tracking-wide text-sky-700">{item.openLabel}</span>
                ) : null}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                item.onDismiss?.();
                dismissBanner(item.id);
              }}
              className="m-2 flex h-9 w-9 flex-none items-center justify-center self-start rounded-2xl bg-slate-100 text-slate-500 transition hover:bg-slate-200 hover:text-slate-800"
              aria-label={i18nText("ui.literals.kdc83cd803134")}
            >
              <HiOutlineXMark />
            </button>
          </div>
        );
      })}
    </div>
  );
}
