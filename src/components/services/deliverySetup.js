import { PARCEL_KINDS } from "./deliveryBooking.js";

// What a rider answers before they start taking parcels (2026-12-26). Carrying
// people says nothing about carrying parcels, so switching to deliveries, or
// adding them to rides, asks once: where parcels go, a photo of it, what they
// carry and how heavy. Going back to rides asks nothing.
//
// Kept in the vehicle's `safety_answers` beside the registration answers, plus
// `delivery_body_type` and `max_load`, which passengers already see.

/** "bike" | "tricycle" | "van": the questions differ by vehicle. */
export function deliveryVehicle(fleetType) {
  const type = String(fleetType || "").trim().toLowerCase();
  if (["motorcycle", "motorbike", "bike"].includes(type)) return "bike";
  if (["tricycle", "keke"].includes(type)) return "tricycle";
  return "van";
}

// Where the yes/no storage answer is kept. Bikes and tricycles keep the key
// the registration already uses.
const STORAGE_KEY = { bike: "deliveryBox", tricycle: "coveredSpace", van: "cargoSpace" };

// How parcels travel when there is no box or closed space.
export const CARRY_WAYS = { bike: ["bag", "rack"], tricycle: ["seat", "open"], van: ["seat", "open"] };

// Heaviest parcel, in kg.
export const LOAD_STEPS = { bike: [5, 10, 20, 30], tricycle: [20, 50, 100, 200], van: [50, 100, 300, 500] };

// The items an operator picks from; their own words go beside them.
export const SETUP_ITEMS = PARCEL_KINDS.filter((kind) => kind !== "other");

function text(value) {
  return String(value || "").trim();
}

function yes(value) {
  return text(value).toLowerCase() === "yes";
}

/** What an operator carries: item keys, then their own words. */
export function deliveryItemsOf(answers) {
  const items = Array.isArray(answers?.deliveryItems) ? answers.deliveryItems.filter((item) => SETUP_ITEMS.includes(item)) : [];
  const other = text(answers?.deliveryItemsOther).slice(0, 80);
  return other ? [...items, other] : items;
}

export function isDeliveryReady(answers) {
  return Boolean(answers?.deliveryReadyAt);
}

/**
 * True when turning deliveries on must ask the questions first. Someone who
 * registered for deliveries (or for both) answered at registration.
 */
export function needsDeliverySetup({ answers, category, wasAccepting = false } = {}) {
  if (isDeliveryReady(answers) || wasAccepting) return false;
  return !/deliver|both/i.test(text(category));
}

/** The form's starting answers, from what is already known. */
export function deliverySetupDraft({ answers = {}, fleetType, maxLoad = "" } = {}) {
  const vehicle = deliveryVehicle(fleetType);
  const ready = isDeliveryReady(answers);
  const load = Number.parseInt(maxLoad, 10);
  return {
    // The registration fills "Yes" in by itself, so only a finished setup counts.
    storage: ready ? (yes(answers[STORAGE_KEY[vehicle]]) ? "yes" : "no") : "",
    carry: CARRY_WAYS[vehicle].includes(answers.deliveryCarry) ? answers.deliveryCarry : "",
    items: Array.isArray(answers.deliveryItems) ? answers.deliveryItems.filter((item) => SETUP_ITEMS.includes(item)) : [],
    itemsOther: text(answers.deliveryItemsOther),
    maxLoad: LOAD_STEPS[vehicle].includes(load) ? load : null,
    agreed: ready,
  };
}

/** The first question still open: "storage" | "photo" | "carry" | "items" | "load" | "agree", or "" when done. */
export function deliverySetupGap(draft, { hasPhoto = false } = {}) {
  if (!draft.storage) return "storage";
  if (draft.storage === "yes" && !hasPhoto) return "photo";
  if (draft.storage === "no" && !draft.carry) return "carry";
  if (!draft.items.length && !text(draft.itemsOther)) return "items";
  if (!draft.maxLoad) return "load";
  if (!draft.agreed) return "agree";
  return "";
}

function bodyType(vehicle, draft) {
  if (draft.storage === "yes") return vehicle === "bike" ? "Delivery box" : "Covered cargo";
  if (draft.carry === "seat") return "Passenger + cargo";
  return draft.carry === "open" ? "Open cargo" : "";
}

/** What is saved: { answers, deliveryBodyType, maxLoad }. Other answers stay. */
export function deliverySetupPatch(draft, { answers = {}, fleetType, now = new Date().toISOString() } = {}) {
  const vehicle = deliveryVehicle(fleetType);
  return {
    answers: {
      ...answers,
      [STORAGE_KEY[vehicle]]: draft.storage === "yes" ? "Yes" : "No",
      deliveryCarry: draft.storage === "yes" ? "" : draft.carry,
      deliveryItems: draft.items,
      deliveryItemsOther: text(draft.itemsOther).slice(0, 80),
      deliveryReadyAt: now,
    },
    deliveryBodyType: bodyType(vehicle, draft),
    maxLoad: `${draft.maxLoad} kg`,
  };
}
