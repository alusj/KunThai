import assert from "node:assert/strict";
import test from "node:test";

import { peopleInPlace, peopleOnScreen } from "./peopleInPlace.js";

const people = (...keys) => keys.map((key) => ({ key, name: `old ${key}` }));
const live = (...keys) => keys.map((key) => ({ key, name: `new ${key}` }));
const keyOf = (person) => person.key;
const keys = (list) => list.map(keyOf).join("");

test("people on the screen keep their places, up to date; new ones follow", () => {
  const next = peopleInPlace(people("a", "b", "c", "d"), live("x", "c", "a", "y", "b", "d"), new Set(["b", "c"]), keyOf);
  assert.equal(keys(next), "abcxyd");
  assert.equal(next[0].name, "new a");
});

test("someone no longer listed does not vanish from the screen, and nobody is twice", () => {
  const next = peopleInPlace(people("a", "b", "c"), live("c", "x"), new Set(["b"]), keyOf);
  assert.equal(keys(next), "abcx");
  assert.equal(new Set(next.map(keyOf)).size, next.length);
});

test("a list nobody is looking at becomes the new one", () => {
  const fresh = live("x", "a");
  assert.equal(peopleInPlace(people("a", "b"), fresh, new Set(), keyOf), fresh);
  assert.equal(peopleInPlace([], fresh, new Set(["a"]), keyOf), fresh);
});

test("only cards on or near the screen count, never those of a hidden list", () => {
  const card = (person, top, height = 150) => ({ dataset: { person }, getBoundingClientRect: () => ({ top, bottom: top + height, height }) });
  const cards = [card("above", -900), card("first", -100), card("second", 300), card("soon", 900), card("far", 3000), card("hidden", 0, 0)];
  const seen = peopleOnScreen({ defaultView: { innerHeight: 800 }, querySelectorAll: () => cards });
  assert.deepEqual([...seen], ["first", "second", "soon"]);
});
