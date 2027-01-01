// May this live route request reach Mapbox? Every request costs money, so all
// of these must say yes, and anything that can't be checked counts as a no:
//   1. live routing is on, and the person turned it on and has distance left
//      (live_route_admit, migration 20270117093700);
//   2. the person's and KunThai's daily allowance (rateLimit.js).

import { hasLiveTraffic } from "../src/components/transport/area/liveRouteUpdates.js";
import { mapboxDailyLimit } from "./mapboxDirections.js";
import { checkRateLimits, getAdminClient } from "./rateLimit.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** { ok: true } or { ok: false, reason }: off | no_distance | wait | resting. */
export async function admitLiveRoute(userId, session, { client = getAdminClient() } = {}) {
  if (!process.env.MAPBOX_ACCESS_TOKEN || !userId || !UUID.test(String(session || "")) || !client) {
    return { ok: false, reason: "off" };
  }
  try {
    const { data, error } = await client.rpc("live_route_admit", { p_user: userId, p_session: session });
    if (error || !data) return { ok: false, reason: "off" };
    if (data.ok !== true) return { ok: false, reason: String(data.reason || "off") };
  } catch {
    return { ok: false, reason: "off" };
  }
  const limit = await checkRateLimits([
    { bucket: "mapbox:user:day", subject: userId, windowSeconds: 86400, max: 150 },
    { bucket: "mapbox:all:day", subject: "all", windowSeconds: 86400, max: mapboxDailyLimit() },
  ], { client, failClosed: true });
  return limit.ok ? { ok: true } : { ok: false, reason: "resting" };
}

/** Distance counts only on routes whose answer really knew the traffic. */
export async function recordLiveAnswer(session, route, { client = getAdminClient() } = {}) {
  try {
    await client?.rpc("live_route_answered", { p_session: session, p_traffic: hasLiveTraffic(route) });
  } catch {
    // Not recorded: this route uses none of the person's distance.
  }
}
