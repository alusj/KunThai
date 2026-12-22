// Content of the emails sent when someone submits a Join KunThai application
// (see supabase/functions/join-application-email and migration
// 20261222110000_join_application_emails.sql).
//
// Plain JavaScript with no Deno or Node APIs, so the Edge Function can import
// it and server/joinApplicationEmail.test.js can test it with node --test.
//
// Each application type has its own group:
//   investor  -> KunThai Investor Relations, invest@kunthai.app
//   staff     -> KunThai Careers,            career@kunthai.app
//   volunteer -> KunThai Volunteers,         volunteer@kunthai.app
//
// Emails are sent from <group>@mail.kunthai.app (the domain verified in
// Resend for sending) with Reply-To <group>@kunthai.app (the KunThai Zoho
// Mail domain), so replies land in the team's mailbox.
//
// The applicant email confirms receipt only. It never promises a job, a
// volunteer role, an investment, equity or any terms.

export const JOIN_GROUPS = {
  investor: {
    label: "KunThai Investor Relations",
    local: "invest",
    noun: "investor application",
    teamNoun: "investor application",
  },
  staff: {
    label: "KunThai Careers",
    local: "career",
    noun: "application to join the KunThai team",
    teamNoun: "staff application",
  },
  volunteer: {
    label: "KunThai Volunteers",
    local: "volunteer",
    noun: "volunteer application",
    teamNoun: "volunteer application",
  },
};

export const TEAM_DOMAIN = "kunthai.app";
export const SENDING_DOMAIN = "mail.kunthai.app";

// Strip control characters and angle brackets, collapse whitespace, cap length.
// Used for every value that comes from an applicant.
export function cleanText(value, max = 200) {
  return String(value ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

const EMAIL_RE = /^[^\s@<>(),;:"\\[\]]+@[^\s@<>(),;:"\\[\]]+\.[^\s@<>(),;:"\\[\]]{2,}$/;

// A real, sendable address or "" (blank and @kunthai.invalid placeholders are
// not emails).
export function mailableEmail(value) {
  const address = String(value ?? "").trim().toLowerCase();
  if (!address || address.length > 254) return "";
  if (address.endsWith("@kunthai.invalid")) return "";
  return EMAIL_RE.test(address) ? address : "";
}

export function groupFor(applicationType) {
  return JOIN_GROUPS[applicationType] || null;
}

export function groupAddresses(applicationType) {
  const group = groupFor(applicationType);
  if (!group) return null;
  return {
    from: `${group.label} <${group.local}@${SENDING_DOMAIN}>`,
    team: `${group.local}@${TEAM_DOMAIN}`,
    label: group.label,
  };
}

// The thank-you email to the applicant.
export function buildApplicantEmail({ applicationType, reference, firstName }) {
  const group = groupFor(applicationType);
  if (!group) return null;
  const ref = cleanText(reference, 40);
  const name = cleanText(firstName, 60).split(" ")[0];
  const team = `${group.local}@${TEAM_DOMAIN}`;

  const opening = {
    investor: "Thank you for your interest in investing in KunThai.",
    staff: "Thank you for applying to join the KunThai team.",
    volunteer: "Thank you for offering to volunteer with KunThai.",
  }[applicationType];

  const receiptOnly = {
    investor:
      "This email confirms that we received your application. It is not an offer, and no investment, equity, valuation or other terms are agreed through the app.",
    staff:
      "This email confirms that we received your application. It is not a job offer.",
    volunteer:
      "This email confirms that we received your application. It does not confirm a volunteer role yet.",
  }[applicationType];

  const paragraphs = [
    `${opening} We have received your ${group.noun}${ref ? `, reference ${ref}` : ""}.`,
    "Our team reviews every application and will contact you if there is a next step. You can follow your application in the KunThai app, from Join KunThai in the Explore menu.",
    receiptOnly,
  ];

  return {
    subject: ref
      ? `We received your KunThai ${group.teamNoun} (${ref})`
      : `We received your KunThai ${group.teamNoun}`,
    heading: "Application received",
    greeting: name ? `Hi ${name},` : "Hi,",
    paragraphs,
    closing: `If you have a question, reply to this email or write to ${team}.`,
    signOff: group.label,
  };
}

// The copy for the KunThai team mailbox of that group.
export function buildTeamEmail({
  applicationType,
  reference,
  displayName,
  headline,
  applicantEmail,
  phone,
  country,
  city,
  occupation,
  employer,
  entityName,
  linkedinUrl,
  submittedAt,
}) {
  const group = groupFor(applicationType);
  if (!group) return null;
  const ref = cleanText(reference, 40);
  const name = cleanText(displayName, 120);
  const location = [cleanText(city, 80), cleanText(country, 80)].filter(Boolean).join(", ");

  const rows = [
    ["Reference", ref],
    ["Type", group.teamNoun.replace(/^./, (c) => c.toUpperCase())],
    ["Name", name],
    ["Organisation", cleanText(entityName, 160)],
    ["Summary", cleanText(headline, 200)],
    ["Email", mailableEmail(applicantEmail)],
    ["Phone", cleanText(phone, 40)],
    ["Location", location],
    ["Occupation", cleanText(occupation, 120)],
    ["Employer", cleanText(employer, 120)],
    ["LinkedIn", cleanText(linkedinUrl, 200)],
    ["Submitted", cleanText(submittedAt, 40)],
  ].filter(([, value]) => value);

  const who = name || "An applicant";
  return {
    subject: `New ${group.teamNoun}${ref ? ` ${ref}` : ""}${name ? `: ${name}` : ""}`,
    heading: `New ${group.teamNoun}`,
    greeting: "",
    paragraphs: [
      `${who} submitted a${/^[aeiou]/i.test(group.teamNoun) ? "n" : ""} ${group.teamNoun} through Join KunThai. The applicant got an automatic thank-you email.`,
    ],
    rows,
    closing: mailableEmail(applicantEmail)
      ? "Reply to this email to write to the applicant. Review the full application in the KunThai admin panel."
      : "Review the full application in the KunThai admin panel.",
    signOff: "KunThai",
  };
}

export function toPlainText(email) {
  const lines = [];
  if (email.greeting) lines.push(email.greeting, "");
  for (const paragraph of email.paragraphs) lines.push(paragraph, "");
  for (const [label, value] of email.rows || []) lines.push(`${label}: ${value}`);
  if (email.rows?.length) lines.push("");
  if (email.closing) lines.push(email.closing, "");
  lines.push(email.signOff);
  return lines.join("\n");
}
