// NotificationButton.jsx
// Displays operator or passenger transport notifications.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useBackToClose } from "../../../Backend/hooks/useBrowserBack";
import { Bell, BellRing, Truck } from "lucide-react";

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
import ExpandableText from "../../shared/ExpandableText";
import { readNotificationList, savedSessionUserId, writeNotificationList } from "../../../Backend/services/notificationListCache";
import { PLATFORM_NOTIFICATIONS_CHANGED_EVENT } from "../../../Backend/services/surfaceNotificationModels";

export default function NotificationButton({ companyAccount, openRequest = 0, operatorAccount, onOpenChange, onUnreadCountChange, onViewFleet, onViewTrip }) {
  useI18n();
  const [open, setOpen] = useState(false);
  // Opening the bell must not rebuild the live channels or wait for the
  // network: the list starts from the copy saved on this phone and the
  // refresh reads "open" from a ref.
  const openRef = useRef(open);
  openRef.current = open;
  const [notifications, setNotifications] = useState(() => readNotificationList("urride-passenger"));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const seenScope = "transport:passenger";
  const readScope = `${seenScope}:read`;

  const notificationsRef = useRef(notifications);
  notificationsRef.current = notifications;

  const unreadCount = useMemo(
    () => notifications.filter((notification) => notification.unread).length,
    [notifications],
  );

  const refreshNotifications = useCallback(({ quiet = false } = {}) => {
    let alive = true;
    const open = openRef.current;
    if (open && !quiet) setLoading(true);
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
        const badgeItems = open
          ? applySeenNotificationState(seenScope, items.map((item) => ({ ...item, unread: false })))
          : applySeenNotificationState(seenScope, items);
        const readItems = applySeenNotificationState(readScope, items);
        const nextItems = badgeItems.map((item, index) => ({
          ...item,
          read: items[index]?.unread === false || readItems[index]?.unread === false,
        }));
        if (open) markNotificationsSeen(seenScope, items);
        setNotifications(nextItems);
        writeNotificationList("urride-passenger", nextItems);

      })
      .catch((err) => {
        if (alive) {
          // Keep what is on screen (the saved list); only an empty bell
          // shows the error.
          if (!notificationsRef.current.length) setError(inlineErrorMessage(err, t("urride.notifications.loadError")));
        }
      })
      .finally(() => {
        if (alive && open && !quiet) setLoading(false);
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

  useEffect(() => subscribeNotificationSeen(() => refreshNotifications({ quiet: true })), [refreshNotifications]);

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

  // Opening shows the saved list at once; the spinner only shows when there
  // is nothing to show yet.
  useEffect(() => {
    return refreshNotifications({ quiet: !open || notificationsRef.current.length > 0 });
  }, [open, refreshNotifications]);

  // Back in the app: alerts sent while it was away never came live.
  useEffect(() => {
    const refreshQuietly = (event) => {
      const sector = String(event?.detail?.sector || "");
      if (!sector || sector === "all") refreshNotifications({ quiet: true });
    };
    window.addEventListener(PLATFORM_NOTIFICATIONS_CHANGED_EVENT, refreshQuietly);
    return () => window.removeEventListener(PLATFORM_NOTIFICATIONS_CHANGED_EVENT, refreshQuietly);
  }, [refreshNotifications]);

  useEffect(() => {
    const refreshQuietly = () => refreshNotifications({ quiet: true });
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
    subscribeToSurfacePlatformNotifications("transport", () => refreshNotifications({ quiet: true }))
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
    if (openRequest) setOpen(true);
  }, [openRequest]);

  useEffect(() => {
    if (!open) return;

    setNotifications((current) => {
      if (!current.length) return current;
      markNotificationsSeen(seenScope, current);
      if (!current.some((notification) => notification.unread)) return current;
      return current.map((notification) => (
        notification.unread ? { ...notification, unread: false } : notification
      ));
    });
  }, [notifications.length, open, seenScope]);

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
          onClick={() => setOpen(true)}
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
              ) : loading && notifications.length === 0 ? (
                <NotificationState title={t("urride.notifications.loadingTitle")} body={t("urride.notifications.loadingBody")} />
              ) : notifications.length === 0 ? (
                <NotificationState title={t("urride.notifications.emptyTitle")} body={t("urride.notifications.emptyBody")} />
              ) : (
                <div className="space-y-3">
                  {notifications.map((notification) => (
                    <article
                      key={notification.id}
                      onClick={() => notification.sourceTable === "platform_notifications" ? openPlatformNotification(notification) : markNotificationRead(notification)}
                      className={`rounded-2xl border p-3 ${
                        !notification.read ? "kt-notif-unread kt-notif-tone-green" : "kt-notif-read"
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-white text-green-700 shadow-sm">
                          {notification.sourceTable === "platform_notifications" ? <BellRing size={18} /> : <Truck size={18} />}
                        </span>
                        <div className="min-w-0 flex-1">
                          {(() => {
                            const text = notificationDisplayText(notification.title, notification.body);
                            return (
                              <>
                                <div className="flex items-start justify-between gap-3">
                                  <h3 className="break-words text-sm font-black text-slate-950">{translateUi(text.title)}</h3>
                                </div>
                                {text.body ? <ExpandableText text={text.body} className="mt-1 text-sm font-semibold text-slate-600" /> : null}
                              </>
                            );
                          })()}
                          {notification.meta ? (
                            <p className="mt-1 text-xs font-bold text-slate-400">{notification.meta}</p>
                          ) : null}

                          {notification.sourceTable === "platform_notifications" ? (
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                openPlatformNotification(notification);
                              }}
                              className="kt-touchable mt-3 text-sm font-black text-green-700 hover:text-green-800"
                            >
                              {notification.actionLabel || i18nText("ui.literals.kcf9b77061f7b")}
                            </button>
                          ) : notification.tripId ? (
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                runNotificationAction(() => {
                                  markNotificationRead(notification);
                                  setOpen(false);
                                  onViewTrip?.(notification.tripId);
                                });
                              }}
                              className="kt-touchable mt-3 text-sm font-black text-green-700 hover:text-green-800"
                            >
                              {notification.actionLabel || t("urride.notifications.viewTrip")}
                            </button>
                          ) : notification.fleetId ? (
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                runNotificationAction(() => {
                                  markNotificationRead(notification);
                                  setOpen(false);
                                  onViewFleet?.(notification.fleetId);
                                });
                              }}
                              className="kt-touchable mt-3 text-sm font-black text-green-700 hover:text-green-800"
                            >
                              {t("urride.notifications.viewFleet")}
                            </button>
                          ) : null}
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
    <div className="rounded-2xl border border-slate-100 bg-slate-50 p-5 text-center">
      <h3 className="text-sm font-black text-slate-950">{translateUi(title)}</h3>
      <p className="mt-1 text-sm font-semibold text-slate-500">{body}</p>
    </div>
  );
}
