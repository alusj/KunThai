import { useEffect, useState } from "react";
import { FiBox, FiCoffee, FiFileText, FiHeart, FiHome, FiMonitor, FiShoppingBag, FiTag } from "react-icons/fi";

import supabase from "../../../Backend/lib/supabaseClient";
import { getOnboardingProfile } from "../../../Backend/services/onboardingService";
import { validateInternationalPhone } from "../../../data/globalCountryProfiles";
import { t } from "../../../i18n";
import { deliveryGap, PARCEL_KINDS, PARCEL_SIZES, senderIdentity } from "../../services/deliveryBooking";

// What the delivery form (DeliveryBookingForm.jsx) shares with the screens
// that open it.

export const PARCEL_KIND_ICONS = {
  food: FiCoffee,
  groceries: FiShoppingBag,
  documents: FiFileText,
  clothes: FiTag,
  electronics: FiMonitor,
  medicine: FiHeart,
  household: FiHome,
  other: FiBox,
};

/** "Food", "Documents"… or the operator's own words for anything else. */
export function parcelKindLabel(kind) {
  return PARCEL_KINDS.includes(kind) ? t(`urrideDelivery.kinds.${kind}`) : kind;
}

/** The words the rider reads in the parcel line, in the sender's language. */
export function parcelLabels() {
  return {
    kinds: Object.fromEntries(PARCEL_KINDS.map((kind) => [kind, parcelKindLabel(kind)])),
    sizes: Object.fromEntries(PARCEL_SIZES.map((size) => [size, `${t(`urrideDelivery.sizes.${size}`)}: ${t(`urrideDelivery.sizes.${size}Hint`)}`])),
    fragile: t("urrideDelivery.fragile"),
  };
}

/** What KAI can fill in this form. "It can break" is marked only when ticked. */
export function kaiDeliveryKeys(draftForm) {
  return ["handover", "passengerName", "phone", "pickup", "parcelKind", "packageDescription", "parcelSize", ...(draftForm?.fragile ? ["fragile"] : []), "receives", "receiverName", "receiverPhone", "dropoff", "pickupTime", "note"];
}

/** The person sending the parcel: the signed-in KunThai account. */
export function useDeliverySender(active) {
  const [sender, setSender] = useState(null);
  useEffect(() => {
    if (!active) return undefined;
    let alive = true;
    Promise.all([
      getOnboardingProfile().catch(() => null),
      supabase.auth.getSession().then(({ data }) => data?.session?.user || null, () => null),
    ]).then(([profile, user]) => {
      if (alive) setSender(senderIdentity(profile, user));
    });
    return () => {
      alive = false;
    };
  }, [active]);
  return sender;
}

export function findDeliveryGap(form, sender) {
  return deliveryGap(form, { sender, validPhone: (value) => validateInternationalPhone(value).valid });
}

/** Brings the first missing part of the form into view. */
export function showDeliveryField(root, field) {
  const target = root?.querySelector?.(`[data-delivery-field="${field}"]`);
  target?.scrollIntoView({ block: "center", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? "auto" : "smooth" });
}
