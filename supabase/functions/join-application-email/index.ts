// join-application-email: sends the emails that the database queues in
// public.join_application_emails when a Join KunThai application is submitted
// (see migration 20261222110000_join_application_emails.sql):
//
//   applicant_thanks  thank-you to the applicant, from their group
//   team_copy         a copy with the details to the group's KunThai mailbox
//                     (invest@ / career@ / volunteer@kunthai.app)
//
// Called by pg_net with { id } only (deployed with verify_jwt off). The row is
// re-read with the service role, so a caller can only deliver an email the
// database queued, once: unsent, under 3 attempts, created within a day.
//
// Environment: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (provided by Supabase),
// RESEND_API_KEY. Optional JOIN_TEAM_COPY=off to skip team copies.
// Email addresses are never logged.

import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { brandHeaderRow } from "../_shared/emailBrand.ts";
import {
  buildApplicantEmail,
  buildTeamEmail,
  groupAddresses,
  mailableEmail,
  toPlainText,
} from "../_shared/joinApplicationEmail.js";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
const TEAM_COPY_ON = (Deno.env.get("JOIN_TEAM_COPY") || "on").toLowerCase() !== "off";
const MAX_ATTEMPTS = 3;
const REQUEST_TIMEOUT_MS = 10_000;

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });

type Email = {
  subject: string;
  heading: string;
  greeting: string;
  paragraphs: string[];
  rows?: [string, string][];
  closing: string;
  signOff: string;
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function renderHtml(email: Email) {
  const para = (p: string) =>
    `<tr><td style="font-size:15px;line-height:22px;color:#374151;padding-bottom:12px">${escapeHtml(p)}</td></tr>`;
  const rows = (email.rows || [])
    .map(
      ([label, value]) =>
        `<tr><td style="font-size:13px;color:#6b7280;padding:6px 12px 6px 0;vertical-align:top;white-space:nowrap">${escapeHtml(label)}</td><td style="font-size:14px;color:#111827;padding:6px 0;word-break:break-word">${escapeHtml(value)}</td></tr>`,
    )
    .join("");
  const table = rows
    ? `<tr><td style="padding:4px 0 16px"><table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-top:1px solid #e5e7eb;border-bottom:1px solid #e5e7eb">${rows}</table></td></tr>`
    : "";
  return `<!doctype html><html><body style="margin:0;background:#f5f5f4;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:12px;padding:28px">
${brandHeaderRow(email.signOff)}
<tr><td style="font-size:20px;font-weight:700;color:#111827;padding-bottom:16px">${escapeHtml(email.heading)}</td></tr>
${email.greeting ? para(email.greeting) : ""}${email.paragraphs.map(para).join("")}${table}
${para(email.closing)}
<tr><td style="font-size:15px;line-height:22px;color:#374151;padding-bottom:4px">${escapeHtml(email.signOff)}</td></tr>
<tr><td style="font-size:12px;line-height:18px;color:#9ca3af;border-top:1px solid #e5e7eb;padding-top:16px">KunThai &middot; Join KunThai</td></tr>
</table></td></tr></table></body></html>`;
}

async function sendEmail(payload: Record<string, unknown>) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      signal: controller.signal,
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return res.ok ? "" : `resend_${res.status}`;
  } catch (error) {
    return `request_${(error as Error)?.name || "error"}`;
  } finally {
    clearTimeout(timer);
  }
}

async function finish(id: string, update: Record<string, unknown>) {
  await admin.from("join_application_emails").update(update).eq("id", id);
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
    .from("join_application_emails")
    .select("id, application_id, kind, attempts")
    .eq("id", id)
    .is("sent_at", null)
    .is("skipped_reason", null)
    .lt("attempts", MAX_ATTEMPTS)
    .gte("created_at", dayAgo)
    .maybeSingle();
  if (error) return json({ error: "lookup_failed" }, 500);
  if (!row) return json({ sent: false, reason: "nothing_to_send" });

  // Claim the attempt first so parallel calls cannot double-send.
  const { data: claimed } = await admin
    .from("join_application_emails")
    .update({ attempts: row.attempts + 1 })
    .eq("id", row.id)
    .eq("attempts", row.attempts)
    .is("sent_at", null)
    .select("id")
    .maybeSingle();
  if (!claimed) return json({ sent: false, reason: "in_progress" });

  if (!RESEND_API_KEY) {
    // Not an attempt: the retry job sends it once the key is set.
    await finish(row.id, { attempts: row.attempts, last_error: "not_configured" });
    return json({ sent: false, reason: "not_configured" });
  }

  const { data: application } = await admin
    .from("join_applications")
    .select("id, user_id, application_type, status, reference, display_name, headline, contact_email, contact_phone, country, city, submitted_at")
    .eq("id", row.application_id)
    .maybeSingle();
  const addresses = application ? groupAddresses(application.application_type) : null;
  if (!application || !addresses || application.status === "draft" || application.status === "withdrawn") {
    await finish(row.id, { skipped_reason: "application_not_submitted" });
    return json({ sent: false, reason: "application_not_submitted" });
  }

  const { data: profile } = await admin
    .from("join_applicant_profiles")
    .select("first_name, email, occupation, employer, entity_name, representative_name, linkedin_url")
    .eq("application_id", application.id)
    .maybeSingle();

  // The applicant's address: the one in the form, else the account's own.
  let applicantEmail = mailableEmail(application.contact_email) || mailableEmail(profile?.email);
  if (!applicantEmail) {
    const { data: userData } = await admin.auth.admin.getUserById(application.user_id);
    applicantEmail = mailableEmail(userData?.user?.email);
  }

  let to = "";
  let replyTo = "";
  let email: Email | null = null;

  if (row.kind === "applicant_thanks") {
    to = applicantEmail;
    replyTo = addresses.team;
    email = buildApplicantEmail({
      applicationType: application.application_type,
      reference: application.reference,
      firstName: profile?.first_name || profile?.representative_name || application.display_name,
    }) as Email | null;
  } else if (row.kind === "team_copy") {
    if (!TEAM_COPY_ON) {
      await finish(row.id, { skipped_reason: "team_copy_off" });
      return json({ sent: false, reason: "team_copy_off" });
    }
    to = addresses.team;
    replyTo = applicantEmail;
    email = buildTeamEmail({
      applicationType: application.application_type,
      reference: application.reference,
      displayName: application.display_name,
      headline: application.headline,
      applicantEmail,
      phone: application.contact_phone,
      country: application.country,
      city: application.city,
      occupation: profile?.occupation,
      employer: profile?.employer,
      entityName: profile?.entity_name,
      linkedinUrl: profile?.linkedin_url,
      submittedAt: application.submitted_at ? new Date(application.submitted_at).toUTCString() : "",
    }) as Email | null;
  }

  if (!email || !to) {
    await finish(row.id, { skipped_reason: to ? "unknown_kind" : "no_recipient" });
    return json({ sent: false, reason: to ? "unknown_kind" : "no_recipient" });
  }

  const payload: Record<string, unknown> = {
    from: addresses.from,
    to: [to],
    subject: email.subject,
    text: toPlainText(email),
    html: renderHtml(email),
  };
  if (replyTo) payload.reply_to = replyTo;

  const failure = await sendEmail(payload);
  await finish(row.id, failure ? { last_error: failure } : { sent_at: new Date().toISOString(), last_error: null });
  if (failure) console.error("join-application-email: send failed", row.kind, failure);
  return json({ sent: !failure });
});
