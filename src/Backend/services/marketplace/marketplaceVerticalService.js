import supabase from "../../lib/supabaseClient";
import { photoPreviewCode, uploadSmallCopy } from "../../lib/smallImageCopy";
import { removePublicFiles, uploadPublicFile } from "../../lib/publicMediaStore.js";
import { parsePublicMediaUrl } from "../../lib/publicMediaUrl.js";
import { withPreviewCode } from "../../lib/photoPreviewModel";
import { isMissingTable } from "../explore/errors";
import { assertNotOwnBusiness, toSelfActionError } from "../selfActionGuard";
import { optimizeImageFile } from "./imageOptimization";
import { getMarketplaceBusinessDay } from "./marketplaceBusinessDay";
import { availableListings, readSharedListing } from "./verticalListings";
import { assertPromotionTargeting, normalizeCountrySelection, promotionReachesCountry } from "../regions/promotionTargeting";
import { getActiveCountryProfile } from "../../../data/globalCountryProfiles";
import { uiText } from "../../../i18n/index.js";
import { MAX_EXTRA_IMAGE_COUNT, MAX_VERTICAL_VIDEO_BYTES, validateVerticalMediaPackage } from "./verticalMediaValidation";
import { withClipFragment } from "../media/videoClipUrl";
import { prepareVideoOnce } from "../media/prepareVideoOnce";
import { holdEarlyUploads, startEarlyUpload, uploadOnce } from "../media/earlyUpload";
import { assertBusinessCapacity, parseBusinessPlanError } from "../businessSubscriptionService";
import { invalidateRegisteredBusinessesCache, readCachedActiveRegisteredBusinessId } from "./sellerRegistrationService";
import { regionSelectionIds } from "../regions/regionModel";
import { selectRegionScopedPromotions } from "../regions/regionService";
import { isPromotionLive } from "./productPromotionState";
import { alreadyBoostedError } from "./promotionAlreadyActive";
import {
  assertVisibilityCreditsAvailable,
  MINIMUM_VISIBILITY_CREDITS,
  normalizeVisibilityCreditSpend,
} from "../visibilityCreditService";

const BUSINESS_SELECT = "id,business_name,business_kind,description,city,country,country_iso,currency,address,phone,whatsapp_enabled,whatsapp,email,website_url,logo_url,banner_url,vertical_video_url,latitude,longitude,verification_status,open_time,close_time,delivery_enabled,pickup_enabled";
export { getMarketplaceBusinessDay };

function nestedBusiness(row = {}) {
  const business = Array.isArray(row.marketplace_businesses) ? row.marketplace_businesses[0] : row.marketplace_businesses;
  return business || {};
}

function normalizeBusinessRow(row = {}) {
  const business = nestedBusiness(row);
  return {
    ...row,
    // `description` below is the business's own; the meal, room or property
    // keeps its listing description here so buyers and KAI see what the
    // seller wrote for that listing.
    listingDescription: typeof row.description === "string" ? row.description : "",
    businessId: row.business_id,
    businessName: business.business_name || "UrMall business",
    businessKind: business.business_kind || "retail",
    city: row.city || business.city || "",
    country: business.country || "",
    countryIso: business.country_iso || "",
    currency: business.currency || "",
    address: row.address || business.address || "",
    phone: business.phone || "",
    whatsappEnabled: Boolean(business.whatsapp_enabled),
    whatsapp: business.whatsapp || "",
    email: business.email || "",
    website: business.website_url || "",
    description: business.description || "",
    logoUrl: business.logo_url || "",
    bannerUrl: business.banner_url || "",
    latitude: business.latitude ?? null,
    longitude: business.longitude ?? null,
    videoUrl: row.video_url || business.vertical_video_url || "",
    verificationStatus: business.verification_status || "pending",
    deliveryEnabled: Boolean(business.delivery_enabled),
    pickupEnabled: Boolean(business.pickup_enabled),
  };
}

function throwOrEmpty(error, message) {
  if (!error) return;
  if (isMissingTable(error)) return [];
  throw new Error(error.message || message);
}

// Where each kind of listing keeps its media.
const VERTICAL_MEDIA_FOLDERS = {
  meal: { cover: "restaurant-menu/covers", gallery: "restaurant-menu/gallery", video: "restaurant-menu/videos" },
  hotel: { cover: "hotel-gallery/covers", gallery: "hotel-gallery/images", video: "hotel-gallery/videos" },
  property: { cover: "properties/covers", gallery: "properties/gallery", video: "properties/videos" },
};

const verticalVideoKey = (folder, trimStart, trimEnd) => `vertical:${folder}:${trimStart ?? ""}-${trimEnd ?? ""}`;

// The cover, gallery photos and video of a meal, hotel or property, sent as
// soon as they are picked while the listing is still being filled in.
// `media` is the form (cover, extra photos, video and its chosen part);
// returns the entries for useEarlyUploads.
export function verticalMediaUploads(noun, media = {}) {
  const folders = VERTICAL_MEDIA_FOLDERS[noun];
  if (!folders) return [];
  const businessId = readCachedActiveRegisteredBusinessId() || "listing";
  const photo = (folder) => (file) =>
    startEarlyUpload(file, `vertical:${folder}`, () => sendMarketplaceVerticalImage(file, businessId, folder));
  const { videoFile, videoTrimStart, videoTrimEnd } = media;
  return [
    [media.coverImageFile, photo(folders.cover)],
    ...Array.from(media.extraImageFiles || []).map((file) => [file, photo(folders.gallery)]),
    [videoFile, (file) => startEarlyUpload(file, verticalVideoKey(folders.video, videoTrimStart, videoTrimEnd), () =>
      sendVerticalClip(file, businessId, folders.video, videoTrimStart, videoTrimEnd)), `${videoTrimStart ?? ""}-${videoTrimEnd ?? ""}`],
  ];
}

export async function uploadMarketplaceVerticalImage(file, businessId, folder = "verticals") {
  if (!file) return "";
  return uploadOnce(file, `vertical:${folder}`, () => sendMarketplaceVerticalImage(file, businessId, folder));
}

async function sendMarketplaceVerticalImage(file, businessId, folder) {
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData?.user?.id) throw new Error("Sign in before uploading business images.");
  // Downscale + re-encode before upload to keep Storage and Egress down.
  const optimized = await optimizeImageFile(file, "product");
  const extension = optimized.name?.split(".").pop() || "jpg";
  const path = withPreviewCode(`${userData.user.id}/${folder}/${businessId}/${Date.now()}-${crypto.randomUUID()}.${extension}`, await photoPreviewCode(optimized));
  let publicUrl;
  try {
    publicUrl = await uploadPublicFile("marketplace-business-media", path, optimized, { cacheControl: "31536000", contentType: optimized.type || undefined, upsert: false });
  } catch (error) {
    throw new Error(error?.message || "Unable to upload this image.");
  }
  uploadSmallCopy("marketplace-business-media", path, optimized, publicUrl);
  return publicUrl;
}

export async function uploadMarketplaceVerticalVideo(file, businessId, folder = "vertical-videos") {
  if (!file) return "";
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData?.user?.id) throw new Error("Sign in before uploading a business video.");
  const extension = file.name?.split(".").pop() || "mp4";
  const path = `${userData.user.id}/${folder}/${businessId}/${Date.now()}-${crypto.randomUUID()}.${extension}`;
  try {
    return await uploadPublicFile("marketplace-business-media", path, file, { cacheControl: "31536000", contentType: file.type || "video/mp4", upsert: false });
  } catch (error) {
    throw new Error(error?.message || "Unable to upload this video.");
  }
}

// In the app the video is compressed on the phone first (just the trimmed
// part, 720p at ~1.2 Mbps); otherwise the original plus the chosen window, as
// on Explore.
async function sendVerticalClip(file, businessId, folder, trimStart, trimEnd) {
  const prepared = await prepareVideoOnce(file, { trimStart, trimEnd, maxBytes: MAX_VERTICAL_VIDEO_BYTES, profile: "product" });
  if (Number(prepared.file?.size || 0) >= MAX_VERTICAL_VIDEO_BYTES) {
    throw Object.assign(new Error("This video could not be made small enough to add. Trim a shorter part and try again."), { code: "MEDIA_TOO_LARGE" });
  }
  const publicUrl = await uploadMarketplaceVerticalVideo(prepared.file, businessId, folder);
  return { publicUrl, trimStart: prepared.trimStart, trimEnd: prepared.trimEnd };
}

// Uploads what the seller picked and keeps the rest of the listing's current
// media (`existing`): a new gallery photo or video added while editing no
// longer wipes the cover, the other photos or the video.
async function uploadVerticalMediaPackage(businessId, input, folders, onProgress, existing = {}) {
  holdEarlyUploads([input.coverImageFile, ...Array.from(input.extraImageFiles || []), input.videoFile]);
  onProgress?.("cover");
  const coverUrl = input.coverImageFile
    ? await uploadMarketplaceVerticalImage(input.coverImageFile, businessId, folders.cover)
    : existing.cover || "";
  onProgress?.("gallery");
  const extraUrls = (existing.gallery || []).filter(Boolean).slice(0, MAX_EXTRA_IMAGE_COUNT);
  for (const file of Array.from(input.extraImageFiles || [])) {
    if (extraUrls.length >= MAX_EXTRA_IMAGE_COUNT) break;
    extraUrls.push(await uploadMarketplaceVerticalImage(file, businessId, folders.gallery));
  }
  onProgress?.("video");
  let videoUrl = existing.video || "";
  if (input.videoFile) {
    const { videoFile, videoTrimStart, videoTrimEnd } = input;
    const sent = await uploadOnce(videoFile, verticalVideoKey(folders.video, videoTrimStart, videoTrimEnd), () =>
      sendVerticalClip(videoFile, businessId, folders.video, videoTrimStart, videoTrimEnd));
    videoUrl = withClipFragment(sent.publicUrl, sent.trimStart, sent.trimEnd);
  }
  return [coverUrl, extraUrls, videoUrl];
}

export async function fetchRestaurantMenu(businessId, dayOfWeek = new Date().getDay()) {
  let query = supabase.from("marketplace_restaurant_menu_items").select("*").eq("business_id", businessId).order("sort_order").order("created_at");
  // A meal shows for a given weekday when it is marked available every day, or
  // when that weekday is one of its selected available_days.
  if (Number.isInteger(dayOfWeek)) query = query.or(`available_everyday.eq.true,available_days.cs.{${dayOfWeek}}`);
  const { data, error } = await query;
  const fallback = throwOrEmpty(error, "Unable to load this restaurant menu.");
  return fallback || data || [];
}

// A menu row is served on a weekday when it is available every day or that
// weekday is one of its selected days. Falls back to the legacy day_of_week for
// rows saved before multi-day availability existed.
export function menuItemServedOnDay(row, dayOfWeek) {
  if (!row) return false;
  if (row.available_everyday) return true;
  if (Array.isArray(row.available_days) && row.available_days.length) {
    return row.available_days.map(Number).includes(Number(dayOfWeek));
  }
  return Number(row.day_of_week) === Number(dayOfWeek);
}

// Resolve the availability part of the payload: every-day (default) clears the
// day list; specific-days requires at least one valid weekday and re-anchors the
// legacy day_of_week to the first selected day.
function normalizeMenuAvailability(input = {}) {
  const everyday = input.available_everyday !== false;
  if (everyday) return { available_everyday: true, available_days: [] };
  const days = Array.from(new Set(
    (Array.isArray(input.available_days) ? input.available_days : [])
      .map(Number)
      .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6),
  )).sort((a, b) => a - b);
  if (!days.length) throw new Error("Pick at least one day, or make the meal available every day.");
  return { available_everyday: false, available_days: days, day_of_week: days[0] };
}

export async function saveRestaurantMenuItem(businessId, input = {}, onProgress) {
  onProgress?.("prepare");
  if (!input.id) await assertBusinessCapacity("urmall", businessId, "products", 1);
  const hasNewMedia = Boolean(input.coverImageFile || input.videoFile || Array.from(input.extraImageFiles || []).length);
  const existingMeal = { cover: input.image_url || "", gallery: input.image_urls || [], video: input.video_url || "" };
  if (!input.id || hasNewMedia) await validateVerticalMediaPackage({ ...input, coverImageUrl: input.coverImageUrl || existingMeal.cover });
  const [imageUrl, imageUrls, videoUrl] = hasNewMedia || !input.id
    ? await uploadVerticalMediaPackage(businessId, input, VERTICAL_MEDIA_FOLDERS.meal, onProgress, input.id ? existingMeal : {})
    : [input.image_url || "", input.image_urls || [], input.video_url || ""];
  onProgress?.("save");
  const payload = {
    business_id: businessId,
    day_of_week: Number(input.day_of_week),
    meal_period: input.meal_period || "all_day",
    name: String(input.name || "").trim(),
    description: String(input.description || "").trim(),
    price: Number(input.price || 0),
    image_url: imageUrl || null,
    image_urls: imageUrls,
    video_url: videoUrl,
    preparation_minutes: Number(input.preparation_minutes || 20),
    available: input.available !== false,
    ...normalizeMenuAvailability(input),
    updated_at: new Date().toISOString(),
  };
  if (!payload.name) throw new Error("Add the menu item name.");
  const query = input.id
    ? supabase.from("marketplace_restaurant_menu_items").update(payload).eq("id", input.id).eq("business_id", businessId)
    : supabase.from("marketplace_restaurant_menu_items").insert(payload);
  const { data, error } = await query.select().single();
  if (error) throw parseBusinessPlanError(error);
  return data;
}

export async function toggleRestaurantMenuItem(item, available) {
  const { error } = await supabase.from("marketplace_restaurant_menu_items").update({ available, updated_at: new Date().toISOString() }).eq("id", item.id);
  if (error) throw new Error(error.message || "Unable to update menu availability.");
}

// A trimmed video's URL carries its window ("#t=…"); the file is the part
// before it (parsePublicMediaUrl drops it). Supabase or R2 address.
async function removeMarketplaceMedia(urls = []) {
  const own = Array.from(new Set(urls.filter((url) => parsePublicMediaUrl(url)?.bucket === "marketplace-business-media")));
  if (!own.length) return;
  await removePublicFiles(own);
}

export async function deleteRestaurantMenuItem(item) {
  const { error } = await supabase.from("marketplace_restaurant_menu_items").delete().eq("id", item.id).eq("business_id", item.business_id);
  if (error) throw new Error(error.message || "Unable to delete this meal.");
  await removeMarketplaceMedia([item.image_url, ...(item.image_urls || []), item.video_url]);
}

export async function fetchHotelWorkspace(businessId) {
  const [imagesResult, roomsResult, businessResult] = await Promise.all([
    supabase.from("marketplace_hotel_images").select("*").eq("business_id", businessId).order("is_cover", { ascending: false }).order("sort_order"),
    supabase.from("marketplace_hotel_rooms").select("*").eq("business_id", businessId).order("nightly_rate"),
    supabase.from("marketplace_businesses").select("vertical_video_url").eq("id", businessId).maybeSingle(),
  ]);
  const imagesFallback = throwOrEmpty(imagesResult.error, "Unable to load hotel images.");
  const roomsFallback = throwOrEmpty(roomsResult.error, "Unable to load hotel rooms.");
  return { images: imagesFallback || imagesResult.data || [], rooms: roomsFallback || roomsResult.data || [], videoUrl: businessResult.data?.vertical_video_url || "" };
}

export async function saveHotelMediaPackage(businessId, input = {}, onProgress) {
  onProgress?.("prepare");
  await validateVerticalMediaPackage(input);
  const [coverUrl, extraUrls, videoUrl] = await uploadVerticalMediaPackage(businessId, input, VERTICAL_MEDIA_FOLDERS.hotel, onProgress);
  onProgress?.("save");
  const rows = [coverUrl, ...extraUrls].map((imageUrl, index) => ({
    business_id: businessId,
    image_url: imageUrl,
    caption: index === 0 ? "Hotel cover" : `Hotel image ${index}`,
    is_cover: index === 0,
    sort_order: index * 10,
  }));
  const { error: imageError } = await supabase.from("marketplace_hotel_images").insert(rows);
  if (imageError) throw new Error(imageError.message || "Unable to save hotel images.");
  const { error: videoError } = await supabase.from("marketplace_businesses").update({ vertical_video_url: videoUrl, updated_at: new Date().toISOString() }).eq("id", businessId);
  if (videoError) throw new Error(videoError.message || "Unable to save the hotel video.");
  invalidateRegisteredBusinessesCache();
  return { coverUrl, extraUrls, videoUrl };
}

export async function addHotelImage(businessId, file, caption = "") {
  const imageUrl = await uploadMarketplaceVerticalImage(file, businessId, "hotel-gallery");
  const { count } = await supabase.from("marketplace_hotel_images").select("id", { count: "exact", head: true }).eq("business_id", businessId);
  const { data, error } = await supabase.from("marketplace_hotel_images").insert({
    business_id: businessId,
    image_url: imageUrl,
    caption: String(caption || "").trim(),
    is_cover: Number(count || 0) === 0,
    sort_order: Number(count || 0) * 10,
  }).select().single();
  if (error) throw new Error(error.message || "Unable to add this hotel image.");
  return data;
}

export async function deleteHotelImage(image) {
  const { error } = await supabase.from("marketplace_hotel_images").delete().eq("id", image.id).eq("business_id", image.business_id);
  if (error) throw new Error(error.message || "Unable to delete this hotel image.");
  await removeMarketplaceMedia([image.image_url]);
}

export async function deleteHotelVideo(businessId, videoUrl) {
  const { error } = await supabase.from("marketplace_businesses").update({ vertical_video_url: null, updated_at: new Date().toISOString() }).eq("id", businessId);
  if (error) throw new Error(error.message || "Unable to delete this hotel video.");
  invalidateRegisteredBusinessesCache();
  await removeMarketplaceMedia([videoUrl]);
}

export async function saveHotelRoom(businessId, input = {}) {
  const imageUrls = [...(input.image_urls || [])];
  if (input.imageFile) imageUrls.push(await uploadMarketplaceVerticalImage(input.imageFile, businessId, "hotel-rooms"));
  const payload = {
    business_id: businessId,
    name: String(input.name || "").trim(),
    description: String(input.description || "").trim(),
    nightly_rate: Number(input.nightly_rate || 0),
    capacity: Number(input.capacity || 1),
    rooms_available: Number(input.rooms_available || 1),
    amenities: String(input.amenitiesText || "").split(",").map((item) => item.trim()).filter(Boolean),
    image_urls: imageUrls,
    active: input.active !== false,
    updated_at: new Date().toISOString(),
  };
  if (!payload.name) throw new Error("Add a room name.");
  const query = input.id
    ? supabase.from("marketplace_hotel_rooms").update(payload).eq("id", input.id).eq("business_id", businessId)
    : supabase.from("marketplace_hotel_rooms").insert(payload);
  const { data, error } = await query.select().single();
  if (error) throw new Error(error.message || "Unable to save this room.");
  return data;
}

export async function fetchPropertyListings(businessId) {
  const { data, error } = await supabase.from("marketplace_property_listings").select("*").eq("business_id", businessId).order("updated_at", { ascending: false });
  const fallback = throwOrEmpty(error, "Unable to load property listings.");
  return fallback || data || [];
}

export async function savePropertyListing(businessId, input = {}, onProgress) {
  onProgress?.("prepare");
  if (!input.id && input.published) await assertBusinessCapacity("urmall", businessId, "products", 1);
  const hasNewMedia = Boolean(input.coverImageFile || input.videoFile || Array.from(input.extraImageFiles || []).length);
  const existingProperty = { cover: input.image_urls?.[0] || "", gallery: input.image_urls?.slice(1) || [], video: input.video_url || "" };
  if (!input.id || hasNewMedia) await validateVerticalMediaPackage({ ...input, coverImageUrl: input.coverImageUrl || existingProperty.cover });
  const [coverUrl, extraUrls, videoUrl] = hasNewMedia || !input.id
    ? await uploadVerticalMediaPackage(businessId, input, VERTICAL_MEDIA_FOLDERS.property, onProgress, input.id ? existingProperty : {})
    : [input.image_urls?.[0] || "", input.image_urls?.slice(1) || [], input.video_url || ""];
  onProgress?.("save");
  const imageUrls = [coverUrl, ...extraUrls];
  const propertyType = input.property_type || "house";
  const isLand = propertyType === "land";
  const isCommercial = propertyType === "commercial";
  const isHotel = propertyType === "hotel";
  const hasFloorArea = isCommercial || isHotel;
  const numberOrNull = (value) => {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : null;
  };
  // Coordinates may be negative (e.g. western/southern hemispheres) or zero, so
  // they only need to be finite — not positive like sizes/counts.
  const coordinateOrNull = (value) => {
    if (value === "" || value === null || value === undefined) return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  };
  const payload = {
    business_id: businessId,
    title: String(input.title || "").trim(),
    description: String(input.description || "").trim(),
    purpose: input.purpose || "rent",
    property_type: propertyType,
    price: Number(input.price || 0),
    rent_period: input.purpose === "rent" ? input.rent_period || "month" : null,
    // Type-specific attributes: only the fields that apply to the chosen type
    // are stored; the rest are cleared so a listing never carries mismatched data.
    bedrooms: isLand || isHotel ? 0 : Number(input.bedrooms || 0),
    bathrooms: isLand || isHotel ? 0 : Number(input.bathrooms || 0),
    furnished: isLand || isHotel ? false : Boolean(input.furnished),
    land_size: isLand ? numberOrNull(input.land_size) : null,
    land_size_unit: isLand ? input.land_size_unit || "plots" : null,
    floor_area: hasFloorArea ? numberOrNull(input.floor_area) : null,
    floor_area_unit: hasFloorArea ? input.floor_area_unit || "sqm" : null,
    rooms: isHotel ? Number(input.rooms || 0) : 0,
    star_rating: isHotel ? numberOrNull(input.star_rating) : null,
    parking_spaces: isLand ? 0 : Number(input.parking_spaces || 0),
    address: String(input.address || "").trim(),
    city: String(input.city || "").trim(),
    latitude: coordinateOrNull(input.latitude),
    longitude: coordinateOrNull(input.longitude),
    image_urls: imageUrls,
    video_url: videoUrl,
    amenities: String(input.amenitiesText || "").split(",").map((item) => item.trim()).filter(Boolean),
    availability_status: input.availability_status || "available",
    authorization_status: "verified",
    published: Boolean(input.published),
    updated_at: new Date().toISOString(),
  };
  if (!payload.title || !payload.address) throw new Error("Add the property title and location.");
  const data = await writePropertyListing(businessId, input.id, payload);
  return data;
}

const TYPED_PROPERTY_COLUMNS = ["land_size", "land_size_unit", "floor_area", "floor_area_unit", "parking_spaces", "rooms", "star_rating"];

// Saves the listing, and if the typed-attribute columns are not present yet
// (migration not applied), retries once without them so the core listing still
// saves instead of failing outright.
async function writePropertyListing(businessId, id, payload) {
  const run = (body) => {
    const query = id
      ? supabase.from("marketplace_property_listings").update(body).eq("id", id).eq("business_id", businessId)
      : supabase.from("marketplace_property_listings").insert(body);
    return query.select().single();
  };
  const { data, error } = await run(payload);
  if (!error) return data;
  const message = String(error.message || "");
  const missingTypedColumn = TYPED_PROPERTY_COLUMNS.some((column) => message.includes(column));
  if (missingTypedColumn) {
    const fallback = { ...payload };
    TYPED_PROPERTY_COLUMNS.forEach((column) => delete fallback[column]);
    const retry = await run(fallback);
    if (!retry.error) return retry.data;
    throw parseBusinessPlanError(retry.error);
  }
  throw parseBusinessPlanError(error);
}

export async function deletePropertyListing(item) {
  const { error } = await supabase.from("marketplace_property_listings").delete().eq("id", item.id).eq("business_id", item.business_id);
  if (error) throw new Error(error.message || "Unable to delete this property.");
  await removeMarketplaceMedia([...(item.image_urls || []), item.video_url]);
}

// Buyer-facing catalog for one vertical seller's profile. Retail sellers keep
// using fetchSellerCatalog (products); a restaurant, hotel or property seller
// has no products at all, so their profile lists live menu items, bookable
// rooms or published listings instead. The business row is joined so a tapped
// listing opens the same vertical detail the discovery feed uses.
export async function fetchSellerVerticalCatalog(businessId, vertical) {
  const empty = { meals: [], properties: [], hotel: null };
  if (!businessId) return empty;
  const select = `*, marketplace_businesses (${BUSINESS_SELECT})`;

  if (vertical === "restaurant") {
    // Every available meal, not just today's — the profile groups them by day.
    const { data, error } = await supabase
      .from("marketplace_restaurant_menu_items")
      .select(select)
      .eq("business_id", businessId)
      .eq("available", true)
      .order("sort_order")
      .order("created_at");
    const fallback = throwOrEmpty(error, "Unable to load this restaurant menu.");
    return { ...empty, meals: (fallback || data || []).map(normalizeBusinessRow) };
  }

  if (vertical === "property") {
    const { data, error } = await supabase
      .from("marketplace_property_listings")
      .select(select)
      .eq("business_id", businessId)
      .eq("published", true)
      .eq("availability_status", "available")
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false });
    const fallback = throwOrEmpty(error, "Unable to load these property listings.");
    return { ...empty, properties: (fallback || data || []).map(normalizeBusinessRow) };
  }

  if (vertical === "hotel") {
    const [imagesResult, roomsResult] = await Promise.all([
      supabase.from("marketplace_hotel_images").select(select).eq("business_id", businessId).order("is_cover", { ascending: false }).order("sort_order"),
      supabase.from("marketplace_hotel_rooms").select(select).eq("business_id", businessId).eq("active", true).order("nightly_rate"),
    ]);
    const images = throwOrEmpty(imagesResult.error, "Unable to load this hotel.") || imagesResult.data || [];
    const rooms = throwOrEmpty(roomsResult.error, "Unable to load these rooms.") || roomsResult.data || [];
    const source = images[0] || rooms[0];
    if (!source) return empty;
    const rates = rooms.map((room) => Number(room.nightly_rate || 0)).filter((rate) => rate > 0);
    return {
      ...empty,
      hotel: {
        ...normalizeBusinessRow(source),
        id: businessId,
        images: images.map((image) => image.image_url).filter(Boolean),
        // Normalized so a tapped room opens its own detail with the hotel's
        // name, currency and contact details already attached.
        rooms: rooms.map(normalizeBusinessRow),
        fromPrice: rates.length ? Math.min(...rates) : 0,
      },
    };
  }

  return empty;
}

// The live boost of a meal or property ({ id, endsAt }), null when there is
// none, or undefined when promotions cannot be read (the database still
// refuses to charge a second boost then).
async function fetchLiveListingPromotion(listingType, listingId) {
  const column = VERTICAL_PROMOTION_FK[listingType];
  if (!column || !listingId) return null;
  const { data, error } = await supabase
    .from("marketplace_promotions")
    .select("id,status,ends_at")
    .eq(column, listingId)
    .eq("status", "active")
    .or(`ends_at.is.null,ends_at.gt.${new Date().toISOString()}`)
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) return undefined;
  const row = (data || []).find((item) => isPromotionLive(item));
  return row ? { id: row.id, endsAt: row.ends_at || null } : null;
}

// Boost a meal or property into the UrMall "Sponsored" slider using the same
// Visibility Credits wallet as retail products. `listingType` is "meal" or
// "property"; `listing` is the saved row (needs an id).
export async function promoteVerticalListing(listingType, listing, options = {}) {
  const type = String(listingType || "").toLowerCase();
  if (!["meal", "property"].includes(type)) {
    throw new Error("This listing type cannot be promoted. (code: PROMO_BAD_TYPE)");
  }
  if (!listing?.id) {
    throw new Error("Cannot promote: the listing has no saved ID yet. (code: PROMO_NO_ID)");
  }

  // Like retail: a live boost is never charged or changed again, and the
  // seller is told until when it runs. (The database only returned the live
  // boost unchanged, so the app used to say "Product is now boosted".)
  const livePromotion = await fetchLiveListingPromotion(type, listing.id);
  if (livePromotion) throw alreadyBoostedError(livePromotion);

  const creditBudget = normalizeVisibilityCreditSpend(options.credits, MINIMUM_VISIBILITY_CREDITS);
  await assertVisibilityCreditsAvailable(creditBudget);
  const audienceType = String(options.audience || "countrywide").trim() || "countrywide";
  // States/districts chosen for the boost; empty = the whole country.
  const regionIds = options.regionMode === "regions" ? regionSelectionIds(options.regions) : [];
  if (options.regionMode === "regions" && !regionIds.length) {
    throw new Error("Choose at least one state or district for this boost. (code: PROMO_NO_REGION)");
  }
  const countryIsos = options.regionMode === "countries" ? normalizeCountrySelection(options.countries) : [];
  assertPromotionTargeting({ credits: creditBudget, areas: regionIds.length, countries: Math.max(1, countryIsos.length) }, uiText);
  const multiCountry = countryIsos.length > 1;

  const { data, error } = await supabase.rpc(
    regionIds.length || multiCountry ? "create_marketplace_listing_promotion_in_regions" : "create_marketplace_listing_promotion",
    {
      p_listing_type: type,
      p_listing_id: listing.id,
      p_credit_budget: creditBudget,
      p_audience_type: audienceType,
      ...(regionIds.length ? { p_target_region_ids: regionIds } : {}),
      ...(multiCountry ? { p_target_country_isos: countryIsos } : {}),
    },
  );

  if (error && multiCountry && /p_target_country_isos|schema cache|PGRST202/i.test(`${error.code || ""} ${error.message || ""}`)) {
    throw new Error(uiText("Boosts in several countries are not available yet. Choose one country or try again later."));
  }
  if (error) throw new Error(`${error.message} (code: PROMO_RPC)`);

  if (typeof window !== "undefined") {
    // The Sponsored slider listens for products-updated; verticals listen for
    // their own event.
    window.dispatchEvent(new CustomEvent("marketplace-products-updated"));
    window.dispatchEvent(new CustomEvent("marketplace-vertical-listing-updated"));
    window.dispatchEvent(new CustomEvent("marketplace-seller-notifications-updated"));
    window.dispatchEvent(new CustomEvent("kuntai-visibility-credits-updated"));
  }
  return data;
}

// Records one organic view for a vertical listing (meal/property/room). Called
// when a buyer opens the listing detail. Best-effort: a counting failure must
// never disrupt browsing.
export async function incrementVerticalListingView(listingType, listingId) {
  const type = String(listingType || "").toLowerCase();
  if (!["meal", "property", "room"].includes(type) || !listingId) return;
  try {
    await supabase.rpc("increment_marketplace_listing_view", {
      p_listing_type: type,
      p_listing_id: listingId,
    });
  } catch {
    // Ignored on purpose.
  }
}

const VERTICAL_PROMOTION_FK = { meal: "meal_id", property: "property_id" };

// Seller-facing insights for a vertical listing, shaped to match the retail
// fetchSellerProductInsights contract so the shared ProductInsightsScreen can
// render it. Organic views come from the listing row; sales/revenue reflect
// promotion-driven results (verticals have no per-listing organic sales table).
export async function fetchVerticalListingInsights(listingType, listing) {
  const type = String(listingType || "").toLowerCase();
  if (!listing?.id || !["meal", "property", "room"].includes(type)) return null;

  const table = type === "meal"
    ? "marketplace_restaurant_menu_items"
    : type === "property"
      ? "marketplace_property_listings"
      : "marketplace_hotel_rooms";

  const promotionForeignKey = VERTICAL_PROMOTION_FK[type];
  const [listingResult, promotionsResult] = await Promise.all([
    supabase.from(table).select("*").eq("id", listing.id).maybeSingle(),
    promotionForeignKey
      ? supabase.from("marketplace_promotions").select("*").eq(promotionForeignKey, listing.id).order("created_at", { ascending: false }).limit(12)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const row = listingResult.data || listing;
  const promotions = promotionsResult.error ? [] : (promotionsResult.data || []);
  const now = Date.now();
  const views = Number(row.views || listing.views || 0);
  const promotionViews = promotions.reduce((sum, promotion) => sum + Number(promotion.views || 0), 0);
  const promotionOrders = promotions.reduce((sum, promotion) => sum + Number(promotion.orders || 0), 0);
  const promotionRevenue = promotions.reduce((sum, promotion) => sum + Number(promotion.revenue || 0), 0);
  const activePromotion = promotions.find((promotion) => {
    const endsAt = promotion.ends_at ? new Date(promotion.ends_at).getTime() : Infinity;
    return promotion.status === "active" && endsAt > now;
  }) || null;

  return {
    product: {
      id: row.id || listing.id,
      name: row.name || row.title || listing.name || listing.title || "",
      mainImageUrl: row.image_url || row.image_urls?.[0] || listing.image_url || listing.image_urls?.[0] || "",
    },
    views,
    sales: promotionOrders,
    revenue: promotionRevenue,
    stock: type === "room" ? Number(row.rooms_available || 0) : 0,
    conversionRate: views ? Math.min(100, (promotionOrders / views) * 100) : 0,
    promotionViews,
    promotionOrders,
    promotionRevenue,
    promotionCount: promotions.length,
    activePromotion,
    latestPromotion: promotions[0] || null,
  };
}

// A room booking is still a hotel stay as far as the bookings table is
// concerned; only the listing it points at is more specific.
const BOOKING_LISTING_TYPES = { hotel: "hotel", room: "hotel", property: "property" };

export async function createVerticalBooking(product, input = {}) {
  const { data: authData, error: authError } = await supabase.auth.getUser();
  const buyerId = authData?.user?.id;
  if (authError || !buyerId) throw new Error("Sign in before requesting a booking.");

  const payload = {
    business_id: product.businessId || product.seller?.id,
    buyer_id: buyerId,
    listing_id: product.id || null,
    listing_type: BOOKING_LISTING_TYPES[product.verticalType] || product.verticalType,
    listing_name: String(product.name || "").trim(),
    buyer_name: String(input.buyerName || "").trim(),
    phone: String(input.phone || "").trim(),
    start_date: input.startDate,
    end_date: input.endDate || null,
    note: String(input.note || "").trim(),
  };
  if (!payload.business_id || !["hotel", "property"].includes(payload.listing_type)) throw new Error("This listing cannot accept bookings yet.");
  if (!payload.buyer_name || !payload.phone || !payload.start_date) throw new Error("Add your name, phone number, and booking date.");
  // A business owner never books their own listing.
  await assertNotOwnBusiness(payload.business_id, buyerId);

  const { data, error } = await supabase.from("marketplace_vertical_bookings").insert(payload).select().single();
  if (error) throw toSelfActionError(new Error(error.message || "Unable to send this booking request."));
  window.dispatchEvent(new CustomEvent("marketplace-vertical-activity-updated", { detail: { businessId: payload.business_id } }));
  return data;
}

export async function fetchVerticalBusinessActivity(businessId) {
  const [reviews, messages, orders, bookings] = await Promise.all([
    supabase.from("marketplace_reviews").select("id", { count: "exact", head: true }).eq("business_id", businessId),
    supabase.from("marketplace_customer_messages").select("id", { count: "exact", head: true }).eq("business_id", businessId),
    supabase.from("marketplace_orders").select("id", { count: "exact", head: true }).eq("business_id", businessId),
    supabase.from("marketplace_vertical_bookings").select("id,listing_name,listing_type,buyer_name,phone,start_date,end_date,note,status,created_at", { count: "exact" }).eq("business_id", businessId).order("created_at", { ascending: false }).limit(8),
  ]);
  const bookingRows = isMissingTable(bookings.error) ? [] : bookings.data || [];
  return {
    reviews: Number(reviews.count || 0),
    messages: Number(messages.count || 0),
    orders: Number(orders.count || 0),
    bookings: Number(bookings.count || bookingRows.length),
    recentBookings: bookingRows,
  };
}

export function subscribeMarketplaceVerticalDiscovery(onChange) {
  const channel = supabase.channel(`marketplace-vertical-discovery-${crypto.randomUUID()}`);
  ["marketplace_restaurant_menu_items", "marketplace_hotel_images", "marketplace_hotel_rooms", "marketplace_property_listings"].forEach((table) => {
    channel.on("postgres_changes", { event: "*", schema: "public", table }, onChange);
  });
  channel.subscribe();
  return () => supabase.removeChannel(channel);
}

export function subscribeVerticalBusinessActivity(businessId, onChange) {
  const channel = supabase.channel(`marketplace-vertical-activity-${businessId}-${crypto.randomUUID()}`);
  ["marketplace_vertical_bookings", "marketplace_customer_messages", "marketplace_reviews", "marketplace_orders"].forEach((table) => {
    channel.on("postgres_changes", { event: "*", schema: "public", table, filter: `business_id=eq.${businessId}` }, onChange);
  });
  channel.subscribe();
  return () => supabase.removeChannel(channel);
}

const LISTING_COLUMNS = `*, marketplace_businesses (${BUSINESS_SELECT})`;

function mealServedToday(row) {
  const business = nestedBusiness(row);
  return menuItemServedOnDay(row, getMarketplaceBusinessDay(business.country_iso, business));
}

export async function fetchSharedMarketplaceListing(type, id) {
  const row = await readSharedListing(supabase, type, id, LISTING_COLUMNS);
  if (!row || !nestedBusiness(row).id || (type === "restaurant" && !mealServedToday(row))) return null;
  return normalizeBusinessRow(row);
}

export async function fetchMarketplaceVerticalDiscovery({ limit = 30 } = {}) {
  const [menusResult, hotelImagesResult, roomsResult, propertiesResult] = await Promise.all([
    availableListings(supabase, "restaurant", LISTING_COLUMNS).order("updated_at", { ascending: false }).limit(limit * 7),
    supabase.from("marketplace_hotel_images").select(`*, marketplace_businesses (${BUSINESS_SELECT})`).order("is_cover", { ascending: false }).order("sort_order").limit(limit * 2),
    supabase.from("marketplace_hotel_rooms").select(`*, marketplace_businesses (${BUSINESS_SELECT})`).eq("active", true).gt("rooms_available", 0).order("nightly_rate").limit(limit * 2),
    availableListings(supabase, "property", LISTING_COLUMNS).order("created_at", { ascending: false }).limit(limit),
  ]);

  const menus = (throwOrEmpty(menusResult.error, "Unable to load today's menus.") || menusResult.data || [])
    .filter(mealServedToday);
  const hotelImages = throwOrEmpty(hotelImagesResult.error, "Unable to load hotels.") || hotelImagesResult.data || [];
  const rooms = throwOrEmpty(roomsResult.error, "Unable to load hotel rooms.") || roomsResult.data || [];
  const properties = throwOrEmpty(propertiesResult.error, "Unable to load properties.") || propertiesResult.data || [];

  const imagesByBusiness = new Map();
  hotelImages.forEach((image) => {
    if (!imagesByBusiness.has(image.business_id)) imagesByBusiness.set(image.business_id, []);
    imagesByBusiness.get(image.business_id).push(image.image_url);
  });
  const hotelsByBusiness = new Map();
  hotelImages.forEach((image) => {
    if (hotelsByBusiness.has(image.business_id)) return;
    hotelsByBusiness.set(image.business_id, {
      ...normalizeBusinessRow(image),
      id: image.business_id,
      images: imagesByBusiness.get(image.business_id) || [],
      rooms: [],
      fromPrice: 0,
    });
  });
  rooms.forEach((room) => {
    const business = nestedBusiness(room);
    const current = hotelsByBusiness.get(room.business_id) || {
      ...normalizeBusinessRow(room),
      id: room.business_id,
      images: imagesByBusiness.get(room.business_id) || [],
      rooms: [],
      fromPrice: Number(room.nightly_rate || 0),
    };
    // Normalized so a room carries its hotel's name, currency and contact
    // details and can open its own detail from the hotel.
    current.rooms.push(normalizeBusinessRow(room));
    current.fromPrice = current.rooms.length === 1
      ? Number(room.nightly_rate || 0)
      : Math.min(current.fromPrice, Number(room.nightly_rate || 0));
    current.businessName = business.business_name || current.businessName;
    hotelsByBusiness.set(room.business_id, current);
  });

  return {
    restaurants: menus.map(normalizeBusinessRow),
    hotels: Array.from(hotelsByBusiness.values()),
    properties: properties.map(normalizeBusinessRow),
  };
}

function promotedVerticalAd(listingType, row, promotion = {}) {
  const imageUrl = listingType === "meal"
    ? row.image_url
    : (Array.isArray(row.image_urls) ? row.image_urls[0] : "");
  return {
    id: row.id,
    listingType,
    imageUrl: imageUrl || "",
    name: row.name || row.title || "",
    seller: {
      name: row.businessName || "UrMall business",
      city: row.city || "",
      country: row.country || "",
      countryCode: row.countryIso || "",
      latitude: row.latitude ?? null,
      longitude: row.longitude ?? null,
    },
    location: row.city || row.address || "",
    country: row.country || "",
    countryCode: row.countryIso || "",
    promotionAudience: promotion.metadata?.audienceType || "countrywide",
    promotionCredits: Number(promotion.credit_budget || 0),
    promotionCountries: Array.isArray(promotion.target_country_isos) ? promotion.target_country_isos : [],
    promotedAt: promotion.created_at || "",
    // The raw (business-normalized) row, so tapping the Sponsored card can open
    // the vertical detail via the "marketplace-open-vertical" event.
    item: row,
  };
}

// Promoted meals & properties for the UrMall Sponsored slider. Returns ad items
// shaped like promoted products ({ id, imageUrl, seller, ... }) plus a
// `listingType` and the `item` needed to open the vertical detail.
export async function fetchPromotedVerticalListings(limit = 12) {
  const nowIso = new Date().toISOString();
  // Only boosts for the whole country or for the shopper's own state/district.
  const buildQuery = (columns) => () => supabase
    .from("marketplace_promotions")
    .select(columns)
    .eq("status", "active")
    .in("listing_type", ["meal", "property"])
    .gt("ends_at", nowIso)
    .order("created_at", { ascending: false })
    .limit(Math.max(limit, 1) * 3);
  const baseColumns = "meal_id,property_id,listing_type,created_at,ends_at,status,credit_budget,metadata";
  let { data: promos, error } = await selectRegionScopedPromotions(buildQuery(`${baseColumns},target_country_isos`));
  // Before the country-targeting migration the column does not exist yet.
  if (error && /target_country_isos/i.test(error.message || "")) {
    ({ data: promos, error } = await selectRegionScopedPromotions(buildQuery(baseColumns)));
  }

  if (error || !promos?.length) return [];
  // Boosts that paid for specific countries reach only those countries.
  const viewerCountry = getActiveCountryProfile().iso2;
  promos = promos.filter((promo) => promotionReachesCountry(promo.target_country_isos, viewerCountry));
  if (!promos.length) return [];

  const order = [];
  const mealIds = [];
  const propertyIds = [];
  for (const promo of promos) {
    if (promo.listing_type === "meal" && promo.meal_id) {
      order.push({ type: "meal", id: promo.meal_id, promotion: promo });
      mealIds.push(promo.meal_id);
    } else if (promo.listing_type === "property" && promo.property_id) {
      order.push({ type: "property", id: promo.property_id, promotion: promo });
      propertyIds.push(promo.property_id);
    }
  }
  if (!mealIds.length && !propertyIds.length) return [];

  const [mealsResult, propertiesResult] = await Promise.all([
    mealIds.length
      ? availableListings(supabase, "restaurant", LISTING_COLUMNS).in("id", mealIds)
      : Promise.resolve({ data: [] }),
    propertyIds.length
      ? availableListings(supabase, "property", LISTING_COLUMNS).in("id", propertyIds)
      : Promise.resolve({ data: [] }),
  ]);

  const mealById = new Map((mealsResult.data || []).filter(mealServedToday).map((row) => [row.id, normalizeBusinessRow(row)]));
  const propertyById = new Map((propertiesResult.data || []).map((row) => [row.id, normalizeBusinessRow(row)]));

  const ads = [];
  const seen = new Set();
  for (const ref of order) {
    const key = `${ref.type}:${ref.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const row = ref.type === "meal" ? mealById.get(ref.id) : propertyById.get(ref.id);
    if (row) ads.push(promotedVerticalAd(ref.type, row, ref.promotion));
    if (ads.length >= limit) break;
  }
  return ads;
}

// A buyer vertical earns its own tab once it carries this many live items;
// below that, its inventory stays mixed into the "All" feed.
export const MARKETPLACE_PARENT_TAB_MIN_ITEMS = 150;

async function countRows(query) {
  const { count, error } = await query;
  if (error) return 0;
  return Number(count || 0);
}

export async function fetchMarketplaceParentAvailability() {
  const [shop, food, hotels, property] = await Promise.all([
    countRows(
      supabase
        .from("marketplace_products")
        .select("id", { count: "exact", head: true })
        .eq("status", "active")
        .gt("stock", 0),
    ),
    countRows(
      supabase
        .from("marketplace_restaurant_menu_items")
        .select("id", { count: "exact", head: true })
        .eq("available", true),
    ),
    countRows(
      supabase
        .from("marketplace_hotel_rooms")
        .select("id", { count: "exact", head: true })
        .eq("active", true)
        .gt("rooms_available", 0),
    ),
    countRows(
      supabase
        .from("marketplace_property_listings")
        .select("id", { count: "exact", head: true })
        .eq("published", true)
        .eq("availability_status", "available")
        .gt("expires_at", new Date().toISOString()),
    ),
  ]);

  return { shop, food, hotels, property };
}
