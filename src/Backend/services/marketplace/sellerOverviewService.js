import supabase from "../../lib/supabaseClient";
import { isMissingTable } from "../explore/errors";
import { calculateReadinessScore, getReadinessChecklist, readRegisteredBusiness } from "./sellerRegistrationService";
import {
  fetchHotelWorkspace,
  fetchPropertyListings,
  fetchRestaurantMenu,
  getMarketplaceBusinessDay,
} from "./marketplaceVerticalService";

function getInitials(name) {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase() || "KT";
}

function startOfDay(date) {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
}

function moneyTotal(items) {
  return items.reduce((sum, item) => sum + Number(item.total_amount || 0), 0);
}

function timeLabel(value) {
  return new Date(value).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function normalizeVerificationStatus(status, hasDocuments) {
  const value = String(status || "").toLowerCase();
  if (["recommended", "verified_recommended", "verify-recommended", "verified recommended"].includes(value)) return "recommended";
  if (["verified", "approved"].includes(value)) return "verified";
  if (["submitted", "pending", "verification_pending", "under_review", "pending_review", "in_review"].includes(value)) return "pending";
  return hasDocuments ? "pending" : "not_verified";
}

function getVerificationLabel(status) {
  if (status === "recommended") return "Verified recommended";
  if (status === "verified") return "Verified Seller";
  if (status === "pending") return "Verification Pending";
  return "Not verified";
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function minutesOfDay(value) {
  const match = String(value || "").match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

// Open/closed from the saved operating days and hours, in the device's local
// time. null (no badge) when the business has no hours set.
export function getStoreOpenState(operations = {}, now = new Date()) {
  const open = minutesOfDay(operations.openTime);
  const close = minutesOfDay(operations.closeTime);
  if (open === null || close === null) return null;
  const days = Array.isArray(operations.operatingDays) ? operations.operatingDays : [];
  const current = now.getHours() * 60 + now.getMinutes();
  const today = WEEKDAYS[now.getDay()];
  const yesterday = WEEKDAYS[(now.getDay() + 6) % 7];
  const worksOn = (day) => !days.length || days.some((item) => String(item).slice(0, 3).toLowerCase() === day.toLowerCase());
  if (open === close) return worksOn(today);
  if (open < close) return worksOn(today) && current >= open && current < close;
  // Overnight hours (e.g. 18:00–02:00) run past midnight into the next day.
  return (worksOn(today) && current >= open) || (worksOn(yesterday) && current < close);
}

// Average rating and count from the business's marketplace reviews. A
// missing table or failed read shows no rating rather than failing the page.
async function fetchBusinessRating(businessId) {
  const { data, error } = await supabase
    .from("marketplace_reviews")
    .select("rating")
    .eq("business_id", businessId);
  if (error) return { rating: 0, reviewCount: 0 };
  const ratings = (data || []).map((row) => Number(row.rating || 0)).filter((value) => value > 0);
  const total = ratings.reduce((sum, value) => sum + value, 0);
  return { rating: ratings.length ? total / ratings.length : 0, reviewCount: ratings.length };
}

export async function fetchSellerOverview() {
  const registeredBusiness = await readRegisteredBusiness();

  if (!registeredBusiness) {
    return null;
  }

  const readinessChecklist = getReadinessChecklist(registeredBusiness);
  const missingSetupItems = readinessChecklist.filter((item) => !item.complete).map((item) => item.label);
  const score = calculateReadinessScore(registeredBusiness);
  const hasDocuments = Boolean(
    registeredBusiness.trustPayout.idDocumentName ||
      registeredBusiness.trustPayout.businessDocumentName,
  );
  const verificationStatus = normalizeVerificationStatus(registeredBusiness.verificationStatus, hasDocuments);
  const verified = ["recommended", "verified"].includes(verificationStatus);
  const todayStart = startOfDay(new Date());
  const businessKind = registeredBusiness.businessKind || "retail";
  const verticalDay = getMarketplaceBusinessDay(registeredBusiness.location.countryIso, registeredBusiness.location.coordinates);
  const verticalWorkspacePromise = (businessKind === "restaurant"
    ? fetchRestaurantMenu(registeredBusiness.id, verticalDay)
    : businessKind === "hotel"
      ? fetchHotelWorkspace(registeredBusiness.id)
      : businessKind === "property_agent"
        ? fetchPropertyListings(registeredBusiness.id)
        : Promise.resolve(null))
    .catch(() => (businessKind === "hotel" ? { images: [], rooms: [], videoUrl: "" } : businessKind === "retail" ? null : []));

  // Load the active vertical's listings beside the overview queries. Retail
  // already reaches the dashboard with its product data warm; doing this in
  // the same request phase removes the second loading step for other kinds.
  const [ordersResult, messagesResult, productsResult, bookingsResult, verticalWorkspace, ratingSummary] = await Promise.all([
    supabase
      .from("marketplace_orders")
      .select("*")
      .eq("business_id", registeredBusiness.id)
      .order("created_at", { ascending: false }),
    supabase
      .from("marketplace_customer_messages")
      .select("*")
      .eq("business_id", registeredBusiness.id)
      .order("created_at", { ascending: false }),
    supabase
      .from("marketplace_products")
      .select("id,name,status,stock,low_stock_alert,price,category,created_at")
      .eq("business_id", registeredBusiness.id)
      .order("created_at", { ascending: false }),
    supabase
      .from("marketplace_vertical_bookings")
      .select("id,listing_name,listing_type,buyer_name,phone,start_date,end_date,note,status,created_at")
      .eq("business_id", registeredBusiness.id)
      .order("created_at", { ascending: false }),
    verticalWorkspacePromise,
    fetchBusinessRating(registeredBusiness.id).catch(() => ({ rating: 0, reviewCount: 0 })),
  ]);

  if (ordersResult.error) throw new Error(ordersResult.error.message);
  if (messagesResult.error) throw new Error(messagesResult.error.message);
  if (productsResult.error) throw new Error(productsResult.error.message);
  if (bookingsResult.error && !isMissingTable(bookingsResult.error)) throw new Error(bookingsResult.error.message);

  const orders = ordersResult.data || [];
  const messages = messagesResult.data || [];
  const products = productsResult.data || [];
  const bookings = isMissingTable(bookingsResult.error) ? [] : bookingsResult.data || [];
  const todaysOrders = orders.filter((order) => new Date(order.created_at) >= todayStart);
  const todaysBookings = bookings.filter((booking) => new Date(booking.created_at) >= todayStart);
  // Today's revenue is what was completed today, whenever it was ordered.
  const completedAt = (order) => order.completed_at || order.updated_at || order.created_at;
  const todaysCompletedOrders = orders.filter((order) => order.status === "completed" && new Date(completedAt(order)) >= todayStart);
  const businessCurrency = registeredBusiness.location.currency || registeredBusiness.location.countryIso || "";
  const unreadMessages = messages.filter(
    (message) => message.unread && (message.sender_role || "buyer") === "buyer",
  );
  const lowStockProducts = products.filter((product) => {
    const stock = Number(product.stock || 0);
    const alertAt = Number(product.low_stock_alert || 0);
    return product.status === "active" && stock > 0 && stock <= alertAt;
  });
  const orderRows = [
    ...todaysOrders.map((order) => ({
      id: order.id,
      title: `Order ${String(order.id).slice(0, 8)}`,
      value: Number(order.total_amount || 0),
      money: true,
      currency: order.currency || order.country_iso || businessCurrency,
      status: order.status,
      time: timeLabel(order.created_at),
      createdAt: order.created_at,
    })),
    ...todaysBookings.map((booking) => ({
      id: booking.id,
      title: `${booking.listing_type === "property" ? "Property request" : "Booking"} ${booking.listing_name || String(booking.id).slice(0, 8)}`,
      value: booking.buyer_name || booking.phone || "Buyer",
      status: booking.status,
      time: timeLabel(booking.created_at),
      createdAt: booking.created_at,
    })),
  ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const orderMetricLabel = ["hotel", "property_agent"].includes(businessKind) ? "Bookings" : "Orders";

  return {
    business: {
      id: registeredBusiness.id,
      kind: businessKind,
      name: registeredBusiness.identity.businessName,
      category: registeredBusiness.identity.categories.join(", "),
      location: [registeredBusiness.location.city, registeredBusiness.location.country].filter(Boolean).join(", "),
      logoInitials: getInitials(registeredBusiness.identity.businessName),
      logoUrl: registeredBusiness.identity.logoUrl,
      bannerUrl: registeredBusiness.identity.bannerUrl,
      currency: registeredBusiness.location.currency || "",
      countryIso: registeredBusiness.location.countryIso || "",
      coordinates: registeredBusiness.location.coordinates || null,
      verified,
      verificationStatus,
      verificationLabel: getVerificationLabel(verificationStatus),
      rating: ratingSummary.rating,
      reviewCount: ratingSummary.reviewCount,
    },
    storeStatus: {
      // null when no hours are saved: the dashboard then shows no badge.
      open: getStoreOpenState(registeredBusiness.operations),
      deliveryEnabled: registeredBusiness.operations.deliveryEnabled,
      pickupEnabled: registeredBusiness.operations.pickupEnabled,
    },
    health: {
      score,
      label: "Store setup",
      nextStep: score >= 100 ? "Your setup is complete." : "Add the remaining business details to improve trust.",
      missingItems: missingSetupItems,
    },
    today: {
      orders: todaysOrders.length + todaysBookings.length,
      orderMetricLabel,
      orderDescription: ["hotel", "property_agent"].includes(businessKind)
        ? "Booking and property requests created today."
        : "Orders created today, including pending and completed orders.",
      revenue: moneyTotal(todaysCompletedOrders),
      currency: businessCurrency,
      pendingMessages: unreadMessages.length,
      lowStockAlerts: lowStockProducts.length,
      details: {
        orders: orderRows.slice(0, 8),
        revenue: todaysCompletedOrders.slice(0, 8).map((order) => ({
          id: order.id,
          title: `Completed order ${String(order.id).slice(0, 8)}`,
          value: Number(order.total_amount || 0),
          money: true,
          currency: order.currency || order.country_iso || businessCurrency,
          status: order.status,
          time: timeLabel(completedAt(order)),
        })),
        messages: unreadMessages.slice(0, 8).map((message) => ({
          id: message.id,
          title: message.buyer_name || "Buyer message",
          value: message.topic || "New message",
          status: message.message_type,
          time: new Date(message.created_at).toLocaleDateString(),
        })),
        lowStock: lowStockProducts.slice(0, 8).map((product) => ({
          id: product.id,
          title: product.name,
          value: `${product.stock} left`,
          status: product.category || "Product",
          time: `Alert at ${product.low_stock_alert}`,
        })),
      },
    },
    verticalWorkspace: verticalWorkspace === null
      ? null
      : {
          businessId: registeredBusiness.id,
          kind: businessKind,
          day: businessKind === "restaurant" ? verticalDay : null,
          data: verticalWorkspace,
        },
  };
}
