import supabase from "../Backend/lib/supabaseClient";
import { isAdminPreview } from "./adminService";

// Admin side of Explore verification. Every read and change goes through a
// security-definer RPC that checks the officer's permission again; evidence
// files open through short-lived signed URLs that storage policies guard.

const EVIDENCE_BUCKET = "explore-verification-evidence";
const EVIDENCE_URL_SECONDS = 300;

function unwrap(result, fallbackMessage) {
  if (result.error) {
    const error = new Error(result.error.message || fallbackMessage);
    error.code = result.error.code;
    throw error;
  }
  return result.data;
}

async function call(name, args, fallbackMessage) {
  return unwrap(await supabase.rpc(name, args), fallbackMessage);
}

export async function getExploreVerificationStats() {
  if (isAdminPreview()) return structuredClone(preview.stats);
  return call("admin_explore_verification_stats", {}, "Unable to load verification numbers.");
}

export async function listExploreVerificationApplications(filters = {}) {
  if (isAdminPreview()) {
    let rows = preview.rows.map((row) => ({ ...row }));
    if (filters.statuses?.length) rows = rows.filter((row) => filters.statuses.includes(row.status));
    if (filters.kinds?.length) rows = rows.filter((row) => filters.kinds.includes(row.kind));
    if (filters.sectors?.length) rows = rows.filter((row) => filters.sectors.includes(row.sector));
    return { rows, total: rows.length };
  }
  const data = await call("admin_explore_verification_list", {
    p_search: filters.search || null,
    p_kinds: filters.kinds || [],
    p_sectors: filters.sectors || [],
    p_statuses: filters.statuses || [],
    p_sources: filters.sources || [],
    p_country: filters.country || null,
    p_assigned: filters.assigned || null,
    p_from: null,
    p_to: null,
    p_sort: filters.sort || "oldest",
    p_limit: filters.limit || 25,
    p_offset: filters.offset || 0,
  }, "Unable to load applications.");
  const rows = data || [];
  return { rows, total: Number(rows[0]?.total_count) || 0 };
}

export async function getExploreVerificationApplication(applicationId) {
  if (isAdminPreview()) return structuredClone(preview.detail(applicationId));
  return call("admin_explore_verification_get", { p_application_id: applicationId }, "Unable to open this application.");
}

export async function assignExploreVerification(applicationId, assigneeId = null) {
  if (isAdminPreview()) return structuredClone(preview.detail(applicationId));
  return call("admin_explore_verification_assign", { p_application_id: applicationId, p_assignee: assigneeId }, "Unable to assign.");
}

export async function decideExploreVerification(applicationId, decision, details = {}) {
  if (isAdminPreview()) return { status: decision === "approve" ? "approved" : decision };
  return call("admin_explore_verification_decide", {
    p_application_id: applicationId,
    p_decision: decision,
    p_checklist: details.checklist || {},
    p_sources: details.sources || [],
    p_user_reason: details.userReason || "",
    p_internal_note: details.internalNote || "",
    p_info_items: details.infoItems || [],
    p_display_position: details.displayPosition ?? null,
    p_display_institution: details.displayInstitution ?? null,
  }, "Unable to save the decision.");
}

// Takes a wrong or misleading picture away; the badge itself stays.
export async function removeExploreVerificationEmblem(applicationId, reason) {
  if (isAdminPreview()) return { removed: true };
  return call("admin_explore_verification_remove_emblem", { p_application_id: applicationId, p_reason: reason }, "Unable to remove this picture.");
}

export async function setExploreCredentialStatus(credentialId, action, reason) {
  if (isAdminPreview()) return { status: action === "revoke" ? "pending_second_approval" : action };
  return call("admin_explore_verification_set_credential_status", {
    p_credential_id: credentialId, p_action: action, p_reason: reason,
  }, "Unable to change this badge.");
}

export async function getExploreVerificationApprovals() {
  if (isAdminPreview()) return structuredClone(preview.approvals);
  return (await call("admin_explore_verification_pending_approvals", {}, "Unable to load approvals.")) || [];
}

export async function reviewExploreVerificationApproval(approvalId, approve, note) {
  if (isAdminPreview()) return { status: approve ? "approved" : "rejected" };
  return call("admin_explore_verification_review_approval", {
    p_approval_id: approvalId, p_approve: approve, p_note: note || "",
  }, "Unable to answer this approval.");
}

export async function getExploreVerificationAppeals(status = "open") {
  if (isAdminPreview()) return structuredClone(preview.appeals);
  return (await call("admin_explore_verification_appeals", { p_status: status }, "Unable to load appeals.")) || [];
}

export async function decideExploreVerificationAppeal(appealId, uphold, reason) {
  if (isAdminPreview()) return { status: uphold ? "upheld" : "dismissed" };
  return call("admin_explore_verification_decide_appeal", { p_appeal_id: appealId, p_uphold: uphold, p_reason: reason }, "Unable to decide this appeal.");
}

export async function getExploreVerificationUser(userId) {
  if (isAdminPreview()) return structuredClone(preview.user);
  return call("admin_explore_verification_user", { p_user_id: userId }, "Unable to load this account.");
}

export async function getExploreVerificationOfficers() {
  if (isAdminPreview()) return structuredClone(preview.officers);
  return (await call("admin_explore_verification_officers", {}, "Unable to load officers.")) || [];
}

export async function getExploreVerificationSettings() {
  if (isAdminPreview()) return structuredClone(preview.settings);
  return call("admin_explore_verification_settings", {}, "Unable to load settings.");
}

export async function updateExploreVerificationSettings(enabled, changes) {
  if (isAdminPreview()) return { ...preview.settings, ...changes, enabled };
  return call("admin_explore_verification_update_settings", { p_enabled: enabled, p_changes: changes || {} }, "Unable to save settings.");
}

export async function searchExploreVerificationAccounts(query) {
  if (isAdminPreview()) {
    const text = String(query || "").trim().toLowerCase().replace(/^@/, "");
    if (text.length < 2) return [];
    return structuredClone(preview.accounts.filter((item) => `${item.displayName} ${item.username} ${item.publicUserId}`.toLowerCase().includes(text)));
  }
  return (await call("admin_explore_verification_search_accounts", { p_query: query }, "Unable to search accounts.")) || [];
}

export async function grantExploreDirectVerification({ userId, reasonCode, reasonText = "", links = [], notes = "", internalNote = "", checklist = {} }) {
  if (isAdminPreview()) return { status: reasonCode === "public_figure" ? "pending_second_approval" : "granted" };
  return call("admin_explore_verification_grant_direct", {
    p_user_id: userId,
    p_reason_code: reasonCode,
    p_reason_text: reasonText,
    p_evidence: { links, notes, internalNote },
    p_checklist: checklist,
  }, "Unable to verify this account.");
}

export async function getExploreDirectDecisions(limit = 50) {
  if (isAdminPreview()) return structuredClone(preview.directDecisions);
  return (await call("admin_explore_verification_direct_decisions", { p_limit: limit }, "Unable to load direct verifications.")) || [];
}

export async function getExploreInvitations({ status = "open", kind = null, search = "", limit = 50, offset = 0 } = {}) {
  if (isAdminPreview()) {
    const rows = preview.invitations.filter((row) => (status === "all" || row.status === (status === "open" ? "active" : status))
      && (!kind || row.kind === kind)
      && (!search || `${row.displayName} ${row.username} ${row.publicUserId}`.toLowerCase().includes(search.toLowerCase())));
    return structuredClone({ total: rows.length, rows });
  }
  return (await call("admin_explore_verification_invitations", {
    p_status: status, p_kind: kind, p_search: search || null, p_limit: limit, p_offset: offset,
  }, "Unable to load invitations.")) || { total: 0, rows: [] };
}

export async function getExploreInvitationAnalytics(days = 90) {
  if (isAdminPreview()) return structuredClone(preview.invitationAnalytics);
  return call("admin_explore_verification_invitation_analytics", { p_days: days }, "Unable to load invitation analytics.");
}

export async function createExploreInvitations({ userIds, kind, suggestedSector = null, message = "", validDays }) {
  if (isAdminPreview()) {
    return { batchId: "preview", created: userIds.map((userId) => ({ userId, invitationId: `i-${userId}` })), skipped: [] };
  }
  return call("admin_explore_verification_create_invitations", {
    p_user_ids: userIds, p_kind: kind, p_suggested_sector: suggestedSector, p_message: message, p_valid_days: validDays,
  }, "Unable to send the invitations.");
}

// Invites someone without a KunThai account by email. The Edge Function makes
// the link, stores only its hash and sends the email with Resend.
// action: create ({ name, email, kind, suggestedSector, message, validDays }) | resend ({ invitationId })
export async function sendExploreEmailInvitation(action, details = {}) {
  if (isAdminPreview()) return { invitationId: details.invitationId || "preview-email", sent: true };
  const { data, error } = await supabase.functions.invoke("explore-verification-invite-email", { body: { action, ...details } });
  if (error) {
    let message = "";
    try {
      message = (await error.context?.json?.())?.error || "";
    } catch {
      message = "";
    }
    throw new Error(message || "Unable to send the email invitation.");
  }
  return data;
}

// action: cancel | extend | resend
export async function manageExploreInvitation(invitationId, action, { days = null, reason = "" } = {}) {
  if (isAdminPreview()) return { id: invitationId, status: action === "cancel" ? "cancelled" : "active" };
  return call("admin_explore_verification_manage_invitation", {
    p_invitation_id: invitationId, p_action: action, p_days: days, p_reason: reason,
  }, "Unable to change this invitation.");
}

export async function getExploreReviewsDue(filter = "all") {
  if (isAdminPreview()) {
    const rows = preview.reviewsDue.rows.filter((row) => filter === "all" || row.reason === filter);
    return structuredClone({ ...preview.reviewsDue, rows });
  }
  return (await call("admin_explore_verification_reviews_due", { p_filter: filter, p_limit: 200 }, "Unable to load badges due for review."))
    || { counts: {}, rows: [] };
}

export async function reconfirmExploreCredential(credentialId, note) {
  if (isAdminPreview()) return { status: "active", credentialId };
  return call("admin_explore_verification_reconfirm", { p_credential_id: credentialId, p_note: note }, "Unable to re-confirm this badge.");
}

// --- Name changes and verified accounts (2026-12-23) ---------------------------

export async function getExploreNameChanges(filter = "pending") {
  if (isAdminPreview()) {
    const rows = preview.nameChanges.filter((row) => (filter === "decided" ? ["approved", "declined", "undone"].includes(row.status) : row.status === filter));
    return structuredClone({ counts: { pending: 1, instant: 1, decided: 1 }, rows });
  }
  return (await call("admin_explore_verification_name_changes", { p_filter: filter }, "Unable to load name changes.")) || { counts: {}, rows: [] };
}

export async function decideExploreNameChange(changeId, action, note = "") {
  if (isAdminPreview()) return { status: action };
  return call("admin_explore_verification_decide_name", { p_change_id: changeId, p_action: action, p_note: note }, "Unable to answer this name change.");
}

export async function getExploreBadgeRemovals(filter = "pending") {
  if (isAdminPreview()) {
    const rows = preview.badgeRemovals.filter((row) => (row.status === "pending") === (filter === "pending"));
    return structuredClone({ counts: { pending: 1, decided: 1 }, rows });
  }
  return (await call("admin_explore_badge_removals", { p_filter: filter }, "Unable to load badge removal requests.")) || { counts: {}, rows: [] };
}

export async function decideExploreBadgeRemoval(requestId, action, note = "") {
  if (isAdminPreview()) return { status: action };
  return call("admin_explore_decide_badge_removal", { p_request_id: requestId, p_action: action, p_note: note }, "Unable to answer this request.");
}

export async function getVerifiedAccounts({ search = "", filter = "all", limit = 50, offset = 0 } = {}) {
  if (isAdminPreview()) return structuredClone(preview.verifiedAccounts);
  return (await call("admin_verified_accounts", { p_search: search, p_filter: filter, p_limit: limit, p_offset: offset }, "Unable to load verified accounts."))
    || { counts: {}, total: 0, rows: [] };
}

// What the signed-in admin may do with this account. Opening a verified one is
// recorded by the database.
export async function getAccountProtection(userId) {
  if (isAdminPreview()) {
    const row = preview.verifiedAccounts.rows.find((item) => item.userId === userId);
    return structuredClone({ ...preview.protection, verified: Boolean(row), pending: row?.pendingAction ? preview.protection.pending : null });
  }
  return call("admin_account_protection", { p_user: userId }, "Unable to check this account.");
}

export async function requestVerifiedAccountAction({ userId, status, reason, sectors, expiresAt = null, lockNow = false }) {
  if (isAdminPreview()) return { approvalId: "preview", locked: lockNow };
  return call("admin_request_verified_action", {
    p_user: userId, p_status: status, p_reason: reason, p_sectors: sectors, p_expires_at: expiresAt || null, p_lock_now: lockNow,
  }, "Unable to send this request.");
}

export async function reviewVerifiedAccountAction(approvalId, approve, note = "") {
  if (isAdminPreview()) return { status: approve ? "approved" : "rejected" };
  return call("admin_review_verified_action", { p_approval_id: approvalId, p_approve: approve, p_note: note }, "Unable to answer this request.");
}

export async function getExploreRetention() {
  if (isAdminPreview()) return structuredClone(preview.retention);
  return call("admin_explore_verification_retention", {}, "Unable to load document retention.");
}

// Opens one evidence file. Nothing is cached: each view asks storage again,
// and the link stops working after a few minutes.
export async function exploreEvidenceUrl(storagePath) {
  if (!storagePath) throw new Error("You cannot open this file.");
  if (isAdminPreview()) return "";
  const { data, error } = await supabase.storage.from(EVIDENCE_BUCKET).createSignedUrl(storagePath, EVIDENCE_URL_SECONDS);
  if (error || !data?.signedUrl) throw new Error("This file could not be opened.");
  return data.signedUrl;
}

// --- Preview data (admin preview mode only) ----------------------------------

const now = Date.now();
const daysAgo = (days) => new Date(now - days * 86400000).toISOString();

const preview = {
  badgeRemovals: [
    { id: "r1", userId: "user-2", publicUserId: "KTU-4D20-88AE-19F1", username: "kallon", displayName: "Kallon Home", avatarUrl: "", category: "business",
      position: "Owner", institution: "Kallon Home Limited", verifiedSince: daysAgo(12), reason: "closed", details: "We closed the shop at the end of last month.",
      status: "pending", note: "", decidedBy: "", createdAt: daysAgo(1), decidedAt: null, canDecide: true },
    { id: "r2", userId: "user-3", publicUserId: "KTU-9B11-02FE-7A41", username: "aminata", displayName: "Aminata Jalloh", avatarUrl: "", category: "ngo",
      position: "Programme Officer", institution: "Health For All", verifiedSince: daysAgo(340), reason: "role_changed", details: "I left this job in November.",
      status: "approved", note: "", decidedBy: "Musa Kargbo", createdAt: daysAgo(6), decidedAt: daysAgo(5), canDecide: false },
  ],
  nameChanges: [
    { id: "n1", userId: "user-1", publicUserId: "KTU-7F31-90C2-AB10", username: "mohamed", displayName: "Mohamed Kamara", avatarUrl: "", approvedName: "Mohamed Kamara",
      oldName: "Mohamed Kamara", newName: "Freetown Bank Support", newAvatarUrl: "", legalName: "Mohamed Sorie Kamara", status: "pending", reason: "reserved_word", userReason: "I now manage the help page for the bank.",
      proofCount: 2, proof: [{ id: "p1", storagePath: "preview", mimeType: "image/jpeg", sizeBytes: 412000, status: "active", createdAt: daysAgo(1) },
        { id: "p2", storagePath: "preview", mimeType: "application/pdf", sizeBytes: 188000, status: "active", createdAt: daysAgo(1) }],
      note: "", decidedBy: "", createdAt: daysAgo(1), decidedAt: null, canDecide: true, canUndo: false },
    { id: "n2", userId: "u22", publicUserId: "KTU-1C0D-77EE-AB12", username: "kemoh", displayName: "Kemoh Sessay", avatarUrl: "", approvedName: "Kemoh Sesay",
      oldName: "Kemoh Sesay", newName: "Kemoh Sessay", newAvatarUrl: "", legalName: "", status: "instant", reason: "spelling",
      note: "", decidedBy: "", createdAt: daysAgo(2), decidedAt: null, canDecide: false, canUndo: true },
    { id: "n3", userId: "u30", publicUserId: "KTU-0A0B-0C0D-0E0F", username: "emmerson", displayName: "Emmerson Bockarie", avatarUrl: "", approvedName: "Emmerson",
      oldName: "Emmerson", newName: "Emmerson Bockarie", newAvatarUrl: "", legalName: "Emmerson Amidu Bockarie", status: "approved", reason: "different_name",
      note: "", decidedBy: "Musa Kargbo", createdAt: daysAgo(6), decidedAt: daysAgo(5), canDecide: false, canUndo: false },
  ],
  protection: { verified: true, wholeAccount: true, sectors: ["explore", "marketplace", "transport"], pending: {
    id: "va1", status: "suspended", sectors: ["all"], expiresAt: null, locked: true, reason: "The owner says somebody else is signed in.",
    requestedBy: "Fatmata Sesay", createdAt: daysAgo(0.2), mine: false, canReview: true } },
  verifiedAccounts: { counts: { all: 3, attention: 1, expiring: 1, paused: 0, limited: 1 }, total: 3, rows: [
    { userId: "user-1", publicUserId: "KTU-7F31-90C2-AB10", displayName: "Mohamed Kamara", username: "mohamed", avatarUrl: "", deactivated: false, since: daysAgo(90),
      badges: [{ id: "b1", kind: "standard", sector: null, status: "active", expiresAt: null }], accountStatus: "suspended", pendingName: "Freetown Bank Support",
      pendingAction: { id: "va1", status: "suspended", sectors: ["all"], locked: true, reason: "The owner says somebody else is signed in.", requestedBy: "Fatmata Sesay", createdAt: daysAgo(0.2), canReview: true } },
    { userId: "user-3", publicUserId: "KTU-9B11-02FE-7A41", displayName: "Aminata Jalloh", username: "aminata", avatarUrl: "", deactivated: false, since: daysAgo(340),
      badges: [{ id: "b2", kind: "standard", sector: null, status: "active", expiresAt: null }, { id: "b3", kind: "professional", sector: "ngo", status: "active", expiresAt: daysAgo(-20) }],
      accountStatus: "active", pendingName: "", pendingAction: null },
    { userId: "user-2", publicUserId: "KTU-4D20-88AE-19F1", displayName: "Kallon Home", username: "kallon", avatarUrl: "", deactivated: false, since: daysAgo(12),
      badges: [{ id: "b4", kind: "professional", sector: "business", status: "active", expiresAt: daysAgo(-350) }], accountStatus: "active", pendingName: "", pendingAction: null },
  ] },
  stats: {
    applications: { total: 14, pending: 5, underReview: 3, infoRequested: 1, approved: 4, rejected: 1, withdrawn: 0, awaitingSecondApproval: 1,
      bySector: { standard: 6, government: 3, private: 2, business: 2, ngo: 1 } },
    credentials: { active: 41, directlyVerified: 3, legacyToReconfirm: 12, suspended: 1, revoked: 0, expired: 2, renewalsDue30Days: 4,
      bySector: { standard: 30, government: 4, private: 3, business: 3, ngo: 1 } },
    invitations: { sent: 8, active: 3, accepted: 4, declined: 1, expired: 0, cancelled: 0, convertedToApplication: 4, convertedToVerified: 2 },
    openAppeals: 1,
  },
  rows: [
    { id: "p1", reference: "VER-8F2KQ71M", user_id: "u1", display_name: "Mariama Bangura", username: "mariama", public_user_id: "KTU-7QX2-91MD",
      kind: "professional", sector: "government", status: "submitted", source: "user_application", country_iso: "SL",
      official_position: "Commissioner General", official_institution: "National Revenue Authority", display_position: "Commissioner General",
      display_institution: "NRA", assigned_to: null, review_round: 1, submitted_at: daysAgo(3), awaiting_second_approval: false },
    { id: "p2", reference: "VER-3MZ19QAA", user_id: "u2", display_name: "Ibrahim Conteh", username: "ibrahim", public_user_id: "KTU-2LMA-0PQ4",
      kind: "standard", sector: null, status: "under_review", source: "user_application", country_iso: "SL",
      official_position: "", official_institution: "", display_position: "", display_institution: "",
      assigned_to: "preview-user", review_round: 1, submitted_at: daysAgo(1), awaiting_second_approval: false },
    { id: "p3", reference: "VER-77TT2LPC", user_id: "u3", display_name: "Aminata Koroma", username: "aminata", public_user_id: "KTU-9ZZE-55RT",
      kind: "professional", sector: "ngo", status: "resubmitted", source: "admin_invitation", country_iso: "GN",
      official_position: "Country Director", official_institution: "Save Lives Sierra Leone", display_position: "Country Director",
      display_institution: "Save Lives SL", assigned_to: null, review_round: 2, submitted_at: daysAgo(6), awaiting_second_approval: false },
  ],
  detail(id) {
    const row = preview.rows.find((item) => item.id === id) || preview.rows[0];
    return {
      application: {
        id: row.id, reference: row.reference, user_id: row.user_id, kind: row.kind, sector: row.sector, status: row.status, source: row.source,
        legal_name: row.display_name, date_of_birth: "1984-06-02", country_iso: row.country_iso, id_document_type: "passport",
        id_issuing_country_iso: row.country_iso, profession: row.kind === "professional" ? "Public administration" : "",
        official_position: row.official_position, official_institution: row.official_institution,
        display_position: row.display_position, display_institution: row.display_institution, institution_country_iso: row.country_iso,
        institutional_email: row.kind === "professional" ? "m.bangura@nra.gov.sl" : "", institutional_website: row.kind === "professional" ? "https://nra.gov.sl" : "",
        sector_details: row.sector === "government" ? { level: "agency", department: "Domestic taxes" } : row.sector === "ngo" ? { scope: "international", registrationNumber: "NGO-0412" } : {},
        explanation: row.kind === "professional" ? "Appointed in March 2024; the appointment letter is attached." : "",
        public_display_consent_at: row.kind === "professional" ? daysAgo(3) : null, correction_status: "none",
        assigned_to: row.assigned_to, review_round: row.review_round, submitted_at: row.submitted_at, reuse_credential_id: null,
        info_request: null, decision_reason: "",
        video_challenge: row.kind === "professional" ? { used: { turn: "left", digits: "472", evidenceId: "e4" } } : {},
      },
      account: { userId: row.user_id, publicUserId: row.public_user_id, displayName: row.display_name, username: row.username, avatarUrl: "",
        createdAt: daysAgo(400), emailConfirmed: true, phoneConfirmed: true, accountCountry: row.country_iso, deactivated: false },
      evidence: [
        { id: "e1", kind: "id_front", evidenceClass: "identity", mimeType: "image/jpeg", sizeBytes: 812000, createdAt: daysAgo(3), status: "active", canOpen: true, storagePath: "preview" },
        { id: "e2", kind: "selfie", evidenceClass: "identity", mimeType: "image/jpeg", sizeBytes: 402000, createdAt: daysAgo(3), status: "active", canOpen: true, storagePath: "preview" },
        ...(row.kind === "professional" ? [{ id: "e4", kind: "selfie_video", evidenceClass: "identity", mimeType: "video/mp4", sizeBytes: 840000, createdAt: daysAgo(3), status: "active", canOpen: true, storagePath: "preview" }, { id: "e3", kind: "appointment_letter", evidenceClass: "professional", mimeType: "application/pdf", sizeBytes: 1210000, createdAt: daysAgo(3), status: "active", canOpen: true, storagePath: "preview" }] : []),
      ],
      reviews: row.review_round > 1 ? [{ id: "r1", decision: "request_info", user_reason: "The document photo is blurred; add a clearer one.", internal_note: "", created_at: daysAgo(8) }] : [],
      pendingApproval: null,
      reusedCredential: null,
      otherApplications: [],
      credentials: [{ id: "c1", kind: "standard", status: "active", source: "user_application", assurance_level: "A2", granted_at: daysAgo(90), expires_at: null, status_reason: "" }],
      affiliations: [],
      invitations: [],
      directDecisions: [],
      appeals: [],
      history: [],
      restrictions: [],
    };
  },
  approvals: [
    { id: "a1", action: "approve_application", action_type: "explore_verification:approve_application", requestedByName: "Fatmata Sesay",
      request_note: "Confirmed on the NRA staff page.", created_at: daysAgo(1), subjectUserId: "u9", displayName: "Abdul Kamara", username: "abdul",
      publicUserId: "KTU-1AB2-3CD4", reference: "VER-Q1W2E3R4", kind: "professional", sector: "government",
      officialPosition: "Director of Customs", officialInstitution: "National Revenue Authority", canReview: true,
      payload: { sources: [{ method: "official_directory", detail: "Listed on nra.gov.sl/leadership" }] } },
  ],
  appeals: [
    { id: "ap1", status: "open", reason: "My badge was suspended but I still run this account myself.", createdAt: daysAgo(2), userId: "u5",
      displayName: "Sahr Lebbie", username: "sahr", publicUserId: "KTU-5SA5-LE88", credentialId: "c5", credentialKind: "standard",
      credentialStatus: "suspended", credentialStatusReason: "Reported as possibly impersonating another person.", originalDecider: "Musa Kargbo", canDecide: true },
  ],
  user: { account: { userId: "u5", displayName: "Sahr Lebbie", username: "sahr", publicUserId: "KTU-5SA5-LE88" }, credentials: [], affiliations: [], applications: [], history: [] },
  accounts: [
    { userId: "u20", publicUserId: "KTU-4F2A-91BC-7D10", displayName: "Kadiatu Fofanah", username: "kadiatu", avatarUrl: "", createdAt: daysAgo(720),
      deactivated: false, isMe: false, standardStatus: null, professionalStatus: null, pendingDirect: false, openApplication: null, restricted: false },
    { userId: "u21", publicUserId: "KTU-88AA-12CD-0E31", displayName: "Kadiatu Fofanah", username: "kadiatu_fans", avatarUrl: "", createdAt: daysAgo(30),
      deactivated: false, isMe: false, standardStatus: null, professionalStatus: null, pendingDirect: false, openApplication: null, restricted: true },
    { userId: "u22", publicUserId: "KTU-1C0D-77EE-AB12", displayName: "Kemoh Sesay", username: "kemoh", avatarUrl: "", createdAt: daysAgo(400),
      deactivated: false, isMe: false, standardStatus: "active", standardSource: "user_application", professionalStatus: null, pendingDirect: false, openApplication: null, restricted: false },
  ],
  directDecisions: [
    { id: "d1", userId: "u30", displayName: "Emmerson Bockarie", username: "emmerson", publicUserId: "KTU-0A0B-0C0D-0E0F", reasonCode: "public_figure",
      reasonText: "Award-winning musician.", evidence: { links: ["https://example.org/emmerson"] }, status: "granted", createdAt: daysAgo(5),
      decidedBy: "Musa Kargbo", secondReviewer: "Fatmata Sesay", credentialStatus: "active" },
    { id: "d2", userId: "u31", displayName: "Salone Daily", username: "salonedaily", publicUserId: "KTU-1111-2222-3333", reasonCode: "impersonation_protection",
      reasonText: "", evidence: { notes: "Three look-alike accounts reported this month." }, status: "granted", createdAt: daysAgo(12),
      decidedBy: "Fatmata Sesay", secondReviewer: "", credentialStatus: "active" },
  ],
  invitations: [
    { id: "i1", userId: "u40", displayName: "Aminata Kamara", username: "aminata", publicUserId: "KTU-2B3C-4D5E-6F70", kind: "professional",
      suggestedSector: "ngo", message: "Your community health work deserves recognition.", status: "active", expiresAt: daysAgo(-9), createdAt: daysAgo(5),
      createdBy: "Fatmata Sesay", sendCount: 1, lastSentAt: daysAgo(5), presentedAt: daysAgo(4), viewedAt: daysAgo(4), laterCount: 1,
      applicationReference: null, applicationStatus: null },
    { id: "i2", userId: "u41", displayName: "Ibrahim Conteh", username: "ibrahimc", publicUserId: "KTU-9A8B-7C6D-5E4F", kind: "standard",
      suggestedSector: null, message: "", status: "active", expiresAt: daysAgo(-2), createdAt: daysAgo(12), createdBy: "You",
      sendCount: 2, lastSentAt: daysAgo(3), presentedAt: null, viewedAt: null, laterCount: 0, applicationReference: null, applicationStatus: null },
    { id: "i3", userId: "u42", displayName: "Hawa Sesay", username: "hawa", publicUserId: "KTU-0F1E-2D3C-4B5A", kind: "standard",
      suggestedSector: null, message: "", status: "accepted", expiresAt: daysAgo(-4), createdAt: daysAgo(10), createdBy: "You",
      sendCount: 1, lastSentAt: daysAgo(10), presentedAt: daysAgo(9), viewedAt: daysAgo(9), laterCount: 0,
      applicationReference: "EV-2026-000412", applicationStatus: "under_review" },
    { id: "i4", userId: null, displayName: "Mariama Sesay", username: "", publicUserId: "", byEmail: true, externalName: "Mariama Sesay",
      email: "ma*****@example.org", emailSent: true, claimed: false, kind: "professional", suggestedSector: "ngo",
      message: "Your community health work deserves recognition.", status: "active", expiresAt: daysAgo(-12), createdAt: daysAgo(2),
      createdBy: "You", sendCount: 1, lastSentAt: daysAgo(2), presentedAt: null, viewedAt: null, laterCount: 0,
      applicationReference: null, applicationStatus: null },
  ],
  invitationAnalytics: {
    days: 90,
    funnel: { sent: 24, presented: 19, viewed: 17, later: 5, accepted: 11, declined: 3, expired: 4, cancelled: 1, open: 5, submitted: 9, approved: 6, rejected: 1 },
    byCategory: { standard: { sent: 14, accepted: 8, submitted: 7, approved: 5 }, ngo: { sent: 6, accepted: 2, submitted: 1, approved: 1 }, any: { sent: 4, accepted: 1, submitted: 1, approved: 0 } },
    batches: [
      { batchId: "b1", createdAt: daysAgo(5), kind: "professional", suggestedSector: "ngo", sent: 6, accepted: 2, approved: 1 },
      { batchId: "b2", createdAt: daysAgo(12), kind: "standard", suggestedSector: null, sent: 14, accepted: 8, approved: 5 },
    ],
  },
  reviewsDue: {
    counts: { legacy: 12, reverify: 1, renewal: 4, overdue: 2 },
    rows: [
      { credentialId: "r1", userId: "u50", displayName: "Mohamed Jalloh", username: "mjalloh", publicUserId: "KTU-7A7A-1B1B-2C2C", kind: "standard",
        sector: null, source: "legacy", assuranceLevel: "A1", reason: "legacy", dueAt: daysAgo(3), overdue: true, grantedAt: daysAgo(33),
        lastReviewedAt: daysAgo(33), statusReason: "Carried over from the earlier verified mark.", isMe: false, pendingRevocation: false },
      { credentialId: "r2", userId: "u51", displayName: "Fatu Koroma", username: "fatuk", publicUserId: "KTU-3D3D-4E4E-5F5F", kind: "standard",
        sector: null, source: "user_application", assuranceLevel: "A2", reason: "reverify", dueAt: daysAgo(-9), overdue: false, grantedAt: daysAgo(300),
        lastReviewedAt: daysAgo(300), statusReason: "", isMe: false, pendingRevocation: false },
      { credentialId: "r3", userId: "u52", displayName: "Dr. Musa Kamara", username: "drmusa", publicUserId: "KTU-6A6A-7B7B-8C8C", kind: "professional",
        sector: "government", source: "user_application", assuranceLevel: "A2", reason: "renewal", dueAt: daysAgo(-12), overdue: false, grantedAt: daysAgo(353),
        lastReviewedAt: daysAgo(353), expiresAt: daysAgo(-12), statusReason: "", isMe: false, pendingRevocation: false },
      { credentialId: "r4", userId: "u53", displayName: "Salone Sounds", username: "salonesounds", publicUserId: "KTU-9D9D-0E0E-1F1F", kind: "standard",
        sector: null, source: "legacy", assuranceLevel: "A1", reason: "legacy", dueAt: daysAgo(-20), overdue: false, grantedAt: daysAgo(10),
        lastReviewedAt: daysAgo(10), statusReason: "Carried over from the earlier verified mark.", isMe: false, pendingRevocation: false },
    ],
  },
  retention: { duePurge: 0, scheduled: 38, purged30Days: 14, lastPurgedAt: daysAgo(1), scheduleReady: true },
  officers: [{ userId: "preview-user", name: "You", isMe: true }, { userId: "o2", name: "Fatmata Sesay", isMe: false }],
  settings: { enabled: false, canEdit: true, positionWords: 3, positionChars: 20, institutionWords: 3, institutionChars: 18,
    professionalValidityMonths: 12, invitationValidityDays: [7, 14, 30, 60], invitationDefaultDays: 14, invitationBatchMax: 200, invitationCooldownDays: 30, identityEvidenceRetentionDays: 90,
    professionalEvidenceRetentionDays: 90, legacyReconfirmDays: 30, minimumAge: 18 },
};
