import { useSyncExternalStore } from "react";

import { KAI_QUOTE_FLOW_COPY } from "../../../i18n/kaiQuoteFlow.js";
import { enterKaiFlow, registerKaiFlow } from "./kaiFlowSwitch.js";
import { fold, matchOption, matchYesNo, parseWhen } from "./tripAnswerParsing.js";
import { PEOPLE_RULES } from "../marketplace/peopleMarketRules.js";

// KAI — guided UrMall service quote request.
//
// "Request quote" on a provider KAI found (or "Help me request a quote" while a
// provider is open) asks the request form's own questions in the chat, one at
// a time: which service (when they offer several), what the job is, when,
// where, and photos of the job (picked by the person). KAI then shows the request and hands the answers to the provider's
// REAL "Request a quote" form, filled in. The person checks it there and taps
// Send: KAI never sends a request. Quotes arrive under Service jobs, where
// accepting one is the person's own tap.
//
// Like the guided order (orderFlow.js), no model is asked anything here.

let state = idleState();
const listeners = new Set();
let runToken = 0;

function idleState() {
  return { active: false, provider: null, transcript: [], question: null, busy: "", data: {} };
}

function emit(patch) {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useQuoteFlow() {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

export function getQuoteFlow() {
  return state;
}

// The chat UI plugs in UrMall's own services (see AiQuoteFlow.jsx), so this
// file runs in plain Node tests.
//   loadProvider(provider) -> the provider as their screen loads them
//   categoryLabel(key)     -> a service type's name in the person's language
//   areaGuess()            -> the person's area (their saved city), or ""
//   formatWhen(date)       -> a short date and time for "when"
//   sendLabel()            -> the request form's own Send label
//   preparePhoto(file)     -> the picked photo, made smaller for the phone
//   previewUrl(file)       -> a URL to show the photo in the chat
//   openRequest({ provider, request }) -> opens the filled request form
const services = {
  locale: () => "en",
  loadProvider: async (provider) => provider,
  categoryLabel: (key) => String(key || "").replace(/_/g, " "),
  areaGuess: () => "",
  formatWhen: (date) => date.toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }),
  sendLabel: () => "Send request",
  preparePhoto: async (file) => file,
  previewUrl: () => "",
  openRequest: () => {},
};

const MAX_PHOTOS = PEOPLE_RULES.maxJobPhotos;

export function setQuoteFlowServices(patch = {}) {
  Object.entries(patch).forEach(([name, value]) => {
    if (typeof value === "function" && name in services) services[name] = value;
  });
}

/** Copy in the person's language (falls back to English). */
export function quoteText(key, vars = null) {
  const copy = KAI_QUOTE_FLOW_COPY[services.locale()] || KAI_QUOTE_FLOW_COPY.en;
  const template = copy[key] ?? KAI_QUOTE_FLOW_COPY.en[key] ?? key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name) => (vars[name] !== undefined && vars[name] !== null ? String(vars[name]) : match));
}

let messageSeq = 0;
function message(from, text, extra = {}) {
  messageSeq += 1;
  return { id: `quote-${Date.now().toString(36)}-${messageSeq}`, from, text, ...extra };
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

// --- service types -----------------------------------------------------------------

// The words people use for each UrMall service type (keys match
// public.service_categories). English, Krio and Pidgin first, then the
// app's other languages where a word is common.
const SERVICE_WORDS = {
  plumbing: ["plumber", "plumbing", "pipe", "pipes", "leak", "leaking", "tap", "toilet", "drain", "water tank", "plombier", "fontanero", "encanador", "klempner", "tukang ledeng", "сантехник", "thợ ống nước", "水管工", "配管", "سباك", "प्लंबर", "প্লাম্বার", "پلمبر"],
  electrical: ["electrician", "electrical", "wiring", "socket", "power", "light", "lights", "current", "nepa", "electricien", "electricista", "eletricista", "elektriker", "tukang listrik", "электрик", "thợ điện", "电工", "電気", "كهربائي", "इलेक्ट्रीशियन", "ইলেকট্রিশিয়ান", "الیکٹریشن"],
  carpentry: ["carpenter", "carpentry", "furniture", "door", "doors", "wardrobe", "cabinet", "menuisier", "carpintero", "carpinteiro", "tischler", "tukang kayu", "плотник", "thợ mộc", "木工", "大工", "نجار", "बढ़ई", "কাঠমিস্ত্রি", "بڑھئی"],
  painting: ["painter", "painting", "paint", "peintre", "pintor", "maler", "tukang cat", "маляр", "thợ sơn", "油漆", "塗装", "دهان", "पेंटर", "রংমিস্ত্রি", "پینٹر"],
  building: ["builder", "building", "mason", "masonry", "block", "blocks", "tiles", "tiling", "construction", "macon", "albanil", "pedreiro", "maurer", "tukang bangunan", "строитель", "thợ xây", "建筑", "建築", "بناء", "राजमिस्त्री", "রাজমিস্ত্রি", "مستری"],
  welding: ["welder", "welding", "gate", "burglar proof", "soudeur", "soldador", "schweisser", "tukang las", "сварщик", "thợ hàn", "焊工", "溶接", "لحام", "वेल्डर", "ওয়েল্ডার", "ویلڈر"],
  auto_repair: ["mechanic", "auto repair", "car repair", "fitter", "garage", "engine", "mecanicien", "mecanico", "mechaniker", "montir", "bengkel", "механик", "thợ sửa xe", "修车", "整備", "ميكانيكي", "मैकेनिक", "মেকানিক", "مکینک"],
  cooling: ["ac", "a c", "air con", "aircon", "air conditioner", "air conditioning", "fridge", "freezer", "refrigerator", "cooling", "climatisation", "aire acondicionado", "ar condicionado", "klimaanlage", "kulkas", "кондиционер", "điều hòa", "空调", "エアコン", "تكييف", "एसी", "এসি", "اے سی"],
  device_repair: ["phone repair", "phone", "laptop", "computer", "screen", "tv repair", "television", "repair my phone", "reparation telephone", "reparacion de celular", "conserto de celular", "handy reparatur", "servis hp", "ремонт телефона", "sửa điện thoại", "手机维修", "スマホ修理", "تصليح هاتف", "फोन रिपेयर", "ফোন মেরামত", "موبائل ریپئر"],
  cleaning: ["cleaner", "cleaning", "clean", "house cleaning", "laundry", "nettoyage", "limpieza", "limpeza", "reinigung", "bersih", "уборка", "dọn dẹp", "清洁", "掃除", "تنظيف", "सफाई", "পরিষ্কার", "صفائی"],
  moving: ["mover", "movers", "moving", "relocation", "pack and move", "demenagement", "mudanza", "mudanca", "umzug", "pindahan", "переезд", "chuyển nhà", "搬家", "引っ越し", "نقل", "शिफ्टिंग", "বাসা বদল", "شفٹنگ"],
  tailoring: ["tailor", "tailoring", "sew", "sewing", "dress", "clothes", "seamstress", "couturier", "costurera", "costureira", "schneider", "penjahit", "портной", "thợ may", "裁缝", "仕立て", "خياط", "दर्जी", "দর্জি", "درزی"],
  hair_beauty: ["barber", "hairdresser", "hair", "braids", "braiding", "makeup", "nails", "beauty", "salon", "coiffeur", "peluquero", "cabeleireiro", "friseur", "salon", "парикмахер", "thợ cắt tóc", "理发", "美容", "حلاق", "नाई", "নাপিত", "حجام"],
  tutoring: ["tutor", "tutoring", "teacher", "lessons", "lesson", "classes", "homework", "maths", "math", "english lessons", "professeur", "profesor", "professor", "nachhilfe", "guru les", "репетитор", "gia sư", "家教", "家庭教師", "مدرس", "ट्यूटर", "শিক্ষক", "ٹیوٹر"],
  photography: ["photographer", "photography", "photos", "photo shoot", "video", "videographer", "wedding photos", "photographe", "fotografo", "fotograf", "фотограф", "nhiếp ảnh", "摄影", "カメラマン", "مصور", "फोटोग्राफर", "ফটোগ্রাফার", "فوٹوگرافر"],
  gardening: ["gardener", "gardening", "garden", "lawn", "grass cutting", "compound", "jardinier", "jardinero", "jardineiro", "gartner", "tukang kebun", "садовник", "làm vườn", "园丁", "庭師", "بستاني", "माली", "মালি", "مالی"],
};

/** The UrMall service type a message asks for ("I need a plumber" → plumbing), or "". */
export function matchServiceCategory(raw, allowed = null) {
  const text = ` ${fold(String(raw || "")).replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  if (!text.trim()) return "";
  let best = "";
  let bestLength = 0;
  for (const [key, words] of Object.entries(SERVICE_WORDS)) {
    if (allowed && !allowed.includes(key)) continue;
    for (const word of words) {
      const needle = fold(word);
      const found = /[぀-ヿ㐀-鿿]/u.test(needle) ? text.includes(needle) : text.includes(` ${needle} `);
      // The longest word wins: "phone repair" over "repair".
      if (found && needle.length > bestLength) {
        best = key;
        bestLength = needle.length;
      }
    }
  }
  return best;
}

function categoryOptions(provider = state.provider) {
  return (provider?.categories || []).map((key) => ({ value: key, label: services.categoryLabel(key) }));
}

function providerName(provider = state.provider) {
  return String(provider?.businessName || provider?.person?.name || "").trim();
}

// --- start and stop ------------------------------------------------------------------

/**
 * Start the guided request. `request` is the person's own message ("I need a
 * plumber tomorrow, my kitchen tap is leaking"): what it already says is
 * offered or used instead of asked again.
 */
export async function startServiceQuote(provider, { keepTranscript = false, request = "" } = {}) {
  if (!provider?.userId) return;
  enterKaiFlow("quote");
  runToken += 1;
  const token = runToken;
  state = { ...idleState(), active: true, provider, transcript: keepTranscript ? state.transcript : [] };
  emit({ busy: quoteText("loading") });

  let current = null;
  try {
    current = await services.loadProvider(provider);
  } catch {
    // Offline: the provider as the card showed them is still asked.
    current = Array.isArray(provider.categories) ? provider : null;
  }
  if (token !== runToken) return;
  emit({ busy: "" });
  if (!current?.userId) {
    say(quoteText("notFound"));
    emit({ active: false });
    return;
  }
  emit({ provider: current });
  if (current.status && current.status !== "live") {
    say(quoteText("unavailable", { provider: providerName(current) }));
    emit({ active: false });
    return;
  }
  say(quoteText("intro", { provider: providerName(current) }), { card: { type: "provider", provider: current } });
  applyQuoteRequest(request);
  proceed();
}

/** Stop: nothing is sent. Silent = "New chat" (everything is wiped). */
export function cancelQuoteFlow({ silent = false } = {}) {
  if (silent) {
    runToken += 1;
    state = idleState();
    emit({});
    return;
  }
  if (!state.active) return;
  runToken += 1;
  emit({ question: null, busy: "" });
  say(quoteText("cancelled"));
  emit({ active: false });
}

registerKaiFlow("quote", () => cancelQuoteFlow({ silent: true }));

export function quoteFlowWantsText() {
  return Boolean(state.active && state.question && !state.busy);
}

// --- what the first message already said ----------------------------------------------

/**
 * The service type and the time are used when the message says them; the
 * message itself is offered as the job description (one tap), never used
 * without the person choosing it.
 */
function applyQuoteRequest(request) {
  const text = String(request || "").trim();
  if (!text) return;
  const details = [];
  const offered = state.provider?.categories || [];
  const category = offered.length > 1 ? matchServiceCategory(text, offered) : "";
  if (category) {
    setData({ category });
    details.push(services.categoryLabel(category));
  }
  const when = parseWhen(text);
  const preferredTime = when?.kind === "now" ? quoteText("whenAsap") : when?.at ? services.formatWhen(when.at) : "";
  if (preferredTime) {
    setData({ preferredTime });
    details.push(preferredTime);
  }
  // A message long enough to describe a job can be used as the description.
  if (text.split(/\s+/).length >= 4) setData({ requestText: text.slice(0, 1000) });
  if (details.length) say(quoteText("fromMessage", { details: details.join(" · ") }));
}

// --- the questions ---------------------------------------------------------------------

function proceed() {
  const { data } = state;
  if (!data.category) {
    const options = categoryOptions();
    if (options.length <= 1) setData({ category: options[0]?.value || "" });
    else return askCategory();
  }
  if (!state.data.description) return askDescription();
  if (!state.data.preferredTime) return askWhen();
  if (!state.data.areaLabel) return askWhere();
  if (!state.data.photosAsked) return askPhotos();
  return showSummary();
}

// "Now: Tomorrow." under a question reopened from the summary; the question
// stays the first line.
function withCurrent(text) {
  const value = state.data.changing;
  return value ? `${text}\n${quoteText("current", { value })}` : text;
}

function askCategory() {
  ask("category", withCurrent(quoteText("askCategory")), { options: categoryOptions() });
}

function askDescription() {
  const message = state.data.requestText;
  ask("description", withCurrent(quoteText("askDescription", { provider: providerName() })), {
    options: message ? [{ value: "message", label: message.length > 90 ? `${message.slice(0, 88)}…` : message }] : [],
    input: { type: "text", placeholder: quoteText("descriptionPlaceholder") },
  });
}

const WHEN_KEYS = ["whenAsap", "whenToday", "whenTomorrow", "whenThisWeek", "whenFlexible"];

function askWhen() {
  ask("when", withCurrent(quoteText("askWhen")), {
    options: WHEN_KEYS.map((key) => ({ value: key, label: quoteText(key) })),
    input: { type: "text", placeholder: quoteText("whenPlaceholder") },
  });
}

function askWhere() {
  const guess = String(services.areaGuess() || "").trim();
  ask("where", withCurrent(quoteText("askWhere")), {
    options: guess ? [{ value: "guess", label: guess }] : [],
    input: { type: "text", placeholder: quoteText("wherePlaceholder") },
  });
}

// Photos are picked with the phone's own picker (the "add" option is a file
// button in the chat); the other options are ordinary answers.
function askPhotos() {
  const count = (state.data.photos || []).length;
  const options = [
    ...(count < MAX_PHOTOS ? [{ value: "add", label: quoteText(count ? "addMorePhotos" : "addPhotos"), file: true, remaining: MAX_PHOTOS - count }] : []),
    ...(count ? [{ value: "keep", label: quoteText("keepPhotos") }, { value: "remove", label: quoteText("removePhotos") }] : [{ value: "none", label: quoteText("noPhotos") }]),
  ];
  ask("photos", withCurrent(quoteText("askPhotos", { provider: providerName(), count: MAX_PHOTOS })), { options });
}

/** Photos the person picked for the photos question. */
export async function attachQuotePhotos(fileList) {
  if (!state.active || state.busy || state.question?.step !== "photos") return;
  const files = Array.from(fileList || []).filter((file) => String(file?.type || "").startsWith("image/") || /\.hei[cf]$/i.test(file?.name || ""));
  if (!files.length) return reask(quoteText("notPhotos"));
  const current = state.data.photos || [];
  const room = MAX_PHOTOS - current.length;
  const token = runToken;
  emit({ question: null, busy: quoteText("preparingPhotos") });
  const added = [];
  for (const file of files.slice(0, Math.max(0, room))) {
    let prepared = file;
    try {
      prepared = (await services.preparePhoto(file)) || file;
    } catch {
      prepared = file;
    }
    added.push({ file: prepared, preview: services.previewUrl(prepared) });
  }
  if (token !== runToken) return;
  emit({ busy: "" });
  emit({
    transcript: [...state.transcript, message("user", quoteText("photosAdded", { count: added.length }), { card: { type: "photos", urls: added.map((photo) => photo.preview).filter(Boolean) } })],
    lastQuestion: { step: "photos", options: [], input: null },
  });
  if (files.length > room) say(quoteText("photosKept", { count: MAX_PHOTOS }));
  setData({ photos: [...current, ...added], photosAsked: true, changing: "" });
  return proceed();
}

function answerPhotos(value) {
  if (value === "none" || value === "remove") setData({ photos: [], photosAsked: true, changing: "" });
  else if (value === "keep") setData({ photosAsked: true, changing: "" });
  else return reask(quoteText("tapToAdd"));
  return proceed();
}

// --- answers ---------------------------------------------------------------------------

function answerCategory(value) {
  if (!categoryOptions().some((option) => option.value === value)) return reask(quoteText("tapOption"));
  setData({ category: value, changing: "" });
  return proceed();
}

function answerDescription(value) {
  const text = value === "message" ? state.data.requestText || "" : String(value || "").trim();
  if (text.length < 5) return reask(quoteText("describeMore"));
  setData({ description: text.slice(0, 1000), changing: "" });
  return proceed();
}

function answerWhen(value, typed) {
  let text = "";
  if (!typed && WHEN_KEYS.includes(value)) text = quoteText(value);
  else {
    const raw = String(value || "").trim();
    const option = matchOption(raw, WHEN_KEYS.map((key) => ({ value: key, label: quoteText(key) })), { ordinal: true, keywords: false });
    text = option ? option.label : raw;
  }
  if (text.length < 2) return reask(quoteText("tapOption"));
  setData({ preferredTime: text.slice(0, 80), changing: "" });
  return proceed();
}

function answerWhere(value, typed) {
  const text = !typed && value === "guess" ? String(services.areaGuess() || "").trim() : String(value || "").trim();
  if (text.length < 2) return reask(quoteText("whereTooShort"));
  setData({ areaLabel: text.slice(0, 120), changing: "" });
  return proceed();
}

// --- summary and hand-off ----------------------------------------------------------------

export function quoteSummaryRows(data = state.data, provider = state.provider) {
  if (!provider) return [];
  const several = (provider.categories || []).length > 1;
  const rows = [
    [quoteText("rowProvider"), providerName(provider), ""],
    [quoteText("rowService"), data.category ? services.categoryLabel(data.category) : "", several ? "category" : ""],
    [quoteText("rowJob"), data.description || "", "description"],
    [quoteText("rowWhen"), data.preferredTime || "", "when"],
    [quoteText("rowWhere"), data.areaLabel || "", "where"],
    [quoteText("rowPhotos"), data.photosAsked ? ((data.photos || []).length ? quoteText("photosValue", { count: data.photos.length }) : quoteText("photosNone")) : "", "photos"],
  ];
  return rows.filter(([, value]) => value);
}

function showSummary() {
  ask("summary", `${quoteText("summaryHint", { button: services.sendLabel() })} ${quoteText("editHint")}`, {
    card: { type: "summary", rows: quoteSummaryRows(), photos: (state.data.photos || []).map((photo) => photo.preview).filter(Boolean) },
    options: [
      { value: "review", label: quoteText("review"), primary: true },
      { value: "restart", label: quoteText("startOver") },
    ],
  });
}

function editableRows() {
  return quoteSummaryRows()
    .filter(([, , key]) => key)
    .map(([label, , key]) => ({ value: key, label }));
}

/** Tapping a summary line asks just that question again. */
export function editQuoteAnswer(key) {
  if (!state.active || state.busy || state.question?.step !== "summary") return;
  const row = quoteSummaryRows().find(([, , rowKey]) => rowKey === key);
  if (!row) return;
  answered(quoteText("changeRow", { row: row[0] }));
  editAnswer(key);
}

function editAnswer(key) {
  const row = quoteSummaryRows().find(([, , rowKey]) => rowKey === key);
  emit({ question: null });
  const changing = row?.[1] || "";
  switch (key) {
    case "category":
      setData({ category: "", changing });
      return askCategory();
    case "description":
      setData({ description: "", changing });
      return askDescription();
    case "when":
      setData({ preferredTime: "", changing });
      return askWhen();
    case "where":
      setData({ areaLabel: "", changing });
      return askWhere();
    case "photos":
      setData({ photosAsked: false, changing });
      return askPhotos();
    default:
      return showSummary();
  }
}

/** The request form's own fields, filled from the answers. */
export function buildQuoteDraft(data = state.data) {
  return {
    category: data.category || "",
    description: data.description || "",
    preferredTime: data.preferredTime || "",
    areaLabel: data.areaLabel || "",
    // The picked files: the form shows and uploads them like its own.
    photos: (data.photos || []).map((photo) => photo.file),
  };
}

let handOffListener = null;
/** The chat closes itself when the filled request form opens. */
export function onQuoteHandOff(listener) {
  handOffListener = listener;
  return () => {
    if (handOffListener === listener) handOffListener = null;
  };
}

function handOff() {
  services.openRequest({ provider: state.provider, request: buildQuoteDraft() });
  say(quoteText("opened", { button: services.sendLabel(), provider: providerName() }));
  emit({ active: false, question: null });
  handOffListener?.();
}

function restart() {
  startServiceQuote(state.provider, { keepTranscript: true });
}

function route(step, value, typed) {
  switch (step) {
    case "category":
      return answerCategory(value);
    case "description":
      return answerDescription(value);
    case "when":
      return answerWhen(value, typed);
    case "where":
      return answerWhere(value, typed);
    case "photos":
      return answerPhotos(value);
    case "summary":
      if (value === "review") return handOff();
      if (value === "restart") return restart();
      return editAnswer(value);
    default:
      return undefined;
  }
}

/** A button under KAI's question. */
export function chooseQuoteOption(value) {
  const question = state.question;
  if (!state.active || !question || state.busy) return;
  const option = question.options.find((item) => item.value === value);
  // "Add photos" opens the phone's picker; its files arrive in attachQuotePhotos.
  if (!option || option.file) return;
  answered(option.label);
  route(question.step, value, false);
}

/** A typed answer to the question KAI is asking. */
export function submitQuoteText(raw) {
  const text = String(raw || "").trim();
  const question = state.question;
  if (!text || !quoteFlowWantsText()) return;
  answered(text);
  const { step, options } = question;
  switch (step) {
    case "category": {
      const option = matchOption(text, options) || options.find((item) => item.value === matchServiceCategory(text, options.map((entry) => entry.value)));
      return option ? route(step, option.value, true) : reask(quoteText("tapOption"));
    }
    case "description":
    case "when":
    case "where":
      return route(step, text, true);
    case "photos": {
      const option = matchOption(text, options.filter((item) => !item.file), { keywords: false });
      if (option) return route(step, option.value, true);
      const yesNo = matchYesNo(text).answer;
      if (yesNo === "no") return route(step, options.some((item) => item.value === "keep") ? "keep" : "none", true);
      return reask(quoteText("tapToAdd"));
    }
    case "summary": {
      if (matchYesNo(text).answer === "yes") return route(step, "review", true);
      const option = matchOption(text, options, { keywords: false }) || matchOption(text, editableRows());
      return option ? route(step, option.value, true) : reask(quoteText("tapOption"));
    }
    default:
      return undefined;
  }
}
