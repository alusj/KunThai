// UrMall "Request a product": a buyer asks nearby shops for a product UrMall
// doesn't have (or has out of stock); shops answer "I have it" or "I don't
// have it". Tables and rules:
// supabase/migrations/20261221090000_urmall_product_requests.sql
import supabase from "../../lib/supabaseClient";
import { getActiveCountryProfile } from "../../../data/globalCountryProfiles";
import { t } from "../../../i18n/index.js";
import { isNetworkError } from "../friendlyErrorService";
import { uploadPeopleMarketPhoto } from "./peopleMarketService";
import { PRODUCT_REQUESTS_CHANGED_EVENT } from "./productRequestNotice.js";
import { PRODUCT_REQUEST_RULES, productRequestErrorKey } from "./productRequestRules.js";

export { PRODUCT_REQUESTS_CHANGED_EVENT };

function emit(name, detail = {}) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(name, { detail }));
}

// A refusal from the database, in the reader's language. A lost connection
// stays as it is, so the app's own offline notice handles it.
function friendly(error, fallbackKey = "errorGeneric") {
  if (isNetworkError(error)) return error;
  const key = productRequestErrorKey(error) || fallbackKey;
  const next = new Error(t(`productRequests.${key}`));
  next.code = error?.code;
  next.reason = key;
  next.cause = error;
  return next;
}

// The photo goes to the buyer's own folder of the public UrMall media bucket
// (the database only accepts a photo from there).
export async function uploadProductRequestPhoto(file) {
  return uploadPeopleMarketPhoto(file, PRODUCT_REQUEST_RULES.photoFolder);
}

// -> { id, sent, nearby, expiresAt }
export async function createProductRequest(draft = {}) {
  let photoUrl = draft.photoUrl || "";
  if (!photoUrl && draft.photoFile) photoUrl = await uploadProductRequestPhoto(draft.photoFile);
  const location = draft.location || null;
  const { data, error } = await supabase.rpc("urmall_product_request_create", {
    p_name: String(draft.name || "").trim(),
    p_category: String(draft.category || "").trim(),
    p_phone: String(draft.phone || "").trim(),
    p_photo_url: photoUrl || null,
    p_latitude: Number.isFinite(Number(location?.latitude)) ? Number(location.latitude) : null,
    p_longitude: Number.isFinite(Number(location?.longitude)) ? Number(location.longitude) : null,
    p_area: [location?.community, location?.city].filter(Boolean).join(", ").slice(0, 120),
    p_country: String(getActiveCountryProfile()?.iso2 || "").toUpperCase().slice(0, 3),
    p_product: draft.productId || null,
  });
  if (error) throw friendly(error);
  emit(PRODUCT_REQUESTS_CHANGED_EVENT, { id: data?.id });
  return {
    id: data?.id || "",
    sent: Number(data?.sent || 0),
    nearby: Number(data?.nearby || 0),
    expiresAt: data?.expiresAt || null,
  };
}

export async function fetchMyProductRequests() {
  const { data, error } = await supabase.rpc("urmall_product_requests_mine");
  if (error) throw friendly(error, "errorLoad");
  return Array.isArray(data) ? data : [];
}

export async function closeProductRequest(requestId) {
  const { error } = await supabase.rpc("urmall_product_request_close", { p_request: requestId });
  if (error) throw friendly(error);
  emit(PRODUCT_REQUESTS_CHANGED_EVENT, { id: requestId });
}

// A shop's open requests: unanswered first, then the ones it has (with the
// buyer's phone, which the database only gives after "I have it").
export async function fetchBusinessProductRequests(businessId) {
  if (!businessId) return [];
  const { data, error } = await supabase.rpc("urmall_product_requests_for_business", { p_business: businessId });
  if (error) throw friendly(error, "errorLoad");
  return Array.isArray(data) ? data : [];
}

// answer: "have" | "dont_have" -> { answer, phone }
export async function answerProductRequest(requestId, businessId, answer) {
  const { data, error } = await supabase.rpc("urmall_product_request_answer", {
    p_request: requestId,
    p_business: businessId,
    p_answer: answer,
  });
  if (error) throw friendly(error);
  emit(PRODUCT_REQUESTS_CHANGED_EVENT, { id: requestId, businessId, answer });
  return { answer: data?.answer || answer, phone: data?.phone || "" };
}

// Takes a request this shop answered "I have it" off its list, on every phone
// of the shop. The buyer keeps seeing that the shop has it, unless
// `unavailable`: then the shop leaves the buyer's list too.
export async function removeProductRequest(requestId, businessId, { unavailable = false } = {}) {
  const { error } = await supabase.rpc("urmall_product_request_remove", {
    p_request: requestId,
    p_business: businessId,
    p_unavailable: unavailable,
  });
  if (error) throw friendly(error);
  emit(PRODUCT_REQUESTS_CHANGED_EVENT, { id: requestId, businessId, answer: "removed" });
}
