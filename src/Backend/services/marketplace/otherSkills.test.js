import test from "node:test";
import assert from "node:assert/strict";
import { serviceSkills } from "./otherSkills.js";

test("saved skills and new entries keep order and ignore blanks and duplicates", () => {
  assert.deepEqual(serviceSkills("Catering, Lighting", " catering ، Event   design，  "), ["Catering", "Lighting", "Event design"]);
  assert.deepEqual(serviceSkills("", ",  "), []);
});
