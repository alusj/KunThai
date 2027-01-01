# Live route updates in Area View (Mapbox)

Status: built, **off** until `MAPBOX_ACCESS_TOKEN` is set in Vercel. Without it
Area View routes exactly as before.

## What it does

- Area View routes ask `/api/route-directions` with `live: true`. The server
  asks Mapbox (`mapbox/driving-traffic`), then OpenRouteService, then OSRM.
- While someone is driving on the route, it is checked again every 3 minutes
  with the traffic at that moment (`area/liveRouteUpdates.js`). The line moves
  to another road only if that saves at least 1 minute and 8%, or if the drawn
  road is no longer among Mapbox's best two.
- A road offered by "Find another route" is never taken away by a re-check
  while its card is open or the search is running; only the times are updated.
- A road saved on the phone shows at once until the server has said live routes
  are on; after that a slow answer is waited for 2.5 seconds at most.
- Off the route, the existing background reroute now uses live traffic and the
  direction of travel.
- Slow stretches are painted amber or red. The arrival time uses live traffic;
  for someone walking it still uses their own pace.
- Fare estimates and the 1 km measuring tool stay on OpenRouteService.

## Worldwide

No country list in the code: every request works from coordinates. Mapbox
names about 200 countries and territories with live traffic. Elsewhere
(mainland China, for example) it gives ordinary driving routes; the app then
shows no traffic claim, uses the traveller's own pace for the time, and does
not spend refreshes. If Mapbox has no route, OpenRouteService and OSRM follow.

## Limits

- The token stays on the server.
- 150 Mapbox requests a day per person, 3,000 a day for all of KunThai
  (`MAPBOX_DAILY_REQUEST_LIMIT`). Past that, or if the count cannot be checked,
  OpenRouteService answers. The 3,000 is shared by the whole world, so raise it
  (and pay Mapbox per request) as KunThai grows.
- Mapbox routes are never cached or stored (Product Terms 2.10.1).

## Before turning it on

Checked against the Product Terms of December 31, 2026.

1. Licence: an account and a token need no licence, but 1.2.2 asks for an
   additional one (testing included) when an app is "related to vehicle usage",
   for example "primarily intended for use within vehicles". Ask Mapbox in
   writing whether KunThai counts.
2. Logo: 1.4.1 asks for the Mapbox logo as well as the text credit. Both are on
   the route card (`area/LiveRouteCredit.jsx`) whenever the route is Mapbox's.
   The files in `public/brand` are Mapbox's own and may not be restyled. The
   brand page also asks for an icon's width of empty space around the logo; the
   card gives less, so ask Mapbox whether this credit is enough.
3. Showing Mapbox routes on a MapLibre map is fine: Mapbox's own MapLibre guide
   does it.
4. Privacy policy (1.12) and the road-safety notice the Directions API needs:
   written 2027-01-01, policy version 2.2, in all 15 languages.
5. Add `MAPBOX_ACCESS_TOKEN` in Vercel (Production, Sensitive) **last**: the next
   push to `main` then turns live routes on for everyone. An account without a
   payment card gets 10,000 Directions requests a month, so also set
   `MAPBOX_DAILY_REQUEST_LIMIT` to 300.
