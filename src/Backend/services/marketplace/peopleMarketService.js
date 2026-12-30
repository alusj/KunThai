// UrMall "From people" (personal listings) and "Services" (service providers).
// Tables and rules: supabase/migrations/20261208235300_urmall_people_and_services.sql
import supabase from "../../lib/supabaseClient";
import { photoPreviewCode, uploadSmallCopy } from "../../lib/smallImageCopy";
import { withPreviewCode } from "../../lib/photoPreviewModel";
import { removePublicFiles, uploadPublicFile } from "../../lib/publicMediaStore.js";
import { parsePublicMediaUrl } from "../../lib/publicMediaUrl.js";
import { getActiveCountryProfile, getCountryFromInternationalPhone } from "../../../data/globalCountryProfiles";
import { getOnboardingProfile } from "../onboardingService";
import { t } from "../../../i18n/index.js";
import { isMissingTable } from "../explore/errors";
import { isNetworkError } from "../friendlyErrorService";
import { optimizeImageFile } from "./imageOptimization";
import { startEarlyUpload, uploadOnce } from "../media/earlyUpload";
import { serviceSkills } from "./otherSkills.js";
import { LIVE_LISTING_STATUSES, OTHER_SKILL_KEY, PEOPLE_MAX_SERVICE_TRADES, PEOPLE_RULES, normalizeServiceSummary, peopleErrorKey } from "./peopleMarketRules.js";

const MEDIA_BUCKET = "marketplace-business-media";
const LISTING_COLUMNS = "id,seller_id,title,description,category,condition,price,currency,negotiable,image_urls,location_label,latitude,longitude,country_iso,status,published_at,expires_at,check_sent_at,expired_at,sold_at,sold_on_kunthai,removed_reason,purge_after,views,created_at,updated_at";

export const PEOPLE_LISTINGS_CHANGED_EVENT = "urmall-people-listings-changed";
export const SERVICE_PROFILE_CHANGED_EVENT = "urmall-service-profile-changed";
export const SERVICE_JOBS_CHANGED_EVENT = "urmall-service-jobs-changed";
// Fired after an admin decision so the menu badge and dashboard recount.
export const PEOPLE_ADMIN_CHANGED_EVENT = "urmall-people-admin-changed";

// A refusal from the database, in the reader's language.
// A lost connection stays as it is, so the app's own offline notice handles it;
// `reason` names the rule that refused, for screens that word a toast for it.
function friendly(error, fallbackKey = "generic") {
  if (isNetworkError(error)) return error;
  const key = peopleErrorKey(error) || fallbackKey;
  const next = new Error(t(`urmallPeople.errors.${key}`));
  next.code = error?.code;
  next.reason = key;
  next.cause = error;
  return next;
}

function emit(name, detail = {}) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(name, { detail }));
}

async function currentUserId() {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data?.user?.id) throw new Error(t("urmallPeople.errors.signIn"));
  return data.user.id;
}

function countryIso() {
  return String(getActiveCountryProfile()?.iso2 || "").toUpperCase();
}

export function activeCurrencyCode() {
  return getActiveCountryProfile()?.currency?.code || "";
}

// ---------------------------------------------------------------------------
// Photos (owner folder of the public UrMall media bucket)
// ---------------------------------------------------------------------------
export async function uploadPeopleMarketPhoto(file, folder = "people") {
  if (!file) return "";
  // Usually already sent, from when it was picked (peoplePhotoUploads).
  return uploadOnce(file, `people:${folder}`, () => sendPeopleMarketPhoto(file, folder));
}

// The entries for useEarlyUploads of a form's photos ([{ file }]).
export const peoplePhotoUploads = (photos = [], folder = "people") =>
  photos.map((photo) => [photo?.file, (file) => startEarlyUpload(file, `people:${folder}`, () => sendPeopleMarketPhoto(file, folder))]);

async function sendPeopleMarketPhoto(file, folder) {
  const userId = await currentUserId();
  const optimized = await optimizeImageFile(file, folder === "services" ? "post" : "product");
  const extension = (optimized.name?.split(".").pop() || "jpg").replace(/[^a-z0-9]/gi, "").slice(0, 5) || "jpg";
  const path = withPreviewCode(`${userId}/${folder}/${Date.now()}-${crypto.randomUUID()}.${extension}`, await photoPreviewCode(optimized));
  let publicUrl;
  try {
    publicUrl = await uploadPublicFile(MEDIA_BUCKET, path, optimized, {
      cacheControl: "31536000",
      contentType: optimized.type || undefined,
      upsert: false,
    });
  } catch {
    throw new Error(t("urmallPeople.errors.photoUpload"));
  }
  uploadSmallCopy(MEDIA_BUCKET, path, optimized, publicUrl);
  return publicUrl;
}

// Only the caller's own files in this bucket (Supabase or R2 address).
function ownMediaUrl(url, userId) {
  const parsed = parsePublicMediaUrl(url);
  return parsed && parsed.bucket === MEDIA_BUCKET && parsed.path.startsWith(`${userId}/`) ? url : "";
}

export async function removePeopleMarketPhotos(urls = []) {
  if (!urls.length) return;
  try {
    const userId = await currentUserId();
    const own = urls.map((url) => ownMediaUrl(url, userId)).filter(Boolean);
    if (!own.length) return;
    await removePublicFiles(own, { withSmallCopies: true });
  } catch {
    // Leftover files are cleared by the next cleanup pass.
  }
}

// Photos of listings the hourly job deleted: removed from the owner's folder.
export async function clearPeopleMediaQueue() {
  try {
    const { data, error } = await supabase.from("marketplace_media_cleanup_queue").select("id,url").limit(60);
    if (error || !data?.length) return;
    await removePeopleMarketPhotos(data.map((row) => row.url));
    await supabase.from("marketplace_media_cleanup_queue").delete().in("id", data.map((row) => row.id));
  } catch {
    // Tried again next time.
  }
}

// ---------------------------------------------------------------------------
// Sellers' public names (Explore profiles)
// ---------------------------------------------------------------------------
async function fetchPeople(userIds = []) {
  const ids = Array.from(new Set(userIds.filter(Boolean)));
  if (!ids.length) return new Map();
  const { data } = await supabase
    .from("explore_profiles")
    .select("user_id,display_name,username,avatar_url")
    .in("user_id", ids);
  return new Map((data || []).map((row) => [row.user_id, row]));
}

function personFrom(row = {}, fallbackId = "") {
  return {
    id: row.user_id || fallbackId,
    name: row.display_name || row.username || t("urmallPeople.card.member"),
    username: row.username || "",
    avatarUrl: row.avatar_url || "",
  };
}

export function mapPersonalListing(row = {}, person = null) {
  const images = Array.isArray(row.image_urls) ? row.image_urls.filter(Boolean) : [];
  return {
    id: row.id,
    kind: "people",
    sellerId: row.seller_id,
    seller: person || personFrom({}, row.seller_id),
    title: row.title || "",
    description: row.description || "",
    category: row.category || "other",
    condition: row.condition || "used",
    price: Number(row.price || 0),
    currency: row.currency || "",
    negotiable: Boolean(row.negotiable),
    imageUrls: images,
    imageUrl: images[0] || "",
    locationLabel: row.location_label || "",
    latitude: row.latitude,
    longitude: row.longitude,
    countryIso: row.country_iso || "",
    status: row.status,
    publishedAt: row.published_at,
    expiresAt: row.expires_at,
    checkSentAt: row.check_sent_at,
    expiredAt: row.expired_at,
    soldAt: row.sold_at,
    soldOnKunThai: row.sold_on_kunthai,
    removedReason: row.removed_reason || "",
    purgeAfter: row.purge_after,
    views: Number(row.views || 0),
    // snake_case copies for the shared stage helper
    expires_at: row.expires_at,
    check_sent_at: row.check_sent_at,
    purge_after: row.purge_after,
  };
}

// ---------------------------------------------------------------------------
// Personal listings — buyers
// ---------------------------------------------------------------------------
export async function fetchPeopleListings({ search = "", category = "", limit = 60 } = {}) {
  let query = supabase
    .from("marketplace_personal_listings")
    .select(LISTING_COLUMNS)
    .in("status", LIVE_LISTING_STATUSES)
    .order("published_at", { ascending: false })
    .limit(limit);
  const iso = countryIso();
  if (iso) query = query.eq("country_iso", iso);
  if (category && category !== "all") query = query.eq("category", category);
  const term = String(search || "").trim().replace(/[%_,()]/g, " ").trim();
  if (term) query = query.or(`title.ilike.%${term}%,description.ilike.%${term}%`);
  const { data, error } = await query;
  if (error) {
    if (isMissingTable(error)) return [];
    throw friendly(error, "load");
  }
  const people = await fetchPeople((data || []).map((row) => row.seller_id));
  return (data || []).map((row) => mapPersonalListing(row, people.has(row.seller_id) ? personFrom(people.get(row.seller_id)) : null));
}

export async function countPeopleListings() {
  let query = supabase
    .from("marketplace_personal_listings")
    .select("id", { count: "exact", head: true })
    .in("status", LIVE_LISTING_STATUSES);
  const iso = countryIso();
  if (iso) query = query.eq("country_iso", iso);
  const { count, error } = await query;
  return error ? 0 : Number(count || 0);
}

export async function fetchPeopleListing(listingId) {
  const { data, error } = await supabase
    .from("marketplace_personal_listings")
    .select(LISTING_COLUMNS)
    .eq("id", listingId)
    .maybeSingle();
  if (error) throw friendly(error, "load");
  if (!data) return null;
  const people = await fetchPeople([data.seller_id]);
  return mapPersonalListing(data, people.has(data.seller_id) ? personFrom(people.get(data.seller_id)) : null);
}

export async function fetchSellerPeopleListings(sellerId, { excludeId = "" } = {}) {
  if (!sellerId) return [];
  const { data, error } = await supabase
    .from("marketplace_personal_listings")
    .select(LISTING_COLUMNS)
    .eq("seller_id", sellerId)
    .in("status", LIVE_LISTING_STATUSES)
    .order("published_at", { ascending: false })
    .limit(12);
  if (error) return [];
  return (data || []).filter((row) => row.id !== excludeId).map((row) => mapPersonalListing(row));
}

export function recordPeopleListingView(listingId) {
  if (!listingId) return;
  supabase.rpc("urmall_people_listing_view", { p_listing: listingId }).then(() => {}, () => {});
}

export async function reportPeopleListing(listingId, reason, details = "") {
  const userId = await currentUserId();
  const { error } = await supabase.from("marketplace_personal_listing_reports").insert({
    listing_id: listingId,
    reporter_id: userId,
    reason,
    details: String(details || "").slice(0, 500),
  });
  if (error && error.code !== "23505") throw friendly(error, "report");
}

// ---------------------------------------------------------------------------
// Personal listings — the seller
// ---------------------------------------------------------------------------
export async function fetchMyPeopleListings() {
  const userId = await currentUserId();
  const { data, error } = await supabase
    .from("marketplace_personal_listings")
    .select(LISTING_COLUMNS)
    .eq("seller_id", userId)
    .order("updated_at", { ascending: false })
    .limit(100);
  if (error) {
    if (isMissingTable(error)) return [];
    throw friendly(error, "load");
  }
  return (data || []).map((row) => mapPersonalListing(row));
}

// The signed-in person's id from the local session (no network), or "".
export async function sessionUserId() {
  try {
    const { data } = await supabase.auth.getSession();
    return data?.session?.user?.id || "";
  } catch {
    return "";
  }
}

// Where my own Service profile stands, for the "Offer a service" buttons:
// { status, verified } (verified: at least one certified service), or null
// when I have none.
export async function fetchMyServiceStatus() {
  const userId = await sessionUserId();
  if (!userId) return null;
  const { data, error } = await supabase
    .from("service_profiles")
    .select("status,certified_categories")
    .eq("user_id", userId)
    .maybeSingle();
  if (error || !data) return null;
  return { status: data.status || "draft", verified: (data.certified_categories || []).length > 0 };
}

// How many of my listings wait for a "Still for sale?" answer (header badge).
export async function countMyListingsNeedingAnswer() {
  const userId = await sessionUserId();
  if (!userId) return 0;
  const { count, error } = await supabase
    .from("marketplace_personal_listings")
    .select("id", { count: "exact", head: true })
    .eq("seller_id", userId)
    .eq("status", "awaiting_reply");
  return error ? 0 : Number(count || 0);
}

// Service jobs waiting on me: requests I haven't quoted (as the provider) and
// quotes I haven't answered (as the customer).
export async function countServiceJobsNeedingAction() {
  const userId = await sessionUserId();
  if (!userId) return 0;
  const [asProvider, asCustomer] = await Promise.all([
    supabase.from("service_job_requests").select("id", { count: "exact", head: true }).eq("provider_id", userId).eq("status", "requested"),
    supabase.from("service_job_requests").select("id", { count: "exact", head: true }).eq("customer_id", userId).eq("status", "quoted"),
  ]);
  return (asProvider.error ? 0 : Number(asProvider.count || 0)) + (asCustomer.error ? 0 : Number(asCustomer.count || 0));
}

function listingPayload(draft = {}) {
  return {
    title: String(draft.title || "").trim().slice(0, PEOPLE_RULES.titleMax),
    description: String(draft.description || "").trim().slice(0, PEOPLE_RULES.descriptionMax),
    category: draft.category || "other",
    condition: draft.condition || "used",
    price: Number(draft.price || 0),
    currency: draft.currency || activeCurrencyCode(),
    negotiable: Boolean(draft.negotiable),
    image_urls: (draft.imageUrls || []).slice(0, PEOPLE_RULES.maxPhotos),
    location_label: String(draft.locationLabel || "").trim().slice(0, 120),
    latitude: Number.isFinite(Number(draft.latitude)) && draft.latitude !== null ? Number(draft.latitude) : null,
    longitude: Number.isFinite(Number(draft.longitude)) && draft.longitude !== null ? Number(draft.longitude) : null,
    country_iso: String(draft.countryIso || countryIso()).toUpperCase().slice(0, 3),
  };
}

export async function createPeopleListing(draft) {
  const userId = await currentUserId();
  const { data, error } = await supabase
    .from("marketplace_personal_listings")
    .insert({ ...listingPayload(draft), seller_id: userId })
    .select(LISTING_COLUMNS)
    .single();
  if (error) throw friendly(error, "save");
  emit(PEOPLE_LISTINGS_CHANGED_EVENT, { id: data.id });
  return mapPersonalListing(data);
}

export async function updatePeopleListing(listingId, draft) {
  const { data, error } = await supabase
    .from("marketplace_personal_listings")
    .update(listingPayload(draft))
    .eq("id", listingId)
    .select(LISTING_COLUMNS)
    .single();
  if (error) throw friendly(error, "save");
  emit(PEOPLE_LISTINGS_CHANGED_EVENT, { id: listingId });
  return mapPersonalListing(data);
}

export async function answerPeopleListing(listingId, answer) {
  const { data, error } = await supabase.rpc("urmall_people_listing_answer", { p_listing: listingId, p_answer: answer, p_sold_on_kunthai: null });
  if (error) throw friendly(error, "save");
  emit(PEOPLE_LISTINGS_CHANGED_EVENT, { id: listingId });
  return mapPersonalListing(Array.isArray(data) ? data[0] : data);
}

export async function markPeopleListingSoldHere(listingId, soldOnKunThai) {
  const { error } = await supabase.rpc("urmall_people_listing_sold_here", { p_listing: listingId, p_sold_on_kunthai: Boolean(soldOnKunThai) });
  if (error) throw friendly(error, "save");
}

export async function relistPeopleListing(listingId) {
  const { data, error } = await supabase.rpc("urmall_people_listing_relist", { p_listing: listingId });
  if (error) throw friendly(error, "save");
  emit(PEOPLE_LISTINGS_CHANGED_EVENT, { id: listingId });
  return mapPersonalListing(Array.isArray(data) ? data[0] : data);
}

export async function deletePeopleListing(listing) {
  const { error } = await supabase.from("marketplace_personal_listings").delete().eq("id", listing.id);
  if (error) throw friendly(error, "save");
  await removePeopleMarketPhotos(listing.imageUrls || []);
  emit(PEOPLE_LISTINGS_CHANGED_EVENT, { id: listing.id, deleted: true });
}

// ---------------------------------------------------------------------------
// Service providers
// ---------------------------------------------------------------------------
export async function fetchServiceCategories() {
  const { data, error } = await supabase
    .from("service_categories")
    .select("key,icon,requires_certificate,involves_children,sort")
    .eq("active", true)
    .order("sort", { ascending: true });
  if (error) return [];
  return data || [];
}

function mapServiceProfile(row = {}, person = null) {
  return {
    userId: row.user_id,
    person: person || personFrom({ display_name: row.display_name, username: row.username, avatar_url: row.avatar_url, user_id: row.user_id }),
    categories: row.categories || [],
    otherSkills: row.other_skills || "",
    bio: row.bio || "",
    pricingType: row.pricing_type || "quote",
    rate: row.rate == null ? null : Number(row.rate),
    currency: row.currency || "",
    languages: row.languages || [],
    availableDays: row.available_days || [],
    portfolioUrls: Array.isArray(row.portfolio_urls) ? row.portfolio_urls : [],
    areaLabel: row.area_label || "",
    latitude: row.latitude ?? null,
    longitude: row.longitude ?? null,
    countryIso: row.country_iso || "",
    radiusKm: Number(row.service_radius_km || 15),
    businessId: row.business_id || null,
    businessName: row.business_name || "",
    status: row.status || "draft",
    reviewNote: row.review_note || "",
    certifiedCategories: row.certified_categories || [],
    teachesChildren: Boolean(row.teaches_children),
    completedJobs: Number(row.completed_jobs || 0),
    ratingAvg: Number(row.rating_avg || 0),
    ratingCount: Number(row.rating_count || 0),
    distanceKm: row.distance_km == null ? null : Number(row.distance_km),
  };
}

export async function fetchMyServiceProfile() {
  const userId = await currentUserId();
  const [{ data, error }, { data: docs }, { data: contact }] = await Promise.all([
    supabase.from("service_profiles").select("*").eq("user_id", userId).maybeSingle(),
    supabase.from("service_profile_documents").select("id,kind,category_key,certificate_title,file_name,status,note,created_at").eq("user_id", userId).order("created_at", { ascending: false }),
    supabase.from("service_profile_contacts").select("phone").eq("user_id", userId).maybeSingle(),
  ]);
  if (error) {
    if (isMissingTable(error)) return { profile: null, documents: [] };
    throw friendly(error, "load");
  }
  return { profile: data ? { ...mapServiceProfile(data), phone: contact?.phone || "" } : null, documents: docs || [] };
}

function servicePayload(draft = {}) {
  return {
    categories: (draft.categories || []).slice(0, PEOPLE_MAX_SERVICE_TRADES),
    // The skills typed under "Other skills"; kept only while it is chosen.
    other_skills: (draft.categories || []).includes(OTHER_SKILL_KEY) ? String(draft.otherSkills || "").trim().slice(0, 120) : "",
    bio: String(draft.bio || "").trim().slice(0, 600),
    pricing_type: draft.pricingType || "quote",
    rate: draft.pricingType === "quote" || draft.rate === "" || draft.rate == null ? null : Number(draft.rate),
    currency: draft.currency || activeCurrencyCode(),
    languages: (draft.languages || []).slice(0, 8),
    available_days: draft.availableDays || [],
    portfolio_urls: (draft.portfolioUrls || []).slice(0, 8),
    area_label: String(draft.areaLabel || "").trim().slice(0, 120),
    latitude: draft.latitude == null ? null : Number(draft.latitude),
    longitude: draft.longitude == null ? null : Number(draft.longitude),
    country_iso: String(draft.countryIso || countryIso()).toUpperCase().slice(0, 3),
    service_radius_km: Math.round(Number(draft.radiusKm || 15)),
    business_id: draft.businessId || null,
    teaches_children: Boolean(draft.teachesChildren),
  };
}

// Saves the profile; `submit` sends it for the ID check.
export async function saveMyServiceProfile(draft, { submit = false, existingStatus = "" } = {}) {
  const userId = await currentUserId();
  const payload = servicePayload(draft);
  const status = submit && ["", "draft", "rejected"].includes(existingStatus) ? "pending_review" : undefined;
  const row = { ...payload, user_id: userId, ...(status ? { status } : {}) };
  const { data, error } = await supabase.from("service_profiles").upsert(row, { onConflict: "user_id" }).select("*").single();
  if (error) throw friendly(error, "save");
  // The contact phone has its own table, read only by the person and admins.
  const phone = String(draft.phone || "").trim();
  if (phone) {
    const { error: phoneError } = await supabase
      .from("service_profile_contacts")
      .upsert({ user_id: userId, phone, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
    if (phoneError && !isMissingTable(phoneError)) throw friendly(phoneError, "save");
  }
  emit(SERVICE_PROFILE_CHANGED_EVENT);
  return { ...mapServiceProfile(data), phone };
}

// The number the person signed up with (or saved at onboarding) and the
// country it is dialled from, to start the profile's phone field with, as the
// business and transport company forms do.
export async function fetchMyDefaultServicePhone() {
  const { data } = await supabase.auth.getUser();
  const user = data?.user || null;
  if (!user) return { phone: "", countryIso: countryIso() };
  const profile = await getOnboardingProfile(user).catch(() => null);
  const metadata = user.user_metadata || {};
  const authPhone = String(user.phone || "").replace(/\D/g, "");
  const phone = String(profile?.phone || profile?.phone_number || metadata.phone_number || (authPhone ? `+${authPhone}` : "")).trim();
  const home = profile?.countryCode || metadata.country_code || profile?.country || metadata.country || "";
  const country = getCountryFromInternationalPhone(phone, home) || getActiveCountryProfile(home);
  return { phone, countryIso: country?.iso2 || countryIso() };
}

export async function setMyServiceProfilePaused(paused) {
  const userId = await currentUserId();
  const { error } = await supabase.from("service_profiles").update({ status: paused ? "paused" : "live" }).eq("user_id", userId);
  if (error) throw friendly(error, "save");
  emit(SERVICE_PROFILE_CHANGED_EVENT);
}

export async function deleteMyServiceProfile() {
  const userId = await currentUserId();
  const { error } = await supabase.from("service_profiles").delete().eq("user_id", userId);
  if (error) throw friendly(error, "save");
  emit(SERVICE_PROFILE_CHANGED_EVENT);
}

// An ID or certificate photo/PDF goes to the private verification bucket.
// A certificate is for one of the chosen trades (categoryKey) or, for
// "Other", carries its own name (certificateTitle).
export async function uploadServiceDocument(file, { kind = "id", categoryKey = null, certificateTitle = "" } = {}) {
  const userId = await currentUserId();
  const { uploadTransportVerificationDocument } = await import("../../../components/services/transportPublicMediaService.js");
  const stored = await uploadTransportVerificationDocument({ file, ownerUserId: userId, scope: "service-provider", label: kind });
  if (!stored?.path) throw new Error(t("urmallPeople.errors.photoUpload"));
  const { data, error } = await supabase
    .from("service_profile_documents")
    .insert({
      user_id: userId,
      kind,
      category_key: kind === "certificate" ? categoryKey || null : null,
      certificate_title: kind === "certificate" && !categoryKey ? String(certificateTitle || "").trim().slice(0, 80) : "",
      storage_bucket: stored.bucket,
      storage_path: stored.path,
      file_name: stored.fileName || file?.name || kind,
    })
    .select("id,kind,category_key,certificate_title,file_name,status,note,created_at")
    .single();
  if (error) throw friendly(error, "save");
  return data;
}

export async function removeServiceDocument(documentId) {
  const { error } = await supabase.from("service_profile_documents").delete().eq("id", documentId);
  if (error) throw friendly(error, "save");
}

export async function fetchServicesNear({ latitude, longitude, category = "", limit = 60 } = {}) {
  if (!Number.isFinite(Number(latitude)) || !Number.isFinite(Number(longitude))) return [];
  const { data, error } = await supabase.rpc("urmall_services_near", {
    p_lat: Number(latitude),
    p_lng: Number(longitude),
    p_category: category || null,
    p_limit: limit,
  });
  if (error) return [];
  // The list holds live providers only and has no status column: without
  // this every row read as a draft, and opening one said "Provider not
  // available" to everyone but the provider.
  return (data || []).map((row) => mapServiceProfile({ ...row, status: row.status || "live" }));
}

// One live provider (chat cards and notifications carry only the id).
export async function fetchServiceProvider(userId) {
  if (!userId) return null;
  const { data, error } = await supabase.from("service_profiles").select("*").eq("user_id", userId).maybeSingle();
  if (error) {
    if (isMissingTable(error)) return null;
    throw friendly(error, "load");
  }
  if (!data) return null;
  const [people, business] = await Promise.all([
    fetchPeople([userId]),
    data.business_id
      ? supabase.from("marketplace_businesses").select("business_name").eq("id", data.business_id).maybeSingle().then((res) => res.data)
      : Promise.resolve(null),
  ]);
  return mapServiceProfile(
    { ...data, business_name: business?.business_name || "" },
    people.has(userId) ? personFrom(people.get(userId)) : null,
  );
}

export async function fetchServicesAreaSummary({ latitude, longitude } = {}) {
  if (!Number.isFinite(Number(latitude)) || !Number.isFinite(Number(longitude))) return normalizeServiceSummary({});
  const { data, error } = await supabase.rpc("urmall_services_area_summary", {
    p_lat: Number(latitude),
    p_lng: Number(longitude),
    p_country: countryIso(),
  });
  if (error) return normalizeServiceSummary({});
  return normalizeServiceSummary(data || {});
}

export async function fetchServiceReviews(providerId, limit = 10) {
  const { data, error } = await supabase
    .from("service_reviews")
    .select("id,rating,comment,created_at,customer_id")
    .eq("provider_id", providerId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return [];
  const people = await fetchPeople((data || []).map((row) => row.customer_id));
  return (data || []).map((row) => ({ ...row, customer: personFrom(people.get(row.customer_id) || {}, row.customer_id) }));
}

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------
export async function requestServiceJob({ providerId, category, description, preferredTime = "", areaLabel = "", photoUrls = [] }) {
  const userId = await currentUserId();
  const { data, error } = await supabase
    .from("service_job_requests")
    .insert({
      customer_id: userId,
      provider_id: providerId,
      category,
      description: String(description || "").trim().slice(0, 1000),
      preferred_time: String(preferredTime || "").trim().slice(0, 80),
      area_label: String(areaLabel || "").trim().slice(0, 120),
      photo_urls: photoUrls.slice(0, 4),
      currency: activeCurrencyCode(),
    })
    .select("*")
    .single();
  if (error) throw friendly(error, "save");
  emit(SERVICE_JOBS_CHANGED_EVENT, { id: data.id });
  return data;
}

export async function fetchMyServiceJobs() {
  const userId = await currentUserId();
  const { data, error } = await supabase
    .from("service_job_requests")
    .select("*")
    .or(`customer_id.eq.${userId},provider_id.eq.${userId}`)
    .order("updated_at", { ascending: false })
    .limit(80);
  if (error) {
    if (isMissingTable(error)) return { userId, jobs: [] };
    throw friendly(error, "load");
  }
  const jobs = data || [];
  const [people, reviews] = await Promise.all([
    fetchPeople(jobs.flatMap((job) => [job.customer_id, job.provider_id])),
    jobs.some((job) => job.status === "done")
      ? supabase.from("service_reviews").select("job_id").in("job_id", jobs.filter((job) => job.status === "done").map((job) => job.id))
      : Promise.resolve({ data: [] }),
  ]);
  const reviewed = new Set((reviews?.data || []).map((row) => row.job_id));
  return {
    userId,
    jobs: jobs.map((job) => ({
      ...job,
      reviewed: reviewed.has(job.id),
      customer: personFrom(people.get(job.customer_id) || {}, job.customer_id),
      provider: personFrom(people.get(job.provider_id) || {}, job.provider_id),
    })),
  };
}

export async function serviceJobAction(jobId, action, { amount = null, note = "" } = {}) {
  const { data, error } = await supabase.rpc("urmall_service_job_action", {
    p_job: jobId,
    p_action: action,
    p_amount: amount == null || amount === "" ? null : Number(amount),
    p_note: note || "",
  });
  if (error) throw friendly(error, "save");
  emit(SERVICE_JOBS_CHANGED_EVENT, { id: jobId });
  return Array.isArray(data) ? data[0] : data;
}

export async function reviewServiceJob(jobId, rating, comment = "") {
  const userId = await currentUserId();
  const { error } = await supabase.from("service_reviews").insert({
    job_id: jobId,
    customer_id: userId,
    provider_id: userId, // replaced by the database from the job
    rating: Math.min(5, Math.max(1, Math.round(Number(rating) || 5))),
    comment: String(comment || "").trim().slice(0, 600),
  });
  if (error) throw friendly(error, "save");
  emit(SERVICE_JOBS_CHANGED_EVENT, { id: jobId });
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------
export async function adminFetchPeopleListings({ status = "live", reportedOnly = false } = {}) {
  let query = supabase.from("marketplace_personal_listings").select(LISTING_COLUMNS).order("updated_at", { ascending: false }).limit(100);
  if (status === "live") query = query.in("status", LIVE_LISTING_STATUSES);
  else if (status && status !== "all") query = query.eq("status", status);
  const [{ data, error }, { data: reports }] = await Promise.all([
    query,
    supabase.from("marketplace_personal_listing_reports").select("listing_id,reason,details,status,created_at").eq("status", "open").limit(500),
  ]);
  if (error) throw friendly(error, "load");
  const reportsByListing = new Map();
  for (const report of reports || []) {
    reportsByListing.set(report.listing_id, [...(reportsByListing.get(report.listing_id) || []), report]);
  }
  const people = await fetchPeople((data || []).map((row) => row.seller_id));
  const rows = (data || []).map((row) => ({
    ...mapPersonalListing(row, people.has(row.seller_id) ? personFrom(people.get(row.seller_id)) : null),
    reports: reportsByListing.get(row.id) || [],
  }));
  return reportedOnly ? rows.filter((row) => row.reports.length) : rows;
}

export async function adminRemovePeopleListing(listingId, reason) {
  const { error } = await supabase.rpc("urmall_admin_remove_people_listing", { p_listing: listingId, p_reason: reason });
  if (error) throw friendly(error, "save");
  emit(PEOPLE_ADMIN_CHANGED_EVENT);
}

// The reports were wrong: the listing stays, its open reports close.
export async function adminKeepPeopleListing(listingId, note = "") {
  const { error } = await supabase.rpc("urmall_admin_keep_people_listing", { p_listing: listingId, p_note: note });
  if (error) throw friendly(error, "save");
  emit(PEOPLE_ADMIN_CHANGED_EVENT);
}

// An abusive review comes off; the rating is recounted and the reason logged.
export async function adminRemoveServiceReview(reviewId, reason) {
  const { error } = await supabase.rpc("urmall_admin_remove_service_review", { p_review: reviewId, p_reason: reason });
  if (error) throw friendly(error, "save");
  emit(PEOPLE_ADMIN_CHANGED_EVENT);
}

// What waits for staff (menu badge, dashboard). Zeros before the tables exist.
export async function adminFetchPeopleCounts() {
  const { data, error } = await supabase.rpc("urmall_admin_people_counts");
  if (error) {
    if (isMissingTable(error) || error.code === "PGRST202") return { providersWaiting: 0, reportedListings: 0, liveProviders: 0, liveListings: 0 };
    throw friendly(error, "load");
  }
  const value = (key) => Math.max(0, Number(data?.[key]) || 0);
  return {
    providersWaiting: value("providersWaiting"),
    reportedListings: value("reportedListings"),
    liveProviders: value("liveProviders"),
    liveListings: value("liveListings"),
  };
}

export async function adminFetchServiceProviders(status = "pending_review") {
  let query = supabase.from("service_profiles").select("*").order("submitted_at", { ascending: true, nullsFirst: false }).limit(100);
  if (status && status !== "all") query = query.eq("status", status);
  const { data, error } = await query;
  if (error) throw friendly(error, "load");
  const ids = (data || []).map((row) => row.user_id);
  const [people, { data: docs }] = await Promise.all([
    fetchPeople(ids),
    ids.length
      ? supabase.from("service_profile_documents").select("*").in("user_id", ids).order("created_at", { ascending: false })
      : Promise.resolve({ data: [] }),
  ]);
  return (data || []).map((row) => ({
    ...mapServiceProfile(row, personFrom(people.get(row.user_id) || {}, row.user_id)),
    documents: (docs || []).filter((doc) => doc.user_id === row.user_id),
  }));
}

export async function adminOpenServiceDocument(doc) {
  const { data, error } = await supabase.storage.from(doc.storage_bucket).createSignedUrl(doc.storage_path, 300);
  if (error || !data?.signedUrl) throw new Error(t("urmallPeople.errors.load"));
  return data.signedUrl;
}

export async function adminReviewServiceProvider(userId, decision, { note = "", certified = [] } = {}) {
  const { error } = await supabase.rpc("urmall_admin_review_service_provider", {
    p_user: userId,
    p_decision: decision,
    p_note: note,
    p_certified: certified,
  });
  if (error) throw friendly(error, "save");
  emit(PEOPLE_ADMIN_CHANGED_EVENT);
}

// The names of a provider's trades, with the skills they typed in place of
// the words "Other skills".
export function serviceTradeLabels(provider = {}) {
  const typed = serviceSkills(provider?.otherSkills);
  return (provider?.categories || []).flatMap((key) => (
    key === OTHER_SKILL_KEY && typed.length ? typed : [t(`urmallPeople.serviceCategories.${key}`)]
  ));
}

// What a certificate is for: its trade, or the name typed for "Other".
export function serviceCertificateLabel(doc = {}) {
  if (doc?.category_key) return t(`urmallPeople.serviceCategories.${doc.category_key}`);
  return String(doc?.certificate_title || "").trim() || t("urmallPeople.service.certOther");
}
