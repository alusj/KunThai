import supabase from "../../lib/supabaseClient";
import { prepareMedia } from "../media/prepareMedia";
import { invalidateIdentities } from "./verifiedIdentityService";
import { writeCachedMyVerification } from "./myVerificationCache";
import { EVIDENCE_MAX_BYTES, EVIDENCE_MIME_TYPES, evidenceExtension } from "./exploreVerificationModel";

// Account verification for Explore: thin wrappers over the database
// functions (every rule is enforced there) plus private evidence uploads to
// explore-verification-evidence/<user id>/<application id>/<file>.

const BUCKET = "explore-verification-evidence";

function raise(error, fallback = "Something went wrong. Try again.") {
  const message = String(error?.message || "").trim();
  throw new Error(message || fallback);
}

async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) raise(error);
  return data;
}

async function currentUserId() {
  const { data } = await supabase.auth.getUser();
  const id = data?.user?.id;
  if (!id) throw new Error("Sign in to manage verification.");
  return id;
}

async function refreshOwnBadge() {
  const id = await currentUserId().catch(() => "");
  if (id) invalidateIdentities([id]);
}

export async function fetchMyVerification() {
  const overview = await rpc("explore_verification_my_overview");
  writeCachedMyVerification(overview);
  return overview;
}

// Someone with 5,000 followers gets their invitation when they open their profile
// (migration 20261223090000). Not there yet, or offline: nothing to show.
export async function checkVerificationInvitation() {
  const { data } = await supabase.rpc("explore_verification_check_invitation");
  return Boolean(data);
}

export async function saveVerificationDraft({ applicationId = null, kind, sector = null, fields = {} }) {
  return rpc("explore_verification_save_draft", {
    p_application_id: applicationId,
    p_kind: kind,
    p_sector: sector,
    p_fields: fields,
  });
}

async function sha256Hex(file) {
  try {
    const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    return "";
  }
}

export function checkEvidenceFile(file, { prepared = true } = {}) {
  if (!file) return "missing";
  const type = String(file.type || "").toLowerCase();
  if (!EVIDENCE_MIME_TYPES.includes(type)) return "type";
  // Photos are shrunk before upload, so a heavy original is fine when picked.
  const limit = !prepared && type.startsWith("image/") ? 50 * 1024 * 1024 : EVIDENCE_MAX_BYTES;
  if (file.size > limit) return "size";
  return "";
}

export async function uploadVerificationEvidence(applicationId, kind, picked) {
  const pickedProblem = checkEvidenceFile(picked, { prepared: false });
  if (pickedProblem) throw Object.assign(new Error(pickedProblem), { code: `evidence_${pickedProblem}` });
  // Photos are resized and their location data removed; PDFs pass untouched.
  const file = await prepareMedia(picked, "document");
  const problem = checkEvidenceFile(file);
  if (problem) throw Object.assign(new Error(problem), { code: `evidence_${problem}` });

  const userId = await currentUserId();
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const path = `${userId}/${applicationId}/${kind}-${stamp}.${evidenceExtension(file)}`;

  const upload = await supabase.storage.from(BUCKET).upload(path, file, {
    cacheControl: "60",
    contentType: file.type,
    upsert: false,
  });
  if (upload.error) raise(upload.error);

  try {
    return await rpc("explore_verification_register_evidence", {
      p_application_id: applicationId,
      p_kind: kind,
      p_storage_path: path,
      p_mime_type: file.type,
      p_size_bytes: file.size,
      p_sha256: await sha256Hex(file),
    });
  } catch (error) {
    await supabase.storage.from(BUCKET).remove([path]).catch(() => null);
    throw error;
  }
}

export async function removeVerificationEvidence(evidence) {
  const application = await rpc("explore_verification_remove_evidence", { p_evidence_id: evidence.id });
  if (evidence.storagePath) {
    await supabase.storage.from(BUCKET).remove([evidence.storagePath]).catch(() => null);
  }
  return application;
}

export async function evidencePreviewUrl(storagePath) {
  if (!storagePath) return "";
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(storagePath, 300);
  return error ? "" : data?.signedUrl || "";
}

export async function submitVerification(applicationId, publicConsent = false) {
  return rpc("explore_verification_submit", { p_application_id: applicationId, p_public_consent: publicConsent });
}

export async function withdrawVerification(applicationId) {
  return rpc("explore_verification_withdraw", { p_application_id: applicationId });
}

export async function respondToDisplayCorrection(applicationId, accept) {
  return rpc("explore_verification_respond_correction", { p_application_id: applicationId, p_accept: accept });
}

export async function setPrimaryAffiliation(affiliationId) {
  const overview = await rpc("explore_verification_set_primary_affiliation", { p_affiliation_id: affiliationId });
  await refreshOwnBadge();
  return overview;
}

export async function setProfessionalVisibility(affiliationId, show) {
  const overview = await rpc("explore_verification_set_professional_visibility", { p_affiliation_id: affiliationId, p_show: show });
  await refreshOwnBadge();
  return overview;
}

export async function removeVerificationCredential(credentialId) {
  const overview = await rpc("explore_verification_remove_credential", { p_credential_id: credentialId });
  await refreshOwnBadge();
  return overview;
}

// response: accept | decline | later | presented | viewed
export async function respondToVerificationInvitation(invitationId, response) {
  return rpc("explore_verification_respond_invitation", { p_invitation_id: invitationId, p_response: response });
}

export async function openVerificationAppeal({ applicationId = null, credentialId = null, reason }) {
  return rpc("explore_verification_open_appeal", {
    p_application_id: applicationId,
    p_credential_id: credentialId,
    p_reason: reason,
  });
}
