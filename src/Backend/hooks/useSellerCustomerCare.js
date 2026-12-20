import { useCallback, useEffect, useRef, useState } from "react";
import { registerSellerMemory } from "./sellerMemoryRegistry";

import { fetchSellerCustomerCare } from "../services/marketplace/sellerCustomerCareService";
import { readCachedActiveRegisteredBusinessId } from "../services/marketplace/sellerRegistrationService";

const DEFAULT_CUSTOMER_CARE = {
  metrics: null,
  conversations: [],
  supportThreads: [],
};

const SELLER_CUSTOMER_CARE_MEMORY = registerSellerMemory({
  customerCare: null,
  savedAt: 0,
});

// Customer Care as last loaded on this phone for the active business, so it
// opens with the conversations at once after a restart or an iOS page reload
// (the memory copy above is lost then). Cleared with the seller's account
// (sellerMemoryRegistry SELLER_ACCOUNT_STORAGE_KEYS).
export const CUSTOMER_CARE_STORAGE_KEY = "kunthai.sellerCustomerCare";

function readStoredCustomerCare() {
  try {
    const businessId = readCachedActiveRegisteredBusinessId();
    if (!businessId) return null;
    const stored = JSON.parse(localStorage.getItem(CUSTOMER_CARE_STORAGE_KEY) || "null");
    return stored?.businessId === businessId && stored.customerCare ? stored.customerCare : null;
  } catch {
    return null;
  }
}

function storeCustomerCare(customerCare) {
  try {
    const businessId = readCachedActiveRegisteredBusinessId();
    if (!businessId) return;
    localStorage.setItem(CUSTOMER_CARE_STORAGE_KEY, JSON.stringify({
      businessId,
      customerCare: {
        ...customerCare,
        conversations: (customerCare.conversations || []).slice(0, 40),
        supportThreads: (customerCare.supportThreads || []).slice(0, 20),
      },
    }));
  } catch {
    // Storage full or unavailable: Customer Care just loads from the network.
  }
}

// The memory copy, else the one saved on this phone for the active business.
function cachedCustomerCareNow() {
  if (SELLER_CUSTOMER_CARE_MEMORY.customerCare) return SELLER_CUSTOMER_CARE_MEMORY.customerCare;
  const stored = readStoredCustomerCare();
  if (!stored) return null;
  SELLER_CUSTOMER_CARE_MEMORY.customerCare = { ...DEFAULT_CUSTOMER_CARE, ...stored };
  return SELLER_CUSTOMER_CARE_MEMORY.customerCare;
}

function normalizeCustomerCare(customerCare) {
  return { ...DEFAULT_CUSTOMER_CARE, ...customerCare };
}

function hasCustomerCareData(customerCare) {
  return Boolean(
    customerCare?.metrics ||
      customerCare?.conversations?.length ||
      customerCare?.supportThreads?.length,
  );
}

export function useSellerCustomerCare() {
  const [customerCare, setCustomerCare] = useState(() => cachedCustomerCareNow() || DEFAULT_CUSTOMER_CARE);
  const [loading, setLoading] = useState(() => !hasCustomerCareData(cachedCustomerCareNow()));
  const [refreshing, setRefreshing] = useState(false);
  const customerCareRef = useRef(customerCare);

  useEffect(() => {
    customerCareRef.current = customerCare;
  }, [customerCare]);

  const load = useCallback(async () => {
    const cachedCustomerCare = cachedCustomerCareNow();
    const hasCachedCustomerCare = hasCustomerCareData(cachedCustomerCare) || hasCustomerCareData(customerCareRef.current);

    if (cachedCustomerCare) {
      setCustomerCare(cachedCustomerCare);
    }

    if (hasCachedCustomerCare) {
      setLoading(false);
      setRefreshing(true);
    } else {
      setLoading(true);
      setRefreshing(false);
    }

    try {
      const nextCustomerCare = normalizeCustomerCare(await fetchSellerCustomerCare());
      SELLER_CUSTOMER_CARE_MEMORY.customerCare = nextCustomerCare;
      SELLER_CUSTOMER_CARE_MEMORY.savedAt = Date.now();
      storeCustomerCare(nextCustomerCare);
      setCustomerCare(nextCustomerCare);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const cachedCustomerCare = cachedCustomerCareNow();

    if (cachedCustomerCare) {
      setCustomerCare(cachedCustomerCare);
      setLoading(false);
      setRefreshing(true);
    } else {
      setLoading(true);
      setRefreshing(false);
    }

    fetchSellerCustomerCare()
      .then((nextCustomerCare) => {
        const normalizedCustomerCare = normalizeCustomerCare(nextCustomerCare);
        SELLER_CUSTOMER_CARE_MEMORY.customerCare = normalizedCustomerCare;
        SELLER_CUSTOMER_CARE_MEMORY.savedAt = Date.now();
        storeCustomerCare(normalizedCustomerCare);
        if (active) {
          setCustomerCare(normalizedCustomerCare);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) {
          setLoading(false);
          setRefreshing(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    window.addEventListener("marketplace-message-sent", load);
    window.addEventListener("marketplace-seller-messages-updated", load);
    return () => {
      window.removeEventListener("marketplace-message-sent", load);
      window.removeEventListener("marketplace-seller-messages-updated", load);
    };
  }, [load]);

  return {
    ...customerCare,
    loading,
    isInitialLoading: loading && !hasCustomerCareData(customerCare),
    refreshing,
    isRefreshing: refreshing,
    reload: load,
  };
}
