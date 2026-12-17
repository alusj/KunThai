// One picture per vehicle for all of UrRide: Book a ride, Send delivery, the
// open booking sheet, fleet lists, search, Radar, profiles and the Nearby area
// map all read it from here.
//
// The pictures are the phone's own emoji (🛺 🏍️ 🚕 🚐 🚚), so iPhones show
// Apple's and Android phones their maker's. A phone whose emoji font can't
// draw one of them (🛺 is missing before Android 10) gets Google's Noto
// drawings of the whole set from /public/vehicles instead, so the set never
// mixes styles and never shows an empty box.
//
// Deliveries have their own pictures: the bike carries a delivery box, the
// keke has an open cargo tray, and a delivery car or van is 🚚. No emoji
// draws the first two, so they are always our drawings (Noto's bike and keke,
// changed), on every phone.
//
// All the pictures face left; the map mirrors them to face the way they drive.

export const VEHICLE_EMOJI = {
  keke: { emoji: "🛺", image: "/vehicles/keke.svg" },
  moto: { emoji: "🏍️", image: "/vehicles/motorcycle.svg" },
  taxi: { emoji: "🚕", image: "/vehicles/taxi.svg" },
  van: { emoji: "🚐", image: "/vehicles/van.svg" },
  truck: { emoji: "🚚", image: "/vehicles/truck.svg" },
  "delivery-bike": { emoji: "", image: "/vehicles/delivery-bike.svg" },
  "delivery-keke": { emoji: "", image: "/vehicles/delivery-keke.svg" },
};

export const EMOJI_FONT_STACK = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji","Android Emoji",sans-serif';

const TYPE_KINDS = {
  tricycle: "keke",
  keke: "keke",
  "delivery tricycle": "delivery-keke",
  motorcycle: "moto",
  motorbike: "moto",
  bike: "moto",
  okada: "moto",
  scooter: "moto",
  "delivery bike": "delivery-bike",
  car: "taxi",
  taxi: "taxi",
  van: "van",
  bus: "van",
  minibus: "van",
  "delivery van": "truck",
  truck: "truck",
};

// A delivery vehicle's picture, by its ride picture: the bike gets the box,
// the keke the cargo tray, and a car, van or anything else the 🚚.
const DELIVERY_KINDS = { moto: "delivery-bike", keke: "delivery-keke" };

// Which picture a fleet, fleet type or map operator gets. A delivery fleet
// (service "Delivery"; "Both" keeps the ride picture) gets its delivery
// picture; anything else unknown the taxi.
export function vehicleKindFor(value) {
  if (value && typeof value === "object") {
    const type = String(value.fleetType || value.fleet_type || value.type || "").trim().toLowerCase();
    const delivery = String(value.serviceCategory || value.service_category || "").trim().toLowerCase() === "delivery";
    const kind = TYPE_KINDS[type] || (VEHICLE_EMOJI[type] ? type : "taxi");
    if (delivery) return DELIVERY_KINDS[kind] || (kind.startsWith("delivery-") ? kind : "truck");
    return kind;
  }
  const type = String(value || "").trim().toLowerCase();
  return TYPE_KINDS[type] || (VEHICLE_EMOJI[type] ? type : "taxi");
}

let drawsAll = null;

// Whether this phone's emoji font draws every vehicle in colour. A missing
// emoji is drawn as a box in the text colour (black here), so a picture with
// no coloured pixel at all means the font doesn't have it. Checked once.
export function phoneDrawsVehicleEmoji() {
  if (drawsAll !== null) return drawsAll;
  if (typeof document === "undefined") return true;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 32;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return (drawsAll = true);
    context.textBaseline = "top";
    context.font = `26px ${EMOJI_FONT_STACK}`;
    drawsAll = Object.values(VEHICLE_EMOJI).filter(({ emoji }) => emoji).every(({ emoji }) => {
      context.clearRect(0, 0, 32, 32);
      context.fillStyle = "#000";
      context.fillText(emoji, 2, 2);
      const pixels = context.getImageData(0, 0, 32, 32).data;
      for (let index = 0; index < pixels.length; index += 4) {
        if (pixels[index + 3] > 64 && (pixels[index] > 48 || pixels[index + 1] > 48 || pixels[index + 2] > 48)) return true;
      }
      return false;
    });
  } catch {
    drawsAll = true;
  }
  return drawsAll;
}

// The picture as HTML, for places built outside React (map markers).
export function vehicleEmojiHtml(value, size = 26) {
  const { emoji, image } = VEHICLE_EMOJI[vehicleKindFor(value)];
  const px = Math.round(Number(size) || 26);
  if (!emoji || !phoneDrawsVehicleEmoji()) {
    return `<img src="${image}" alt="" aria-hidden="true" width="${px}" height="${px}" draggable="false" style="display:block;width:${px}px;height:${px}px">`;
  }
  return `<span aria-hidden="true" style="display:block;font-size:${px}px;line-height:1;font-family:${EMOJI_FONT_STACK.replace(/"/g, "'")}">${emoji}</span>`;
}

// Map heading (degrees, 0 = north, 90 = east) → whether to mirror the
// left-facing picture. Near north/south keeps the previous way so the
// picture doesn't flicker; with no heading it faces left.
export function mirrorForHeading(heading, previous = false) {
  const value = Number(heading);
  if (heading === null || heading === undefined || heading === "" || !Number.isFinite(value)) return previous;
  const east = Math.sin((value * Math.PI) / 180);
  if (east > 0.26) return true;
  if (east < -0.26) return false;
  return previous;
}
