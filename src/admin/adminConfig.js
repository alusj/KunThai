import { getLocale, t as i18nText, uiText } from "../i18n/index.js";

export const ADMIN_SECTORS = [
  { value: "all", label: "All sectors" },
  { value: "explore", label: "Explore" },
  { value: "marketplace", label: "UrMall" },
  { value: "transport", label: "Transport" },
];

export const ADMIN_ROLES = [
  { key: "super_admin", name: "Super Admin", rank: 100, authority: 5 },
  { key: "chief_admin", name: "Chief Admin", rank: 90, authority: 5 },
  { key: "operations_lead", name: "Operations Lead", rank: 75, authority: 4 },
  { key: "explore_manager", name: "Explore Manager", rank: 60, authority: 4 },
  { key: "marketplace_manager", name: "UrMall Manager", rank: 60, authority: 4 },
  { key: "transport_manager", name: "Transport Manager", rank: 60, authority: 4 },
  { key: "risk_officer", name: "Risk and Fraud Officer", rank: 50, authority: 3 },
  { key: "finance_officer", name: "Finance Officer", rank: 45, authority: 3 },
  { key: "reports_officer", name: "Reports and Safety Officer", rank: 40, authority: 2 },
  { key: "verification_officer", name: "Verification Officer", rank: 40, authority: 2 },
  { key: "explore_verification_officer", name: "Verification Officer (Explore)", rank: 40, authority: 2 },
  { key: "support_officer", name: "Support Officer", rank: 35, authority: 2 },
  { key: "notification_officer", name: "Notification Officer", rank: 35, authority: 2 },
  { key: "technical_admin", name: "Technical Admin", rank: 55, authority: 3 },
  { key: "auditor", name: "Auditor", rank: 25, authority: 1 },
  { key: "analyst", name: "Analyst", rank: 20, authority: 1 },
];

export const ADMIN_RESPONSIBILITIES = [
  { value: "case_triage", label: "Case triage" },
  { value: "user_support", label: "User support" },
  { value: "seller_support", label: "Seller support" },
  { value: "commerce_disputes", label: "Commerce disputes" },
  { value: "urmall_message_review", label: "UrMall message review" },
  { value: "fraud_review", label: "Fraud review" },
  { value: "verification", label: "Verification" },
  { value: "transport_safety", label: "Transport safety" },
  { value: "finance_reconciliation", label: "Finance reconciliation" },
  { value: "notification_campaigns", label: "Notification campaigns" },
  { value: "audit_review", label: "Audit review" },
];

export const ADMIN_NAV_GROUPS = [
  {
    label: "Workspace",
    items: [
      { id: "overview", label: "Command center", icon: "LayoutDashboard", permission: "dashboard.view" },
      { id: "my-work", label: "My work", icon: "Inbox", permission: "cases.view" },
      { id: "team-requests", label: "Team requests", icon: "Handshake", permission: "cases.view" },
      { id: "users", label: "Users", icon: "Users", permission: "users.view" },
    ],
  },
  {
    label: "Directory",
    items: [
      { id: "urmall-businesses", label: "UrMall businesses", icon: "ShoppingBag", permission: "marketplace.businesses.view", sector: "marketplace" },
      { id: "urride-operators", label: "UrRide operators", icon: "CarTaxiFront", permission: "transport.operators.view", sector: "transport" },
      { id: "urride-companies", label: "UrRide companies", icon: "Building2", permission: "transport.companies.view", sector: "transport" },
    ],
  },
  {
    label: "Sectors",
    items: [
      { id: "explore", label: "Explore", icon: "Compass", permission: "explore.view", sector: "explore" },
      { id: "marketplace", label: "UrMall", icon: "Store", permission: "marketplace.view", sector: "marketplace" },
      { id: "transport", label: "Transport", icon: "CarFront", permission: "transport.view", sector: "transport" },
    ],
  },
  {
    label: "Operations",
    items: [
      { id: "verification", label: "Verification", icon: "BadgeCheck", permission: "verification.view" },
      { id: "explore-verification", label: "Explore verification", icon: "BadgeCheck", permission: "explore_verification.view", sector: "explore" },
      { id: "verified-accounts", label: "Verified accounts", icon: "ShieldCheck", permission: "explore_verification.view", sector: "explore" },
      { id: "reports", label: "Reports and safety", icon: "ShieldAlert", permission: "reports.view" },
      { id: "support", label: "Support and disputes", icon: "LifeBuoy", permission: "support.view" },
      { id: "message-supervision", label: "UrMall message review", icon: "MessagesSquare", permission: "marketplace.messages.review", sector: "marketplace" },
      { id: "urmall-people", label: "People & services", labelKey: "urmallPeople.admin.navLabel", icon: "Wrench", permission: "marketplace.view", sector: "marketplace" },
      { id: "join-kunthai", label: "Join KunThai", icon: "UserRoundPlus", permission: "join.view" },
      { id: "your-voice", label: "Your Voice", icon: "MessageSquareHeart", permission: "support.view", sector: "explore" },
      { id: "deleted-accounts", label: "Deleted accounts", icon: "UserRoundX", permission: "support.view" },
      { id: "notifications", label: "Notifications", icon: "BellRing", permission: "notifications.view" },
      { id: "finance", label: "Finance", icon: "Landmark", permission: "finance.view" },
      { id: "analytics", label: "Analytics", icon: "ChartNoAxesCombined", permission: "analytics.view" },
      { id: "churn", label: "Churn intelligence", labelKey: "adminChurn.title", icon: "Activity", permission: "churn.view" },
    ],
  },
  {
    label: "Governance",
    items: [
      { id: "team", label: "Staff and roles", icon: "UserCog", permission: "team.view" },
      { id: "actions", label: "Action history", icon: "History", permission: "dashboard.view" },
      { id: "audit", label: "Audit log", icon: "ScrollText", permission: "audit.view" },
      { id: "settings", label: "Settings", icon: "Settings", permission: "settings.view" },
    ],
  },
];

export const CASE_STATUSES = [
  "new",
  "triaged",
  "assigned",
  "in_review",
  "waiting_information",
  "action_proposed",
  "approval_required",
  "actioned",
  "appeal_window",
  "resolved",
  "closed",
  "reopened",
];

export const CASE_DECISIONS = [
  { key: "approve", label: "Approve" },
  { key: "approve_recommend", label: "Approve & recommend" },
  { key: "reject", label: "Reject" },
  { key: "dismiss", label: "Dismiss" },
  { key: "remove", label: "Remove content" },
  { key: "restrict", label: "Restrict" },
  { key: "suspend", label: "Suspend" },
  { key: "resolve", label: "Resolve" },
  { key: "request_information", label: "Request information" },
];

export function titleCase(value = "") {
  return String(value)
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function formatCaseNumber(value) {
  return `KT-${String(value || 0).padStart(6, "0")}`;
}

// Case statuses shown through the translation bundles (adminCases.status.*);
// unknown statuses fall back to Title Case.
export function caseStatusLabel(value = "") {
  if (!value) return "";
  const key = `adminCases.status.${value}`;
  const label = i18nText(key);
  return label === key ? titleCase(value) : label;
}

function intlLocale() {
  try {
    const locale = getLocale() || "en";
    return Intl.DateTimeFormat.supportedLocalesOf([locale]).length ? locale : "en";
  } catch {
    return "en";
  }
}

export function formatDateTime(value) {
  if (!value) return uiText("Not recorded");
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return uiText("Not recorded");
  return new Intl.DateTimeFormat(intlLocale(), {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export function formatRelativeTime(value) {
  if (!value) return i18nText("adminCases.unknown");
  const minutes = Math.round((new Date(value).getTime() - Date.now()) / 60000);
  if (!Number.isFinite(minutes)) return i18nText("adminCases.unknown");
  const formatter = new Intl.RelativeTimeFormat(intlLocale(), { numeric: "auto" });
  if (Math.abs(minutes) < 60) return formatter.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return formatter.format(hours, "hour");
  return formatter.format(Math.round(hours / 24), "day");
}

export function canAccess(access, permission, sector = null) {
  if (!access?.permissions?.includes(permission)) return false;
  if (!sector || access.sectors?.includes("all")) return true;
  return access.sectors?.includes(sector) || access.roles?.some((role) => role.sectors?.includes("all") || role.sectors?.includes(sector));
}
