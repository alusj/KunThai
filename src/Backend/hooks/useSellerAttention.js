import { useMemo } from "react";

import { fetchSellerAttentionItems } from "../services/marketplace/sellerAttentionService";
import { createSavedSellerList, useSavedSellerList } from "./savedSellerList";

export const SELLER_ATTENTION_STORAGE_KEY = "kunthai.sellerAttention";

const attentionList = createSavedSellerList({ storageKey: SELLER_ATTENTION_STORAGE_KEY, fetchItems: fetchSellerAttentionItems });

// As read for the bell's badge (useSellerHeader): the list is ready before the
// bell is tapped.
export function showSellerAttention(items, businessId) {
  attentionList.set(items, businessId);
}

export function useSellerAttention() {
  const saved = useSavedSellerList(attentionList);
  const items = useMemo(() => saved || [], [saved]);

  const summary = useMemo(
    () => ({
      total: items.length,
      high: items.filter((item) => item.priority === "high").length,
      medium: items.filter((item) => item.priority === "medium").length,
      low: items.filter((item) => item.priority === "low").length,
    }),
    [items],
  );

  return { items, summary };
}
