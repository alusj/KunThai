import supabase from "../../lib/supabaseClient";
import { markMarketplaceMessagesDelivered } from "./marketplaceMessageActionsService";
import { deliveryReceiptFeeds, isIncomingFrom, MAX_RECEIPT_BUSINESSES } from "./marketplaceDeliveryReceiptModels";
import { MARKETPLACE_BUSINESS_CHANGED_EVENT } from "./sellerRegistrationService";

// UrMall messages count as delivered when they reach this phone, whichever
// KunThai screen is open: for a buyer, and for a shop's owner and the admins
// who answer its customers. (With KunThai closed the database does it when the
// phone alert arrives; see 20261225090000_receipts_campaigns_roles.sql.)

async function readAnsweredBusinessIds(userId) {
  const [owned, managed] = await Promise.all([
    supabase.from("marketplace_businesses").select("id").eq("user_id", userId).limit(MAX_RECEIPT_BUSINESSES),
    supabase.from("marketplace_business_admins").select("business_id,responsibilities").eq("user_id", userId).eq("status", "accepted").limit(MAX_RECEIPT_BUSINESSES),
  ]);
  return [
    ...(owned.data || []).map((row) => row.id),
    ...(managed.data || []).filter((row) => row.responsibilities?.messageReplies === true).map((row) => row.business_id),
  ];
}

export function startMarketplaceDeliveryReceipts(userId) {
  if (!userId || typeof window === "undefined") return () => {};
  let active = true;
  let channel = null;
  let run = 0;

  async function connect() {
    const current = ++run;
    const businessIds = await readAnsweredBusinessIds(userId).catch(() => []);
    if (!active || current !== run) return;
    if (channel) supabase.removeChannel(channel);
    channel = supabase.channel(`marketplace-receipts-${userId}-${crypto.randomUUID()}`);
    deliveryReceiptFeeds(userId, businessIds).forEach(({ filter, from }) => {
      channel.on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "marketplace_customer_messages", filter },
        (payload) => { if (isIncomingFrom(payload?.new, from)) markMarketplaceMessagesDelivered(); },
      );
    });
    // Connected (again): whatever came while the feed was down is here now.
    channel.subscribe((status) => { if (active && status === "SUBSCRIBED") markMarketplaceMessagesDelivered(); });
  }

  // Back on screen, or the internet is back.
  const markOnReturn = () => {
    if (document.visibilityState !== "hidden") markMarketplaceMessagesDelivered();
  };

  markMarketplaceMessagesDelivered();
  connect();
  window.addEventListener(MARKETPLACE_BUSINESS_CHANGED_EVENT, connect);
  window.addEventListener("online", markOnReturn);
  document.addEventListener("visibilitychange", markOnReturn);
  return () => {
    active = false;
    window.removeEventListener(MARKETPLACE_BUSINESS_CHANGED_EVENT, connect);
    window.removeEventListener("online", markOnReturn);
    document.removeEventListener("visibilitychange", markOnReturn);
    if (channel) supabase.removeChannel(channel);
  };
}
