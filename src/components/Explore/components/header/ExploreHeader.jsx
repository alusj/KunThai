import { useEffect,useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  Bell,
  Image,
  Menu,
  Megaphone,
  MessageCircle,
  Mic,
  PenSquare,
  Plus,
  Search,
  Tag,
  Video,
  X,
} from "lucide-react";

import { useExploreNotifications } from "../../../../Backend/hooks/useExploreNotifications";
import { useExploreMessageStatus } from "../../../../Backend/hooks/useExploreMessageStatus";
import {
  EXPLORE_NOTIFICATION_SEEN_SCOPE,
  EXPLORE_MESSAGE_SEEN_SCOPE,
  markNotificationScopeVisited,
  markNotificationsSeen,
  readNotificationScopeVisitedAt,
  subscribeNotificationSeen,
  unseenNotifications,
} from "../../../../Backend/services/notificationSeenStore";
import { spaceNewsBesides } from "../../../../Backend/services/explore/spaceNoticesModel";
import { isFeatureAvailable } from "../../../../data/globalFeatureAvailability";
import { useI18n } from "../../../../i18n";
import PremiumHeader, { PremiumHeaderButton } from "../../../shared/PremiumHeader";
import useBodyScrollLock from "../../../shared/useBodyScrollLock";
import { haptics } from "../../../../Backend/services/feedbackService";
import { requestMarketplaceScreen } from "../../../../Backend/services/notificationBannerService";
import SearchOverlay from "./search/SearchOverlay";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../../i18n/index.js";

const CREATE_MENU_EXIT_MS = 280;
const NO_NEWS = [];

export default function ExploreHeader({ currentProfile, onAlertsClick, onNavigate, onCreateSelect, onSearchResult, onOverlayChange, spaceActivityTotal = 0, spaceNews = NO_NEWS }) {
  const { t } = useI18n();
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchInitialQuery, setSearchInitialQuery] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [createClosing, setCreateClosing] = useState(false);
  const [bellBadgeCount, setBellBadgeCount] = useState(0);
  const { notifications } = useExploreNotifications(currentProfile?.userId || "");
  const messageStatus = useExploreMessageStatus(currentProfile?.userId || "");
  const latestMessage = useMemo(
  () =>
    notifications.find(
      (item) => item.type !== "message"
    )?.message || "",
  [notifications]
);
  const createVisible = createOpen || createClosing;

  useBodyScrollLock(createVisible);

  useEffect(() => {
    function handleSearchQuery(event) {
      const query = String(event.detail?.query || "").trim();
      if (!query) return;
      if (event.detail) event.detail.handled = true;
      setCreateOpen(false);
      setSearchInitialQuery(query);
      setSearchOpen(true);
    }

    window.addEventListener("explore-search-query", handleSearchQuery);
    return () => window.removeEventListener("explore-search-query", handleSearchQuery);
  }, []);

  // A post KAI wrote (or a tapped alert) opens the feed itself: the search
  // panel and the create menu left open on it would keep the page locked.
  useEffect(() => {
    function handleOpenTab(event) {
      if (event.detail?.closeMenus !== true) return;
      setSearchOpen(false);
      setCreateOpen(false);
      setCreateClosing(false);
    }

    window.addEventListener("explore-open-tab", handleOpenTab);
    return () => window.removeEventListener("explore-open-tab", handleOpenTab);
  }, []);

  useEffect(() => {
    onOverlayChange?.(searchOpen || createVisible);
    return () => onOverlayChange?.(false);
  }, [createVisible, onOverlayChange, searchOpen]);

  useEffect(() => {
    if (!createVisible) return undefined;

    function handleKeyDown(event) {
      if (event.key === "Escape") {
        setCreateOpen(false);
        setCreateClosing(true);
        window.setTimeout(() => setCreateClosing(false), CREATE_MENU_EXIT_MS);
      }
    }

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [createVisible]);

  useEffect(() => {
    function refreshBadge() {
      const unseen = unseenNotifications(EXPLORE_NOTIFICATION_SEEN_SCOPE, notifications);
      // News of a Space the person runs shows there too, one card for a Space.
      setBellBadgeCount(unseen.length + spaceNewsBesides(spaceNews, unseen, readNotificationScopeVisitedAt(EXPLORE_NOTIFICATION_SEEN_SCOPE)));
    }

    refreshBadge();
    return subscribeNotificationSeen((event) => {
      if (event.detail?.scope === EXPLORE_NOTIFICATION_SEEN_SCOPE || event.detail?.scope === "*") refreshBadge();
    });
  }, [notifications, spaceNews]);

  function closeCreateMenu(afterClose) {
    if (!createOpen && !createClosing) {
      afterClose?.();
      return;
    }

    setCreateOpen(false);
    setCreateClosing(true);
    window.setTimeout(() => {
      setCreateClosing(false);
      afterClose?.();
    }, CREATE_MENU_EXIT_MS);
  }

  function toggleCreateMenu() {
    if (createOpen || createClosing) {
      closeCreateMenu();
      return;
    }

    setCreateOpen(true);
  }

  function selectCreateType(type) {
    closeCreateMenu(() => onCreateSelect?.(type));
  }

  function openAlerts() {
    markNotificationScopeVisited(EXPLORE_NOTIFICATION_SEEN_SCOPE);
    markNotificationsSeen(EXPLORE_NOTIFICATION_SEEN_SCOPE, notifications);
    setBellBadgeCount(0);
    onAlertsClick?.();
  }

  function openMessages() {
    markNotificationScopeVisited(EXPLORE_MESSAGE_SEEN_SCOPE);
    onNavigate?.("Messages");
  }

  return (
    <>
      <div className="w-full max-w-full overflow-x-clip">
        <SearchOverlay
          initialQuery={searchInitialQuery}
          open={searchOpen}
          onClose={() => {
            setSearchOpen(false);
            setSearchInitialQuery("");
          }}
          onOpenResult={onSearchResult}
        />
        <PremiumHeader
          accent="sky"
          title="Explore"
          left={(
            <>
              {/* The menu lists the person's Spaces; its badge counts their new activity. */}
              <PremiumHeaderButton
                anchor="menu"
                icon={Menu}
                badge={spaceActivityTotal}
                label={t("explore.openMenu")}
                onClick={() => {
                  // Opening the Explore menu gives a light tap.
                  haptics.light();
                  onNavigate?.("Menu");
                }}
              />
              <PremiumHeaderButton
                active={messageStatus.active}
                accent="sky"
                badge={messageStatus.unreadCount}
                icon={MessageCircle}
                label={messageStatus.activity ? t("explore.messagesActiveNow") : t("explore.messages")}
                onClick={openMessages}
              />
            </>
          )}
          right={(
            <>
              <PremiumHeaderButton
                icon={Search}
                label={t("explore.search")}
                onClick={() => {
                  setCreateOpen(false);
                  setSearchInitialQuery("");
                  setSearchOpen(true);
                }}
              />
              <PremiumHeaderButton
                active
                accent="sky"
                direction="explore-create"
                icon={createVisible ? X : Plus}
                label={createVisible ? t("explore.closeCreateMenu") : t("explore.create")}
                onClick={toggleCreateMenu}
              />
              <PremiumHeaderButton
                className="kt-explore-bell"
                badgeMotion="ring"
                badge={bellBadgeCount}
                icon={Bell}
                label={t("explore.notifications")}
                onClick={openAlerts}
                title={latestMessage || t("explore.notifications")}
              />
            </>
          )}
        />
      </div>

      {createVisible
        ? createPortal(
            <div className="fixed inset-0 z-[90] flex items-start justify-center px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-[calc(env(safe-area-inset-top)+5.25rem)] sm:items-center sm:pt-4">
              <button
                type="button"
                aria-label={t("explore.closeCreateMenu")}
                className={`${createClosing ? "kt-create-popup-backdrop-out" : "kt-create-popup-backdrop"} absolute inset-0 cursor-default`}
                onClick={() => closeCreateMenu()}
              />
              <div
                role="dialog"
                aria-modal="true"
                aria-label={t("explore.create")}
                className={`relative z-10 w-full max-w-sm rounded-[28px] border border-white/80 bg-white/95 p-3 text-left shadow-2xl shadow-slate-950/20 ${
                  createClosing ? "kt-toast-collapse-out" : "kt-toast-expand-in"
                }`}
                onClick={(event) => event.stopPropagation()}
              >
                <div className="flex items-center justify-between px-2 pb-3 pt-1">
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-[0.24em] text-sky-700">KunThai</p>
                    <h2 className="mt-1 text-xl font-black text-slate-950">{t("explore.create")}</h2>
                  </div>
                  <button
                    type="button"
                    aria-label={t("explore.closeCreateMenu")}
                    className="kt-pressable grid h-10 w-10 place-items-center rounded-2xl border border-slate-200 bg-white text-slate-600 shadow-sm hover:border-slate-300 hover:text-slate-950"
                    onClick={() => closeCreateMenu()}
                  >
                    <X size={18} strokeWidth={2.35} absoluteStrokeWidth />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <CreateMenuItem accent="sky" icon={PenSquare} label={t("explore.typeText")} onClick={() => selectCreateType("text")} />
                  <CreateMenuItem accent="emerald" icon={Image} label={t("explore.typePhoto")} onClick={() => selectCreateType("image")} />
                  <CreateMenuItem accent="violet" icon={Mic} label={t("explore.typeVoice")} onClick={() => selectCreateType("voice")} />
                  <CreateMenuItem accent="rose" icon={Video} label={t("explore.typeVideo")} onClick={() => selectCreateType("video")} />
                </div>
                {isFeatureAvailable("adverts", currentProfile?.countryCode || currentProfile?.country || {}) ? (
                  <button
                    type="button"
                    onClick={() => selectCreateType("advert")}
                    className="kt-pressable mt-2 flex w-full items-center gap-3 rounded-[22px] border-2 border-amber-300 bg-amber-50/80 p-4 text-left shadow-sm shadow-amber-900/[0.05] hover:border-amber-400 hover:bg-amber-50"
                  >
                    <span className="grid h-11 w-11 place-items-center rounded-2xl bg-white text-amber-700 ring-1 ring-amber-100">
                      <Megaphone size={20} strokeWidth={2.3} absoluteStrokeWidth />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-base font-black text-slate-950">{t("explore.advertisement")}</span>
                      <span className="mt-0.5 block text-xs font-bold leading-5 text-slate-500">{t("explore.advertisementDesc")}</span>
                    </span>
                  </button>
                ) : null}
                {/* Selling one item lives in UrMall; this only points there. */}
                {isFeatureAvailable("urmall", currentProfile?.countryCode || currentProfile?.country || {}) ? (
                  <button
                    type="button"
                    onClick={() => closeCreateMenu(() => requestMarketplaceScreen("sell-item"))}
                    className="kt-pressable mt-2 flex w-full items-center gap-3 rounded-[22px] border-2 border-teal-200 bg-teal-50/70 p-4 text-left shadow-sm shadow-teal-900/[0.05] hover:border-teal-300 hover:bg-teal-50"
                  >
                    <span className="grid h-11 w-11 place-items-center rounded-2xl bg-white text-teal-700 ring-1 ring-teal-100">
                      <Tag size={20} strokeWidth={2.3} absoluteStrokeWidth />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-base font-black text-slate-950">{t("urmallPeople.explore.sellTitle")}</span>
                      <span className="mt-0.5 block text-xs font-bold leading-5 text-slate-500">{t("urmallPeople.explore.sellBody")}</span>
                    </span>
                  </button>
                ) : null}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

// Bold, accent-coloured borders distinguish each post type at a glance. The
// border colours are 300-weight so they stay visible on both the light cards
// and the dark-mode surfaces the appearance layer swaps in.
const createItemAccent = {
  emerald: { chip: "bg-emerald-50 text-emerald-700 ring-emerald-100", frame: "border-emerald-300 hover:border-emerald-400" },
  rose: { chip: "bg-rose-50 text-rose-700 ring-rose-100", frame: "border-rose-300 hover:border-rose-400" },
  sky: { chip: "bg-sky-50 text-sky-700 ring-sky-100", frame: "border-sky-300 hover:border-sky-400" },
  violet: { chip: "bg-violet-50 text-violet-700 ring-violet-100", frame: "border-violet-300 hover:border-violet-400" },
};

function CreateMenuItem({ accent = "sky", icon, label, onClick }) {
  useUiLocale();
  const Icon = icon;
  const accentStyles = createItemAccent[accent] || createItemAccent.sky;

  return (
    <button
      type="button"
      onClick={onClick}
      className={`kt-create-popup-item kt-pressable flex min-h-24 w-full flex-col items-start justify-between rounded-[22px] border-2 bg-white p-4 text-left shadow-sm shadow-slate-950/[0.04] hover:bg-slate-50 ${accentStyles.frame}`}
    >
      <span className={`grid h-11 w-11 place-items-center rounded-2xl ring-1 ${accentStyles.chip}`}>
        {Icon ? <Icon size={20} strokeWidth={2.3} absoluteStrokeWidth /> : null}
      </span>
      <span className="text-base font-black text-slate-950">{translateUi(label)}</span>
    </button>
  );
}
