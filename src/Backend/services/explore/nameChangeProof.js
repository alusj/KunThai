import supabase from "../../lib/supabaseClient";
import { holdEarlyUploads, startEarlyUpload, uploadOnce } from "../media/earlyUpload";
import { prepareMedia } from "../media/prepareMedia";
import { evidenceExtension } from "./exploreVerificationModel";
import { checkEvidenceFile } from "./exploreVerificationService";
import { uploadPrivateFile } from "./verificationUpload";

// Proof with a name change (optional): photos or PDFs in the private
// verification folder, <user id>/name-change/. Only officers can open them,
// and the server deletes them 30 days after the answer
// (migration 20270110093700_explore_name_change_proof.sql).
const BUCKET = "explore-verification-evidence";
const KEY = "name-proof";

export const NAME_PROOF_MAX = 2;
export const NAME_PROOF_ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf";

// "", "type" or "size".
export const nameProofProblem = (file) => checkEvidenceFile(file, { prepared: false });

async function sendNameProofFile(picked) {
  const file = await prepareMedia(picked, "document");
  const problem = checkEvidenceFile(file);
  if (problem) throw Object.assign(new Error(`proof_${problem}`), { code: problem === "size" ? "MEDIA_TOO_LARGE" : `proof_${problem}` });
  const { data } = await supabase.auth.getSession();
  const userId = data?.session?.user?.id;
  if (!userId) throw new Error("Sign in first.");
  const path = `${userId}/name-change/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${evidenceExtension(file)}`;
  await uploadPrivateFile(BUCKET, path, file);
  return { bucket: BUCKET, path };
}

// Goes up as soon as it is picked, while the reason is still being typed.
export function startNameProof(file) {
  return startEarlyUpload(file, KEY, () => sendNameProofFile(file));
}

// The form closes before the profile is saved and the files are sent.
export const holdNameProof = holdEarlyUploads;

// Resolves with how many files the request now has.
export async function sendNameChangeProof(files) {
  const places = await Promise.all(files.map((file) => uploadOnce(file, KEY, () => sendNameProofFile(file))));
  const paths = places.map((place) => place.path);
  const { data, error } = await supabase.rpc("explore_name_change_proof", { p_paths: paths });
  if (error) {
    await supabase.storage.from(BUCKET).remove(paths).catch(() => null);
    throw error;
  }
  return Number(data || 0);
}
