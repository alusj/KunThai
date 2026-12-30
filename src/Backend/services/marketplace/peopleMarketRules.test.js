import assert from "node:assert/strict";
import test from "node:test";

import {
  PEOPLE_RULES,
  canAddListing,
  countListingsNeedingAnswer,
  isEarlyProviderArea,
  listingStage,
  peopleErrorKey,
  serviceJobActions,
  serviceTradeCount,
  servicesTabVisible,
  validateListingDraft,
  validateServiceDraft,
  visibleServiceCategories,
} from "./peopleMarketRules.js";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-08T12:00:00Z");

test("listing stages follow the 15 day / 3 day / 30 day rule", () => {
  assert.deepEqual(listingStage({ status: "active", expires_at: new Date(NOW + 4.5 * DAY).toISOString() }, NOW), { list: "active", needsAnswer: false, daysLeft: 5 });
  assert.deepEqual(listingStage({ status: "awaiting_reply", check_sent_at: new Date(NOW - DAY).toISOString() }, NOW), { list: "awaiting", needsAnswer: true, daysLeft: 2 });
  assert.equal(listingStage({ status: "awaiting_reply", check_sent_at: new Date(NOW - 5 * DAY).toISOString() }, NOW).daysLeft, 0);
  assert.equal(listingStage({ status: "expired", purge_after: new Date(NOW + 30 * DAY).toISOString() }, NOW).daysLeft, 30);
  assert.equal(listingStage({ status: "sold" }, NOW).list, "sold");
  assert.equal(listingStage({ status: "removed" }, NOW).list, "removed");
});

test("ten live listings at most; only active and awaiting count", () => {
  const live = Array.from({ length: PEOPLE_RULES.maxActive - 1 }, () => ({ status: "active" }));
  assert.equal(canAddListing([...live, { status: "expired" }, { status: "sold" }]), true);
  assert.equal(canAddListing([...live, { status: "awaiting_reply" }]), false);
  assert.equal(countListingsNeedingAnswer([{ status: "awaiting_reply" }, { status: "active" }, { status: "awaiting_reply" }]), 2);
});

test("a listing draft needs a title, a price, a photo, a category and a condition", () => {
  const good = { title: "Fridge", price: "1200", photos: [1], category: "home", condition: "used" };
  assert.deepEqual(validateListingDraft(good), []);
  assert.deepEqual(validateListingDraft({ ...good, title: "ab" }), ["title"]);
  assert.deepEqual(validateListingDraft({ ...good, price: "" }), ["price"]);
  assert.deepEqual(validateListingDraft({ ...good, price: "0" }), []);
  assert.deepEqual(validateListingDraft({ ...good, photos: [] }), ["photos"]);
  assert.deepEqual(validateListingDraft({ ...good, photos: [1, 2, 3, 4, 5, 6, 7] }), ["photosMany"]);
  assert.deepEqual(validateListingDraft({ ...good, category: "cars" }), ["category"]);
});

test("database refusals map to translation keys", () => {
  assert.equal(peopleErrorKey({ message: "KT_PEOPLE_LISTING_LIMIT" }), "limit");
  assert.equal(peopleErrorKey({ message: "x", details: "KT_SERVICE_ID_REQUIRED" }), "idRequired");
  assert.equal(peopleErrorKey({ code: "23505", message: "duplicate key value violates unique constraint \"service_job_requests_one_open_idx\"" }), "jobOpen");
  assert.equal(peopleErrorKey({ message: "KT_PEOPLE_ACCOUNT_BLOCKED" }), "blocked");
  assert.equal(peopleErrorKey({ message: "KT_ADMIN_ONLY" }), "adminOnly");
  assert.equal(peopleErrorKey({ message: "something else" }), "");
});

test("the Services tab appears at 15 providers in 3 categories and hides only below 10", () => {
  const summary = (providers, categories) => ({ providers, categories });
  assert.equal(servicesTabVisible(summary(15, { a: 10, b: 3, c: 2 })), true);
  assert.equal(servicesTabVisible(summary(15, { a: 10, b: 5 })), false, "needs 3 categories");
  assert.equal(servicesTabVisible(summary(14, { a: 10, b: 3, c: 1 })), false);
  assert.equal(servicesTabVisible(summary(12, { a: 12 }), { seenBefore: true }), true, "stays once seen");
  assert.equal(servicesTabVisible(summary(9, { a: 9 }), { seenBefore: true }), false);
  assert.equal(servicesTabVisible({ providers: 4, categories: { a: 4 }, settings: { show_at_providers: 3, show_at_categories: 1 } }), true, "per-country numbers win");
});

test("only categories with providers are listed, busiest first", () => {
  const summary = { providers: 6, categories: { plumbing: 1, carpentry: 3, electrical: 1, tutoring: 0 } };
  assert.deepEqual(visibleServiceCategories(summary, ["carpentry", "plumbing", "electrical", "tutoring"]), ["carpentry", "plumbing", "electrical"]);
  assert.equal(isEarlyProviderArea(summary), true);
  assert.equal(isEarlyProviderArea({ providers: 20 }), false);
});

test("a service draft needs trades, a price rule, an area and days", () => {
  const good = { categories: ["plumbing"], pricingType: "quote", latitude: 8.48, longitude: -13.23, radiusKm: 15, availableDays: ["mon"] };
  assert.deepEqual(validateServiceDraft(good), []);
  assert.deepEqual(validateServiceDraft({ ...good, pricingType: "hourly", rate: "" }), ["rate"]);
  assert.deepEqual(validateServiceDraft({ ...good, categories: ["a", "b", "c", "d"] }), []);
  assert.deepEqual(validateServiceDraft({ ...good, categories: ["a", "b", "c", "d", "e"] }), ["categoriesMany"]);
  assert.deepEqual(validateServiceDraft({ ...good, categories: ["plumbing", "other_skill"] }), ["otherSkills"]);
  assert.deepEqual(validateServiceDraft({ ...good, categories: ["plumbing", "other_skill"], otherSkills: "Catering" }), []);
  assert.deepEqual(validateServiceDraft({ ...good, categories: ["other_skill"], otherSkills: "Catering, Lighting, Decoration, Ushering" }), []);
  assert.deepEqual(validateServiceDraft({ ...good, categories: ["other_skill"], otherSkills: "Catering, Lighting, Decoration, Ushering, Drumming" }), ["categoriesMany"]);
  assert.deepEqual(validateServiceDraft({ ...good, categories: ["plumbing", "painting", "other_skill"], otherSkills: "Catering, Lighting, Decoration" }), ["categoriesMany"]);
  assert.deepEqual(validateServiceDraft({ ...good, latitude: null }), ["area"]);
  assert.deepEqual(validateServiceDraft({ ...good, availableDays: [] }), ["days"]);
});

test("every typed skill is one of the 4, like a tapped trade", () => {
  assert.equal(serviceTradeCount([], ""), 0);
  assert.equal(serviceTradeCount(["plumbing", "painting"], "Catering, Lighting"), 2, "typed skills count only while Other is chosen");
  assert.equal(serviceTradeCount(["other_skill"], ""), 1, "Other holds a place for the first skill");
  assert.equal(serviceTradeCount(["other_skill"], "Event decoration"), 1, "two words added together are one skill");
  assert.equal(serviceTradeCount(["plumbing", "other_skill"], "Catering, Lighting, catering"), 3);
  assert.equal(serviceTradeCount(["other_skill"], "a, b, c, d, e, f, g, h, i, j"), 10);
});

test("job actions depend on who you are and where the job is", () => {
  const job = { provider_id: "p", customer_id: "c" };
  assert.deepEqual(serviceJobActions({ ...job, status: "requested" }, "p"), ["quote", "decline"]);
  assert.deepEqual(serviceJobActions({ ...job, status: "requested" }, "c"), ["cancel"]);
  assert.deepEqual(serviceJobActions({ ...job, status: "quoted" }, "c"), ["confirm", "cancel"]);
  assert.deepEqual(serviceJobActions({ ...job, status: "confirmed" }, "p"), ["done"]);
  assert.deepEqual(serviceJobActions({ ...job, status: "confirmed" }, "c"), ["cancel", "done"]);
  assert.deepEqual(serviceJobActions({ ...job, status: "done" }, "c"), ["review"]);
  assert.deepEqual(serviceJobActions({ ...job, status: "done", reviewed: true }, "c"), []);
  assert.deepEqual(serviceJobActions({ ...job, status: "requested" }, "x"), []);
});
