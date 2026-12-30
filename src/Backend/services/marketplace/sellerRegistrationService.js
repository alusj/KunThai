import { requireCountryFeature } from "../../../data/globalFeatureAvailability.js";
import supabase from "../../lib/supabaseClient";
import { photoPreviewCode, uploadSmallCopy } from "../../lib/smallImageCopy";
import { removePublicFiles, uploadPublicFile } from "../../lib/publicMediaStore.js";
import { parsePublicMediaUrl } from "../../lib/publicMediaUrl.js";
import { withPreviewCode } from "../../lib/photoPreviewModel";
import { rememberLocalProfilePhoto } from "../../lib/localProfilePhotos";
import { prepareMedia } from "../media/prepareMedia";
import { startEarlyUpload, uploadOnce } from "../media/earlyUpload";
import { assertCanCreateBusinessType } from "./businessTypeCapacityService";
import { canonicalBusinessType } from "./businessTypePolicy";
import {
  getActiveCountryProfile,
  storeCountryContext,
  storeDetectedCountryContext,
} from "../../../data/globalCountryProfiles";
import {
  formatDocumentRequirementLabel,
  getUrMallDocumentRequirements,
} from "../../../data/globalDocumentRequirements";
import { isMissingColumn } from "../explore/errors";
import {
  supportsMarketplaceFulfillment,
  usesMarketplaceCategories,
} from "./marketplaceBusinessKinds";

function normalizeWholeNumber(value, fallback, minimum = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(minimum, Math.floor(parsed)) : fallback;
}

export const BUSINESS_CATEGORIES = [
  "Electronics",
  "Electricals",
  "Machinery & Tools",
  "Furniture",
  "Fashion & Clothing",
  "Beauty & Personal Care",
  "Health & Pharmacy",
  "Food & Groceries",
  "Restaurants & Catering",
  "Agriculture & Farming",
  "Construction & Building Materials",
  "Automotive (Cars, Bikes, Parts)",
  "Mobile Phones & Accessories",
  "Computers & IT Equipment",
  "Home Appliances",
  "Real Estate & Property",
  "Hotels & Accommodation",
  "Transport & Logistics",
  "Education & Training",
  "Events & Entertainment",
  "Printing & Branding",
  "Professional Services (Legal, Accounting, etc.)",
  "Cleaning & Maintenance",
  "Security Services",
  "Religious & Community Services",
  "Wholesale & Bulk Supply",
  "General Merchandise",
  "Other",
];

// Primary UrMall business types. Hotels are no longer a standalone type — they
// live under Real Estate, where "hotel" is one of the property types a real
// estate account can add. The legacy "hotel" kind is intentionally kept out of
// this list so it can't be picked for new businesses, while existing hotel
// businesses still resolve their label through URMALL_BUSINESS_KIND_LABELS.
export const URMALL_BUSINESS_KINDS = [
  { id: "retail", label: "Retail Store", description: "Products, stock, discounts, delivery, and pickup." },
  { id: "vendor", label: "Vendor / Supplier", description: "Wholesale supply, bulk pricing, minimum orders, stock, delivery, and pickup." },
  { id: "restaurant", label: "Restaurant", description: "Daily menus, meal availability, food orders, and preparation times." },
  { id: "property_agent", label: "Real Estate Agent", description: "Homes, apartments, land, hotels, and commercial property for rent or sale." },
];

// Label lookup that still covers the retired "hotel" kind for any business that
// registered before hotels moved under Real Estate.
export const URMALL_BUSINESS_KIND_LABELS = {
  retail: "Retail Store",
  vendor: "Vendor / Supplier",
  restaurant: "Restaurant",
  hotel: "Hotel",
  property_agent: "Real Estate Agent",
};

const ACTIVE_BUSINESS_PREFIX = "kunthai.marketplace.active-business.v1";
const ACTIVE_BUSINESS_HINT_KEY = "kunthai.marketplace.active-business-hint.v1";
export const MARKETPLACE_BUSINESS_CHANGED_EVENT = "kunthai-marketplace-business-changed";
// The active business stayed the same but its profile/settings were saved.
// Separate from the "changed" event so it refreshes the dashboard, header and
// switcher without running the business-switch flow or clearing seller memory.
export const MARKETPLACE_BUSINESS_UPDATED_EVENT = "kunthai-marketplace-business-updated";

export const INITIAL_REGISTRATION = {
  identity: {
    businessKind: "retail",
    businessName: "",
    categories: [],
    otherCategory: "",
    description: "",
    logoFile: null,
    logoName: "",
    bannerFile: null,
    bannerName: "",
  },
  location: {
    country: "",
    city: "",
    address: "",
    mainLabel: "Main store",
    branches: [],
    phone: "",
    whatsappEnabled: false,
    whatsapp: "",
    email: "",
    website: "",
    discoverableNearby: true,
    coordinates: null,
  },
  operations: {
    businessType: "both",
    deliveryEnabled: true,
    pickupEnabled: true,
    operatingDays: ["Mon", "Tue", "Wed", "Thu", "Fri"],
    openTime: "09:00",
    closeTime: "18:00",
    vendorType: "wholesaler",
    salesModel: "wholesale",
    defaultSellingUnit: "item",
    defaultMinOrderQuantity: "1",
    leadTimeDays: "1",
    serviceAreas: "",
    quotationEnabled: true,
  },
  trustPayout: {
    idDocumentFile: null,
    idDocumentName: "",
    businessDocumentFile: null,
    businessDocumentName: "",
    connectKunThaiMoney: false,
    bankName: "",
    accountNumber: "",
    accountName: "",
    skipped: true,
  },
};

async function getCurrentUserId() {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data?.user?.id) {
    throw new Error("You must be signed in to register a business.");
  }
  return data.user.id;
}

// Resolves with the address and the file as it was sent.
async function sendBusinessFile(userId, picked, folder) {
  // Logos and banners are resized like product photos (see-through logos
  // stay see-through) and lose their location: this bucket is public.
  const file = await prepareMedia(picked, folder === "documents" ? "document" : "product");

  const extension = file.name.split(".").pop() || "bin";
  const path = withPreviewCode(`${userId}/${folder}/${Date.now()}-${crypto.randomUUID()}.${extension}`, await photoPreviewCode(file));
  let publicUrl;
  try {
    publicUrl = await uploadPublicFile("marketplace-business-media", path, file, {
      cacheControl: "31536000",
      upsert: true,
      // The old documents fallback stays on Supabase: papers never go to R2.
      ...(folder === "documents" ? { provider: "supabase" } : {}),
    });
  } catch (error) {
    throw new Error(error?.message || "Unable to upload business file.");
  }
  uploadSmallCopy("marketplace-business-media", path, file, publicUrl);
  return { publicUrl, file };
}

async function uploadBusinessFile(userId, picked, folder) {
  if (!picked) return "";
  // Usually already sent, from when it was picked (startBusinessPicture).
  const { publicUrl, file } = await uploadOnce(picked, `business:${folder}`, () => sendBusinessFile(userId, picked, folder));
  // The logo and cover just uploaded are shown from the phone, not downloaded.
  if (folder === "logos" || folder === "banners") rememberLocalProfilePhoto(`shop-${folder}`, publicUrl, file);
  return publicUrl;
}

// Sent as soon as they are picked, while the form is still being filled in.
export const startBusinessLogo = (file) =>
  startEarlyUpload(file, "business:logos", async () => sendBusinessFile(await getCurrentUserId(), file, "logos"));
export const startBusinessBanner = (file) =>
  startEarlyUpload(file, "business:banners", async () => sendBusinessFile(await getCurrentUserId(), file, "banners"));
export const startBusinessDocument = (file) =>
  startEarlyUpload(file, "business:document", async () => sendBusinessDocument(await getCurrentUserId(), file));

// Identity and registration documents go to the private documents bucket and
// are referenced by path: only the owner and KunThai admins (signed links) can
// open them. Until the bucket exists (migration not run yet) the old public
// upload is used so registration keeps working.
export const BUSINESS_DOCUMENTS_BUCKET = "marketplace-business-documents";

async function uploadBusinessDocument(userId, picked) {
  if (!picked) return null;
  return uploadOnce(picked, "business:document", () => sendBusinessDocument(userId, picked));
}

async function sendBusinessDocument(userId, picked) {
  // Photos of documents are kept sharp enough to read (PDFs pass untouched).
  const file = await prepareMedia(picked, "document");
  const extension = file.name.split(".").pop() || "bin";
  const path = `${userId}/documents/${Date.now()}-${crypto.randomUUID()}.${extension}`;
  const { error } = await supabase.storage.from(BUSINESS_DOCUMENTS_BUCKET).upload(path, file, {
    cacheControl: "3600",
    upsert: false,
    contentType: file.type || undefined,
  });
  if (!error) return { bucket: BUSINESS_DOCUMENTS_BUCKET, path, url: "" };
  if (/bucket not found/i.test(String(error.message || ""))) {
    return { bucket: "", path: "", url: (await sendBusinessFile(userId, file, "documents")).publicUrl };
  }
  throw new Error(error.message || "Unable to upload business file.");
}

async function uploadBusinessDocumentRequirements(userId, trustPayout, requirements, onUploaded) {
  return Promise.all(
    requirements.map(async (requirement) => {
      const file = trustPayout[requirement.fileField];
      const stored = await uploadBusinessDocument(userId, file);
      if (file) onUploaded?.();
      return {
        requirement,
        fileName: trustPayout[requirement.nameField] || "",
        stored,
      };
    }),
  );
}

function buildBusinessDocumentRows(businessId, documentUploads) {
  return documentUploads
    .map(({ requirement, fileName, stored }) => stored
      ? {
          business_id: businessId,
          document_type: requirement.legacyDocumentType || requirement.key,
          file_name: fileName,
          file_url: stored.url || "",
          ...(stored.path ? { storage_bucket: stored.bucket, storage_path: stored.path } : {}),
        }
      : null)
    .filter(Boolean);
}

async function insertBusinessDocumentRows(documentRows) {
  if (!documentRows.length) return;
  const { error } = await supabase.from("marketplace_business_documents").insert(documentRows);
  if (!error) return;
  throw new Error(error.message);
}

export const MAX_BUSINESS_LOCATIONS = 10;

function normalizeBranchRow(row) {
  return {
    id: row.id,
    label: row.label || "Branch",
    address: row.address || "",
    city: row.city || "",
    country: row.country || "",
    coordinates:
      typeof row.latitude === "number" && typeof row.longitude === "number"
        ? { latitude: row.latitude, longitude: row.longitude }
        : null,
  };
}

function isMissingLocationsTable(error) {
  const message = String(error?.message || "").toLowerCase();
  return (
    message.includes("marketplace_business_locations") &&
    (message.includes("does not exist") || message.includes("schema cache") || message.includes("could not find"))
  );
}

// Every location (main store plus branches) lives in
// marketplace_business_locations; the primary row is also mirrored onto the
// business row's address/latitude/longitude columns for older readers.
async function saveBusinessLocations(businessId, registration) {
  const location = registration.location || {};
  const branches = (Array.isArray(location.branches) ? location.branches : [])
    .filter((branch) => branch && (String(branch.address || "").trim() || branch.coordinates))
    .slice(0, MAX_BUSINESS_LOCATIONS - 1);

  const rows = [
    {
      business_id: businessId,
      label: String(location.mainLabel || "Main store").trim() || "Main store",
      address: String(location.address || "").trim(),
      city: String(location.city || "").trim(),
      country: String(location.country || "").trim(),
      latitude: location.coordinates?.latitude ?? null,
      longitude: location.coordinates?.longitude ?? null,
      is_primary: true,
      position: 0,
    },
    ...branches.map((branch, index) => ({
      business_id: businessId,
      label: String(branch.label || `Branch ${index + 2}`).trim() || `Branch ${index + 2}`,
      address: String(branch.address || "").trim(),
      city: String(branch.city || location.city || "").trim(),
      country: String(branch.country || location.country || "").trim(),
      latitude: branch.coordinates?.latitude ?? null,
      longitude: branch.coordinates?.longitude ?? null,
      is_primary: false,
      position: index + 1,
    })),
  ];

  const { error: deleteError } = await supabase
    .from("marketplace_business_locations")
    .delete()
    .eq("business_id", businessId);
  if (deleteError) {
    if (isMissingLocationsTable(deleteError)) return;
    throw new Error(deleteError.message);
  }

  const { error: insertError } = await supabase.from("marketplace_business_locations").insert(rows);
  if (insertError) {
    if (isMissingLocationsTable(insertError)) return;
    throw new Error(insertError.message);
  }
}

function normalizeBusiness(row, categories = [], payoutMethod = null, documents = [], locations = []) {
  if (!row) return null;

  const primaryLocation = locations.find((item) => item.is_primary) || null;
  const branchRows = locations.filter((item) => !item.is_primary);

  const vendorProfile = row.vendor_profile && typeof row.vendor_profile === "object"
    ? row.vendor_profile
    : {};

  return {
    id: row.id,
    userId: row.user_id,
    createdAt: row.created_at,
    businessKind: row.business_kind || "retail",
    identity: {
      businessKind: row.business_kind || "retail",
      businessName: row.business_name,
      categories: categories.map((item) => item.category),
      otherCategory: "",
      description: row.description,
      logoUrl: row.logo_url || "",
      bannerUrl: row.banner_url || "",
      logoName: row.logo_url ? "Uploaded logo" : "",
      bannerName: row.banner_url ? "Uploaded banner" : "",
    },
    location: {
      country: row.country,
      countryIso: row.country_iso || "",
      currency: row.currency || "",
      city: row.city,
      address: row.address,
      mainLabel: primaryLocation?.label || "Main store",
      branches: branchRows.map(normalizeBranchRow),
      phone: row.phone,
      whatsappEnabled: row.whatsapp_enabled,
      whatsapp: row.whatsapp,
      email: row.email,
      website: row.website_url || "",
      discoverableNearby: row.discoverable_nearby,
      coordinates:
        typeof row.latitude === "number" && typeof row.longitude === "number"
          ? { latitude: row.latitude, longitude: row.longitude }
          : null,
    },
    operations: {
      businessType: row.business_type,
      deliveryEnabled: row.delivery_enabled,
      pickupEnabled: row.pickup_enabled,
      operatingDays: Array.isArray(row.operating_days) ? row.operating_days : ["Mon", "Tue", "Wed", "Thu", "Fri"],
      openTime: row.open_time || "",
      closeTime: row.close_time || "",
      vendorType: vendorProfile.vendorType || vendorProfile.vendor_type || "wholesaler",
      salesModel: vendorProfile.salesModel || vendorProfile.sales_model || "wholesale",
      defaultSellingUnit: vendorProfile.defaultSellingUnit || vendorProfile.default_selling_unit || "item",
      defaultMinOrderQuantity: String(vendorProfile.defaultMinOrderQuantity || vendorProfile.default_min_order_quantity || "1"),
      leadTimeDays: String(vendorProfile.leadTimeDays ?? vendorProfile.lead_time_days ?? "1"),
      serviceAreas: vendorProfile.serviceAreas || vendorProfile.service_areas || "",
      quotationEnabled: vendorProfile.quotationEnabled ?? vendorProfile.quotation_enabled ?? true,
    },
    trustPayout: {
      idDocumentName: documents.find((item) => item.document_type === "id")?.file_name || "",
      businessDocumentName: documents.find((item) => item.document_type === "business")?.file_name || "",
      connectKunThaiMoney: false,
      bankName: payoutMethod?.bank_name || "",
      accountNumber: payoutMethod?.account_number_mask || "",
      accountName: payoutMethod?.account_name || "",
      skipped: payoutMethod ? Boolean(payoutMethod.skipped) : true,
    },
    readinessScore: row.readiness_score,
    verificationStatus: row.verification_status,
  };
}

function activeBusinessStorageKey(userId) {
  return `${ACTIVE_BUSINESS_PREFIX}.${userId}`;
}

export function readCachedActiveRegisteredBusinessId() {
  try {
    return String(localStorage.getItem(ACTIVE_BUSINESS_HINT_KEY) || "").trim();
  } catch {
    return "";
  }
}

function cacheActiveRegisteredBusinessId(businessId) {
  try {
    if (businessId) localStorage.setItem(ACTIVE_BUSINESS_HINT_KEY, businessId);
    else localStorage.removeItem(ACTIVE_BUSINESS_HINT_KEY);
  } catch {
    // The user-scoped key below remains authoritative when storage is limited.
  }
}

export async function setActiveRegisteredBusiness(businessId) {
  cacheActiveRegisteredBusinessId(businessId);
  const userId = await getCurrentUserId();
  if (businessId) localStorage.setItem(activeBusinessStorageKey(userId), businessId);
  else localStorage.removeItem(activeBusinessStorageKey(userId));
  window.dispatchEvent(new CustomEvent(MARKETPLACE_BUSINESS_CHANGED_EVENT, { detail: { businessId } }));
  return businessId;
}

// A business with everything the list carries about it, in one request.
const BUSINESS_WITH_DETAILS = "*,marketplace_business_categories(category),marketplace_payout_methods(*),marketplace_business_documents(*),marketplace_business_locations(*)";

// Accepted admin roles surface the other owner's business in the same
// workspace list; RLS enforces what the admin can actually read or change
// per responsibility, so the client only carries the role metadata.
async function readAcceptedAdminBusinessRows(userId) {
  const { data, error } = await supabase
    .from("marketplace_business_admins")
    .select(`responsibilities,marketplace_businesses(${BUSINESS_WITH_DETAILS})`)
    .eq("user_id", userId)
    .eq("status", "accepted");

  if (error) return [];
  return (data || [])
    .filter((entry) => entry.marketplace_businesses)
    .map((entry) => ({ row: entry.marketplace_businesses, responsibilities: entry.responsibilities || {} }));
}

// Every seller surface (header, badges, overview, activity host) reads the
// business list, often several times per refresh and on 20-second timers.
// Each read is two requests, which on a slow phone connection still compete
// with uploads. Concurrent reads share one request and a
// result is reused for a few seconds; any write here, or the business-changed
// event, drops it so edits are never shown stale.
const REGISTERED_BUSINESSES_REUSE_MS = 3000;
let registeredBusinessesCache = null;

export function invalidateRegisteredBusinessesCache() {
  registeredBusinessesCache = null;
}

if (typeof window !== "undefined") {
  window.addEventListener(MARKETPLACE_BUSINESS_CHANGED_EVENT, invalidateRegisteredBusinessesCache);
}

async function readSessionUserId() {
  const { data } = await supabase.auth.getSession();
  return data?.session?.user?.id || "";
}

function copyBusinesses(list) {
  try {
    return structuredClone(list);
  } catch {
    return list;
  }
}

export async function readRegisteredBusinesses({ fresh = false } = {}) {
  const sessionUserId = await readSessionUserId();
  const cached = registeredBusinessesCache;
  if (
    !fresh
    && sessionUserId
    && cached?.userId === sessionUserId
    && (cached.pending || Date.now() - cached.settledAt < REGISTERED_BUSINESSES_REUSE_MS)
  ) {
    return copyBusinesses(await cached.promise);
  }

  const entry = { userId: sessionUserId, pending: true, settledAt: 0, promise: null };
  entry.promise = loadRegisteredBusinesses();
  registeredBusinessesCache = sessionUserId ? entry : null;
  try {
    const businesses = await entry.promise;
    entry.pending = false;
    entry.settledAt = Date.now();
    return copyBusinesses(businesses);
  } catch (error) {
    if (registeredBusinessesCache === entry) registeredBusinessesCache = null;
    throw error;
  }
}

async function loadRegisteredBusinesses() {
  const userId = await getCurrentUserId();
  const [{ data: rows, error }, adminBusinesses] = await Promise.all([
    supabase
      .from("marketplace_businesses")
      .select(BUSINESS_WITH_DETAILS)
      .eq("user_id", userId)
      .order("updated_at", { ascending: false }),
    readAcceptedAdminBusinessRows(userId).catch(() => []),
  ]);

  if (error) throw new Error(error.message);

  const ownedIds = new Set((rows || []).map((row) => row.id));
  const entries = [
    ...(rows || []).map((row) => ({ row, role: "owner", responsibilities: null })),
    ...adminBusinesses
      .filter((entry) => !ownedIds.has(entry.row.id))
      .map((entry) => ({ row: entry.row, role: "admin", responsibilities: entry.responsibilities })),
  ];

  return entries.map(({ row, role, responsibilities }) => {
    const business = normalizeBusiness(
      row,
      row.marketplace_business_categories || [],
      row.marketplace_payout_methods || null,
      row.marketplace_business_documents || [],
      [...(row.marketplace_business_locations || [])].sort((first, second) => first.position - second.position),
    );
    business.role = role;
    business.adminResponsibilities = role === "admin"
      ? {
          addProducts: Boolean(responsibilities?.addProducts),
          messageReplies: Boolean(responsibilities?.messageReplies),
          dashboardAccess: responsibilities?.dashboardAccess !== false,
          editBusiness: Boolean(responsibilities?.editBusiness),
          manageBilling: Boolean(responsibilities?.manageBilling),
        }
      : null;
    return business;
  });
}

export async function readUsedBusinessKinds() {
  const userId = await getCurrentUserId();
  const { data, error } = await supabase
    .from("marketplace_businesses")
    .select("id, business_kind")
    .eq("user_id", userId);

  if (error) return [];
  return (data || []).map((row) => ({ id: row.id, kind: canonicalBusinessType(row.business_kind) }));
}

// The files a business leaves in storage: its documents (private bucket), logo,
// banner and product media. Read before the rows are deleted; removed only
// after the deletion succeeded. Best effort: a cleanup failure never blocks or
// undoes the deletion itself.
const MEDIA_PUBLIC_MARKER = "/object/public/marketplace-business-media/";

function mediaPathFromPublicUrl(url) {
  const text = String(url || "");
  const index = text.indexOf(MEDIA_PUBLIC_MARKER);
  if (index < 0) return "";
  try {
    return decodeURIComponent(text.slice(index + MEDIA_PUBLIC_MARKER.length).split("#")[0].split("?")[0]);
  } catch {
    return "";
  }
}

async function collectBusinessStorageFiles(businessId) {
  const [businessResult, documentsResult, productsResult] = await Promise.all([
    supabase.from("marketplace_businesses").select("logo_url, banner_url").eq("id", businessId).maybeSingle(),
    supabase.from("marketplace_business_documents").select("*").eq("business_id", businessId),
    supabase.from("marketplace_products").select("main_image_url, image_urls, video_url").eq("business_id", businessId),
  ]);
  const media = new Set();
  const documents = new Set();
  // Supabase files by path (deleted here as before), R2 files by address
  // (deleted through the server).
  const addMedia = (url) => {
    const parsed = parsePublicMediaUrl(url);
    if (parsed?.provider === "r2" && parsed.bucket === "marketplace-business-media") {
      media.add(String(url).split("#")[0]);
      return;
    }
    const path = mediaPathFromPublicUrl(url);
    if (path) media.add(path);
  };
  addMedia(businessResult.data?.logo_url);
  addMedia(businessResult.data?.banner_url);
  (documentsResult.data || []).forEach((row) => {
    if (row.storage_bucket === BUSINESS_DOCUMENTS_BUCKET && row.storage_path) documents.add(row.storage_path);
    addMedia(row.file_url);
  });
  (productsResult.data || []).forEach((row) => {
    addMedia(row.main_image_url);
    addMedia(row.video_url);
    (Array.isArray(row.image_urls) ? row.image_urls : []).forEach(addMedia);
  });
  return { media: [...media], documents: [...documents] };
}

async function removeBusinessStorageFiles(files) {
  if (!files) return;
  const chunks = (paths) => Array.from({ length: Math.ceil(paths.length / 100) }, (_, index) => paths.slice(index * 100, index * 100 + 100));
  for (const batch of chunks(files.documents)) {
    await supabase.storage.from(BUSINESS_DOCUMENTS_BUCKET).remove(batch).catch(() => {});
  }
  // Media: Supabase paths as before; R2 addresses through the server.
  const r2Media = files.media.filter((item) => /^https:\/\//i.test(item));
  const supabaseMedia = files.media.filter((item) => !/^https:\/\//i.test(item));
  for (const batch of chunks(supabaseMedia)) {
    await supabase.storage.from("marketplace-business-media").remove(batch).catch(() => {});
  }
  if (r2Media.length) await removePublicFiles(r2Media).catch(() => {});
}

export async function deleteRegisteredBusiness(businessId) {
  invalidateRegisteredBusinessesCache();
  const userId = await getCurrentUserId();
  if (!businessId) throw new Error("Choose a business to delete.");

  const storageFiles = await collectBusinessStorageFiles(businessId).catch(() => null);
  const { error } = await supabase.rpc("delete_my_marketplace_business", {
    target_business_id: businessId,
  });

  if (error) {
    throw new Error("KunThai could not delete this business right now. Please try again.");
  }
  removeBusinessStorageFiles(storageFiles).catch(() => {});

  // Reads started during the RPC may have cached the business being deleted.
  // Drop that result before other seller surfaces react to the change.
  invalidateRegisteredBusinessesCache();
  const activeKey = activeBusinessStorageKey(userId);
  if (localStorage.getItem(activeKey) === businessId) {
    localStorage.removeItem(activeKey);
  }
  if (readCachedActiveRegisteredBusinessId() === businessId) {
    cacheActiveRegisteredBusinessId("");
  }
  window.dispatchEvent(new CustomEvent(MARKETPLACE_BUSINESS_CHANGED_EVENT, { detail: { businessId: null } }));
}

export async function readRegisteredBusiness({ fresh = false } = {}) {
  const businesses = await readRegisteredBusinesses({ fresh });
  const userId = (await readSessionUserId()) || (await getCurrentUserId());
  if (!businesses.length) {
    cacheActiveRegisteredBusinessId("");
    return null;
  }
  const activeId = localStorage.getItem(activeBusinessStorageKey(userId));
  const business = businesses.find((item) => item.id === activeId) || businesses[0];
  if (business.id !== activeId) localStorage.setItem(activeBusinessStorageKey(userId), business.id);
  cacheActiveRegisteredBusinessId(business.id);
  storeDetectedCountryContext(business.location.country);
  return business;
}

export async function hasRegisteredBusiness() {
  const business = await readRegisteredBusiness();
  return Boolean(business);
}

// `onProgress` (optional) hears the real steps of the save — checking,
// uploading N of M files, creating the business, finishing — so the saving
// screen can show them. It never changes what is saved.
export async function submitSellerRegistration(registration, { onProgress } = {}) {
  const report = (progress) => {
    try {
      onProgress?.(progress);
    } catch {
      // Progress display must never break the save.
    }
  };
  report({ stage: "checking" });
  requireCountryFeature("seller_registration", registration.location);
  invalidateRegisteredBusinessesCache();
  const userId = await getCurrentUserId();
  await assertCanCreateBusinessType(registration.identity.businessKind || "retail");
  storeCountryContext(registration.location.country);
  const countryProfile = getActiveCountryProfile(registration.location.country);
  const documentRequirements = getUrMallDocumentRequirements({
    country: registration.location.country,
    countryCode: registration.location.countryIso || countryProfile.iso2,
  });
  const readinessScore = calculateReadinessScore(registration);
  const uploadTotal = [
    registration.identity.logoFile,
    registration.identity.bannerFile,
    ...documentRequirements.map((requirement) => registration.trustPayout[requirement.fileField]),
  ].filter(Boolean).length;
  let uploadsDone = 0;
  const countUpload = (file) => (value) => {
    if (file) report({ stage: "uploading", done: ++uploadsDone, total: uploadTotal });
    return value;
  };
  if (uploadTotal) report({ stage: "uploading", done: 0, total: uploadTotal });
  const [logoUrl, bannerUrl, documentUploads] = await Promise.all([
    uploadBusinessFile(userId, registration.identity.logoFile, "logos").then(countUpload(registration.identity.logoFile)),
    uploadBusinessFile(userId, registration.identity.bannerFile, "banners").then(countUpload(registration.identity.bannerFile)),
    uploadBusinessDocumentRequirements(userId, registration.trustPayout, documentRequirements, () => {
      report({ stage: "uploading", done: ++uploadsDone, total: uploadTotal });
    }),
  ]);
  report({ stage: "creating", total: uploadTotal });

  const submittedDocuments = documentUploads.some((document) => document.stored);
  const businessPayload = {
    user_id: userId,
    business_kind: registration.identity.businessKind || "retail",
    business_name: registration.identity.businessName.trim(),
    description: registration.identity.description.trim(),
    country: registration.location.country.trim(),
    country_iso: countryProfile.iso2,
    currency: countryProfile.currency.code,
    city: registration.location.city.trim(),
    address: registration.location.address.trim(),
    phone: registration.location.phone.trim(),
    whatsapp_enabled: registration.location.whatsappEnabled,
    whatsapp: registration.location.whatsapp.trim(),
    email: registration.location.email.trim(),
    website_url: registration.location.website.trim(),
    discoverable_nearby: registration.location.discoverableNearby,
    latitude: registration.location.coordinates?.latitude ?? null,
    longitude: registration.location.coordinates?.longitude ?? null,
    business_type: registration.operations.businessType,
    delivery_enabled: supportsMarketplaceFulfillment(registration.identity.businessKind) && registration.operations.deliveryEnabled,
    pickup_enabled: supportsMarketplaceFulfillment(registration.identity.businessKind) && registration.operations.pickupEnabled,
    operating_days: registration.operations.operatingDays || [],
    open_time: registration.operations.openTime || null,
    close_time: registration.operations.closeTime || null,
    vendor_profile: registration.identity.businessKind === "vendor"
      ? {
          vendorType: registration.operations.vendorType || "wholesaler",
          salesModel: registration.operations.salesModel || "wholesale",
          defaultSellingUnit: registration.operations.defaultSellingUnit || "item",
          defaultMinOrderQuantity: normalizeWholeNumber(registration.operations.defaultMinOrderQuantity, 1, 1),
          leadTimeDays: normalizeWholeNumber(registration.operations.leadTimeDays, 0),
          serviceAreas: String(registration.operations.serviceAreas || "").trim(),
          quotationEnabled: registration.operations.quotationEnabled !== false,
        }
      : {},
    logo_url: logoUrl || null,
    banner_url: bannerUrl || null,
    verification_status: submittedDocuments ? "submitted" : "not_verified",
    readiness_score: readinessScore,
    updated_at: new Date().toISOString(),
  };

  let { data: business, error } = await supabase.from("marketplace_businesses").insert(businessPayload).select().maybeSingle();

  const optionalBusinessColumns = ["website_url", "operating_days", "country_iso", "currency", "business_kind", "vendor_profile"];
  const missingBusinessColumns = error
    ? optionalBusinessColumns.filter((column) => isMissingColumn(error, column))
    : [];

  if (error && missingBusinessColumns.length) {
    if (
      registration.identity.businessKind === "vendor"
      && missingBusinessColumns.some((column) => ["business_kind", "vendor_profile"].includes(column))
    ) {
      throw new Error("Vendor registration requires the latest UrMall database migration.");
    }

    const fallbackPayload = { ...businessPayload };
    missingBusinessColumns.forEach((column) => delete fallbackPayload[column]);
    const fallback = await supabase.from("marketplace_businesses").insert(fallbackPayload).select().maybeSingle();
    business = fallback.data;
    error = fallback.error;
  }

  if (error) throw new Error(error.message);

  // The business row exists from here on. Categories, branches, payout and
  // documents are separate writes: if any of them fails, the half-made
  // business is removed again so the seller can simply submit once more
  // (otherwise "You already have this business type" blocked the retry).
  try {
    await supabase.from("marketplace_business_categories").delete().eq("business_id", business.id);
    // Only shops and vendors have categories; a restaurant or real-estate
    // draft that once held categories must not save them.
    if (usesMarketplaceCategories(registration.identity.businessKind) && registration.identity.categories.length) {
      const { error: categoryError } = await supabase.from("marketplace_business_categories").insert(
        registration.identity.categories.map((category) => ({ business_id: business.id, category })),
      );
      if (categoryError) throw new Error(categoryError.message);
    }

    await saveBusinessLocations(business.id, registration);

    const payoutPayload = registration.trustPayout.skipped
      ? {
          business_id: business.id,
          method_type: "skipped",
          kunthai_money_connected: false,
          bank_name: "",
          account_number_mask: "",
          account_name: "",
          skipped: true,
        }
      : {
          business_id: business.id,
          method_type: registration.trustPayout.connectKunThaiMoney ? "kunthai_money" : "bank",
          kunthai_money_connected: registration.trustPayout.connectKunThaiMoney,
          bank_name: registration.trustPayout.bankName.trim(),
          account_number_mask: registration.trustPayout.accountNumber
            ? `**** ${registration.trustPayout.accountNumber.slice(-4)}`
            : "",
          account_name: registration.trustPayout.accountName.trim(),
          skipped: false,
        };

    const { error: payoutError } = await supabase
      .from("marketplace_payout_methods")
      .upsert(payoutPayload, { onConflict: "business_id" });
    if (payoutError) throw new Error(payoutError.message);

    await insertBusinessDocumentRows(buildBusinessDocumentRows(business.id, documentUploads));
  } catch (setupError) {
    await Promise.resolve(supabase.rpc("delete_my_marketplace_business", { target_business_id: business.id })).catch(() => {});
    invalidateRegisteredBusinessesCache();
    throw setupError;
  }

  await supabase.from("marketplace_activities").insert({
    business_id: business.id,
    activity_type: "product",
    title: "Business profile created",
    description: `${business.business_name} was registered as a seller business.`,
    status: "completed",
    meta: "Registration",
  });

  report({ stage: "finishing", total: uploadTotal });
  await setActiveRegisteredBusiness(business.id);
  return readRegisteredBusiness({ fresh: true });
}

export async function updateRegisteredBusinessProfile(updates) {
  invalidateRegisteredBusinessesCache();
  const currentBusiness = await readRegisteredBusiness();
  if (!currentBusiness?.id) {
    throw new Error("No registered business profile was found.");
  }
  const delegatedAdmin = currentBusiness.role === "admin";
  if (delegatedAdmin && !currentBusiness.adminResponsibilities?.editBusiness) {
    throw new Error("The business owner has not assigned you responsibility for editing business information.");
  }

  const userId = await getCurrentUserId();
  const registration = {
    identity: {
      ...currentBusiness.identity,
      ...(updates.identity || {}),
      logoFile: updates.identity?.logoFile || null,
      bannerFile: updates.identity?.bannerFile || null,
      businessKind: updates.identity?.businessKind || currentBusiness.businessKind || "retail",
    },
    location: {
      ...currentBusiness.location,
      ...(updates.location || {}),
    },
    operations: {
      ...currentBusiness.operations,
      ...(updates.operations || {}),
    },
    trustPayout: {
      ...currentBusiness.trustPayout,
      ...(updates.trustPayout || {}),
      idDocumentFile: updates.trustPayout?.idDocumentFile || null,
      businessDocumentFile: updates.trustPayout?.businessDocumentFile || null,
    },
  };
  // A new address, city or country moves the store, so the old map pin no
  // longer matches it. Settings pages edit the text without a map: the pin is
  // cleared (as the registration wizard's updateSection does) unless sent.
  const nextLocation = updates.location || {};
  const movedLocation = ["address", "city", "country"].some((field) =>
    Object.prototype.hasOwnProperty.call(nextLocation, field)
      && String(nextLocation[field] || "").trim() !== String(currentBusiness.location?.[field] || "").trim());
  if (movedLocation && !Object.prototype.hasOwnProperty.call(nextLocation, "coordinates")) {
    registration.location.coordinates = null;
  }
  const countryProfile = getActiveCountryProfile(registration.location.country || registration.location.countryIso);
  const documentRequirements = getUrMallDocumentRequirements({
    country: registration.location.country,
    countryCode: registration.location.countryIso || countryProfile.iso2,
  });
  const [logoUrl, bannerUrl, documentUploads] = await Promise.all([
    uploadBusinessFile(userId, registration.identity.logoFile, "logos"),
    uploadBusinessFile(userId, registration.identity.bannerFile, "banners"),
    uploadBusinessDocumentRequirements(userId, registration.trustPayout, documentRequirements),
  ]);

  const businessPayload = {
    business_kind: registration.identity.businessKind || currentBusiness.businessKind || "retail",
    business_name: registration.identity.businessName.trim(),
    description: registration.identity.description.trim(),
    country: registration.location.country.trim(),
    country_iso: countryProfile.iso2,
    currency: countryProfile.currency.code,
    city: registration.location.city.trim(),
    address: registration.location.address.trim(),
    phone: registration.location.phone.trim(),
    whatsapp_enabled: Boolean(registration.location.whatsappEnabled),
    whatsapp: registration.location.whatsapp.trim(),
    email: registration.location.email.trim(),
    website_url: registration.location.website.trim(),
    discoverable_nearby: Boolean(registration.location.discoverableNearby),
    latitude: registration.location.coordinates?.latitude ?? null,
    longitude: registration.location.coordinates?.longitude ?? null,
    business_type: registration.operations.businessType || "both",
    delivery_enabled: supportsMarketplaceFulfillment(registration.identity.businessKind) && Boolean(registration.operations.deliveryEnabled),
    pickup_enabled: supportsMarketplaceFulfillment(registration.identity.businessKind) && Boolean(registration.operations.pickupEnabled),
    operating_days: registration.operations.operatingDays || [],
    open_time: registration.operations.openTime || null,
    close_time: registration.operations.closeTime || null,
    vendor_profile: registration.identity.businessKind === "vendor"
      ? {
          vendorType: registration.operations.vendorType || "wholesaler",
          salesModel: registration.operations.salesModel || "wholesale",
          defaultSellingUnit: registration.operations.defaultSellingUnit || "item",
          defaultMinOrderQuantity: normalizeWholeNumber(registration.operations.defaultMinOrderQuantity, 1, 1),
          leadTimeDays: normalizeWholeNumber(registration.operations.leadTimeDays, 0),
          serviceAreas: String(registration.operations.serviceAreas || "").trim(),
          quotationEnabled: registration.operations.quotationEnabled !== false,
        }
      : {},
    logo_url: logoUrl || currentBusiness.identity.logoUrl || null,
    banner_url: bannerUrl || currentBusiness.identity.bannerUrl || null,
    readiness_score: calculateReadinessScore(registration),
    updated_at: new Date().toISOString(),
  };

  let { error } = await supabase
    .from("marketplace_businesses")
    .update(businessPayload)
    .eq("id", currentBusiness.id);

  const optionalBusinessColumns = ["website_url", "operating_days", "country_iso", "currency", "business_kind", "vendor_profile"];
  const missingBusinessColumns = error
    ? optionalBusinessColumns.filter((column) => isMissingColumn(error, column))
    : [];

  if (error && missingBusinessColumns.length) {
    if (
      registration.identity.businessKind === "vendor"
      && missingBusinessColumns.some((column) => ["business_kind", "vendor_profile"].includes(column))
    ) {
      throw new Error("Vendor profiles require the latest UrMall database migration.");
    }

    const fallbackPayload = { ...businessPayload };
    missingBusinessColumns.forEach((column) => delete fallbackPayload[column]);
    const fallback = await supabase
      .from("marketplace_businesses")
      .update(fallbackPayload)
      .eq("id", currentBusiness.id);
    error = fallback.error;
  }

  if (error) throw new Error(error.message);

  if (updates.identity?.categories) {
    await supabase.from("marketplace_business_categories").delete().eq("business_id", currentBusiness.id);
    const categories = usesMarketplaceCategories(registration.identity.businessKind)
      ? registration.identity.categories.filter(Boolean)
      : [];
    if (categories.length) {
      const { error: categoryError } = await supabase.from("marketplace_business_categories").insert(
        categories.map((category) => ({ business_id: currentBusiness.id, category })),
      );
      if (categoryError) throw new Error(categoryError.message);
    }
  }

  await saveBusinessLocations(currentBusiness.id, registration);

  // Delegated editors may change public business information, but financial
  // payout details and verification documents always remain owner-only.
  if (delegatedAdmin) return announceBusinessUpdated(await readRegisteredBusiness({ fresh: true }));

  const payoutPayload = registration.trustPayout.skipped
    ? {
        business_id: currentBusiness.id,
        method_type: "skipped",
        kunthai_money_connected: false,
        bank_name: "",
        account_number_mask: "",
        account_name: "",
        skipped: true,
      }
    : {
        business_id: currentBusiness.id,
        method_type: registration.trustPayout.connectKunThaiMoney ? "kunthai_money" : "bank",
        kunthai_money_connected: Boolean(registration.trustPayout.connectKunThaiMoney),
        bank_name: registration.trustPayout.bankName?.trim?.() || "",
        account_number_mask: registration.trustPayout.accountNumber
          ? `**** ${String(registration.trustPayout.accountNumber).slice(-4)}`
          : currentBusiness.trustPayout.accountNumber || "",
        account_name: registration.trustPayout.accountName?.trim?.() || "",
        skipped: false,
      };

  const { error: payoutError } = await supabase
    .from("marketplace_payout_methods")
    .upsert(payoutPayload, { onConflict: "business_id" });
  if (payoutError) throw new Error(payoutError.message);

  await insertBusinessDocumentRows(buildBusinessDocumentRows(currentBusiness.id, documentUploads));

  return announceBusinessUpdated(await readRegisteredBusiness({ fresh: true }));
}

// A new logo ("main") or cover ("cover") picked from the picture itself: only
// that picture is saved, at once. Row level security lets the owner, and an
// admin trusted with editing the business, change it.
export async function saveBusinessPicture(businessId, field, picked) {
  if (!businessId || !picked) throw new Error("Choose a picture.");
  const userId = await getCurrentUserId();
  const url = await uploadBusinessFile(userId, picked, field === "cover" ? "banners" : "logos");
  const { data, error } = await supabase
    .from("marketplace_businesses")
    .update({ [field === "cover" ? "banner_url" : "logo_url"]: url, updated_at: new Date().toISOString() })
    .eq("id", businessId)
    .select("id")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("You can't change this picture.");
  invalidateRegisteredBusinessesCache();
  announceBusinessUpdated({ id: businessId });
  return url;
}

// Tells the overview, dashboard business list, header and switcher to reload
// the saved profile. Sent after the fresh read so listeners get the new data.
function announceBusinessUpdated(business) {
  if (typeof window !== "undefined" && business?.id) {
    window.dispatchEvent(new CustomEvent(MARKETPLACE_BUSINESS_UPDATED_EVENT, { detail: { businessId: business.id } }));
  }
  return business;
}

function readinessItem(key, label, complete) {
  return { key, label, complete: Boolean(complete) };
}

export function getReadinessChecklist(registration = INITIAL_REGISTRATION) {
  const identity = registration.identity || INITIAL_REGISTRATION.identity;
  const location = registration.location || INITIAL_REGISTRATION.location;
  const operations = registration.operations || INITIAL_REGISTRATION.operations;
  const trustPayout = registration.trustPayout || INITIAL_REGISTRATION.trustPayout;
  const categories = Array.isArray(identity.categories) ? identity.categories : [];
  const usesCategories = usesMarketplaceCategories(identity.businessKind);
  const usesFulfillment = supportsMarketplaceFulfillment(identity.businessKind);
  const vendorOperations = identity.businessKind === "vendor";
  const documentChecks = getUrMallDocumentRequirements({
    country: location.country,
    countryCode: location.countryIso,
  }).map((requirement) => readinessItem(
    `document-${requirement.key}`,
    `${formatDocumentRequirementLabel(requirement)} document`,
    trustPayout[requirement.fileField] || trustPayout[requirement.nameField],
  ));

  return [
    readinessItem("business-name", "Business name", identity.businessName),
    readinessItem("categories", vendorOperations ? "Supply categories" : "Retail categories", !usesCategories || categories.length > 0),
    readinessItem("description", "Business description", identity.description),
    readinessItem("logo", "Business logo", identity.logoFile || identity.logoUrl || identity.logoName),
    readinessItem("country", "Country", location.country),
    readinessItem("city", "City or district", location.city),
    readinessItem("address", "Street address or landmark", location.address),
    readinessItem("phone", "Business phone number", location.phone),
    readinessItem("coordinates", "Map location pin", location.coordinates),
    readinessItem("business-type", "Business type", operations.businessType),
    readinessItem("vendor-type", "Vendor type", !vendorOperations || operations.vendorType),
    readinessItem("selling-unit", "Default selling unit", !vendorOperations || operations.defaultSellingUnit),
    readinessItem("minimum-order", "Minimum order quantity", !vendorOperations || Number(operations.defaultMinOrderQuantity) >= 1),
    readinessItem("lead-time", "Supply lead time", !vendorOperations || Number(operations.leadTimeDays) >= 0),
    readinessItem(
      "fulfillment",
      "Delivery or pickup option",
      !usesFulfillment || operations.deliveryEnabled || operations.pickupEnabled,
    ),
    readinessItem("open-time", "Opening time", operations.openTime),
    readinessItem("close-time", "Closing time", operations.closeTime),
    ...documentChecks,
  ];
}

export function calculateReadinessScore(registration) {
  const checks = getReadinessChecklist(registration);

  const complete = checks.filter((item) => item.complete).length;
  return Math.round((complete / checks.length) * 100);
}
