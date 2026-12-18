import VehicleEmoji from "./VehicleEmoji";

// The fleet's vehicle picture (VehicleEmoji, the same one Book a ride, Send
// delivery and the Nearby area map use), in a small round tile next to a
// fleet's name on its cards so the type reads at a glance.
export default function FleetTypeIcon({ fleet, size = 15, className = "" }) {
  return (
    <span
      aria-hidden="true"
      data-fleet-type-icon={String(fleet?.fleetType || "").toLowerCase() || undefined}
      className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 ${className}`}
    >
      <VehicleEmoji vehicle={fleet} size={size + 3} />
    </span>
  );
}
