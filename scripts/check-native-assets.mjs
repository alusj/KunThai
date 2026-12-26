import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { strict as assert } from "node:assert";

// Capacitor adds its own bridge files. Every file built by Vite must still
// have exactly the same contents on both platforms.
function compare(source, target) {
  for (const entry of readdirSync(source)) {
    const file = join(source, entry);
    const copy = join(target, entry);
    if (statSync(file).isDirectory()) compare(file, copy);
    else assert.ok(readFileSync(file).equals(readFileSync(copy)), `Stale asset: ${copy}`);
  }
}
assert.ok(statSync("dist/index.html").isFile());
for (const directory of ["android/app/src/main/assets/public", "ios/App/App/public"]) {
  compare("dist", directory);
  console.log(`Web assets match in ${directory}`);
}
