// Sample answers for the developer preview of the admin (never used live).
const hoursAgo = (hours) => new Date(Date.now() - hours * 3600000).toISOString();

const request = (patch) => ({
  id: "tr1", team: "transport", question: "Is this person one of your drivers? Two people reported the same car.", status: "open", view: null, answer: "",
  askedBy: "Fatmata Sesay", mine: false, createdAt: hoursAgo(3), answeredBy: null, answeredAt: null, canAnswer: true, ...patch,
});

const decision = {
  id: "jd1", userId: "user-1", publicUserId: "KTU-7F31-90C2-AB10", displayName: "Mohamed Kamara", avatarUrl: "", verified: true,
  proposed: "restricted", sectors: ["explore", "transport"], expiresAt: hoursAgo(-24 * 14), reason: "Three complaints in one week, on Explore and on rides.",
  status: "open", askedBy: "Fatmata Sesay", mine: false, createdAt: hoursAgo(20), decidedBy: null, decidedAt: null, decisionNote: "", canDecide: true, needsView: true,
  views: [
    request({ id: "v1", team: "explore", status: "answered", view: "agree", answer: "The posts were insulting. We removed two.", answeredBy: "Musa Kargbo", answeredAt: hoursAgo(12) }),
    request({ id: "v2", team: "transport", question: "" }),
  ],
};
const decided = { ...decision, id: "jd0", proposed: "warned", sectors: ["all"], expiresAt: null, status: "declined", canDecide: false, needsView: false, createdAt: hoursAgo(900),
  decidedBy: "Isatu Bangura", decidedAt: hoursAgo(880), decisionNote: "One complaint is not enough.", views: [request({ id: "v3", status: "answered", view: "unsure", answer: "We only saw one.", answeredBy: "Alie Conteh", answeredAt: hoursAgo(890), canAnswer: false })] };

const teamCase = (id) => ({
  case: { id, number: 1042, title: "Reported post: insulting passengers", description: "The person says a driver posted insults after a cancelled ride.", team: "explore", queue: "support",
    status: "in_review", priority: "high", createdAt: hoursAgo(30), about: "Mohamed Kamara", aboutId: "KTU-7F31-90C2-AB10" },
  canOpenFull: id !== "shared", canAsk: id !== "shared", canHandOver: id !== "shared", canNote: true, teams: ["marketplace", "transport"],
  requests: [request({ canAnswer: id === "shared" })],
  notes: [
    { id: "n2", body: "The plate in the photo matches. Can you check the trip?", visibility: "internal", createdAt: hoursAgo(2), author: "Alie Conteh", mine: false, mentions: ["Musa Kargbo"] },
    { id: "n1", body: "Called the reporter, they have a screenshot.", visibility: "internal", createdAt: hoursAgo(5), author: "Fatmata Sesay", mine: false, mentions: [] },
  ],
  history: [
    { id: "h2", summary: "Asked the UrRide team", type: "team_asked", at: hoursAgo(3), by: "Fatmata Sesay" },
    { id: "h1", summary: "Case claimed", type: "claimed", at: hoursAgo(28), by: "Fatmata Sesay" },
  ],
  colleagues: [{ id: "s1", name: "Musa Kargbo", role: "Explore Manager" }, { id: "s2", name: "Alie Conteh", role: "Transport Manager" }],
});

const areas = [["posts", "explore", 42], ["orders_bought", "marketplace", 6], ["orders_sold", "marketplace", 0], ["bookings_made", "marketplace", 1], ["bookings_received", "marketplace", 0],
  ["rides_taken", "transport", 18], ["rides_given", "transport", 230], ["deliveries_sent", "transport", 2], ["deliveries_carried", "transport", 11], ["rentals_taken", "transport", 0], ["rentals_given", "transport", 3]];

const answers = {
  admin_account_activity: ({ p_area: area }) => {
    if (!area) return areas.map(([key, team, count]) => ({ area: key, team, count, lastAt: count ? hoursAgo(count) : null, details: team !== "marketplace" }));
    const team = areas.find(([key]) => key === area)[1];
    const details = team !== "marketplace";
    return { area, team, details, rows: [1, 2, 3].map((n) => (details
      ? { id: `${area}${n}`, at: hoursAgo(n * 20), status: n === 2 ? "cancelled" : "completed", title: "Lumley Beach Road → Congo Cross Junction", person: "Alie Conteh", amount: 45 * n, currency: "SLE", place: null }
      : { at: hoursAgo(n * 20), status: "completed" })) };
  },
  admin_case_teamwork: ({ p_case_id: id }) => teamCase(id),
  admin_team_inbox: () => ({ count: 2,
    waiting: [{ ...request({}), caseId: "shared", caseNumber: 1042, caseTitle: "Reported post: insulting passengers", fromTeam: "explore", caseStatus: "in_review" }],
    asked: [{ ...request({ id: "tr2", team: "marketplace", status: "answered", answer: "Yes, the shop is real and verified.", answeredBy: "Kadie Koroma", answeredAt: hoursAgo(1), mine: true, canAnswer: false, question: "Does this person own a shop?" }), caseId: "case-1", caseNumber: 1031, caseTitle: "Fake profile report", fromTeam: "explore", caseStatus: "in_review" }],
    decisions: [decision, decided] }),
  admin_account_joint_decisions: () => ({ canPropose: true, rows: [decided] }),
  admin_propose_joint_decision: () => decision,
  admin_decide_joint_decision: () => ({ ...decision, status: "approved", canDecide: false, secondAdmin: true }),
  admin_hand_over_case: ({ p_case_id: id, p_team: team }) => ({ id, sector: team, stillOpenToYou: true }),
};

export async function previewTeamwork(name, args) {
  return structuredClone((answers[name] || (() => teamCase("case-1")))(args));
}
