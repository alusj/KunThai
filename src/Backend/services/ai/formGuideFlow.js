import { useSyncExternalStore } from "react";

import { KAI_FORM_GUIDE_COPY } from "../../../i18n/kaiFormGuide.js";
import {
  aiScreenFormFields,
  aiScreenWizard,
  applyAiFormValues,
  checkAttachment,
  coerceFieldValue,
  fieldStep,
  getActiveAiScreen,
  getAiScreenById,
  insertAiFormValues,
  isAttachField,
  isFillableField,
  waitForAiScreenRender,
} from "./aiScreenContext.js";
import { reviewDocumentReading } from "./documentReview.js";
import { fold, matchOption, matchYesNo } from "./tripAnswerParsing.js";
import { enterKaiFlow, registerKaiFlow } from "./kaiFlowSwitch.js";

// KAI — guided form filling (UrMall business registration, UrRide driver and
// company registration, and any other screen that offers KAI a form).
//
// KAI asks one question at a time, one screen at a time. When a screen's
// questions are answered it shows what it will put there, and inserts it only
// when the person taps "Insert information", through the screen's own
// validated setters. A registration shown as steps (a wizard) then checks that
// screen with the form's own Next and moves to the next screen; what the form
// still asks for is asked again. Nothing is ever filled for a later screen in
// advance, and KAI never submits: the person does, from the review screen.
//
// Photos, documents and the exact map location are asked for like any other
// answer: the person picks the photo or file, or drops the pin, in the chat.
// Fields that decide which other fields exist (the business kind) are applied
// as soon as they are answered, so the next questions fit that choice.
//
// Deterministic: no model call per question, and nothing typed here is sent
// to the AI. The one exception is a document or photo the person picks: KAI
// reads it (documentCheck.js, set with setFormGuideDocumentReader) to check
// it is the right file, readable and in date, and the app compares what was
// read with the form (documentReview.js). The person is told before the first
// one, and can always use a file anyway or skip it.

const MAX_CHOICE_BUTTONS = 12;
// After an insert, how long to wait for the screen to show it before reading
// the form again (a render normally comes within a few milliseconds).
let renderWaitMs = 400;
// How long KAI waits for a screen's own checks (is this phone number another
// account's?) before pressing its Next, and how often it looks.
let checkWaitMs = 10000;
const CHECK_POLL_MS = 150;

// The chat UI plugs in the app's locale and literal translator (see
// AiFormGuideFlow.jsx). Kept injectable so this logic runs in plain Node tests.
let getLocale = () => "en";
let uiText = (text) => text;
export function setFormGuideI18n({ locale, translate } = {}) {
  if (typeof locale === "function") getLocale = locale;
  if (typeof translate === "function") uiText = (text, vars) => translate(text, vars) ?? text;
}

/** Tests only: how long to wait for a screen render. */
export function setFormGuideTiming({ renderWait, checkWait, readWait } = {}) {
  if (Number.isFinite(renderWait)) renderWaitMs = renderWait;
  if (Number.isFinite(checkWait)) checkWaitMs = checkWait;
  if (Number.isFinite(readWait)) readWaitMs = readWait;
}

// Reads a picked document with KAI: ({ file, slot, photo, screenId, signal })
// resolves { reading } or { error }. Set by the chat (AiFormGuideFlow.jsx) so
// this file stays free of network code; without it files are not checked.
let documentReader = null;
// Longest wait for KAI to read one file; past it the file is added unchecked.
let readWaitMs = 30000;
let readController = null;
export function setFormGuideDocumentReader(reader) {
  documentReader = typeof reader === "function" ? reader : null;
}

function stopReading() {
  try {
    readController?.abort();
  } catch {
    // Already finished.
  }
  readController = null;
}

// Waits while the screen is still checking an answer KAI just inserted, so
// its Next sees the finished check. Gives up after checkWaitMs; the screen's
// own Next then refuses and says why.
async function waitForScreenChecks(id) {
  const started = Date.now();
  while (id === runId && Date.now() - started < checkWaitMs && safely(() => Boolean(wizard()?.busy?.()), false)) {
    await new Promise((resolve) => setTimeout(resolve, CHECK_POLL_MS));
    await waitForAiScreenRender(renderWaitMs);
  }
}

let state = idleState();
// Bumped on every start and stop, so an insert still waiting for the screen
// does nothing once the person has stopped or started over.
let runId = 0;
const previews = new Set();
const listeners = new Set();

function idleState() {
  return {
    active: false,
    screenId: "",
    screenTitle: "",
    wizard: false,
    transcript: [],
    question: null,
    busy: "",
    picker: null,
    sectionOrder: [],
    sectionIndex: 0,
    asked: [],
    pending: [],
    announced: [],
    stepTries: 0,
    stepInserted: false,
    // A checked file with problems, waiting for "Use it anyway" or another file.
    held: null,
    // Whether KAI has said it reads documents (once per run).
    readIntro: false,
    // The person said no to KAI's permission prompt: no more reading this run.
    readOff: false,
  };
}

function emit(patch) {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function resetState() {
  previews.forEach((url) => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Already released.
    }
  });
  previews.clear();
  stopReading();
  runId += 1;
  state = idleState();
}

export function useFormGuideFlow() {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

export function getFormGuideFlow() {
  return state;
}

/** Copy in the person's language (falls back to English). */
export function guideText(key, vars = null) {
  const copy = KAI_FORM_GUIDE_COPY[getLocale()] || KAI_FORM_GUIDE_COPY.en;
  const template = copy[key] ?? KAI_FORM_GUIDE_COPY.en[key] ?? key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name) => (vars[name] !== undefined && vars[name] !== null ? String(vars[name]) : match));
}

let seq = 0;
function message(from, text, extra = {}) {
  seq += 1;
  return { id: `guide-${Date.now().toString(36)}-${seq}`, from, text, ...extra };
}

function say(text, extra = {}) {
  emit({ transcript: [...state.transcript, message("kai", text, extra)] });
}

function ask(question, text, extra = {}) {
  // Before the first file KAI will read, the person is told it reads them.
  let shown = text;
  if (question?.kind === "upload" && !state.readIntro && wantsCheck(fieldByKey(question.key))) {
    shown = `${text}\n${guideText("checkIntro")}`;
    emit({ readIntro: true });
  }
  emit({ transcript: [...state.transcript, message("kai", shown, extra)], question });
}

function answered(label, extra = {}) {
  emit({ transcript: [...state.transcript, message("user", label, extra)], question: null });
}

function safely(read, fallback = null) {
  try {
    return read();
  } catch {
    return fallback;
  }
}

// --- fields, sections and screens ------------------------------------------------

/** Section of a field: its own `section`, else the key prefix ("identity.name"). */
export function fieldSection(field) {
  if (field?.section) return String(field.section);
  const key = String(field?.key || "");
  return key.includes(".") ? key.split(".")[0] : "main";
}

/** A field KAI asks about: a typed or chosen answer, or a photo, file or pin. */
function askable(field) {
  return isFillableField(field) || isAttachField(field);
}

function sectionLabel(section, fields) {
  const field = fields.find((item) => fieldSection(item) === section && item.sectionLabel);
  return uiText(field?.sectionLabel || (section === "main" ? state.screenTitle : section));
}

function screen() {
  return getAiScreenById(state.screenId);
}

function currentFields() {
  return aiScreenFormFields(screen());
}

function mergeSectionOrder(fields) {
  const order = [...state.sectionOrder];
  fields.forEach((field) => {
    const section = fieldSection(field);
    if (!order.includes(section)) order.push(section);
  });
  if (order.length !== state.sectionOrder.length) emit({ sectionOrder: order });
  return order;
}

function currentSection() {
  return state.sectionOrder[state.sectionIndex];
}

/** The wizard screen a section is on (null when the form is one screen). */
function sectionStep(section, fields) {
  const field = fields.find((item) => fieldSection(item) === section && fieldStep(item) !== null);
  return field ? fieldStep(field) : null;
}

function hasAskable(section, fields) {
  return fields.some((field) => fieldSection(field) === section && askable(field));
}

// "Exact map location (use Locate me or Drop a pin)": KAI's question already
// says how, so the hint in brackets is left out of the question and summary.
function pinLabel(label) {
  return String(label).replace(/\s*[(（][^()（）]*[)）]\s*$/, "") || label;
}

function wizard() {
  return state.wizard ? aiScreenWizard(screen()) : null;
}

function shownStep() {
  const step = safely(() => wizard()?.step());
  return Number.isInteger(step) ? step : null;
}

/** The first section with questions on `step` or a later screen; -1 when none. */
function firstSectionFrom(step, fields) {
  return state.sectionOrder.findIndex((section) => {
    if (!hasAskable(section, fields)) return false;
    const onStep = sectionStep(section, fields);
    return step === null || onStep === null || onStep >= step;
  });
}

function displayValue(field) {
  const raw = Array.isArray(field.value) ? field.value.join(", ") : field.value;
  if (raw === undefined || raw === null || raw === "") return "";
  const options = Array.isArray(field.options) ? field.options : [];
  const match = options.find((option) => (typeof option === "object" ? String(option.value) === String(raw) : String(option) === String(raw)));
  const label = match && typeof match === "object" ? match.label : raw;
  return String(label).slice(0, 80);
}

function optionList(field) {
  return (Array.isArray(field.options) ? field.options : []).map((option) => (
    typeof option === "object" ? { value: String(option.value), label: uiText(String(option.label ?? option.value)) } : { value: String(option), label: uiText(String(option)) }
  ));
}

function questionFor(field) {
  const label = uiText(field.label || field.key);
  const current = displayValue(field);
  const suffix = current && field.type !== "boolean" ? ` ${guideText("current", { value: uiText(current) })}` : "";
  const skip = { value: "__skip", label: guideText("skip") };

  if (field.type === "pin") {
    const name = pinLabel(label);
    return {
      question: { key: field.key, kind: "pin", options: [{ value: "__current", label: guideText("pinHere") }, { value: "__map", label: guideText("pinMap") }, skip] },
      text: guideText("askPin", { label: name }) + suffix,
    };
  }
  if (field.type === "image" || field.type === "file") {
    const photo = field.type === "image" || Boolean(field.imageOnly);
    return {
      question: { key: field.key, kind: "upload", photo, accept: photo ? "image/*" : "image/*,application/pdf", options: [skip] },
      text: guideText(photo ? "askUploadPhoto" : "askUploadFile", { label }) + suffix,
    };
  }
  if (field.type === "boolean") {
    return {
      question: { key: field.key, kind: "choice", options: [{ value: "yes", label: guideText("yes") }, { value: "no", label: guideText("no") }, skip] },
      text: guideText("askYesNo", { label }),
    };
  }
  if (field.type === "multiselect") {
    const selected = Array.isArray(field.value) ? field.value.map(String) : [];
    return {
      question: { key: field.key, kind: "multi", options: optionList(field), selected, maxItems: field.maxItems || 0, skip },
      text: guideText("askMulti", { label }) + suffix,
    };
  }
  if (field.type === "select") {
    const options = optionList(field);
    if (options.length && options.length <= MAX_CHOICE_BUTTONS) {
      return { question: { key: field.key, kind: "choice", options: [...options, skip] }, text: guideText("askChoice", { label }) + suffix };
    }
    return { question: { key: field.key, kind: "text", inputType: "text", options: [skip] }, text: guideText("askChoice", { label }) + suffix };
  }
  const inputType = field.type === "number" ? "number" : field.type === "phone" ? "tel" : field.type === "email" ? "email" : field.type === "url" ? "url" : "text";
  return { question: { key: field.key, kind: "text", inputType, options: [skip] }, text: guideText("askText", { label }) + suffix };
}

// --- running the guide --------------------------------------------------------

/** Whether the chat's screen offers a form KAI can guide. */
export function canGuideForm(context = getActiveAiScreen()) {
  return Boolean(context?.form?.apply) && aiScreenFormFields(context).some(askable);
}

export function startFormGuide() {
  const context = getActiveAiScreen();
  enterKaiFlow("guide");
  resetState();
  if (!canGuideForm(context)) {
    emit({ transcript: [message("kai", guideText("noForm"))] });
    return;
  }
  const steps = Boolean(aiScreenWizard(context));
  emit({ active: true, screenId: context.id, screenTitle: uiText(context.title || ""), wizard: steps });
  say(guideText(steps ? "introSteps" : "intro", { screen: state.screenTitle }));
  const fields = currentFields();
  mergeSectionOrder(fields);
  if (steps) {
    // Start on the screen the person is on; the ones before it are done.
    const index = firstSectionFrom(shownStep(), fields);
    if (index < 0) {
      finishWizard({ atStart: true });
      return;
    }
    emit({ sectionIndex: index });
  }
  announceSection();
  next();
}

registerKaiFlow("guide", () => cancelFormGuide({ silent: true }));

export function cancelFormGuide({ silent = false } = {}) {
  if (silent) {
    resetState();
    emit({});
    return;
  }
  if (!state.active) return;
  stopReading();
  runId += 1;
  emit({ question: null, active: false, busy: "", picker: null });
  say(guideText("cancelled"));
}

function stopClosed() {
  stopReading();
  runId += 1;
  emit({ question: null, active: false, busy: "", picker: null });
  say(guideText("closed"));
}

function announceSection() {
  const section = currentSection();
  if (!section || state.announced.includes(section)) return;
  const fields = currentFields();
  if (!hasAskable(section, fields)) return;
  const label = sectionLabel(section, fields);
  const steps = wizard();
  if (steps) {
    const step = sectionStep(section, fields);
    const total = Number(safely(() => steps.count?.(), 0)) || 0;
    emit({ announced: [...state.announced, section] });
    say(step !== null && total ? guideText("screenIntro", { number: step + 1, total, section: label }) : guideText("sectionIntro", { section: label }));
    return;
  }
  if (state.sectionOrder.length < 2) return;
  emit({ announced: [...state.announced, section] });
  say(guideText("sectionIntro", { section: label }));
}

/** Ask the next question, or show the screen's answers, or move on. */
function next() {
  if (!state.active || state.busy) return;
  if (!screen()) {
    stopClosed();
    return;
  }
  const fields = currentFields();
  mergeSectionOrder(fields);
  const section = currentSection();
  if (!section) {
    if (state.wizard) finishWizard();
    else finish();
    return;
  }

  // The person moved on in the form themselves: skip what is behind them.
  const step = sectionStep(section, fields);
  const shown = shownStep();
  if (state.wizard && step !== null && shown !== null && step < shown) {
    const index = firstSectionFrom(shown, fields);
    if (index < 0) {
      finishWizard();
      return;
    }
    emit({ sectionIndex: index, pending: [], stepTries: 0, stepInserted: false });
    announceSection();
    next();
    return;
  }

  const inSection = fields.filter((field) => fieldSection(field) === section);
  const field = inSection.find((item) => askable(item) && !state.asked.includes(item.key));
  if (field) {
    const { question, text } = questionFor(field);
    emit({ asked: [...state.asked, field.key] });
    ask(question, text);
    return;
  }

  if (state.pending.length) {
    showSectionSummary(section, fields);
    return;
  }

  // Nothing (more) to insert here: point to what only the person can add.
  const yourself = inSection.filter((item) => !askable(item) && !String(item.value || "").trim()).map((item) => uiText(item.label || item.key));
  if (yourself.length) say(guideText("yourself", { fields: yourself.join(", ") }));
  sectionDone();
}

function showSectionSummary(section, fields) {
  const rows = state.pending.map((item) => [item.label, item.display, item.key, item.preview || "", item.note || null]);
  ask(
    { key: "__section", kind: "choice", options: [{ value: "insert", label: guideText("fill") }, { value: "skip", label: guideText("skipSection") }] },
    `${guideText("summary", { section: sectionLabel(section, fields) })} ${guideText("editHint")}`,
    { card: { type: "summary", rows } },
  );
}

/** This section is answered (inserted or not): go on to the next one or screen. */
function sectionDone() {
  const fields = currentFields();
  mergeSectionOrder(fields);
  const section = currentSection();
  const step = sectionStep(section, fields);
  const nextIndex = state.sectionIndex + 1;
  if (!state.wizard || step === null) {
    emit({ sectionIndex: nextIndex });
    announceSection();
    next();
    return;
  }
  // More on the same screen (a company's next fleet): no screen change yet.
  const sameScreenLater = state.sectionOrder.slice(nextIndex).some((other) => sectionStep(other, fields) === step && hasAskable(other, fields));
  if (sameScreenLater) {
    emit({ sectionIndex: nextIndex });
    announceSection();
    next();
    return;
  }
  if (!state.stepInserted) {
    // Nothing went in on this screen: the person moves on with a button.
    ask(
      { key: "__advance", kind: "choice", options: [{ value: "next", label: guideText("nextScreen") }] },
      guideText("nothingNew", { section: sectionLabel(section, fields) }),
    );
    return;
  }
  advanceScreen();
}

async function insertSection() {
  const id = runId;
  const fields = currentFields();
  const section = currentSection();
  const step = sectionStep(section, fields);
  const shown = shownStep();
  if (state.wizard && step !== null && shown !== null && shown !== step) {
    say(guideText("otherScreen", { section: sectionLabel(section, fields) }));
    showSectionSummary(section, fields);
    return;
  }
  emit({ busy: "inserting" });
  const outcome = insertAiFormValues(state.screenId, state.pending.map(({ key, value }) => ({ key, value })));
  if (!outcome.ok && outcome.reason === "screen-closed") {
    stopClosed();
    return;
  }
  await waitForAiScreenRender(renderWaitMs);
  if (id !== runId) return;
  emit({ busy: "", pending: [], stepInserted: state.stepInserted || outcome.ok });
  say(outcome.ok ? guideText("filled", { count: outcome.filled }) : guideText("notFilled"));
  // Read the screen again: an answer can bring up new questions on it (a
  // vendor's supply fields) before KAI moves on.
  next();
}

/** Check the screen with the form's own Next; it moves on when complete. */
async function advanceScreen() {
  const id = runId;
  const steps = wizard();
  if (!steps) {
    stopClosed();
    return;
  }
  const from = shownStep();
  emit({ busy: "checking" });
  await waitForScreenChecks(id);
  if (id !== runId) return;
  const result = safely(() => wizard()?.advance(), false);
  await waitForAiScreenRender(renderWaitMs);
  if (id !== runId) return;
  emit({ busy: "" });
  if (result === "confirm") {
    askConfirm();
    return;
  }
  afterAdvance(from);
}

// Some screens ask the person to confirm before moving on (a driver's safety
// answers). KAI asks the same thing in the chat; the person answers.
function askConfirm() {
  const steps = wizard();
  const text = safely(() => steps?.confirmText?.(), "") || guideText("confirmFallback");
  const label = safely(() => steps?.confirmLabel?.(), "") || guideText("yes");
  ask({ key: "__confirm", kind: "choice", options: [{ value: "confirm", label }, { value: "change", label: guideText("confirmEdit") }] }, text);
}

async function confirmScreen() {
  const id = runId;
  const steps = wizard();
  const from = shownStep();
  emit({ busy: "checking" });
  safely(() => steps?.confirm?.());
  await waitForAiScreenRender(renderWaitMs);
  if (id !== runId) return;
  emit({ busy: "" });
  afterAdvance(from);
}

function afterAdvance(from) {
  if (!screen()) {
    stopClosed();
    return;
  }
  const fields = currentFields();
  mergeSectionOrder(fields);
  const now = shownStep();
  if (now !== null && from !== null && now > from) {
    emit({ stepTries: 0, stepInserted: false });
    const index = firstSectionFrom(now, fields);
    if (index < 0) {
      finishWizard();
      return;
    }
    emit({ sectionIndex: index });
    announceSection();
    next();
    return;
  }

  // Still on the same screen: ask again for what the form says is missing.
  const errors = (safely(() => wizard()?.errors?.(), []) || []).filter((error) => error && error.message);
  const fixable = [];
  errors.forEach((error) => {
    const field = fields.find((item) => item.key === error.key);
    if (field && askable(field) && (fieldStep(field) === null || fieldStep(field) === from) && !fixable.includes(field)) fixable.push(field);
  });
  if (!fixable.length || state.stepTries >= 2) {
    const problems = errors.map((error) => uiText(String(error.message))).slice(0, 4).join(" ") || guideText("unknownProblem");
    ask({ key: "__recheck", kind: "choice", options: [{ value: "recheck", label: guideText("checkAgain") }] }, guideText("fixOnScreen", { problems }));
    return;
  }
  const keys = fixable.map((field) => field.key);
  const index = state.sectionOrder.indexOf(fieldSection(fixable[0]));
  emit({ stepTries: state.stepTries + 1, asked: state.asked.filter((key) => !keys.includes(key)), sectionIndex: index >= 0 ? index : state.sectionIndex });
  // "Business phone (Enter a valid phone number.)": the form's own reason,
  // unless it only says the field is required.
  const named = fixable.map((field) => {
    const label = uiText(field.label || field.key);
    const message = uiText(String(errors.find((error) => error.key === field.key)?.message || "")).trim();
    // "Kamara Keke 1 — Operating area": the field's own name is the last part.
    const name = String(label).split(" — ").pop().toLowerCase();
    return message && !message.toLowerCase().includes(name) ? `${label} (${message.replace(/\.$/, "")})` : label;
  });
  say(guideText("stillNeeds", { fields: named.join(", ") }));
  next();
}

/** "Change my answers" on a confirmation: this screen's questions again. */
function reaskScreen() {
  const fields = currentFields();
  const step = shownStep();
  const keys = fields.filter((field) => askable(field) && fieldStep(field) === step).map((field) => field.key);
  const index = firstSectionFrom(step, fields);
  emit({ asked: state.asked.filter((key) => !keys.includes(key)), stepTries: 0, sectionIndex: index >= 0 ? index : state.sectionIndex });
  next();
}

function finish() {
  emit({ question: null, active: false });
  say(guideText("finished"));
}

function finishWizard({ atStart = false } = {}) {
  emit({ question: null, active: false });
  say(guideText(atStart ? "atReview" : "allInserted"));
}

function fieldByKey(key) {
  return currentFields().find((field) => field.key === key) || null;
}

function withoutPending(key) {
  return state.pending.filter((entry) => entry.key !== key);
}

/** Keep one answer for the summary. Returns true, false (asked again) or "later". */
function record(field, raw) {
  const outcome = coerceFieldValue(field, raw);
  if (!outcome.ok) {
    const { question, text } = questionFor(field);
    ask(question, `${guideText("invalid", { reason: uiText(outcome.reason) })} ${text}`);
    return false;
  }
  const item = { key: field.key, label: uiText(field.label || field.key), value: outcome.value, display: uiText(String(outcome.display)) };
  // A field that decides which other fields exist (the business kind) is
  // applied as soon as the person answers it, so the next questions are the
  // ones for that choice — a restaurant is never asked for shop categories.
  if (field.immediate) {
    const applied = applyAiFormValues(state.screenId, [{ key: item.key, value: item.value }]);
    if (applied.ok) {
      emit({ pending: withoutPending(field.key), stepInserted: true });
      continueAfterRender();
      return "later";
    }
  }
  emit({ pending: [...withoutPending(field.key), item] });
  return true;
}

async function continueAfterRender() {
  const id = runId;
  emit({ busy: "updating" });
  await waitForAiScreenRender(renderWaitMs);
  if (id !== runId) return;
  emit({ busy: "" });
  next();
}

function imagePreview(file) {
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return "";
  if (typeof Blob === "undefined" || !(file instanceof Blob) || !String(file.type || "").startsWith("image/")) return "";
  try {
    const url = URL.createObjectURL(file);
    previews.add(url);
    return url;
  } catch {
    return "";
  }
}

/** The person tapped an option (or "Done" on a multi-choice question). */
export function chooseFormGuideOption(value) {
  const question = state.question;
  if (!question || state.busy) return;

  if (question.key.startsWith("__")) {
    const option = question.options.find((item) => item.value === value);
    if (!option) return;
    answered(option.label);
    if (question.key === "__section") {
      if (value === "insert") {
        insertSection();
        return;
      }
      emit({ pending: [] });
      sectionDone();
      return;
    }
    if (question.key === "__confirm") {
      if (value === "confirm") confirmScreen();
      else reaskScreen();
      return;
    }
    // "Next screen" and "Check again".
    advanceScreen();
    return;
  }

  const field = fieldByKey(question.key);
  if (question.kind === "upload" && value === "__keep" && state.held?.key === question.key) {
    answered(guideText("useAnyway"));
    keep(state.held);
    return;
  }
  if (!field || value === "__skip") {
    answered(guideText("skip"));
    if (state.held) emit({ held: null });
    next();
    return;
  }

  if (question.kind === "pin") {
    if (value === "__current" || value === "__map") emit({ picker: { key: field.key, kind: "business", start: value === "__current" ? "current" : "dropPin" } });
    return;
  }

  if (question.kind === "multi") {
    if (value !== "__done") return;
    const labels = question.options.filter((option) => question.selected.includes(option.value)).map((option) => option.label);
    if (!labels.length) {
      answered(guideText("skip"));
      next();
      return;
    }
    answered(labels.join(", "));
    if (record(field, question.selected.join(", ")) === true) next();
    return;
  }

  const option = question.options.find((item) => item.value === value);
  if (!option) return;
  answered(option.label);
  if (record(field, option.value) === true) next();
}

/** Tick / untick one option of a multi-choice question. */
export function toggleFormGuideOption(value) {
  const question = state.question;
  if (!question || question.kind !== "multi" || state.busy) return;
  const selected = question.selected.includes(value)
    ? question.selected.filter((item) => item !== value)
    : question.maxItems && question.selected.length >= question.maxItems
      ? question.selected
      : [...question.selected, value];
  emit({ question: { ...question, selected } });
}

/** The person picked a photo or file for the photo / document question. */
export function attachFormGuideFile(file) {
  const question = state.question;
  if (!question || question.kind !== "upload" || state.busy || !file) return;
  if (state.held) emit({ held: null });
  const field = fieldByKey(question.key);
  if (!field) {
    answered(guideText("skip"));
    next();
    return;
  }
  const outcome = checkAttachment(field, file);
  if (!outcome.ok) {
    const { question: again, text } = questionFor(field);
    ask(again, `${guideText("invalid", { reason: uiText(outcome.reason) })} ${text}`);
    return;
  }
  const preview = imagePreview(file);
  answered(outcome.display, { attachment: { name: outcome.display, preview } });
  const item = { key: field.key, label: uiText(field.label || field.key), value: outcome.value, display: outcome.display, preview };
  if (wantsCheck(field)) {
    readDocument(field, file, item);
    return;
  }
  keep(item);
}

function keep(item) {
  emit({ pending: [...withoutPending(item.key), item], held: null });
  next();
}

// --- Reading documents --------------------------------------------------------

/** Files KAI reads before they go in: documents and photos a screen did not exclude. */
function wantsCheck(field) {
  return Boolean(documentReader && !state.readOff && field && isAttachField(field) && (field.type === "file" || field.type === "image") && field.check !== false);
}

// The slot as the model is told it: "Driver or rider license", without
// "(if available)" and the like.
function slotLabel(field) {
  const label = String(field.check?.slot || field.label || field.key);
  return label.replace(/\s*\([^()]*\)\s*$/, "").trim() || String(field.key);
}

// What the form says for the names and plate a document is compared with:
// an answer given on this screen and not yet inserted first, else the form.
function compareValues(field) {
  const sources = field.check && typeof field.check === "object" ? field.check.compare || {} : {};
  const fields = currentFields();
  const out = {};
  Object.entries(sources).forEach(([kind, key]) => {
    const source = fields.find((item) => item.key === key);
    if (!source) return;
    const pending = state.pending.find((entry) => entry.key === key);
    const value = String(pending ? pending.value ?? "" : source.value ?? "").trim();
    if (value) out[kind] = { label: uiText(source.label || key), value };
  });
  return out;
}

function shownDate(iso) {
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat(getLocale(), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(date);
  } catch {
    return iso;
  }
}

function itemText({ key, vars = {} }) {
  const values = { ...vars };
  if (values.date) values.date = shownDate(values.date);
  if (Array.isArray(values.reasons)) values.reasons = values.reasons.map((reason) => guideText(reason.key)).join(", ");
  return guideText(key, values);
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((resolve) => {
      timer = setTimeout(() => resolve({ error: "timeout" }), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function readDocument(field, file, item) {
  const id = runId;
  stopReading();
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  readController = controller;
  emit({ busy: "reading" });
  let reading = null;
  let declined = false;
  try {
    const photo = field.type === "image" || Boolean(field.imageOnly);
    const result = await withTimeout(
      Promise.resolve(documentReader({ file, slot: slotLabel(field), photo, screenId: state.screenId, signal: controller?.signal })),
      readWaitMs,
    );
    reading = result?.reading || null;
  } catch (error) {
    reading = null;
    // AI_CONSENT_DECLINED from aiConsent.js (not imported: it pulls in the app's i18n).
    declined = error?.code === "consent_declined";
  }
  if (id !== runId) return;
  if (readController === controller) readController = null;
  emit({ busy: "" });

  if (declined) {
    // Asked once: the rest of this run's files go in without being read.
    emit({ readOff: true });
    say(guideText("readingOff"));
    keep({ ...item, note: { tone: "none", text: guideText("rowNotChecked") } });
    return;
  }
  if (!reading) {
    say(guideText("notChecked"));
    keep({ ...item, note: { tone: "none", text: guideText("rowNotChecked") } });
    return;
  }
  const review = reviewDocumentReading(reading, { compare: compareValues(field), today: new Date() });
  if (!review.problems.length) {
    const what = reading.looksLike || uiText(slotLabel(field));
    const details = review.details.map(itemText).join(" · ");
    say(`${guideText(review.unsure ? "checkedUnsure" : "checkedOk", { what, label: uiText(slotLabel(field)) })}${details ? ` ${details}.` : ""}`);
    keep({ ...item, note: review.unsure ? { tone: "warn", text: guideText("rowCheckThis") } : { tone: "ok", text: guideText("rowChecked") } });
    return;
  }
  // Problems: the person chooses another file, uses this one anyway, or skips.
  emit({ held: { ...item, note: { tone: "warn", text: guideText("rowCheckThis") } } });
  const { question } = questionFor(field);
  const lines = review.problems.map((problem) => `• ${itemText({ ...problem, vars: { ...problem.vars, slot: uiText(slotLabel(field)) } })}`);
  ask(
    { ...question, options: [{ value: "__keep", label: guideText("useAnyway") }, ...question.options] },
    [guideText("checkProblems"), ...lines, guideText("checkChoice")].join("\n"),
  );
}

/** The person chose a place in the map picker (current location or a pin). */
export function submitFormGuidePin(point) {
  const picker = state.picker;
  emit({ picker: null });
  const question = state.question;
  if (!picker || !question || question.kind !== "pin" || question.key !== picker.key) return;
  const field = fieldByKey(question.key);
  if (!field) {
    answered(guideText("skip"));
    next();
    return;
  }
  const outcome = checkAttachment(field, point);
  if (!outcome.ok) {
    const { question: again, text } = questionFor(field);
    ask(again, `${guideText("invalid", { reason: uiText(outcome.reason) })} ${text}`);
    return;
  }
  answered(outcome.display, { pin: true });
  emit({ pending: [...withoutPending(field.key), { key: field.key, label: pinLabel(uiText(field.label || field.key)), value: outcome.value, display: outcome.display }] });
  next();
}

export function closeFormGuidePicker() {
  if (state.picker) emit({ picker: null });
}

/** Tap a line of a screen's summary to answer that question again. */
export function editFormGuideRow(key) {
  const question = state.question;
  if (!question || question.key !== "__section" || state.busy) return;
  const item = state.pending.find((entry) => entry.key === key);
  if (!item || !fieldByKey(key)) return;
  answered(guideText("changeRow", { row: item.label }));
  emit({ asked: state.asked.filter((asked) => asked !== key) });
  next();
}

/** Whether typed chat text should answer the guide instead of the AI model. */
export function formGuideWantsText() {
  return Boolean(state.active && state.question && !state.picker);
}

function typedOption(question, text) {
  const folded = fold(text);
  const exact = question.options.find((item) => fold(item.label) === folded || fold(item.value) === folded);
  if (exact) return exact;
  const { answer } = matchYesNo(text);
  if (question.key.startsWith("__")) {
    // "yes" / "ok" agrees with the main button; "no" declines it.
    if (answer === "yes") return question.options[0];
    if (answer === "no") return question.options.find((item) => item.value === "skip" || item.value === "change") || null;
    return null;
  }
  if (answer && question.options.some((item) => item.value === "yes")) {
    return question.options.find((item) => item.value === answer) || null;
  }
  // "the second one", "Freetown" for "Western Area: Freetown", …
  return matchOption(text, question.options.filter((item) => !item.value.startsWith("__"))) || null;
}

export function submitFormGuideText(raw) {
  const question = state.question;
  const text = String(raw || "").trim();
  if (!question || !text || state.busy) return;

  // A photo, file or pin is given with the buttons; "skip" still skips.
  if (question.kind === "upload" || question.kind === "pin") {
    const option = typedOption(question, text);
    if (option?.value === "__skip" || option?.value === "__keep") {
      chooseFormGuideOption(option.value);
      return;
    }
    answered(text);
    ask(question, guideText("useButton"));
    return;
  }

  // A typed answer to a button question counts when it names a button.
  if (question.kind !== "text") {
    const option = typedOption(question, text);
    if (option && question.kind !== "multi") {
      chooseFormGuideOption(option.value);
      return;
    }
    if (question.key.startsWith("__")) {
      answered(text);
      ask(question, guideText("tapOption"));
      return;
    }
  }

  const field = fieldByKey(question.key);
  answered(text);
  if (!field) {
    next();
    return;
  }
  if (record(field, text) === true) next();
}
