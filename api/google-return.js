// GET /api/google-return — Google sends the person here after they pick an
// account in "Continue with Google". See server/auth/googleReturn.js.

import { handleGoogleReturn } from "../server/auth/googleReturn.js";

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Content-Type-Options", "nosniff");

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    res.statusCode = 405;
    return res.end("Method not allowed.");
  }

  const location = await handleGoogleReturn({ query: req.query || {} });

  // Browsers follow the redirect; the page is only a fallback link in case an
  // in-app browser asks before opening the KunThai app.
  res.statusCode = 302;
  res.setHeader("Location", location);
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  return res.end(
    `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>KunThai</title>`
      + `<p style="font-family:sans-serif;text-align:center;margin-top:40vh"><a href="${escapeHtml(location)}">Continue to KunThai</a></p>`,
  );
}
