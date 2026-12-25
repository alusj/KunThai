import { useEffect, useState } from "react";

import { createSavedList } from "../lib/savedList";
import { MARKETPLACE_BUSINESS_CHANGED_EVENT, readCachedActiveRegisteredBusinessId } from "../services/marketplace/sellerRegistrationService";
import { registerSellerMemory } from "./sellerMemoryRegistry";

// A seller list (store timeline, urgent tasks) of the active business. Its
// saved copies go with the seller's account (sellerMemoryRegistry).
export function createSavedSellerList({ storageKey, fetchItems }) {
  return createSavedList({
    storageKey,
    fetchItems,
    ownerId: readCachedActiveRegisteredBusinessId,
    memory: registerSellerMemory({ businessId: "", items: null, loadedAt: 0 }),
  });
}

export function useSavedSellerList(list) {
  const [items, setItems] = useState(() => list.peek());

  useEffect(() => {
    const unsubscribe = list.subscribe(setItems);
    const onBusinessChanged = () => {
      setItems(list.peek());
      list.load().catch(() => {});
    };
    window.addEventListener(MARKETPLACE_BUSINESS_CHANGED_EVENT, onBusinessChanged);
    setItems(list.peek());
    // The badge that led here has usually just read the same list.
    list.load({ maxAgeMs: 5000 }).catch(() => {});
    return () => {
      unsubscribe();
      window.removeEventListener(MARKETPLACE_BUSINESS_CHANGED_EVENT, onBusinessChanged);
    };
  }, [list]);

  return items;
}
