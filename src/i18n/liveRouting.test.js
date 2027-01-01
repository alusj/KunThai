import assert from "node:assert/strict";
import test from "node:test";

import { LIVE_ROUTING } from "./liveRouting.js";
import { NEARBY_QUICK } from "./nearbyQuick.js";
import { ROAD_REPORTS } from "./roadReports.js";

const LOCALES = ["en", "fr", "es", "zh", "ar", "pt", "hi", "bn", "id", "ur", "ru", "ja", "mr", "vi", "de"];

// { "add.title": "Add distance", ... }
function words(section, path = "") {
  return Object.entries(section).flatMap(([key, value]) => (
    typeof value === "string" ? [[`${path}${key}`, value]] : words(value, `${path}${key}.`)
  ));
}
const places = (text) => (text.match(/\{\w+\}/g) || []).sort();

for (const [name, sections] of Object.entries({ LIVE_ROUTING, NEARBY_QUICK, ROAD_REPORTS })) {
  test(`${name}: every language has every word and fills in the same values`, () => {
    assert.deepEqual(Object.keys(sections).sort(), [...LOCALES].sort());
    const english = words(sections.en);
    for (const locale of LOCALES) {
      const own = Object.fromEntries(words(sections[locale]));
      assert.deepEqual(Object.keys(own), english.map(([key]) => key), locale);
      for (const [key, text] of english) {
        assert.ok(own[key].trim(), `${locale}.${key} is empty`);
        assert.deepEqual(places(own[key]), places(text), `${locale}.${key}`);
      }
    }
  });
}

test("nobody is told they are subscribing: distance is bought once", () => {
  for (const [key, text] of words(LIVE_ROUTING.en)) assert.doesNotMatch(text, /subscri/i, key);
});
