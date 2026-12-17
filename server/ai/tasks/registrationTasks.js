// KAI — registration tasks.
//
// "registration.document_check": KAI reads one document or photo the person
// picked while KAI fills a registration with them (UrMall business, UrRide
// driver or company), before it goes on the form. The model only reports
// what the file shows and what it can read on it; the app compares that with
// the form (names, plate, dates) itself, so no form values are sent here.
//
// Never cached and never logged beyond the usual token counts: these are ID
// cards and licences.

import { AI_ERROR_CODES, aiError } from "../aiErrors.js";
import { cleanDocumentDataUrl, cleanLanguage, cleanLine, optionalChoice } from "../aiInput.js";
import { joinPrompt } from "../taskHelpers.js";

export const DOCUMENT_KINDS = [
  "id_card",
  "passport",
  "driving_licence",
  "vehicle_registration",
  "insurance",
  "inspection_certificate",
  "business_registration",
  "tax_certificate",
  "permit",
  "vehicle_photo",
  "person_photo",
  "other",
];
export const DOCUMENT_PROBLEMS = ["blurry", "cut_off", "glare", "too_dark", "photo_of_screen"];
const MATCHES = ["yes", "no", "unsure"];
const READABLE = ["clear", "hard", "unreadable"];

const DOCUMENT_CHECK_SCHEMA = {
  type: "object",
  properties: {
    looksLike: { type: "string" },
    matchesRequest: { type: "string", enum: MATCHES },
    readable: { type: "string", enum: READABLE },
    documentKind: { type: "string", enum: DOCUMENT_KINDS },
    holderName: { type: "string" },
    businessName: { type: "string" },
    plateNumber: { type: "string" },
    expiryDate: { type: "string" },
    problems: { type: "array", items: { type: "string", enum: DOCUMENT_PROBLEMS } },
  },
  required: ["looksLike", "matchesRequest", "readable", "documentKind", "holderName", "businessName", "plateNumber", "expiryDate", "problems"],
};

function cleanDate(value) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return "";
  const date = new Date(`${text}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text ? "" : text;
}

export const REGISTRATION_TASKS = {
  "registration.document_check": {
    id: "registration.document_check",
    surfaces: ["urmall", "urride"],
    label: "Check a registration document",
    // Reading small print on an ID card needs the stronger model.
    tier: "standard",
    // ID cards and licences: never kept, not even per person.
    cacheable: false,
    output: "json",
    maxOutputTokens: 400,
    temperature: 0,
    schema: DOCUMENT_CHECK_SCHEMA,
    instruction: [
      "A person registering on KunThai picked a file for one slot of the form (for example 'Driver or rider license' or the 'Front view' photo of their vehicle). Look at the attached file and report what it is and what you can read on it.",
      "looksLike: a few words saying what the file shows, in the person's language (for example 'a driving licence', 'the back of a yellow tricycle', 'a receipt').",
      "matchesRequest: 'yes' if the file is what the slot asks for, 'no' if it is clearly something else (a vehicle photo of the wrong side counts as 'no'), 'unsure' if you cannot tell. A document that only exists in some countries under another name still counts as 'yes' when it serves the same purpose.",
      "readable: 'clear', 'hard' (readable with effort) or 'unreadable'. problems: only the ones you see: blurry, cut_off (part of it is outside the picture), glare, too_dark, photo_of_screen.",
      "Copy exactly what is printed, never guess: holderName (the person the document belongs to), businessName (the business or company it belongs to), plateNumber (vehicle plate), expiryDate (when it stops being valid, as YYYY-MM-DD). Use an empty string for anything not printed or not readable.",
      "Do not judge whether the document is genuine and do not repeat ID numbers.",
    ].join(" "),
    build(input) {
      const file = cleanDocumentDataUrl(input.file);
      if (!file) {
        throw aiError(AI_ERROR_CODES.invalidRequest, { message: "KAI could not open that file.", details: "bad-document" });
      }
      const slot = cleanLine(input.slot, 120);
      if (!slot) {
        throw aiError(AI_ERROR_CODES.invalidRequest, { details: "document-needs-slot" });
      }
      const kind = optionalChoice(input.kind, ["photo", "document"], "document");
      const language = cleanLanguage(input.language);
      return {
        prompt: joinPrompt([
          `Form slot: ${slot}`,
          kind === "photo" ? "The slot asks for a photo." : "The slot asks for a document (a photo of it or a PDF).",
          language ? `Write looksLike in this language: ${language}.` : "",
          "Return JSON only.",
        ]),
        media: [file],
        cacheKey: null,
      };
    },
    parse: (parsed) => ({
      kind: "document_check",
      looksLike: cleanLine(parsed?.looksLike, 80),
      matchesRequest: MATCHES.includes(parsed?.matchesRequest) ? parsed.matchesRequest : "unsure",
      readable: READABLE.includes(parsed?.readable) ? parsed.readable : "clear",
      documentKind: DOCUMENT_KINDS.includes(parsed?.documentKind) ? parsed.documentKind : "other",
      holderName: cleanLine(parsed?.holderName, 80),
      businessName: cleanLine(parsed?.businessName, 100),
      plateNumber: cleanLine(parsed?.plateNumber, 20),
      expiryDate: cleanDate(parsed?.expiryDate),
      problems: Array.isArray(parsed?.problems) ? [...new Set(parsed.problems.filter((item) => DOCUMENT_PROBLEMS.includes(item)))] : [],
    }),
  },
};
