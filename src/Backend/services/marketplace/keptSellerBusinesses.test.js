import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { getBusinessPermissions } from "./businessPermissions.js";
import { SELLER_BUSINESSES_STORAGE_KEY, businessesToKeep, parseKeptBusinesses } from "./keptSellerBusinesses.js";

const full = {
  id: "b1",
  userId: "u1",
  businessKind: "vendor",
  role: "owner",
  adminResponsibilities: null,
  verificationStatus: "pending",
  identity: { businessKind: "vendor", businessName: "Alpha Store", logoUrl: "logo.jpg", categories: ["Phones"], description: "text" },
  location: { country: "Sierra Leone", countryIso: "SL", currency: "SLE", city: "Freetown", address: "1 Secret St", phone: "+23200000000", email: "a@b.c", coordinates: { latitude: 1, longitude: 2 } },
  operations: { vendorType: "wholesaler", serviceAreas: "Freetown" },
  trustPayout: { bankName: "Bank", accountNumber: "****1234", accountName: "Name", idDocumentName: "id.jpg" },
};
const admin = { ...full, id: "b2", role: "admin", adminResponsibilities: { addProducts: true, messageReplies: false, dashboardAccess: true, editBusiness: false, manageBilling: false } };

test("the phone keeps what the dashboard shows, nothing private", () => {
  const stored = JSON.stringify(businessesToKeep([full]));
  for (const secret of ["1 Secret St", "+23200000000", "a@b.c", "1234", "Bank", "id.jpg", "latitude", "u1"]) assert.ok(!stored.includes(secret), secret);
  const [kept] = parseKeptBusinesses(stored);
  assert.equal(kept.identity.businessName, "Alpha Store");
  assert.equal(kept.operations.serviceAreas, "Freetown");
  assert.equal(kept.location.currency, "SLE");
});

test("a kept business gives the same permissions as the live one", () => {
  const kept = parseKeptBusinesses(JSON.stringify(businessesToKeep([full, admin])));
  assert.deepEqual(getBusinessPermissions(kept[0]), getBusinessPermissions(full));
  assert.deepEqual(getBusinessPermissions(kept[1]), getBusinessPermissions(admin));
  assert.equal(getBusinessPermissions(kept[1]).isOwner, false);
});

test("an entry without a known role is never read as the owner's", () => {
  assert.equal(parseKeptBusinesses(JSON.stringify([{ id: "b1", identity: {} }])), null);
  assert.equal(parseKeptBusinesses(JSON.stringify([{ id: "b1", identity: {}, role: "boss" }])), null);
  assert.deepEqual(businessesToKeep([{ ...full, role: undefined }]), []);
});

test("nothing kept, or something unreadable, means waiting for the live list", () => {
  assert.equal(parseKeptBusinesses(null), null);
  assert.equal(parseKeptBusinesses("{oops"), null);
  assert.equal(parseKeptBusinesses("[]"), null);
});

test("the kept list leaves with the account and never opens a dashboard on another business", () => {
  const registry = readFileSync(new URL("../../hooks/sellerMemoryRegistry.js", import.meta.url), "utf8");
  assert.ok(registry.includes(`"${SELLER_BUSINESSES_STORAGE_KEY}"`));
  const dashboard = readFileSync(new URL("../../../components/Marketplace/MarketplaceHeader/Business/Business.jsx", import.meta.url), "utf8");
  assert.match(dashboard, /rememberedSellerBusinesses\(\)\?\.some\(\(business\) => business\.id === readCachedActiveRegisteredBusinessId\(\)\)/);
});
