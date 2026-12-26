import { test } from "node:test";
import assert from "node:assert/strict";
import { listenForMarketplaceOpens } from "./marketplaceNavigation.js";
import { readSharedListing } from "../../Backend/services/marketplace/verticalListings.js";

test("UrMall takes cart, seller and sponsored requests independently of which grid is mounted", () => {
  const target = new EventTarget();
  const opened = [];
  const close = listenForMarketplaceOpens(target, value => opened.push(value), value => opened.push(value));
  function send(type, detail) {
    target.dispatchEvent(new CustomEvent("marketplace-open-" + type, { detail }));
    return detail.handled;
  }
  const product = { id:"product" };
  const seller = { id:"store" };
  const item = { id:"meal" };
  assert.ok(send("product", { product }));
  assert.ok(send("seller", { seller }));
  assert.ok(send("vertical", { type:"restaurant", item }));
  assert.ok(send("vertical", { type:"property", id:"id" }));
  assert.equal(send("product", {}), undefined);
  assert.deepEqual(opened, [{ product },{ seller },{type:"restaurant",item,id:undefined},{type:"property",item:undefined,id:"id"}]);
  close();
  assert.equal(send("product", {product}), undefined);
  assert.equal(opened.length,4);
});

test("a shared property is resolved by ID outside the first 30 results, retaining availability checks", async () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const listing = {id, published:true, availability_status:"available", expires_at:"2999-01-01"};
  const records = Array.from({length:50}, (_,i) => ({...listing, id:String(i)})).concat(listing);
  const client = { from(table) {
    assert.equal(table,"marketplace_property_listings");
    let rows = records;
    return {
      select() {return this;},
      eq(key,value) { rows = rows.filter(row=>row[key] === value); return this; },
      gt(key,value) { rows = rows.filter(row=>row[key] > value); return this; },
      maybeSingle() { return {data:rows.length === 1 ? rows[0] : null}; },
    };
  }};
  const open = () => readSharedListing(client, "property", id, "*");
  assert.equal(await open(), listing);
  listing.published = false;
  assert.equal(await open(), null);
  listing.published = true;
  listing.availability_status = "sold";
  assert.equal(await open(), null);
  listing.availability_status = "available";
  listing.expires_at = "2000-01-01";
  assert.equal(await open(), null);
  assert.equal(await readSharedListing(client, "property", "invalid", "*"), null);
});
