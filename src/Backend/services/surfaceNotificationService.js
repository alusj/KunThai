import supabase from "../lib/supabaseClient";
import {
  COMPANY_NOTIFICATION_WORKSPACE,
  isCompanyWorkspaceNotification,
  mapSurfacePlatformNotification,
  notificationBelongsToSurface,
  surfaceSectors,
} from "./surfaceNotificationModels";
import { platformRowBelongsInInbox } from "./campaigns/campaignDeliveryService";
import { isCampaignDelivery } from "./campaigns/campaignModel";
import { savedSessionUserId } from "./notificationListCache";

// Admin campaigns aimed at the seller, operator or company dashboards have
// their own inboxes there; these surface lists are the buyer bell, the UrRide
// passenger header and the Explore centre.
const SURFACE_INBOX = { explore: "explore", marketplace: "urmall", transport: "urride" };

export {
  isLegacyMisroutedExploreNotification,
  mapSurfacePlatformNotification,
  notificationBelongsToSurface,
} from "./surfaceNotificationModels";

async function resolveUserId(userId = "") {
  if (userId) return userId;
  // The saved session answers without a round trip to the auth server (on an
  // iPhone resume that check waited behind a token refresh). The database
  // still only returns this account's rows.
  const savedUserId = savedSessionUserId();
  if (savedUserId) return savedUserId;
  const { data } = await supabase.auth.getUser();
  return data?.user?.id || "";
}

export async function fetchSurfacePlatformNotifications(surface, { limit = 100, userId = "" } = {}) {
  const currentUserId = await resolveUserId(userId);
  const sectors = surfaceSectors(surface);
  if (!currentUserId || !sectors.length) return [];

  let query = supabase
    .from("platform_notifications")
    .select("*")
    .eq("user_id", currentUserId)
    .order("created_at", { ascending: false })
    .limit(limit);
  query = sectors.length === 1 ? query.eq("sector", sectors[0]) : query.in("sector", sectors);

  const { data, error } = await query;
  if (error && /platform_notifications|schema cache|does not exist/i.test(error.message || "")) return [];
  if (error) throw error;

  const now = Date.now();
  return (data || [])
    .filter((row) => notificationBelongsToSurface(row, surface))
    .filter((row) => (isCampaignDelivery(row)
      ? platformRowBelongsInInbox(row, SURFACE_INBOX[surface], now)
      : !row.dismissed_at && (!row.expires_at || new Date(row.expires_at).getTime() > now)))
    .map(mapSurfacePlatformNotification);
}

/** Fleet HQ notifications (rental updates) for one company, newest first. */
export async function fetchCompanyPlatformNotifications(companyId, { limit = 60, userId = "" } = {}) {
  const currentUserId = await resolveUserId(userId);
  if (!currentUserId || !companyId) return [];
  const { data, error } = await supabase
    .from("platform_notifications")
    .select("*")
    .eq("user_id", currentUserId)
    .eq("workspace", COMPANY_NOTIFICATION_WORKSPACE)
    .eq("workspace_id", companyId)
    .is("dismissed_at", null)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error && /platform_notifications|schema cache|does not exist/i.test(error.message || "")) return [];
  if (error) throw error;
  const now = Date.now();
  return (data || [])
    .filter((row) => !row.expires_at || new Date(row.expires_at).getTime() > now)
    .map(mapSurfacePlatformNotification);
}

export async function subscribeToCompanyPlatformNotifications(companyId, listener, { userId = "" } = {}) {
  const currentUserId = await resolveUserId(userId);
  if (!currentUserId || !companyId || typeof listener !== "function") return () => {};
  const channel = supabase
    .channel(`company-notifications-${companyId}-${currentUserId}-${crypto.randomUUID()}`)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "platform_notifications", filter: `user_id=eq.${currentUserId}` },
      (payload) => {
        const row = payload.new || payload.old;
        if (isCompanyWorkspaceNotification(row) && row?.workspace_id === companyId) listener(payload);
      },
    )
    .subscribe();
  return () => supabase.removeChannel(channel);
}

export function dismissPlatformNotification(item) {
  const id = item?.platformNotificationId || item?.rawId;
  if (!id) return Promise.resolve();
  return supabase.from("platform_notifications").update({ dismissed_at: new Date().toISOString() }).eq("id", id);
}

export function markSurfacePlatformNotificationRead(item, { actioned = false } = {}) {
  const id = item?.platformNotificationId || item?.rawId;
  if (!id) return Promise.resolve();
  const at = new Date().toISOString();
  return supabase
    .from("platform_notifications")
    .update({
      status: "read",
      read_at: at,
      seen_at: at,
      // An inbox tap counts as a click; the action counts only when there is one.
      ...(actioned ? { clicked_at: at, ...(item?.actionTarget ? { actioned_at: at, cta_clicked_at: at } : {}) } : {}),
    })
    .eq("id", id);
}

export async function subscribeToSurfacePlatformNotifications(surface, listener, { userId = "" } = {}) {
  const currentUserId = await resolveUserId(userId);
  if (!currentUserId || !surfaceSectors(surface).length || typeof listener !== "function") return () => {};

  const channel = supabase
    .channel(`surface-notifications-${surface}-${currentUserId}-${crypto.randomUUID()}`)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "platform_notifications", filter: `user_id=eq.${currentUserId}` },
      (payload) => {
        const row = payload.new || payload.old;
        if (notificationBelongsToSurface(row, surface)) listener(payload);
      },
    )
    .subscribe();

  return () => supabase.removeChannel(channel);
}
