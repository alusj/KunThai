// Distances in the unit the roads around the person use: miles where road
// signs are in miles, kilometres everywhere else. Where the person is comes
// first (GPS), then the country of their account. Not known yet: kilometres.

import { COUNTRY_CHOICE_KEY, readDetectedCountry } from "../../data/countryChoice.js";

const METERS_PER_MILE = 1609.344;
const FEET_PER_METER = 3.28084;
const YARDS_PER_METER = 1.09361;
const ACTIVE_COUNTRY_KEY = "kunthai.activeCountryIso";

// Road distances are signed in miles in these countries and territories.
const MILE_COUNTRIES = new Set([
  "US", "GB", "LR",
  "AS", "GU", "MP", "VI", "WS",
  "AG", "AI", "BS", "BZ", "DM", "FK", "GD", "GG", "IM", "JE", "KN", "KY", "LC", "MS", "SH", "TC", "VC", "VG",
]);
// Below a mile: yards on British signs, feet elsewhere.
const FEET_COUNTRIES = new Set(["US", "LR", "AS", "GU", "MP", "VI"]);

export function unitForCountry(iso = "") {
  const code = String(iso || "").toUpperCase();
  if (!MILE_COUNTRIES.has(code)) return "km";
  return FEET_COUNTRIES.has(code) ? "mi-ft" : "mi-yd";
}

export function localDistanceUnit() {
  try {
    if (typeof window === "undefined") return "km";
    const iso = readDetectedCountry()?.iso2
      || window.localStorage.getItem(ACTIVE_COUNTRY_KEY)
      || JSON.parse(window.localStorage.getItem(COUNTRY_CHOICE_KEY) || "null")?.iso2;
    return unitForCountry(iso);
  } catch {
    return "km";
  }
}

// Right-to-left text would turn "24 km" into "km 24": these marks, unseen,
// keep a number and its unit in order.
const together = (text) => (
  typeof document !== "undefined" && document.documentElement?.dir === "rtl" ? `\u2066${text}\u2069` : text
);

/** "850 m", "1.4 km", "24 km"; "300 ft" or "400 yd", "0.9 mi", "15 mi". */
export function formatRoadDistance(meters, unit = localDistanceUnit(), { decimals = null } = {}) {
  const value = Number(meters);
  if (!Number.isFinite(value) || value <= 0) return together(unit === "km" ? "0 km" : "0 mi");
  if (unit === "km") {
    // 999.6 m is not "1000 m".
    if (Math.round(value) < 1000) return together(`${Math.round(value)} m`);
    return together(`${(value / 1000).toFixed(decimals ?? 1)} km`);
  }
  const miles = value / METERS_PER_MILE;
  if (miles < 0.19) {
    const short = unit === "mi-ft" ? value * FEET_PER_METER : value * YARDS_PER_METER;
    const step = short < 100 ? 10 : 50;
    return together(`${Math.max(step, Math.round(short / step) * step)} ${unit === "mi-ft" ? "ft" : "yd"}`);
  }
  return together(`${miles.toFixed(decimals ?? 1)} mi`);
}

/** Whole kilometres or miles, for a balance or a pack ("100 km", "62 mi"). */
export function formatWholeDistance(meters, unit = localDistanceUnit()) {
  const value = Math.max(0, Number(meters) || 0);
  const amount = unit === "km" ? value / 1000 : value / METERS_PER_MILE;
  // Something left never reads as nothing left.
  const shown = value > 0 && amount < 1 ? "<1" : String(Math.floor(amount + 1e-6));
  return together(`${shown} ${unit === "km" ? "km" : "mi"}`);
}
