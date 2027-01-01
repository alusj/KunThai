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

1. Get Mapbox's written answer on licensing. Product Terms (July 21, 2026)
   1.2.2 requires an additional licence for apps "primarily intended for use
   within vehicles", for development as well as production. Also confirm that
   showing routes on a MapTiler/MapLibre map, a refresh every 3 minutes, and
   the text attribution used here (the terms also name the Mapbox logo) are
   acceptable.
2. Add Mapbox to the privacy policy: route start and end points are sent to it.
3. Add `MAPBOX_ACCESS_TOKEN` in Vercel (Production, Sensitive) and redeploy.
