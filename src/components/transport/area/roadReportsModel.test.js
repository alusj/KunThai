import assert from "node:assert/strict";
import test from "node:test";

import { asRoadSignals, reportOnRoute, reportToAskAbout } from "./roadReportsModel.js";

const report = (more) => ({ id: "a", kind: "traffic", lat: 8.46, lng: -13.23, heading: 0, confirmed: false, mine: false, answered: false, expiresAt: Date.now() + 60_000, ...more });
const here = { lat: 8.4602, lng: -13.23, accuracy: 10, heading: 5 };
const LINE = [[-13.23, 8.44], [-13.23, 8.48]];

test("asks once, close by, and only about what the person can judge", () => {
  assert.equal(reportToAskAbout([report()], here)?.id, "a");
  for (const other of [{ mine: true }, { answered: true }, { lat: 8.465 }, { heading: 180 }, { expiresAt: Date.now() - 1 }]) assert.equal(reportToAskAbout([report(other)], here), null);
  assert.equal(reportToAskAbout([report()], here, new Set(["a"])), null);
  assert.equal(reportToAskAbout([report()], { ...here, accuracy: 120 }), null);
  assert.equal(reportToAskAbout([report({ kind: "accident", heading: 180 })], here)?.id, "a", "an accident is seen from both sides");
  assert.equal(reportToAskAbout([report()], { ...here, heading: null })?.id, "a");
});

test("a report on the route: how far ahead, and only the road around it", () => {
  const place = reportOnRoute(report(), LINE);
  assert.ok(Math.abs(place.aheadMeters - 2220) < 45, String(place.aheadMeters));
  assert.equal(place.segment, 0);
  const [first, last] = [place.geometry.coordinates[0], place.geometry.coordinates.at(-1)];
  assert.ok((last[1] - first[1]) * 110574 < 340);
  assert.ok(Math.abs(reportOnRoute(report(), LINE, 2000).aheadMeters - 220) < 45);
  assert.equal(reportOnRoute(report(), LINE, 2400), null, "behind them");
  assert.equal(reportOnRoute(report({ heading: 180 }), LINE), null, "the other side");
  assert.ok(reportOnRoute(report({ kind: "closed", heading: 180 }), LINE));
  assert.equal(reportOnRoute(report({ lng: -13.231 }), LINE), null, "the next street");
  assert.equal(reportOnRoute(report(), []), null);
});

test("two people make a report red, one makes it yellow", () => {
  const signals = asRoadSignals([report(), report({ id: "b", kind: "closed", confirmed: true })], (kind) => kind.toUpperCase());
  assert.deepEqual(signals.map(({ id, type, title, severity }) => [id, type, title, severity]), [["a", "traffic", "TRAFFIC", "medium"], ["b", "road_block", "CLOSED", "high"]]);
});
