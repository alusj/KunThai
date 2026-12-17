import assert from "node:assert/strict";
import test from "node:test";

import { namesShareWord, platesMatch, reviewDocumentReading } from "./documentReview.js";

const TODAY = new Date("2026-12-14T10:00:00");
const reading = (patch = {}) => ({
  looksLike: "a driving licence",
  matchesRequest: "yes",
  readable: "clear",
  documentKind: "driving_licence",
  holderName: "",
  businessName: "",
  plateNumber: "",
  expiryDate: "",
  problems: [],
  ...patch,
});
const keys = (items) => items.map((item) => item.key);

test("a clear licence in the person's name passes and says what was read", () => {
  const review = reviewDocumentReading(reading({ holderName: "KAMARA Ibrahim S.", expiryDate: "2028-03-12" }), {
    compare: { name: { label: "Operator name", value: "Ibrahim Kamara" } },
    today: TODAY,
  });
  assert.deepEqual(review.problems, []);
  assert.deepEqual(keys(review.details), ["readName", "readValidUntil"]);
  assert.equal(review.unsure, false);
});

test("the wrong file, an expired one and another person's name are problems", () => {
  const review = reviewDocumentReading(reading({ matchesRequest: "no", looksLike: "a receipt" }), { today: TODAY });
  assert.deepEqual(review.problems, [{ key: "problemNotMatching", vars: { what: "a receipt" } }]);

  const expired = reviewDocumentReading(reading({ expiryDate: "2026-12-13" }), { today: TODAY });
  assert.deepEqual(expired.problems, [{ key: "problemExpired", vars: { date: "2026-12-13" } }]);
  const soon = reviewDocumentReading(reading({ expiryDate: "2027-01-05" }), { today: TODAY });
  assert.deepEqual(keys(soon.details), ["readExpiresSoon"]);
  const today = reviewDocumentReading(reading({ expiryDate: "2026-12-14" }), { today: TODAY });
  assert.deepEqual(today.problems, [], "valid on its last day");

  const other = reviewDocumentReading(reading({ holderName: "Mohamed Sesay" }), {
    compare: { name: { label: "Operator name", value: "Ibrahim Kamara" } },
    today: TODAY,
  });
  assert.deepEqual(other.problems, [{ key: "problemNameDiffers", vars: { read: "Mohamed Sesay", label: "Operator name", typed: "Ibrahim Kamara" } }]);
});

test("a vehicle's papers may be in the owner's name, but the plate must match", () => {
  const registration = reading({ documentKind: "vehicle_registration", holderName: "Mohamed Sesay", plateNumber: "AKL-128" });
  const review = reviewDocumentReading(registration, {
    compare: { name: { label: "Operator name", value: "Ibrahim Kamara" }, plate: { label: "Plate number", value: "AKL 123" } },
    today: TODAY,
  });
  assert.deepEqual(keys(review.problems), ["problemPlateDiffers"]);
  assert.deepEqual(keys(review.details), ["readName"]);
  const same = reviewDocumentReading({ ...registration, plateNumber: "akl 123" }, { compare: { plate: { label: "Plate", value: "AKL123" } }, today: TODAY });
  assert.deepEqual(same.problems, []);
});

test("business papers compare the business name without Ltd, Company and the like", () => {
  const doc = reading({ documentKind: "business_registration", businessName: "KAMARA TRANSPORT COMPANY LIMITED" });
  const ok = reviewDocumentReading(doc, { compare: { business: { label: "Company name", value: "Kamara Transport Ltd" } }, today: TODAY });
  assert.deepEqual(ok.problems, []);
  const wrong = reviewDocumentReading(doc, { compare: { business: { label: "Company name", value: "Sesay Logistics Ltd" } }, today: TODAY });
  assert.deepEqual(keys(wrong.problems), ["problemNameDiffers"]);
});

test("hard-to-read files: reasons are given; minor glare on a clear file is not nagged", () => {
  const hard = reviewDocumentReading(reading({ readable: "hard", problems: ["blurry", "glare"] }), { today: TODAY });
  assert.deepEqual(hard.problems, [{ key: "problemHardToRead", vars: { reasons: [{ key: "reasonBlurry" }, { key: "reasonGlare" }] } }]);
  const unreadable = reviewDocumentReading(reading({ readable: "unreadable" }), { today: TODAY });
  assert.deepEqual(keys(unreadable.problems), ["problemUnreadable"]);
  const glare = reviewDocumentReading(reading({ problems: ["glare"] }), { today: TODAY });
  assert.deepEqual(glare.problems, []);
  const cut = reviewDocumentReading(reading({ problems: ["cut_off"] }), { today: TODAY });
  assert.deepEqual(keys(cut.problems), ["problemHardToRead"]);
});

test("an unsure reading is flagged softly, never as a problem", () => {
  const review = reviewDocumentReading(reading({ matchesRequest: "unsure" }), { today: TODAY });
  assert.deepEqual(review.problems, []);
  assert.equal(review.unsure, true);
});

test("names in different scripts are not compared; plates ignore spacing and O/0", () => {
  assert.equal(namesShareWord("محمد كمارا", "Mohamed Kamara"), true);
  assert.equal(namesShareWord("José Pérez", "Jose Perez"), true);
  assert.equal(namesShareWord("Fatmata Bangura", "Ibrahim Kamara"), false);
  assert.equal(platesMatch("AKO 123", "AK0-123"), true);
  assert.equal(platesMatch("AKL 123", "BKL 999"), false);
});
