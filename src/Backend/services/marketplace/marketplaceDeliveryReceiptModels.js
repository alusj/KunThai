// Which live feeds carry a person's incoming UrMall messages.

// Realtime accepts at most 100 values in one "in" filter.
export const MAX_RECEIPT_BUSINESSES = 100;

/** The live feeds that carry messages for this person: [{ filter, from }]. */
export function deliveryReceiptFeeds(userId, businessIds = []) {
  if (!userId) return [];
  const ids = [...new Set(businessIds.filter(Boolean))].slice(0, MAX_RECEIPT_BUSINESSES);
  return [
    { filter: `buyer_id=eq.${userId}`, from: "seller" },
    ...(ids.length ? [{ filter: `business_id=in.(${ids.join(",")})`, from: "buyer" }] : []),
  ];
}

/** Did the other side send it? (Older rows without a role are the buyer's.) */
export function isIncomingFrom(row, from) {
  return (row?.sender_role || "buyer") === from;
}
