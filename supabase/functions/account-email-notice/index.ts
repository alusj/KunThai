// account-email-notice: delivers the security notices that database triggers
// queue in public.kunthai_account_email_notices (see migration
// 20261210073000_account_email_notices.sql):
//
//   email_added         "This email was added to your KunThai account"
//   email_changed_away  "The email on your KunThai account was changed"
//   identity_linked     "<Google/Facebook/Apple> was linked to your account"
//
// Called by pg_net with { id } only (deployed with verify_jwt off). The row is
// re-read with the service role, so a caller can only deliver a notice the
// database queued, once: unsent, under 3 attempts, created within a day.
//
// Environment: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (provided by Supabase),
// RESEND_API_KEY, optional ACCOUNT_NOTICE_FROM / ACCOUNT_NOTICE_REPLY_TO.
// Email addresses are never logged.

import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { brandHeaderRow } from "../_shared/emailBrand.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
const FROM = Deno.env.get("ACCOUNT_NOTICE_FROM") || "KunThai Security <security@mail.kunthai.app>";
const REPLY_TO = Deno.env.get("ACCOUNT_NOTICE_REPLY_TO") || "support@kunthai.app";
const MAX_ATTEMPTS = 3;
const REQUEST_TIMEOUT_MS = 10_000;

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const PROVIDER_NAMES: Record<string, string> = {
  google: "Google",
  facebook: "Facebook",
  apple: "Apple",
  github: "GitHub",
  twitter: "X (Twitter)",
  azure: "Microsoft",
  linkedin_oidc: "LinkedIn",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

// "al****@gmail.com"
export function maskEmail(address: string) {
  const [local, domain] = String(address || "").split("@");
  if (!local || !domain) return "";
  const keep = local.length <= 2 ? 1 : 2;
  return `${local.slice(0, keep)}${"*".repeat(Math.max(3, local.length - keep))}@${domain}`;
}

type Notice = { subject: string; heading: string; paragraphs: string[]; warning: string };

export function buildNotice(kind: string, recipient: string, detail: Record<string, unknown>): Notice | null {
  const help = "write to support@kunthai.app or reply to this email";
  if (kind === "email_added") {
    return {
      subject: "This email was added to your KunThai account",
      heading: "Email added to your KunThai account",
      paragraphs: [
        `${recipient} is now the email address on a KunThai account. KunThai will use it for sign-in, account recovery and security alerts.`,
        "If you added it, you don't need to do anything.",
      ],
      warning: `If you didn't add this email, ${help} right away so we can secure the account.`,
    };
  }
  if (kind === "email_changed_away") {
    const next = maskEmail(String(detail.new_email || ""));
    return {
      subject: "The email on your KunThai account was changed",
      heading: "Your KunThai email was changed",
      paragraphs: [
        `The email address on your KunThai account was changed from ${recipient}${next ? ` to ${next}` : ""}. This address will no longer receive account emails.`,
        "If you made this change, you don't need to do anything.",
      ],
      warning: `If you didn't make this change, someone may have access to your account. Sign in with your phone number if you can, go to Menu > Security and change your password, and ${help} immediately.`,
    };
  }
  if (kind === "identity_linked") {
    const provider = PROVIDER_NAMES[String(detail.provider || "")] || "Another sign-in method";
    return {
      subject: `${provider} was linked to your KunThai account`,
      heading: `${provider} linked to your account`,
      paragraphs: [
        `${provider} was just linked to your KunThai account, so it can now be used to sign in.`,
        "If you did this, you don't need to do anything.",
      ],
      warning: `If you didn't link it, open KunThai, go to Menu > Security > Linked accounts, remove ${provider}, change your password, and ${help}.`,
    };
  }
  return null;
}

function render(notice: Notice, name: string) {
  const greeting = name ? `Hi ${name},` : "Hi,";
  const text = [greeting, "", ...notice.paragraphs.flatMap((p) => [p, ""]), notice.warning, "", "KunThai Security"].join("\n");
  const para = (p: string) =>
    `<tr><td style="font-size:15px;line-height:22px;color:#374151;padding-bottom:12px">${escapeHtml(p)}</td></tr>`;
  const html = `<!doctype html><html><body style="margin:0;background:#f5f5f4;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:12px;padding:28px">
${brandHeaderRow("KunThai Security")}
<tr><td style="font-size:20px;font-weight:700;color:#111827;padding-bottom:16px">${escapeHtml(notice.heading)}</td></tr>
${para(greeting)}${notice.paragraphs.map(para).join("")}
<tr><td style="font-size:15px;line-height:22px;color:#991b1b;background:#fef2f2;border-radius:8px;padding:12px 14px">${escapeHtml(notice.warning)}</td></tr>
<tr><td style="font-size:12px;line-height:18px;color:#9ca3af;border-top:1px solid #e5e7eb;padding-top:16px;margin-top:20px">KunThai Security &middot; This is an automatic security notice about your account.</td></tr>
</table></td></tr></table></body></html>`;
  return { subject: notice.subject, text, html };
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

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  let id = "";
  try {
    id = String((await req.json())?.id || "");
  } catch {
    return json({ error: "invalid_body" }, 400);
  }
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "invalid_id" }, 400);

  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data: row, error } = await admin
    .from("kunthai_account_email_notices")
    .select("id, user_id, kind, recipient, detail, attempts")
    .eq("id", id)
    .is("sent_at", null)
    .lt("attempts", MAX_ATTEMPTS)
    .gte("created_at", dayAgo)
    .maybeSingle();
  if (error) return json({ error: "lookup_failed" }, 500);
  if (!row) return json({ sent: false, reason: "nothing_to_send" });

  // Claim the attempt first so parallel calls cannot double-send.
  const { data: claimed } = await admin
    .from("kunthai_account_email_notices")
    .update({ attempts: row.attempts + 1 })
    .eq("id", row.id)
    .eq("attempts", row.attempts)
    .is("sent_at", null)
    .select("id")
    .maybeSingle();
  if (!claimed) return json({ sent: false, reason: "in_progress" });

  if (!RESEND_API_KEY) {
    // Not an attempt: the retry job sends it once the key is set.
    await admin
      .from("kunthai_account_email_notices")
      .update({ attempts: row.attempts, last_error: "not_configured" })
      .eq("id", row.id);
    return json({ sent: false, reason: "not_configured" });
  }

  const notice = buildNotice(row.kind, row.recipient, (row.detail || {}) as Record<string, unknown>);
  if (!notice) return json({ sent: false, reason: "unknown_kind" });

  const { data: userData } = await admin.auth.admin.getUserById(row.user_id);
  const meta = (userData?.user?.user_metadata || {}) as Record<string, unknown>;
  const name = String(meta.first_name || meta.full_name || meta.name || "")
    .replace(/[\u0000-\u001f<>]/g, "")
    .trim()
    .split(/\s+/)[0]
    .slice(0, 60);

  const failure = await sendEmail(row.recipient, render(notice, name));
  await admin
    .from("kunthai_account_email_notices")
    .update(failure ? { last_error: failure } : { sent_at: new Date().toISOString(), last_error: null })
    .eq("id", row.id);
  if (failure) console.error("account-email-notice: send failed", row.kind, failure);
  return json({ sent: !failure });
});
