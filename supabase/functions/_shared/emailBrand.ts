// Shared KunThai branding for the emails the edge functions send through
// Resend (login-device-alert, account-email-notice).
//
// The logo is loaded from the live web app, so it must stay at this path in
// public/. Set EMAIL_LOGO_URL to point somewhere else without a code change.
//
// Note: this puts the logo inside the email. The round picture next to the
// sender's name in Gmail's inbox list is not set by the email itself; it comes
// from BIMI (DNS + a mark certificate). See docs/email-branding.md.

export const EMAIL_LOGO_URL =
  (typeof Deno !== "undefined" ? Deno.env.get("EMAIL_LOGO_URL") : "") ||
  "https://kunthai.app/icons/kunthai-192.png";

// A table row with the logo and the KunThai name, for the top of the card.
export function brandHeaderRow(label = "KunThai") {
  const safeLabel = label.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!
  );
  return `<tr><td style="padding-bottom:20px"><table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="padding-right:12px;vertical-align:middle"><img src="${EMAIL_LOGO_URL}" width="44" height="44" alt="KunThai" style="display:block;width:44px;height:44px;border:0;border-radius:10px"></td>
<td style="vertical-align:middle;font-size:17px;font-weight:700;color:#0f3d2e;letter-spacing:0.2px">${safeLabel}</td>
</tr></table></td></tr>`;
}
