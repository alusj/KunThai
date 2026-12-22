import { useSyncExternalStore } from "react";

import { KAI_ORDER_FLOW_COPY } from "../../../i18n/kaiOrderFlow.js";
import { formatCountryMoney, formatInternationalPhone, getCountryPhoneHint, validateInternationalPhone } from "../../../data/globalCountryProfiles.js";
import { getProductTierPricing, getTierUnitPrice } from "../marketplace/tierPricingUtils.js";
import { getProductMinimumOrderQuantity } from "../marketplace/vendorOrderRules.js";
import { enterKaiFlow, registerKaiFlow } from "./kaiFlowSwitch.js";
import { extractName, extractPhone, fold, matchOption, matchYesNo, parseCount, toAsciiDigits } from "./tripAnswerParsing.js";

// KAI — guided UrMall order.
//
// "Order" on a product KAI found (or "Help me order this" while a product is
// open) asks the order questions in the chat, one at a time: how many,
// delivery or pickup, where to (or when it will be collected), the contact and
// a note for the seller. KAI then shows the order with the real price and
// total, and hands the answers to UrMall's REAL order form, already filled in.
// The buyer checks it there and taps Complete order: KAI never sends an order.
//
// Like the guided UrRide booking (tripBookingFlow.js), no model is asked
// anything here, so a question cannot be skipped and a price cannot change.
// Price, stock, minimum order and bulk prices come from the product as UrMall
// loads it, through the same helpers the order form uses.

let state = idleState();
const listeners = new Set();
let runToken = 0;
// Saved addresses and the buyer's profile, loaded behind the first question.
let preload = { addresses: Promise.resolve([]), profile: Promise.resolve(null) };

function idleState() {
  // picker: the map pin picker opened over the chat ({ kind, start }).
  return { active: false, product: null, transcript: [], question: null, busy: "", data: {}, picker: null, addresses: [] };
}

function emit(patch) {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useOrderFlow() {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

export function getOrderFlow() {
  return state;
}

// The chat UI plugs in UrMall's own services (see AiOrderFlow.jsx), so this
// file runs in plain Node tests.
//   loadProduct(product)  -> the product as UrMall's detail screen loads it
//   loadAddresses()       -> [{ label, text, fill }] (fill = order form fields)
//   loadProfile()         -> the buyer's profile (name, phone)
//   cleanPhone(phone)     -> the phone as the order form keeps it
//   openOrder({ product, order }) -> opens the filled order form
//   completeLabel()       -> the order form's own "Complete order" label
const services = {
  locale: () => "en",
  completeLabel: () => "Complete order",
  loadProduct: async (product) => product,
  loadAddresses: async () => [],
  loadProfile: async () => null,
  cleanPhone: (phone) => formatInternationalPhone(phone),
  openOrder: () => {},
};

export function setOrderFlowServices(patch = {}) {
  Object.entries(patch).forEach(([name, value]) => {
    if (typeof value === "function" && name in services) services[name] = value;
  });
}

/** Copy in the buyer's language (falls back to English). */
export function orderText(key, vars = null) {
  const copy = KAI_ORDER_FLOW_COPY[services.locale()] || KAI_ORDER_FLOW_COPY.en;
  const template = copy[key] ?? KAI_ORDER_FLOW_COPY.en[key] ?? key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name) => (vars[name] !== undefined && vars[name] !== null ? String(vars[name]) : match));
}

let messageSeq = 0;
function message(from, text, extra = {}) {
  messageSeq += 1;
  return { id: `order-${Date.now().toString(36)}-${messageSeq}`, from, text, ...extra };
}

function say(text, extra = {}) {
  emit({ transcript: [...state.transcript, message("kai", text, extra)] });
}

function ask(step, text, { options = [], input = null, card = null } = {}) {
  emit({
    transcript: [...state.transcript, message("kai", text, card ? { card } : {})],
    question: { step, options, input },
    busy: "",
  });
}

function reask(text) {
  const question = state.question || state.lastQuestion;
  if (!question) return;
  ask(question.step, text, { options: question.options, input: question.input });
}

function answered(label) {
  emit({ transcript: [...state.transcript, message("user", label)], lastQuestion: state.question, question: null });
}

function setData(patch) {
  emit({ data: { ...state.data, ...patch } });
}

// --- the product, as the order form reads it --------------------------------

function sellerName(product = state.product) {
  return String(product?.seller?.name || product?.sellerName || product?.businessName || "").trim();
}

function basePrice(product = state.product) {
  const price = Number(product?.price || 0);
  const discount = Number(product?.discountPrice || 0);
  return discount > 0 && discount < price ? discount : price;
}

function moneyScope(product = state.product) {
  return product?.currency || product?.countryCode || product?.country || product?.seller?.currency || product?.seller?.countryCode || product?.seller?.country || "";
}

function money(amount, product = state.product) {
  return formatCountryMoney(amount, moneyScope(product));
}

function stockOf(product = state.product) {
  const stock = Number(product?.stock);
  return Number.isFinite(stock) ? Math.max(0, Math.floor(stock)) : 0;
}

// Restaurant meals (and other UrMall listings) carry no real stock count, only
// a placeholder, so KAI does not mention one.
function stockShown(product = state.product) {
  return !product?.isVertical;
}

function unitPrice(quantity, product = state.product) {
  return getTierUnitPrice(getProductTierPricing(product), quantity, basePrice(product));
}

function canDeliver(product = state.product) {
  return Boolean(product?.deliveryAvailable);
}

// The order form falls back to pickup when the seller does not deliver.
function canPickup(product = state.product) {
  return Boolean(product?.pickupAvailable) || !canDeliver(product);
}

function productCard(product) {
  const price = Number(product.price || 0);
  const base = basePrice(product);
  return {
    type: "product",
    name: product.name || "",
    seller: sellerName(product),
    image: product.imageUrl || product.imageUrls?.[0] || "",
    price: money(base, product),
    oldPrice: base < price ? money(price, product) : "",
  };
}

// --- starting and stopping ----------------------------------------------------

/** Starts the guided order for a product (a chat card or the open product). */
/**
 * Start the guided order. `request` is the person's own message ("2 plates of
 * jollof, deliver to my home"): what it already says is not asked again.
 */
export async function startProductOrder(product, { keepTranscript = false, request = "" } = {}) {
  if (!product?.id) return;
  enterKaiFlow("order");
  runToken += 1;
  const token = runToken;
  state = { ...idleState(), active: true, product, transcript: keepTranscript ? state.transcript : [] };
  emit({ busy: orderText("loading") });

  let loaded = null;
  try {
    loaded = await services.loadProduct(product);
  } catch {
    loaded = null;
  }
  if (token !== runToken) return;
  // A product KAI's search returned is complete enough when a fresh load fails.
  const current = loaded?.id ? loaded : product.seller ? product : null;
  emit({ busy: "" });
  if (!current) {
    say(orderText("notFound"));
    emit({ active: false });
    return;
  }
  emit({ product: current });
  if (stockOf(current) < 1) {
    say(orderText("outOfStock", { product: current.name }));
    emit({ active: false });
    return;
  }

  preload = {
    addresses: Promise.resolve().then(() => services.loadAddresses()).catch(() => []),
    profile: Promise.resolve().then(() => services.loadProfile()).catch(() => null),
  };
  say(orderText("intro", { product: current.name, seller: sellerName(current) || orderText("theSeller") }), { card: productCard(current) });
  applyOrderRequest(request);
  proceed();
}

// --- what the first message already said ----------------------------------------

const COUNT_NOUNS = [
  "bag", "bags", "piece", "pieces", "pcs", "pc", "plate", "plates", "pack", "packs", "packet", "packets", "carton", "cartons", "box", "boxes",
  "bottle", "bottles", "unit", "units", "item", "items", "pair", "pairs", "set", "sets", "cup", "cups", "loaf", "loaves", "tin", "tins", "can", "cans",
  "crate", "crates", "sack", "sacks", "bundle", "bundles", "dozen", "dozens", "portion", "portions", "order", "orders", "of them", "of it", "of these", "of those",
  "pieces of", "units of", "sachets", "sachet", "rolls", "roll", "tubers", "heaps", "heap", "buckets", "bucket", "gallons", "gallon", "kongs", "cups of",
];
// A number followed by one of these is a size, not how many: "Rice 25kg".
const SIZE_UNIT = /^(?:kg|kgs|g|gr|gram|grams|mg|l|lt|ltr|litre|litres|liter|liters|ml|cl|cm|mm|m|km|in|inch|inches|ft|gb|tb|mb|mah|w|kw|v|hp|%|"|'|pro|max|plus|mini|ultra|series|year|years|yrs|months?|days?|hours?|mins?|minutes?)$/i;
const MONEY_BEFORE = /(?:le|sle|nle|ngn|ghs|kes|usd|eur|gbp|xof|xaf|\$|€|£|₦|₵|for|at|price|budget|under|below|about|around|max|cost|costs)\s*$/i;
const NUMBER_WORDS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "fifteen", "twenty"];

/**
 * What a first message already says about an order:
 *   { quantity, fulfillment: "delivery"|"pickup"|"", addressWord }
 * A quantity is only taken when it is clearly a count: "6 bags", "2 plates",
 * "a dozen", or the only plain number in the message. Sizes ("25kg"), prices
 * ("for 120") and numbers in the product's own name are never counts.
 */
export function understandOrderRequest(raw, product = null) {
  const none = { quantity: null, fulfillment: "", addressWord: "" };
  let text = fold(toAsciiDigits(String(raw || ""))).replace(/\s+/g, " ").trim();
  if (!text) return none;
  const name = fold(toAsciiDigits(String(product?.name || ""))).trim();
  if (name.length >= 3) text = text.split(name).join(" ");
  // "iphone 15" when the product is "iPhone 15 Pro": that 15 is its name.
  const nameNumbers = new Set([...name.matchAll(/([\p{L}]+)\s*(\d+)/gu)].map((match) => `${match[1]} ${match[2]}`));

  let quantity = null;
  const dozens = text.match(/(?:^|\s)(\d+)\s*dozens?\b/);
  if (dozens) quantity = Number(dozens[1]) * 12;
  else if (/(?:^|\s)half (?:a )?dozen\b/.test(text)) quantity = 6;
  else if (/(?:^|\s)(?:a|one) dozen\b/.test(text)) quantity = 12;
  if (!quantity) {
    const counted = [];
    const plain = [];
    // The words after a number are looked at, not taken, so "2 iphone 15"
    // still sees the 15.
    const pattern = new RegExp(`(?:^|\\s)(\\d{1,4}|${NUMBER_WORDS.join("|")})(?=\\s|$|[,.!?x×])(?=\\s*(?:x|×)?\\s*([^\\s,.!?]*)\\s*([^\\s,.!?]*))`, "g");
    for (const match of text.matchAll(pattern)) {
      const before = text.slice(0, match.index + (match[0].startsWith(" ") ? 1 : 0));
      if (MONEY_BEFORE.test(before)) continue;
      const previous = before.trim().split(" ").pop() || "";
      if (nameNumbers.has(`${previous} ${match[1]}`)) continue;
      const next = match[2] || "";
      if (SIZE_UNIT.test(next)) continue;
      const count = parseCount(match[1]);
      if (!(count > 0)) continue;
      const pairNoun = `${next} ${match[3] || ""}`.trim();
      if (COUNT_NOUNS.includes(next) || COUNT_NOUNS.includes(pairNoun)) counted.push(count);
      else plain.push(count);
    }
    for (const match of text.matchAll(/(?:^|\s)[x×]\s*(\d{1,4})\b/g)) counted.push(Number(match[1]));
    if (counted.length === 1) quantity = counted[0];
    else if (!counted.length && plain.length === 1) quantity = plain[0];
  }

  const words = ` ${text} `;
  const deliver = REQUEST_DELIVERY.some((word) => words.includes(` ${word}`));
  const pickup = REQUEST_PICKUP.some((word) => words.includes(` ${word}`));
  const fulfillment = deliver !== pickup ? (deliver ? "delivery" : "pickup") : "";
  const place = text.match(/(?:^|\s)(?:to|at|for)\s+(?:my|the|our)\s+([\p{L}]{3,20})\b/u);
  return { quantity, fulfillment, addressWord: fulfillment === "pickup" ? "" : place?.[1] || "" };
}

// Word starts only, so "pickled fish" is not a pickup.
const REQUEST_DELIVERY = ["deliver", "delivery", "bring it", "bring them", "send it", "send them", "send to", "livr", "entreg", "envia", "liefer", "antar", "kirim", "достав", "giao", "送货", "配送", "配達", "توصيل", "डिलीवरी", "ডেলিভারি", "ڈیلیوری"];
const REQUEST_PICKUP = ["pick up", "pick it up", "pickup", "collect", "come for it", "come and get", "get it myself", "retrait", "recog", "retir", "abhol", "ambil sendiri", "самовывоз", "заберу", "tự lấy", "自取", "取货", "受け取", "取りに", "استلام", "पिकअप", "পিকআপ", "پک اپ"];

function applyOrderRequest(request) {
  const wanted = understandOrderRequest(request, state.product);
  const product = state.product;
  const details = [];
  const minimum = getProductMinimumOrderQuantity(product);
  if (wanted.quantity && wanted.quantity >= minimum && wanted.quantity <= stockOf(product)) {
    setData({ quantity: wanted.quantity });
    details.push(`${orderText("rowQuantity")}: ${wanted.quantity}`);
  }
  const allowed = wanted.fulfillment === "delivery" ? canDeliver(product) : wanted.fulfillment === "pickup" ? canPickup(product) : false;
  if (allowed) {
    setData({ fulfillment: wanted.fulfillment });
    details.push(orderText(wanted.fulfillment));
  }
  if (wanted.addressWord && state.data.fulfillment !== "pickup") setData({ requestAddressWord: wanted.addressWord });
  if (details.length) say(orderText("fromMessage", { details: details.join(" · ") }));
}

/** Stop: nothing is ordered. Silent = "New chat" (everything is wiped). */
export function cancelOrderFlow({ silent = false } = {}) {
  if (silent) {
    runToken += 1;
    state = idleState();
    emit({});
    return;
  }
  if (!state.active) return;
  runToken += 1;
  emit({ question: null, busy: "", picker: null });
  say(orderText("cancelled"));
  emit({ active: false });
}

registerKaiFlow("order", () => cancelOrderFlow({ silent: true }));

export function orderFlowWantsText() {
  return Boolean(state.active && state.question && !state.busy && !state.picker);
}

// --- the questions, in order --------------------------------------------------
//
// Each answer fills one thing; the next question is always the first thing
// still missing, so changing one answer from the summary comes straight back
// to the summary.

function proceed() {
  const { data } = state;
  if (!data.quantity) return askQuantity();
  if (!data.fulfillment) return askFulfillment();
  if (data.fulfillment === "delivery" && !data.address) return askAddress();
  if (data.fulfillment === "pickup" && !data.pickupNote) return askPickupNote();
  if (!data.contactDone) return askContact();
  if (data.note === undefined) return askNote();
  return showSummary();
}

// "Now: 6." under a question reopened from the summary. The question stays
// the first line: the chat shows the first line as the question.
function withCurrent(text) {
  const value = state.data.changing;
  return value ? `${text}\n${orderText("current", { value })}` : text;
}

function askQuantity() {
  const product = state.product;
  const minimum = getProductMinimumOrderQuantity(product);
  const stock = stockOf(product);
  const tiers = getProductTierPricing(product).filter((tier) => tier.minQty > 1 && tier.minQty <= stock);
  const facts = [orderText("priceEach", { price: money(basePrice(product)) })];
  if (stockShown(product)) facts.push(orderText("inStock", { count: stock }));
  if (minimum > 1) facts.push(orderText("minimum", { count: minimum }));
  tiers.slice(0, 2).forEach((tier) => {
    facts.push(orderText("tierFrom", { count: tier.minQty, price: money(unitPrice(tier.minQty)) }));
  });
  const quick = [...new Set([minimum, minimum + 1, minimum + 2, ...tiers.map((tier) => tier.minQty)])]
    .filter((count) => count <= stock)
    .sort((a, b) => a - b)
    .slice(0, 4);
  ask("quantity", withCurrent(`${orderText("askQuantity")}\n${facts.join(" · ")}`), {
    options: quick.map((count) => ({ value: String(count), label: String(count) })),
    input: { type: "number", placeholder: String(minimum) },
  });
}

/** A quantity in an answer: "6", "I want 6", "two", "a dozen". Null when none. */
export function parseQuantity(text) {
  const ascii = fold(toAsciiDigits(text));
  const dozens = ascii.match(/(\d+)\s*dozens?\b/);
  if (dozens) return Number(dozens[1]) * 12;
  if (/\bhalf (?:a )?dozen\b/.test(ascii)) return 6;
  if (/\b(?:a |one )?dozen\b/.test(ascii)) return 12;
  const count = parseCount(ascii);
  return Number.isFinite(count) && count > 0 ? Math.floor(count) : null;
}

function answerQuantity(value) {
  const count = parseQuantity(value);
  const minimum = getProductMinimumOrderQuantity(state.product);
  const stock = stockOf(state.product);
  if (!count) return reask(orderText("invalidQuantity"));
  if (count < minimum) return reask(orderText("quantityTooLow", { count: minimum }));
  if (count > stock) return reask(orderText("quantityTooHigh", { count: stock }));
  setData({ quantity: count, changing: "" });
  return proceed();
}

function askFulfillment() {
  const product = state.product;
  const seller = sellerName(product) || orderText("theSeller");
  if (!canPickup(product)) {
    setData({ fulfillment: "delivery", fulfillmentFixed: true });
    say(orderText("deliveryOnly", { seller }));
    return proceed();
  }
  if (!canDeliver(product)) {
    setData({ fulfillment: "pickup", fulfillmentFixed: true });
    say(orderText("pickupOnly", { seller }));
    return proceed();
  }
  return ask("fulfillment", withCurrent(orderText("askFulfillment")), {
    options: [
      { value: "delivery", label: orderText("delivery") },
      { value: "pickup", label: orderText("pickup") },
    ],
  });
}

const DELIVERY_WORDS = ["deliver", "bring", "send", "livr", "entreg", "envia", "envie", "liefer", "antar", "kirim", "достав", "giao hang", "送货", "配送", "配達", "توصيل", "डिलीवरी", "डिलिव्हरी", "ডেলিভারি", "ڈیلیوری"];
const PICKUP_WORDS = ["pick", "collect", "come for it", "come and get", "get it myself", "retrait", "recup", "recog", "retir", "buscar", "abhol", "ambil", "самовывоз", "забер", "tu lay", "den lay", "自取", "取货", "受け取", "取りに", "استلام", "पिकअप", "पिक अप", "পিকআপ", "پک اپ"];

function fulfillmentFromText(text, options) {
  const option = matchOption(text, options);
  if (option) return option.value;
  const folded = fold(text);
  const deliver = DELIVERY_WORDS.some((word) => folded.includes(word));
  const pickup = PICKUP_WORDS.some((word) => folded.includes(word));
  if (deliver !== pickup) return deliver ? "delivery" : "pickup";
  return "";
}

function answerFulfillment(value) {
  setData({ fulfillment: value, changing: "" });
  return proceed();
}

async function askAddress() {
  const token = runToken;
  emit({ busy: orderText("loadingAddresses") });
  const addresses = (await preload.addresses) || [];
  if (token !== runToken) return;
  const saved = addresses.filter((address) => address?.text).slice(0, 3);
  emit({ addresses: saved });
  // "… to my home": the saved address of that name, said back as it is set.
  const word = state.data.requestAddressWord;
  if (word) {
    setData({ requestAddressWord: "" });
    const named = saved.find((address) => fold(address.label || "") === fold(word));
    if (named) return takeSavedAddress(named);
  }
  ask("address", withCurrent(orderText("askAddress")), {
    options: [
      ...saved.map((address, index) => ({ value: `saved:${index}`, label: `${address.label ? `${address.label}: ` : ""}${address.text}`.slice(0, 80) })),
      { value: "here", label: orderText("useCurrentLocation") },
      { value: "pin", label: orderText("dropPin") },
    ],
    input: { type: "text", placeholder: orderText("addressPlaceholder") },
  });
}

const HERE_WORDS = ["here", "my location", "my current location", "current location", "where i am", "ici", "ou je suis", "aqui", "donde estoy", "onde estou", "hier", "wo ich bin", "di sini", "lokasi saya", "здесь", "тут", "o day", "cho toi", "这里", "我这里", "ここ", "هنا", "यहाँ", "यहां", "इथे", "এখানে", "یہاں"];

function takeSavedAddress(address) {
  const fill = address.fill || {};
  setData({
    address: fill.address || address.text,
    detectedAddress: fill.detectedAddress || "",
    coordinates: fill.coordinates || null,
    addressType: fill.addressType || "",
    customCategory: fill.customCategory || "",
    frontPictureUrl: fill.frontPictureUrl || "",
    savedNote: fill.note || "",
    // A saved address's contact is the one for this delivery.
    ...(fill.buyerName ? { buyerName: fill.buyerName } : {}),
    ...(fill.phone ? { phone: services.cleanPhone(fill.phone) } : {}),
    changing: "",
  });
  say(orderText("addressSet", { address: state.data.address }));
  return proceed();
}

function answerAddress(value, typed = false) {
  if (value === "here" || value === "pin") {
    emit({ picker: { kind: "dropoff", start: value === "here" ? "current" : "dropPin" }, busy: "" });
    return undefined;
  }
  const savedMatch = /^saved:(\d+)$/.exec(value);
  if (savedMatch && state.addresses[Number(savedMatch[1])]) return takeSavedAddress(state.addresses[Number(savedMatch[1])]);
  if (!typed) return undefined;

  const text = String(value).trim();
  const folded = fold(text);
  if (HERE_WORDS.includes(folded)) return answerAddress("here");
  // "home", "work": a saved address by its name.
  const byName = matchOption(text, state.addresses.map((address, index) => ({ value: `saved:${index}`, label: address.label || "" })), { ordinal: false });
  if (byName) return answerAddress(byName.value);
  const pickerOption = matchOption(text, (state.question || state.lastQuestion)?.options?.filter((option) => !option.value.startsWith("saved:")) || [], { ordinal: false, keywords: false });
  if (pickerOption) return answerAddress(pickerOption.value);
  if (text.length < 4) return reask(orderText("addressTooShort"));
  setData({ address: text.slice(0, 200), detectedAddress: "", coordinates: null, addressType: "", customCategory: "", frontPictureUrl: "", savedNote: "", changing: "" });
  say(orderText("addressSet", { address: state.data.address }));
  return proceed();
}

/** The map picker returned a point ({ lat, lng, address, name }). */
export function submitOrderPickedLocation(point) {
  if (!state.active || !state.picker) return;
  emit({ picker: null });
  const lat = Number(point?.lat);
  const lng = Number(point?.lng);
  if (!point || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    askAddress();
    return;
  }
  const address = String(point.address || point.name || "").trim() || orderText("pinnedLocation");
  setData({
    address,
    detectedAddress: String(point.address || "").trim(),
    coordinates: { latitude: lat, longitude: lng },
    addressType: "",
    customCategory: "",
    frontPictureUrl: "",
    savedNote: "",
    changing: "",
  });
  say(orderText("addressSet", { address }));
  proceed();
}

/** The buyer closed the map without choosing: the address question again. */
export function cancelOrderPicker() {
  if (!state.picker) return;
  emit({ picker: null });
  if (state.active) askAddress();
}

const PICKUP_TIMES = ["pickupSoon", "pickupToday", "pickupTomorrow"];

function askPickupNote() {
  ask("pickupNote", withCurrent(orderText("askPickupNote")), {
    options: PICKUP_TIMES.map((key) => ({ value: key, label: orderText(key) })),
    input: { type: "text", placeholder: orderText("pickupPlaceholder") },
  });
}

function answerPickupNote(value, typed = false) {
  const note = PICKUP_TIMES.includes(value) ? orderText(value) : typed ? String(value).trim() : "";
  if (note.length < 2) return reask(orderText("tapOption"));
  setData({ pickupNote: note.slice(0, 200), changing: "" });
  return proceed();
}

async function askContact() {
  const token = runToken;
  if (!state.data.profileLoaded) {
    emit({ busy: orderText("loading") });
    const profile = await preload.profile;
    if (token !== runToken) return;
    setData({
      profileLoaded: true,
      buyerName: state.data.buyerName || String(profile?.displayName || profile?.fullName || profile?.full_name || "").trim(),
      phone: state.data.phone || services.cleanPhone(String(profile?.phone || profile?.phoneNumber || profile?.phone_number || "").trim()),
    });
  }
  const { buyerName, phone } = state.data;
  if (buyerName && phone && validateInternationalPhone(phone).valid) {
    return ask("contact", orderText("askContact", { name: buyerName, phone }), {
      options: [
        { value: "yes", label: orderText("yes") },
        { value: "change", label: orderText("change") },
      ],
    });
  }
  return askName();
}

function askName() {
  return ask("name", orderText("askName"), { input: { type: "text", placeholder: orderText("namePlaceholder") } });
}

function askPhone() {
  return ask("phone", orderText("askPhone"), { input: { type: "tel", placeholder: getCountryPhoneHint() } });
}

function answerContact(value) {
  if (value === "yes") {
    setData({ contactDone: true, changing: "" });
    return proceed();
  }
  return askName();
}

function answerName(value) {
  const name = extractName(value);
  // "yes" or "no" on its own answers a question; it is not a name.
  const reply = matchYesNo(value);
  if (name.length < 2 || (reply.answer && !reply.rest)) return reask(orderText("askName"));
  setData({ buyerName: name });
  return askPhone();
}

function answerPhone(value) {
  const phone = services.cleanPhone(extractPhone(value) || String(value).trim());
  const check = validateInternationalPhone(phone);
  if (!check.valid) return reask(check.message || orderText("askPhone"));
  setData({ phone, contactDone: true, changing: "" });
  return proceed();
}

function askNote() {
  const saved = state.data.savedNote;
  ask("note", withCurrent(orderText("askNote")), {
    options: [
      ...(saved ? [{ value: "saved", label: saved.slice(0, 60) }] : []),
      { value: "__none", label: orderText("noNote") },
    ],
    input: { type: "text", placeholder: orderText("notePlaceholder") },
  });
}

function answerNote(value, typed = false) {
  let note = "";
  if (value === "saved") note = state.data.savedNote || "";
  else if (value !== "__none" && typed) note = matchYesNo(value).answer === "no" && !matchYesNo(value).rest ? "" : String(value).trim();
  setData({ note: note.slice(0, 300), changing: "" });
  return proceed();
}

// --- the summary and the hand-off --------------------------------------------

/**
 * The order as [label, value, key] rows; `key` names the question that changes
 * the row ("" = it cannot be changed here).
 */
export function orderSummaryRows(data = state.data, product = state.product) {
  if (!product) return [];
  const quantity = Number(data.quantity || 0);
  const unit = unitPrice(quantity, product);
  const bulk = unit < basePrice(product);
  const pickup = data.fulfillment === "pickup";
  const rows = [
    [orderText("rowProduct"), product.name || "", ""],
    [orderText("rowSeller"), sellerName(product), ""],
    [orderText("rowQuantity"), quantity ? orderText("quantityValue", { count: quantity, price: money(unit, product) }) : "", "quantity"],
    [orderText("rowTotal"), quantity ? `${money(unit * quantity, product)}${bulk ? ` · ${orderText("bulkPrice")}` : ""}` : "", ""],
    [orderText("rowHow"), data.fulfillment ? orderText(pickup ? "pickup" : "delivery") : "", data.fulfillmentFixed ? "" : "fulfillment"],
    pickup ? [orderText("rowPickup"), data.pickupNote || "", "pickupNote"] : [orderText("rowAddress"), data.address || "", "address"],
    [orderText("rowContact"), [data.buyerName, data.phone].filter(Boolean).join(" · "), "contact"],
    [orderText("rowNote"), data.note || "", "note"],
  ];
  return rows.filter(([, value]) => value);
}

function showSummary() {
  ask("summary", `${orderText("summaryHint", { button: services.completeLabel() })} ${orderText("editHint")}`, {
    card: { type: "summary", rows: orderSummaryRows() },
    options: [
      { value: "review", label: orderText("review"), primary: true },
      { value: "restart", label: orderText("startOver") },
    ],
  });
}

// Rows a typed "change the address" can name; a note can be added even when
// the summary has none.
function editableRows() {
  const rows = orderSummaryRows()
    .filter(([, , key]) => key)
    .map(([label, , key]) => ({ value: key, label }));
  if (!rows.some((row) => row.value === "note")) rows.push({ value: "note", label: orderText("rowNote") });
  return rows;
}

/** Tapping a summary line asks just that question again. */
export function editOrderAnswer(key) {
  if (!state.active || state.busy || state.question?.step !== "summary") return;
  const row = orderSummaryRows().find(([, , rowKey]) => rowKey === key);
  answered(orderText("changeRow", { row: row?.[0] || orderText("rowNote") }));
  editAnswer(key);
}

function editAnswer(key) {
  const row = orderSummaryRows().find(([, , rowKey]) => rowKey === key);
  emit({ question: null });
  const changing = row?.[1] || "";
  switch (key) {
    case "quantity":
      setData({ quantity: null, changing });
      return askQuantity();
    case "fulfillment":
      if (state.data.fulfillmentFixed) return showSummary();
      setData({ fulfillment: "", changing });
      return askFulfillment();
    case "address":
      setData({ address: "", changing });
      return askAddress();
    case "pickupNote":
      setData({ pickupNote: "", changing });
      return askPickupNote();
    case "contact":
      setData({ contactDone: false, changing: "" });
      return askName();
    case "note":
      setData({ note: undefined, changing });
      return askNote();
    default:
      return showSummary();
  }
}

/** The order form's own fields, filled from the answers. */
export function buildOrderDraft(data = state.data) {
  const delivery = data.fulfillment !== "pickup";
  return {
    quantity: Number(data.quantity || 1),
    fulfillment: delivery ? "delivery" : "pickup",
    buyerName: data.buyerName || "",
    phone: data.phone || "",
    address: delivery ? data.address || "" : data.pickupNote || "",
    detectedAddress: delivery ? data.detectedAddress || "" : "",
    coordinates: delivery ? data.coordinates || null : null,
    addressType: data.addressType || "Resident",
    customCategory: data.customCategory || "",
    note: data.note || "",
    ...(delivery && data.frontPictureUrl ? { frontPictureUrl: data.frontPictureUrl } : {}),
  };
}

let handOffListener = null;
/** The chat closes itself when the filled order form opens. */
export function onOrderHandOff(listener) {
  handOffListener = listener;
  return () => {
    if (handOffListener === listener) handOffListener = null;
  };
}

function handOff() {
  services.openOrder({ product: state.product, order: buildOrderDraft() });
  say(orderText("opened", { button: services.completeLabel() }));
  emit({ active: false, question: null });
  handOffListener?.();
}

function restart() {
  startProductOrder(state.product, { keepTranscript: true });
}

// --- answers --------------------------------------------------------------------

function route(step, value, typed) {
  switch (step) {
    case "quantity":
      return answerQuantity(value);
    case "fulfillment":
      return answerFulfillment(value);
    case "address":
      return answerAddress(value, typed);
    case "pickupNote":
      return answerPickupNote(value, typed);
    case "contact":
      return answerContact(value);
    case "name":
      return answerName(value);
    case "phone":
      return answerPhone(value);
    case "note":
      return answerNote(value, typed);
    case "summary":
      if (value === "review") return handOff();
      if (value === "restart") return restart();
      return editAnswer(value);
    default:
      return undefined;
  }
}

/** A button under KAI's question. */
export function chooseOrderOption(value) {
  const question = state.question;
  if (!state.active || !question || state.busy) return;
  const option = question.options.find((item) => item.value === value);
  if (!option) return;
  answered(option.label);
  route(question.step, value, false);
}

/** A typed answer to the question KAI is asking. */
export function submitOrderText(raw) {
  const text = String(raw || "").trim();
  const question = state.question;
  if (!text || !orderFlowWantsText()) return;
  answered(text);
  const { step, options } = question;

  switch (step) {
    case "quantity":
      return route(step, text, true);
    case "fulfillment": {
      const value = fulfillmentFromText(text, options);
      return value ? route(step, value, true) : reask(orderText("tapOption"));
    }
    case "address":
    case "pickupNote":
    case "name":
    case "phone":
      return route(step, text, true);
    case "contact": {
      const option = matchOption(text, options, { keywords: false });
      if (option) return route(step, option.value, true);
      const yesNo = matchYesNo(text).answer;
      if (yesNo === "yes") return route(step, "yes", true);
      // "no, it's Mariama" / a name straight away: that is the new name.
      const rest = yesNo === "no" ? matchYesNo(text).rest : text;
      if (rest && extractName(rest).length >= 2 && !extractPhone(rest)) return answerName(rest);
      return route(step, "change", true);
    }
    case "note":
      return route(step, text, true);
    case "summary": {
      if (matchYesNo(text).answer === "yes") return route(step, "review", true);
      const option = matchOption(text, options, { keywords: false }) || matchOption(text, editableRows());
      return option ? route(step, option.value, true) : reask(orderText("tapOption"));
    }
    default:
      return undefined;
  }
}
