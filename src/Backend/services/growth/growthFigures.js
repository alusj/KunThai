// Plain helpers behind growthDataService.js: counting photos, buyers per
// product and reply times from rows the dashboard already loads. No network
// here, so they are unit-tested.
const REPLY_WINDOW_DAYS = 30;

export function textLength(value) {
  return String(value || "").trim().length;
}

/** Photos on a product: its gallery plus the main image, each counted once. */
export function productPhotoCount(row = {}) {
  const urls = new Set();
  const gallery = Array.isArray(row.image_urls) ? row.image_urls : [];
  for (const url of gallery) if (String(url || "").trim()) urls.add(String(url).trim());
  if (String(row.main_image_url || "").trim()) urls.add(String(row.main_image_url).trim());
  return urls.size;
}

/**
 * From a store's chat messages (newest first or any order): how many
 * different buyers wrote about each product, and the store's average reply
 * time over the last 30 days (null with no answered message).
 */
export function summarizeBuyerMessages(rows = [], now = Date.now()) {
  const buyersByProduct = new Map();
  const byConversation = new Map();
  for (const row of rows) {
    const fromBuyer = (row.sender_role || "buyer") === "buyer";
    if (fromBuyer && row.product_id) {
      const buyers = buyersByProduct.get(row.product_id) || new Set();
      buyers.add(row.buyer_id || `row:${row.id || buyers.size}`);
      buyersByProduct.set(row.product_id, buyers);
    }
    const key = row.buyer_id || "";
    if (!key) continue;
    const list = byConversation.get(key) || [];
    list.push({ fromBuyer, at: Date.parse(row.created_at) });
    byConversation.set(key, list);
  }

  const since = now - REPLY_WINDOW_DAYS * 86400000;
  const waits = [];
  for (const list of byConversation.values()) {
    list.sort((a, b) => a.at - b.at);
    let waitingSince = null;
    for (const message of list) {
      if (!Number.isFinite(message.at)) continue;
      if (message.fromBuyer) {
        if (waitingSince === null) waitingSince = message.at;
      } else if (waitingSince !== null) {
        if (waitingSince >= since) waits.push((message.at - waitingSince) / 60000);
        waitingSince = null;
      }
    }
  }

  return {
    buyersByProduct: Object.fromEntries([...buyersByProduct].map(([id, buyers]) => [id, buyers.size])),
    averageReplyMinutes: waits.length ? waits.reduce((sum, minutes) => sum + minutes, 0) / waits.length : null,
  };
}

/** The server's price context ({ [productId]: { median, count } }) cleaned up. */
export function normalizePriceContext(prices) {
  if (!prices || typeof prices !== "object") return null;
  const out = {};
  for (const [id, entry] of Object.entries(prices)) {
    const median = Number(entry?.median);
    const count = Number(entry?.count || 0);
    if (Number.isFinite(median) && median > 0) out[id] = { median, count };
  }
  return out;
}

/** Photos passengers see on a vehicle (public_fleet_photos: array or JSON text). */
export function fleetPhotoCount(photos) {
  let list = photos;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch {
      return 0;
    }
  }
  if (!Array.isArray(list)) return 0;
  return list.filter((photo) => {
    const url = typeof photo === "string" ? photo : photo?.url || photo?.fileUrl || photo?.publicUrl || "";
    return String(url).trim().length > 0;
  }).length;
}
