import { requireCountryFeature } from "../../data/globalFeatureAvailability.js";
import supabase from "../../Backend/lib/supabaseClient";
import { friendlyErrorMessage } from "../../Backend/services/friendlyErrorService";
import { cachedQuery, invalidateCache } from "../../Backend/lib/queryCache";
import { isMissingColumn, isMissingTable } from "../../Backend/services/explore/errors";
import { savedSessionUserId } from "../../Backend/services/notificationListCache";
import { OPERATOR_ACCOUNT_KEY as LEGACY_ACCOUNT_KEY } from "../../Backend/services/savedRoles.js";
import { t } from "../../i18n";
import { resolveFleetAvailability, resolveOperatorCompanyChoice, resolveOperatorWorkMode } from "../transport/operatorAvailabilityState";
import { readOperatorWorkCompany, readOperatorWorkMode, saveOperatorWorkChoice } from "../transport/operatorDashboardChoice";
import {
  formatCountryMoney,
  getActiveCountryProfile,
  getCountryCurrencyCode,
  normalizeCountryIso,
  storeDetectedCountryContext,
} from "../../data/globalCountryProfiles";
import {
  getTransportUploadFile,
  getTransportUploadName,
  getTransportUploadUrl,
  holdTransportUploads,
  toStoredTransportUpload,
  uploadTransportPublicImage,
  uploadTransportVerificationDocument,
} from "./transportPublicMediaService";
import {
  URRIDE_DOCUMENT_REQUIREMENTS,
  URRIDE_FLEET_IMAGE_REQUIREMENTS,
} from "../../data/globalDocumentRequirements";

import { NO_DOCUMENTS_ON_FILE, summarizeDocumentsOnFile } from "./operatorDocumentsOnFile";
import { operatorAlertQuery } from "./operatorAlertScope";
import { tripPatchForStep, withSavedSteps } from "../transport/shared/tripStages.js";

const DRAFT_KEY = "kuntai.transport.operatorDraft";
const DRAFT_KEY_PREFIX = `${DRAFT_KEY}.`;

const URRIDE_UPLOAD_LABELS = new Map([
  ...URRIDE_DOCUMENT_REQUIREMENTS.flatMap((requirement) => [
    [`doc-${requirement.key}`, requirement.legacyLabel || requirement.label],
    [`doc-${requirement.legacyLabel || requirement.label}`, requirement.legacyLabel || requirement.label],
  ]),
  ...URRIDE_FLEET_IMAGE_REQUIREMENTS.flatMap((requirement) => [
    [`fleet-${requirement.key}`, `Fleet photo - ${requirement.legacyLabel || requirement.label}`],
    [`fleet-${requirement.legacyLabel || requirement.label}`, `Fleet photo - ${requirement.legacyLabel || requirement.label}`],
  ]),
]);

const URRIDE_OPERATOR_PHOTO_KEYS = new Set(
  URRIDE_DOCUMENT_REQUIREMENTS
    .filter((requirement) => requirement.publicMediaRole === "operator_photo")
    .flatMap((requirement) => [
      `doc-${requirement.key}`,
      `doc-${requirement.legacyLabel || requirement.label}`,
    ]),
);

function safeParse(value) {
  try {
    return value ? JSON.parse(value) : null;
  } catch {
    return null;
  }
}

function normalizeVerification(value) {
  const map = {
    not_verified: "notVerified",
    verification_pending: "pending",
    verified: "verified",
    verified_recommended: "recommended",
    notVerified: "notVerified",
    pending: "pending",
    recommended: "recommended",
  };

  return map[value] || value || "pending";
}

function normalizeCategory(value) {
  return String(value || "Transport").toLowerCase();
}

function categorySupportsRide(category) {
  return ["transport", "both"].includes(category);
}

function categorySupportsDelivery(category) {
  return ["delivery", "both"].includes(category);
}

function normalizeFleetType(value) {
  return String(value || "Car").toLowerCase();
}

function displayCategory(value) {
  const map = { transport: "Transport", delivery: "Delivery", both: "Both" };
  return map[value] || value || "Transport";
}

function displayFleetType(value) {
  const map = { car: "Car", motorcycle: "Motorcycle", tricycle: "Tricycle" };
  return map[value] || value || "Fleet";
}

function normalizeOperatorCode(value) {
  const code = String(value || "").replace(/\D/g, "").slice(0, 5);
  return /^\d{5}$/.test(code) ? code : "";
}

function generateOperatorCode() {
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    const values = new Uint32Array(1);
    crypto.getRandomValues(values);
    return String(10000 + (values[0] % 90000));
  }

  return String(Math.floor(10000 + Math.random() * 90000));
}

// Shared with company fleets so one plate is written (and compared) the same
// way everywhere.
export function normalizePlateNumber(value) {
  return String(value || "").trim().replace(/\s+/g, " ").toUpperCase();
}

const PLACEHOLDER_PLATES = new Set(["NO-PLATE", "PLATE PENDING", "PENDING"]);

function isMissingRpc(error) {
  const text = String(error?.message || "").toLowerCase();
  return error?.code === "PGRST202" || error?.code === "42883" || text.includes("could not find the function");
}

// True when another fleet (solo or company) already uses this plate. Checked by
// the database because row security hides other operators' and companies'
// fleets. Returns null when the check is not installed yet.
export async function isTransportPlateNumberInUse(plateNumber, { companyId = null, fleetCode = null, forCompany = false } = {}) {
  const plate = normalizePlateNumber(plateNumber);
  if (!plate || PLACEHOLDER_PLATES.has(plate)) return false;
  const { data, error } = await supabase.rpc("transport_plate_number_in_use", {
    p_plate_number: plate,
    p_company_id: companyId || null,
    p_fleet_code: fleetCode || null,
    p_for_company: Boolean(forCompany),
  });
  if (error) {
    if (isMissingRpc(error)) return null;
    throw new Error(friendlyErrorMessage(error, "The plate number could not be checked."));
  }
  return Boolean(data);
}

function getDraftKey(userId) {
  return `${DRAFT_KEY_PREFIX}${userId}`;
}

function getFleetImageUpload(uploads = {}, requirement = {}) {
  return uploads[`fleet-${requirement.key}`] || uploads[`fleet-${requirement.legacyLabel || requirement.label}`];
}

function mapExistingFleetPhotoUploads(fleet = {}) {
  let photos = fleet.public_fleet_photos || [];
  if (typeof photos === "string") photos = safeParse(photos) || [];
  if (!Array.isArray(photos)) return {};

  const byLabel = new Map(photos.map((photo) => [
    String(photo?.label || "").trim().toLowerCase(),
    photo,
  ]));

  return URRIDE_FLEET_IMAGE_REQUIREMENTS.reduce((uploads, requirement, index) => {
    const label = requirement.legacyLabel || requirement.label;
    const photo = byLabel.get(String(label).toLowerCase()) || photos[index];
    const url = typeof photo === "string" ? photo : photo?.url || photo?.fileUrl || photo?.publicUrl || "";
    if (url) {
      uploads[`fleet-${requirement.key}`] = {
        fileName: label,
        fileUrl: url,
        visibility: "passenger",
      };
    }
    return uploads;
  }, {});
}

async function getCurrentUserId(message = "Sign in to manage your fleet.") {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data?.user?.id) throw new Error(message);
  return data.user.id;
}

function mapOperatorAccount(row, fleet, extras = {}) {
  if (!row) return null;
  const countryProfile = getActiveCountryProfile(fleet?.country_iso || row.country_iso || fleet?.country || row.country);

  const form = {
    name: row.full_name || "",
    phone: row.phone || "",
    country: fleet?.country || row.country || countryProfile.name,
    countryCode: fleet?.country_iso || row.country_iso || countryProfile.iso2,
    currency: fleet?.currency || row.currency || countryProfile.currency.code,
    city: row.city || "",
    emergencyContact: row.emergency_contact || "",
    category: displayCategory(fleet?.service_category),
    fleetType: displayFleetType(fleet?.fleet_type),
    plateNumber: fleet?.plate_number || "",
    fleetName: fleet?.fleet_name || "",
    make: fleet?.make || "",
    model: fleet?.model || "",
    year: fleet?.manufacture_year ? String(fleet.manufacture_year) : "",
    color: fleet?.color || "",
    operatingArea: fleet?.operating_area || "",
    availability: fleet?.availability || "Full-time",
    fuelType: fleet?.fuel_type || "",
    carBodyType: fleet?.car_body_type || "",
    maxLoad: fleet?.max_load || "",
    baseFare: fleet?.base_fare ? String(fleet.base_fare) : "",
    pricePerKm: fleet?.price_per_km ? String(fleet.price_per_km) : "",
    pricePerHour: fleet?.price_per_hour ? String(fleet.price_per_hour) : "",
    priceHint: fleet?.price_hint || "",
    homeBaseLocation: fleet?.home_base_location || "",
    deliveryBodyType: fleet?.delivery_body_type || "",
  };

  return {
    id: row.id,
    userId: row.user_id || "",
    fleetId: fleet?.id || "",
    operatorId: row.operator_code,
    displayCode: row.display_code || `KT-${row.operator_code}`,
    form,
    answers: fleet?.safety_answers || {},
    uploads: extras.uploads || mapExistingFleetPhotoUploads(fleet),
    documentsSkipped: Boolean(row.documents_skipped),
    verificationStatus: normalizeVerification(fleet?.verification_status || row.verification_status),
    activeStatus: fleet?.active_status || "offline",
    isVisibleToPassengers: Boolean(fleet?.is_visible_to_passengers ?? true),
    walletBalance: Number(row.wallet_balance || 0),
    pendingPayout: Number(row.pending_payout || 0),
    status: row.account_status || "pending_review",
    // What passengers see on the profile. canSetCover: the cover's column is
    // installed (20261230093700_urride_profile_pictures.sql).
    photoUrl: row.public_selfie_url || "",
    coverUrl: row.public_cover_url || "",
    canSetCover: "public_cover_url" in row,
    savedAt: row.updated_at || row.created_at,
    dashboard: extras.dashboard || null,
  };
}

function patchStoredOperatorAccount(patch) {
  if (typeof localStorage === "undefined") return;
  const stored = safeParse(localStorage.getItem(LEGACY_ACCOUNT_KEY));
  if (!stored) return;

  localStorage.setItem(
    LEGACY_ACCOUNT_KEY,
    JSON.stringify({
      ...stored,
      ...patch,
      dashboard: stored.dashboard && patch.dashboard
        ? { ...stored.dashboard, ...patch.dashboard }
        : patch.dashboard || stored.dashboard,
    }),
  );
}

// The signed-in person's own operator record, from the copy kept on the phone:
// { id, canSetCover } or null. Decides only what is offered; the database
// decides what is saved.
export function ownOperatorRecord() {
  if (typeof localStorage === "undefined") return null;
  const stored = safeParse(localStorage.getItem(LEGACY_ACCOUNT_KEY));
  return stored?.id ? { id: stored.id, canSetCover: Boolean(stored.canSetCover) } : null;
}

// A new profile photo ("main") or cover ("cover") picked from the picture
// itself: only that picture is saved, at once. The database copies it to the
// operator's vehicles, which is where passengers read it.
export async function saveOperatorPicture(field, file) {
  const userId = await getCurrentUserId();
  const cover = field === "cover";
  const url = await uploadTransportPublicImage({
    file,
    ownerUserId: userId,
    scope: "operator",
    label: cover ? "cover" : "selfie",
    keepAs: cover ? "operator-cover" : "operator-photo",
  });
  const { data, error } = await supabase
    .from("transport_operators")
    .update({ [cover ? "public_cover_url" : "public_selfie_url"]: url })
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("You can't change this picture.");
  patchStoredOperatorAccount({ [cover ? "coverUrl" : "photoUrl"]: url });
  return url;
}

function parseOptionalCoordinate(value) {
  if (value == null || value === "") return null;
  const coordinate = Number(value);
  return Number.isFinite(coordinate) ? coordinate : null;
}

function resolveCurrencyCode(value = "") {
  const raw = String(value || "").trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(raw)) return raw;
  return getCountryCurrencyCode(normalizeCountryIso(value));
}

function hasMissingCountryContextColumn(error) {
  return ["country", "country_iso", "currency"].some((column) => isMissingColumn(error, column));
}

async function selectLatestPersonalFleet(operatorId) {
  let result = await supabase
    .from("transport_fleets")
    .select("*")
    .eq("operator_id", operatorId)
    .is("company_fleet_id", null)
    // A deleted company fleet's vehicle keeps company_id for its trip
    // history; it is never the operator's own fleet.
    .is("company_id", null)
    .order("updated_at", { ascending: false })
    .limit(1);

  if (result.error && isMissingColumn(result.error, "company_fleet_id")) {
    result = await supabase
      .from("transport_fleets")
      .select("*")
      .eq("operator_id", operatorId)
      .order("updated_at", { ascending: false })
      .limit(1);
  }

  return result;
}

function withoutCountryContext(payload) {
  const { country: _country, country_iso: _countryIso, currency: _currency, ...rest } = payload;
  return rest;
}

async function updateSelectSingle(tableName, payload, match = {}, optionalColumns = []) {
  let nextPayload = { ...payload };

  for (let attempt = 0; attempt <= optionalColumns.length; attempt += 1) {
    let query = supabase.from(tableName).update(nextPayload);
    Object.entries(match).forEach(([key, value]) => {
      query = query.eq(key, value);
    });
    const { data, error } = await query.select().maybeSingle();

    if (!error) return data;

    const missingColumn = optionalColumns.find((column) => nextPayload[column] !== undefined && isMissingColumn(error, column));
    if (!missingColumn) throw error;

    const { [missingColumn]: _removed, ...withoutMissingColumn } = nextPayload;
    nextPayload = withoutMissingColumn;
  }

  return null;
}

async function insertSelectSingle(tableName, payload, optionalColumns = []) {
  let nextPayload = { ...payload };

  for (let attempt = 0; attempt <= optionalColumns.length; attempt += 1) {
    const { data, error } = await supabase
      .from(tableName)
      .insert(nextPayload)
      .select()
      .maybeSingle();

    if (!error) return data;

    const missingColumn = optionalColumns.find((column) => nextPayload[column] !== undefined && isMissingColumn(error, column));
    if (!missingColumn) throw error;

    const { [missingColumn]: _removed, ...withoutMissingColumn } = nextPayload;
    nextPayload = withoutMissingColumn;
  }

  return null;
}

function uploadKeyToDocumentType(key = "") {
  if (key.startsWith("doc-additional-")) {
    return `Additional document ${key.replace("doc-additional-", "")}`;
  }
  if (URRIDE_UPLOAD_LABELS.has(key)) return URRIDE_UPLOAD_LABELS.get(key);
  if (key.startsWith("doc-")) return key.replace("doc-", "");
  if (key.startsWith("fleet-")) return `Fleet photo - ${key.replace("fleet-", "")}`;
  return key;
}

function normalizeUploadDocumentEntries(uploads = {}) {
  const now = new Date().toISOString();
  return Object.entries(uploads)
    .map(([key, fileName]) => {
      const name = getTransportUploadName(fileName);
      if (!name) return null;
      return {
        documentType: uploadKeyToDocumentType(key),
        fileName: name,
        fileUrl: getTransportUploadUrl(fileName),
        storageBucket: fileName?.bucket || "",
        storagePath: fileName?.path || "",
        contentType: fileName?.contentType || "",
        uploadedAt: now,
        metadata: {
          source: key.startsWith("fleet-") ? "fleet_registration" : "operator_registration",
          fieldKey: key,
        },
      };
    })
    .filter(Boolean);
}

// The vehicle's photos and the operator's own picture are shown to passengers;
// everything else is a private document.
export function isPublicOperatorUpload(key = "") {
  return key.startsWith("fleet-") || URRIDE_OPERATOR_PHOTO_KEYS.has(key);
}

async function prepareOperatorPublicMedia(userId, uploads = {}, onUploaded) {
  holdTransportUploads(uploads);
  const nextUploads = {};
  const fleetPhotos = [];
  let operatorPhotoUrl = "";

  for (const [key, value] of Object.entries(uploads)) {
    const file = getTransportUploadFile(value);
    const isFleetPhoto = key.startsWith("fleet-");
    const isOperatorPhoto = URRIDE_OPERATOR_PHOTO_KEYS.has(key);
    let publicUrl = getTransportUploadUrl(value);
    const uploadLabel = uploadKeyToDocumentType(key).replace(/^Fleet photo - /, "");

    if ((isFleetPhoto || isOperatorPhoto) && file) {
      publicUrl = await uploadTransportPublicImage({
        file,
        ownerUserId: userId,
        scope: isFleetPhoto ? "fleet" : "operator",
        label: uploadLabel,
      });
    }

    nextUploads[key] = publicUrl
      ? toStoredTransportUpload(value, publicUrl)
      : file
        ? await uploadTransportVerificationDocument({
            file,
            ownerUserId: userId,
            scope: "operator-registration",
            label: uploadLabel,
          })
        : toStoredTransportUpload(value, "");
    if (isFleetPhoto && publicUrl) {
      fleetPhotos.push({ label: uploadLabel, url: publicUrl });
    }
    if (isOperatorPhoto && publicUrl) operatorPhotoUrl = publicUrl;
    if (file) onUploaded?.();
  }

  return { uploads: nextUploads, fleetPhotos, operatorPhotoUrl };
}

async function saveOperatorDocumentRows(operatorId, uploads = {}) {
  const entries = normalizeUploadDocumentEntries(uploads);
  if (!operatorId || !entries.length) return [];

  const { data: existingRows, error: existingError } = await supabase
    .from("transport_operator_documents")
    .select("*")
    .eq("operator_id", operatorId);

  if (existingError) throw existingError;

  const existingByType = new Map((existingRows || []).map((row) => [String(row.document_type || "").toLowerCase(), row]));
  const optionalColumns = ["file_name", "file_url", "document_url", "status", "metadata", "uploaded_at", "updated_at"];
  const savedRows = [];

  for (const entry of entries) {
    const payload = {
      operator_id: operatorId,
      document_type: entry.documentType,
      file_name: entry.fileName,
      file_url: entry.fileUrl || null,
      document_url: entry.fileUrl || null,
      status: "verification_pending",
      metadata: {
        ...entry.metadata,
        storageBucket: entry.storageBucket || "",
        storagePath: entry.storagePath || "",
        contentType: entry.contentType || "",
      },
      uploaded_at: entry.uploadedAt,
      updated_at: new Date().toISOString(),
    };
    const existing = existingByType.get(entry.documentType.toLowerCase());
    const saved = existing?.id
      ? await updateSelectSingle("transport_operator_documents", payload, { id: existing.id }, optionalColumns)
      : await insertSelectSingle("transport_operator_documents", payload, optionalColumns);
    savedRows.push(saved || payload);
  }

  return savedRows;
}

function buildCountryContext(form = {}) {
  const countryProfile = getActiveCountryProfile(form.countryCode || form.country);
  const country = form.country || countryProfile.name;
  storeDetectedCountryContext(countryProfile.iso2);
  return {
    country,
    country_iso: countryProfile.iso2,
    currency: form.currency || countryProfile.currency.code,
  };
}

function mapTrip(row) {
  const tripType = row.trip_type || row.trip_mode || "ride";
  const pickupLat = parseOptionalCoordinate(row.pickup_latitude);
  const pickupLng = parseOptionalCoordinate(row.pickup_longitude);
  const destinationLat = parseOptionalCoordinate(row.destination_latitude);
  const destinationLng = parseOptionalCoordinate(row.destination_longitude);
  const fareCurrency = resolveCurrencyCode(row.fare_currency || row.country_iso || row.country);
  return {
    id: row.id,
    fleetId: row.fleet_id || "",
    passengerId: row.passenger_id,
    // A parcel's sender: the KunThai account, not whoever hands it over.
    name: (tripType === "delivery" && row.sender_name) || row.passenger_name || "Passenger",
    title: row.title || `${tripType === "delivery" ? "Package delivery" : "Passenger ride"} request`,
    mode: tripType === "delivery" ? "Delivery" : "Ride",
    pickup: row.pickup_label || "Pickup pending",
    destination: row.destination_label || "Destination pending",
    route: [row.pickup_label, row.destination_label].filter(Boolean).join(" to ") || "Passenger request",
    time: row.created_at ? new Date(row.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "",
    fare: row.fare_amount ? formatCountryMoney(row.fare_amount, fareCurrency) : "Fare pending",
    note: row.status || "Waiting for operator",
    status: row.status,
    rawStatus: row.status,
    tripType,
    requestType: tripType === "delivery" ? "Package delivery" : "Passenger ride",
    packageDescription: row.package_description || "",
    bookingMethod: row.booking_method || "distance",
    estimatedDistanceKm: Number(row.estimated_distance_km || 0),
    bookedHours: Number(row.booked_hours || 0),
    distanceCoveredMeters: Number(row.distance_covered_meters || 0),
    startedAt: row.started_at || "",
    completedAt: row.completed_at || "",
    pausedAt: row.paused_at || "",
    pausedSeconds: Number(row.paused_seconds || 0),
    contactPhone: row.contact_phone || "",
    fareAmount: Number(row.fare_amount || 0),
    fareCurrency,
    lastLocationLatitude: parseOptionalCoordinate(row.last_location_latitude),
    lastLocationLongitude: parseOptionalCoordinate(row.last_location_longitude),
    pickupPoint: pickupLat != null && pickupLng != null
      ? { lat: pickupLat, lng: pickupLng }
      : null,
    destinationPoint: destinationLat != null && destinationLng != null
      ? { lat: destinationLat, lng: destinationLng }
      : null,
    raw: row,
  };
}

// Steps just saved from this phone, by trip id. A list read from the server a
// moment before can still arrive after the step: it never undoes it on screen.
const SAVED_TRIP_STEPS = new Map();

/** Keeps a saved step and returns the trip as it is now. `row`: the server's copy, when it sent one. */
export function rememberOperatorTripStep(trip, step, row = null) {
  const raw = trip.raw || {};
  const next = { ...raw, ...tripPatchForStep(step), ...(row?.id && String(row.id) === String(trip.id) ? row : {}) };
  SAVED_TRIP_STEPS.set(String(trip.id), { row: next, at: Date.now() });
  invalidateCache("operator-dashboard");
  return mapTrip(next);
}

// The operator's requests and trips in hand, without the rest of the
// dashboard: for the request card on the UrRide home. `active`: the vehicle is
// online (null when that could not be read).
export async function fetchOperatorLiveTrips(fleetId) {
  if (!fleetId) return { trips: [], active: false };
  const [{ data, error }, fleet] = await Promise.all([
    supabase
      .from("transport_trips")
      .select("*")
      .eq("fleet_id", fleetId)
      .in("status", ["pending_confirmation", "waiting_operator", "requested", "accepted", "arrived", "start_requested", "in_progress", "paused"])
      .order("created_at", { ascending: false })
      .limit(30),
    supabase.from("transport_fleets").select("active_status").eq("id", fleetId).maybeSingle(),
  ]);
  if (error) throw new Error(error.message);
  return {
    trips: withSavedSteps(data || [], SAVED_TRIP_STEPS).map(mapTrip),
    active: fleet.data ? fleet.data.active_status === "active" : null,
  };
}

function mapReview(row) {
  return {
    id: row.id,
    passengerName: row.passenger_name || "Passenger",
    rating: Number(row.rating || 0),
    reviewText: row.review_text || "",
    responseText: row.response_text || "",
    createdAt: row.created_at,
  };
}

function mapAlert(row) {
  return {
    id: row.id,
    type: row.alert_type,
    status: row.status,
    title: row.title,
    body: row.body || "",
    actionLabel: row.action_label || "",
    actionTarget: row.action_target || "",
    createdAt: row.created_at,
  };
}

function mapTransaction(row) {
  const currency = resolveCurrencyCode(row.currency || row.country_iso || row.country);
  return {
    id: row.id,
    type: row.transaction_type,
    amount: Number(row.amount || 0),
    currency,
    status: row.status,
    description: row.description || "",
    createdAt: row.created_at,
  };
}

export async function getOperatorDraft() {
  const userId = await getCurrentUserId("Sign in to continue your fleet draft.");
  const scopedDraft = safeParse(localStorage.getItem(getDraftKey(userId)));
  if (scopedDraft?.userId === userId) return scopedDraft;

  const legacyDraft = safeParse(localStorage.getItem(DRAFT_KEY));
  if (legacyDraft?.userId === userId) return legacyDraft;
  if (legacyDraft) localStorage.removeItem(DRAFT_KEY);
  return null;
}

export async function saveOperatorDraft(draft) {
  const userId = await getCurrentUserId("Sign in before saving your fleet draft.");
  const scopedDraft = { ...draft, userId };
  localStorage.setItem(getDraftKey(userId), JSON.stringify(scopedDraft));
  localStorage.removeItem(DRAFT_KEY);
  return scopedDraft;
}

export async function clearOperatorDraft() {
  const userId = await getCurrentUserId("Sign in before cancelling your fleet draft.");
  localStorage.removeItem(getDraftKey(userId));
  localStorage.removeItem(DRAFT_KEY);
}

// The operator account as last loaded on this phone, only when it belongs to
// the account signed in now.
export function getLegacyOperatorAccount() {
  const stored = safeParse(localStorage.getItem(LEGACY_ACCOUNT_KEY));
  return stored?.userId && stored.userId === savedSessionUserId() ? stored : null;
}

// Every company fleet this operator drives, one per company, the most recently
// updated first. A company adds an operator once, so older duplicate rows of
// the same company (from before that rule) are ignored.
async function listCompanyFleetAssignments(operatorId, userId) {
  try {
    const { data: assigned } = await supabase
      .from("transport_company_fleets")
      .select("*")
      .eq("operator_id", operatorId)
      .order("updated_at", { ascending: false });
    let rows = assigned || [];

    // Older accepted invites never linked the operator onto the company fleet,
    // so resolve those assignments through the invite instead.
    const { data: invites } = await supabase
      .from("transport_company_operator_invites")
      .select("company_fleet_id")
      .eq("status", "accepted")
      .or(`operator_user_id.eq.${userId},operator_id.eq.${operatorId}`)
      .order("updated_at", { ascending: false });
    const known = new Set(rows.map((row) => row.id));
    const missingIds = [...new Set((invites || []).map((invite) => invite.company_fleet_id).filter((id) => id && !known.has(id)))];
    if (missingIds.length) {
      const { data: fleetRows } = await supabase
        .from("transport_company_fleets")
        .select("*")
        .in("id", missingIds);
      rows = [...rows, ...(fleetRows || [])];
    }

    const seenCompanies = new Set();
    return rows.filter((row) => {
      const key = row.company_id || row.id;
      if (seenCompanies.has(key)) return false;
      seenCompanies.add(key);
      return true;
    });
  } catch {
    return [];
  }
}

// An operator can work their own (solo) fleet and company fleets. Like
// UrMall's business switcher, they choose which one the dashboard runs, and
// for several companies, which company; the choice is remembered per account
// on this device and kept across restarts until they switch again
// (operatorDashboardChoice). With no choice made the solo fleet wins.
export { readOperatorWorkMode, readOperatorWorkCompany };

export function writeOperatorWorkMode(userId = "", mode = "", companyId = "") {
  if (!userId) return;
  saveOperatorWorkChoice(userId, mode, companyId);
  invalidateCache("operator-dashboard");
}

// Before going online on one dashboard: which of the operator's vehicles are
// online right now. Read fresh (the dashboard's account may be minutes old)
// in two quick reads: every runtime vehicle belongs to the operator, and a
// company one carries its company_id.
export async function readOperatorOnlineFleets() {
  try {
    const userId = await getCurrentUserId();
    const { data: operator } = await supabase.from("transport_operators").select("id").eq("user_id", userId).maybeSingle();
    if (!operator?.id) return { soloActive: false, companies: [] };
    const { data: rows } = await supabase
      .from("transport_fleets")
      .select("id, company_id, company_fleet_id, active_status")
      .eq("operator_id", operator.id);
    const companies = [];
    let soloActive = false;
    for (const row of rows || []) {
      const active = resolveFleetAvailability(row);
      if (!row.company_id && !row.company_fleet_id) {
        soloActive = soloActive || active;
      } else if (row.company_id) {
        const existing = companies.find((company) => company.companyId === row.company_id);
        if (existing) existing.active = existing.active || active;
        else companies.push({ companyId: row.company_id, active });
      }
    }
    return { soloActive, companies };
  } catch {
    return { soloActive: false, companies: [] };
  }
}

// The signed-in person's operator profile and the documents KunThai already
// holds for it, whether or not they have a dashboard right now (someone who
// left their only company keeps their profile and documents). Used so no
// screen asks for a document twice. Never throws: nothing on file is the
// answer when it cannot be read.
export async function getOperatorDocumentsOnFile() {
  try {
    const userId = await getCurrentUserId();
    const { data: operator } = await supabase
      .from("transport_operators")
      .select("id, phone")
      .eq("user_id", userId)
      .maybeSingle();
    if (!operator?.id) return NO_DOCUMENTS_ON_FILE;
    const { data: rows } = await supabase
      .from("transport_operator_documents")
      .select("document_type, file_name, file_url, document_url, status, metadata, uploaded_at")
      .eq("operator_id", operator.id);
    return { operatorId: operator.id, userId, phone: operator.phone || "", ...summarizeDocumentsOnFile(rows || []) };
  } catch {
    return NO_DOCUMENTS_ON_FILE;
  }
}

export async function getOperatorAccount() {
  const userId = await getCurrentUserId();
  const { data: operator, error } = await supabase
    .from("transport_operators")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!operator) {
    localStorage.removeItem(LEGACY_ACCOUNT_KEY);
    return null;
  }

  const { data: fleets, error: fleetError } = await selectLatestPersonalFleet(operator.id);
  if (fleetError) throw new Error(fleetError.message);

  const personalFleet = fleets?.[0] || null;
  let fleet = personalFleet;
  let companyAssignment = null;
  // Always know every company fleet, so the dashboard can offer the Solo /
  // Company switch (and the company list when there are several), and which
  // one is online (the operator stays findable and sharing their position for
  // that company whichever dashboard they open). An operator online solo is
  // never moved to a company.
  // Companies they belong to as an operator without a vehicle yet are listed
  // too (the switcher says so), so a company operator always sees the switch.
  const [assignments, memberRows] = await Promise.all([
    listCompanyFleetAssignments(operator.id, userId),
    supabase
      .from("transport_company_members")
      .select("company_id, role, status")
      .eq("user_id", userId)
      .neq("role", "owner")
      .in("status", ["active", "suspended"])
      .then(({ data }) => data || [], () => []),
  ]);
  const soloActive = resolveFleetAvailability(personalFleet);
  const runtimeIds = assignments.map((item) => item.transport_fleet_id).filter(Boolean);
  const assignedCompanyIds = new Set(assignments.map((item) => item.company_id).filter(Boolean));
  const vehicleLessCompanyIds = [...new Set(memberRows.map((row) => row.company_id).filter((id) => id && !assignedCompanyIds.has(id)))];
  const companyIds = [...new Set([...assignedCompanyIds, ...vehicleLessCompanyIds])];
  const [runtimeResult, companyResult] = await Promise.all([
    runtimeIds.length
      ? supabase.from("transport_fleets").select("*").in("id", runtimeIds)
      : Promise.resolve({ data: [] }),
    companyIds.length
      ? supabase.from("transport_companies").select("id, company_name").in("id", companyIds)
      : Promise.resolve({ data: [] }),
  ]).catch(() => [{ data: [] }, { data: [] }]);
  const runtimeById = new Map((runtimeResult?.data || []).map((row) => [row.id, row]));
  const companyNameById = new Map((companyResult?.data || []).map((row) => [row.id, row.company_name || ""]));
  const operatorCompanies = assignments.map((assignment) => {
    const runtimeFleet = runtimeById.get(assignment.transport_fleet_id) || null;
    return {
      companyId: assignment.company_id || "",
      companyName: companyNameById.get(assignment.company_id) || "",
      companyFleetId: assignment.id,
      fleetName: assignment.fleet_name || assignment.fleet_type || "",
      fleetType: runtimeFleet?.fleet_type || assignment.fleet_type || "",
      serviceCategory: runtimeFleet?.service_category || "",
      // The vehicle this company dashboard runs on (its trips).
      fleetId: runtimeFleet?.id || assignment.transport_fleet_id || "",
      active: resolveFleetAvailability(runtimeFleet),
      assignment,
      runtimeFleet,
    };
  });
  const vehicleLessCompanies = vehicleLessCompanyIds.map((companyId) => ({
    companyId,
    companyName: companyNameById.get(companyId) || "",
    companyFleetId: "",
    fleetName: "",
    fleetType: "",
    active: false,
    noVehicle: true,
  }));
  const chosenCompanyId = resolveOperatorCompanyChoice(operatorCompanies, readOperatorWorkCompany(userId));
  const chosenCompany = operatorCompanies.find((item) => item.companyId === chosenCompanyId) || operatorCompanies[0] || null;
  const availableAssignment = chosenCompany?.assignment || null;
  const onlineCompany = soloActive ? null : operatorCompanies.find((item) => item.active) || null;
  const useCompany = resolveOperatorWorkMode({
    hasSoloFleet: Boolean(personalFleet),
    hasCompanyFleet: Boolean(availableAssignment),
    soloActive,
    storedMode: readOperatorWorkMode(userId),
  }) === "company";

  if (useCompany) {
    companyAssignment = availableAssignment;
    fleet = chosenCompany?.runtimeFleet || null;
  }

  // A solo registration that stopped after the profile was saved but before
  // its fleet was (a failed submit) is unfinished: the app offers the
  // registration again instead of an empty dashboard, and resubmitting
  // completes this same profile.
  // A company member waiting for a vehicle is not unfinished: they have their
  // operator dashboard, which says no vehicle is assigned yet.
  // The same for a profile left with nothing to operate (no vehicle of their
  // own and no company): there is no dashboard to show.
  if (!personalFleet && !availableAssignment && !vehicleLessCompanies.length) {
    localStorage.removeItem(LEGACY_ACCOUNT_KEY);
    return null;
  }

  const dashboard = await fetchOperatorDashboard(operator.id, fleet?.id || null, {
    fleetScoped: Boolean(companyAssignment),
    ownAlerts: true,
  });

  const account = mapOperatorAccount(operator, fleet, { dashboard });
  account.hasSoloFleet = Boolean(personalFleet);
  account.soloFleetId = personalFleet?.id || "";
  account.hasCompanyFleet = Boolean(availableAssignment);
  account.workMode = companyAssignment ? "company" : "solo";
  // Online with a company vehicle (whichever dashboard is showing).
  account.companyActive = Boolean(onlineCompany);
  account.companyFleetType = (onlineCompany || chosenCompany)?.fleetType || "";
  account.companyServiceCategory = (onlineCompany || chosenCompany)?.serviceCategory || "";
  account.assignedCompanyId = availableAssignment?.company_id || "";
  // Every company this operator drives for, for the dashboard switcher.
  account.operatorCompanies = [
    ...operatorCompanies.map(({ assignment: _assignment, runtimeFleet: _runtimeFleet, ...item }) => item),
    ...vehicleLessCompanies,
  ];
  if (companyAssignment) {
    account.companyFleetId = companyAssignment.id;
    account.companyId = companyAssignment.company_id || "";
    if (!account.form.fleetName) {
      account.form.fleetName = companyAssignment.fleet_name || companyAssignment.fleet_type || "Company fleet";
    }
    if (!account.form.plateNumber) account.form.plateNumber = companyAssignment.plate_number || "";
    if (!account.form.operatingArea) account.form.operatingArea = companyAssignment.operating_area || "";
    if (!account.form.homeBaseLocation) account.form.homeBaseLocation = companyAssignment.home_base_location || "";
  }
  try {
    localStorage.setItem(LEGACY_ACCOUNT_KEY, JSON.stringify(account));
  } catch {
    // A full phone storage must not make the account fail to load.
  }
  return account;
}

// The operator dashboard is read by both the header badge poller (every 20s, plus
// on trip/booking events) and the dashboard screen itself. Caching it lets those
// share one fetch instead of each hitting the DB. The TTL is short and every
// booking/trip event invalidates it, so operators still see new work immediately.
const OPERATOR_DASHBOARD_TTL_MS = 8000;
let operatorDashboardInvalidationBound = false;

function bindOperatorDashboardInvalidation() {
  if (operatorDashboardInvalidationBound || typeof window === "undefined") return;
  operatorDashboardInvalidationBound = true;
  const invalidate = () => invalidateCache("operator-dashboard");
  window.addEventListener("transport-trip-updated", invalidate);
  window.addEventListener("transport-booking-created", invalidate);
}

// options.fleetScoped: a company vehicle's dashboard (only its trips; not the
// operator's own reviews, earnings or documents). options.ownAlerts: the
// operator is looking at it (not their company), so it lists that vehicle's
// alerts too (operatorAlertScope.js).
export async function fetchOperatorDashboard(operatorId = null, preferredFleetId = null, options = {}) {
  bindOperatorDashboardInvalidation();
  const fleetScoped = options.fleetScoped === true;
  const ownAlerts = options.ownAlerts === true;
  const cacheKey = `operator-dashboard|${operatorId || "self"}|${preferredFleetId || ""}|${fleetScoped}|${ownAlerts}`;
  return cachedQuery(
    cacheKey,
    () => loadOperatorDashboard(operatorId, preferredFleetId, fleetScoped, ownAlerts),
    OPERATOR_DASHBOARD_TTL_MS,
  );
}

async function loadOperatorDashboard(operatorId = null, preferredFleetId = null, fleetScoped = false, ownAlerts = false) {
  let resolvedOperatorId = operatorId;

  if (!resolvedOperatorId) {
    const userId = await getCurrentUserId();
    const { data: operator, error } = await supabase
      .from("transport_operators")
      .select("id")
      .eq("user_id", userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    resolvedOperatorId = operator?.id;
  }

  if (!resolvedOperatorId) return null;

  const { data: operator, error: operatorError } = await supabase
    .from("transport_operators")
    .select("*")
    .eq("id", resolvedOperatorId)
    .maybeSingle();
  if (operatorError) throw new Error(operatorError.message);
  if (!operator) return null;

  // A company-scoped dashboard without a runtime fleet yet (the operator has
  // not gone online for the company) is empty: it must never fall back to the
  // operator's own solo fleet and show its trips and earnings.
  const fleetResult = preferredFleetId
    ? await supabase
        .from("transport_fleets")
        .select("*")
        .eq("id", preferredFleetId)
        .eq("operator_id", operator.id)
        .limit(1)
    : fleetScoped
      ? { data: [], error: null }
      : await selectLatestPersonalFleet(operator.id);
  const { data: fleets, error: fleetError } = fleetResult;
  if (fleetError) throw new Error(fleetError.message);

  const fleet = fleets?.[0] || null;
  const fleetId = fleet?.id;
  const alertQuery = operatorAlertQuery({ fleetScoped, ownAlerts, fleetId });

  const [
    { data: waitingTrips, error: waitingError },
    { data: todayTrips, error: todayError },
    { data: historyTrips, error: historyError },
    { data: alerts, error: alertsError },
    { data: reviews, error: reviewsError },
    { data: reviewRatings, count: reviewTotal, error: reviewRatingsError },
    { data: transactions, error: transactionsError },
    { data: documents, error: documentsError },
  ] = await Promise.all([
    fleetId
      ? supabase
          .from("transport_trips")
          .select("*")
          .eq("fleet_id", fleetId)
          .in("status", ["pending_confirmation", "waiting_operator", "requested", "accepted", "arrived", "start_requested", "in_progress", "paused"])
          .order("created_at", { ascending: false })
      : { data: [], error: null },
    fleetId
      ? supabase
          .from("transport_trips")
          .select("*")
          .eq("fleet_id", fleetId)
          .eq("status", "completed")
          // Today's earnings count trips completed today, including ones
          // booked before midnight.
          .gte("completed_at", new Date(new Date().setHours(0, 0, 0, 0)).toISOString())
      : { data: [], error: null },
    fleetId
      ? supabase
          .from("transport_trips")
          .select("*")
          .eq("fleet_id", fleetId)
          .in("status", ["completed", "cancelled"])
          .order("created_at", { ascending: false })
          .limit(20)
      : { data: [], error: null },
    alertQuery.load
      ? (() => {
          let query = supabase
            .from("transport_operator_alerts")
            .select("*")
            .eq("operator_id", operator.id);
          if (alertQuery.orFilter) query = query.or(alertQuery.orFilter);
          return query.order("created_at", { ascending: false }).limit(30);
        })()
      : { data: [], error: null },
    fleetScoped
      ? { data: [], error: null }
      : supabase
          .from("transport_operator_reviews")
          .select("*")
          .eq("operator_id", operator.id)
          .order("created_at", { ascending: false })
          .limit(6),
    // The card lists the latest six reviews, but the total and average cover
    // every review the operator has.
    fleetScoped
      ? { data: [], count: 0, error: null }
      : supabase
          .from("transport_operator_reviews")
          .select("rating", { count: "exact" })
          .eq("operator_id", operator.id),
    fleetScoped
      ? { data: [], error: null }
      : supabase
          .from("transport_operator_transactions")
          .select("*")
          .eq("operator_id", operator.id)
          .order("created_at", { ascending: false })
          .limit(8),
    fleetScoped
      ? { data: [], error: null }
      : supabase
          .from("transport_operator_documents")
          .select("*")
          .eq("operator_id", operator.id)
          .order("uploaded_at", { ascending: false }),
  ]);

  const errors = [
    waitingError,
    todayError,
    historyError,
    alertsError,
    reviewsError,
    reviewRatingsError,
    transactionsError,
    documentsError && !isMissingTable(documentsError) ? documentsError : null,
  ].filter(Boolean);
  if (errors.length) throw new Error(errors[0].message);
  const operatorDocuments = documentsError && isMissingTable(documentsError) ? [] : documents || [];

  const completedToday = (todayTrips || []).filter((trip) => trip.status === "completed");
  const earningsToday = completedToday.reduce((sum, trip) => sum + Number(trip.fare_amount || 0), 0);
  const ratedReviews = reviewRatings?.length ? reviewRatings : reviews || [];
  const reviewCount = Math.max(Number(reviewTotal || 0), ratedReviews.length);
  const averageRating = ratedReviews.length
    ? ratedReviews.reduce((sum, review) => sum + Number(review.rating || 0), 0) / ratedReviews.length
    : Number(fleet?.rating || 0);

  return {
    operator,
    fleet,
    waitingPassengers: withSavedSteps(waitingTrips || [], SAVED_TRIP_STEPS).map(mapTrip),
    tripHistory: (historyTrips || []).map(mapTrip),
    today: {
      trips: completedToday.length,
      earnings: earningsToday,
      acceptanceRate: Number(fleet?.acceptance_rate || 0),
      averageResponseSeconds: Number(fleet?.average_response_seconds || 0),
    },
    tripControls: {
      acceptsRide: Boolean(fleet?.accepts_ride),
      acceptsDelivery: Boolean(fleet?.accepts_delivery),
      maxDistanceKm: fleet?.max_distance_km || "",
      startTime: fleet?.operating_hours_start || "",
      endTime: fleet?.operating_hours_end || "",
      pauseReason: fleet?.pause_reason || "",
    },
    verificationCenter: {
      status: normalizeVerification(fleet?.verification_status || operator.verification_status),
      note: operator.verification_note || "",
      documents: operatorDocuments,
    },
    earnings: {
      walletBalance: fleetScoped ? 0 : Number(operator.wallet_balance || 0),
      pendingPayout: fleetScoped ? 0 : Number(operator.pending_payout || 0),
      today: earningsToday,
      transactions: (transactions || []).map(mapTransaction),
    },
    reviews: {
      averageRating,
      count: reviewCount,
      items: (reviews || []).map(mapReview),
    },
    // Financial alerts remain hidden until KunThai's transport payment tools
    // are active. Operational, review, safety, and system alerts stay visible.
    alerts: (alerts || []).filter((alert) => alert.alert_type !== "payment").map(mapAlert),
  };
}

// `onProgress` (optional) hears the real steps of the save — checking,
// uploading N of M files, creating the operator, finishing — for the saving
// screen. It never changes what is saved.
export async function saveOperatorAccount(account, { onProgress } = {}) {
  const report = (progress) => {
    try {
      onProgress?.(progress);
    } catch {
      // Progress display must never break the save.
    }
  };
  // In company mode the form holds the company vehicle; saving it here would
  // overwrite (or duplicate) the operator's own solo fleet.
  if (account?.workMode === "company") {
    throw new Error("Company vehicles are edited by the company in Fleet HQ. Switch to Solo to edit your own fleet.");
  }
  report({ stage: "checking" });
  const userId = await getCurrentUserId("Sign in before submitting your fleet.");
  const form = account.form || {};
  const requestedOperatorCode = normalizeOperatorCode(account.operatorId || account.displayCode);
  const plateNumber = normalizePlateNumber(form.plateNumber);
  const countryContext = buildCountryContext(form);

  if (!plateNumber) {
    throw new Error("Plate number is required so this fleet cannot be confused with another operator.");
  }
  const missingFleetImages = URRIDE_FLEET_IMAGE_REQUIREMENTS.filter(
    (requirement) => !getFleetImageUpload(account.uploads || {}, requirement),
  );
  if (missingFleetImages.length) {
    throw new Error("Upload the required front, back, left-side, and right-side fleet images before saving.");
  }
  const { data: existingOperator, error: existingOperatorError } = await supabase
    .from("transport_operators")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();

  if (existingOperatorError) throw new Error(existingOperatorError.message);

  if (!existingOperator?.id) requireCountryFeature("driver_registration", form);
  const uploadTotal = Object.values(account.uploads || {}).filter((value) => getTransportUploadFile(value)).length;
  let uploadsDone = 0;
  if (uploadTotal) report({ stage: "uploading", done: 0, total: uploadTotal });
  const publicMedia = await prepareOperatorPublicMedia(userId, account.uploads || {}, () => {
    report({ stage: "uploading", done: ++uploadsDone, total: uploadTotal });
  });
  report({ stage: "creating", total: uploadTotal });

  // Checked before the operator profile is written, so a plate already in use
  // never leaves a profile without a fleet behind. The database check also
  // sees company fleets and fleets hidden by row security.
  const plateInUse = await isTransportPlateNumberInUse(plateNumber);
  if (plateInUse) {
    throw new Error(t("urride.operatorFix.plateInUse", { plate: plateNumber }));
  }
  if (plateInUse === null) {
    let plateQuery = supabase
      .from("transport_fleets")
      .select("id, operator_id")
      .eq("plate_number", plateNumber);
    if (existingOperator?.id) plateQuery = plateQuery.neq("operator_id", existingOperator.id);
    const { data: plateConflict, error: plateConflictError } = await plateQuery.limit(1);
    if (plateConflictError) throw new Error(plateConflictError.message);
    if (plateConflict?.length) {
      throw new Error(t("urride.operatorFix.plateInUse", { plate: plateNumber }));
    }
  }

  // Documents count as submitted when at least one was actually uploaded now
  // or is already on file. Every document is optional ("if applicable"), so
  // requiring all of them treated nearly every operator as having skipped,
  // and their uploads were never saved.
  const storedUploads = Object.fromEntries(Object.entries(publicMedia.uploads || {}).filter(([, value]) =>
    value && typeof value === "object" && (value.path || value.fileUrl),
  ));
  const newDocumentCount = Object.keys(storedUploads)
    .filter((key) => !key.startsWith("fleet-") && !URRIDE_OPERATOR_PHOTO_KEYS.has(key)).length;
  let existingDocumentCount = 0;
  if (existingOperator?.id && !newDocumentCount) {
    const { count } = await supabase
      .from("transport_operator_documents")
      .select("id", { count: "exact", head: true })
      .eq("operator_id", existingOperator.id);
    existingDocumentCount = Number(count || 0);
  }
  const documentsSkipped = newDocumentCount + existingDocumentCount === 0;
  const verificationStatus = documentsSkipped ? "not_verified" : "verification_pending";

  const operatorPayload = {
    user_id: userId,
    full_name: form.name?.trim() || "Operator",
    phone: form.phone?.trim() || "",
    city: form.city?.trim() || "",
    ...countryContext,
    emergency_contact: form.emergencyContact?.trim() || "",
    documents_skipped: documentsSkipped,
    verification_status: verificationStatus,
    account_status: "submitted",
    profile_completed_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  let operator = existingOperator;

  if (existingOperator?.id) {
    let { data, error } = await supabase
      .from("transport_operators")
      .update(operatorPayload)
      .eq("id", existingOperator.id)
      .eq("user_id", userId)
      .select()
      .maybeSingle();

    if (error && hasMissingCountryContextColumn(error)) {
      const fallback = await supabase
        .from("transport_operators")
        .update(withoutCountryContext(operatorPayload))
        .eq("id", existingOperator.id)
        .eq("user_id", userId)
        .select()
        .maybeSingle();
      data = fallback.data;
      error = fallback.error;
    }

    if (error) throw new Error(error.message);
    operator = data;
  } else {
    let lastError = null;
    const seedCode = requestedOperatorCode || generateOperatorCode();
    const codeAttempts = [seedCode, ...Array.from({ length: 8 }, generateOperatorCode)];

    for (const operatorCode of codeAttempts) {
      let { data, error } = await supabase
        .from("transport_operators")
        .insert({
          ...operatorPayload,
          operator_code: operatorCode,
        })
        .select()
        .maybeSingle();

      if (error && hasMissingCountryContextColumn(error)) {
        const fallback = await supabase
          .from("transport_operators")
          .insert({
            ...withoutCountryContext(operatorPayload),
            operator_code: operatorCode,
          })
          .select()
          .maybeSingle();
        data = fallback.data;
        error = fallback.error;
      }

      if (!error) {
        operator = data;
        break;
      }

      lastError = error;
      if (error.code !== "23505") break;
    }

    if (!operator) {
      throw new Error(
        lastError?.code === "23505"
          ? "KunThai could not reserve a unique operator code. Please submit again."
          : lastError?.message || "Unable to create operator profile.",
      );
    }
  }

  if (publicMedia.operatorPhotoUrl) {
    const { error: photoError } = await supabase
      .from("transport_operators")
      .update({ public_selfie_url: publicMedia.operatorPhotoUrl })
      .eq("id", operator.id)
      .eq("user_id", userId);
    if (photoError && !isMissingColumn(photoError, "public_selfie_url")) throw new Error(photoError.message);
  }

  const { data: existingFleets, error: existingFleetError } = await selectLatestPersonalFleet(operator.id);

  if (existingFleetError) throw new Error(existingFleetError.message);

  const fleetPayload = {
    operator_id: operator.id,
    service_category: normalizeCategory(form.category),
    fleet_type: normalizeFleetType(form.fleetType),
    fleet_name: form.fleetName?.trim() || form.fleetType || "Registered Fleet",
    plate_number: plateNumber,
    make: form.make?.trim() || "",
    model: form.model?.trim() || "",
    manufacture_year: form.year ? Number(form.year) : null,
    color: form.color?.trim() || "",
    operating_area: form.operatingArea?.trim() || "",
    availability: form.availability || "Full-time",
    home_base_location: form.homeBaseLocation?.trim() || "",
    ...countryContext,
    fuel_type: form.fuelType?.trim() || "",
    car_body_type: form.carBodyType?.trim() || "",
    max_load: form.maxLoad?.trim() || "",
    delivery_body_type: form.deliveryBodyType?.trim() || "",
    base_fare: form.baseFare ? Number(form.baseFare) : null,
    price_per_km: form.pricePerKm ? Number(form.pricePerKm) : null,
    price_per_hour: form.pricePerHour ? Number(form.pricePerHour) : null,
    price_hint: form.priceHint?.trim() || [
      form.pricePerKm ? `${formatCountryMoney(form.pricePerKm, form.currency || form.countryCode || form.country)} per km` : "",
      form.pricePerHour ? `${formatCountryMoney(form.pricePerHour, form.currency || form.countryCode || form.country)} per hour` : "",
    ].filter(Boolean).join(" | "),
    safety_answers: account.answers || {},
    verification_status: verificationStatus,
    public_fleet_photos: publicMedia.fleetPhotos,
    public_operator_photo_url: publicMedia.operatorPhotoUrl || existingOperator?.public_selfie_url || null,
    updated_at: new Date().toISOString(),
  };

  const existingFleet = existingFleets?.[0];
  const serviceCategory = fleetPayload.service_category;
  if (existingFleet?.id) {
    // Editing keeps the fleet's live state: its visibility/active status are
    // owned by the availability toggle (writing them would fire the work
    // context guard and take a live company fleet offline), and its Trip
    // controls stay unless the service category changed.
    delete fleetPayload.operator_id;
    const previousCategory = normalizeCategory(existingFleet.service_category);
    if (previousCategory !== serviceCategory) {
      const nextRide = categorySupportsRide(serviceCategory);
      const nextDelivery = categorySupportsDelivery(serviceCategory);
      fleetPayload.accepts_ride = nextRide
        && (categorySupportsRide(previousCategory) ? Boolean(existingFleet.accepts_ride) : true);
      fleetPayload.accepts_delivery = nextDelivery
        && (categorySupportsDelivery(previousCategory) ? Boolean(existingFleet.accepts_delivery) : true);
    }
  } else {
    fleetPayload.accepts_ride = categorySupportsRide(serviceCategory);
    fleetPayload.accepts_delivery = categorySupportsDelivery(serviceCategory);
    fleetPayload.is_visible_to_passengers = true;
  }
  const fleetQuery = existingFleet?.id
    ? supabase.from("transport_fleets").update(fleetPayload).eq("id", existingFleet.id)
    : supabase.from("transport_fleets").insert(fleetPayload);

  let { data: fleet, error: fleetError } = await fleetQuery.select().maybeSingle();

  if (fleetError && (isMissingColumn(fleetError, "public_fleet_photos") || isMissingColumn(fleetError, "public_operator_photo_url"))) {
    const { public_fleet_photos: _photos, public_operator_photo_url: _operatorPhoto, ...fallbackFleetPayload } = fleetPayload;
    const fallbackFleetQuery = existingFleet?.id
      ? supabase.from("transport_fleets").update(fallbackFleetPayload).eq("id", existingFleet.id)
      : supabase.from("transport_fleets").insert(fallbackFleetPayload);
    const fallback = await fallbackFleetQuery.select().maybeSingle();
    fleet = fallback.data;
    fleetError = fallback.error;
  }

  if (fleetError && hasMissingCountryContextColumn(fleetError)) {
    const fallbackFleetPayload = withoutCountryContext(fleetPayload);
    const fallbackFleetQuery = existingFleet?.id
      ? supabase.from("transport_fleets").update(fallbackFleetPayload).eq("id", existingFleet.id)
      : supabase.from("transport_fleets").insert(fallbackFleetPayload);
    const fallback = await fallbackFleetQuery.select().maybeSingle();
    fleet = fallback.data;
    fleetError = fallback.error;
  }

  if (fleetError) throw new Error(fleetError.message);

  if (Object.keys(storedUploads).length) {
    try {
      await saveOperatorDocumentRows(operator.id, storedUploads);
    } catch (error) {
      if (!isMissingTable(error)) throw new Error(friendlyErrorMessage(error, "Unable to save operator documents."));
    }
  }

  localStorage.removeItem(DRAFT_KEY);
  localStorage.removeItem(getDraftKey(userId));
  localStorage.removeItem(LEGACY_ACCOUNT_KEY);

  report({ stage: "finishing", total: uploadTotal });
  invalidateCache("operator-dashboard");
  const dashboard = await fetchOperatorDashboard(operator.id);
  return mapOperatorAccount(operator, fleet, { dashboard });
}

function currentDevicePoint() {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({ lat: position.coords.latitude, lng: position.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: false, maximumAge: 5 * 60_000, timeout: 8000 },
    );
  });
}

// Where the operator is when they switch Active on ("current location") or
// off ("Last seen at …" for passengers), as a street / community name. Uses
// the last GPS point already shared, else a quick device fix; skipped when
// neither is available, so the operator's saved base still shows. Runs in
// the background and never blocks or fails the switch.
async function recordOperatorPlace(fleetId, active) {
  try {
    const { readLastOperatorPoint } = await import("./operatorLiveLocationService");
    const point = readLastOperatorPoint() || await currentDevicePoint();
    if (!point) return;
    const { reverseGeocodeLabel } = await import("../../Backend/services/locationSearchService");
    const label = await reverseGeocodeLabel(point);
    if (!label) return;
    await supabase
      .from("transport_fleets")
      .update(active
        ? { current_location_name: label, last_known_location_name: label }
        : { last_known_location_name: label })
      .eq("id", fleetId);
  } catch {
    // Best-effort only.
  }
}

export async function updateOperatorAvailability(fleetId, active, pauseReason = "") {
  if (!fleetId) throw new Error("Fleet profile is missing.");
  const now = new Date().toISOString();
  const { data: rows, error } = await supabase.rpc("set_transport_operator_availability", {
    p_fleet_id: fleetId,
    p_active: Boolean(active),
    p_pause_reason: pauseReason,
  });

  if (error) throw new Error(error.message);
  const data = Array.isArray(rows) ? rows[0] : rows;

  const activeStatus = data?.active_status || (active ? "active" : "offline");
  recordOperatorPlace(fleetId, activeStatus === "active");
  // A dashboard reopened within the cache window must show the new state.
  invalidateCache("operator-dashboard");
  patchStoredOperatorAccount({
    activeStatus,
    isVisibleToPassengers: Boolean(data?.is_visible_to_passengers ?? active),
    savedAt: data?.updated_at || now,
    dashboard: data ? { fleet: data } : undefined,
  });

  return data || {
    id: fleetId,
    active_status: activeStatus,
    is_visible_to_passengers: Boolean(active),
    updated_at: now,
  };
}

export async function updateTripControls(fleetId, controls) {
  if (!fleetId) throw new Error("Fleet profile is missing.");
  const { error } = await supabase
    .from("transport_fleets")
    .update({
      accepts_ride: Boolean(controls.acceptsRide),
      accepts_delivery: Boolean(controls.acceptsDelivery),
      max_distance_km: controls.maxDistanceKm ? Number(controls.maxDistanceKm) : null,
      operating_hours_start: controls.startTime || null,
      operating_hours_end: controls.endTime || null,
      pause_reason: controls.pauseReason || "",
      updated_at: new Date().toISOString(),
    })
    .eq("id", fleetId);

  if (error) throw new Error(error.message);
  invalidateCache("operator-dashboard");
}

/**
 * Saves a rider's delivery answers (deliverySetup.js) for one vehicle, with the
 * photo of their box or parcel space, which only KunThai's reviewers see.
 * `patch` comes from deliverySetupPatch(). Returns the vehicle's new answers.
 */
export async function saveDeliverySetup({ fleetId, operatorId, patch, photo = null }) {
  if (!fleetId || !operatorId) throw new Error("Fleet profile is missing.");
  if (photo) {
    const userId = await getCurrentUserId();
    const upload = await uploadTransportVerificationDocument({ file: photo, ownerUserId: userId, scope: "delivery-setup", label: "delivery_storage_photo" });
    await saveOperatorDocumentRows(operatorId, { "doc-delivery_storage_photo": upload });
  }
  // The newest answers, so nothing saved elsewhere meanwhile is lost.
  const { data: current } = await supabase.from("transport_fleets").select("safety_answers").eq("id", fleetId).maybeSingle();
  const answers = { ...(current?.safety_answers || {}), ...patch.answers };
  const { error } = await supabase
    .from("transport_fleets")
    .update({
      safety_answers: answers,
      delivery_body_type: patch.deliveryBodyType,
      max_load: patch.maxLoad,
      updated_at: new Date().toISOString(),
    })
    .eq("id", fleetId);
  if (error) throw new Error(error.message);
  invalidateCache("operator-dashboard");
  return answers;
}

export async function markOperatorAlertsRead(alertIds = []) {
  if (!alertIds.length) return;
  const { error } = await supabase
    .from("transport_operator_alerts")
    .update({ status: "read", read_at: new Date().toISOString() })
    .in("id", alertIds);
  if (error) throw new Error(error.message);
}

// A realtime change must not be answered from the 8-second dashboard cache.
export function invalidateOperatorDashboardCache() {
  invalidateCache("operator-dashboard");
}

// Ride and delivery requests still waiting for an answer on this operator's
// OTHER dashboards (their own vehicle, each company vehicle) while another one
// is showing, for the dashboard switcher's badge, like UrMall's business
// switcher. Keys: "solo" or the company id.
const WAITING_TRIP_STATUSES = ["pending_confirmation", "waiting_operator", "requested"];

function otherDashboardFleets(account) {
  const currentFleetId = account?.fleetId || "";
  const fleets = [];
  if (account?.soloFleetId && account.soloFleetId !== currentFleetId) fleets.push({ key: "solo", fleetId: account.soloFleetId });
  (account?.operatorCompanies || []).forEach((company) => {
    if (company.fleetId && company.fleetId !== currentFleetId && !company.noVehicle) fleets.push({ key: company.companyId, fleetId: company.fleetId });
  });
  return fleets;
}

export async function fetchOtherDashboardAttention(account) {
  const fleets = otherDashboardFleets(account);
  if (!fleets.length) return { total: 0, byDashboard: {} };
  const { data, error } = await supabase
    .from("transport_trips")
    .select("fleet_id")
    .in("fleet_id", fleets.map((item) => item.fleetId))
    .in("status", WAITING_TRIP_STATUSES)
    .limit(200);
  if (error) throw error;
  const keyByFleet = new Map(fleets.map((item) => [item.fleetId, item.key]));
  const byDashboard = {};
  (data || []).forEach((row) => {
    const key = keyByFleet.get(row.fleet_id);
    if (key) byDashboard[key] = (byDashboard[key] || 0) + 1;
  });
  return { total: Object.values(byDashboard).reduce((sum, count) => sum + count, 0), byDashboard };
}

// Any change to the trips of the operator's other vehicles.
export function subscribeOtherDashboardTrips(account, onChange) {
  const fleetIds = otherDashboardFleets(account).map((item) => item.fleetId);
  if (!fleetIds.length || typeof onChange !== "function") return () => {};
  const channel = supabase
    .channel(`transport-other-dashboards-${fleetIds.join("-")}-${Math.random().toString(36).slice(2)}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "transport_trips", filter: `fleet_id=in.(${fleetIds.join(",")})` }, onChange)
    .subscribe();
  return () => {
    supabase.removeChannel(channel);
  };
}

// `onJoined`: called each time the live line is (re)connected, so a booking
// sent while the phone slept or KunThai was in the background is read at
// once (such changes are never sent again).
export function subscribeOperatorTrips(fleetId, onChange, { onJoined = null } = {}) {
  if (!fleetId || typeof onChange !== "function") return () => {};

  const channel = supabase
    // Its own name each time: the home card and the dashboard can both listen.
    .channel(`transport-operator-trips-${fleetId}-${Math.random().toString(36).slice(2)}`)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "transport_trips", filter: `fleet_id=eq.${fleetId}` },
      onChange,
    )
    .subscribe((status) => {
      if (status === "SUBSCRIBED" && typeof onJoined === "function") onJoined();
    });

  return () => {
    supabase.removeChannel(channel);
  };
}

export async function clearOperatorAccount() {
  localStorage.removeItem(LEGACY_ACCOUNT_KEY);
  localStorage.removeItem(DRAFT_KEY);
}
