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
