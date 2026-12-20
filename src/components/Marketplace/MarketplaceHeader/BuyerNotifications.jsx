import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bell, BellRing, PackageCheck } from "lucide-react";

import { fetchBuyerOrders } from "../../../Backend/services/marketplace/buyerMarketplaceService";
import { buildBuyerOrderNotifications } from "../../../Backend/services/marketplace/marketplaceNotificationModels";
import {
  applySeenNotificationState,
  markNotificationsSeen,
  subscribeNotificationSeen,
} from "../../../Backend/services/notificationSeenStore";
import { useI18n, t } from "../../../i18n";
import AppBackTab from "../../shared/AppBackTab";
import AppPortal from "../../shared/AppPortal";
import { useBrowserBack } from "../../../Backend/hooks/useBrowserBack";
import { PremiumHeaderButton } from "../../shared/PremiumHeader";
import useBodyScrollLock from "../../shared/useBodyScrollLock";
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
import ExpandableText from "../../shared/ExpandableText";
import { readNotificationList, savedSessionUserId, writeNotificationList } from "../../../Backend/services/notificationListCache";
import { PLATFORM_NOTIFICATIONS_CHANGED_EVENT } from "../../../Backend/services/surfaceNotificationModels";

const BUYER_NOTIFICATION_SCOPE = "urmall:buyer:notifications";
const BUYER_NOTIFICATION_READ_SCOPE = `${BUYER_NOTIFICATION_SCOPE}:read`;

function formatNotificationTime(value) {
  if (!value) return "";
  return new Date(value).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function BuyerNotifications({ onOpenChange, onUnreadCountChange, onViewOrders }) {
  useI18n();
  const [open, setOpen] = useState(false);
  // Back (Android's button, an edge swipe) closes the panel; before, it went
  // past it. Transient: a notice that opens a screen leaves no dead Back step.
  const closePanel = useCallback(() => setOpen(false), []);
  const requestClose = useBrowserBack(open, closePanel, "urmall-buyer-notifications", { transient: true });
  // Starts from the list saved on this phone (cold start and iOS page
  // reloads included); the network copy replaces it quietly.
  const [notifications, setNotifications] = useState(() => readNotificationList("urmall-buyer"));
  const notificationsRef = useRef(notifications);
  notificationsRef.current = notifications;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const unreadCount = useMemo(
    () => notifications.filter((notification) => notification.unread).length,
    [notifications],
  );

  const refreshNotifications = useCallback(async ({ quiet = false } = {}) => {
    const showSpinner = !quiet && !notificationsRef.current.length;
    if (showSpinner) setLoading(true);
    setError("");

    try {
      const [orders, platformItems] = await Promise.all([
        fetchBuyerOrders().catch(() => []),
        fetchSurfacePlatformNotifications("marketplace", { userId: savedSessionUserId() }).catch(() => []),
      ]);
      const items = [...buildBuyerOrderNotifications(orders), ...platformItems]
        .sort((first, second) => new Date(second.createdAt || 0) - new Date(first.createdAt || 0));
      const badgeItems = applySeenNotificationState(BUYER_NOTIFICATION_SCOPE, items);
      const readItems = applySeenNotificationState(BUYER_NOTIFICATION_READ_SCOPE, items);
      const nextItems = badgeItems.map((item, index) => ({
        ...item,
        read: readItems[index]?.unread === false,
      }));
      setNotifications(nextItems);
      writeNotificationList("urmall-buyer", nextItems);
    } catch (err) {
      // Keep the saved list on screen; only an empty bell shows the error.
      if (!notificationsRef.current.length) setError(inlineErrorMessage(err, t("urmall.notifications.loadError")));
    } finally {
      if (showSpinner) setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshNotifications().catch(() => {});
    // Events below refresh on real order changes; this poll is only a backstop.
    const intervalId = window.setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      refreshNotifications({ quiet: true }).catch(() => {});
    }, 60000);
    const refresh = () => refreshNotifications({ quiet: true }).catch(() => {});
    // Back in the app: notices sent while it was away never came live.
    const refreshOnReturn = (event) => {
      const sector = String(event?.detail?.sector || "");
      if (!sector || sector === "all") refresh();
    };
    window.addEventListener("marketplace-orders-updated", refresh);
    window.addEventListener(PLATFORM_NOTIFICATIONS_CHANGED_EVENT, refreshOnReturn);
    const unsubscribeSeen = subscribeNotificationSeen(refresh);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("marketplace-orders-updated", refresh);
      window.removeEventListener(PLATFORM_NOTIFICATIONS_CHANGED_EVENT, refreshOnReturn);
      unsubscribeSeen?.();
    };
  }, [refreshNotifications]);

  useEffect(() => {
    let cleanup = () => {};
    let active = true;
    subscribeToSurfacePlatformNotifications("marketplace", () => refreshNotifications({ quiet: true }).catch(() => {}))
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
    onUnreadCountChange?.(unreadCount);
  }, [onUnreadCountChange, unreadCount]);

  useEffect(() => {
    onOpenChange?.(open);
    return () => onOpenChange?.(false);
  }, [onOpenChange, open]);

  useEffect(() => {
    if (!open) return;
    const unseenItems = notifications.filter((item) => item.unread);
    if (!unseenItems.length) return;
    markNotificationsSeen(BUYER_NOTIFICATION_SCOPE, unseenItems);
    setNotifications((current) => current.map((item) => (
      item.unread ? { ...item, unread: false } : item
    )));
  }, [notifications, open]);

  useEffect(() => {
    if (!open) return undefined;
    function handleKeyDown(event) {
      if (event.key === "Escape") requestClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, requestClose]);

  function markRead(notification) {
    if (!notification || notification.read) return;
    markNotificationsSeen(BUYER_NOTIFICATION_READ_SCOPE, [notification]);
    setNotifications((current) => current.map((item) => (
      item.id === notification.id ? { ...item, read: true } : item
    )));
    if (notification.sourceTable === "platform_notifications") {
      markSurfacePlatformNotificationRead(notification).catch(() => {});
    }
  }

  function viewOrder(notification) {
    runNotificationAction(() => {
      markRead(notification);
      setOpen(false);
      onViewOrders?.(notification.orderId);
    });
  }

  function openNotification(notification) {
    if (!openUnifiedNotification(notification)) return;
    markRead(notification);
    setOpen(false);
    markSurfacePlatformNotificationRead(notification, { actioned: true }).catch(() => {});
  }

  useBodyScrollLock(open);

  return (
    <>
      <PremiumHeaderButton
        active={open}
        accent="emerald"
        badgeMotion="ring"
        badge={unreadCount}
        direction="urmall-notifications"
        icon={Bell}
        label={t("urmall.notifications.open")}
        onClick={() => setOpen(true)}
      />

      <AppPortal>
        <div
          aria-hidden={!open}
          inert={open ? undefined : "true"}
          className={`fixed inset-0 z-[1200] overflow-hidden ${open ? "pointer-events-auto" : "pointer-events-none"}`}
        >
          <button
            type="button"
            aria-label={t("urmall.notifications.close")}
            onClick={requestClose}
            tabIndex={open ? 0 : -1}
            className={`absolute inset-0 border-0 bg-slate-950/45 p-0 backdrop-blur-sm transition-opacity duration-300 ${open ? "opacity-100" : "opacity-0"}`}
          />

          <section
            className={`kt-urmall-screen-panel absolute right-0 top-0 flex h-full w-full max-w-md transform flex-col overflow-hidden bg-white shadow-2xl transition-transform duration-300 ${open ? "translate-x-0" : "translate-x-full"}`}
          >
            <header className="kt-header-glass flex items-start gap-3 px-4 py-4">
              <AppBackTab
                onBack={requestClose}
                label={t("urmall.shell.backToUrMall")}
                historyKey="urmall-buyer-notifications"
                iconSize={30}
                className="mt-0.5 shrink-0 rounded-full border border-slate-200 bg-white shadow-sm hover:bg-slate-50"
                useHistoryLayer={false}
              />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-black uppercase tracking-wide text-emerald-700">UrMall</p>
                <h2 className="mt-1 truncate text-xl font-black text-slate-950">{t("urmall.notifications.title")}</h2>
                <p className="mt-1 text-sm font-semibold text-slate-500">{t("urmall.notifications.subtitle")}</p>
              </div>
            </header>

            <div className="min-h-0 flex-1 overflow-y-auto bg-slate-50 p-4">
              {error ? (
                <NotificationState title={t("urmall.notifications.errorTitle")} body={error} />
              ) : loading && notifications.length === 0 ? (
                <NotificationState title={t("urmall.notifications.loadingTitle")} body={t("urmall.notifications.loadingBody")} />
              ) : notifications.length === 0 ? (
                <NotificationState title={t("urmall.notifications.emptyTitle")} body={t("urmall.notifications.emptyBody")} />
              ) : (
                <div className="space-y-3">
                  {notifications.map((notification) => (
                    <article
                      key={notification.id}
                      onClick={() => notification.sourceTable === "platform_notifications" ? openNotification(notification) : markRead(notification)}
                      className={`rounded-2xl border p-3 ${!notification.read ? "kt-notif-unread kt-notif-tone-emerald" : "kt-notif-read"}`}
                    >
                      <div className="flex items-start gap-3">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-white text-emerald-700 shadow-sm">
                          {notification.sourceTable === "platform_notifications" ? <BellRing size={18} /> : <PackageCheck size={18} />}
                        </span>
                        <div className="min-w-0 flex-1">
                          {(() => {
                            const text = notificationDisplayText(notification.title, notification.body);
                            return (
                              <>
                                <h3 className="break-words text-sm font-black text-slate-950">{translateUi(text.title)}</h3>
                                {text.body ? <ExpandableText text={translateUi(text.body)} className="mt-1 text-sm font-semibold leading-5 text-slate-600" /> : null}
                              </>
                            );
                          })()}
                          {notification.createdAt ? (
                            <p className="mt-1 text-xs font-bold text-slate-400">{formatNotificationTime(notification.createdAt)}</p>
                          ) : null}
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              if (notification.sourceTable === "platform_notifications") openNotification(notification);
                              else viewOrder(notification);
                            }}
                            className="kt-touchable mt-3 text-sm font-black text-emerald-700 hover:text-emerald-800"
                          >
                            {notification.actionLabel || i18nText("ui.literals.kcf9b77061f7b")}
                          </button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      </AppPortal>
    </>
  );
}

function NotificationState({ title, body }) {
  useUiLocale();
  return (
    <div className="rounded-2xl border border-slate-100 bg-white p-5 text-center">
      <Bell className="mx-auto text-slate-300" size={28} />
      <h3 className="mt-3 text-sm font-black text-slate-950">{translateUi(title)}</h3>
      <p className="mt-1 text-sm font-semibold text-slate-500">{body}</p>
    </div>
  );
}
