// Send Delivery (2026-12-26): a parcel booking is its own booking, not a ride
// with other words. It names who sends the parcel (the KunThai account), who
// hands it over, what it is and who receives it. No passengers, no hours.
//
// Pure rules, shared by the delivery form, the open booking and the operator's
// delivery questions.

export const PARCEL_KINDS = ["food", "groceries", "documents", "clothes", "electronics", "medicine", "household", "other"];
export const PARCEL_SIZES = ["small", "medium", "large"];

// Fields the delivery form adds to the booking form.
export const EMPTY_DELIVERY_FIELDS = {
  parcelKind: "",
  parcelSize: "",
  fragile: false,
  // Who gives the parcel to the rider: the sender ("me") or someone else.
  handover: "me",
  // Who gets the parcel from the rider: someone else, or the sender ("me")
  // when they have something collected from another person.
  receives: "other",
  receiverName: "",
  receiverPhone: "",
  senderConfirmed: false,
};

function text(value) {
  return String(value || "").trim();
}

/** The sender, from their KunThai account. `confirmed`: they proved their email or phone. */
export function senderIdentity(profile, user = null) {
  return {
    name: text(profile?.displayName) || [profile?.firstName, profile?.lastName].map(text).filter(Boolean).join(" "),
    phone: text(profile?.phone),
    avatarUrl: text(profile?.avatarUrl),
    confirmed: Boolean(user?.email_confirmed_at || user?.phone_confirmed_at || user?.confirmed_at),
  };
}

/** Who the rider meets at the pickup, and on which number. */
export function handoverPerson(form, sender) {
  if (form?.handover === "other") return { name: text(form.passengerName), phone: text(form.phone) };
  return { name: text(sender?.name) || text(form?.passengerName), phone: text(form?.phone) || text(sender?.phone) };
}

/** Who the rider meets at the drop-off, and on which number. */
export function receiverPerson(form, sender) {
  const name = text(form?.receiverName);
  const phone = text(form?.receiverPhone);
  if (form?.receives !== "me") return { name, phone };
  return { name: text(sender?.name) || name, phone: phone || text(sender?.phone) };
}

/**
 * The first thing missing: { key, field } — `key` is a text under
 * urrideDelivery.need, `field` the part of the form to show. Null when ready.
 * `validPhone(text)` says whether a phone number is usable.
 */
export function deliveryGap(form, { sender = null, validPhone = (value) => text(value).length > 5 } = {}) {
  if (text(form?.pickup).length < 2) return { key: "pickup", field: "pickup" };
  const person = handoverPerson(form, sender);
  if (person.name.length < 2) return { key: form?.handover === "other" ? "handName" : "yourName", field: "sender" };
  if (!validPhone(person.phone)) return { key: form?.handover === "other" ? "handPhone" : "yourPhone", field: "sender" };
  if (!form?.parcelKind && text(form?.packageDescription).length < 2) return { key: "what", field: "parcel" };
  if (form?.parcelKind === "other" && text(form?.packageDescription).length < 2) return { key: "describe", field: "parcel" };
  if (!form?.parcelSize) return { key: "size", field: "parcel" };
  const receiver = receiverPerson(form, sender);
  const toMe = form?.receives === "me";
  if (receiver.name.length < 2) return { key: toMe ? "yourName" : "receiverName", field: "receiver" };
  if (!validPhone(receiver.phone)) return { key: toMe ? "yourPhone" : "receiverPhone", field: "receiver" };
  if (text(form?.dropoff).length < 2) return { key: "dropoff", field: "dropoff" };
  return null;
}

/**
 * One line the rider reads before accepting, whichever version of KunThai
 * they have: "Food: 2 cooked meals. Small, fits in a bag. Can break."
 */
export function parcelLine(form, labels) {
  const kind = form?.parcelKind && form.parcelKind !== "other" ? labels.kinds?.[form.parcelKind] || "" : "";
  const words = text(form?.packageDescription);
  const what = kind && words ? `${kind}: ${words}` : kind || words;
  const size = form?.parcelSize ? labels.sizes?.[form.parcelSize] || "" : "";
  return [what, size, form?.fragile ? labels.fragile || "" : ""]
    .map((part) => text(part).replace(/[.\s]+$/, ""))
    .filter(Boolean)
    .join(". ");
}

/** What the booking services need from a filled delivery form. */
export function deliveryBookingFields(form, sender, labels) {
  const person = handoverPerson(form, sender);
  const receiver = receiverPerson(form, sender);
  return {
    passengerName: person.name,
    phone: person.phone,
    passengers: "1",
    bookingMethod: "distance",
    bookedHours: null,
    packageDescription: parcelLine(form, labels),
    receiverName: receiver.name,
    receiverPhone: receiver.phone,
    senderName: text(sender?.name) || person.name,
    senderConfirmed: Boolean(form?.senderConfirmed),
  };
}
