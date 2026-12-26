import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { recordCampaignClick, recordCampaignRead, recordCampaignSeenInInbox } from "../services/campaigns/campaignDeliveryService";
import { markNotificationsSeen, unseenNotifications } from "../services/notificationSeenStore";
import { mapSurfacePlatformNotification } from "../services/surfaceNotificationModels";
import { openUnifiedNotification } from "../services/unifiedNotificationService";

/**
 * A dashboard's notifications while they are on screen: on the list is seen,
 * so its bell stops counting them, on every phone. `fresh` holds what was new
 * since the last visit; those keep their tint while the list is open.
 * `active` is false for a list that is loaded but not shown.
 */
export function useNoticeList({ active = true, notices, scope }) {
  const [fresh, setFresh] = useState(() => new Set());

  useLayoutEffect(() => {
    if (!active) return;
    const unseen = unseenNotifications(scope, notices, { unreadOnly: true });
    if (!unseen.length) return;
    setFresh((current) => new Set([...current, ...unseen.map((notice) => notice.id)]));
    markNotificationsSeen(scope, unseen);
  }, [active, notices, scope]);

  return fresh;
}

/** KunThai's news on such a list: counted as seen, and what its button does. */
export function useNoticeNews({ campaigns, setCampaigns, onOpened }) {
  const reported = useRef(new Set());

  useEffect(() => {
    campaigns.forEach((item) => {
      if (item.seen_at || reported.current.has(item.id)) return;
      reported.current.add(item.id);
      recordCampaignSeenInInbox(item).catch(() => {});
    });
  }, [campaigns]);

  return function openNews(item) {
    if (item.action_target) {
      if (!openUnifiedNotification(mapSurfacePlatformNotification(item))) return;
      recordCampaignClick(item, { cta: true }).catch(() => {});
    } else {
      if (item.status !== "unread") return;
      recordCampaignRead(item).catch(() => {});
    }
    setCampaigns((current) => current.map((known) => (known.id === item.id ? { ...known, status: "read" } : known)));
    if (item.action_target) onOpened?.(item);
  };
}
