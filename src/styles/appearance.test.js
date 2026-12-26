import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const css = readFileSync(new URL("./appearance.css", import.meta.url), "utf8");

// Profile and Space covers are inline background images over a gradient. A dark
// rule that matches inline styles by their gradient replaced the photo itself.
test("no dark theme rule picks elements by an inline gradient or picture", () => {
  const selectors = css.match(/\[style[*^$~|]?=\s*["'][^"']*(gradient|url\(|background)[^"']*["']\]/gi) || [];
  assert.deepEqual(selectors, []);
});

// The operator's "Live distance/time update" card. A "via" colour also resets
// the end colour, so after ".to-white" it would leave that corner see-through.
test("the live trip card's pale green has a dark colour, before the end colours", () => {
  const card = readFileSync(new URL("../components/transport/OperatorDashboardScreen.jsx", import.meta.url), "utf8");
  assert.match(card, /from-white via-emerald-50\/70 to-white/);
  const via = css.indexOf('html.dark [class~="via-emerald-50/70"]');
  assert.ok(via > 0 && via < css.indexOf("html.dark .to-white {"));
});
