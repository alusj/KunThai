import supabase from "../../Backend/lib/supabaseClient";
import { getUnseenNotificationCount } from "../../Backend/services/notificationSeenStore";
import { fetchCompanyPlatformNotifications } from "../../Backend/services/surfaceNotificationService";
import { fetchCampaignInbox } from "../../Backend/services/campaigns/campaignDeliveryService";
import { fetchActiveTrips } from "./passengerTransportService";
import { getTransportCompanyBookingQueue } from "./transportCompanyService";
import { fetchOperatorDashboard } from "./transportOperatorAccountService";
import { ownOperatorDashboardOptions } from "./operatorAlertScope";

function formatTime(value) {
  if (!value) return "";
  return new Date(value).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function mapTripNotification(trip) {
  return {
    id: `trip-${trip.id}:${trip.rawStatus || trip.status || trip.stage || "updated"}`,
    type: "trip",
    title: trip.title,
    body: trip.stage || trip.status,
    meta: [trip.mode, formatTime(trip.updatedAt || trip.createdAt)].filter(Boolean).join(" - "),
    fleetId: trip.fleetId,
    tripId: trip.id,
    actionLabel: "View trip",
    createdAt: trip.updatedAt || trip.createdAt || "",
    unread: trip.priority === "live",
  };
}

function mapPassengerNotification(row) {
  return {
    id: `passenger-alert-${row.id}`,
    type: row.notification_type || "trip_update",
    title: row.title || "Trip updated",
    body: row.body || "Open your trip for the latest details.",
    meta: formatTime(row.created_at),
    fleetId: row.fleet_id || null,
    tripId: row.trip_id || null,
    notificationId: row.id,
    actionLabel: row.trip_id ? "View trip" : row.fleet_id ? "View fleet" : "",
    createdAt: row.created_at || "",
    unread: row.status === "unread",
  };
}

function mapOperatorAlert(row) {
  return {
    id: `operator-alert-${row.id}`,
    type: "operator",
    title: row.title || "Operator alert",
    body: row.body || "",
    meta: formatTime(row.created_at),
    alertId: row.id,
    createdAt: row.created_at,
    unread: row.status !== "read",
  };
}

function mapCompanyBooking(booking) {
  return {
    id: `company-booking-${booking.id}`,
    type: "company_booking",
    title: "Company operator booking",
    body: `${booking.operatorName || "A company operator"} received a pending ${String(booking.requestType || "booking").toLowerCase()} request.`,
    meta: [booking.fleetName, booking.time].filter(Boolean).join(" - "),
    fleetId: booking.fleetId,
    createdAt: booking.createdAt || booking.time || "",
    unread: true,
  };
}

function mapCompanyActivity(activity) {
  return {
    id: `company-activity-${activity.id}`,
    type: "company_activity",
    title: activity.title || "Fleet HQ update",
    body: activity.body || "A company transport action was updated.",
    meta: formatTime(activity.created_at || activity.createdAt),
    createdAt: activity.created_at || activity.createdAt || "",
    unread: true,
  };
}

function sortNotifications(items = []) {
  return [...items].sort((a, b) => {
    if (!a.createdAt) return 1;
    if (!b.createdAt) return -1;
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });
}

function isMissingPassengerNotificationTable(error) {
  return /transport_passenger_notifications|schema cache|relation .* does not exist/i.test(String(error?.message || ""));
}

async function fetchPassengerNotificationItems() {
  const { data: authData } = await supabase.auth.getUser();
  const passengerId = authData?.user?.id || "";
  if (!passengerId) return { available: true, items: [] };

  const { data, error } = await supabase
    .from("transport_passenger_notifications")
    .select("*")
    .eq("passenger_id", passengerId)
    .neq("status", "archived")
    .order("created_at", { ascending: false })
    .limit(40);

  if (error && isMissingPassengerNotificationTable(error)) return { available: false, items: [] };
  if (error) throw error;
  return { available: true, items: (data || []).map(mapPassengerNotification) };
}

export async function markTransportPassengerNotificationRead(notificationId) {
  if (!notificationId) return;
  const { error } = await supabase
    .from("transport_passenger_notifications")
    .update({ status: "read", read_at: new Date().toISOString() })
    .eq("id", notificationId)
    .eq("status", "unread");

  if (error && !isMissingPassengerNotificationTable(error)) throw error;
}

export async function fetchTransportNotifications(operatorAccount, companyAccount, options = {}) {
  const includePassenger = options.includePassenger !== false;
  const includeOperator = options.includeOperator !== false;
  const includeCompany = options.includeCompany !== false;

  const tripNotifications = includePassenger
    ? await fetchPassengerNotificationItems().then(async ({ available, items }) => {
        if (available) return items;
        return (await fetchActiveTrips())
          .filter((trip) => !["requested", "waiting_operator", "pending_confirmation"].includes(trip.rawStatus))
          .map(mapTripNotification);
      })
    : [];

  const companyItems = includeCompany && companyAccount?.id
    ? await Promise.all([
        getTransportCompanyBookingQueue(companyAccount).catch(() => []),
        Promise.resolve((companyAccount.activities || []).filter((activity) => {
          const type = String(activity.activity_type || activity.activityType || "");
          return type.startsWith("operator_invite_") || type === "trip_status_updated";
        })),
      ]).then(([bookings, activities]) => [
        ...bookings.map(mapCompanyBooking),
        ...activities.map(mapCompanyActivity),
      ])
    : [];

  if (!includeOperator || !operatorAccount?.id) {
    return sortNotifications([...companyItems, ...tripNotifications]);
  }

  const { data, error } = await supabase
    .from("transport_operator_alerts")
    .select("*")
    .eq("operator_id", operatorAccount.id)
    .order("created_at", { ascending: false })
    .limit(12);

  if (error) {
    throw error;
  }

  return sortNotifications([
    ...(data || []).filter((row) => row.alert_type !== "payment").map(mapOperatorAlert),
    ...companyItems,
    ...tripNotifications,
  ]);
}

export async function fetchTransportOperationBadgeCount(operatorAccount, companyAccount) {
  const state = await fetchTransportOperationBadgeState(operatorAccount, companyAccount);
  return state.totalCount;
}

// Rows in a dashboard inbox the person has not opened or looked at yet.
function unopenedInboxRows(rows = []) {
  return rows.filter((row) => row.status === "unread" && !row.seen_at);
}

export async function fetchTransportOperationBadgeState(operatorAccount, companyAccount) {
  // Notification ids and scopes mirror the operator/company workspaces. Booking
  // counts stay tied to the live action queues and only clear after a status action.
  const companyAccess = companyAccount?.access || {};
  const canViewCompanyBookings = Boolean(
    companyAccess.isOwner || companyAccess.canViewAllBookings || companyAccess.operatorId,
  );
  const canViewCompanyNotifications = Boolean(
    companyAccess.isOwner || companyAccess.canViewCompanyActivity,
  );
  const [operatorState, companyState] = await Promise.all([
    operatorAccount?.id
      ? Promise.all([
        // The same dashboard the operator opens (their company vehicle's when
        // working for a company), so the tab counts only alerts they can open
        // and clear there.
        fetchOperatorDashboard(operatorAccount.id, operatorAccount.fleetId || null, ownOperatorDashboardOptions(operatorAccount))
          .catch(() => operatorAccount?.dashboard || {}),
        fetchCampaignInbox("urride.operator").catch(() => []),
      ])
        .then(([dashboard, inboxRows]) => {
          const scope = `transport:${operatorAccount.id}`;
          const operatorFleetId = operatorAccount.fleetId || dashboard?.fleetId || null;
          const operatorFleetName = operatorAccount.fleetName || dashboard?.fleetName || "My fleet";
          const bookingItems = (dashboard?.waitingPassengers || []).map((passenger) => ({
            ...passenger,
            id: `operator-waiting-${passenger.id}`,
            activityScope: scope,
            activitySource: "operator",
            fleetId: passenger.fleetId || operatorFleetId,
            fleetName: passenger.fleetName || operatorFleetName,
            unread: true,
          }));
          const notificationItems = [
            ...(dashboard?.alerts || []).map((alert) => ({
              ...alert,
              id: `operator-alert-${alert.id}`,
              activityScope: scope,
              activitySource: "operator",
              unread: alert.status !== "read",
            })),
            // KunThai's own notices for the operator (plans, verification,
            // credits). Listing them in the dashboard inbox clears them.
            ...unopenedInboxRows(inboxRows).map((row) => ({
              id: `operator-platform-${row.id}`,
              created_at: row.created_at,
              title: row.title,
              body: row.body,
              activityScope: scope,
              activitySource: "operator",
              unread: true,
            })),
          ];
          return {
            bookingCount: bookingItems.length,
            notificationCount: getUnseenNotificationCount(scope, notificationItems, { unreadOnly: true }),
            bookingItems,
            notificationItems,
          };
        })
      : Promise.resolve({ bookingCount: 0, notificationCount: 0, bookingItems: [], notificationItems: [] }),
    companyAccount?.id && (canViewCompanyBookings || canViewCompanyNotifications)
      ? Promise.all([
        getTransportCompanyBookingQueue(companyAccount).catch(() => []),
        canViewCompanyNotifications ? fetchCompanyPlatformNotifications(companyAccount.id).catch(() => []) : [],
        canViewCompanyNotifications ? fetchCampaignInbox("urride.company").catch(() => []) : [],
      ])
        .then(([bookings, platformRows, inboxRows]) => {
          const scope = `transport:${companyAccount.id}`;
          const bookingItems = (canViewCompanyBookings ? bookings : []).map((booking) => ({
            ...booking,
            id: `company-booking-${booking.id}`,
            activityScope: scope,
            activitySource: "company",
            fleetId: booking.fleetId || null,
            fleetName: booking.fleetName || "Company fleet",
            unread: true,
          }));
          const platformIds = new Set(platformRows.map((row) => row.rawId));
          const notificationItems = [
            ...(canViewCompanyNotifications ? companyAccount.activities || [] : [])
              .filter((activity) => {
                const type = String(activity.activity_type || activity.activityType || "");
                return type.startsWith("operator_invite_") || type === "trip_status_updated";
              })
              .map((activity) => ({
                ...activity,
                id: `company-activity-${activity.id}`,
                activityScope: scope,
                activitySource: "company",
                unread: true,
              })),
            // KunThai's notices for Fleet HQ (plan renewals, rentals). Same
            // ids as the company inbox, so opening it clears them.
            ...platformRows.filter((row) => row.unread).map((row) => ({
              id: `company-platform-${row.rawId}`,
              created_at: row.created_at,
              title: row.title,
              body: row.body,
              activityScope: scope,
              activitySource: "company",
              unread: true,
            })),
            ...unopenedInboxRows(inboxRows).filter((row) => !platformIds.has(row.id)).map((row) => ({
              id: `company-campaign-${row.id}`,
              created_at: row.created_at,
              title: row.title,
              body: row.body,
              activityScope: scope,
              activitySource: "company",
              unread: true,
            })),
          ];
          return {
            bookingCount: bookingItems.length,
            notificationCount: getUnseenNotificationCount(scope, notificationItems, { unreadOnly: true }),
            bookingItems,
            notificationItems,
          };
        })
      : Promise.resolve({ bookingCount: 0, notificationCount: 0, bookingItems: [], notificationItems: [] }),
  ]);

  const bookingCount = Number(operatorState.bookingCount || 0) + Number(companyState.bookingCount || 0);
  const notificationCount = Number(operatorState.notificationCount || 0) + Number(companyState.notificationCount || 0);
  return {
    bookingCount,
    notificationCount,
    totalCount: bookingCount + notificationCount,
    bookingItems: [...operatorState.bookingItems, ...companyState.bookingItems],
    notificationItems: [...operatorState.notificationItems, ...companyState.notificationItems],
  };
}
