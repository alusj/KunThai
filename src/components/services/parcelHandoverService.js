// UrRide parcel hand-over (2026-10-22). A delivery is collected with the
// sender's pickup code and closed with the receiver's drop-off code; the
// sender and the receiver (through a public link) can follow the rider.
// Server side: supabase/migrations/20261022140000_urride_parcel_handover.sql.
// Who hands it over and who receives it can be two other people, each with
// their own KunThai account or none (2026-12-26):
// supabase/migrations/20270102093700_urride_delivery_giver_and_receiver.sql.

import supabase from "../../Backend/lib/supabaseClient";
import { friendlyErrorMessage } from "../../Backend/services/friendlyErrorService";
import { publicAppOrigin } from "../../Backend/services/nativeShare";
import { markTransportParcelCollected, updateTransportTripStatus } from "./bookingService";

const TRACK_PATH = "/track/";

// Before the migration is applied the functions do not exist yet; the app
// then keeps working without codes instead of blocking every delivery.
function isMissingFunction(error) {
  return error?.code === "PGRST202" || /could not find the function/i.test(error?.message || "");
}

function toNumberOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function normalizeParcelTracking(row) {
  if (!row || typeof row !== "object") return null;
  return {
    status: row.status || "",
    pickupCode: row.pickup_code || "",
    dropoffCode: row.dropoff_code || "",
    trackingToken: row.tracking_token || "",
    // The giver's own link, and who already has the parcel in their KunThai.
    pickupToken: row.pickup_token || "",
    giverIsMe: row.giver_is_me !== false,
    receiverIsMe: Boolean(row.receiver_is_me),
    giverInApp: Boolean(row.giver_in_app),
    receiverInApp: Boolean(row.receiver_in_app),
    giverName: row.giver_name || "",
    giverPhone: row.giver_phone || "",
    receiverName: row.receiver_name || "",
    receiverPhone: row.receiver_phone || "",
    // On the public page: whose link this is.
    role: row.role === "giver" ? "giver" : "receiver",
    collectedAt: row.collected_at || "",
    deliveredAt: row.delivered_at || "",
    riderLat: toNumberOrNull(row.rider_lat),
    riderLng: toNumberOrNull(row.rider_lng),
    riderLocatedAt: row.rider_located_at || "",
    title: row.title || "",
    pickupLabel: row.pickup_label || "",
    destinationLabel: row.destination_label || "",
    riderName: row.rider_name || "",
    fleetType: row.fleet_type || "",
    plateNumber: row.plate_number || "",
  };
}

/** Sender: codes, the receiver link token and the rider's live position. */
export async function fetchParcelTracking(tripId) {
  if (!tripId) return null;
  const { data, error } = await supabase.rpc("transport_parcel_tracking", { p_trip_id: tripId });
  if (error) {
    if (isMissingFunction(error)) return null;
    throw new Error(friendlyErrorMessage(error, "Unable to load parcel tracking."));
  }
  return normalizeParcelTracking(data);
}

/** Receiver (no sign-in): what the tracking link shows. */
export async function fetchPublicParcelTracking(token) {
  if (!token) return null;
  const { data, error } = await supabase.rpc("transport_public_parcel_tracking", { p_token: token });
  if (error) throw new Error(friendlyErrorMessage(error, "Unable to load this parcel."));
  return normalizeParcelTracking(data);
}

export function normalizeMyParcel(row) {
  return {
    tripId: row?.trip_id || "",
    role: row?.role === "giver" ? "giver" : "receiver",
    status: row?.status || "",
    parcel: row?.parcel || "",
    bookerName: row?.booker_name || "",
    place: row?.place || "",
    scheduledAt: row?.scheduled_at || "",
    riderName: row?.rider_name || "",
    riderPhone: row?.rider_phone || "",
    fleetType: row?.fleet_type || "",
    plateNumber: row?.plate_number || "",
    code: row?.code || "",
    riderLat: toNumberOrNull(row?.rider_lat),
    riderLng: toNumberOrNull(row?.rider_lng),
    riderLocatedAt: row?.rider_located_at || "",
  };
}

/** Parcels someone else booked that I hand over or receive. */
export async function fetchMyParcels() {
  const { data, error } = await supabase.rpc("transport_my_parcels");
  if (error) {
    if (isMissingFunction(error)) return [];
    throw new Error(friendlyErrorMessage(error, "Unable to load your parcels."));
  }
  return (Array.isArray(data) ? data : []).map(normalizeMyParcel).filter((parcel) => parcel.tripId);
}

/** "This is not for me": it leaves my KunThai and the booker is told. */
export async function sayParcelNotMine(tripId) {
  const { error } = await supabase.rpc("transport_parcel_not_mine", { p_trip_id: tripId });
  if (error) throw new Error(friendlyErrorMessage(error, "Couldn't remove this parcel."));
}

function announceTripUpdate(tripId) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("transport-trip-updated", { detail: { trip: { id: tripId } } }));
}

// { ok: true } or { ok: false, reason: "wrong_code" | "locked" | "wrong_status", attemptsLeft }.
async function runHandover(rpcName, tripId, code, fallback) {
  const { data, error } = await supabase.rpc(rpcName, { p_trip_id: tripId, p_code: String(code || "").trim() });
  if (error) {
    if (isMissingFunction(error)) {
      await fallback();
      announceTripUpdate(tripId);
      return { ok: true };
    }
    throw new Error(friendlyErrorMessage(error, "Unable to update this delivery."));
  }
  const result = {
    ok: Boolean(data?.ok),
    reason: data?.reason || "",
    attemptsLeft: data?.attempts_left ?? null,
  };
  if (result.ok) announceTripUpdate(tripId);
  return result;
}

/** Operator: the sender's pickup code moves the delivery to in_progress. */
export function collectParcel(tripId, code) {
  return runHandover("transport_parcel_collect", tripId, code, () => markTransportParcelCollected(tripId));
}

/** Operator: the receiver's drop-off code completes the delivery. */
export function deliverParcel(tripId, code) {
  return runHandover("transport_parcel_deliver", tripId, code, () =>
    updateTransportTripStatus(tripId, "completed", { endedBy: "operator" }));
}

export function normalizeDropoffSend(data) {
  return {
    ok: Boolean(data?.ok),
    reason: data?.reason || "",
    throttled: Boolean(data?.throttled),
    newCode: Boolean(data?.new_code),
    receiverNotified: Boolean(data?.receiver_notified),
    expiresAt: data?.expires_at || "",
    retryIn: Number.isFinite(Number(data?.retry_in)) ? Number(data.retry_in) : 60,
  };
}

/**
 * Operator at the drop-off: send the drop-off code to the receiver's KunThai
 * account (when the receiver phone has one) and to the sender. The operator
 * never gets the code. Server side:
 * supabase/migrations/20261222120000_urride_dropoff_code_at_arrival.sql.
 * Before that migration is applied this answers { ok: true, legacy: true } and
 * the old flow (the sender passes the code on) still works.
 */
export async function sendDropoffCode(tripId) {
  const { data, error } = await supabase.rpc("transport_parcel_send_dropoff_code", { p_trip_id: tripId });
  if (error) {
    if (isMissingFunction(error)) return { ...normalizeDropoffSend({ ok: true }), legacy: true };
    throw new Error(friendlyErrorMessage(error, "Unable to send the drop-off code."));
  }
  return { ...normalizeDropoffSend(data), legacy: false };
}

// Served by src/main.jsx (PublicParcelTrackingPage).
export function buildParcelTrackingUrl(token) {
  return token ? `${publicAppOrigin()}${TRACK_PATH}${encodeURIComponent(token)}` : "";
}

/** A text message to the receiver, prefilled when the sender gave the number. */
export function buildReceiverSmsUrl(phone, body) {
  const number = String(phone || "").replace(/[^\d+]/g, "");
  if (!number) return "";
  // iOS reads "&body=", Android "?body="; "?&body=" works on both.
  return `sms:${number}?&body=${encodeURIComponent(body)}`;
}

export function mapsUrlFor(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return "";
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
}
