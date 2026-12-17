# UrMall: selling without a business, and service providers — build plan

Date: 2026-12-08. Status: plan, nothing built yet.

## What we agreed

- People with no business can sell an item. It lives in **UrMall**; Explore only points to it.
- A personal listing runs **15 days**, then we ask "Still for sale?". No answer in 3 days → taken off UrMall with a "Tap to relist" message. Kept 30 more days in the seller's Expired list, then deleted with its photos.
- Anyone can **offer a service** (carpenter, technician, tutor, fitter…) with a **Service profile** on their personal account. No business, no payment. ID check required.
- The **Services tab** only appears where there are enough providers. Before that, providers show as a "Services near you" row in UrMall and in search.
- Entry points: UrMall's add button (Sell an item / Offer a service / Register a business) and a row on the person's profile. Explore gets a "Sell something" shortcut and share cards, nothing more.

## What the code tells us

- `marketplace_products.business_id` is `not null`, and products are wired to businesses everywhere: about 10 migrations of row rules, cart, orders, stock, promotions, payouts.
- UrMall buyer chat (`marketplace_customer_messages`) is also keyed to a business.
- Person-to-person chat already exists: `explore_conversations` / `explore_messages`.
- Per-country switches exist: `kunthai_country_feature_settings` (feature_key + `metadata` jsonb). Per-country document rules exist: `kunthai_document_requirements`.
- UrRide has a working operator document upload (`transport_operator_documents`, "documents once") and the admin Verification Queue.
- Push goes through `push_outbox`; timed jobs use `pg_cron` (e.g. `urride-plan-limits`).
- The Explore composer already has modes (`post`, `advert`) in `FeedComposer.jsx`.

**Decision:** personal listings get **their own table**, not a nullable `business_id` on products. Making products business-optional would touch every row rule and every order/cart/promotion path, and one missed check would let a personal listing reach checkout. A separate table keeps personal listings chat-only by design. Browse merges the two.

---

## Phase 1 — Personal listings ("From people")

### Database (one migration)

`marketplace_personal_listings`
- `id`, `seller_id` (auth user), `title`, `description`, `category`, `condition` (new / like_new / used), `price`, `currency`, `negotiable`
- `image_urls` (max 6, compressed like products), `location_label`, `lat`, `lng`, `country_iso`
- `status`: `active` → `awaiting_reply` → `expired` / `sold` / `removed` (admin)
- `published_at`, `expires_at` (published + 15 days), `check_sent_at`, `expired_at`, `sold_at`, `sold_on_kunthai` (yes/no/null), `purge_after`

Rules
- Only the seller writes their own rows; everyone reads `active` and `awaiting_reply` rows (still visible while we wait for the answer).
- Posting needs a verified phone (the one-phone-one-account work already gives us this).
- At most **10 active listings** per person, enforced in the database. Hitting it shows "Selling a lot? Register a business."
- A seller can't message or report their own listing (same as the existing no-self-order rule).

### The 15-day check (pg_cron, hourly: `urmall-personal-listing-expiry`)

1. `active` and `expires_at` passed → `awaiting_reply`, `check_sent_at = now`, push: "Is your {item} still for sale?". Tapping opens a sheet with **Sold** / **Still available**.
2. **Still available** → `active`, `expires_at = now + 15 days`. **Sold** → `sold`, optional "Did you sell it on KunThai?".
3. `awaiting_reply` for 3 days → `expired`, `purge_after = now + 30 days`, push: "We've taken down your {item} because we didn't hear back. Tap to relist."
4. Relist from the Expired list = one tap, back to `active` for 15 days.
5. `purge_after` passed → delete the row. Photos are deleted by a small server job, because SQL alone shouldn't remove storage files.

Native push action buttons (Sold / Still available on the notification itself) can come later. Tapping into the app is enough to start.

### Screens

- **UrMall add button → choice sheet:** Sell an item · Offer a service (Phase 2, hidden until then) · Register a business. It replaces the current `NotSeller` / `NoBusiness` dead ends for people without a business.
- **Sell an item form:** photos, title, price, negotiable, condition, category, area (taken from location, can be edited). One screen.
- **My listings** (from the choice sheet and the profile): Active / Awaiting reply / Sold / Expired, each with Relist, Mark sold, Edit, Delete.
- **Browse:**
  - Personal listings appear in the main grid with a **"Personal seller"** label.
  - New filter: **All / Businesses / People**.
  - Left out of Discounted and Top rated.
  - Included in search and photo search.
  - `browseCatalogCache` needs to merge both sources.
- **Listing detail:** photos, price, condition, the seller's name and photo with a link to their profile, the caution card, a **Message seller** button, and Report. No cart and no checkout.
- **Chat:** opens an Explore conversation with a listing card pinned at the top. These chats also appear in UrMall's Messages under a "People" section, so buyers don't have to hunt for them.

### Explore

- Composer gets a **Sell something** option. It opens the same UrMall form and doesn't create an Explore post by itself.
- After publishing: optional **"Share to Explore"**. This makes a post (`post_type = 'listing_share'`, `media_meta.listing_id`) showing a card that opens the listing. When the listing is sold or expired, the card shows "No longer available".

### Admin

- Reports on personal listings go into the existing report and case flow.
- Admins can remove a listing (`removed`, with a reason shown to the seller).
- A count of personal listings (active / sold / expired) goes on the Platform Pulse.

### Text

- All new text goes into all 15 languages: the choice sheet, form, labels, both push messages, the Expired list and the cap message.

---

## Phase 2 — Service profiles (providers can join; buyers see a row and search results)

### Database

`service_categories` (seeded, admin-editable)
- `key`, label key, icon, `requires_certificate` (electrical, gas…), `involves_children` (tutoring…)

`service_profiles` (one per person)
- `user_id`, `categories` (1–3), `bio`, `pricing_type` (hourly / fixed / quote), `rate`, `currency`, `languages`, `availability` (simple weekly days)
- `portfolio_urls` (max 8), `lat`, `lng`, `city_label`, `country_iso`, `service_radius_km`
- `business_id` (optional link to their registered business)
- `status`: `draft` → `pending_review` → `live` / `paused` / `rejected`
- `certified_categories`, `teaches_children`, `completed_jobs`, `rating_avg`, `rating_count`

`service_profile_documents`
- ID document (required), certificates (optional, per category).
- Follows the same pattern as `transport_operator_documents`. Per-country required documents come from `kunthai_document_requirements`, so countries can differ.

### Verification

- **Live only after the ID check passes** in the admin Verification Queue (a new "Service provider" case type).
- A certificate approved for a category gives a **Certified** label on that category.
- `teaches_children` can only be switched on after a certificate or teaching proof is approved.

### Screens

- **Offer a service** (from the add sheet or the profile row):
  1. Trade
  2. Area and radius
  3. How you charge
  4. Photos of work
  5. Availability
  6. ID upload
  
  Then "We're checking your ID". If their area is still small: "You're one of the first in {city}."
- **Profile row:** "Offer a service" before setup; afterwards their trade, rating and an Edit button.
- **Provider card and detail:** name, photo, trade, distance, rating, completed jobs, Certified label, starting price, portfolio, a **Request a quote** button (Phase 3), and Message.
- **Before the tab exists:** a **"Services near you"** horizontal row in the UrMall feed (when at least 1 live provider covers the buyer). Search ("electrician") returns provider cards.
- **Share to Explore:** "I'm now offering {trade} in {city}" card.

---

## Phase 3 — Job requests, reviews, and the Services tab

### Job requests

`service_job_requests`
- `customer_id`, `provider_id`, `category`, `description`, `photos`, `preferred_time`, `area_label`
- `status`: `requested` → `quoted` → `confirmed` → `done` / `cancelled` / `declined`
- `quote_amount`, `confirmed_at`, `completed_at`

Flow: the customer requests, the provider quotes in chat, the customer confirms, and either side marks the job done (the other side can dispute it).

`service_reviews`
- One per job: `job_id` unique, rating, text. **A review is allowed only on a `done` job**, enforced in the database.
- Updates `rating_avg`, `rating_count` and `completed_jobs` on the profile.

Safety: on a confirmed job, the customer can share the job details (provider, time, area) with a contact.

### When the Services tab appears

Settings live in `kunthai_country_feature_settings`, under feature_key `urmall_services`, so they can be changed per country without a release:

```json
{ "show_at_providers": 15, "show_at_categories": 3, "hide_below_providers": 10, "radius_km": 25 }
```

- Counted around the buyer: live providers whose service area covers them (one database function, `services_near(lat, lng)` → count, categories).
- Tab shows at **15 providers across 3+ categories**. Once someone has seen it, it stays until the count falls below **10**, so it doesn't flicker.
- Inside the tab, only categories with providers are listed.
- Below the threshold: just the "Services near you" row and search results (Phase 2).

---

## Later (not in this plan)

- Paying for services or items inside the app.
- Businesses with several workers offering services.
- Notification action buttons for "Still for sale?".

## Before we start

- **Supabase is restricted (402)** right now, so no migration can be applied until the plan is upgraded or the quota resets. Code and migration files can be written meanwhile.
- Migrations are applied one file at a time by hand. Check the version number isn't already used.
- Photos add storage. Keep the 6-photo / 8-photo caps and the same compression as products.

## Order of work

1. Phase 1 migration, then the sell form and My listings, then browse/search/filter, then chat, then the expiry job, then Explore shortcut and share card, then admin, then the 15 languages.
2. Phase 2 migration, then the Offer a service flow and documents, then the verification case, then the "near you" row and search.
3. Phase 3 job requests and reviews, then the `services_near` function and tab threshold.

Each phase can ship on its own.
