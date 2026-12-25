import { useEffect, useMemo } from "react";

import { dismissSellerActivity, fetchSellerActivities } from "../services/marketplace/sellerActivityService";
import { createSavedSellerList, useSavedSellerList } from "./savedSellerList";

export const SELLER_ACTIVITIES_STORAGE_KEY = "kunthai.sellerActivities";

const activityList = createSavedSellerList({ storageKey: SELLER_ACTIVITIES_STORAGE_KEY, fetchItems: fetchSellerActivities });

// As read for the bell's badge (useSellerHeader): the list is ready before the
// bell is tapped.
export function showSellerActivities(activities, businessId) {
  activityList.set(activities, businessId);
}

export function useSellerActivities() {
  const saved = useSavedSellerList(activityList);
  const activities = useMemo(() => saved || [], [saved]);

  useEffect(() => {
    const refresh = () => activityList.load().catch(() => {});
    window.addEventListener("marketplace-seller-notifications-updated", refresh);
    return () => window.removeEventListener("marketplace-seller-notifications-updated", refresh);
  }, []);

  function dismissActivity(activityId) {
    if (!activityId) return;
    activityList.set((activityList.peek() || []).filter((activity) => activity.id !== activityId));
    dismissSellerActivity(activityId).catch(() => {});
  }

  const summary = useMemo(
    () => ({
      total: activities.length,
      needsAction: activities.filter((activity) => activity.actionLabel).length,
      warnings: activities.filter((activity) => activity.status === "warning").length,
    }),
    [activities],
  );

  return { activities, summary, dismissActivity, known: saved !== null };
}
