import supabase from "../../Backend/lib/supabaseClient";
import { photoPreviewCode, uploadSmallCopy } from "../../Backend/lib/smallImageCopy";
import { uploadPublicFile } from "../../Backend/lib/publicMediaStore.js";
import { withPreviewCode } from "../../Backend/lib/photoPreviewModel";
import { rememberLocalProfilePhoto } from "../../Backend/lib/localProfilePhotos";
import { prepareMedia } from "../../Backend/services/media/prepareMedia";

export const TRANSPORT_PUBLIC_MEDIA_BUCKET = "transport-public-media";
export const TRANSPORT_VERIFICATION_DOCUMENTS_BUCKET = "transport-verification-documents";

function safePathPart(value = "file") {
  return String(value)
    .normalize("NFKD")
    .replace(/[^a-z0-9._-]+/gi, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80) || "file";
}

export function getTransportUploadFile(value) {
  if (typeof File === "undefined") return null;
  if (value instanceof File) return value;
  return value?.file instanceof File ? value.file : null;
}

export function getTransportUploadName(value) {
  if (typeof value === "string") return value;
  return value?.fileName || value?.name || getTransportUploadFile(value)?.name || "";
}

export function getTransportUploadUrl(value) {
  if (!value || typeof value === "string") return "";
  return value.publicUrl || value.fileUrl || value.url || "";
}

// `keepAs` (profile pictures and covers): the picture just uploaded is shown
// from the phone, not downloaded.
export async function uploadTransportPublicImage({ file: picked, ownerUserId, scope = "fleet", label = "image", keepAs = "" }) {
  if (!picked || !ownerUserId) return "";
  if (!String(picked.type || "").startsWith("image/")) {
    throw new Error(`${label} must be an image file.`);
  }
  // Resized for UrRide and without its location: these photos are public.
  const file = await prepareMedia(picked, "transport");

  const path = withPreviewCode([
    safePathPart(ownerUserId),
    safePathPart(scope),
    `${Date.now()}-${safePathPart(label)}-${safePathPart(file.name)}`,
  ].join("/"), await photoPreviewCode(file));
  let publicUrl = "";
  try {
    publicUrl = await uploadPublicFile(TRANSPORT_PUBLIC_MEDIA_BUCKET, path, file, {
      cacheControl: "31536000",
      contentType: file.type,
      upsert: false,
    });
  } catch (error) {
    throw new Error(error?.message || `Unable to upload ${label}.`);
  }
  uploadSmallCopy(TRANSPORT_PUBLIC_MEDIA_BUCKET, path, file, publicUrl);

  if (keepAs) rememberLocalProfilePhoto(keepAs, publicUrl, file);
  return publicUrl || "";
}

export async function uploadTransportVerificationDocument({ file: picked, ownerUserId, scope = "registration", label = "document" }) {
  if (!picked || !ownerUserId) return null;
  // Photos of documents are kept sharp enough to read (PDFs pass untouched).
  const file = await prepareMedia(picked, "document");

  const path = [
    safePathPart(ownerUserId),
    safePathPart(scope),
    `${Date.now()}-${safePathPart(label)}-${safePathPart(file.name)}`,
  ].join("/");
  const { error } = await supabase.storage.from(TRANSPORT_VERIFICATION_DOCUMENTS_BUCKET).upload(path, file, {
    cacheControl: "31536000",
    contentType: file.type || "application/octet-stream",
    upsert: false,
  });
  if (error) throw new Error(error.message || `Unable to upload ${label}.`);

  return {
    fileName: file.name || label,
    bucket: TRANSPORT_VERIFICATION_DOCUMENTS_BUCKET,
    path,
    contentType: file.type || "application/octet-stream",
    visibility: "admin",
  };
}

export function toStoredTransportUpload(value, publicUrl = "") {
  const fileName = getTransportUploadName(value);
  const fileUrl = publicUrl || getTransportUploadUrl(value);
  if (!fileName && !fileUrl) return "";
  return fileUrl ? { fileName, fileUrl, visibility: "passenger" } : fileName;
}
