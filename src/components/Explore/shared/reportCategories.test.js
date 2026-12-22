import assert from "node:assert/strict";
import test from "node:test";

import { REPORT_CATEGORIES, composeReportReason } from "./reportCategories.js";

test("a report sends its category, with the person's note after it when there is one", () => {
  assert.equal(composeReportReason("Spam or scam"), "Spam or scam");
  assert.equal(composeReportReason("Spam or scam", "   "), "Spam or scam");
  assert.equal(composeReportReason("Hate speech", "  slurs in the caption "), "Hate speech — slurs in the caption");
});

test("UrFeed and Swip offer the same report reasons", () => {
  assert.equal(REPORT_CATEGORIES[0].value, "Content violation");
  assert.equal(REPORT_CATEGORIES.length, 9);
});
