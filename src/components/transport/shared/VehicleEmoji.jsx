import { EMOJI_FONT_STACK, VEHICLE_EMOJI, phoneDrawsVehicleEmoji, vehicleKindFor } from "./vehiclePictures";

// UrRide's vehicle picture (vehiclePictures.js): the phone's own emoji, or
// the drawing on phones that can't draw the set and for the delivery bike and
// keke, which have no emoji. `vehicle` is a fleet, a fleet type ("Tricycle",
// "car"…) or a picture kind ("keke", "moto", "delivery-bike"…).
export default function VehicleEmoji({ vehicle, size = 20, className = "" }) {
  const { emoji, image } = VEHICLE_EMOJI[vehicleKindFor(vehicle)];
  if (!emoji || !phoneDrawsVehicleEmoji()) {
    return (
      <img
        src={image}
        alt=""
        aria-hidden="true"
        width={size}
        height={size}
        draggable={false}
        className={`inline-block shrink-0 select-none ${className}`}
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`inline-block shrink-0 select-none ${className}`}
      style={{ fontSize: size, lineHeight: 1, fontFamily: EMOJI_FONT_STACK }}
    >
      {emoji}
    </span>
  );
}
