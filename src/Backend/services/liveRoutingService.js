import supabase from "../lib/supabaseClient";
import { normalizeLiveStatus } from "../../components/transport/area/liveRoutingModel.js";

// Live routing by distance (migration 20270117093700). Distances are metres.

/** { userId, status }; status is null when it could not be read just now. */
export async function fetchLiveRoutingStatus() {
  const { data: session } = await supabase.auth.getSession();
  const person = session?.session?.user;
  if (!person || person.is_anonymous) return { userId: "", status: { available: false } };
  const { data, error } = await supabase.rpc("live_route_status");
  // Not set up on the server yet: live routing is simply not there.
  const missing = error && (error.code === "PGRST202" || error.code === "42883");
  return { userId: person.id, status: error && !missing ? null : normalizeLiveStatus(data) };
}

export async function turnOnLiveRouting() {
  const { data, error } = await supabase.rpc("live_route_turn_on");
  if (error) throw error;
  return normalizeLiveStatus(data);
}

/** `requestId` stays the same when one tap is tried again: credits go once. */
export async function buyLiveRouteDistance(meters, requestId) {
  const { data, error } = await supabase.rpc("live_route_buy", { p_meters: meters, p_request: requestId });
  if (error) throw error;
  window.dispatchEvent(new CustomEvent("kuntai-visibility-credits-updated"));
  return normalizeLiveStatus(data);
}

/** Metres left after recording how far this live route has been driven. */
export async function sendLiveRouteProgress(sessionId, meters) {
  const { data, error } = await supabase.rpc("live_route_progress", { p_session: sessionId, p_meters: Math.round(meters) });
  if (error) throw error;
  return data?.available === true ? Math.max(0, Number(data.meters_left) || 0) : null;
}
