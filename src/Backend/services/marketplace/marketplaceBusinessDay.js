import tzLookup from "@photostructure/tz-lookup";
import { COUNTRY_PRIMARY_TIMEZONES, TIMEZONE_COUNTRIES } from "../../../data/timezoneCountries.js";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const formatters = new Map();

function zoneForPin(pin, country) {
  if (!String(pin?.latitude ?? "").trim() || !String(pin?.longitude ?? "").trim()) return "";
  const lat = Number(pin.latitude);
  const lng = Number(pin.longitude);
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180) || (lat === 0 && lng === 0)) return "";
  const zone = tzLookup(lat, lng);
  // A pin in the sea or an unrelated country can be an old location error.
  if (zone.startsWith("Etc/") || (country && TIMEZONE_COUNTRIES[zone] && TIMEZONE_COUNTRIES[zone] !== country)) return "";
  return zone;
}

// Always use the restaurant's clock, even when the customer or owner travels.
export function getMarketplaceBusinessDay(countryIso, pin, now = new Date()) {
  const country = String(countryIso || "").trim().toUpperCase();
  const fallback = COUNTRY_PRIMARY_TIMEZONES[country] || "UTC";
  for (const zone of [zoneForPin(pin, country), fallback]) {
    if (!zone) continue;
    try {
      if (!formatters.has(zone)) formatters.set(zone, new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: zone }));
      const day = WEEKDAYS.indexOf(formatters.get(zone).format(now));
      if (day !== -1) return day;
    } catch {
      // Older WebViews can lack a recently added IANA zone.
    }
  }
  return now.getUTCDay();
}
