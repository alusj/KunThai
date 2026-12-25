// Explore verification, officer side: the rules the Verification Centre shows
// before the database checks them again. Pure functions, no network.

export const APPLICATION_STATUSES = ["submitted", "under_review", "info_requested", "resubmitted", "approved", "rejected", "withdrawn"];
export const DECIDABLE_STATUSES = ["submitted", "under_review", "resubmitted"];
export const OPEN_REVIEW_STATUSES = ["submitted", "under_review", "info_requested", "resubmitted"];

export const STATUS_LABELS = {
  submitted: "Waiting",
  under_review: "In review",
  info_requested: "Information requested",
  resubmitted: "Resubmitted",
  approved: "Approved",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  draft: "Draft",
};

export const STATUS_TONES = {
  submitted: "bg-sky-50 text-sky-800 ring-sky-200",
  resubmitted: "bg-orange-50 text-orange-800 ring-orange-200",
  under_review: "bg-amber-50 text-amber-800 ring-amber-200",
  info_requested: "bg-violet-50 text-violet-800 ring-violet-200",
  approved: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  rejected: "bg-zinc-100 text-zinc-600 ring-zinc-200",
  withdrawn: "bg-zinc-100 text-zinc-600 ring-zinc-200",
};

export const CREDENTIAL_STATUS_TONES = {
  active: "bg-emerald-50 text-emerald-800",
  suspended: "bg-amber-50 text-amber-800",
  revoked: "bg-red-50 text-red-700",
  expired: "bg-zinc-100 text-zinc-600",
  removed: "bg-zinc-100 text-zinc-600",
};

export const SECTOR_LABELS = {
  government: "Government",
  private: "Private",
  business: "Business",
  ngo: "NGO",
};

export const SOURCE_LABELS = {
  user_application: "Application",
  admin_invitation: "Invitation",
  admin_direct: "Direct",
  legacy: "Legacy",
};

export function categoryLabel(kind, sector) {
  if (kind !== "professional") return "Standard";
  return SECTOR_LABELS[sector] || "Professional";
}

// Must match explore_verification_checklist_keys() in the database.
export const CHECKLISTS = {
  standard: [
    ["identity_document_reviewed", "Identity document reviewed: genuine, readable, not expired"],
    ["identity_information_confirmed", "Name and date of birth match the document"],
    ["selfie_compared", "Selfie compared with the document photo by eye"],
    ["account_ownership_confirmed", "The account belongs to this person"],
    ["security_checks_completed", "No impersonation, duplicate account or restriction concerns"],
  ],
  professional: [
    ["identity_assurance_satisfied", "Identity confirmed (documents above, or an existing verified identity)"],
    ["institution_confirmed", "The institution exists and is correctly named"],
    ["affiliation_confirmed", "The person currently works with or for the institution"],
    ["profession_confirmed", "Profession confirmed, or not required"],
    ["position_confirmed", "Official position confirmed"],
    ["sector_confirmed", "Sector is correct"],
    ["documents_reviewed", "Supporting documents reviewed"],
    ["display_position_approved", "Short position title is accurate and not misleading"],
    ["display_institution_approved", "Short institution name (and flag or picture) is accurate and not misleading"],
    ["licence_confirmed_or_not_applicable", "Professional licence confirmed, or not required"],
    ["display_consent_obtained", "The applicant agreed to show these details publicly"],
  ],
  direct: [
    ["authenticity_confirmed", "The account is authentic: it is who it appears to be"],
    ["ownership_established", "The real person or their team controls this account"],
    ["evidence_recorded", "The supporting evidence is recorded below"],
    ["reason_recorded", "The reason is recorded and is not popularity or follower count alone"],
    ["impersonation_reviewed", "No impersonation or confusing look-alike concerns"],
    ["adult_confirmed", "The person is 18 or older"],
    ["security_checks_completed", "No restriction, fraud or account-security concerns"],
  ],
};

export function checklistFor(application) {
  return application?.kind === "professional" ? CHECKLISTS.professional : CHECKLISTS.standard;
}

export function checklistComplete(application, checklist = {}) {
  return checklistFor(application).every(([key]) => checklist[key] === true);
}

// Must match explore_verification_require_sources() in the database.
export const SOURCE_METHODS = [
  ["institutional_email", "Institutional email confirmed"],
  ["official_directory", "Official staff directory"],
  ["official_website", "Official website"],
  ["institution_confirmation", "Confirmation from the institution"],
  ["licence_registry", "Licence or professional register"],
  ["business_registry", "Business or company registry"],
  ["other", "Other (does not count as independent)"],
];

export function sourcesProblem(sources = []) {
  if (!sources.length) return "Record how the institution and position were confirmed.";
  if (sources.some((source) => !source.method || String(source.detail || "").trim().length < 5)) {
    return "Each confirmation source needs a method and a short description.";
  }
  if (!sources.some((source) => source.method !== "other")) {
    return "Documents alone are not enough: record at least one independent confirmation.";
  }
  return "";
}

// What the applicant answered for their sector, in the order they were asked.
export const SECTOR_DETAIL_LABELS = [
  ["level", "Part of government"],
  ["department", "Department"],
  ["constituency", "Constituency"],
  ["businessType", "Type of business"],
  ["worksFor", "Works for"],
  ["licenceNumber", "Licence number"],
  ["scope", "Where it works"],
  ["registrationNumber", "Registration number"],
  ["city", "City"],
];
const SECTOR_DETAIL_VALUES = {
  national: "National government", regional: "State, province or region", parliament: "Parliament", council: "City or district council",
  courts: "Courts", security: "Police, army or security", embassy: "Embassy", agency: "Public agency",
  company: "A company", self: "Themselves", local: "In one country", international: "International",
};

export function sectorDetailRows(details = {}) {
  return SECTOR_DETAIL_LABELS.filter(([key]) => details?.[key]).map(([key, label]) => [
    key, label, ["level", "worksFor", "scope"].includes(key) ? SECTOR_DETAIL_VALUES[details[key]] || details[key] : details[key],
  ]);
}

export const INFO_ITEMS = [
  ["id_front", "Clearer front of the identity document"],
  ["id_back", "Back of the identity document"],
  ["selfie", "A new selfie"],
  ["selfie_video", "A short video recorded in the app"],
  ["identity_details", "Corrected name, date of birth or document details"],
  ["professional_evidence", "More professional evidence"],
  ["professional_details", "Corrected position or institution details"],
  ["other", "Something else (explained in the message)"],
];

// Why an approval cannot be sent yet, or "" when it can.
export function approvalProblem(application, { checklist = {}, sources = [] } = {}) {
  if (!application) return "Application not loaded.";
  if (!DECIDABLE_STATUSES.includes(application.status)) return "This application is not waiting for a decision.";
  if (!checklistComplete(application, checklist)) return "Complete every checklist item first.";
  if (application.kind === "professional") {
    const problem = sourcesProblem(sources);
    if (problem) return problem;
    if (!application.public_display_consent_at) return "The applicant has not agreed to show these credentials publicly.";
    if (application.correction_status === "proposed") return "Wait for the applicant to answer the display correction.";
  }
  return "";
}

export function needsSecondApproval(application) {
  return application?.kind === "professional" && application?.sector === "government";
}

export const APPROVAL_ACTION_LABELS = {
  approve_application: "Approve government verification",
  direct_grant: "Direct verification (public figure)",
  revoke: "Revoke verification",
};

export const CREDENTIAL_ACTIONS = [
  { key: "request_reverification", label: "Ask to re-confirm", permission: "explore_verification.decide", statuses: ["active"] },
  { key: "suspend", label: "Suspend", permission: "explore_verification.suspend", statuses: ["active"] },
  { key: "reinstate", label: "Reinstate", permission: "explore_verification.suspend", statuses: ["suspended"] },
  { key: "revoke", label: "Revoke", permission: "explore_verification.revoke", statuses: ["active", "suspended"], secondApproval: true },
];

export function credentialActionsFor(credential, can) {
  if (!credential || credential.awaitingSecondApproval) return [];
  return CREDENTIAL_ACTIONS.filter((action) => action.statuses.includes(credential.status) && can(action.permission));
}

export const SETTING_FIELDS = [
  ["positionWords", "Short position: maximum words"],
  ["positionChars", "Short position: maximum characters"],
  ["institutionWords", "Short institution: maximum words"],
  ["institutionChars", "Short institution: maximum characters"],
  ["professionalValidityMonths", "Professional verification lasts (months)"],
  ["invitationBatchMax", "Invitations per batch (maximum)"],
  ["invitationCooldownDays", "Days before re-inviting someone who declined"],
  ["identityEvidenceRetentionDays", "Keep identity documents after the decision (days)"],
  ["professionalEvidenceRetentionDays", "Keep professional evidence after it ends (days)"],
  ["legacyReconfirmDays", "Legacy badges: days to re-confirm"],
];

// Only whole numbers 1-3650 that actually changed.
export function settingsChanges(current = {}, draft = {}) {
  const changes = {};
  for (const [key] of SETTING_FIELDS) {
    if (draft[key] === undefined || draft[key] === "") continue;
    const value = Number(draft[key]);
    if (!Number.isInteger(value) || value < 1 || value > 3650) {
      return { error: "Settings must be whole numbers between 1 and 3650.", changes: {} };
    }
    if (value !== Number(current[key])) changes[key] = value;
  }
  return { error: "", changes };
}

export function waitingDays(submittedAt, now = Date.now()) {
  const time = new Date(submittedAt || 0).getTime();
  if (!time) return 0;
  return Math.max(0, Math.floor((now - time) / 86400000));
}

export function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

// --- Direct standard verification -------------------------------------------------

// Must match admin_explore_verification_grant_direct() in the database.
export const DIRECT_REASONS = [
  ["public_figure", "Recognised public figure", "Musicians, entertainers, journalists, community and public leaders. A second officer must approve."],
  ["content_creator", "Established content creator", "A creator or influencer with an established, independently confirmed presence."],
  ["authentic_account", "Independently confirmed authentic account", "The account's authenticity was confirmed through independent sources."],
  ["impersonation_protection", "Impersonation protection", "An authentic account at risk of being impersonated."],
  ["other", "Other legitimate reason", "Explain the reason in a sentence."],
];

export const MAX_EVIDENCE_LINKS = 10;

// Keeps https links only, trimmed and without duplicates.
export function cleanEvidenceLinks(links = []) {
  const seen = new Set();
  const result = [];
  for (const raw of links) {
    const value = String(raw || "").trim();
    if (!value) continue;
    let url;
    try {
      url = new URL(value);
    } catch {
      continue;
    }
    if (url.protocol !== "https:" || seen.has(url.href)) continue;
    seen.add(url.href);
    result.push(url.href);
  }
  return result.slice(0, MAX_EVIDENCE_LINKS);
}

export function invalidEvidenceLinks(links = []) {
  return links.map((item) => String(item || "").trim()).filter(Boolean).filter((value) => !cleanEvidenceLinks([value]).length);
}

// Why an account cannot be directly verified, or "".
export function directEligibilityProblem(account) {
  if (!account) return "Choose an account.";
  if (account.isMe) return "Nobody can verify their own account.";
  if (account.deactivated) return "This account is deactivated.";
  if (account.standardStatus) return "This account already has standard verification.";
  if (account.professionalStatus) return "This account has a professional badge; direct verification would not change it.";
  if (account.pendingDirect) return "A direct verification for this account is already waiting for a second officer.";
  return "";
}

// Why the direct verification form cannot be sent yet, or "".
export function directProblem(account, form = {}) {
  const eligibility = directEligibilityProblem(account);
  if (eligibility) return eligibility;
  if (!DIRECT_REASONS.some(([key]) => key === form.reasonCode)) return "Choose the reason for verification.";
  if (form.reasonCode === "other" && String(form.reasonText || "").trim().length < 10) return "Explain the reason in a sentence.";
  if (invalidEvidenceLinks(form.links).length) return "Evidence links must be full https:// addresses.";
  if (!cleanEvidenceLinks(form.links).length && String(form.notes || "").trim().length < 20) {
    return "Record the evidence: at least one link or a short description.";
  }
  if (!CHECKLISTS.direct.every(([key]) => form.checklist?.[key] === true)) return "Complete every checklist item first.";
  if (!form.confirmed) return "Confirm the decision.";
  return "";
}

export function directNeedsSecondApproval(reasonCode) {
  return reasonCode === "public_figure";
}

export function directReasonLabel(code) {
  return DIRECT_REASONS.find(([key]) => key === code)?.[1] || code;
}

// --- Invitations -------------------------------------------------------------

export const INVITATION_STATUS_LABELS = {
  active: "Open",
  accepted: "Accepted",
  declined: "Declined",
  expired: "Expired",
  cancelled: "Cancelled",
};

export const INVITATION_STATUS_TONES = {
  active: "bg-sky-50 text-sky-800",
  accepted: "bg-emerald-50 text-emerald-800",
  declined: "bg-zinc-100 text-zinc-700",
  expired: "bg-amber-50 text-amber-800",
  cancelled: "bg-zinc-100 text-zinc-500",
};

// Why the server skipped a recipient (admin_explore_verification_create_invitations).
export const INVITATION_SKIP_REASONS = {
  self: "You cannot invite yourself",
  not_found: "Account not found",
  already_verified: "Already verified",
  already_invited: "Already has an open invitation",
  recently_declined: "Declined recently",
  application_open: "Already has an application in review",
};

export const MAX_INVITATION_MESSAGE = 500;
const LINK_PATTERN = /(https?:\/\/|www\.)\S+/i;

export function invitationMessageHasLink(message) {
  return LINK_PATTERN.test(String(message || ""));
}

// A hint shown beside a search result before it is added; the server decides.
export function inviteEligibilityNote(account, kind) {
  if (!account) return "";
  if (account.isMe) return INVITATION_SKIP_REASONS.self;
  if (account.deactivated) return "This account is deactivated.";
  if (kind === "standard" && account.standardStatus) return INVITATION_SKIP_REASONS.already_verified;
  if (kind === "professional" && account.professionalStatus) return "Already has a professional badge";
  return "";
}

// Why the invitation form cannot be sent yet, or "".
export function invitationProblem(form = {}, settings = {}) {
  const max = Number(settings.invitationBatchMax) || 200;
  const recipients = form.recipients || [];
  if (!["standard", "professional", "both"].includes(form.kind)) return "Choose standard or professional verification.";
  if (form.kind !== "standard" && form.sector && !SECTOR_LABELS[form.sector]) return "Choose a category.";
  if (!recipients.length) return "Add at least one person.";
  if (recipients.length > max) return `Invite at most ${max} people at a time.`;
  const days = settings.invitationValidityDays || [7, 14, 30, 60];
  if (!days.includes(Number(form.validDays))) return "Choose how long the invitation stays open.";
  if (String(form.message || "").length > MAX_INVITATION_MESSAGE) return `Keep the message under ${MAX_INVITATION_MESSAGE} characters.`;
  return "";
}

export function canResendInvitation(invitation, now = Date.now()) {
  if (!invitation || invitation.status !== "active") return false;
  if (Date.parse(invitation.expiresAt) <= now) return false;
  return now - Date.parse(invitation.lastSentAt) >= 24 * 3600 * 1000;
}

export function percent(part, whole) {
  const a = Number(part) || 0;
  const b = Number(whole) || 0;
  return b > 0 ? `${Math.round((a / b) * 100)}%` : "—";
}

// --- Re-confirmation and renewals ----------------------------------------------

export const REVIEW_REASONS = {
  legacy: ["Legacy badge", "Carried over from the earlier verified mark. Check the account is still authentic, then re-confirm or revoke it."],
  reverify: ["Re-verification requested", "An officer asked for this badge to be checked again."],
  renewal: ["Renewal soon", "The person renews by applying again; they have been reminded. Nothing to do unless something is wrong."],
};

export const REVIEW_FILTERS = [["all", "All"], ["legacy", "Legacy"], ["reverify", "Re-verification"], ["renewal", "Renewal soon"]];

export function reconfirmProblem(row, note) {
  if (!row) return "Choose a badge.";
  if (row.isMe) return "Nobody can change their own verification.";
  if (row.reason === "renewal") return "Professional badges are renewed by applying again.";
  if (row.pendingRevocation) return "A revocation is already waiting for a second officer.";
  if (String(note || "").trim().length < 10) return "Say in a sentence how you confirmed it.";
  return "";
}

export function daysUntil(value, now = Date.now()) {
  const time = Date.parse(value || "");
  if (!Number.isFinite(time)) return null;
  return Math.round((time - now) / 86400000);
}

// --- Invitations by email (people without an account) --------------------------

const EMAIL_PATTERN = /^[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;

export function emailInvitationProblem(form = {}, settings = {}) {
  if (!["standard", "professional"].includes(form.kind)) return "Choose standard or professional verification.";
  if (form.kind === "professional" && form.sector && !SECTOR_LABELS[form.sector]) return "Choose a category.";
  if (String(form.name || "").trim().length < 2) return "Enter the person's name.";
  const email = String(form.email || "").trim().toLowerCase();
  if (!email || email.length > 254 || !EMAIL_PATTERN.test(email)) return "Enter a valid email address.";
  const days = settings.invitationValidityDays || [7, 14, 30, 60];
  if (!days.includes(Number(form.validDays))) return "Choose how long the invitation stays open.";
  if (String(form.message || "").length > MAX_INVITATION_MESSAGE) return `Keep the message under ${MAX_INVITATION_MESSAGE} characters.`;
  return "";
}

// Why a new name on a verified account was instant, or waits for an officer.
// Must match explore_name_verdict() in the database.
export const NAME_REASON_LABELS = {
  same: "Only capitals, accents or spaces changed",
  word_order: "Same words, other order",
  matches_id: "Matches the name on the approved ID",
  short_form: "Shorter form of the same name",
  initial: "Only an initial changed",
  spelling: "One-letter spelling fix",
  different_name: "Different name",
  reserved_word: "Contains a word people trust as official",
  other_verified: "Another verified account uses this name",
};
export const NAME_STATUS_LABELS = { pending: "Waiting", instant: "Instant", approved: "Approved", declined: "Declined", undone: "Put back", cancelled: "Cancelled" };
export const NAME_FILTERS = [["pending", "Waiting"], ["instant", "Small changes"], ["decided", "Answered"]];

// Why somebody wants their own badge taken off. Must match the check on
// explore_badge_removal_requests.reason in the database.
export const REMOVAL_REASON_LABELS = {
  role_changed: "Job or position changed",
  wrong_details: "Details on the badge are wrong",
  privacy: "Wants to keep it private",
  closed: "Business or organisation closed",
  not_needed: "No longer needs it",
  other: "Another reason",
};
export const REMOVAL_STATUS_LABELS = { pending: "Waiting", approved: "Badge removed", declined: "Declined", cancelled: "Cancelled" };
export const REMOVAL_FILTERS = [["pending", "Waiting"], ["decided", "Answered"]];

export const VERIFIED_FILTERS = [
  ["all", "All"], ["attention", "Needs action"], ["expiring", "Expires within 30 days"], ["paused", "Badge paused"], ["limited", "Restricted or suspended"],
  ["standard", "Standard"], ...Object.entries(SECTOR_LABELS),
];

// "Suspend · whole account" for a request on a verified account.
const ACTION_LABELS = { warned: "Warn", restricted: "Restrict", suspended: "Suspend", banned: "Ban" };
const AREA_LABELS = { all: "whole account", explore: "Explore", marketplace: "UrMall", transport: "UrRide" };
export function verifiedActionParts(action = {}) {
  const sectors = action.status === "restricted" ? action.sectors || ["all"] : ["all"];
  return [ACTION_LABELS[action.status] || "Change", ...sectors.map((sector) => AREA_LABELS[sector] || sector)];
}

// What an admin may choose for an account. The database checks it again.
export function accountControlLimits(protection) {
  const whole = protection ? Boolean(protection.wholeAccount) : true;
  return {
    wholeAccount: whole,
    statuses: whole ? ["active", "warned", "restricted", "suspended", "banned"] : ["active", "warned", "restricted"],
    sectors: whole ? ["all", "explore", "marketplace", "transport"] : protection.sectors || [],
    needsSecondAdmin: (status) => Boolean(protection?.verified) && ["restricted", "suspended", "banned"].includes(status),
  };
}
