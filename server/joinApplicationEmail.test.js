import assert from "node:assert/strict";
import test from "node:test";

import {
  buildApplicantEmail,
  buildTeamEmail,
  cleanText,
  groupAddresses,
  mailableEmail,
  toPlainText,
} from "../supabase/functions/_shared/joinApplicationEmail.js";

test("each application type has its own sender and team mailbox", () => {
  assert.deepEqual(groupAddresses("investor"), {
    from: "KunThai Investor Relations <invest@mail.kunthai.app>",
    team: "invest@kunthai.app",
    label: "KunThai Investor Relations",
  });
  assert.equal(groupAddresses("staff").team, "career@kunthai.app");
  assert.equal(groupAddresses("staff").from, "KunThai Careers <career@mail.kunthai.app>");
  assert.equal(groupAddresses("volunteer").team, "volunteer@kunthai.app");
  assert.equal(groupAddresses("other"), null);
});

test("applicant email confirms receipt and promises nothing", () => {
  const investor = buildApplicantEmail({ applicationType: "investor", reference: "KTH-INV-000014", firstName: "Aminata Sesay" });
  assert.equal(investor.subject, "We received your KunThai investor application (KTH-INV-000014)");
  assert.equal(investor.greeting, "Hi Aminata,");
  assert.match(investor.paragraphs.join(" "), /KTH-INV-000014/);
  assert.match(investor.paragraphs.join(" "), /not an offer/);
  assert.match(investor.closing, /invest@kunthai\.app/);
  assert.equal(investor.signOff, "KunThai Investor Relations");

  const staff = buildApplicantEmail({ applicationType: "staff", reference: "KTH-STAFF-000001", firstName: "" });
  assert.equal(staff.greeting, "Hi,");
  assert.match(staff.paragraphs.join(" "), /not a job offer/);
  assert.match(staff.closing, /career@kunthai\.app/);

  const volunteer = buildApplicantEmail({ applicationType: "volunteer", reference: "KTH-VOL-000002", firstName: "Musa" });
  assert.match(volunteer.paragraphs.join(" "), /does not confirm a volunteer role/);
  assert.equal(volunteer.signOff, "KunThai Volunteers");

  assert.equal(buildApplicantEmail({ applicationType: "nope" }), null);
});

test("team copy lists the details and leaves out empty ones", () => {
  const email = buildTeamEmail({
    applicationType: "staff",
    reference: "KTH-STAFF-000142",
    displayName: "Musa Kamara",
    headline: "Engineering",
    applicantEmail: "Musa@Example.com",
    phone: "+232 76 000000",
    country: "Sierra Leone",
    city: "Freetown",
    occupation: "",
    submittedAt: "Tue, 22 Dec 2026 10:00:00 GMT",
  });
  assert.equal(email.subject, "New staff application KTH-STAFF-000142: Musa Kamara");
  const rows = Object.fromEntries(email.rows);
  assert.equal(rows.Email, "musa@example.com");
  assert.equal(rows.Location, "Freetown, Sierra Leone");
  assert.equal(rows.Type, "Staff application");
  assert.equal(rows.Occupation, undefined);
  assert.match(email.closing, /Reply to this email/);

  const investor = buildTeamEmail({ applicationType: "investor", reference: "KTH-INV-000001", displayName: "" });
  assert.match(investor.paragraphs[0], /^An applicant submitted an investor application/);
  assert.doesNotMatch(investor.closing, /Reply to this email/);
});

test("applicant values cannot break the subject or inject markup", () => {
  assert.equal(cleanText("Bad\r\nBcc: x@y.z <script>"), "Bad Bcc: x@y.z script");
  const email = buildTeamEmail({ applicationType: "volunteer", reference: "KTH-VOL-1", displayName: "A\nB<b>" });
  assert.equal(email.subject, "New volunteer application KTH-VOL-1: A B b");
});

test("only real addresses are mailable", () => {
  assert.equal(mailableEmail(" Person@Example.org "), "person@example.org");
  assert.equal(mailableEmail("fb_123@kunthai.invalid"), "");
  assert.equal(mailableEmail("not an email"), "");
  assert.equal(mailableEmail("a@b"), "");
  assert.equal(mailableEmail(""), "");
});

test("plain text version carries the same content", () => {
  const email = buildApplicantEmail({ applicationType: "volunteer", reference: "KTH-VOL-000087", firstName: "Fatmata" });
  const text = toPlainText(email);
  assert.match(text, /^Hi Fatmata,/);
  assert.match(text, /KTH-VOL-000087/);
  assert.match(text, /KunThai Volunteers$/);
});
