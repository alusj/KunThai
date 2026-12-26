import { useSyncExternalStore } from "react";

import { getLocale, t, uiText } from "../../../i18n/index.js";
import { KAI_TRIP_FLOW_COPY } from "../../../i18n/kaiTripFlow";
import { searchLocations } from "../locationSearchService";
import { getPreciseCurrentPosition } from "../../utils/precisePosition";
import { readCachedBuyerLocation } from "../../utils/buyerLocationContext";
import { readLocationAccuracy, requestPreciseLocation } from "../../../components/services/preciseLocationAccess";
import { cleanAddressString } from "../../utils/geoAddress";
import { getOnboardingProfile } from "../onboardingService";
import { formatCountryMoney, formatInternationalPhone, getActiveCountryProfile, getCountryPhoneHint, validateInternationalPhone } from "../../../data/globalCountryProfiles";
import { getTransportCapabilities } from "../../../data/globalTransportCapabilities";
import { getTransportSavedPlaces } from "../../../components/services/passengerTransportService";
import { PARCEL_KINDS, PARCEL_SIZES, senderIdentity } from "../../../components/services/deliveryBooking";
import { getSavedAddressContact } from "../../../components/shared/savedAddresses/savedAddressModel";
import { findBookableFleetByCode } from "../../../components/services/transportFleetService";
import { estimateOpenBookingFares, maxPassengersForVehicle, roundOfferAmount } from "../../../components/services/openBookingService";
import { calculateBookingRoute, calculateFleetFare } from "../../../components/services/transportPricingService";
import { getBookingLocationInputValue, normalizeBookingLocationPoint } from "../../../components/transport/booking/bookingLocationPreferences";
import { runAiTask } from "./aiService";
import { hasAiConsent } from "./aiConsent";
import { openKaiTripBooking } from "./aiEntityNavigation";
import { cancelFormGuide } from "./formGuideFlow";
import { fleetOffersService } from "../../../components/services/fleetServiceOffer";
import { enterKaiFlow, registerKaiFlow } from "./kaiFlowSwitch";
import { DELIVERY_PARTS, deliveryDraftFields, deliverySummary, nextDeliveryStep } from "./kaiDeliverySteps";
import {
  distanceMeters,
  extractPhone,
  extractPlaceQuery,
  fold,
  formatDistanceShort,
  looksLikeSentence,
  parcelKindInRequest,
  toLocalDateTimeValue,
  understandTripAnswer,
  understandTripRequest,
} from "./tripAnswerParsing";

// KAI — guided UrRide booking.
//
// "Plan trip" on a place KAI found no longer jumps to the map. KAI asks the
// booking questions in the chat, one at a time: a ride or a parcel, open
// booking or a chosen operator (by their code only), then everything the
// booking form needs. The answers are handed to UrRide's REAL booking form,
// already filled in; the person checks it there and presses Send. KAI never
// books anything.
//
// Book Ride and Send Delivery are two bookings with their own questions, as in
// UrRide itself (kaiDeliverySteps.js): a parcel has someone who hands it over
// and someone who receives it, never passengers or hours.
//
// The flow is deterministic (no model call per question), so it cannot skip a
// question, invent an operator, or send a booking by itself. Typed answers are
// read the way people write them ("I'm going to Upgun", "yeah", "we are 3",
// "tomorrow at 9", see tripAnswerParsing.js). Only when a place answer still
// finds nothing does KAI ask the AI to pick the place out of the sentence; the
// place itself always comes from KunThai's place search.

let state = idleState();
const listeners = new Set();
let runToken = 0;

function idleState() {
  // picker: the map pin picker KAI opened over the chat ({ kind, start }).
  return { active: false, place: null, transcript: [], question: null, busy: "", data: {}, picker: null };
}

function emit(patch) {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTripBookingFlow() {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

export function getTripBookingFlow() {
  return state;
}

/** Copy in the person's language (falls back to English). */
export function tripText(key, vars = null) {
  const copy = KAI_TRIP_FLOW_COPY[getLocale()] || KAI_TRIP_FLOW_COPY.en;
  const template = copy[key] ?? KAI_TRIP_FLOW_COPY.en[key] ?? key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name) => (vars[name] !== undefined && vars[name] !== null ? String(vars[name]) : match));
}

/** While a parcel is being booked: the line of the same name written for it. */
function flowText(key, vars = null) {
  const parcelKey = `${key}Parcel`;
  return tripText(isParcel() && KAI_TRIP_FLOW_COPY.en[parcelKey] ? parcelKey : key, vars);
}

function isParcel() {
  return state.data.mode === "delivery";
}

let messageSeq = 0;
function message(from, text, extra = {}) {
  messageSeq += 1;
  return { id: `trip-${Date.now().toString(36)}-${messageSeq}`, from, text, ...extra };
}

function say(text, extra = {}) {
  emit({ transcript: [...state.transcript, message("kai", text, extra)] });
}

// `wrap`: the options are short words of one kind, shown side by side.
function ask(step, text, { options = [], input = null, card = null, wrap = false } = {}) {
  emit({
    transcript: [...state.transcript, message("kai", text, card ? { card } : {})],
    question: { step, options, input, wrap },
    busy: "",
  });
}

/** The same question again, after an answer KAI could not use. */
function reask(question, text) {
  ask(question.step, text, { options: question.options, input: question.input, wrap: question.wrap });
}

function answered(label) {
  emit({ transcript: [...state.transcript, message("user", label)], question: null });
}

function setData(patch) {
  emit({ data: { ...state.data, ...patch } });
}

function country() {
  return getActiveCountryProfile();
}

function formatWhen(date) {
  return date.toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

// What the operator reads: the place's name AND its address ("Central
// Market, Main Street"), not the address alone.
function placeText(point, fallbackName = "") {
  const address = getBookingLocationInputValue(point);
  const name = String(point?.name || fallbackName || "").trim();
  if (!name || name === address || address.toLowerCase().includes(name.toLowerCase())) return address || name;
  return address ? `${name}, ${address}` : name;
}

// --- where the passenger is now --------------------------------------------------
//
// For "2.4 km away" on the places KAI suggests. Read without ever showing a
// location prompt: a recent fix the app already has, or a quick one when the
// phone already allows KunThai to use location.

const ORIGIN_MAX_AGE_MS = 10 * 60 * 1000;
let quietOrigin = null;
let originRequest = null;

function knownOrigin() {
  if (state.data.originPoint) return state.data.originPoint;
  if (quietOrigin && Date.now() - quietOrigin.at < ORIGIN_MAX_AGE_MS) return quietOrigin;
  const cached = readCachedBuyerLocation();
  const lat = Number(cached?.latitude);
  const lng = Number(cached?.longitude);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

async function locationAlreadyAllowed() {
  const native = await readLocationAccuracy().catch(() => null);
  if (native?.platform) return ["whenInUse", "always"].includes(native.authorization);
  if (typeof navigator === "undefined" || !navigator.permissions?.query) return false;
  try {
    return (await navigator.permissions.query({ name: "geolocation" })).state === "granted";
  } catch {
    return false;
  }
}

async function readQuietPosition() {
  if (typeof navigator === "undefined" || !navigator.geolocation) return null;
  if (!(await locationAlreadyAllowed())) return null;
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({ lat: position.coords.latitude, lng: position.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: false, maximumAge: 5 * 60 * 1000, timeout: 6000 },
    );
  });
}

function primeOrigin() {
  if (knownOrigin() || originRequest) return;
  originRequest = readQuietPosition()
    .then((point) => {
      if (point) quietOrigin = { ...point, at: Date.now() };
    })
    .catch(() => {})
    .finally(() => {
      originRequest = null;
    });
}

async function waitForOrigin(maxWaitMs = 1500) {
  if (!knownOrigin() && originRequest) {
    await Promise.race([originRequest, new Promise((resolve) => setTimeout(resolve, maxWaitMs))]);
  }
  return knownOrigin();
}

function distanceHint(point, from) {
  const meters = from ? distanceMeters(from, point) : null;
  return meters === null ? "" : tripText("distanceAway", { distance: formatDistanceShort(meters, getLocale()) });
}

// --- finding a typed place -----------------------------------------------------------

async function findPlaces(query, near) {
  const center = near ? { lat: near.lat, lng: near.lng, countryCode: country().iso2 } : null;
  return searchLocations(query, center, { limit: 5, countryCode: String(country().iso2 || "").toLowerCase() }).catch(() => []);
}

// Only when the place could not be read from the answer: the AI picks it out
// of the sentence (any language, Krio included). Never prompts for AI consent
// mid-booking, and never waits long.
async function aiPlaceFromText(text, kind) {
  if (!hasAiConsent()) return { place: "", from: "" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await runAiTask({
      task: "urride.place_from_text",
      surface: "urride",
      input: { text: String(text).slice(0, 240), kind },
      signal: controller.signal,
    });
    const result = response?.result || {};
    return { place: result.found ? String(result.place || "").trim() : "", from: String(result.from || "").trim() };
  } catch {
    return { place: "", from: "" };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Search a typed place answer: "I'm going to Upgun please" searches "Upgun".
 * Returns { places, query } (query = what was searched, for the messages), or
 * null when the booking was cancelled or restarted meanwhile.
 */
async function lookUpPlace(raw, kind, near) {
  const token = runToken;
  const { query, from } = extractPlaceQuery(raw, { locale: getLocale(), kind });
  if (from && kind === "destination") setData({ pickupHint: from });
  emit({ busy: tripText("searchingFor", { place: query }) });
  let places = await findPlaces(query, near);
  if (token !== runToken) return null;
  let searched = query;

  if (!places.length || looksLikeSentence(query)) {
    emit({ busy: tripText("understanding") });
    const ai = await aiPlaceFromText(raw, kind);
    if (token !== runToken) return null;
    if (ai.from && kind === "destination" && !state.data.pickupHint) setData({ pickupHint: ai.from });
    if (ai.place && fold(ai.place) !== fold(query)) {
      emit({ busy: tripText("searchingFor", { place: ai.place }) });
      const more = await findPlaces(ai.place, near);
      if (token !== runToken) return null;
      if (more.length) {
        places = more;
        searched = ai.place;
      } else if (!places.length) {
        searched = ai.place;
      }
    }
  }
  return { places, query: searched };
}

// A found place as a button: its name in bold, then how far it is and its
// area ("2.4 km away · Cline Town, Bambara Town"). The same place listed twice
// by the search (same name, a few metres apart) is shown once.
function placeOptions(places, origin, { keepPoint = false } = {}) {
  const kept = [];
  places.forEach((place, index) => {
    const point = normalizeBookingLocationPoint(place);
    if (!point) return;
    const name = String(place.name || "").trim();
    const address = String(place.address || "").trim();
    const label = (name || address).slice(0, 60);
    if (!label) return;
    const twin = kept.some((option) => fold(option.label) === fold(label) && (distanceMeters(option.point, point) ?? Infinity) < 150);
    if (twin) return;
    const area = name
      ? address.split(",").map((part) => part.trim()).filter((part) => part && fold(part) !== fold(name)).slice(0, 2).join(", ")
      : "";
    kept.push({
      value: `found:${index}`,
      label,
      hint: [distanceHint(point, origin), area].filter(Boolean).join(" · "),
      place: keepPoint ? point : place,
      point,
    });
  });
  return kept.map((option) => {
    const { point: _point, ...button } = option;
    return button;
  });
}

function pinOption() {
  return { value: "__pin", label: tripText("dropPin") };
}

// --- start / stop ------------------------------------------------------------

/**
 * "Help me book a ride" or "Help me send a parcel" with no place yet: KAI asks
 * where to, searches it with KunThai's place search, and the chosen place
 * starts the guided booking below. No model call, so the suggestion always
 * leads to a booking. `mode`: which of the two bookings was asked for.
 */
export function startTripFromScratch(requestText = "", { mode = "" } = {}) {
  cancelFormGuide({ silent: true });
  enterKaiFlow("trip");
  runToken += 1;
  state = idleState();
  emit({ active: true, transcript: requestText ? [message("user", requestText)] : [], data: mode ? { mode } : {} });
  primeOrigin();
  askDestination();
}

function askDestination(prefix = "") {
  ask("destination", prefix || flowText("askDestination"), {
    options: [...savedPlaceOptions(), pinOption()],
    input: { type: "text", placeholder: tripText("destinationPlaceholder") },
  });
}

async function searchDestination(raw) {
  // The whole sentence is kept: once its place is chosen, the rest of it
  // ("… for 3 people now") answers the questions after it.
  if (!state.data.editing) setData({ requestText: String(raw || "") });
  const near = await waitForOrigin();
  const found = await lookUpPlace(raw, "destination", near);
  if (!found) return;
  const options = placeOptions(found.places, knownOrigin());
  if (!options.length) {
    askDestination(tripText("noResultsFor", { place: found.query }));
    return;
  }
  ask("destination", flowText("pickDestination"), {
    options: [...options, pinOption()],
    input: { type: "text", placeholder: tripText("destinationPlaceholder") },
  });
}

/**
 * Start (or restart) the guided booking for a place KAI's place search found.
 * `request` is the person's own message ("I need a keke to Upgun for 3
 * people now"): what it already says is not asked again.
 */
export function startTripBooking(place, { keepTranscript = false, request = "" } = {}) {
  cancelFormGuide({ silent: true });
  enterKaiFlow("trip");
  const dropoffPoint = normalizeBookingLocationPoint(place);
  const transcript = keepTranscript ? state.transcript : [];
  // A GPS fix and a "from …" the person already gave carry over.
  const carried = keepTranscript ? { originPoint: state.data.originPoint, pickupHint: state.data.pickupHint } : {};
  const asked = keepTranscript ? state.data.mode || "" : "";
  const requestText = String(request || (keepTranscript ? state.data.requestText : "") || "");
  const wanted = requestText ? understandTripRequest(requestText, { locale: getLocale() }) : null;
  const from = requestText && !carried.pickupHint ? extractPlaceQuery(requestText, { locale: getLocale() }).from : "";
  runToken += 1;
  state = { ...idleState(), transcript };
  emit({
    active: true,
    place,
    data: {
      ...carried,
      ...(from ? { pickupHint: from } : {}),
      dropoff: placeText(dropoffPoint, place?.name) || place?.name || "",
      dropoffPoint,
      dropoffName: place?.name || "",
    },
  });
  primeOrigin();
  // A parcel stays a parcel when the place is typed with a vehicle ("Upgun by bike").
  const mode = asked === "delivery" && !wanted?.passengers ? "delivery" : wanted?.mode || asked;
  if (mode) setData({ mode });
  if (startFromRequest(place, wanted, requestText)) return;
  if (mode) {
    askMethod();
    return;
  }
  ask("mode", tripText("askRideOrParcel", { place: place?.name || "" }), {
    options: [
      { value: "ride", label: t("urride.dashboard.bookRideTitle"), hint: tripText("rideHint"), primary: true },
      { value: "delivery", label: t("urride.dashboard.sendDeliveryTitle"), hint: tripText("deliveryHint"), primary: true },
    ],
  });
}

function askMethod() {
  ask("method", flowText("intro", { place: state.data.dropoffName }), {
    options: [
      { value: "open", label: tripText("methodOpen"), hint: tripText("methodOpenHint") },
      { value: "operator", label: tripText("methodOperator"), hint: tripText("methodOperatorHint") },
    ],
  });
}

// --- what the first message already said ----------------------------------------

/**
 * When the message named a vehicle, a passenger count or a time, the booking
 * goes out as an open booking (a chosen operator needs their code, which a
 * sentence never has) and KAI says back what it took from the message, so a
 * misread is caught at once. Only what will really be used is said back: a
 * vehicle this country offers, a count the vehicle seats, a time not passed.
 * Each answer is used once; changing it later from the summary asks again.
 */
function startFromRequest(place, wanted, requestText) {
  if (!wanted || !(wanted.mode || wanted.vehicle || wanted.passengers || wanted.when)) return false;
  const mode = state.data.mode || "ride";
  const vehicle = vehicleOptions(mode).find((option) => option.value === wanted.vehicle) || null;
  const seats = maxPassengersForVehicle(vehicle?.value || "");
  const passengers = mode === "ride" && wanted.passengers && (!vehicle || wanted.passengers <= seats) ? wanted.passengers : null;
  const at = wanted.when?.at instanceof Date && wanted.when.at.getTime() > Date.now() + 60_000 ? wanted.when.at : null;
  const when = wanted.when?.kind === "now" ? { kind: "now" } : at ? { kind: "later", at } : wanted.when?.kind === "later" ? { kind: "later" } : null;
  const parcelKind = mode === "delivery" ? parcelKindInRequest(requestText, { locale: getLocale() }) : "";
  setData({ kind: "open", mode, request: { vehicle, passengers, when }, ...(parcelKind ? { parcelKind } : {}) });
  const details = [
    vehicle ? vehicle.label : tripText(mode),
    parcelKind ? parcelKindText(parcelKind) : "",
    passengers ? `${tripText("rowPassengers")}: ${passengers}` : "",
    when?.kind === "now" ? tripText("now") : at ? formatWhen(at) : "",
  ].filter(Boolean).join(" · ");
  say(flowText("introNoted", { place: place?.name || "", details }));
  askAfterMode();
  return true;
}

/** One answer from the first message, used once. */
function takeRequest(key) {
  const request = state.data.request;
  if (!request || request[key] == null) return null;
  setData({ request: { ...request, [key]: null } });
  return request[key];
}

function vehicleOptions(mode = state.data.mode) {
  const capabilities = getTransportCapabilities(country().iso2);
  return (mode === "delivery" ? capabilities.deliveryOptions : capabilities.rideOptions)
    .map((option) => ({ value: option.value, label: uiText(option.displayName || option.label) }));
}

function chooseDestination(place) {
  if (state.data.editing) return changeDropoff(place);
  return startTripBooking(place, { keepTranscript: true });
}

registerKaiFlow("trip", () => cancelTripBooking({ silent: true }));

export function cancelTripBooking({ silent = false } = {}) {
  // Silent = "New chat": wipe everything, including a finished or cancelled
  // booking's messages (those are no longer `active` but still on screen).
  if (silent) {
    runToken += 1;
    state = idleState();
    emit({});
    return;
  }
  if (!state.active) return;
  runToken += 1;
  emit({ question: null, busy: "", picker: null });
  say(tripText("cancelled"));
  emit({ active: false });
}

export function restartTripBooking() {
  if (state.place) startTripBooking(state.place);
}

// --- answering -----------------------------------------------------------------

/** The person tapped one of the current question's options. */
export function chooseTripOption(value) {
  const question = state.question;
  if (!question || state.busy) return;
  const option = question.options.find((item) => item.value === value);
  if (!option) return;
  answered(option.label);
  handle(question.step, option.value, option);
}

/** Whether typed chat text should go to the flow instead of the AI model. */
export function tripFlowWantsText() {
  return Boolean(state.active && state.question);
}

/** The person typed an answer in the chat box. */
export function submitTripText(raw) {
  const question = state.question;
  const text = String(raw || "").trim();
  if (!question || !text || state.busy) return;
  const meaning = understandTripAnswer(question.step, text, {
    options: question.options,
    rows: question.step === "summary" ? editableRows() : [],
  });
  answered(text);
  if (!meaning || ("option" in meaning && !meaning.option)) {
    reask(question, tripText("notUnderstood"));
    return;
  }
  if (meaning.option) {
    handle(question.step, meaning.option.value, meaning.option);
    return;
  }
  if (meaning.search !== undefined) {
    handle(question.step, meaning.search, null, { typed: true });
    return;
  }
  if (meaning.at) {
    scheduleAt(meaning.at);
    return;
  }
  if (meaning.amount) {
    setOwnAmount(meaning.amount);
    return;
  }
  if (meaning.person) {
    setPerson(question.step, meaning.person);
    return;
  }
  if (meaning.parcel) {
    setData({ parcelKind: meaning.parcel.kind, packageDescription: meaning.parcel.description.slice(0, 200) });
    continueDelivery();
    return;
  }
  if (meaning.edit !== undefined) {
    if (meaning.edit) startEdit(meaning.edit);
    else reask(question, tripText("whichRow"));
    return;
  }
  handle(question.step, meaning.value, null, { typed: true });
}

/** A date/time answer from the inline picker ("YYYY-MM-DDTHH:mm"). */
export function submitTripDateTime(value) {
  const question = state.question;
  if (!question || question.step !== "whenAt" || !value) return;
  const when = new Date(value);
  if (Number.isNaN(when.getTime()) || when.getTime() < Date.now()) {
    ask("whenAt", tripText("timeInPast"), { input: { type: "datetime" } });
    return;
  }
  answered(formatWhen(when));
  setData({ pickupTime: "schedule", scheduledAt: value });
  proceed(askAfterWhen);
}

// A time read from a typed answer ("tomorrow at 9"): said back, so a misread
// is caught at once; the summary shows it again.
function scheduleAt(at) {
  if (!(at instanceof Date) || Number.isNaN(at.getTime()) || at.getTime() < Date.now() + 60_000) {
    ask("whenAt", tripText("timeInPast"), { input: { type: "datetime" } });
    return;
  }
  setData({ pickupTime: "schedule", scheduledAt: toLocalDateTimeValue(at) });
  say(flowText("scheduledFor", { time: formatWhen(at) }));
  proceed(askAfterWhen);
}

function setOwnAmount(raw) {
  const amount = roundOfferAmount(String(raw).replace(/[^\d.]/g, ""));
  if (!(amount > 0)) return askAmount(tripText("invalidNumber"));
  setData({ offerChoice: "custom", customAmount: String(amount), offerAmount: amount });
  return proceed(showSummary);
}

// --- changing one answer from the summary -------------------------------------------

/**
 * While a summary row is being changed (`data.editing`), each answer goes back
 * to the summary instead of on to the next question. A new pickup, drop-off
 * or vehicle changes an open booking's prices, so the fare is asked again.
 */
function proceed(next) {
  if (state.data.editing) return finishEdit();
  return next();
}

function finishEdit() {
  if (state.data.kind === "open" && state.data.fareStale) {
    setData({ fareStale: false });
    return askFare();
  }
  setData({ editing: "", fareStale: false });
  return showSummary();
}

/** The person tapped a row of the summary to change it. */
export function editTripAnswer(key) {
  const question = state.question;
  if (!question || question.step !== "summary" || state.busy) return;
  const row = tripSummaryRows().find((item) => item[2] === key);
  answered(tripText("changeRow", { row: row ? row[0] : key }));
  startEdit(key);
}

function startEdit(key) {
  setData({ editing: key });
  if (key === "sender" || key === "receiver" || key === "parcel") {
    setData({ ...DELIVERY_PARTS[key], ...(key === "parcel" ? {} : { checkOwn: true }) });
    return continueDelivery();
  }
  switch (key) {
    case "dropoff":
      return askDestination();
    case "pickup":
      return askPickup();
    case "vehicle":
      return askVehicle();
    case "passengers":
      return ask("passengers", tripText("askPassengers"), passengerQuestion());
    case "billing":
      return askBilling();
    case "when":
      return askWhen();
    case "contact":
      return ask("name", tripText("askName"), { input: { type: "text", placeholder: tripText("namePlaceholder") } });
    case "note":
      return askNote();
    case "fare":
      return askFare();
    default:
      setData({ editing: "" });
      return showSummary();
  }
}

async function changeDropoff(place) {
  const point = normalizeBookingLocationPoint(place);
  if (!point) return askDestination();
  emit({ place });
  setData({
    dropoff: placeText(point, place?.name) || place?.name || "",
    dropoffPoint: point,
    dropoffName: place?.name || "",
    frontPictureUrl: "",
    fareStale: state.data.kind === "open",
  });
  if (await showRoute()) proceed(showSummary);
}

// --- the questions -----------------------------------------------------------

function handle(step, value, option, { typed = false } = {}) {
  switch (step) {
    case "destination":
      if (value === "__pin") return openPicker("dropoff");
      // A saved place's point may have no name of its own: its label names it.
      if (!typed && option?.place) return chooseDestination({ ...option.place, name: option.place.name || option.label });
      return searchDestination(value);
    case "dropoffConfirm":
      if (typed) return searchDestination(value);
      if (value === "yes" && state.data.pendingDropoff) {
        const pinned = state.data.pendingDropoff;
        setData({ pendingDropoff: null });
        return chooseDestination(pinned);
      }
      if (value === "pin") return openPicker("dropoff");
      return askDestination();
    case "mode":
      setData({ mode: value });
      return askMethod();
    case "method":
      setData({ kind: value });
      if (value === "operator") return askOperatorCode(tripText("askCode"));
      return askAfterMode();
    case "operatorCode":
      if (value === "__open") {
        setData({ kind: "open" });
        return askAfterMode();
      }
      return lookupOperator(value);
    case "vehicle": {
      setData({ fleetType: value, vehicleLabel: option?.label || value });
      if (state.data.editing) {
        // A smaller vehicle seats fewer people.
        const max = maxPassengers();
        if (Number(state.data.passengers || 1) > max) setData({ passengers: String(max) });
        setData({ fareStale: true });
      }
      return proceed(askAfterVehicle);
    }
    case "pickup":
      if (value === "__current") return locateCurrentPickup();
      if (value === "__pin") return openPicker("pickup");
      if (!typed && option?.place) return setPickup(option.place);
      return searchPickup(value);
    case "pickupConfirm":
      if (typed) return searchPickup(value);
      if (value === "yes" && state.data.pendingPickup) return setPickup(state.data.pendingPickup);
      if (value === "pin") return openPicker("pickup");
      return askPickup(flowText("askPickup"));
    case "passengers": {
      const count = Math.round(Number(String(value).replace(/[^\d]/g, "")));
      const max = maxPassengers();
      if (!Number.isFinite(count) || count < 1) return ask("passengers", tripText("invalidNumber"), passengerQuestion());
      setData({ passengers: String(Math.min(count, max)) });
      return proceed(askBillingOrWhen);
    }
    case "handover":
    case "receives": {
      if (value === "__contact") {
        const contact = savedReceiver();
        setData({ receives: "other", receiverName: contact.name, receiverPhone: usablePhone(contact.phone), frontPictureUrl: contact.frontPictureUrl || "" });
        return continueDelivery();
      }
      setData({ [step]: value });
      return continueDelivery();
    }
    case "ownName":
      if (String(value).trim().length >= 2) setData({ ownName: String(value).trim().slice(0, 80) });
      return continueDelivery();
    case "giverPhone":
    case "receiverPhone":
    case "ownPhone": {
      const typedPhone = extractPhone(value) || String(value).trim();
      const check = validateInternationalPhone(typedPhone);
      if (!check.valid) return askDelivery(step, check.message);
      setData({ [step]: formatInternationalPhone(typedPhone), ...(step === "ownPhone" ? { checkOwn: false } : {}) });
      return continueDelivery();
    }
    case "parcelKind":
      setData({ parcelKind: value });
      return continueDelivery();
    case "package":
      setData({ packageDescription: String(value).slice(0, 200) });
      return continueDelivery();
    case "parcelSize":
      setData({ parcelSize: value });
      return continueDelivery();
    case "fragile":
      setData({ fragile: value === "yes" });
      return continueDelivery();
    case "billing":
      setData({ bookingMethod: value });
      if (value === "time") {
        return ask("hours", tripText("askHours"), {
          options: [1, 2, 3, 4, 6, 8].map((n) => ({ value: String(n), label: tripText("hoursValue", { n }) })),
          input: { type: "number", placeholder: "1" },
        });
      }
      return proceed(askWhen);
    case "hours": {
      const hours = Number(String(value).replace(/[^\d.]/g, ""));
      if (!(hours > 0)) return ask("hours", tripText("invalidNumber"), { input: { type: "number", placeholder: "1" } });
      setData({ bookedHours: String(Math.min(24, Math.round(hours * 2) / 2)) });
      return proceed(askWhen);
    }
    case "when":
      if (value === "later") return ask("whenAt", tripText("askTime"), { input: { type: "datetime" } });
      setData({ pickupTime: "now", scheduledAt: "" });
      return proceed(askAfterWhen);
    case "whenAt":
      // "now" typed while the date picker is open.
      if (value === "__now") {
        setData({ pickupTime: "now", scheduledAt: "" });
        return proceed(askAfterWhen);
      }
      return ask("whenAt", tripText("askTime"), { input: { type: "datetime" } });
    case "contact":
      if (value === "yes") return proceed(askNote);
      return ask("name", tripText("askName"), { input: { type: "text", placeholder: tripText("namePlaceholder") } });
    case "name":
      if (String(value).trim().length < 2) return ask("name", tripText("askName"), { input: { type: "text", placeholder: tripText("namePlaceholder") } });
      setData({ passengerName: String(value).trim().slice(0, 80) });
      return ask("phone", tripText("askPhone"), { input: { type: "tel", placeholder: getCountryPhoneHint() } });
    case "phone": {
      // "+44 7700 900123" is checked as a UK number, a number with no code
      // against the person's own country, and kept with its country code.
      const typed = extractPhone(value) || String(value).trim();
      const check = validateInternationalPhone(typed);
      if (!check.valid) return ask("phone", check.message || tripText("askPhone"), { input: { type: "tel", placeholder: getCountryPhoneHint() } });
      setData({ phone: formatInternationalPhone(typed) });
      return proceed(askNote);
    }
    case "note":
      setData({ note: value === "__none" ? "" : String(value).slice(0, 300) });
      return proceed(() => (state.data.kind === "open" ? askFare() : showSummary()));
    case "fare":
      if (value === "custom") return askAmount();
      setData({ offerChoice: value, offerAmount: Number(state.data.offers?.[value] || 0), customAmount: "" });
      return proceed(showSummary);
    case "amount":
      return setOwnAmount(value);
    case "summary":
      if (value === "review") return handOff();
      return restartTripBooking();
    default:
      return undefined;
  }
}

function askOperatorCode(text, options = []) {
  ask("operatorCode", text, { options, input: { type: "text", placeholder: tripText("codePlaceholder") } });
}

async function lookupOperator(code) {
  const token = runToken;
  emit({ busy: tripText("checkingCode") });
  const fleet = await findBookableFleetByCode(code).catch(() => null);
  if (token !== runToken) return;
  if (!fleet) {
    askOperatorCode(tripText("codeNotFound", { code: String(code).trim() }));
    return;
  }
  const { mode } = state.data;
  const name = fleet.operatorName || fleet.fleetName;
  // A rider who carries people only is never sent a parcel, nor the other way round.
  if (!fleetOffersService(fleet, mode)) {
    askOperatorCode(tripText(mode === "delivery" ? "operatorNoParcels" : "operatorNoRides", { name }), [
      { value: "__open", label: tripText("methodOpen"), hint: tripText("methodOpenHint") },
    ]);
    return;
  }
  setData({ fleet, fleetType: fleet.fleetType, vehicleLabel: uiText(fleet.displayType || fleet.fleetType || "") });
  const found = tripText("operatorFound", {
    name,
    vehicle: uiText(fleet.displayType || fleet.fleetType || ""),
    plate: fleet.plateNumber || "—",
  });
  const items = mode === "delivery" ? fleet.deliveryItems || [] : [];
  const carries = items.length ? t("urrideDelivery.carries", { items: items.map(parcelKindText).join(", ") }) : "";
  say(fleet.activeStatus === "active" ? found : `${found} ${tripText("operatorOffline")}`, { card: { type: "operator", fleet, carries } });
  askAfterVehicle();
}

// A chosen operator already comes with their vehicle.
function askAfterMode() {
  if (state.data.kind === "operator") askAfterVehicle();
  else askVehicle();
}

function askAfterVehicle() {
  if (isParcel()) continueDelivery();
  else askPickup();
}

// --- Send Delivery's own questions --------------------------------------------------

const validPhone = (value) => validateInternationalPhone(value).valid;
const usablePhone = (value) => (validPhone(value) ? formatInternationalPhone(value) : "");

function parcelKindText(kind) {
  return PARCEL_KINDS.includes(kind) ? t(`urrideDelivery.kinds.${kind}`) : kind;
}

function parcelTexts() {
  return {
    kinds: Object.fromEntries(PARCEL_KINDS.map((kind) => [kind, parcelKindText(kind)])),
    sizes: Object.fromEntries(PARCEL_SIZES.map((size) => [size, `${t(`urrideDelivery.sizes.${size}`)}: ${t(`urrideDelivery.sizes.${size}Hint`)}`])),
    fragile: t("urrideDelivery.fragile"),
  };
}

// The person sending the parcel is their own KunThai account.
async function loadOwnIdentity() {
  if (state.data.ownLoaded) return true;
  const token = runToken;
  const profile = await getOnboardingProfile().catch(() => null);
  if (token !== runToken) return false;
  const { name, phone } = senderIdentity(profile);
  setData({ ownLoaded: true, ownName: name, ownPhone: usablePhone(phone) });
  return true;
}

/** Asks what is still missing for the parcel, or goes on with the booking. */
async function continueDelivery() {
  if (!(await loadOwnIdentity())) return;
  const { editing } = state.data;
  const step = nextDeliveryStep(state.data, { part: DELIVERY_PARTS[editing] ? editing : "", validPhone });
  if (step) askDelivery(step);
  else proceed(askWhen);
}

/** Who receives parcels at the saved place this one goes to. */
function savedReceiver() {
  const to = state.data.dropoffPoint;
  if (!to) return {};
  const place = getTransportSavedPlaces().find((item) => {
    const point = normalizeBookingLocationPoint(item);
    return point && (distanceMeters(point, to) ?? Infinity) < 15;
  });
  // A place's own name ("Home") is not a person.
  const named = Boolean(place?.fullName || place?.contactName);
  return named ? getSavedAddressContact(place) : {};
}

function setPerson(step, person) {
  const giver = step === "handover" || step === "giverName";
  const phone = usablePhone(person.phone);
  setData(giver
    ? { handover: "other", giverName: person.name, ...(phone ? { giverPhone: phone } : {}) }
    : { receives: "other", receiverName: person.name, ...(phone ? { receiverPhone: phone } : {}) });
  continueDelivery();
}

function whoOptions() {
  const { ownName, ownPhone } = state.data;
  return [
    { value: "me", label: t("urrideDelivery.me"), hint: [ownName, ownPhone].filter(Boolean).join(" · ") },
    { value: "other", label: t("urrideDelivery.someoneElse") },
  ];
}

function askDelivery(step, notice = "") {
  const { data } = state;
  const line = (text) => [notice, text].filter(Boolean).join(" ");
  const phoneInput = { type: "tel", placeholder: getCountryPhoneHint() };
  const nameInput = { type: "text", placeholder: tripText("typeAnswer") };
  switch (step) {
    case "pickup":
      return askPickup();
    case "handover":
      return ask(step, line(t("urrideDelivery.whoHands")), { options: whoOptions(), input: nameInput });
    case "receives": {
      const contact = savedReceiver();
      const [me, other] = whoOptions();
      return ask(step, line(t("urrideDelivery.people.whoReceives")), {
        options: [...(contact.name ? [{ value: "__contact", label: contact.name, hint: contact.phone || "" }] : []), other, me],
        input: nameInput,
      });
    }
    case "giverName":
    case "receiverName":
      return ask(step, line(tripText("askTheirName")), { input: nameInput });
    case "giverPhone":
      return ask(step, notice || tripText("askTheirPhone", { name: data.giverName }), { input: phoneInput });
    case "receiverPhone":
      return ask(step, notice || tripText("askTheirPhone", { name: data.receiverName }), { input: phoneInput });
    case "ownName":
      return ask(step, line(tripText("askName")), { input: { type: "text", placeholder: tripText("namePlaceholder") } });
    case "ownPhone":
      return ask(step, notice || tripText("askPhone"), {
        options: data.ownPhone ? [{ value: data.ownPhone, label: data.ownPhone }] : [],
        input: phoneInput,
      });
    case "parcelKind":
      return ask(step, t("urrideDelivery.what"), {
        options: PARCEL_KINDS.map((kind) => ({ value: kind, label: parcelKindText(kind) })),
        input: { type: "text", placeholder: t("urrideDelivery.describePlaceholder") },
        wrap: true,
      });
    case "package":
      return ask(step, tripText("askDescribe"), { input: { type: "text", placeholder: tripText("packagePlaceholder") } });
    case "parcelSize":
      return ask(step, t("urrideDelivery.size"), {
        options: PARCEL_SIZES.map((size) => ({ value: size, label: t(`urrideDelivery.sizes.${size}`), hint: t(`urrideDelivery.sizes.${size}Hint`) })),
      });
    case "fragile":
      return ask(step, tripText("askFragile"), {
        options: [
          { value: "yes", label: tripText("yes") },
          { value: "no", label: tripText("no") },
        ],
      });
    default:
      return askWhen();
  }
}

function askVehicle() {
  const options = vehicleOptions();
  const said = takeRequest("vehicle");
  if (said && options.some((option) => option.value === said.value)) {
    setData({ fleetType: said.value, vehicleLabel: said.label });
    proceed(askAfterVehicle);
    return;
  }
  ask("vehicle", tripText("askVehicle"), { options });
}

function savedPlaceOptions() {
  return getTransportSavedPlaces()
    .map((place) => {
      const point = normalizeBookingLocationPoint(place);
      if (!point) return null;
      const label = place.label || place.title || place.name || getBookingLocationInputValue(point);
      return label ? { value: `saved:${place.id}`, label: String(label).slice(0, 48), place: point } : null;
    })
    .filter(Boolean)
    .slice(0, 4);
}

// The two ways to set a pickup lead (GPS, or a pin on the map); the
// passenger's saved addresses follow as one-tap suggestions, and typing an
// address in the chat box still searches for it. When the person already said
// where they start ("from Lumley to Upgun"), KAI looks that place up first.
function askPickup(prefix = "") {
  const hint = state.data.pickupHint;
  if (hint && !prefix) {
    setData({ pickupHint: "" });
    searchPickup(hint, { fromHint: true });
    return;
  }
  ask("pickup", prefix || flowText("askPickup"), {
    options: pickupWays(),
    input: { type: "text", placeholder: tripText("pickupPlaceholder") },
  });
}

function pickupWays() {
  return [
    { value: "__current", label: tripText("useCurrent"), primary: true },
    { value: "__pin", label: tripText("dropPin"), primary: true },
    ...savedPlaceOptions(),
  ];
}

// GPS fixes and map pins can be off by a street, so the address they resolve
// to is shown back for the passenger to confirm before it becomes the pickup.
function confirmPickup(point) {
  if (!point) {
    askPickup(tripText("locateFailed"));
    return;
  }
  setData({ pendingPickup: point });
  ask("pickupConfirm", flowText("confirmPickup"), {
    card: { type: "location", point },
    options: [
      { value: "yes", label: flowText("confirmPickupYes"), primary: true },
      { value: "pin", label: tripText("adjustPin") },
      { value: "other", label: tripText("chooseAnother") },
    ],
  });
}

// A pinned destination is shown back the same way.
function confirmDropoff(point) {
  if (!point) {
    askDestination();
    return;
  }
  setData({ pendingDropoff: point });
  ask("dropoffConfirm", flowText("confirmDropoff"), {
    card: { type: "location", point },
    options: [
      { value: "yes", label: flowText("confirmDropoffYes"), primary: true },
      { value: "pin", label: tripText("adjustPin") },
      { value: "other", label: tripText("chooseAnother") },
    ],
  });
}

function openPicker(kind) {
  emit({ picker: { kind, start: "dropPin" }, busy: "" });
}

/** The map pin picker returned a location (already normalized to a point). */
export function submitTripPickedLocation(point) {
  if (!state.active || !state.picker) return;
  const kind = state.picker.kind;
  emit({ picker: null });
  const pinned = point ? { ...point, name: point.name || tripText("pinnedLocation") } : null;
  if (kind === "dropoff") confirmDropoff(pinned);
  else confirmPickup(pinned);
}

/** The passenger closed the map without choosing: back to the choices. */
export function cancelTripPicker() {
  if (!state.picker) return;
  const kind = state.picker.kind;
  emit({ picker: null });
  if (!state.active) return;
  if (kind === "dropoff") {
    if (state.question?.step !== "destination") askDestination();
  } else if (state.question?.step !== "pickup") {
    askPickup(flowText("askPickup"));
  }
}

async function reverseLookup(lat, lng) {
  try {
    const response = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}`,
      { headers: { Accept: "application/json" } },
    );
    if (!response.ok) return "";
    const data = await response.json();
    return cleanAddressString(data?.display_name || "");
  } catch {
    return "";
  }
}

async function locateCurrentPickup() {
  const token = runToken;
  emit({ busy: tripText("locating") });
  try {
    await requestPreciseLocation();
    const position = await getPreciseCurrentPosition({ targetAccuracyMeters: 40, maxWaitMs: 9000 });
    const lat = position.coords.latitude;
    const lng = position.coords.longitude;
    const address = await reverseLookup(lat, lng);
    if (token !== runToken) return;
    emit({ busy: "" });
    setData({ originPoint: { lat, lng } });
    confirmPickup({
      lat,
      lng,
      name: tripText("currentLocation"),
      address: address || `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
      accuracy: Number(position.coords.accuracy) || null,
    });
  } catch {
    if (token !== runToken) return;
    askPickup(tripText("locateFailed"));
  }
}

async function searchPickup(raw, { fromHint = false } = {}) {
  const origin = await waitForOrigin();
  const found = await lookUpPlace(raw, "pickup", origin || state.data.dropoffPoint);
  if (!found) return;
  const options = placeOptions(found.places, knownOrigin(), { keepPoint: true });
  if (!options.length) {
    askPickup(fromHint ? flowText("askPickup") : tripText("noResultsFor", { place: found.query }));
    return;
  }
  const text = fromHint ? flowText("pickupFromHint", { place: found.query }) : flowText("pickPickup");
  ask("pickup", text, {
    options: [...options, ...pickupWays().slice(0, 2)],
    input: { type: "text", placeholder: tripText("pickupPlaceholder") },
  });
}

async function setPickup(point) {
  const addressOnly = [tripText("currentLocation"), tripText("pinnedLocation")].includes(point.name);
  setData({
    pickup: addressOnly ? getBookingLocationInputValue(point) : placeText(point),
    pickupPoint: point,
    pendingPickup: null,
    ...(state.data.editing ? { fareStale: true } : {}),
  });
  if (!(await showRoute())) return;
  if (state.data.editing) {
    finishEdit();
    return;
  }
  if (isParcel()) {
    continueDelivery();
    return;
  }
  // A bike seats one: nothing to ask.
  if (maxPassengers() <= 1) {
    setData({ passengers: "1" });
    askBillingOrWhen();
    return;
  }
  const said = takeRequest("passengers");
  if (said && said <= maxPassengers()) {
    setData({ passengers: String(said) });
    askBillingOrWhen();
    return;
  }
  ask("passengers", tripText("askPassengers"), passengerQuestion());
}

// --- the route -------------------------------------------------------------------

function routeKey(a, b) {
  return [a?.lat, a?.lng, b?.lat, b?.lng].map((value) => Number(value).toFixed(5)).join(",");
}

/** Road distance and time from pickup to drop-off ({ distanceKm, durationMinutes }), or null. */
async function measureRoute() {
  const { pickup, dropoff, pickupPoint, dropoffPoint, route } = state.data;
  if (!pickupPoint || !dropoffPoint) return null;
  const key = routeKey(pickupPoint, dropoffPoint);
  if (route?.key === key) return route;
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), 8000));
  const measured = await Promise.race([
    calculateBookingRoute(pickup, dropoff, { pickupPoint, destinationPoint: dropoffPoint }).catch(() => null),
    timeout,
  ]);
  const distanceKm = Number(measured?.distanceKm) || 0;
  if (!distanceKm) return null;
  // `approximate`: no road route could be fetched, so the distance is a
  // straight-line guess. Fares may still use it; KAI does not show it as a route.
  const value = { key, distanceKm, durationMinutes: Math.max(1, Number(measured?.durationMinutes) || 0), approximate: Boolean(measured?.approximate) };
  if (routeKey(state.data.pickupPoint, state.data.dropoffPoint) === key) setData({ route: value });
  return value;
}

function routeVars(route) {
  return { distance: formatDistanceShort(route.distanceKm * 1000, getLocale()), minutes: route.durationMinutes };
}

/** Says how far the trip is, with a route card. False if the booking stopped meanwhile. */
async function showRoute() {
  const token = runToken;
  emit({ busy: tripText("measuring") });
  const route = await measureRoute();
  if (token !== runToken) return false;
  emit({ busy: "" });
  if (route && !route.approximate) {
    const vars = routeVars(route);
    say(tripText("routeLine", vars), {
      card: { type: "route", pickup: state.data.pickup, dropoff: state.data.dropoff || state.data.dropoffName, ...vars },
    });
  }
  return true;
}

function maxPassengers() {
  return maxPassengersForVehicle(state.data.fleetType);
}

function passengerQuestion() {
  const max = maxPassengers();
  // Typed numbers are accepted too and capped at what the vehicle seats.
  return {
    options: Array.from({ length: max }, (_, index) => ({ value: String(index + 1), label: String(index + 1) })),
    input: { type: "number", placeholder: String(max) },
  };
}

function offersHourly() {
  return state.data.kind === "operator" && Number(state.data.fleet?.pricePerHour || 0) > 0;
}

function askBilling() {
  ask("billing", tripText("askBilling"), {
    options: [
      { value: "distance", label: tripText("byDistance") },
      { value: "time", label: tripText("byTime") },
    ],
  });
}

function askBillingOrWhen() {
  // Hourly booking exists only for a chosen operator's own form.
  if (offersHourly()) {
    askBilling();
    return;
  }
  setData({ bookingMethod: "distance" });
  askWhen();
}

function askWhen() {
  const said = takeRequest("when");
  if (said?.kind === "now") {
    setData({ pickupTime: "now", scheduledAt: "" });
    proceed(askAfterWhen);
    return;
  }
  if (said?.at instanceof Date && said.at.getTime() > Date.now() + 60_000) {
    setData({ pickupTime: "schedule", scheduledAt: toLocalDateTimeValue(said.at) });
    proceed(askAfterWhen);
    return;
  }
  if (said?.kind === "later") {
    ask("whenAt", tripText("askTime"), { input: { type: "datetime" } });
    return;
  }
  ask("when", flowText("askWhen"), {
    options: [
      { value: "now", label: tripText("now") },
      { value: "later", label: tripText("later") },
    ],
  });
}

// Whom the rider meets is already known for a parcel, at both ends.
function askAfterWhen() {
  if (isParcel()) askNote();
  else askContact();
}

async function askContact() {
  const token = runToken;
  if (!state.data.contactLoaded) {
    const profile = await getOnboardingProfile().catch(() => null);
    if (token !== runToken) return;
    setData({
      contactLoaded: true,
      passengerName: String(profile?.displayName || profile?.fullName || profile?.full_name || "").trim(),
      phone: formatInternationalPhone(profile?.phone || profile?.phoneNumber || profile?.phone_number || ""),
    });
  }
  const { passengerName, phone } = state.data;
  if (passengerName && phone && validateInternationalPhone(phone).valid) {
    ask("contact", tripText("askContact", { name: passengerName, phone }), {
      options: [
        { value: "yes", label: tripText("yes") },
        { value: "change", label: tripText("change") },
      ],
    });
    return;
  }
  ask("name", tripText("askName"), { input: { type: "text", placeholder: tripText("namePlaceholder") } });
}

function askNote() {
  ask("note", tripText("askNote"), {
    options: [{ value: "__none", label: tripText("noNote") }],
    input: { type: "text", placeholder: tripText("notePlaceholder") },
  });
}

async function askFare() {
  const token = runToken;
  const { mode, fleetType } = state.data;
  emit({ busy: tripText("calculatingFare") });
  let offers = null;
  try {
    const route = await measureRoute();
    offers = await estimateOpenBookingFares({ mode, fleetType, distanceKm: route?.distanceKm || 0 });
  } catch {
    offers = null;
  }
  if (token !== runToken) return;
  setData({ offers });
  const currency = country().currency?.code || "";
  if (!offers) {
    askAmount(tripText("noPrices"));
    return;
  }
  ask("fare", tripText("askFare"), {
    options: [
      ...["economy", "average", "priority"].map((key) => ({
        value: key,
        label: `${tripText(key)} · ${formatCountryMoney(offers[key], currency)}`,
      })),
      { value: "custom", label: tripText("ownAmount") },
    ],
  });
}

function askAmount(prefix = "") {
  const currency = country().currency?.code || "";
  const text = [prefix, tripText("askAmount", { currency })].filter(Boolean).join(" ");
  ask("amount", text, { input: { type: "number", placeholder: tripText("amountPlaceholder") } });
}

// --- summary and hand-off ------------------------------------------------------

// A chosen operator's own fare for this trip, from their published prices.
function operatorEstimate(data) {
  if (data.kind !== "operator" || !data.fleet) return 0;
  const byTime = data.bookingMethod === "time";
  if (!Number(byTime ? data.fleet.pricePerHour : data.fleet.pricePerKm)) return 0;
  const estimate = calculateFleetFare(data.fleet, {
    bookingMethod: byTime ? "time" : "distance",
    distanceKm: data.route?.distanceKm || 0,
    bookedHours: Number(data.bookedHours || 0),
  });
  return estimate?.ready ? Number(estimate.amount) || 0 : 0;
}

/**
 * The summary as [label, value, key] rows; `key` names the question that
 * changes the row ("" = it cannot be changed here).
 */
export function tripSummaryRows(data = state.data) {
  const currency = country().currency?.code || "";
  const rows = [];
  const parcel = data.mode === "delivery" ? deliverySummary(data, parcelTexts()) : null;
  if (data.kind === "operator" && data.fleet) {
    rows.push([tripText("rowOperator"), `${data.fleet.operatorName || data.fleet.fleetName} (${data.fleet.operatorId || ""})`, ""]);
  }
  rows.push([tripText("rowVehicle"), data.vehicleLabel || "", data.kind === "operator" ? "" : "vehicle"]);
  if (parcel) {
    rows.push([tripText("rowHandover"), parcel.sender, "sender"]);
    rows.push([t("urrideDelivery.op.collectFrom"), data.pickup || "", "pickup"]);
    rows.push([t("urrideDelivery.parcel"), parcel.parcel, "parcel"]);
    rows.push([t("urrideDelivery.to"), parcel.receiver, "receiver"]);
    rows.push([t("urrideDelivery.op.deliverTo"), data.dropoff || data.dropoffName || "", "dropoff"]);
  } else {
    rows.push([tripText("rowPickup"), data.pickup || "", "pickup"]);
    rows.push([tripText("rowDropoff"), data.dropoff || data.dropoffName || "", "dropoff"]);
  }
  if (data.route?.distanceKm > 0 && !data.route.approximate) rows.push([tripText("rowDistance"), tripText("distanceValue", routeVars(data.route)), ""]);
  if (!parcel) rows.push([tripText("rowPassengers"), data.passengers || "1", maxPassengersForVehicle(data.fleetType) > 1 ? "passengers" : ""]);
  if (data.kind === "operator" && !parcel) {
    rows.push([
      tripText("rowBilling"),
      data.bookingMethod === "time" ? `${tripText("byTime")} · ${tripText("hoursValue", { n: data.bookedHours })}` : tripText("byDistance"),
      Number(data.fleet?.pricePerHour || 0) > 0 ? "billing" : "",
    ]);
  }
  rows.push([
    tripText("rowWhen"),
    data.pickupTime === "schedule" && data.scheduledAt ? formatWhen(new Date(data.scheduledAt)) : tripText("now"),
    "when",
  ]);
  if (!parcel) rows.push([tripText("rowContact"), [data.passengerName, data.phone].filter(Boolean).join(" · "), "contact"]);
  if (data.note) rows.push([tripText("rowNote"), data.note, "note"]);
  if (data.kind === "open" && data.offerAmount > 0) rows.push([tripText("rowFare"), formatCountryMoney(data.offerAmount, currency), "fare"]);
  const estimate = operatorEstimate(data);
  if (estimate > 0) rows.push([tripText("rowEstimate"), formatCountryMoney(estimate, data.fleet?.currency || currency), ""]);
  return rows.filter(([, value]) => value);
}

// Rows a typed "change the pickup" can name; the note can be added even when
// the summary has none.
function editableRows() {
  const rows = tripSummaryRows()
    .filter(([, , key]) => key)
    .map(([label, , key]) => ({ key, label }));
  if (!rows.some((row) => row.key === "note")) rows.push({ key: "note", label: tripText("rowNote") });
  return rows;
}

function showSummary() {
  ask("summary", `${tripText("summaryHint")} ${tripText("editHint")}`, {
    card: { type: "summary", rows: tripSummaryRows(), codes: isParcel() },
    options: [
      { value: "review", label: tripText("review") },
      { value: "restart", label: tripText("startOver") },
    ],
  });
}

/** The booking form's own field names, filled from the answers. */
export function buildTripBookingDraft(data = state.data) {
  const form = {
    pickup: data.pickup || "",
    pickupPoint: data.pickupPoint || null,
    dropoff: data.dropoff || "",
    dropoffPoint: data.dropoffPoint || null,
    passengerName: data.passengerName || "",
    phone: data.phone || "",
    pickupTime: data.pickupTime === "schedule" ? "schedule" : "now",
    scheduledAt: data.pickupTime === "schedule" ? data.scheduledAt || "" : "",
    passengers: String(data.passengers || "1"),
    packageDescription: "",
    note: data.note || "",
    ...(data.mode === "delivery" ? deliveryDraftFields(data) : {}),
  };
  if (data.kind === "operator") {
    return {
      kind: "operator",
      mode: data.mode === "delivery" ? "delivery" : "ride",
      fleet: data.fleet,
      draftForm: { ...form, bookingMethod: data.bookingMethod === "time" ? "time" : "distance", bookedHours: String(data.bookedHours || "1") },
    };
  }
  return {
    kind: "open",
    draft: {
      mode: data.mode === "delivery" ? "delivery" : "ride",
      fleetType: data.fleetType || "",
      form,
      offerChoice: data.offerChoice || "average",
      customAmount: data.offerChoice === "custom" ? String(data.customAmount || "") : "",
    },
  };
}

let handOffListener = null;
/** The chat panel closes itself when the filled form opens. */
export function onTripHandOff(listener) {
  handOffListener = listener;
  return () => {
    if (handOffListener === listener) handOffListener = null;
  };
}

function handOff() {
  openKaiTripBooking(buildTripBookingDraft());
  say(flowText("opened"));
  emit({ active: false, question: null });
  handOffListener?.();
}
