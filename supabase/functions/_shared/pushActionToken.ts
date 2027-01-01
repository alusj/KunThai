// Signed tokens a push carries back to push-action: the answer buttons on
// UrRide pushes (Accept, Decline, I'm coming), "chat" (Reply and Mark as read
// on a message), and "received", a phone saying a chat message arrived on it.
//
// send-native-push puts one in each push that can be answered; the phone sends
// it back to push-action when the button is tapped, without a signed-in
// session. A token names one action, one trip (for "chat" and "received": one
// queued push) and one person, and expires: "v1.<payload>.<signature>", base64url, HMAC-SHA256.
//
// "accept" and "chat" speak for the person, so they also name the phone they
// were sent to (d, see deviceTag): once that phone signs out, its old
// notifications can no longer answer.
//
// The key is PUSH_ACTION_SECRET when set, otherwise the project's service role
// key (both functions already have it). The database checks the trip's state
// again, so a token can never do more than its holder could in the app.

export type PushAction = "accept" | "decline" | "coming" | "received" | "chat";
export type PushActionClaims = { a: PushAction; t: string; u: string; e: number; d?: string };

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTIONS = new Set<string>(["accept", "decline", "coming", "received", "chat"]);
const DEVICE_ACTIONS = new Set<string>(["accept", "chat"]);
const DEVICE = /^[0-9a-f]{32}$/;

export function pushActionSecret(): string {
  return (Deno.env.get("PUSH_ACTION_SECRET") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
}

function base64Url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string): Uint8Array | null {
  try {
    const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

// Which phone, without saying its push token: the first 32 characters of the
// token's SHA-256 (public.push_device_is_theirs compares the same).
export async function deviceTag(deviceToken: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(deviceToken)));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

const keys = new Map<string, Promise<CryptoKey>>();
function hmacKey(secret: string) {
  let key = keys.get(secret);
  if (!key) {
    key = crypto.subtle.importKey("raw", encoder.encode(`kunthai-push-action:${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
    keys.set(secret, key);
  }
  return key;
}

export async function signPushActionToken(claims: PushActionClaims, secret: string): Promise<string> {
  const payload = base64Url(encoder.encode(JSON.stringify(claims)));
  const signed = `v1.${payload}`;
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(secret), encoder.encode(signed)));
  return `${signed}.${base64Url(signature)}`;
}

// The claims of a genuine, unexpired token; null for anything else.
export async function verifyPushActionToken(token: string, secret: string, now = Date.now()): Promise<PushActionClaims | null> {
  if (!secret || typeof token !== "string" || token.length > 1024) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return null;
  const signature = fromBase64Url(parts[2]);
  const payload = fromBase64Url(parts[1]);
  if (!signature || !payload) return null;
  const valid = await crypto.subtle.verify("HMAC", await hmacKey(secret), signature, encoder.encode(`v1.${parts[1]}`));
  if (!valid) return null;
  try {
    const claims = JSON.parse(decoder.decode(payload));
    if (!ACTIONS.has(claims?.a) || !UUID.test(String(claims?.t)) || !UUID.test(String(claims?.u))) return null;
    if (!Number.isFinite(claims?.e) || claims.e * 1000 <= now) return null;
    if (!DEVICE_ACTIONS.has(claims.a)) return { a: claims.a, t: claims.t, u: claims.u, e: claims.e };
    if (!DEVICE.test(String(claims?.d))) return null;
    return { a: claims.a, t: claims.t, u: claims.u, e: claims.e, d: claims.d };
  } catch {
    return null;
  }
}
