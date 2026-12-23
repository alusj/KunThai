// Account verification (Explore): the rules the screens show before the
// database checks them again. Pure functions, no React, no network.

export const EVIDENCE_MAX_BYTES = 10 * 1024 * 1024;
export const EVIDENCE_MIME_TYPES = Object.freeze([
  "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf",
]);
// The selfie video is recorded in the app, never picked.
export const VIDEO_MIME_TYPES = Object.freeze(["video/mp4", "video/webm"]);
export const VIDEO_SECONDS = 7;

export const OPEN_STATUSES = Object.freeze(["draft", "submitted", "under_review", "info_requested", "resubmitted"]);
export const EDITABLE_STATUSES = Object.freeze(["draft", "info_requested"]);

export const ID_DOCUMENT_TYPES = Object.freeze([
  ["national_id", "idNationalId"],
  ["passport", "idPassport"],
  ["drivers_licence", "idDriversLicence"],
  ["voter_card", "idVoterCard"],
  ["residence_permit", "idResidencePermit"],
]);

export const SECTORS = Object.freeze(["government", "private", "business", "ngo"]);

// Evidence each sector suggests (all optional individually; at least one is
// required, and the officer may ask for more).
export const SECTOR_EVIDENCE = Object.freeze({
  government: ["staff_id", "appointment_letter", "employment_confirmation", "other"],
  private: ["staff_id", "employment_confirmation", "professional_licence", "other"],
  business: ["business_registration", "ownership_proof", "director_appointment", "other"],
  ngo: ["staff_id", "appointment_letter", "employment_confirmation", "ngo_registration", "other"],
});

export const EVIDENCE_LABEL_KEYS = Object.freeze({
  id_front: "idFront",
  id_back: "idBack",
  selfie: "selfie",
  selfie_video: "selfieVideo",
  staff_id: "evStaffId",
  appointment_letter: "evAppointmentLetter",
  employment_confirmation: "evEmploymentConfirmation",
  business_registration: "evBusinessRegistration",
  ownership_proof: "evOwnershipProof",
  director_appointment: "evDirectorAppointment",
  ngo_registration: "evNgoRegistration",
  professional_licence: "evProfessionalLicence",
  other: "evOther",
});

const STATUS_KEYS = {
  draft: "statusDraft",
  submitted: "statusSubmitted",
  under_review: "statusUnderReview",
  info_requested: "statusInfoRequested",
  resubmitted: "statusResubmitted",
  approved: "statusApproved",
  rejected: "statusRejected",
  withdrawn: "statusWithdrawn",
};

const CREDENTIAL_KEYS = {
  active: "badgeActive",
  suspended: "badgeSuspended",
  expired: "badgeExpired",
  revoked: "badgeRevoked",
  removed: "badgeRemoved",
};

export function applicationStatusKey(status) {
  return `verificationApply.${STATUS_KEYS[status] || "statusDraft"}`;
}

export function credentialStatusKey(status) {
  return `verificationApply.${CREDENTIAL_KEYS[status] || "badgeActive"}`;
}

export function sectorKey(sector) {
  const map = { government: "sectorGovernment", private: "sectorPrivate", business: "sectorBusiness", ngo: "sectorNgo" };
  return map[sector] ? `verificationApply.${map[sector]}` : "";
}

export function evidenceExtension(file) {
  const name = String(file?.name || "");
  const fromName = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
  if (["jpg", "jpeg", "png", "webp", "heic", "heif", "pdf"].includes(fromName)) return fromName === "jpeg" ? "jpg" : fromName;
  const byType = {
    "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
    "image/heic": "heic", "image/heif": "heif", "application/pdf": "pdf",
    "video/mp4": "mp4", "video/webm": "webm",
  };
  return byType[String(file?.type || "").toLowerCase()] || "bin";
}

export function wordCount(text) {
  const trimmed = String(text || "").trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

export function displayCounter(text, maxWords, maxChars) {
  const trimmed = String(text || "").trim();
  const words = wordCount(trimmed);
  const chars = [...trimmed].length;
  return { words, chars, maxWords, maxChars, over: words > maxWords || chars > maxChars, empty: !trimmed };
}

export const DEFAULT_LIMITS = Object.freeze({ positionWords: 3, positionChars: 20, institutionWords: 3, institutionChars: 18, minimumAge: 18 });

export function limitsFrom(settings = {}) {
  return {
    positionWords: Number(settings.positionWords) || DEFAULT_LIMITS.positionWords,
    positionChars: Number(settings.positionChars) || DEFAULT_LIMITS.positionChars,
    institutionWords: Number(settings.institutionWords) || DEFAULT_LIMITS.institutionWords,
    institutionChars: Number(settings.institutionChars) || DEFAULT_LIMITS.institutionChars,
    minimumAge: Number(settings.minimumAge) || DEFAULT_LIMITS.minimumAge,
  };
}

// The selfie video for this application: "required" for professional, and for
// anyone an officer asked; else "none". The database decides again
// (explore_verification_video_rule); one without the video says nothing about
// it in its settings, and then it is never asked for.
export function videoRule(application, settings = {}) {
  if (!application || settings?.videoForProfessional === undefined) return "none";
  if ((application.info_request?.items || []).includes("selfie_video")) return "required";
  if (application.kind !== "professional") return "none";
  return settings.videoForProfessional ? "required" : "optional";
}

// A video that counts: when an officer asked for a new one, newer than that.
export function hasUsableVideo(application) {
  const asked = application?.status === "info_requested" && (application.info_request?.items || []).includes("selfie_video");
  const since = asked ? Date.parse(application.info_requested_at) || 0 : 0;
  return (application?.evidence || []).some((item) => item.kind === "selfie_video" && (!since || Date.parse(item.createdAt) > since));
}

export function isAdult(dateOfBirth, minimumAge = 18, today = new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateOfBirth || ""))) return false;
  const [year, month, day] = dateOfBirth.split("-").map(Number);
  const cutoff = new Date(Date.UTC(today.getUTCFullYear() - minimumAge, today.getUTCMonth(), today.getUTCDate()));
  return Date.UTC(year, month - 1, day) <= cutoff.getTime();
}

// The standard credential a professional application may reuse: an active
// one confirmed with an identity document (A2/A3), never an A1 direct grant.
export function reusableIdentityCredential(credentials = []) {
  return credentials.find((credential) => credential.kind === "standard" && credential.status === "active"
    && ["A2", "A3"].includes(credential.assurance_level)) || null;
}

export function openApplication(applications = [], kind) {
  return applications.find((application) => application.kind === kind && OPEN_STATUSES.includes(application.status)) || null;
}

// What still stops a submission, as translation keys (empty = ready).
export function missingForSubmit(application, { limits = DEFAULT_LIMITS, reuseIdentity = false, consent = false, video = "none" } = {}) {
  if (!application) return ["actionFailed"];
  const missing = [];
  const evidence = application.evidence || [];
  const has = (kind) => evidence.some((item) => item.kind === kind);
  const needsIdentity = application.kind === "standard" || !reuseIdentity;
  if (needsIdentity) {
    if (!String(application.legal_name || "").trim()) missing.push("legalName");
    if (!application.date_of_birth) missing.push("dateOfBirth");
    else if (!isAdult(application.date_of_birth, limits.minimumAge)) missing.push("ageNote");
    if (!application.country_iso) missing.push("country");
    if (!application.id_document_type) missing.push("idType");
    if (!has("id_front")) missing.push("idFront");
    if (!has("selfie")) missing.push("selfie");
  }
  if (video === "required" && !hasUsableVideo(application)) missing.push("selfieVideo");
  if (application.kind === "professional") {
    if (!application.sector) missing.push("sector");
    if (!String(application.profession || "").trim()) missing.push("profession");
    if (!String(application.official_position || "").trim()) missing.push("officialPosition");
    if (!String(application.official_institution || "").trim()) missing.push("officialInstitution");
    const position = displayCounter(application.display_position, limits.positionWords, limits.positionChars);
    const institution = displayCounter(application.display_institution, limits.institutionWords, limits.institutionChars);
    if (position.empty || position.over) missing.push("displayPosition");
    if (institution.empty || institution.over) missing.push("displayInstitution");
    if (!evidence.some((item) => item.evidenceClass === "professional")) missing.push("evidenceHint");
    if (!consent && !application.public_display_consent_at) missing.push("consent");
  }
  return missing;
}

// What the header of one's own profile shows, most pressing first: an
// invitation to answer, an application on its way, else the badge they hold
// (the way back to manage it). null: nothing, not even an empty space.
// `away`: ids of invitations they put away with Cancel.
export function profileVerificationEntry(overview, now = Date.now(), away = []) {
  if (!overview) return null;
  const invitations = (overview.invitations || []).filter((item) => item.status === "active" && Date.parse(item.expiresAt) > now)
    .sort((a, b) => (a.kind === "standard" ? 0 : 1) - (b.kind === "standard" ? 0 : 1));
  const invited = (item, put) => ({
    type: "invitation", invitationId: item.id, away: put,
    category: item.kind === "professional" ? item.suggestedSector || "business" : "standard",
  });
  const invitation = invitations.find((item) => !away.includes(item.id));
  if (invitation) return invited(invitation, false);
  const application = (overview.applications || []).find((item) => OPEN_STATUSES.includes(item.status));
  if (application) return { type: "application", status: application.status, category: application.sector || "standard" };
  if (invitations[0]) return invited(invitations[0], true);
  const credentials = (overview.credentials || []).filter((item) => ["active", "suspended", "revoked", "expired"].includes(item.status));
  const credential = credentials.find((item) => item.kind === "professional" && item.status === "active")
    || credentials.find((item) => item.status === "active") || credentials[0];
  if (credential) return { type: "badge", category: credential.kind === "professional" ? credential.sector || "business" : "standard" };
  return (overview.applications || []).length ? { type: "badge", category: "standard" } : null;
}
