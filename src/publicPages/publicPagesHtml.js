// The public pages as plain HTML, written once at build time
// (scripts/publicPages.mjs), so they can be read before the app starts and by
// readers that never run it: search engines, and Google's check of the home
// page and privacy policy before it shows the name KunThai at sign-in.
//
// The policy words come from the same documents the app shows. Nothing here
// repeats them, so the two can never say different things.
import { legalConfig } from "../config/legalConfig.js";
import { getLocalizedPolicies } from "../data/policies/localizedPolicies.js";

const ABOUT_DESCRIPTION = "KunThai brings people, shopping and transport together in one app: share on Explore, shop on UrMall, and book rides and deliveries with UrRide.";

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function paragraphs(items = []) {
  return items.map((item) => `<p>${escapeHtml(item)}</p>`).join("");
}

function bulletList(items = []) {
  return items.length ? `<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>` : "";
}

const POLICY_STYLE = `
.kt-policy{max-width:46rem;margin:0 auto;padding:1.25rem 1.25rem 3rem;color:#334155;font-size:1rem;line-height:1.75}
.kt-policy a{color:#0369a1}
.kt-policy nav{display:flex;flex-wrap:wrap;gap:.25rem 1.25rem;padding:.5rem 0 1rem}
.kt-policy a{text-decoration:underline}
.kt-policy p{margin:.75rem 0}
.kt-policy h1,.kt-policy h2{color:#020617;font-weight:700}
.kt-policy h1{font-size:2rem;line-height:1.2;margin:.5rem 0}
.kt-policy h2{font-size:1.2rem;line-height:1.4;margin:2rem 0 .5rem}
.kt-policy li{margin:.4rem 0}
.kt-policy ul{list-style:disc;margin:.75rem 0;padding-left:1.25rem}
html.dark .kt-policy{color:#cbd5e1}
html.dark .kt-policy h1,html.dark .kt-policy h2{color:#f8fafc}
html.dark .kt-policy a{color:#7dd3fc}`.trim();

// Shown until the app has loaded, which then draws its own page in its place.
export function policyArticle(policyId) {
  const policy = getLocalizedPolicies("en").resolvePolicy(policyId);
  if (!policy) throw new Error(`Unknown policy: ${policyId}`);
  const sections = policy.sections.map((section) => (
    `<section id="${escapeHtml(section.id)}"><h2>${escapeHtml(section.title)}</h2>${paragraphs(section.paragraphs)}${bulletList(section.bullets)}${paragraphs(section.callouts)}</section>`
  )).join("");
  return `<style>${POLICY_STYLE}</style><main class="kt-policy">`
    + `<nav aria-label="KunThai"><a href="/about">About KunThai</a><a href="/privacy">Privacy Policy</a><a href="/terms">Terms Of Service</a><a href="/support">Support</a></nav>`
    + `<h1>${escapeHtml(policy.title)}</h1><p>${escapeHtml(policy.summary)}</p>`
    + `<p>Version ${escapeHtml(policy.version)}. Effective ${escapeHtml(policy.effectiveDate)}. Last updated ${escapeHtml(policy.lastUpdated)}.</p>`
    + `<p>${escapeHtml(policy.audience)}</p><p>${escapeHtml(policy.appliesWhen)}</p>${sections}`
    + `<p>${escapeHtml(legalConfig.platformName)} is a product of ${escapeHtml(legalConfig.legalBusinessName)}, company no. ${escapeHtml(legalConfig.companyNumber)}. Address: ${escapeHtml(legalConfig.registeredAddress)}.</p></main>`;
}

function replaceOnce(html, pattern, replacement, what) {
  if (!pattern.test(html)) throw new Error(`Public pages: ${what} was not found in index.html`);
  return html.replace(pattern, () => replacement);
}

// The app's own page with the policy already written in it.
export function policyPageHtml(appHtml, policyId) {
  const policy = getLocalizedPolicies("en").resolvePolicy(policyId);
  const article = policyArticle(policyId);
  const url = `${legalConfig.websiteUrl}/${policyId}`;
  const title = `${policy.title} | ${legalConfig.platformName}`;
  let html = replaceOnce(appHtml, /<title>[^<]*<\/title>/, `<title>${escapeHtml(title)}</title>\n    <meta name="description" content="${escapeHtml(policy.summary)}" />`, "the title");
  html = replaceOnce(html, /<link rel="canonical"[^>]*>/, `<link rel="canonical" href="${url}" />`, "the canonical link");
  html = replaceOnce(html, /<meta property="og:url"[^>]*>/, `<meta property="og:url" content="${url}" />`, "og:url");
  return replaceOnce(html, /<div class="kt-launch"[^>]*><\/div>/, article, "the launch screen");
}

const SERVICES = [
  {
    name: "Explore",
    lead: "Meet people and share your world.",
    body: "Post photos, videos and voice notes on UrFeed, watch short Swip videos, follow people you know, and talk in private messages.",
  },
  {
    name: "UrMall",
    lead: "Buy and sell.",
    body: "Browse products, services, food and property from shops and individual sellers, order from them, and message a seller directly. Businesses can register and open their own shop.",
  },
  {
    name: "UrRide",
    lead: "Get moving.",
    body: "Find drivers, book rides, send parcels, and find emergency help near you. Drivers and transport companies can register their vehicles.",
  },
];

const ABOUT_STYLE = `
:root{--night:#04211b;--canopy:#0b3d33;--edge:#3f7a6a;--gold:#e8c46a;--mist:#eaf2ef;--sage:#b3cbc3}
*{box-sizing:border-box}
html{color-scheme:dark;-webkit-text-size-adjust:100%}
body{margin:0;background:var(--night);color:var(--mist);font:400 1.0625rem/1.65 Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
a{color:var(--gold)}
a:focus-visible{outline:3px solid var(--gold);outline-offset:3px;border-radius:.4rem}
.wrap{max-width:62rem;margin:0 auto;padding:0 max(1.25rem,env(safe-area-inset-left))}
.top{background:radial-gradient(120% 90% at 50% 0,#0e4c40 0,#072e26 55%,var(--night) 100%)}
.hero{display:grid;gap:2rem;padding-top:3.5rem;padding-bottom:3.5rem}
.hero img{width:7.5rem;height:7.5rem;display:block}
h1,h2,h3{font-family:Georgia,"Times New Roman",serif;font-weight:400;text-wrap:balance;margin:0}
h1{font-size:clamp(2.5rem,8vw,4rem);line-height:1.08}
h2{font-size:1.75rem;line-height:1.25}
h3{font-size:1.6rem;line-height:1.2}
.hero p{max-width:38rem;font-size:1.1875rem;margin:1.1rem 0 0}
.open{display:inline-block;margin-top:1.75rem;padding:.8rem 1.75rem;border-radius:999px;background:var(--gold);color:var(--night);font-weight:700;text-decoration:none}
.open:hover{background:#f2d68e}
.services{display:grid;padding-top:.5rem;padding-bottom:1rem}
.service{display:grid;gap:.35rem 3rem;padding:1.75rem 0;border-top:1px solid rgba(63,122,106,.55)}
.service strong{display:block;font-weight:600}
.service p{margin:.25rem 0 0;color:var(--sage);max-width:40rem}
.plain>div{border-top:1px solid rgba(63,122,106,.55);padding:2.25rem 0}
.plain p{max-width:42rem;color:var(--sage);margin:.8rem 0 0}
footer{border-top:1px solid rgba(63,122,106,.55);color:var(--sage);font-size:.9375rem}
footer .wrap{padding-top:1.75rem;padding-bottom:max(2.5rem,env(safe-area-inset-bottom))}
footer nav{display:flex;flex-wrap:wrap;gap:.25rem 1.5rem}
footer nav a{padding:.35rem 0}
footer p{margin:1rem 0 0}
@media(min-width:44rem){.hero{grid-template-columns:auto 1fr;gap:3rem;align-items:center;padding-top:5rem;padding-bottom:5rem}.hero img{width:11rem;height:11rem}.service{grid-template-columns:11rem 1fr}}`.trim();

// A page of its own: no app code, so it opens at once and needs no sign-in.
export function aboutPageHtml() {
  const { platformName, legalBusinessName, companyNumber, registeredAddress, websiteUrl } = legalConfig;
  const url = `${websiteUrl}/about`;
  const services = SERVICES.map(({ name, lead, body }) => (
    `<div class="service"><h3>${escapeHtml(name)}</h3><div><strong>${escapeHtml(lead)}</strong><p>${escapeHtml(body)}</p></div></div>`
  )).join("\n        ");
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <title>About ${platformName}</title>
    <meta name="description" content="${escapeHtml(ABOUT_DESCRIPTION)}" />
    <meta name="theme-color" content="#0e4c40" />
    <link rel="canonical" href="${url}" />
    <link rel="icon" type="image/png" href="/icons/kunthai-192.png" />
    <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="${platformName}" />
    <meta property="og:title" content="About ${platformName}" />
    <meta property="og:description" content="${escapeHtml(ABOUT_DESCRIPTION)}" />
    <meta property="og:url" content="${url}" />
    <meta property="og:image" content="${websiteUrl}/icons/kunthai-512.png" />
    <style>${ABOUT_STYLE}</style>
  </head>
  <body>
    <main>
      <div class="top">
        <div class="wrap hero">
          <img src="/icons/kunthai-512.png" width="176" height="176" alt="${platformName} logo" />
          <div>
            <h1>${platformName}</h1>
            <p>${escapeHtml(ABOUT_DESCRIPTION)}</p>
            <a class="open" href="/">Open ${platformName}</a>
          </div>
        </div>
      </div>
      <div class="wrap services">
        ${services}
      </div>
      <div class="wrap plain">
        <div>
          <h2>Your account and your information</h2>
          <p>You can sign in to ${platformName} with a phone number, Google, Apple or Facebook. When you use one of those services, ${platformName} receives the account details you allow, such as your name, email address and profile picture, and uses them to create your account and sign you in.</p>
          <p>The <a href="/privacy">Privacy Policy</a> explains what ${platformName} collects, how it is used, and how to ask for your data or delete your account.</p>
        </div>
        <div>
          <h2>Who runs ${platformName}</h2>
          <p>${platformName} is a product of ${escapeHtml(legalBusinessName)}, a company registered in Sierra Leone (company no. ${escapeHtml(companyNumber)}).</p>
          <p>Address: ${escapeHtml(registeredAddress)}.</p>
        </div>
      </div>
    </main>
    <footer>
      <div class="wrap">
        <nav aria-label="Footer"><a href="/privacy">Privacy Policy</a><a href="/terms">Terms Of Service</a><a href="/support">Support</a></nav>
        <p>${platformName} is a product of ${escapeHtml(legalBusinessName)}.</p>
      </div>
    </footer>
  </body>
</html>
`;
}
