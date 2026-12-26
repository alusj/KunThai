import assert from "node:assert/strict";
import test from "node:test";
import { getSellerVertical, readLinkedBusiness, sellerNeedsLookup } from "./linkedSeller.js";

const id = "2d38f99e-1b29-471d-9253-3224bca4f890";

test("a seller QR or public code resolves the actual business before choosing a catalog", async () => {
  assert.equal(sellerNeedsLookup({ id }), true);
  assert.equal(sellerNeedsLookup({ id, name: "Cafe" }), true);
  assert.equal(sellerNeedsLookup({ id, businessKind: "restaurant" }), false);
  assert.equal(sellerNeedsLookup({ id, verticalType: "property" }), false);
  assert.equal(sellerNeedsLookup(null), false);
  for (const [kind, expected] of Object.entries({ restaurant: "restaurant", hotel: "hotel", property_agent: "property", retail: "retail" })) {
    const business = { id, business_kind: kind, country_iso: "US", latitude: 34, longitude: -118 };
    const client = {
      from(table) { assert.equal(table, "marketplace_businesses"); return this; },
      select(fields) {
        for (const key of Object.keys(business)) assert.ok(fields.includes(key));
        assert.ok(!fields.includes("*"));
        return this;
      },
      eq(key, value) { assert.equal(key, "id"); assert.equal(value, id); return this; },
      maybeSingle() { return { data: business }; },
    };
    const resolved = await readLinkedBusiness(client, id);
    assert.equal(getSellerVertical(resolved), expected);
    assert.equal(sellerNeedsLookup(resolved), false);
  }
});

test("missing or invalid businesses cannot open an unrelated catalog", async () => {
  assert.equal(await readLinkedBusiness(null, "bad-id"), null);
  const client = {
    from() { return this; }, select() { return this; }, eq() { return this; },
    maybeSingle() { return { data: null }; },
  };
  assert.equal(await readLinkedBusiness(client, id), null);
});
