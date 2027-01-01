import assert from "node:assert/strict";
import test from "node:test";

import { roadSquare, roadSteps, squareMeters, squaresOfStep, travelBearing, travelDirection, turnBetween } from "./roadSquares.js";

test("the phone and the database file a place under the same square", () => {
  // The same numbers are checked against the SQL in tests/migrations.test.mjs.
  assert.deepEqual(roadSquare({ lat: 51.5, lng: -0.12 }), { x: 130984, y: 87178 });
  assert.deepEqual(roadSquare({ lat: 89, lng: 180 }).x, 0);
  assert.ok(Math.abs(squareMeters(8.48) - 151.2) < 0.2);
});

test("directions of travel, round the whole circle", () => {
  const here = { lat: 8.48, lng: -13.23 };
  assert.equal(Math.round(travelBearing(here, { lat: 8.49, lng: -13.23 })), 0);
  assert.equal(Math.round(travelBearing(here, { lat: 8.48, lng: -13.22 })), 90);
  assert.equal(Math.round(travelBearing({ lat: -17, lng: 179.99 }, { lat: -17, lng: -179.99 })), 90, "over the date line");
  assert.deepEqual([0, 11, 12, 90, 350, 349, 348.7].map(travelDirection), [0, 0, 1, 4, 0, 0, 15]);
  assert.deepEqual([turnBetween(350, 10), turnBetween(10, 350), turnBetween(0, 180), turnBetween(90, 90)], [20, 20, 180, 0]);
});

test("a road becomes short steps, each with the squares it may lie in", () => {
  const line = [[-13.23, 8.48], [-13.23, 8.49], [-13.22, 8.49]];
  const steps = roadSteps(line);
  const length = steps.reduce((sum, step) => sum + step.meters, 0);
  assert.ok(length > 2200 && length < 2215, String(length));
  assert.ok(steps.every((step) => step.meters <= 40.01));
  assert.deepEqual([...new Set(steps.map((step) => Math.round(step.bearing)))], [0, 90]);
  for (const step of steps) {
    const squares = squaresOfStep(step);
    assert.deepEqual(squares[0], roadSquare(step));
    assert.ok(squares.length <= 2);
  }
  const part = roadSteps(line, { fromMeters: 1200, maxMeters: 300 });
  assert.ok(part[0].start > 1160 && part[0].start <= 1200 && part[part.length - 1].start < 1500, `${part[0].start} ${part[part.length - 1].start}`);
});
