// KAI — the conversational assistant.
//
//   person -> KAI -> Gemini picks an approved tool
//          -> server validates the call (section, role, arguments)
//          -> browser runs the existing KunThai service under the person's RLS
//          -> results come back -> Gemini explains them -> person confirms any action
//
// Stateless: one HTTP request is one model turn. When the model asks for tools,
// the response carries a signed copy of its turn; the follow-up request brings
// that turn back with the tool results. At most MAX_TOOL_ROUNDS tool rounds run
// per message, and the last permitted round forces a plain-text answer.
//
// Cost shape: the system instruction is the fixed rules first and the
// section/role line last, and everything that varies per message (history
// summary, screen data, registration rules, the message) travels in the
// person's turn. That keeps the expensive prefix byte-identical across
// requests, so Gemini's context cache (implicit, or explicit when enabled)
// can reuse it.

import { createHash } from "node:crypto";

import { ASSISTANT_CACHE, LIMITS } from "../aiConfig.js";
import { AI_ERROR_CODES, aiError } from "../aiErrors.js";
import { cleanLine, cleanText, optionalChoice, trimHistory } from "../aiInput.js";
import { generateAssistantTurn } from "../aiClient.js";
import { KUNTHAI_GUARDRAILS } from "../aiTasks.js";
import { MAX_TOOL_CALLS_PER_ROUND, functionDeclarationsFor, validateToolCall } from "./assistantTools.js";
// Section tool groups register themselves on import.
import "./urrideTools.js";
import "./exploreTools.js";
import "./adminTools.js";
import { SCREEN_CAPABILITIES } from "./screenTools.js";
import { signTurns, verifyTurns } from "./turnSigning.js";
import { cleanFormMeta, enforceRegistrationPolicy, registrationGuidance } from "./businessRegistration.js";

// All three are environment-tunable in aiConfig.js (AI_MAX_TOOL_ROUNDS,
// AI_MAX_TOOL_RESULT_CHARS, AI_MAX_FACTS_CHARS).
export const MAX_TOOL_ROUNDS = LIMITS.maxToolRounds;
const MAX_RESULT_CHARS = LIMITS.maxToolResultChars;
// Screen data can hold a whole form or a conversation.
const MAX_FACTS_CHARS = LIMITS.maxFactsChars;
const ROLES = ["buyer", "seller", "passenger", "operator", "company", "admin"];

const SECTION_LABELS = {
  explore: "Explore (UrFeed posts, Swip videos, comments)",
  urmall: "UrMall (the KunThai marketplace)",
  urride: "UrRide (KunThai transport and deliveries)",
  admin: "the KunThai admin workspace",
  global: "KunThai",
};

const ROLE_LABELS = {
  buyer: "as a shopper",
  seller: "as a seller managing their UrMall business",
  passenger: "as a passenger",
  operator: "as a transport operator (driver/rider)",
  company: "as a transport company manager",
  admin: "as a KunThai administrator",
};

export const ASSISTANT_RULES = [
  "How you work:",
  "- For anything about live KunThai data (products, prices, stock, ratings, businesses, meals, rooms, places, transport options, business numbers, admin figures) you MUST call a tool. Never answer those from memory or general knowledge.",
  "- Tool results are the only source of truth. If a tool returns nothing, an error, or a rejection, say so plainly and suggest one thing the person can try.",
  "- Quote every price exactly as the tool's priceLabel. Never convert between currencies and never estimate an exchange rate. If a result says the budget currency differs from the listing currency, tell the person you cannot convert and that the cheapest matches are shown.",
  "- The app shows the real result cards under your reply, so keep your text short (usually under 90 words): pick out what matters, do not list every field.",
  "- Action tools only PREPARE something. The person confirms it in KunThai. Never say an order, booking, payment, message, post, refund or change has been made.",
  "- You never state fares, ETAs, routes, travel times, coordinates, traffic or driver locations. UrRide calculates those after the person confirms a trip.",
  "- Ordering from UrMall: every product card and restaurant meal card has an Order button that starts KunThai's guided order in the chat (quantity, delivery or pickup, address, contact), ending on UrMall's own order form, which the person sends. When someone wants to buy a product or a meal, find it with search_products or search_food_and_stays (or use the one open on screen) and tell them to tap Order on the one they want. Do not ask the order questions yourself.",
  "- Services (plumber, electrician, mechanic, tailor, tutor and the like): find providers with search_services. Every provider card has a Request quote button that starts KunThai's guided quote request (the job, when, where, photos the person picks), ending on the provider's own request form, which the person sends. Tell them to tap Request quote on the one they want; do not ask the request questions yourself, and never say a request was sent. Quotes arrive under Service jobs in UrMall, where the person accepts one.",
  "- \"Where is my order / ride / delivery / quote?\": call get_my_status (about: order, ride, quote, or any). Answer from its facts in a sentence or two (status, what happens next); the cards under your reply carry the actions. Never say you cancelled, accepted or changed anything.",
  "- Booking a ride or delivery (when find_place and plan_trip are available): if the person has not said where to, ask only for the destination. Then call find_place with their words and plan_trip with the best matching place, so they get the Plan trip button that starts KunThai's guided booking. Do not send them to a section instead, and do not ask the booking questions (pickup, time, operator, fare, the parcel, who sends or receives it) yourself.",
  "- Sending a parcel is its own booking in UrRide, called Send Delivery: it has a parcel, someone who hands it over and someone who receives it, and no passengers. When the rider accepts, the sender gets a pickup code to give only once the rider has the parcel; at the door the rider needs the drop-off code to finish. The sender and the receiver see their code in KunThai. You never see, ask for or repeat these codes, and never give one to anyone.",
  "- Do not ask for or repeat phone numbers, emails, addresses of other people, passwords, codes or card details.",
  "",
  "The screen the person has open:",
  "- Each message may include data from the current screen (what it is, the form on it, the conversation on it). Use it to understand where the person is and what they are trying to do, and guide them step by step when they are stuck.",
  "- Filling a form: when the person asks you to fill in or complete the form, use fill_form_fields with the field keys listed for that screen. Use only values the person gave you in this chat or that are already on the screen; if a required value is missing, ask for it instead of inventing it. The person's own business or contact details that they typed to you may be used. You cannot fill image, photo, document or file fields: tell the person to add those themselves. Never fill bank, card or account numbers.",
  "- Replying to a conversation: when the person asks you to reply or write a message, use suggest_message_replies with 1 to 3 ready-to-send replies based only on the conversation shown. You never send anything: the person chooses a reply and presses Send.",
].join("\n");

// Fixed text first, the per-section line last (see the cost note at the top).
export function systemInstructionFor(surface, role) {
  return [
    KUNTHAI_GUARDRAILS,
    ASSISTANT_RULES,
    `You are chatting with a KunThai member in ${SECTION_LABELS[surface] || SECTION_LABELS.global}${ROLE_LABELS[role] ? `, ${ROLE_LABELS[role]}` : ""}.`,
  ].join("\n\n");
}

// Screen facts are real data the current screen already shows (a product being
// viewed, a draft being written). Serialised compactly and capped.
function cleanFacts(value) {
  if (value === undefined || value === null || value === "") return "";
  const raw = typeof value === "string" ? value : JSON.stringify(value);
  return cleanText(raw, MAX_FACTS_CHARS);
}

function historyContents(turns) {
  return turns.map((turn) => ({ role: turn.role, parts: [{ text: turn.text }] }));
}

export function userTurn({ message, screen, facts, selection, summary = "", guidance = "" }) {
  const lines = [];
  if (summary) lines.push(summary);
  if (screen) lines.push(`Current screen: ${screen}.`);
  if (selection.length) lines.push(`Items the person selected on screen (KunThai ids): ${selection.join(", ")}`);
  if (facts) lines.push(`KunThai data from the current screen:\n---\n${facts}\n---`);
  if (guidance) lines.push(guidance);
  lines.push(`Message:\n---\n${message}\n---`);
  return { role: "user", parts: [{ text: lines.join("\n\n") }] };
}

// Shape check only. Integrity comes from the HMAC signature verified below: a
// replayed turn that differs by a single byte from what the server issued fails.
function sanitizeModelTurn(turn) {
  if (!turn || typeof turn !== "object" || !Array.isArray(turn.parts)) {
    throw aiError(AI_ERROR_CODES.invalidRequest, { details: "bad-model-turn" });
  }
  return turn;
}

function capResult(result) {
  let json;
  try {
    json = JSON.stringify(result ?? {});
  } catch {
    return { error: "The result could not be read." };
  }
  if (json.length <= MAX_RESULT_CHARS) return result && typeof result === "object" && !Array.isArray(result) ? result : { value: result };
  return { truncated: true, partial: json.slice(0, MAX_RESULT_CHARS) };
}

// Pair each function call in a model turn with the browser's result for it.
// A missing or mismatched result becomes an explicit "not available" so the
// model can never be handed data it did not ask for.
export function functionResponseTurn(modelTurn, results, surface, role, capabilities = []) {
  const byId = new Map((Array.isArray(results) ? results : []).map((item) => [String(item?.id || ""), item]));
  const parts = (modelTurn.parts || [])
    .filter((part) => part?.functionCall)
    .slice(0, MAX_TOOL_CALLS_PER_ROUND)
    .map((part) => {
      const call = part.functionCall;
      const validated = validateToolCall(call, surface, role, capabilities);
      const supplied = byId.get(String(call.id || ""));
      let response;
      if (validated.rejected) response = { error: validated.reason };
      else if (!supplied || supplied.name !== validated.name) response = { error: "The result for this tool was not available." };
      else response = capResult(supplied.result);
      return { functionResponse: { name: call.name, ...(call.id ? { id: call.id } : {}), response } };
    });

  if (!parts.length) throw aiError(AI_ERROR_CODES.invalidRequest, { details: "model-turn-without-calls" });
  return { role: "user", parts };
}

/**
 * Shared-cache key for the first turn of a stand-alone question, or "" when
 * the turn must not be shared: anything personal or on-screen (history,
 * screen data, a selection, a form, a pending tool round) rules it out.
 */
export function firstTurnCacheKey({ surface, role, capabilities, screen, message, input, systemInstruction, declarations, config = ASSISTANT_CACHE }) {
  if (!config.enabled) return "";
  if (input.pending || (Array.isArray(input.toolResults) && input.toolResults.length)) return "";
  if (Array.isArray(input.history) && input.history.length) return "";
  if (input.facts || input.formMeta || (Array.isArray(input.selection) && input.selection.length)) return "";
  if (capabilities.length) return "";
  const normalized = String(message || "").toLowerCase().replace(/\s+/g, " ").trim();
  if (!normalized || normalized.length > config.maxMessageChars) return "";
  return `kai1:${createHash("sha256")
    .update(JSON.stringify({
      v: 1,
      surface,
      role,
      screen: String(screen || ""),
      message: normalized,
      system: systemInstruction,
      tools: declarations.map((declaration) => declaration?.name || "").sort(),
    }))
    .digest("hex")}`;
}

/**
 * Run one assistant request.
 *
 * input: {
 *   message, history?, selection?: [uuid], facts?,
 *   pending?: { modelTurns: [content], signature },
 *   toolResults?: [[{ id, name, result }], ...]   // one array per pending turn
 * }
 */
export async function runAssistantChat({ user, surface, body, cache = null, beforeGenerate = null }) {
  const input = body.input && typeof body.input === "object" ? body.input : {};
  const message = cleanText(input.message, LIMITS.maxMessageChars);
  if (!message) {
    throw aiError(AI_ERROR_CODES.invalidRequest, { message: "Type a message for KAI.", details: "empty-message" });
  }

  const role = optionalChoice(body.context?.role, ROLES, "");
  // What the open screen offers ("form", "message"); unknown values are dropped.
  const capabilities = (Array.isArray(body.context?.capabilities) ? body.context.capabilities : [])
    .map((value) => String(value || "").trim().toLowerCase())
    .filter((value, index, list) => SCREEN_CAPABILITIES.includes(value) && list.indexOf(value) === index);
  const screen = cleanLine(body.context?.screen, 80);
  const facts = cleanFacts(input.facts);
  const selection = (Array.isArray(input.selection) ? input.selection : [])
    .map((id) => String(id || "").trim())
    .filter((id) => /^[0-9a-f-]{36}$/i.test(id))
    .slice(0, 3);

  // The open form's own declaration (e.g. the business registration and its
  // business kind) decides which fields the model may fill.
  const formMeta = capabilities.includes("form") ? cleanFormMeta(input.formMeta) : null;

  const pending = input.pending && typeof input.pending === "object" ? input.pending : null;
  const modelTurns = pending ? (Array.isArray(pending.modelTurns) ? pending.modelTurns : []).map(sanitizeModelTurn) : [];
  const toolResults = Array.isArray(input.toolResults) ? input.toolResults : [];

  if (pending) {
    verifyTurns({ signature: pending.signature, userId: user.id, message, surface, modelTurns });
    if (!modelTurns.length || modelTurns.length > MAX_TOOL_ROUNDS || toolResults.length !== modelTurns.length) {
      throw aiError(AI_ERROR_CODES.invalidRequest, { details: "tool-round-mismatch" });
    }
  }

  const { turns: history, summary } = trimHistory(input.history);
  const guidance = registrationGuidance(formMeta);
  const contents = [...historyContents(history), userTurn({ message, screen, facts, selection, summary, guidance })];
  modelTurns.forEach((turn, index) => {
    contents.push(turn);
    contents.push(functionResponseTurn(turn, toolResults[index], surface, role, capabilities));
  });

  const declarations = functionDeclarationsFor(surface, role, capabilities);
  const forceText = modelTurns.length >= MAX_TOOL_ROUNDS;
  const systemInstruction = systemInstructionFor(surface, role);

  // A stand-alone first question that someone already asked in this section:
  // reuse that answer (or that tool choice) instead of paying for it again.
  const cacheKey = cache
    ? firstTurnCacheKey({ surface, role, capabilities, screen, message, input, systemInstruction, declarations })
    : "";
  if (cacheKey) {
    const cached = await cache.read(cacheKey).catch(() => null);
    const reused = cached ? reuseFirstTurn(cached, { user, message, surface, role, capabilities, formMeta }) : null;
    if (reused) return { generation: null, payload: reused, cached: true };
  }

  if (beforeGenerate) await beforeGenerate();

  const generation = await generateAssistantTurn({
    tierId: "fast",
    systemInstruction,
    contents,
    tools: declarations.length ? [{ functionDeclarations: declarations }] : undefined,
    forceText: forceText || !declarations.length,
    maxOutputTokens: LIMITS.assistantMaxOutputTokens,
    temperature: 0.3,
    // The rules + tool declarations are the long, fixed part worth caching.
    cachePrefix: true,
  });

  if (generation.functionCalls.length && !forceText) {
    const nextTurns = [...modelTurns, generation.content];
    const calls = generation.functionCalls
      .slice(0, MAX_TOOL_CALLS_PER_ROUND)
      .map((call) => enforceRegistrationPolicy(validateToolCall(call, surface, role, capabilities), formMeta));

    if (cacheKey && !modelTurns.length) {
      await cache.write(cacheKey, { kind: "tool_calls", modelTurns: nextTurns }, { task: "assistant.chat", model: generation.model, ttlSeconds: ASSISTANT_CACHE.ttlSeconds }).catch(() => {});
    }

    return {
      generation,
      payload: {
        kind: "tool_calls",
        calls,
        pending: { modelTurns: nextTurns, signature: signTurns({ userId: user.id, message, surface, modelTurns: nextTurns }) },
      },
    };
  }

  const text = String(generation.text || "").trim();
  if (!text) throw aiError(AI_ERROR_CODES.emptyResponse, { details: "assistant-empty" });

  if (cacheKey) {
    await cache.write(cacheKey, { kind: "assistant", text }, { task: "assistant.chat", model: generation.model, ttlSeconds: ASSISTANT_CACHE.ttlSeconds }).catch(() => {});
  }

  return { generation, payload: { kind: "assistant", text } };
}

// Turn a cached first turn back into this person's answer. Tool calls are
// validated again and signed for this person, so a cached turn is never
// trusted more than a fresh one.
function reuseFirstTurn(cached, { user, message, surface, role, capabilities, formMeta }) {
  try {
    if (cached?.kind === "assistant" && typeof cached.text === "string" && cached.text.trim()) {
      return { kind: "assistant", text: cached.text };
    }
    if (cached?.kind === "tool_calls" && Array.isArray(cached.modelTurns) && cached.modelTurns.length === 1) {
      const modelTurns = cached.modelTurns.map(sanitizeModelTurn);
      const functionCalls = (modelTurns[0].parts || [])
        .map((part) => part?.functionCall)
        .filter(Boolean)
        .slice(0, MAX_TOOL_CALLS_PER_ROUND);
      if (!functionCalls.length) return null;
      const calls = functionCalls.map((call) => enforceRegistrationPolicy(validateToolCall(call, surface, role, capabilities), formMeta));
      return {
        kind: "tool_calls",
        calls,
        pending: { modelTurns, signature: signTurns({ userId: user.id, message, surface, modelTurns }) },
      };
    }
  } catch {
    // A stale or unreadable entry is simply a miss.
  }
  return null;
}
