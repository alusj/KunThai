import { useCallback, useEffect, useState } from "react";

import { fetchCampaignInbox, subscribeToCampaignDeliveries } from "../services/campaigns/campaignDeliveryService";
import { readNotificationList, writeNotificationList } from "../services/notificationListCache";

/**
 * Admin campaigns delivered to one dashboard inbox (seller, operator or
 * company). Starts from the list saved on this phone, so nothing slides in
 * above a list already on screen, and refreshes in real time; `unreadCount`
 * feeds the dashboard badge.
 */
export function useCampaignInbox(inbox, { enabled = true } = {}) {
  const [items, setItems] = useState(() => (enabled && inbox ? readNotificationList(`campaigns:${inbox}`) : []));
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!enabled || !inbox) {
      setItems([]);
      return;
    }
    setLoading(true);
    try {
      const next = await fetchCampaignInbox(inbox);
      setItems(next);
      writeNotificationList(`campaigns:${inbox}`, next);
    } catch {
      // Keep what is on screen; the next realtime change retries.
    } finally {
      setLoading(false);
    }
  }, [enabled, inbox]);

  useEffect(() => {
    refresh();
    if (!enabled || !inbox) return undefined;
    let stop = () => {};
    let alive = true;
    let timer = null;
    subscribeToCampaignDeliveries(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(refresh, 300);
    }).then((unsubscribe) => {
      if (alive) stop = unsubscribe;
      else unsubscribe();
    });
    return () => {
      alive = false;
      window.clearTimeout(timer);
      stop();
    };
  }, [enabled, inbox, refresh]);

  const unreadCount = items.filter((item) => item.status === "unread").length;
  return { items, loading, unreadCount, refresh, setItems };
}
