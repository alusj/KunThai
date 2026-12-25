import { MessageCircle, Plus, Search, ShoppingBag, Store } from "lucide-react";
import { useEffect, useState } from "react";
import { useSellerBusinessStatus } from "../../../Backend/hooks/useSellerBusinessStatus";
import {
  markNotificationScopeVisited,
  markNotificationsSeen,
  subscribeNotificationSeen,
} from "../../../Backend/services/notificationSeenStore";
import { guardGuestAction } from "../../../Backend/services/guestModeService";
import { useAccountType } from "../../../Backend/services/accountTypeService";
import { useI18n } from "../../../i18n";
import { onLiveActivity } from "../../../Backend/services/liveActivity";
import { fetchBuyerMessages, fetchBuyerOrders } from "../../../Backend/services/marketplace/buyerMarketplaceService";
import PremiumHeader, { PremiumHeaderButton } from "../../shared/PremiumHeader";
import BuyerNotifications from "./BuyerNotifications";
import Cart from "./Cart/Cart";
import Menu from "./Menu/Menu";
import { usePeopleAttentionCount, useServiceJobsAttentionCount } from "../people/peopleHooks";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../i18n/index.js";

const BUYER_MESSAGE_SCOPE = "urmall:buyer:messages";

function mapHeaderItem(prefix, item) {
  const baseId = item.id || item.conversationKey || item.businessId || item.createdAt;
  const changeKey = [item.status, item.createdAt].filter(Boolean).join(":");

  return {
    id: `${prefix}:${baseId}${changeKey ? `:${changeKey}` : ""}`,
    unread: item.unread !== false,
    created_at: item.updated_at || item.updatedAt || item.created_at || item.createdAt || null,
  };
}

export default function MarketplaceHeader({
  onMyBizClick,
  onSellChoiceClick,
  onMessagesClick,
  onOrdersClick,
  onSearchClick,
  searchOpen = false,
  activeUtility,
  onActivityChange,
  onNotificationCountChange,
  onNotificationStateChange,
  onRequestedMenuScreenHandled,
  requestedMenuScreen = "",
  sellerNotificationCount = 0,
}) {
  const { t } = useI18n();
  const { loading, hasBusiness } = useSellerBusinessStatus();
  const { canRegister, loading: accountTypeLoading } = useAccountType();
  const [orderItems, setOrderItems] = useState([]);
  const [messageItems, setMessageItems] = useState([]);
  const [notificationCount, setNotificationCount] = useState(0);
  const [, setSeenVersion] = useState(0);
  const [cartOpen, setCartOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const businessLabel = loading || hasBusiness ? t("urmall.header.openWorkspace") : t("urmallPeople.choice.buttonLabel");
  // Listings waiting for a "Still for sale?" answer and service jobs waiting
  // on me (a request to quote, a quote to answer), shown on the "+".
  const peopleAttentionCount = usePeopleAttentionCount() + useServiceJobsAttentionCount();
  // Pending orders are actionable. Merely viewing them must not clear the
  // badge; it disappears only after the order status changes.
  const orderCount = orderItems.length;
  // The message badge tracks live unread seller messages: it only clears when
  // the buyer actually opens the conversation (which marks it read), not when
  // the header is merely glanced at.
  const messageCount = messageItems.length;
  const activeHint = messageCount ? "messages" : "";
  const unreadCount = notificationCount + messageCount;

  useEffect(() => {
    onNotificationCountChange?.(unreadCount);
    onNotificationStateChange?.({
      orderCount,
      messageCount,
      notificationCount,
      totalCount: unreadCount,
    });
  }, [messageCount, notificationCount, onNotificationCountChange, onNotificationStateChange, orderCount, unreadCount]);

  useEffect(() => {
    onActivityChange?.(cartOpen || menuOpen || notificationsOpen);
    return () => onActivityChange?.(false);
  }, [cartOpen, menuOpen, notificationsOpen, onActivityChange]);

  useEffect(() => {
    let alive = true;

    async function loadOrderCount() {
      try {
        const orders = await fetchBuyerOrders();
        if (alive) {
          setOrderItems(
            orders
              .filter((order) => String(order.status || "").toLowerCase() === "pending")
              .map((order) => mapHeaderItem("buyer-order", order)),
          );
        }
      } catch {
        if (alive) setOrderItems([]);
      }
    }

    loadOrderCount();
    // The events below refresh the badge the moment an order changes; this poll is
    // only a missed-event backstop, so it runs infrequently to save Egress.
    const interval = window.setInterval(loadOrderCount, 60000);
    window.addEventListener("marketplace-orders-updated", loadOrderCount);
    const stopLive = onLiveActivity("marketplace", loadOrderCount);
    return () => {
      alive = false;
      stopLive();
      window.clearInterval(interval);
      window.removeEventListener("marketplace-orders-updated", loadOrderCount);
    };
  }, []);

  useEffect(() => {
    let alive = true;

    async function loadMessageCount() {
      try {
        const messages = await fetchBuyerMessages();
        if (alive) {
          setMessageItems(messages.filter((message) => message.unread).map((message) => mapHeaderItem("buyer-message", message)));
        }
      } catch {
        if (alive) setMessageItems([]);
      }
    }

    loadMessageCount();
    // Events below refresh on new/read messages; this poll is only a backstop.
    const interval = window.setInterval(loadMessageCount, 60000);
    window.addEventListener("marketplace-message-sent", loadMessageCount);
    window.addEventListener("marketplace-seller-messages-updated", loadMessageCount);
    const stopLive = onLiveActivity("marketplace", loadMessageCount);
    return () => {
      alive = false;
      stopLive();
      window.clearInterval(interval);
      window.removeEventListener("marketplace-message-sent", loadMessageCount);
      window.removeEventListener("marketplace-seller-messages-updated", loadMessageCount);
    };
  }, []);

  useEffect(() => {
    return subscribeNotificationSeen(() => setSeenVersion((version) => version + 1));
  }, []);

  useEffect(() => {
    if (activeUtility === "messages" && messageItems.length) markNotificationsSeen(BUYER_MESSAGE_SCOPE, messageItems);
  }, [activeUtility, messageItems]);

  function openMessages() {
    markNotificationsSeen(BUYER_MESSAGE_SCOPE, messageItems);
    markNotificationScopeVisited(BUYER_MESSAGE_SCOPE);
    setSeenVersion((version) => version + 1);
    onMessagesClick?.();
  }

  // The business / "+" button (or its loading placeholder) is a sixth button.
  // Everyone gets it now: without a workspace it opens the choice of selling
  // one item, offering a service or (business accounts) registering a business.
  const showsBusinessButton = true;

  return (
    <PremiumHeader
      accent="emerald"
      centerIcon={ShoppingBag}
      title="UrMall"
      className="z-20"
      crowded={showsBusinessButton}
      left={(
        // An existing workspace (owned or administered) always stays reachable;
        // without one, "+" opens the sell / offer a service / register choice
        // (a Personal account never sees "Register business" in it).
        loading || (!hasBusiness && accountTypeLoading) ? (
          <div
            className="kt-premium-icon-button kt-premium-icon-button-square kt-startup-shimmer rounded-full border-slate-200 bg-slate-200/70"
            data-loading-region="seller-entry"
            aria-hidden="true"
          />
        ) : (
          <PremiumHeaderButton
            active={!hasBusiness}
            accent="emerald"
            badge={hasBusiness ? sellerNotificationCount : peopleAttentionCount}
            direction={hasBusiness || !canRegister ? undefined : "urmall-register"}
            icon={hasBusiness ? Store : Plus}
            label={translateUi(businessLabel)}
            onClick={() => {
              if (guardGuestAction("open", "seller workspace")) return;
              if (hasBusiness || !onSellChoiceClick) onMyBizClick?.();
              else onSellChoiceClick();
            }}
          />
        )
      )}
      right={(
        <>
          <PremiumHeaderButton
            active={searchOpen}
            accent="emerald"
            direction="urmall-search"
            icon={Search}
            label={searchOpen ? t("urmall.header.closeSearch") : t("urmall.header.searchProducts")}
            onClick={() => onSearchClick?.()}
          />
          <HeaderButtonWithHint
            hint={t("urmall.header.newSellerMessage")}
            visible={activeHint === "messages"}
            onClick={openMessages}
          >
            <PremiumHeaderButton
              active={activeUtility === "messages"}
              accent="emerald"
              badge={messageCount}
              direction="urmall-messages"
              icon={MessageCircle}
              label={t("urmall.header.openMessages")}
              onClick={openMessages}
            />
          </HeaderButtonWithHint>
          <BuyerNotifications
            onOpenChange={setNotificationsOpen}
            onUnreadCountChange={setNotificationCount}
            onViewOrders={onOrdersClick}
          />
          <Cart onOpenChange={setCartOpen} />
          <Menu
            badge={orderCount}
            onOpenChange={setMenuOpen}
            requestedScreen={requestedMenuScreen}
            onRequestedScreenHandled={onRequestedMenuScreenHandled}
          />
        </>
      )}
    />
  );
}

function HeaderButtonWithHint({ children, hint, onClick, visible }) {
  useUiLocale();
  return (
    <div className="relative">
      {children}
      {visible ? (
        <button
          type="button"
          onClick={onClick}
          className="absolute right-0 top-[calc(100%+0.55rem)] z-50 w-36 rounded-xl border border-emerald-100 bg-white px-3 py-2 text-left text-xs font-black text-slate-700 shadow-xl shadow-slate-900/10"
        >
          {translateUi(hint)}
          <span className="absolute -top-1 right-5 h-3 w-3 rotate-45 border-l border-t border-emerald-100 bg-white" />
        </button>
      ) : null}
    </div>
  );
}
