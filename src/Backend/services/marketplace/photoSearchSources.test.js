import assert from "node:assert/strict";
import test from "node:test";

import {
  expandPhotoSearchTerms,
  explorePostAsPhotoCandidate,
  mergeListings,
  peopleListingAsPhotoCandidate,
  photoMatchListing,
  rankPhotoCandidates,
} from "./photoSearch.js";

const IPHONE_PHOTO = { name: "iPhone 13", objectType: "smartphone", category: "Phones", brand: "Apple", searchTerms: ["iPhone 13", "iPhone"] };

const LISTING = {
  id: "d1c4",
  title: "iPhone",
  description: "Clean, 128 GB",
  category: "phones",
  condition: "used",
  price: 650,
  currency: "SLE",
  imageUrl: "https://x/people/1.jpg",
  seller: { name: "Ama" },
};

const SALE_POST = {
  id: "p1",
  author_name: "Ama",
  body: "For sale on UrMall: iPhone",
  image_url: "",
  post_type: "post",
  media_meta: { urmallCard: { kind: "item", id: "d1c4", title: "iPhone", price: 650, currency: "SLE", imageUrl: "https://x/people/1.jpg" } },
};

const ADVERT = {
  id: "ad1",
  author_name: "Freetown Phones",
  body: "New iPhone 13 and Samsung phones in stock. Visit our shop on Siaka Stevens Street!",
  image_url: "https://x/explore/ad.jpg",
  post_type: "advert",
  hashtags: ["iphone", "phones"],
  media_meta: { advert: { title: "Phones in stock", address: "Siaka Stevens Street", currency: "SLE" } },
};

test("items people sell become photo listings that open their UrMall page", () => {
  const candidate = peopleListingAsPhotoCandidate(LISTING);
  assert.equal(candidate.id, "people:d1c4");
  assert.equal(candidate.name, "iPhone");
  assert.equal(candidate.peopleListing, LISTING);
  assert.equal(photoMatchListing(candidate).listingKind, "item a person sells");
  assert.equal(peopleListingAsPhotoCandidate(null), null);
});

test("a 'For sale on UrMall' post stands for its item and merges with it", () => {
  const fromPost = explorePostAsPhotoCandidate(SALE_POST);
  assert.equal(fromPost.id, "people:d1c4");
  assert.equal(fromPost.peopleListingId, "d1c4");
  assert.equal(fromPost.price, 650);
  const merged = mergeListings([peopleListingAsPhotoCandidate(LISTING)], [fromPost]);
  assert.equal(merged.length, 1);
  assert.ok(merged[0].peopleListing, "the full listing is kept");
});

test("adverts become listings that open the post in Explore", () => {
  const candidate = explorePostAsPhotoCandidate(ADVERT);
  assert.equal(candidate.id, "post:ad1");
  assert.equal(candidate.name, "Phones in stock");
  assert.deepEqual(candidate.explorePost, { postId: "ad1", type: "feed", author: "Freetown Phones" });
  assert.equal(photoMatchListing(candidate).listingKind, "business post in Explore");
  assert.match(candidate.description, /Siaka Stevens Street/);
});

test("an advert without a title is named by its first sentence", () => {
  const candidate = explorePostAsPhotoCandidate({ ...ADVERT, media_meta: { advert: {} } });
  assert.equal(candidate.name, "New iPhone 13 and Samsung phones in stock.");
});

test("ordinary posts, service cards and adverts without a picture are left out", () => {
  assert.equal(explorePostAsPhotoCandidate({ id: "x", body: "Good morning", image_url: "https://x/a.jpg", post_type: "post", media_meta: {} }), null);
  assert.equal(explorePostAsPhotoCandidate({ ...SALE_POST, media_meta: { urmallCard: { kind: "service", id: "u1", title: "Plumber" } } }), null);
  assert.equal(explorePostAsPhotoCandidate({ ...ADVERT, image_url: "" }), null);
});

test("a photographed iPhone finds the person's item and the business advert", () => {
  const candidates = mergeListings(
    [{ id: "shop1", name: "Rice cooker", category: "Appliances", price: 300 }],
    [peopleListingAsPhotoCandidate(LISTING)],
    [explorePostAsPhotoCandidate(SALE_POST), explorePostAsPhotoCandidate(ADVERT)],
  );
  const ranked = rankPhotoCandidates(candidates, expandPhotoSearchTerms(IPHONE_PHOTO));
  const ids = ranked.map((entry) => entry.product.id);
  assert.deepEqual(ids.sort(), ["people:d1c4", "post:ad1"]);
  assert.ok(ranked.every((entry) => entry.strong));
});
