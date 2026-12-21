// explore-verification-invite-email: an Explore verification officer invites
// someone without a KunThai account, by email (Phase 9; migration
// 20261221130700_explore_verification_external_invitations.sql).
//
// Called from the admin Invitations tab with the officer's own session
// (verify_jwt on). Every database step runs as that officer, so the usual
// permission checks, limits and audit log apply. The function makes a random
// link, stores only its SHA-256 hash, and emails the link with Resend. The
// raw link exists only in this request and the email.
//
// POST { action: "create", name, email, kind, suggestedSector, message, validDays }
// POST { action: "resend", invitationId }       (a new link; the old one stops working)
//
// Environment: SUPABASE_URL, SUPABASE_ANON_KEY (provided by Supabase),
// RESEND_API_KEY (already set for the account emails), optional
// EXPLORE_INVITE_FROM, EXPLORE_INVITE_REPLY_TO, EXPLORE_INVITE_APP_URL.
// Never logs email addresses, names or links.

import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { brandHeaderRow } from "../_shared/emailBrand.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
const FROM = Deno.env.get("EXPLORE_INVITE_FROM") || "KunThai Verification <verification@mail.kunthai.app>";
const REPLY_TO = Deno.env.get("EXPLORE_INVITE_REPLY_TO") || "support@kunthai.app";
const APP_URL = (Deno.env.get("EXPLORE_INVITE_APP_URL") || "https://kunthai.app").replace(/\/+$/, "");
const REQUEST_TIMEOUT_MS = 10_000;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SECTORS: Record<string, string> = { government: "Government", private: "Private sector", business: "Business", ngo: "NGO" };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
}

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function base64Url(bytes: Uint8Array) {
  let binary = "";
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function newLink() {
  const token = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
  const hash = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return { token, hash, url: `${APP_URL}/?verify_invite=${token}` };
}

type Payload = {
  invitationId: string;
  name: string;
  email: string;
  kind: "standard" | "professional";
  suggestedSector: string | null;
  message: string;
  expiresAt: string;
};

export function buildInviteEmail(invite: Payload, url: string) {
  const firstName = String(invite.name || "").trim().split(/\s+/)[0] || "";
  const greeting = firstName ? `Hello ${firstName},` : "Hello,";
  const professional = invite.kind === "professional";
  const what = professional ? "professional verification" : "verification";
  const expires = new Date(invite.expiresAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  const subject = professional ? "You're invited to apply for professional verification on KunThai" : "You're invited to get verified on KunThai";
  const intro = `KunThai has invited you to apply for ${what} on KunThai Explore. Applying is free, and it's your choice whether to go ahead.`;
  const sector = professional && invite.suggestedSector && SECTORS[invite.suggestedSector] ? `Suggested category: ${SECTORS[invite.suggestedSector]}.` : "";
  const steps = [
    "Open the link below.",
    `Sign in to KunThai, or create a free account, with this email address (${invite.email}). The invitation only works for this address.`,
    "Your invitation then appears in Account Verification, where you can accept it and apply.",
  ];
  const ignore = "If you weren't expecting this, you can ignore this email. Nothing happens unless you open the link and sign in.";

  const text = [
    greeting, "", intro, sector, "",
    ...(invite.message ? [`Message from the KunThai team: "${invite.message}"`, ""] : []),
    ...steps.map((step, index) => `${index + 1}. ${step}`), "",
    url, "",
    `The invitation is open until ${expires}.`, "", ignore, "", "KunThai Verification",
  ].filter((line, index, all) => !(line === "" && all[index - 1] === "")).join("\n");

  const para = (p: string, color = "#374151") =>
    `<tr><td style="font-size:15px;line-height:22px;color:${color};padding-bottom:12px">${escapeHtml(p)}</td></tr>`;
  const html = `<!doctype html><html><body style="margin:0;background:#f5f5f4;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:12px;padding:28px">
${brandHeaderRow("KunThai Verification")}
<tr><td style="font-size:20px;font-weight:700;color:#111827;padding-bottom:16px">${escapeHtml(professional ? "Apply for professional verification" : "Get your account verified")}</td></tr>
${para(greeting)}${para(intro)}${sector ? para(sector) : ""}
${invite.message ? `<tr><td style="font-size:15px;line-height:22px;color:#1f2937;font-style:italic;background:#f0f9ff;border-radius:8px;padding:12px 14px">&ldquo;${escapeHtml(invite.message)}&rdquo;<div style="font-style:normal;font-size:12px;color:#6b7280;padding-top:4px">The KunThai team</div></td></tr><tr><td style="height:12px"></td></tr>` : ""}
<tr><td style="font-size:15px;line-height:22px;color:#374151;padding-bottom:12px"><ol style="margin:0;padding-left:20px">${steps.map((step) => `<li style="padding-bottom:6px">${escapeHtml(step)}</li>`).join("")}</ol></td></tr>
<tr><td style="padding:8px 0 20px"><a href="${escapeHtml(url)}" style="display:inline-block;background:#2583EF;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:12px 22px;border-radius:10px">Open my invitation</a></td></tr>
${para(`The invitation is open until ${expires}.`, "#6b7280")}
<tr><td style="font-size:12px;line-height:18px;color:#9ca3af;border-top:1px solid #e5e7eb;padding-top:16px">${escapeHtml(ignore)}</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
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
    return res.ok ? "" : `resend_${res.status}`;
  } catch (error) {
    return `request_${(error as Error)?.name || "error"}`;
  } finally {
    clearTimeout(timer);
  }
}

// A database error message meant for the officer, or a generic one.
function problem(error: { message?: string } | null, fallback: string) {
  const message = String(error?.message || "");
  return message && message.length < 300 && !/permission denied|function .* does not exist/i.test(message) ? message : fallback;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!SUPABASE_URL || !ANON_KEY) return json({ error: "Not configured" }, 503);
  if (!RESEND_API_KEY) return json({ error: "Email is not set up yet. Ask a technical administrator to add the Resend key." }, 503);

  const authorization = request.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ")) return json({ error: "Sign in again." }, 401);
  const officer = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });

  let body: Record<string, unknown> = {};
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid request." }, 400);
  }

  const link = await newLink();
  let invite: Payload | null = null;
  if (body.action === "create") {
    const { data, error } = await officer.rpc("admin_explore_verification_create_external_invitation", {
      p_name: String(body.name || ""),
      p_email: String(body.email || ""),
      p_kind: String(body.kind || ""),
      p_suggested_sector: body.suggestedSector ? String(body.suggestedSector) : null,
      p_message: String(body.message || ""),
      p_valid_days: Number(body.validDays) || null,
      p_token_hash: link.hash,
    });
    if (error) return json({ error: problem(error, "Unable to create the invitation.") }, 400);
    invite = data as Payload;
  } else if (body.action === "resend") {
    const { data, error } = await officer.rpc("admin_explore_verification_external_relink", {
      p_invitation_id: String(body.invitationId || ""),
      p_token_hash: link.hash,
    });
    if (error) return json({ error: problem(error, "Unable to resend the invitation.") }, 400);
    invite = data as Payload;
  } else {
    return json({ error: "Unknown action." }, 400);
  }

  const failure = await sendEmail(invite.email, buildInviteEmail(invite, link.url));
  if (failure) {
    console.error("explore-verification-invite-email: send failed", failure);
    return json({ invitationId: invite.invitationId, sent: false, error: "The invitation was saved but the email could not be sent. Try “Send again” later." }, 502);
  }
  const { error: markError } = await officer.rpc("admin_explore_verification_external_sent", { p_invitation_id: invite.invitationId });
  if (markError) console.error("explore-verification-invite-email: sent but not recorded");
  return json({ invitationId: invite.invitationId, sent: true });
});
