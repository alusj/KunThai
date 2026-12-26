// NotificationButton.jsx
// Displays operator or passenger transport notifications.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useBackToClose } from "../../../Backend/hooks/useBrowserBack";
import { Bell } from "lucide-react";

import AppBackTab from "../../shared/AppBackTab.jsx";
import AppPortal from "../../shared/AppPortal";
import useBodyScrollLock from "../../shared/useBodyScrollLock";
import { PremiumHeaderButton } from "../../shared/PremiumHeader";
import {
  applySeenNotificationState,
  markNotificationsSeen,
  subscribeNotificationSeen,
} from "../../../Backend/services/notificationSeenStore";
import {
  fetchTransportNotifications,
  markTransportPassengerNotificationRead,
} from "../../services/transportHeaderService";
import { subscribePassengerTrips } from "../../services/passengerTransportService";
import { useI18n, t } from "../../../i18n";
import {
  fetchSurfacePlatformNotifications,
  markSurfacePlatformNotificationRead,
  subscribeToSurfacePlatformNotifications,
} from "../../../Backend/services/surfaceNotificationService";
import { openUnifiedNotification } from "../../../Backend/services/unifiedNotificationService";
import { runNotificationAction } from "../../../Backend/services/notificationBannerService";
import { t as i18nText } from "../../../i18n/index";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../i18n/index.js";
import { inlineErrorMessage } from "../../../Backend/services/friendlyErrorService";
import { notificationDisplayText } from "../../../Backend/services/notificationText";
import NoticeCard, { NoNotices } from "../../shared/notifications/NoticeCard";
import { noticeLook } from "../notices/noticeLooks";
import { useNoticeList } from "../../../Backend/hooks/useNoticeList";
import { formatRelativeTime } from "../../../Backend/services/explore/time";
import { passengerNoticeKind } from "../../../Backend/services/urrideNotices";
import { readNotificationList, savedSessionUserId, writeNotificationList } from "../../../Backend/services/notificationListCache";
import { PLATFORM_NOTIFICATIONS_CHANGED_EVENT } from "../../../Backend/services/surfaceNotificationModels";

export default function NotificationButton({ companyAccount, openRequest = 0, operatorAccount, onOpenChange, onUnreadCountChange, onViewFleet, onViewTrip }) {
  useI18n();
  const [open, setOpen] = useState(false);
  // Each visit starts its own list: only what is new this time is tinted.
  const [visit, setVisit] = useState(0);
  function openList() {
    setVisit((count) => count + 1);
    setOpen(true);
  }
  // Opening the bell never waits for the network: the list starts from the
  // copy saved on this phone.
  const [notifications, setNotifications] = useState(() => readNotificationList("urride-passenger"));
  // False until the list was loaded once on this phone.
  const [known, setKnown] = useState(() => notifications.length > 0);
  const [error, setError] = useState("");
  const seenScope = "transport:passenger";
  const readScope = `${seenScope}:read`;

  const notificationsRef = useRef(notifications);
  notificationsRef.current = notifications;

  const unreadCount = useMemo(
    () => notifications.filter((notification) => notification.unread).length,
    [notifications],
  );

  const refreshNotifications = useCallback(() => {
    let alive = true;
    setError("");

    Promise.all([
      fetchTransportNotifications(operatorAccount, companyAccount, {
        includeCompany: false,
        includeOperator: false,
        includePassenger: true,
      }).catch(() => []),
      fetchSurfacePlatformNotifications("transport", { userId: savedSessionUserId() }).catch(() => []),
    ])
      .then(([transportItems, platformItems]) => {
        if (!alive) return;
        const items = [...transportItems, ...platformItems]
          .sort((first, second) => new Date(second.createdAt || 0) - new Date(first.createdAt || 0));
        // What the open list shows is marked there (PassengerNotices).
        const badgeItems = applySeenNotificationState(seenScope, items);
        const readItems = applySeenNotificationState(readScope, items);
        const nextItems = badgeItems.map((item, index) => ({
          ...item,
          read: items[index]?.unread === false || readItems[index]?.unread === false,
        }));
        setNotifications(nextItems);
        setKnown(true);
        writeNotificationList("urride-passenger", nextItems);
      })
      .catch((err) => {
        if (alive) {
          // Keep what is on screen (the saved list); only an empty bell
          // shows the error.
          if (!notificationsRef.current.length) setError(inlineErrorMessage(err, t("urride.notifications.loadError")));
        }
      });

    return () => {
      alive = false;
    };
  }, [companyAccount, operatorAccount, readScope, seenScope]);

  useEffect(() => {
    onUnreadCountChange?.(unreadCount);
  }, [onUnreadCountChange, unreadCount]);

  // New alerts are announced by the app-wide slide-in banner (and its one
  // sound), like UrMall and Explore; the bell only keeps the count. A toast
  // here as well stacked a second card on every alert.

  useEffect(() => subscribeNotificationSeen(() => refreshNotifications()), [refreshNotifications]);

  function markNotificationRead(notification) {
    if (!notification || notification.read) return;
    markNotificationsSeen(readScope, [notification]);
    if (notification.notificationId) {
      markTransportPassengerNotificationRead(notification.notificationId).catch(() => {});
    }
    if (notification.sourceTable === "platform_notifications") {
      markSurfacePlatformNotificationRead(notification).catch(() => {});
    }
    setNotifications((current) => current.map((item) => item.id === notification.id ? { ...item, read: true } : item));
  }

  function openPlatformNotification(notification) {
    if (!openUnifiedNotification(notification)) return;
    markNotificationRead(notification);
    setOpen(false);
    markSurfacePlatformNotificationRead(notification, { actioned: true }).catch(() => {});
  }

  // Opening shows the saved list at once and reads it again underneath.
  useEffect(() => refreshNotifications(), [open, refreshNotifications]);

  // Back in the app: alerts sent while it was away never came live.
  useEffect(() => {
    const refreshQuietly = (event) => {
      const sector = String(event?.detail?.sector || "");
      if (!sector || sector === "all") refreshNotifications();
    };
    window.addEventListener(PLATFORM_NOTIFICATIONS_CHANGED_EVENT, refreshQuietly);
    return () => window.removeEventListener(PLATFORM_NOTIFICATIONS_CHANGED_EVENT, refreshQuietly);
  }, [refreshNotifications]);

  useEffect(() => {
    const refreshQuietly = () => refreshNotifications();
    const unsubscribe = subscribePassengerTrips(refreshQuietly);
    window.addEventListener("transport-trip-updated", refreshQuietly);
    window.addEventListener("transport-booking-created", refreshQuietly);

    return () => {
      unsubscribe?.();
      window.removeEventListener("transport-trip-updated", refreshQuietly);
      window.removeEventListener("transport-booking-created", refreshQuietly);
    };
  }, [refreshNotifications]);

  useEffect(() => {
    let cleanup = () => {};
    let active = true;
    subscribeToSurfacePlatformNotifications("transport", () => refreshNotifications())
      .then((unsubscribe) => {
        if (active) cleanup = unsubscribe;
        else unsubscribe?.();
      })
      .catch(() => {});
    return () => {
      active = false;
      cleanup();
    };
  }, [refreshNotifications]);

  useEffect(() => {
    onOpenChange?.(open);
    return () => onOpenChange?.(false);
  }, [onOpenChange, open]);

  useEffect(() => {
    if (openRequest) openList();
  }, [openRequest]);

  // The open list has marked them as seen by now: the bell stops counting.
  useEffect(() => {
    if (!open) return;
    setNotifications((current) => (current.some((notification) => notification.unread)
      ? current.map((notification) => (notification.unread ? { ...notification, unread: false } : notification))
      : current));
  }, [notifications, open]);

  // What the button of a notice opens.
  function actionOf(notification) {
    if (notification.sourceTable === "platform_notifications") {
      if (!notification.actionTarget) return null;
      return { label: translateUi(notification.actionLabel) || i18nText("ui.literals.kcf9b77061f7b"), run: () => openPlatformNotification(notification) };
    }
    const openScreen = (show) => runNotificationAction(() => {
      markNotificationRead(notification);
      setOpen(false);
      show();
    });
    if (notification.tripId) return { label: t("urride.notifications.viewTrip"), run: () => openScreen(() => onViewTrip?.(notification.tripId)) };
    if (notification.fleetId) return { label: t("urride.notifications.viewFleet"), run: () => openScreen(() => onViewFleet?.(notification.fleetId)) };
    return null;
  }

  useBodyScrollLock(open);
  // The drawer stays loaded while closed, so it is linked to Back here and not
  // through its arrow.
  useBackToClose(open, () => setOpen(false), "transport-notifications");

  useEffect(() => {
    if (!open) return undefined;

    function handleKeyDown(event) {
      if (event.key === "Escape") setOpen(false);
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  return (
    <>
      <div className="relative">
        <PremiumHeaderButton
          badgeMotion="ring"
          badge={unreadCount}
          icon={Bell}
          label={t("urride.notifications.button")}
          onClick={openList}
          title={t("urride.notifications.button")}
        />
      </div>

      <AppPortal>
        <div
          aria-hidden={!open}
          inert={open ? undefined : "true"}
          className={`fixed inset-0 z-[1200] overflow-hidden ${open ? "pointer-events-auto" : "pointer-events-none"}`}
        >
          <button
            type="button"
            aria-label={t("urride.notifications.closeOverlay")}
            onClick={() => setOpen(false)}
            tabIndex={open ? 0 : -1}
            className={`absolute inset-0 border-0 bg-slate-950/45 p-0 backdrop-blur-sm transition-opacity duration-300 ${
              open ? "opacity-100" : "opacity-0"
            }`}
          />

          <section
            className={`kt-urmall-screen-panel absolute right-0 top-0 flex h-full w-full max-w-md transform flex-col overflow-hidden bg-white shadow-2xl transition-transform duration-300 ${
              open ? "translate-x-0" : "translate-x-full"
            }`}
          >
            <header className="kt-header-glass flex items-start gap-3 px-4 py-4">
              <AppBackTab
                onBack={() => setOpen(false)}
                label={t("urride.notifications.back")}
                historyKey="transport-notifications"
                iconSize={30}
                className="mt-0.5 shrink-0 rounded-full border border-slate-200 bg-white shadow-sm hover:bg-slate-50"
                useHistoryLayer={false}
              />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-black uppercase tracking-wide text-green-700">
                  {t("urride.notifications.eyebrow")}
                </p>
                <h2 className="mt-1 truncate text-xl font-black text-slate-950">
                  {t("urride.notifications.title")}
                </h2>
                <p className="mt-1 text-sm font-semibold text-slate-500">
                  {t("urride.notifications.subtitle")}
                </p>
              </div>
            </header>

            <div className="min-h-0 flex-1 overflow-y-auto bg-slate-50 p-4">
              {error ? (
                <NotificationState title={t("urride.notifications.errorTitle")} body={error} />
              ) : (
                <PassengerNotices key={visit} active={open} actionOf={actionOf} known={known} notifications={notifications} scope={seenScope} />
              )}
            </div>
          </section>
        </div>
      </AppPortal>
    </>
  );
}

// One visit to the list: what was new when it opened is tinted.
function PassengerNotices({ active, actionOf, known, notifications, scope }) {
  useI18n();
  const fresh = useNoticeList({ active, notices: notifications, scope });

  if (!notifications.length) {
    // The very first time on this phone nothing is known yet: say nothing.
    if (!known) return null;
    return <NoNotices title={t("urride.notifications.emptyTitle")} body={t("urride.notifications.emptyBody")} />;
  }

  return (
    <div className="space-y-3">
      {notifications.map((notification) => {
        const { Icon, tone } = noticeLook(passengerNoticeKind(notification));
        const text = notificationDisplayText(notification.title, notification.body);
        const action = actionOf(notification);
        return (
          <NoticeCard
            key={notification.id}
            accent="green"
            action={action?.label || ""}
            details={[notification.createdAt ? formatRelativeTime(notification.createdAt) : ""]}
            Icon={Icon}
            isNew={fresh.has(notification.id)}
            onOpen={action?.run}
            text={{ title: translateUi(text.title), body: text.body ? translateUi(text.body) : "" }}
            tone={tone}
          />
        );
      })}
    </div>
  );
}

function NotificationState({ title, body }) {
  useUiLocale();
  return (
    <div className="rounded-2xl border border-slate-100 bg-slate-50 p-5 text-center">
      <h3 className="text-sm font-black text-slate-950">{translateUi(title)}</h3>
      <p className="mt-1 text-sm font-semibold text-slate-500">{body}</p>
    </div>
  );
}
