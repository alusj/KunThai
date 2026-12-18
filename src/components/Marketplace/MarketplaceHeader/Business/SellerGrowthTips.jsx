import { useEffect, useState } from "react";

import { sellerGrowthReasons } from "../../../../Backend/services/growth/growthReasons";
import { loadSellerGrowthInput } from "../../../../Backend/services/growth/growthDataService";
import GrowthTipsCard from "../../../shared/growthTips/GrowthTipsCard";
import ShareProfileSheet from "../../../shared/share/ShareProfileSheet";

// "Get more buyers" on the seller dashboard and at the top of Seller
// Intelligence. Figures are kept per store for two minutes, so moving between
// the dashboard and its screens does not reload them.
const CACHE_MS = 2 * 60 * 1000;
const cache = new Map();

function overviewKey(overview) {
  const business = overview?.business || {};
  return [
    business.id,
    business.verificationStatus,
    business.rating,
    business.reviewCount,
    overview?.health?.score,
    overview?.today?.pendingMessages,
  ].join("|");
}

/**
 * actions: { verify, completeSetup, editProduct(productId), openMessages,
 *   readReviews, promote(productId|null) }; a missing one hides nothing but
 *   does nothing (an admin without that permission).
 */
export default function SellerGrowthTips({ overview, actions = {}, defaultOpen, className = "" }) {
  const businessId = overview?.business?.id || "";
  const key = overviewKey(overview);
  const [input, setInput] = useState(() => {
    const cached = cache.get(businessId);
    return cached && cached.key === key ? cached.input : null;
  });
  const [shareOpen, setShareOpen] = useState(false);

  useEffect(() => {
    if (!businessId) return undefined;
    const cached = cache.get(businessId);
    if (cached && cached.key === key && Date.now() - cached.at < CACHE_MS) {
      setInput(cached.input);
      return undefined;
    }
    let active = true;
    loadSellerGrowthInput(overview)
      .then((next) => {
        if (!next) return;
        cache.set(businessId, { key, at: Date.now(), input: next });
        if (active) setInput(next);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
    // `key` covers the overview fields the card reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessId, key]);

  if (!businessId || !input) return null;
  const result = sellerGrowthReasons(input);

  function handleAction(action) {
    switch (action.id) {
      case "verify":
        actions.verify?.();
        break;
      case "completeSetup":
        actions.completeSetup?.();
        break;
      case "editPrice":
      case "addPhotos":
      case "editDetails":
      case "updateStock":
        actions.editProduct?.(action.productId);
        break;
      case "openMessages":
        actions.openMessages?.();
        break;
      case "readReviews":
        actions.readReviews?.();
        break;
      case "promote":
        actions.promote?.(action.productId || null);
        break;
      case "shareStore":
        setShareOpen(true);
        break;
      default:
        break;
    }
  }

  return (
    <>
      <GrowthTipsCard kind="seller" result={result} onAction={handleAction} defaultOpen={defaultOpen} className={className} />
      <ShareProfileSheet
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        kind="seller"
        profileId={businessId}
        name={overview?.business?.name || ""}
        subtitle={overview?.business?.location || ""}
        avatarUrl={overview?.business?.logoUrl || ""}
      />
    </>
  );
}
