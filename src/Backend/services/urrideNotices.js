// UrRide's dashboard notifications as one list each, like UrMall's seller
// notifications (sellerNotices.js): the operator's alerts, or Fleet HQ's
// company updates, stand together with KunThai's own news, newest first.
//
// The bell, the list behind it, the UrRide tab's number and the banners all go
// by these functions, so nothing is counted that the list does not show. No
// Supabase or DOM access, so tests can load it.
import { companyActivityNotificationEnabled, isCompanyInboxActivity } from "./transportCompanyNotificationModels.js";

/** Where "seen" is kept for a dashboard (operator id or company id). */
export function urrideNoticeScope(id) {
  return `transport:${id || "operator"}`;
}

function timeOf(value) {
  const time = new Date(value || 0).getTime();
  return Number.isFinite(time) ? time : 0;
}

function newestFirst(notices) {
  return notices
    .map((notice) => ({ notice, time: timeOf(notice.created_at) }))
    .sort((a, b) => b.time - a.time)
    .map(({ notice }) => notice);
}

// Every notice: { id, from, kind, created_at, unread, title, body, tripId, source }.
// `from` is what it came from ("alert", "news", "activity", "platform"), `kind`
// what it is about: the picture on its card and what its button opens.

// KunThai's own news. Not opened and not looked at yet, on any phone.
function newsNotices(rows, prefix) {
  return (rows || []).map((row) => ({
    id: `${prefix}-${row.id}`,
    from: "news",
    kind: "news",
    created_at: row.created_at || null,
    unread: row.status === "unread" && !row.seen_at,
    title: row.title || "",
    body: row.body || "",
    tripId: "",
    source: row,
  }));
}

const TRIP_STATUS_KINDS = {
  accepted: "accepted",
  arrived: "arrived",
  start_requested: "started",
  in_progress: "started",
  paused: "paused",
  completed: "completed",
  cancelled: "cancelled",
  withdrawn: "cancelled",
  declined: "cancelled",
  expired: "cancelled",
};

// Alerts of type "system" only say in their title what happened. The database
// writes those titles, in English.
const ALERT_TITLE_KINDS = [
  [/\b(cancelled|withdrawn|taken|declined|expired)\b/, "cancelled"],
  [/\bended the\b|\bcompleted\b/, "completed"],
  [/\bpaused the\b/, "paused"],
  [/\bresumed the\b|\bconfirmed the\b/, "started"],
  [/\bpickup in\b|\btime to go\b|\breminder\b/, "reminder"],
];

export function operatorAlertKind(alert = {}) {
  const type = String(alert.type || alert.alert_type || "");
  const title = String(alert.title || "").toLowerCase();
  if (type === "review") return "review";
  if (type === "passenger_waiting" || type === "passenger_request") return /deliver/.test(title) ? "delivery" : "request";
  if (String(alert.actionTarget || alert.action_target || "") === "online_hours") return "hours";
  return ALERT_TITLE_KINDS.find(([words]) => words.test(title))?.[1] || "other";
}

// "trip:<id>" or the bare id.
function tripOf(target) {
  return String(target || "").match(/^(?:trip:)?([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i)?.[1] || "";
}

export function buildOperatorNotices({ alerts, campaigns } = {}) {
  return newestFirst([
    ...(alerts || []).map((alert) => ({
      id: `operator-alert-${alert.id}`,
      from: "alert",
      kind: operatorAlertKind(alert),
      created_at: alert.createdAt || alert.created_at || null,
      unread: alert.status !== "read",
      title: alert.title || "",
      body: alert.body || "",
      tripId: tripOf(alert.actionTarget || alert.action_target),
      source: alert,
    })),
    ...newsNotices(campaigns, "operator-platform"),
  ]);
}

function activityStatus(activity) {
  try {
    const metadata = typeof activity.metadata === "string" ? JSON.parse(activity.metadata || "{}") : activity.metadata;
    return String(metadata?.status || "").toLowerCase();
  } catch {
    return "";
  }
}

export function companyActivityKind(activity = {}) {
  const type = String(activity.activity_type || activity.activityType || "");
  if (type === "operator_invite_rejected" || type === "operator_left_company" || type === "operator_deleted_account") return "teamLeft";
  if (type.startsWith("operator_invite_")) return "team";
  if (type === "trip_status_updated") return TRIP_STATUS_KINDS[activityStatus(activity)] || "trip";
  if (type === "booking_moved") return "trip";
  if (type.startsWith("vehicle_")) return "vehicle";
  return "other";
}

/**
 * Fleet HQ's list. An update the company switched off is not in it, and so is
 * not counted on the UrRide tab either.
 */
export function buildCompanyNotices({ activities, platform, campaigns, preferences } = {}) {
  const platformIds = new Set((platform || []).map((row) => String(row.rawId)));
  return newestFirst([
    ...(activities || [])
      .filter((activity) => isCompanyInboxActivity(activity) && companyActivityNotificationEnabled(activity, preferences))
      .map((activity) => ({
        id: `company-activity-${activity.id}`,
        from: "activity",
        kind: companyActivityKind(activity),
        created_at: activity.created_at || activity.createdAt || null,
        unread: true,
        title: activity.title || "",
        body: activity.body || "",
        tripId: "",
        source: activity,
      })),
    ...(platform || []).map((row) => ({
      id: `company-platform-${row.rawId}`,
      from: "platform",
      kind: String(row.actionTarget || "").startsWith("urride:rental:") ? "rental" : "news",
      created_at: row.created_at || null,
      unread: row.unread !== false,
      title: row.title || "",
      body: row.body || "",
      tripId: "",
      source: row,
    })),
    // The same row can be in both lists.
    ...newsNotices((campaigns || []).filter((row) => !platformIds.has(String(row.id))), "company-campaign"),
  ]);
}

const PASSENGER_TYPE_KINDS = {
  trip_accepted: "accepted",
  operator_arrived: "arrived",
  trip_start_requested: "started",
  trip_started: "started",
  trip_resumed: "started",
  trip_paused: "paused",
  trip_completed: "completed",
  trip_cancelled: "cancelled",
  trip_declined: "cancelled",
};

export function passengerNoticeKind(item = {}) {
  if (item.sourceTable === "platform_notifications") return "news";
  const type = String(item.type || "");
  if (PASSENGER_TYPE_KINDS[type]) return PASSENGER_TYPE_KINDS[type];
  return type.startsWith("parcel_") ? "delivery" : "trip";
}

// --- What may make a sound -------------------------------------------------

let listsOpen = 0;

/** One of these lists is on screen; returns how to say it closed. */
export function urrideNoticeListOpened() {
  listsOpen += 1;
  let closed = false;
  return () => {
    if (closed) return;
    closed = true;
    listsOpen -= 1;
  };
}

/**
 * Whether a new notice may also show a banner, with its sound and vibration.
 * Not while the list itself is open, not about a new request (the request
 * rings by itself, so it came twice), and not about what this person did.
 */
export function urrideNoticeMayInterrupt(notice, userId = "") {
  if (!notice || listsOpen > 0) return false;
  if (notice.kind === "request" || notice.kind === "delivery") return false;
  const actor = String(notice.source?.actor_user_id || "");
  return !(actor && userId && actor === String(userId));
}
