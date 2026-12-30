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

// The user could not make out the header icons (2026-12-29): every round
// button keeps a ring that stands out, on light and dark, iPhone and Android.
test("header buttons have a ring that is seen in light and dark", () => {
  const css = read("./glass.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const line = (selector) => {
    const block = css.split("}").find((rule) => rule.split("{")[0].trim() === selector);
    const [, r, g, b, alpha] = block.match(/--kt-glass-line: rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)/);
    return { colour: [r, g, b].map(Number), alpha: Number(alpha) };
  };
  const luminance = (colour) => {
    const [r, g, b] = colour.map((value) => {
      const part = value / 255;
      return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = ({ colour, alpha }, header) => {
    const seen = colour.map((value, index) => value * alpha + header[index] * (1 - alpha));
    const [light, dark] = [luminance(seen), luminance(header)].sort((a, b) => b - a);
    return (light + 0.05) / (dark + 0.05);
  };
  const lightHeader = [255, 255, 255];
  const darkHeader = [15, 23, 42];
  assert.ok(contrast(line(":root"), lightHeader) >= 3);
  assert.ok(contrast(line('html[data-kt-glass="liquid"]'), lightHeader) >= 3);
  assert.ok(contrast(line("html.dark"), darkHeader) >= 3);
  assert.ok(contrast(line('html.dark[data-kt-glass="liquid"]'), darkHeader) >= 3);
});

// "The header icon should not have any background, only rounded borders"
// (the user, 2026-12-29), on every phone.
test("header buttons have no background, only the ring", () => {
  const rules = read("./glass.css").replace(/\/\*[\s\S]*?\*\//g, "").split("}");
  const ringOnly = rules.find((rule) => /background: none !important/.test(rule));
  const [selectors] = ringOnly.split("{");
  assert.match(selectors, /\.kt-glass:not\(\.kt-glass-float, \.kt-glass-clear\)/);
  assert.match(selectors, /\.kt-premium-icon-button\.kt-glass-tint/);
  // Android and the web too, not only the iPhone's liquid glass.
  assert.doesNotMatch(selectors, /data-kt-glass/);
  // Nothing takes the ring away again.
  for (const rule of rules) {
    if (/\.kt-premium-icon-button|\.kt-glass(?![\w-])/.test(rule.split("{")[0])) assert.doesNotMatch(rule, /border(-width)?:\s*(0|none)/);
  }
});
