import supabase from "../../lib/supabaseClient";
import { createJoinedLoader } from "../../lib/joinedLoader";
import { PLATFORM_NOTIFICATIONS_CHANGED_EVENT } from "../surfaceNotificationModels";
import { fetchSellerAttentionItems } from "./sellerAttentionService";
import { fetchSellerActivities } from "./sellerActivityService";
import { readCachedActiveRegisteredBusinessId, readRegisteredBusiness } from "./sellerRegistrationService";
import { fetchCampaignInbox } from "../campaigns/campaignDeliveryService";

const SELLER_HEADER_STATE = {
  orderCount: 0,
  messageCount: 0,
  notificationCount: 0,
  orderItems: [],
  messageItems: [],
  notificationItems: [],
  // The lists behind the bell's count, as just read (null: not read).
  notices: null,
};

// The last good answer: a dropped connection must not empty the badges.
let lastAnswer = null;

/** An unread buyer message as the header's badge and banner know it. */
export function sellerMessageItem(message) {
  const conversationKey = message.buyer_id || `legacy:${message.conversation_key || message.id}`;
  return {
    id: `seller-message:${conversationKey}:${message.created_at || message.id}`,
    unread: true,
    created_at: message.created_at || null,
    buyerId: message.buyer_id || "",
    buyerName: message.buyer_name || "",
    preview: message.preview || "",
  };
}

// The bell's notices are six reads, and a message or an order changes none of
// them: they are read again only when one of them may have changed, or after
// this long.
const NOTICES_REUSE_MS = 15000;
let savedNotices = null;

export function sellerNoticesChanged() {
  savedNotices = null;
}

if (typeof window !== "undefined") {
  window.addEventListener("marketplace-seller-notifications-updated", sellerNoticesChanged);
  window.addEventListener(PLATFORM_NOTIFICATIONS_CHANGED_EVENT, sellerNoticesChanged);
}

function readSellerNotices(businessId) {
  if (savedNotices?.businessId === businessId && Date.now() - savedNotices.at < NOTICES_REUSE_MS) return savedNotices.items;
  const items = Promise.all([
    fetchSellerAttentionItems().catch(() => null),
    fetchSellerActivities().catch(() => null),
    fetchCampaignInbox("urmall.seller").catch(() => null),
  ]);
  savedNotices = { businessId, at: Date.now(), items };
  return items;
}

// The bottom tab, UrMall's header and the dashboard's header all count the
// same badges: they share one read at a time.
export const fetchSellerHeaderState = createJoinedLoader(readSellerHeaderState);

async function readSellerHeaderState() {
  try {
    const business = await readRegisteredBusiness();
    if (!business?.id) return SELLER_HEADER_STATE;

    const [ordersResult, messagesResult, [attentionItems, activityItems, campaignItems]] = await Promise.all([
      supabase
        .from("marketplace_orders")
        .select("id,status,created_at,preview")
        .eq("business_id", business.id)
        .eq("status", "pending")
        .order("created_at", { ascending: false })
        .limit(30),
      supabase
        .from("marketplace_customer_messages")
        .select("id,conversation_key,buyer_id,created_at,buyer_name,preview")
        .eq("business_id", business.id)
        .eq("unread", true)
        .or("sender_role.eq.buyer,sender_role.is.null")
        .order("created_at", { ascending: false })
        .limit(30),
      readSellerNotices(business.id),
    ]);

    if (ordersResult.error || messagesResult.error) throw new Error("badges not read");

    // preview / buyerName / title / description: what the in-app banner says.
    const orderItems = (ordersResult.data || []).map((order) => ({
      id: `seller-order:${order.id}`,
      unread: true,
      created_at: order.created_at || null,
      preview: order.preview || "",
    }));
    const latestMessageByConversation = new Map();
    (messagesResult.data || []).forEach((message) => {
      // Match the customer-care grouping: conversations are per buyer.
      const conversationKey = message.buyer_id || `legacy:${message.conversation_key || message.id}`;
      if (!latestMessageByConversation.has(conversationKey)) latestMessageByConversation.set(conversationKey, message);
    });
    const messageItems = Array.from(latestMessageByConversation.values()).map(sellerMessageItem);
    // The notifications screen lists only urgent attention items, so only
    // those count on its bell.
    const attentionNotificationItems = (attentionItems || []).filter((item) => item.priority === "high").map((item) => ({
      id: `seller-alert:${item.id}`,
      unread: true,
      created_at: item.updated_at || item.updatedAt || item.created_at || item.createdAt || null,
      title: item.title || "",
      description: item.description || "",
    }));
    const activityNotificationItems = (activityItems || []).map((item) => ({
      id: `seller-activity:${item.id}`,
      unread: true,
      created_at: item.createdAt || null,
      title: item.title || "",
      description: item.description || "",
    }));
    // Unread admin campaigns aimed at the seller dashboard.
    const campaignNotificationItems = (campaignItems || [])
      .filter((item) => item.status === "unread")
      .map((item) => ({ id: `seller-campaign:${item.id}`, unread: true, created_at: item.created_at || null, title: item.title || "", body: item.body || "", row: item }));
    const notificationItems = [...campaignNotificationItems, ...attentionNotificationItems, ...activityNotificationItems];

    const state = {
      ...SELLER_HEADER_STATE,
      orderCount: orderItems.length,
      messageCount: messageItems.length,
      notificationCount: notificationItems.length,
      orderItems,
      messageItems,
      notificationItems,
      notices: { businessId: business.id, attention: attentionItems, activities: activityItems, campaigns: campaignItems },
    };
    lastAnswer = { businessId: business.id, state };
    return state;
  } catch {
    const businessId = readCachedActiveRegisteredBusinessId();
    return businessId && lastAnswer?.businessId === businessId ? lastAnswer.state : SELLER_HEADER_STATE;
  }
}

export async function subscribeSellerHeaderChanges(onChange) {
  const business = await readRegisteredBusiness();
  if (!business?.id) return () => {};
  const channel = supabase.channel(`marketplace-seller-header-${business.id}-${crypto.randomUUID()}`);
  ["marketplace_orders", "marketplace_customer_messages", "marketplace_activities", "marketplace_promotions"].forEach((table) => {
    channel.on("postgres_changes", { event: "*", schema: "public", table, filter: `business_id=eq.${business.id}` }, (payload) => {
      if (table === "marketplace_activities" || table === "marketplace_promotions") sellerNoticesChanged();
      onChange(payload);
    });
  });
  channel.subscribe();
  return () => supabase.removeChannel(channel);
}

// Pending orders and unread buyer messages for the given businesses (used for
// the business-switcher badge covering the workspaces the seller is NOT
// currently viewing — owned or assigned admin roles alike). RLS trims the
// rows to what this account may actually see, so counts never leak data an
// admin role does not grant.
export async function fetchBusinessAttentionCounts(businessIds = []) {
  const ids = [...new Set(businessIds.filter(Boolean))];
  if (!ids.length) return { total: 0, byBusiness: {} };

  const [ordersResult, messagesResult] = await Promise.all([
    supabase
      .from("marketplace_orders")
      .select("id,business_id")
      .in("business_id", ids)
      .eq("status", "pending")
      .limit(200),
    supabase
      .from("marketplace_customer_messages")
      .select("id,business_id")
      .in("business_id", ids)
      .eq("unread", true)
      .or("sender_role.eq.buyer,sender_role.is.null")
      .limit(200),
  ]);

  const byBusiness = {};
  function add(businessId, key) {
    if (!businessId) return;
    if (!byBusiness[businessId]) byBusiness[businessId] = { orders: 0, messages: 0 };
    byBusiness[businessId][key] += 1;
  }

  (ordersResult.data || []).forEach((row) => add(row.business_id, "orders"));
  (messagesResult.data || []).forEach((row) => add(row.business_id, "messages"));

  const total = Object.values(byBusiness).reduce((sum, item) => sum + item.orders + item.messages, 0);
  return { total, byBusiness };
}
