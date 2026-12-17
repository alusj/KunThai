import { test } from "node:test";
import assert from "node:assert/strict";

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { VEHICLE_EMOJI, mirrorForHeading, phoneDrawsVehicleEmoji, vehicleEmojiHtml, vehicleKindFor } from "./vehiclePictures.js";

test("every way UrRide names a vehicle gets one picture", () => {
  assert.equal(vehicleKindFor("Tricycle"), "keke");
  assert.equal(vehicleKindFor("keke"), "keke");
  assert.equal(vehicleKindFor("Motorcycle"), "moto");
  assert.equal(vehicleKindFor("bike"), "moto");
  assert.equal(vehicleKindFor("Car"), "taxi");
  assert.equal(vehicleKindFor("van"), "van");
  assert.equal(vehicleKindFor("truck"), "truck");
  assert.equal(vehicleKindFor("something new"), "taxi");
  assert.equal(vehicleKindFor({ fleet_type: "car", service_category: "transport" }), "taxi");
  assert.equal(vehicleKindFor({ type: "keke" }), "keke");
});

test("deliveries get the box bike, the cargo keke and the truck", () => {
  assert.equal(vehicleKindFor({ fleetType: "Motorcycle", serviceCategory: "Delivery" }), "delivery-bike");
  assert.equal(vehicleKindFor({ fleetType: "Tricycle", serviceCategory: "Delivery" }), "delivery-keke");
  assert.equal(vehicleKindFor({ fleetType: "Car", serviceCategory: "Delivery" }), "truck");
  assert.equal(vehicleKindFor({ fleet_type: "van", service_category: "delivery" }), "truck");
  assert.equal(vehicleKindFor({ serviceCategory: "Delivery" }), "truck");
  // The map's live operators: vehicle type plus the service their app sent.
  assert.equal(vehicleKindFor({ type: "bike", serviceCategory: "Delivery" }), "delivery-bike");
  assert.equal(vehicleKindFor({ type: "keke", serviceCategory: "Delivery" }), "delivery-keke");
  assert.equal(vehicleKindFor({ type: "bike", serviceCategory: "" }), "moto");
  // Rides and deliveries both: the ride picture.
  assert.equal(vehicleKindFor({ fleetType: "Motorcycle", serviceCategory: "Both" }), "moto");
  // The labels UrRide shows for delivery fleets.
  assert.equal(vehicleKindFor("Delivery Bike"), "delivery-bike");
  assert.equal(vehicleKindFor("Delivery Tricycle"), "delivery-keke");
  assert.equal(vehicleKindFor("Delivery Van"), "truck");
  assert.equal(vehicleKindFor({ fleetType: "Delivery Bike", serviceCategory: "Delivery" }), "delivery-bike");
  assert.equal(vehicleKindFor("delivery-keke"), "delivery-keke");
});

test("the delivery bike and keke are always drawings, never an emoji", () => {
  assert.match(vehicleEmojiHtml({ fleetType: "Motorcycle", serviceCategory: "Delivery" }, 24), /<img src="\/vehicles\/delivery-bike\.svg"[^>]*width="24"/);
  assert.match(vehicleEmojiHtml({ fleetType: "Tricycle", serviceCategory: "Delivery" }), /\/vehicles\/delivery-keke\.svg/);
  assert.match(vehicleEmojiHtml({ fleetType: "Car", serviceCategory: "Delivery" }), /🚚/);
  for (const kind of ["delivery-bike", "delivery-keke"]) {
    assert.equal(VEHICLE_EMOJI[kind].emoji, "");
    const file = fileURLToPath(new URL(`../../../../public${VEHICLE_EMOJI[kind].image}`, import.meta.url));
    assert.match(readFileSync(file, "utf8"), /viewBox="0 0 128 128"/);
  }
});

test("without a screen the phone's own emoji is used", () => {
  assert.equal(phoneDrawsVehicleEmoji(), true);
  assert.match(vehicleEmojiHtml("keke", 24), /🛺/);
  assert.match(vehicleEmojiHtml({ fleetType: "Car" }), /🚕/);
  assert.match(vehicleEmojiHtml("okada"), /🏍/);
});

test("map pictures face the way the vehicle drives", () => {
  assert.equal(mirrorForHeading(90), true);
  assert.equal(mirrorForHeading(270), false);
  assert.equal(mirrorForHeading(45), true);
  assert.equal(mirrorForHeading(0, true), true);
  assert.equal(mirrorForHeading(180, false), false);
  assert.equal(mirrorForHeading(null, true), true);
  assert.equal(mirrorForHeading(undefined), false);
});
