import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

// The dark theme recolours bg-white and borders with !important; the glass only
// wins because it comes later at the same weight.
test("glass styles load after the dark theme", () => {
  const main = read("../main.jsx");
  assert.ok(main.indexOf("styles/glass.css") > main.indexOf("styles/appearance.css"));
});

// Live blur is recomputed for everything that moves behind it, which low-cost
// Android phones cannot afford.
test("only liquid glass blurs, and never over Swip's video", () => {
  const rules = read("./glass.css").replace(/\/\*[\s\S]*?\*\//g, "").split("}");
  const blurring = rules.filter((rule) => /backdrop-filter:\s*blur/.test(rule));
  assert.ok(blurring.length > 0);
  for (const rule of blurring) assert.match(rule, /data-kt-glass="liquid"/);
  assert.match(read("./glass.css"), /html\[data-kt-swip-open\] \.kt-glass-float \{\s*-webkit-backdrop-filter: none;/);
});
