// Live routing by distance: what the button, the cards and the trip checks
// need to know, worked out from live_route_status (migration 20270117093700).

export const LIVE_PACK_METERS = [100_000, 200_000, 400_000];

const number = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);

/** The server's answer as the app uses it; `available: false` hides it all. */
export function normalizeLiveStatus(row) {
  if (!row || row.available !== true) return { available: false };
  return {
    available: true,
    buying: row.buying === true,
    turnedOn: row.on === true,
    metersLeft: Math.max(0, number(row.meters_left)),
    freeMeters: Math.max(0, number(row.free_meters)),
    metersPerCredit: Math.max(1, number(row.meters_per_credit) || 20_000),
    credits: Math.max(0, number(row.credits)),
  };
}

export function livePacks(status) {
  const perCredit = status?.metersPerCredit || 20_000;
  return LIVE_PACK_METERS
    .filter((meters) => meters % perCredit === 0)
    .map((meters) => ({ meters, credits: meters / perCredit }));
}

/** The smallest pack that covers the trip with what is left; else the largest. */
export function suggestedPack(status, tripMeters = 0) {
  const packs = livePacks(status);
  const missing = Math.max(0, number(tripMeters) - (status?.metersLeft || 0));
  return packs.find((pack) => pack.meters >= missing) || packs[packs.length - 1] || null;
}

/** Will the distance run out before this trip ends? */
export function tripNeedsMore(status, tripMeters) {
  return Boolean(status?.available) && number(tripMeters) > (status.metersLeft || 0);
}

// Movement on one live route: a running total, sent now and then. The server
// takes only what is new since last time, so a lost or repeated message never
// counts a stretch twice.
export const PROGRESS_EVERY_M = 500;
export const PROGRESS_EVERY_MS = 60_000;

export function shouldSendProgress({ meters, sentMeters, sentAt, now }) {
  const unsent = meters - sentMeters;
  return unsent >= PROGRESS_EVERY_M || (unsent >= 20 && now - sentAt >= PROGRESS_EVERY_MS);
}

// Counts new ground on the drawn route, from how much of it is left: GPS that
// jumps back and forth never counts the same stretch twice, and a route that
// was replaced starts from where the person is on the new one.
export function createRouteMeter() {
  let route = null;
  let least = 0;
  let at = 0;
  return function newGround(nextRoute, remainingMeters, now) {
    if (!nextRoute || !Number.isFinite(remainingMeters)) return 0;
    const elapsedMs = Math.max(0, now - at);
    at = now;
    if (nextRoute !== route) {
      route = nextRoute;
      least = remainingMeters;
      return 0;
    }
    const gained = least - remainingMeters;
    if (!(gained > 0)) return 0;
    least = remainingMeters;
    // A jump after losing GPS is not distance driven with live updates.
    return Math.min(gained, elapsedMs * 0.07);
  };
}
