import assert from "node:assert/strict";
import test from "node:test";

import { GROWTH_TIPS } from "./growthTips.js";

const LOCALES = ["en", "fr", "es", "zh", "ar", "pt", "hi", "bn", "id", "ur", "ru", "ja", "mr", "vi", "de"];

function keys(node, prefix = "") {
  return Object.entries(node).flatMap(([name, value]) => {
    const key = prefix ? `${prefix}.${name}` : name;
    return value && typeof value === "object" ? keys(value, key) : [key];
  });
}

function placeholders(text) {
  return [...String(text).matchAll(/\{([a-z]+)\}/gi)].map((match) => match[1]).sort();
}

function get(node, key) {
  return key.split(".").reduce((value, part) => value?.[part], node);
}

test("growth tips exist for all 15 locales with the English keys", () => {
  assert.deepEqual(Object.keys(GROWTH_TIPS).sort(), [...LOCALES].sort());
  const english = keys(GROWTH_TIPS.en).sort();
  for (const locale of LOCALES) assert.deepEqual(keys(GROWTH_TIPS[locale]).sort(), english, locale);
});

test("every translation keeps the English placeholders and is not empty", () => {
  for (const key of keys(GROWTH_TIPS.en)) {
    const expected = placeholders(get(GROWTH_TIPS.en, key));
    for (const locale of LOCALES) {
      const text = get(GROWTH_TIPS[locale], key);
      assert.ok(String(text).trim(), `${locale}:${key} empty`);
      assert.deepEqual(placeholders(text), expected, `${locale}:${key} placeholders`);
    }
  }
});

test("every reason the rules can produce has its text and button", async () => {
  const { sellerGrowthReasons, operatorGrowthReasons } = await import("../Backend/services/growth/growthReasons.js");
  const reasons = [
    ...sellerGrowthReasons({
      products: [{ id: "a", name: "A", price: 9, views: 50, photoCount: 0, descriptionLength: 0, stock: 0 }],
      priceContext: { a: { median: 1, count: 9 } }, unreadBuyerMessages: 1, readinessScore: 10, areaUsers: 1,
    }).reasons,
    ...operatorGrowthReasons({
      reach: { seen: 1, missed: 1 }, isActive: true, fare: { pricePerKm: 9, medianPerKm: 1, count: 9 },
      photoCount: 0, setupScore: 10, rating: 2, reviewCount: 5,
    }).reasons,
    ...operatorGrowthReasons({ company: { vehiclesWithoutOperator: 1, waitingRequests: 1 } }).reasons,
  ];
  for (const reason of reasons) {
    const key = reason.text.key.replace(/^growthTips\./, "");
    assert.ok(get(GROWTH_TIPS.en, key), `missing ${key}`);
    assert.ok(get(GROWTH_TIPS.en, `reasons.${reason.id}.title`), `missing title for ${reason.id}`);
    if (reason.action) assert.ok(GROWTH_TIPS.en.actions[reason.action.id], `missing button ${reason.action.id}`);
  }
});
