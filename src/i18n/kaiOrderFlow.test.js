import assert from "node:assert/strict";
import test from "node:test";

import { KAI_ORDER_FLOW_COPY } from "./kaiOrderFlow.js";

const placeholders = (text) => (text.match(/\{[A-Za-z0-9_]+\}/g) || []).sort();

test("KAI guided order has complete copy in every selectable language", () => {
  const english = KAI_ORDER_FLOW_COPY.en;
  for (const locale of ["fr", "ar", "es", "zh", "hi", "bn", "pt", "id", "ur", "ru", "de", "ja", "mr", "vi"]) {
    const copy = KAI_ORDER_FLOW_COPY[locale];
    assert.ok(copy, `missing KAI order copy for ${locale}`);
    assert.deepEqual(Object.keys(copy), Object.keys(english), `${locale} order keys`);
    for (const [key, source] of Object.entries(english)) {
      assert.ok(copy[key].trim(), `${locale}.${key} is empty`);
      assert.deepEqual(placeholders(copy[key]), placeholders(source), `${locale}.${key} placeholders`);
    }
  }
});
