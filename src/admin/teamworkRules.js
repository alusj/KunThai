// Teams working together in the admin: names, labels and small rules shared by
// the account page, the case drawer and the Team requests page. The database
// checks every permission again.

export const TEAMS = Object.freeze([
  ["explore", "Explore"],
  ["marketplace", "UrMall"],
  ["transport", "UrRide"],
]);

export function teamName(sector) {
  return TEAMS.find(([key]) => key === sector)?.[1] || "KunThai";
}

export const ACTIVITY_LABELS = Object.freeze({
  posts: "Posts",
  orders_bought: "Orders bought",
  orders_sold: "Orders sold",
  bookings_made: "Bookings made",
  bookings_received: "Bookings received",
  rides_taken: "Rides taken",
  rides_given: "Rides given",
  deliveries_sent: "Deliveries sent",
  deliveries_carried: "Deliveries carried",
  rentals_taken: "Rentals taken",
  rentals_given: "Rentals given",
});

// The areas in team order: [{ team, areas: [...] }]. Unknown areas are left out.
export function groupActivity(areas = []) {
  return TEAMS.map(([team]) => ({ team, areas: (areas || []).filter((area) => area.team === team && ACTIVITY_LABELS[area.area]) }))
    .filter((group) => group.areas.length);
}

export function formatMoney(amount, currency) {
  if (amount === null || amount === undefined || amount === "" || !Number.isFinite(Number(amount))) return "";
  return `${currency ? `${currency} ` : ""}${Number(amount).toLocaleString("en", { maximumFractionDigits: 2 })}`;
}

export const VIEW_LABELS = Object.freeze({ agree: "Agrees", disagree: "Disagrees", unsure: "Not sure" });

export const DECISION_LABELS = Object.freeze({
  open: "Waiting for a decision",
  approved: "Agreed",
  declined: "Declined",
  cancelled: "Taken back",
});

// "2 of 3 teams answered", and who has not.
export function viewProgress(views = []) {
  const waiting = views.filter((view) => !view.answeredAt);
  return { total: views.length, answered: views.length - waiting.length, waiting: waiting.map((view) => teamName(view.team)) };
}

// Whether the text of a decision is long enough: the message to the person when
// agreeing, the reason for the teams when declining.
export function decisionTextReady(action, text) {
  const length = String(text || "").trim().length;
  if (action === "approve") return length >= 10;
  if (action === "decline") return length >= 5;
  return true;
}

export const TEAM_ALERTS = Object.freeze(["case_mention", "team_request", "team_answer", "joint_decision"]);

// Where an alert of the bell leads: a case, the page of team requests, or null
// for the other kinds of alert.
export function teamAlertTarget(alert = {}) {
  if (!TEAM_ALERTS.includes(alert.notification_type)) return null;
  return alert.metadata?.caseId ? { caseId: alert.metadata.caseId } : { page: "team-requests" };
}
