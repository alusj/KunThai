// KAI — Send Delivery's own questions (2026-12-26). A parcel is booked like
// UrRide's delivery form, not like a ride: who hands it over, where it is
// collected, what it is, and who receives it. No passengers and no hours.
//
// Pure rules: which question comes next, which answers one summary row covers,
// and the form fields the answers fill. tripBookingFlow.js asks them.

import { parcelLine } from "../../../components/services/deliveryBooking.js";

const filled = (value) => String(value || "").trim().length >= 2;

// The answers behind one row of the summary; changing the row asks them again.
export const DELIVERY_PARTS = {
  sender: { handover: "", giverName: "", giverPhone: "" },
  pickup: {},
  parcel: { parcelKind: "", packageDescription: "", parcelSize: "", fragile: null },
  receiver: { receives: "", receiverName: "", receiverPhone: "" },
};

// The person's own name and number, when they stand at that end themselves.
// Changing the row (`checkOwn`) asks the number again.
function ownGap(data, validPhone) {
  if (!filled(data.ownName)) return "ownName";
  return data.checkOwn || !validPhone(data.ownPhone) ? "ownPhone" : "";
}

const GAPS = {
  sender(data, validPhone) {
    if (!data.handover) return "handover";
    if (data.handover === "me") return ownGap(data, validPhone);
    if (!filled(data.giverName)) return "giverName";
    return validPhone(data.giverPhone) ? "" : "giverPhone";
  },
  pickup: (data) => (filled(data.pickup) ? "" : "pickup"),
  parcel(data) {
    if (!data.parcelKind) return "parcelKind";
    if (data.parcelKind === "other" && !filled(data.packageDescription)) return "package";
    if (!data.parcelSize) return "parcelSize";
    return typeof data.fragile === "boolean" ? "" : "fragile";
  },
  receiver(data, validPhone) {
    if (!data.receives) return "receives";
    if (data.receives === "me") return ownGap(data, validPhone);
    if (!filled(data.receiverName)) return "receiverName";
    return validPhone(data.receiverPhone) ? "" : "receiverPhone";
  },
};

/**
 * The next question of a delivery, "" when everything is known. `part` limits
 * it to one part of DELIVERY_PARTS (a summary row being changed).
 */
export function nextDeliveryStep(data = {}, { part = "", validPhone = filled } = {}) {
  const parts = part ? [part] : Object.keys(DELIVERY_PARTS);
  for (const name of parts) {
    const step = GAPS[name] ? GAPS[name](data, validPhone) : "";
    if (step) return step;
  }
  return "";
}

/** The answers as the delivery form's own fields. Who sends it is confirmed there, never by KAI. */
export function deliveryDraftFields(data = {}) {
  const fromMe = data.handover !== "other";
  const toMe = data.receives === "me";
  return {
    passengerName: (fromMe ? data.ownName : data.giverName) || "",
    phone: (fromMe ? data.ownPhone : data.giverPhone) || "",
    passengers: "1",
    handover: fromMe ? "me" : "other",
    parcelKind: data.parcelKind || "",
    packageDescription: data.packageDescription || "",
    parcelSize: data.parcelSize || "",
    fragile: Boolean(data.fragile),
    receives: toMe ? "me" : "other",
    receiverName: (toMe ? data.ownName : data.receiverName) || "",
    receiverPhone: (toMe ? data.ownPhone : data.receiverPhone) || "",
    senderConfirmed: false,
    ...(data.frontPictureUrl ? { frontPictureUrl: data.frontPictureUrl } : {}),
  };
}

/** The summary's own delivery rows: who hands it over, the parcel, who receives it. */
export function deliverySummary(data = {}, labels = {}) {
  const fields = deliveryDraftFields(data);
  const person = (name, phone) => [name, phone].filter(Boolean).join(" · ");
  return {
    sender: person(fields.passengerName, fields.phone),
    parcel: parcelLine(fields, labels),
    receiver: person(fields.receiverName, fields.receiverPhone),
  };
}
