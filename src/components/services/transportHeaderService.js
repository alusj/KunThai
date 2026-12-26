import supabase from "../../Backend/lib/supabaseClient";
import { getUnseenNotificationCount } from "../../Backend/services/notificationSeenStore";
import { fetchCompanyPlatformNotifications } from "../../Backend/services/surfaceNotificationService";
import { fetchCompanyNotificationPreferences, readCompanyNotificationPreferences } from "../../Backend/services/transportCompanyNotificationPreferences";
import { buildCompanyNotices, buildOperatorNotices, urrideNoticeScope } from "../../Backend/services/urrideNotices";
import { lastOperationBookings, nextOperationCountOrder, rememberOperationCount } from "../../Backend/services/urrideOperationCount";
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

// Which updates the company wants to hear about (Fleet HQ > settings), read
// from the account once, then from this phone, where the switches save too.
const companyPreferencesRead = new Set();

async function companyPreferences(companyAccount) {
  const companyId = companyAccount.id;
  const userId = companyAccount.access?.userId || companyAccount.userId || "";
  const key = `${companyId}:${userId}`;
  if (!companyPreferencesRead.has(key)) {
    try {
      const settings = await fetchCompanyNotificationPreferences(companyId, userId);
      companyPreferencesRead.add(key);
      return settings;
    } catch {
      // Read again with the next count.
    }
  }
  return readCompanyNotificationPreferences(companyId, userId);
}

export async function fetchTransportOperationBadgeState(operatorAccount, companyAccount) {
  // Notification ids and scopes mirror the operator/company workspaces. Booking
  // counts stay tied to the live action queues and only clear after a status action.
  const order = nextOperationCountOrder();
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
          .catch(() => undefined),
        fetchCampaignInbox("urride.operator").catch(() => []),
      ])
        .then(([result, inboxRows]) => {
          const dashboard = result === undefined ? operatorAccount.dashboard : result;
          const previous = result === undefined ? lastOperationBookings(operatorAccount, companyAccount, "operator") : null;
          const scope = urrideNoticeScope(operatorAccount.id);
          const operatorFleetId = operatorAccount.fleetId || dashboard?.fleetId || null;
          const operatorFleetName = operatorAccount.fleetName || dashboard?.fleetName || "My fleet";
          const bookingItems = previous ?? (dashboard?.waitingPassengers || []).map((passenger) => ({
            ...passenger,
            id: `operator-waiting-${passenger.id}`,
            activityScope: scope,
            activitySource: "operator",
            fleetId: passenger.fleetId || operatorFleetId,
            fleetName: passenger.fleetName || operatorFleetName,
            unread: true,
          }));
          // The list behind the operator's bell; opening it clears these.
          const notificationItems = buildOperatorNotices({ alerts: dashboard?.alerts, campaigns: inboxRows })
            .map((notice) => ({ ...notice, activityScope: scope, activitySource: "operator" }));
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
        canViewCompanyBookings ? getTransportCompanyBookingQueue(companyAccount).catch(() => null) : [],
        canViewCompanyNotifications ? fetchCompanyPlatformNotifications(companyAccount.id).catch(() => []) : [],
        canViewCompanyNotifications ? fetchCampaignInbox("urride.company").catch(() => []) : [],
        canViewCompanyNotifications ? companyPreferences(companyAccount) : null,
      ])
        .then(([bookings, platformRows, inboxRows, preferences]) => {
          const scope = urrideNoticeScope(companyAccount.id);
          const bookingItems = bookings === null
            ? lastOperationBookings(operatorAccount, companyAccount, "company") || []
            : bookings.map((booking) => ({
              ...booking,
              id: `company-booking-${booking.id}`,
              activityScope: scope,
              activitySource: "company",
              fleetId: booking.fleetId || null,
              fleetName: booking.fleetName || "Company fleet",
              unread: true,
            }));
          // The list behind Fleet HQ's bell; opening it clears these.
          const notificationItems = canViewCompanyNotifications
            ? buildCompanyNotices({ activities: companyAccount.activities, platform: platformRows, campaigns: inboxRows, preferences })
              .map((notice) => ({ ...notice, activityScope: scope, activitySource: "company" }))
            : [];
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
  const state = {
    bookingCount,
    notificationCount,
    totalCount: bookingCount + notificationCount,
    bookingItems: [...operatorState.bookingItems, ...companyState.bookingItems],
    notificationItems: [...operatorState.notificationItems, ...companyState.notificationItems],
  };
  return rememberOperationCount(operatorAccount, companyAccount, order, state);
}
