// login-device-alert: emails an account when it signs in on a device it has
// not used before.
//
// The app calls this right after a sign-in (src/Backend/services/
// loginDeviceAlertService.js) with the signed-in user's JWT and a random
// per-install id kept on the device. This function:
//   1. reads the user from the JWT (deployed with verify_jwt on),
//   2. hashes "<user id>:<install id>" and looks it up in
//      public.kunthai_login_devices,
//   3. known device: updates last_seen_at, nothing is sent,
//   4. new device: records it; if the account already had at least one other
//      device, emails the account's address through Resend. The very first
//      device (a new account, or the first sign-in after this feature went
//      live) is recorded silently.
//
// Accounts with no real email (phone-only, or the fb_…@kunthai.invalid
// placeholder) are recorded but not emailed. At most MAX_ALERTS_PER_HOUR
// alerts go to one account per hour.
//
// Environment: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (provided by Supabase),
// RESEND_API_KEY (required to send), optional LOGIN_ALERT_FROM and
// LOGIN_ALERT_REPLY_TO. The IP address is put in the email only; it is never
// stored or logged. Emails and tokens are never logged.

import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { brandHeaderRow } from "../_shared/emailBrand.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
const FROM = Deno.env.get("LOGIN_ALERT_FROM") || "KunThai Security <security@mail.kunthai.app>";
const REPLY_TO = Deno.env.get("LOGIN_ALERT_REPLY_TO") || "support@kunthai.app";
const PLACEHOLDER_EMAIL_DOMAIN = "kunthai.invalid";
const MAX_ALERTS_PER_HOUR = 5;
const REQUEST_TIMEOUT_MS = 10_000;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

async function sha256Hex(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function clean(value: unknown, max: number) {
  return String(value ?? "")
    .replace(/[\u0000-\u001f<>]/g, "")
    .trim()
    .slice(0, max);
}

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

// "Chrome on macOS", "KunThai app on Android", … from the User-Agent.
export function describeDevice(userAgent: string, platform: string) {
  const ua = userAgent || "";
  let os = "an unknown device";
  if (/iPhone/i.test(ua)) os = "iPhone";
  else if (/iPad/i.test(ua)) os = "iPad";
  else if (/Android/i.test(ua)) os = "Android";
  else if (/Mac OS X|Macintosh/i.test(ua)) os = "macOS";
  else if (/Windows/i.test(ua)) os = "Windows";
  else if (/CrOS/i.test(ua)) os = "ChromeOS";
  else if (/Linux/i.test(ua)) os = "Linux";

  if (platform === "ios" || platform === "android") return `KunThai app on ${os}`;

  let browser = "A browser";
  if (/Edg\//i.test(ua)) browser = "Edge";
  else if (/OPR\/|Opera/i.test(ua)) browser = "Opera";
  else if (/SamsungBrowser/i.test(ua)) browser = "Samsung Internet";
  else if (/Firefox|FxiOS/i.test(ua)) browser = "Firefox";
  else if (/Chrome|CriOS/i.test(ua)) browser = "Chrome";
  else if (/Safari/i.test(ua)) browser = "Safari";
  return `${browser} on ${os}`;
}

function clientIp(req: Request) {
  const forwarded = req.headers.get("x-forwarded-for") || "";
  return clean(forwarded.split(",")[0], 45);
}

function formatTime(date: Date) {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(date) + " (GMT)";
}

export function buildEmail(opts: { name: string; device: string; when: string; ip: string }) {
  const greeting = opts.name ? `Hi ${opts.name},` : "Hi,";
  const ipLine = opts.ip ? `IP address: ${opts.ip}` : "";
  const text = [
    greeting,
    "",
    "Your KunThai account was just signed in on a new device.",
    "",
    `Device: ${opts.device}`,
    `Time: ${opts.when}`,
    ipLine,
    "",
    "If this was you, you don't need to do anything.",
    "",
    "If this wasn't you, open KunThai on a device you trust, go to Menu > Security, change your password and sign out of all other devices. You can also reply to this email or write to support@kunthai.app.",
    "",
    "KunThai Security",
    "You're receiving this because sign-in alerts protect every KunThai account.",
  ].filter((line, i, all) => !(line === "" && all[i - 1] === "")).join("\n");

  const row = (label: string, value: string) =>
    value
      ? `<tr><td style="padding:4px 12px 4px 0;color:#6b7280">${label}</td><td style="padding:4px 0;color:#111827;font-weight:600">${escapeHtml(value)}</td></tr>`
      : "";

  const html = `<!doctype html><html><body style="margin:0;background:#f5f5f4;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:12px;padding:28px">
${brandHeaderRow("KunThai Security")}
<tr><td style="font-size:20px;font-weight:700;color:#111827;padding-bottom:16px">New sign-in to your KunThai account</td></tr>
<tr><td style="font-size:15px;line-height:22px;color:#374151;padding-bottom:16px">${escapeHtml(greeting)}<br>Your KunThai account was just signed in on a new device.</td></tr>
<tr><td style="padding-bottom:16px"><table role="presentation" cellpadding="0" cellspacing="0" style="font-size:14px">
${row("Device", opts.device)}${row("Time", opts.when)}${row("IP address", opts.ip)}
</table></td></tr>
<tr><td style="font-size:15px;line-height:22px;color:#374151;padding-bottom:12px">If this was you, you don't need to do anything.</td></tr>
<tr><td style="font-size:15px;line-height:22px;color:#374151;padding-bottom:20px"><strong>If this wasn't you</strong>, open KunThai on a device you trust, go to <strong>Menu &gt; Security</strong>, change your password and sign out of all other devices. You can also reply to this email or write to <a href="mailto:support@kunthai.app" style="color:#2563eb">support@kunthai.app</a>.</td></tr>
<tr><td style="font-size:12px;line-height:18px;color:#9ca3af;border-top:1px solid #e5e7eb;padding-top:16px">KunThai Security &middot; You're receiving this because sign-in alerts protect every KunThai account.</td></tr>
</table></td></tr></table></body></html>`;

  return { subject: "New sign-in to your KunThai account", text, html };
}

async function sendEmail(to: string, email: { subject: string; text: string; html: string }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      signal: controller.signal,
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: FROM, to: [to], reply_to: REPLY_TO, ...email }),
    });
    if (!res.ok) {
      console.error("login-device-alert: Resend responded", res.status);
      return false;
    }
    return true;
  } catch (error) {
    console.error("login-device-alert: Resend request failed", (error as Error)?.name);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: userData, error: userError } = await admin.auth.getUser(jwt);
  const user = userData?.user;
  if (userError || !user) return json({ error: "unauthorized" }, 401);

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "invalid_body" }, 400);
  }

  const installId = clean(body.deviceId, 128);
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(installId)) return json({ error: "invalid_device" }, 400);
  const platform = ["web", "ios", "android"].includes(String(body.platform)) ? String(body.platform) : "web";
  const device = describeDevice(req.headers.get("user-agent") || "", platform);
  const deviceHash = await sha256Hex(`${user.id}:${installId}`);
  const now = new Date();

  const { data: existing, error: lookupError } = await admin
    .from("kunthai_login_devices")
    .select("id")
    .eq("user_id", user.id)
    .eq("device_hash", deviceHash)
    .maybeSingle();
  if (lookupError) {
    console.error("login-device-alert: lookup failed", lookupError.code);
    return json({ error: "lookup_failed" }, 500);
  }

  if (existing) {
    await admin.from("kunthai_login_devices").update({ last_seen_at: now.toISOString() }).eq("id", existing.id);
    return json({ newDevice: false });
  }

  const { count: knownDevices } = await admin
    .from("kunthai_login_devices")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id);

  const { data: inserted, error: insertError } = await admin
    .from("kunthai_login_devices")
    .insert({ user_id: user.id, device_hash: deviceHash, platform, label: device })
    .select("id")
    .single();
  if (insertError) {
    // 23505: the same device was recorded by a parallel call a moment ago.
    if (insertError.code === "23505") return json({ newDevice: false });
    console.error("login-device-alert: insert failed", insertError.code);
    return json({ error: "insert_failed" }, 500);
  }

  if (!knownDevices) return json({ newDevice: true, alerted: false, reason: "first_device" });

  const email = String(user.email || "").trim();
  if (!email || email.toLowerCase().endsWith(`@${PLACEHOLDER_EMAIL_DOMAIN}`)) {
    return json({ newDevice: true, alerted: false, reason: "no_email" });
  }
  if (!RESEND_API_KEY) {
    console.error("login-device-alert: RESEND_API_KEY is not set");
    return json({ newDevice: true, alerted: false, reason: "not_configured" });
  }

  const hourAgo = new Date(now.getTime() - 60 * 60 * 1000).toISOString();
  const { count: recentAlerts } = await admin
    .from("kunthai_login_devices")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id)
    .gte("alert_sent_at", hourAgo);
  if ((recentAlerts ?? 0) >= MAX_ALERTS_PER_HOUR) {
    return json({ newDevice: true, alerted: false, reason: "rate_limited" });
  }

  const meta = (user.user_metadata || {}) as Record<string, unknown>;
  const name = clean(meta.first_name || meta.full_name || meta.name || "", 60).split(/\s+/)[0] || "";
  const sent = await sendEmail(email, buildEmail({ name, device, when: formatTime(now), ip: clientIp(req) }));
  if (sent) {
    await admin.from("kunthai_login_devices").update({ alert_sent_at: now.toISOString() }).eq("id", inserted.id);
  }
  return json({ newDevice: true, alerted: sent });
});
