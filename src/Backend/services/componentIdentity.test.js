import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import parser from "@babel/parser";
import traverseImport from "@babel/traverse";

// A component defined inside another one is a new component on every render:
// React throws its buttons away and makes new ones. On the iPhone a tap is
// dropped when something new appears while the finger is down, so the bottom
// bar, rebuilt by every badge change, now and then swallowed a tap on any
// screen (found 2026-12-26).

const traverse = traverseImport.default || traverseImport;
const SRC = fileURLToPath(new URL("../../", import.meta.url));

function screens(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return screens(path);
    return name.endsWith(".jsx") ? [path] : [];
  });
}

test("no component is defined inside another component", () => {
  const files = screens(SRC);
  assert.ok(files.length > 300, "screens were found");
  const inside = [];
  for (const file of files) {
    traverse(parser.parse(readFileSync(file, "utf8"), { sourceType: "module", plugins: ["jsx"] }), {
      JSXOpeningElement(path) {
        const { name } = path.node;
        if (name.type !== "JSXIdentifier" || !/^[A-Z]/.test(name.name)) return;
        const binding = path.scope.getBinding(name.name);
        if (!binding || binding.scope.path.isProgram()) return;
        const node = binding.path.node;
        const made = node.type === "VariableDeclarator" ? node.init : node;
        if (/Function/.test(made?.type || "")) inside.push(`${relative(SRC, file).split(sep).join("/")}:${node.loc.start.line} ${name.name}`);
      },
    });
  }
  assert.deepEqual([...new Set(inside)], [], "move it out of the component and pass what it needs as props");
});
