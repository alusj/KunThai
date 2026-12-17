import assert from "node:assert/strict";
import test from "node:test";

import { AI_ERROR_CODES } from "../aiErrors.js";
import { getTask, taskAllowsSurface } from "../aiTasks.js";
import { resultHasContent } from "../taskHelpers.js";

const PNG_1PX =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF").toString("base64");

test("a registration document is read from a photo or a PDF, never cached", () => {
  const task = getTask("registration.document_check");
  assert.equal(taskAllowsSurface(task, "urride"), true);
  assert.equal(taskAllowsSurface(task, "urmall"), true);
  assert.equal(taskAllowsSurface(task, "explore"), false);
  assert.equal(task.cacheable, false);

  const photo = task.build({ file: `data:image/png;base64,${PNG_1PX}`, slot: "Front view", kind: "photo", language: "fr" });
  assert.equal(photo.media[0].mimeType, "image/png");
  assert.equal(photo.cacheKey, null);
  assert.match(photo.prompt, /Form slot: Front view/);
  assert.match(photo.prompt, /asks for a photo/);
  assert.match(photo.prompt, /language: fr/);

  const pdf = task.build({ file: `data:application/pdf;base64,${PDF}`, slot: "Driver or rider license" });
  assert.equal(pdf.media[0].mimeType, "application/pdf");
  assert.match(pdf.prompt, /asks for a document/);
});

test("a document check refuses files that are not what they claim, and needs the slot", () => {
  const task = getTask("registration.document_check");
  const refused = (input) => assert.throws(() => task.build(input), (error) => error.code === AI_ERROR_CODES.invalidRequest);
  refused({ slot: "ID" });
  refused({ file: `data:image/png;base64,${PNG_1PX}` });
  refused({ file: `data:application/pdf;base64,${Buffer.from("not a pdf").toString("base64")}`, slot: "ID" });
  refused({ file: `data:text/plain;base64,${Buffer.from("hello").toString("base64")}`, slot: "ID" });
  const huge = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(500_000)]).toString("base64");
  assert.throws(() => task.build({ file: `data:application/pdf;base64,${huge}`, slot: "ID" }), (error) => error.code === AI_ERROR_CODES.payloadTooLarge);
});

test("what KAI read is cleaned: known values only, real dates only", () => {
  const task = getTask("registration.document_check");
  const result = task.parse({
    looksLike: "a driving licence",
    matchesRequest: "yes",
    readable: "clear",
    documentKind: "driving_licence",
    holderName: "  KAMARA   Ibrahim ",
    businessName: "",
    plateNumber: "",
    expiryDate: "2027-02-30",
    problems: ["glare", "glare", "forged"],
  });
  assert.equal(result.kind, "document_check");
  assert.equal(result.holderName, "KAMARA Ibrahim");
  assert.equal(result.expiryDate, "", "an impossible date is dropped");
  assert.deepEqual(result.problems, ["glare"]);
  const unknown = task.parse({ matchesRequest: "maybe", readable: "??", documentKind: "spaceship", expiryDate: "2027-03-12" });
  assert.equal(unknown.matchesRequest, "unsure");
  assert.equal(unknown.documentKind, "other");
  assert.equal(unknown.expiryDate, "2027-03-12");
  assert.ok(resultHasContent(unknown), "an answer with nothing read is still an answer");
});

test("a booking reply with no place in it is still an answer", () => {
  const task = getTask("urride.place_from_text");
  assert.ok(resultHasContent(task.parse({ found: false, place: "" })));
  assert.ok(resultHasContent(task.parse({ found: true, place: "Upgun" })));
});
