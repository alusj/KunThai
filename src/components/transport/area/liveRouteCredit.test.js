import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url));

// Mapbox forbids changing its logo, so the files must stay as Mapbox made them.
test("the Mapbox credit shows Mapbox's own logo files and both text credits", () => {
  const files = {
    "mapbox-logo-black.svg": "3c668b94d883aaa4cd007d9a5b6665ad000155a1df30fe92fec8e29a48021afe",
    "mapbox-logo-white.svg": "5de7c30b7d06dc489e762b57cb717d3b97c440a8d1964875c6ab0deb8ba2d727",
  };
  const credit = read("./LiveRouteCredit.jsx").toString();
  for (const [name, hash] of Object.entries(files)) {
    assert.equal(createHash("sha256").update(read(`../../../../public/brand/${name}`)).digest("hex"), hash, name);
    assert.ok(credit.includes(`/brand/${name}`), name);
  }
  assert.match(credit, /mapbox\.com\/about\/maps/);
  assert.match(credit, /openstreetmap\.org\/about/);
  // On the route card, small and open, and on the map of a passenger who is
  // shown their driver's route.
  const map = read("./NearbyAreaMap.jsx").toString();
  assert.match(map, /const mapboxShown = Boolean\(routeInfo\?\.raw\?\.provider === "mapbox" /);
  assert.equal(map.match(/\{mapboxShown \? <LiveRouteCredit /g)?.length, 2);
  assert.match(read("../../shared/liveLocation/LiveLocationViewer.jsx").toString(), /provider === "mapbox" \? <LiveRouteCredit /);
});
