// The buttons on pushes that work without opening KunThai. The phone posts
// { token } from the push (see ../_shared/pushActionToken.ts); this checks the
// signature and expiry and calls the database, which checks everything again:
//  - Decline (an operator's new ride or delivery request) and I'm coming (a
//    passenger whose operator has arrived): public.push_trip_action
//    (supabase/migrations/20261211093400_urride_push_answer_buttons.sql).
//  - Accept: public.push_trip_accept, as the operator; { ok: true } also says
//    who to pick up and where, for the notification.
//  - A message's Reply { token, text, id } and Mark as read { token }:
//    public.push_message_answer, as the person. id is the reply's own id, made
//    by the phone, so sending again never adds a second message
//    (both: 20270116093700_push_answers_in_place.sql).
// An Android phone also posts here by itself when a chat message arrives on it
// ("received"): the sender then sees two ticks, with KunThai open or closed
// (public.push_message_received, 20261225090000_receipts_campaigns_roles.sql).
//
// Answers 200 { ok: true } when done, 200 { ok: false, reason } when it can no
// longer be done (unavailable, taken, withdrawn, expired, busy, blocked,
// forbidden, invalid: trying again changes nothing), 401 for a token that is
// not genuine or has expired, 5xx when it can be tried again.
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

const MAX_REPLY = 4000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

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
  // A message's answer: with words it is a reply, without it is "read".
  let text: string | null = null;
  let replyId = "";
  try {
    const body = await request.json();
    token = typeof body?.token === "string" ? body.token : "";
    text = typeof body?.text === "string" ? body.text : null;
    replyId = typeof body?.id === "string" ? body.id : "";
  } catch {
    token = "";
  }
  const claims = await verifyPushActionToken(token, secret);
  if (!claims) return json({ ok: false, reason: "invalid" }, 401);

  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
  const person = { p_user: claims.u, p_device: claims.d };
  if (claims.a === "chat" && text !== null && (!text.trim() || text.trim().length > MAX_REPLY || !UUID.test(replyId))) {
    return json({ ok: false, reason: "invalid" });
  }
  const { data, error } = claims.a === "received"
    ? await admin.rpc("push_message_received", { p_outbox: claims.t, p_user: claims.u })
    : claims.a === "accept"
      ? await admin.rpc("push_trip_accept", { p_trip: claims.t, ...person })
      : claims.a === "chat"
        ? await admin.rpc("push_message_answer", {
          p_action: text === null ? "read" : "reply", p_outbox: claims.t, ...person,
          p_text: text === null ? null : text.trim(), p_reply: text === null ? null : replyId,
        })
        : await admin.rpc("push_trip_action", { p_action: claims.a, p_trip: claims.t, p_user: claims.u });
  if (error) {
    console.error("[push-action] could not answer", claims.a, error.code || "");
    return json({ ok: false, reason: "error" }, 500);
  }
  const ok = Boolean(data?.ok);
  const reason = ok ? null : String(data?.reason || "unavailable");
  console.log(`[push-action] ${claims.a}: ${ok ? "done" : reason}`);
  // Accept: { name, place, delivery, scheduled_at }.
  return json(ok && claims.a === "accept" ? { ...data, reason } : { ok, reason });
});
