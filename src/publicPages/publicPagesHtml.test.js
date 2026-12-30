import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { getLocalizedPolicies } from "../data/policies/localizedPolicies.js";
import { aboutPageHtml, escapeHtml, policyPageHtml } from "./publicPagesHtml.js";

const indexHtml = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
const vercel = JSON.parse(readFileSync(new URL("../../vercel.json", import.meta.url), "utf8"));

test("the policy pages hold every word of the policy before the app starts", () => {
  for (const id of ["privacy", "terms"]) {
    const html = policyPageHtml(indexHtml, id);
    const policy = getLocalizedPolicies("en").resolvePolicy(id);
    assert.ok(html.includes(`<h1>${escapeHtml(policy.title)}</h1>`));
    for (const section of policy.sections) {
      const known = ["id", "title", "paragraphs", "bullets", "callouts"];
      assert.deepEqual(Object.keys(section).filter((key) => !known.includes(key)), [], `${id}/${section.id} has a part this page does not write`);
      for (const words of [section.title, ...(section.paragraphs || []), ...(section.bullets || []), ...(section.callouts || [])]) {
        assert.ok(html.includes(escapeHtml(words)), `${id}: ${words.slice(0, 60)}`);
      }
    }
    assert.ok(html.includes(`<link rel="canonical" href="https://kunthai.app/${id}" />`));
    assert.ok(html.includes("/src/main.jsx"), "the app still loads");
    assert.doesNotMatch(html, /class="kt-launch"/);
  }
});

test("the about page names KunThai, says what it does and links the policies", () => {
  const html = aboutPageHtml();
  assert.match(html, /<h1>KunThai<\/h1>/);
  for (const words of ["Explore", "UrMall", "UrRide", "KAFT Limited"]) assert.ok(html.includes(words));
  for (const link of ["/privacy", "/terms", "/support"]) assert.ok(html.includes(`href="${link}"`));
  assert.doesNotMatch(html, /<script/, "it opens without the app");
});

test("the public pages are served before the app's catch-all", () => {
  const sources = vercel.rewrites.map(({ source }) => source);
  const catchAll = sources.indexOf("/((?!api/).*)");
  for (const id of ["about", "privacy", "terms"]) {
    const index = sources.indexOf(`/${id}`);
    assert.ok(index >= 0 && index < catchAll);
    assert.equal(vercel.rewrites[index].destination, `/${id}.html`);
  }
});
