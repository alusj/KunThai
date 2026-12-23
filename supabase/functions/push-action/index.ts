// The answer buttons on UrRide pushes that work without opening KunThai:
// Decline (an operator's new ride or delivery request) and I'm coming (a
// passenger whose operator has arrived). The phone posts { token } from the
// push (see ../_shared/pushActionToken.ts); this checks the signature and
// expiry and calls public.push_trip_action, which checks the trip again
// (supabase/migrations/20261211093400_urride_push_answer_buttons.sql).
// An Android phone also posts here by itself when a chat message arrives on it
// ("received"): the sender then sees two ticks, with KunThai open or closed
// (public.push_message_received, 20261225090000_receipts_campaigns_roles.sql).
//
// Answers 200 { ok: true } when done, 200 { ok: false, reason: "unavailable" }
// when the request was taken, cancelled or has expired (the phone says "This
// request is no longer available"), 401 for a token that is not genuine or has
// expired, 5xx when it should be tried again later from the app.
//
// Deployed with --no-verify-jwt: the token is the only credential (the phone
// has no session outside the app). It is never logged.

import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { pushActionSecret, verifyPushActionToken } from "../_shared/pushActionToken.ts";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (request.method !== "POST") return json({ ok: false, reason: "method" }, 405);

  const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").trim();
  const serviceRoleKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  const secret = pushActionSecret();
  if (!supabaseUrl || !serviceRoleKey || !secret) return json({ ok: false, reason: "not_configured" }, 503);

  let token = "";
  try {
    const body = await request.json();
    token = typeof body?.token === "string" ? body.token : "";
  } catch {
    token = "";
  }
  const claims = await verifyPushActionToken(token, secret);
  if (!claims) return json({ ok: false, reason: "invalid" }, 401);

  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
  const { data, error } = claims.a === "received"
    ? await admin.rpc("push_message_received", { p_outbox: claims.t, p_user: claims.u })
    : await admin.rpc("push_trip_action", { p_action: claims.a, p_trip: claims.t, p_user: claims.u });
  if (error) {
    console.error("[push-action] could not answer", claims.a, error.code || "");
    return json({ ok: false, reason: "error" }, 500);
  }
  const ok = Boolean(data?.ok);
  const reason = ok ? null : String(data?.reason || "unavailable");
  console.log(`[push-action] ${claims.a}: ${ok ? "done" : reason}`);
  return json({ ok, reason });
});
