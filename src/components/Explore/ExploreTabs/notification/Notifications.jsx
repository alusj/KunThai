import { useEffect, useMemo, useState } from "react";
import { HiOutlineCheckCircle, HiOutlineCog6Tooth } from "react-icons/hi2";

import { useExploreFollows } from "../../../../Backend/hooks/useExploreFollows";
import { useExploreNotifications } from "../../../../Backend/hooks/useExploreNotifications";
import { useExplorePreferences } from "../../../../Backend/hooks/useExplorePreferences";
import {
  EXPLORE_NOTIFICATION_SEEN_SCOPE,
  markNotificationScopeVisited,
  markNotificationsSeen,
} from "../../../../Backend/services/notificationSeenStore";
import { SPACE_IDENTITY_TYPE, getIdentityKey } from "../../../../Backend/services/exploreService";
import { showToast } from "../../../../Backend/services/toastService";
import { useI18n } from "../../../../i18n";
import EmptyState from "../../shared/EmptyState";
import ErrorState from "../../shared/ErrorState";
import SpaceNoticeCards from "../../shared/SpaceNoticeCards";
import NotificationSettings from "./components/NotificationSettings";
import NotificationsList from "./list/NotificationsList";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../../i18n/index.js";
import { shortErrorToast } from "../../../../Backend/services/friendlyErrorService";
import { spaceNewsBesides } from "../../../../Backend/services/explore/spaceNoticesModel";

export default function Notifications({ currentUserId, onOpenNotification, onSwitchToSpace, spaceNews = [] }) {
  const { t , locale: memoLocale } = useI18n();
  const { notifications, unreadCount, loading, loadingMore, hasMore, error, loadMore, markRead, markAllRead } = useExploreNotifications(currentUserId);
  // Counted like the bell: a Space with news is one, unless its news is
  // already among the person's own unread notices.
  const newCount = unreadCount + spaceNewsBesides(spaceNews, notifications.filter((item) => !item.read));
  const follows = useExploreFollows(currentUserId);
  const preferences = useExplorePreferences();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState("all");
  const [markingAllRead, setMarkingAllRead] = useState(false);

  useEffect(() => {
    markNotificationScopeVisited(EXPLORE_NOTIFICATION_SEEN_SCOPE);
  }, []);

  useEffect(() => {
    if (!notifications.length) return;
    markNotificationScopeVisited(EXPLORE_NOTIFICATION_SEEN_SCOPE);
    markNotificationsSeen(EXPLORE_NOTIFICATION_SEEN_SCOPE, notifications);
  }, [notifications]);

  const tabs = useMemo(
    () => [
      { id: "all", label: t("notifications.tabAll"), count: notifications.length },
      { id: "activity", label: t("notifications.tabActivity"), count: notifications.filter((item) => item.category === "activity").length },
      { id: "mentions", label: t("notifications.tabMentions"), count: notifications.filter((item) => item.category === "mentions").length },
      { id: "connections", label: t("notifications.tabConnections"), count: notifications.filter((item) => item.category === "connections").length },
    ],
    [notifications, t, memoLocale],
  );

  const visibleNotifications = useMemo(() => {
    if (activeTab === "all") return notifications;
    return notifications.filter((item) => item.category === activeTab);
  }, [activeTab, notifications]);

  function toggleSetting(key) {
    preferences.updateSection("notifications", {
      [key]: preferences.settings.notifications[key] === false,
    });
  }

  function openNotification(item) {
    const groupedItems = Array.isArray(item.groupedItems) ? item.groupedItems : [item];
    // markRead is optimistic, so navigation should begin on the same tap rather
    // than waiting for a mobile network round-trip.
    Promise.all(groupedItems.filter((notification) => !notification.read).map((notification) => markRead(notification.id))).catch(() => {});
    onOpenNotification?.(item);
  }

  async function followBack(item) {
    const isSpaceActor = item?.actor_type === SPACE_IDENTITY_TYPE || Boolean(item?.actor_space_id);
    const actorId = isSpaceActor ? item.actor_space_id || item.actor_id : item?.actor_user_id || item?.actor_id;
    const actorType = isSpaceActor ? SPACE_IDENTITY_TYPE : "profile";
    const actorKey = getIdentityKey(actorType, actorId || "");

    if (!actorId || follows.followedUsers.has(actorKey) || follows.followedUsers.has(actorId)) {
      return;
    }

    await follows.toggleFollow({ identityType: actorType, identityId: actorId });
  }

  async function handleMarkAllRead() {
    if (markingAllRead) return;
    setMarkingAllRead(true);
    const result = await markAllRead();
    setMarkingAllRead(false);

    if (result?.ok === false) {
      showToast(shortErrorToast(result.error, "Couldn't mark as read"), "danger");
      return;
    }

    showToast("All marked as read", "success");
  }

  return (
    <div className="w-full space-y-4 px-4 pt-4 sm:px-5">
      <div className="rounded-[24px] border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.18em] text-sky-700">{t("notifications.title")}</p>
            <h3 className="mt-1 text-xl font-black text-slate-950">{newCount ? t("notifications.unread", { count: newCount }) : t("notifications.caughtUp")}</h3>
            
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleMarkAllRead}
              disabled={markingAllRead || !notifications.length}
              className="flex h-10 w-10 items-center justify-center rounded-2xl bg-sky-50 text-lg text-sky-700"
              aria-label={t("notifications.markAllRead")}
              title={t("notifications.markAllRead")}
            >
              <HiOutlineCheckCircle />
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen((current) => !current)}
              className="flex h-10 w-10 items-center justify-center rounded-2xl bg-slate-100 text-lg text-slate-700"
              aria-label={t("notifications.settings")}
            >
              <HiOutlineCog6Tooth />
            </button>
          </div>
        </div>

        {settingsOpen ? (
          <div className="mt-4">
            <NotificationSettings values={preferences.settings.notifications} onToggle={toggleSetting} />
          </div>
        ) : null}
      </div>

      <SpaceNoticeCards news={spaceNews} onSwitch={onSwitchToSpace} />

      <div className="flex gap-2 overflow-x-auto pb-1 kuntai-scrollbar-none">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`inline-flex h-10 flex-none items-center gap-2 rounded-full px-4 text-sm font-black transition ${
              activeTab === tab.id ? "bg-slate-950 text-white shadow-sm" : "bg-white text-slate-600 shadow-sm hover:bg-slate-50"
            }`}
          >
            {translateUi(tab.label)}
            {tab.count ? <span className={activeTab === tab.id ? "text-white/70" : "text-slate-400"}>{tab.count}</span> : null}
          </button>
        ))}
      </div>

      {error ? <ErrorState message={translateUi(error)} /> : null}

      {loading ? (
        <NotificationSkeletons />
      ) : !visibleNotifications.length ? (
        // A Space's card above is news too.
        spaceNews.length ? null : <EmptyState title={t("notifications.emptyTitle")} message={t("notifications.emptyMessage")} />
      ) : (
        <>
          <NotificationsList data={visibleNotifications} followedUsers={follows.followedUsers} onFollowBack={followBack} onOpen={openNotification} />
          {hasMore ? (
            <button
              type="button"
              onClick={loadMore}
              disabled={loadingMore}
              className="h-12 w-full rounded-[18px] bg-white text-sm font-black text-sky-700 shadow-sm transition hover:bg-sky-50 disabled:text-slate-400"
            >
              {loadingMore ? t("notifications.loading") : t("notifications.loadMore")}
            </button>
          ) : null}
        </>
      )}
    </div>
  );
}

function NotificationSkeletons() {
  useUiLocale();
  return (
    <div className="space-y-3">
      {Array.from({ length: 5 }).map((_, index) => (
        <div key={index} className="flex gap-3 rounded-[22px] border border-slate-200 bg-white p-4 shadow-sm">
          <div className="h-11 w-11 animate-pulse rounded-full bg-slate-200" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-4 w-4/5 animate-pulse rounded-full bg-slate-200" />
            <div className="h-3 w-2/5 animate-pulse rounded-full bg-slate-100" />
          </div>
        </div>
      ))}
    </div>
  );
}
