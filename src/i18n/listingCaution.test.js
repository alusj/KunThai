import assert from "node:assert/strict";
import test from "node:test";

import { LISTING_CAUTION } from "./listingCaution.js";
import {
  LISTING_CAUTION_KINDS,
  listingCautionContent,
  normalizeListingCautionKind,
  serviceProfileNeedsCaution,
} from "../components/Marketplace/shared/listingCaution.js";

const LOCALES = ["en", "fr", "es", "zh", "ar", "pt", "hi", "bn", "id", "ur", "ru", "ja", "mr", "vi", "de"];

function flatten(node, prefix = "", result = {}) {
  for (const [key, value] of Object.entries(node)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object") flatten(value, path, result);
    else result[path] = value;
  }
  return result;
}

test("every locale carries every listing caution key", () => {
  assert.deepEqual(Object.keys(LISTING_CAUTION).sort(), [...LOCALES].sort());
  const english = flatten(LISTING_CAUTION.en);
  assert.equal(Object.keys(english).length, 22);
  for (const locale of LOCALES) {
    const entries = flatten(LISTING_CAUTION[locale]);
    assert.deepEqual(Object.keys(entries).sort(), Object.keys(english).sort(), locale);
    for (const key of Object.keys(english)) {
      assert.equal(typeof entries[key], "string", `${locale}.${key}`);
      assert.ok(entries[key].trim(), `${locale}.${key} is empty`);
    }
  }
});

test("translations are translated, not copied from English", () => {
  const english = flatten(LISTING_CAUTION.en);
  for (const locale of LOCALES.filter((code) => code !== "en")) {
    const entries = flatten(LISTING_CAUTION[locale]);
    const copied = Object.keys(english).filter((key) => entries[key] === english[key] && english[key].length > 12);
    assert.deepEqual(copied, [], `${locale} copies English`);
  }
});

test("every key the card can show exists in English", () => {
  const english = flatten(LISTING_CAUTION.en);
  const has = (key) => assert.ok(english[key.replace(/^listingCaution\./, "")], key);
  for (const kind of LISTING_CAUTION_KINDS) {
    const content = listingCautionContent(kind);
    [content.titleKey, content.introKey, content.confirmKey, ...content.ruleKeys, ...content.links.map((link) => link.labelKey)].forEach(has);
  }
});

test("each kind gets its own first rule and the shared rules", () => {
  for (const kind of LISTING_CAUTION_KINDS) {
    const { ruleKeys } = listingCautionContent(kind);
    assert.equal(ruleKeys[0], `listingCaution.rule.${kind}`);
    assert.deepEqual(ruleKeys.slice(1), ["listingCaution.rule.banned", "listingCaution.rule.agree", "listingCaution.rule.strike"]);
  }
});

test("listings link the UrMall policies; service profiles link verification instead of refunds", () => {
  const hrefs = (kind) => listingCautionContent(kind).links.map((link) => link.href);
  assert.deepEqual(hrefs("product"), ["/policy-center/urmall", "/policy-center/seller-standards", "/policy-center/refunds-disputes", "/terms"]);
  assert.deepEqual(hrefs("service"), ["/policy-center/urmall", "/policy-center/seller-standards", "/policy-center/verification", "/terms"]);
  assert.equal(listingCautionContent("service").confirmKey, "listingCaution.send");
  assert.equal(listingCautionContent("item").confirmKey, "listingCaution.publish");
});

test("unknown kinds fall back to a product", () => {
  assert.equal(normalizeListingCautionKind("rocket"), "product");
  assert.equal(listingCautionContent(undefined).kind, "product");
});

test("a service profile asks only when it is sent for the ID check", () => {
  assert.equal(serviceProfileNeedsCaution(true, ""), true);
  assert.equal(serviceProfileNeedsCaution(true, "draft"), true);
  assert.equal(serviceProfileNeedsCaution(true, "rejected"), true);
  assert.equal(serviceProfileNeedsCaution(true, "live"), false);
  assert.equal(serviceProfileNeedsCaution(true, "pending_review"), false);
  assert.equal(serviceProfileNeedsCaution(false, ""), false);
});
