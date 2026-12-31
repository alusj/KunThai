import { test } from "node:test";
import assert from "node:assert/strict";
import { bearerMatches, secretMatches } from "./secretCompare.js";

test("secrets compare exactly and never match an empty expected value", () => {
  assert.equal(secretMatches("abc", "abc"), true);
  assert.equal(secretMatches("abd", "abc"), false);
  assert.equal(secretMatches("", ""), false);
  assert.equal(bearerMatches("Bearer s3cret", "s3cret"), true);
  assert.equal(bearerMatches("Bearer s3cret ", "s3cret"), false);
  assert.equal(bearerMatches("s3cret", "s3cret"), false);
  assert.equal(bearerMatches("Bearer undefined", undefined), false);
});
