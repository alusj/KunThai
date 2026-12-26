const COUNTRY_STORAGE_KEY = "kunthai.activeCountryIso";

// KunThai is global: no market is "the" default. When nothing says where the
// person is (no account country, no saved choice, no recognisable device time
// zone) the app uses the international fallback — US dollar pricing and the
// +1 format — never one launch market's currency or phone format.
export const DEFAULT_COUNTRY_ISO = "US";

import { getEmergencyContacts } from "./emergencyContacts.js";
import { Metadata } from "libphonenumber-js/core";
import phoneMetadata from "libphonenumber-js/min/metadata";
import { INTERNATIONAL_COUNTRY_DIALING_PROFILES } from "./internationalCountryDialingProfiles.js";
import { TIMEZONE_COUNTRIES } from "./timezoneCountries.js";
import { hasCountryChoice, pickTravelCountry, readDetectedCountry, rememberDetectedCountry } from "./countryChoice.js";

const CURATED_GLOBAL_COUNTRY_PROFILES = [
  {
    name: "Sierra Leone",
    iso2: "SL",
    aliases: ["salone"],
    dialCode: "+232",
    flag: { direction: "horizontal", colors: ["#1eb53a", "#ffffff", "#0072c6"] },
    placeholder: "00 000 000",
    minLength: 8,
    maxLength: 8,
    currency: { code: "SLE", name: "Sierra Leonean Leone", symbol: "Le" },
    locale: "en-SL",
    cityPlaceholder: "Freetown",
    popularArea: "Lumley, Freetown",
    addressExample: "15 Siaka Stevens Street",
    mapCenter: { lat: 8.4657, lng: -13.2317, label: "Freetown, Sierra Leone" },
    nearbyCountries: ["LR", "GN"],
    // Same numbers as emergencyContacts.js, which the emergency card reads.
    emergency: {
      police: ["900"],
      ambulance: ["117"],
      fire: ["999"],
      notes: "",
    },
  },
  {
    name: "Nigeria",
    iso2: "NG",
    aliases: ["naija"],
    dialCode: "+234",
    flag: { direction: "vertical", colors: ["#008751", "#ffffff", "#008751"] },
    placeholder: "000 000 0000",
    minLength: 10,
    maxLength: 10,
    currency: { code: "NGN", name: "Nigerian Naira", symbol: "₦" },
    locale: "en-NG",
    cityPlaceholder: "Lagos",
    popularArea: "Ikeja, Lagos",
    addressExample: "12 Allen Avenue",
    mapCenter: { lat: 6.5244, lng: 3.3792, label: "Lagos, Nigeria" },
    nearbyCountries: ["BJ", "NE"],
    emergency: {
      police: ["112", "199"],
      ambulance: ["112"],
      fire: ["112"],
      notes: "112 is used as a national emergency number for police, medical, and fire response.",
    },
  },
  {
    name: "Ghana",
    iso2: "GH",
    aliases: [],
    dialCode: "+233",
    flag: { direction: "horizontal", colors: ["#ce1126", "#fcd116", "#006b3f"] },
    placeholder: "00 000 0000",
    minLength: 9,
    maxLength: 9,
    currency: { code: "GHS", name: "Ghanaian Cedi", symbol: "GH₵" },
    locale: "en-GH",
    cityPlaceholder: "Accra",
    popularArea: "Osu, Accra",
    addressExample: "Oxford Street, Osu",
    mapCenter: { lat: 5.6037, lng: -0.187, label: "Accra, Ghana" },
    nearbyCountries: ["CI", "BF", "TG"],
    emergency: {
      police: ["191", "112", "18555"],
      ambulance: ["193", "112"],
      fire: ["192", "112"],
      notes: "Ghana also supports 112 as a general emergency response number.",
    },
  },
  {
    name: "Liberia",
    iso2: "LR",
    aliases: [],
    dialCode: "+231",
    flag: { direction: "horizontal", colors: ["#bf0a30", "#ffffff", "#bf0a30", "#ffffff", "#bf0a30"] },
    placeholder: "00 000 0000",
    minLength: 9,
    maxLength: 9,
    currency: { code: "LRD", name: "Liberian Dollar", symbol: "L$" },
    locale: "en-LR",
    cityPlaceholder: "Monrovia",
    popularArea: "Sinkor, Monrovia",
    addressExample: "Broad Street",
    mapCenter: { lat: 6.3156, lng: -10.8074, label: "Monrovia, Liberia" },
    nearbyCountries: ["SL", "GN", "CI"],
    emergency: {
      police: ["911"],
      ambulance: ["911"],
      fire: ["911"],
      notes: "911 is the primary emergency number currently listed for Liberia.",
    },
  },
  {
    name: "Guinea",
    iso2: "GN",
    aliases: ["guinee"],
    dialCode: "+224",
    flag: { direction: "vertical", colors: ["#ce1126", "#fcd116", "#009460"] },
    placeholder: "000 000 000",
    minLength: 9,
    maxLength: 9,
    currency: { code: "GNF", name: "Guinean Franc", symbol: "FG" },
    locale: "fr-GN",
    cityPlaceholder: "Conakry",
    popularArea: "Kaloum, Conakry",
    addressExample: "Kaloum, Conakry",
    mapCenter: { lat: 9.6412, lng: -13.5784, label: "Conakry, Guinea" },
    nearbyCountries: ["SL", "LR", "CI", "GW", "SN", "ML"],
    emergency: {
      police: ["117"],
      ambulance: ["442020"],
      fire: ["18"],
      notes: "Confirm local emergency access with nearby authorities when possible.",
    },
  },
  {
    name: "Ivory Coast",
    iso2: "CI",
    aliases: ["cote d'ivoire", "côte d'ivoire", "cote divoire", "côte divoire"],
    dialCode: "+225",
    flag: { direction: "vertical", colors: ["#f77f00", "#ffffff", "#009e60"] },
    placeholder: "00 00 00 0000",
    minLength: 10,
    maxLength: 10,
    currency: { code: "XOF", name: "West African CFA Franc", symbol: "CFA" },
    locale: "fr-CI",
    cityPlaceholder: "Abidjan",
    popularArea: "Plateau, Abidjan",
    addressExample: "Plateau, Abidjan",
    mapCenter: { lat: 5.3599, lng: -4.0083, label: "Abidjan, Ivory Coast" },
    nearbyCountries: ["LR", "GN", "BF", "ML", "GH"],
    emergency: {
      police: ["111", "170"],
      ambulance: ["185"],
      fire: ["180"],
      notes: "Use the service-specific number that matches the emergency.",
    },
  },
  {
    name: "Senegal",
    iso2: "SN",
    aliases: ["senegal"],
    dialCode: "+221",
    flag: { direction: "vertical", colors: ["#00853f", "#fdef42", "#e31b23"] },
    placeholder: "00 000 0000",
    minLength: 9,
    maxLength: 9,
    currency: { code: "XOF", name: "West African CFA Franc", symbol: "CFA" },
    locale: "fr-SN",
    cityPlaceholder: "Dakar",
    popularArea: "Plateau, Dakar",
    addressExample: "Avenue Cheikh Anta Diop",
    mapCenter: { lat: 14.7167, lng: -17.4677, label: "Dakar, Senegal" },
    nearbyCountries: ["GM", "GN", "GW", "ML", "MR"],
    emergency: {
      police: ["17"],
      ambulance: ["15"],
      fire: ["18"],
      notes: "Service-specific emergency numbers are commonly used.",
    },
  },
  {
    name: "The Gambia",
    iso2: "GM",
    aliases: ["gambia"],
    dialCode: "+220",
    flag: { direction: "horizontal", colors: ["#ce1126", "#ffffff", "#0c1c8c", "#ffffff", "#3a7728"] },
    placeholder: "000 0000",
    minLength: 7,
    maxLength: 7,
    currency: { code: "GMD", name: "Gambian Dalasi", symbol: "D" },
    locale: "en-GM",
    cityPlaceholder: "Banjul",
    popularArea: "Serrekunda",
    addressExample: "Kairaba Avenue",
    mapCenter: { lat: 13.4549, lng: -16.579, label: "Banjul, The Gambia" },
    nearbyCountries: ["SN"],
    emergency: {
      police: ["117"],
      ambulance: ["116"],
      fire: ["118"],
      notes: "Use the specific service number for faster routing.",
    },
  },
  {
    name: "Mali",
    iso2: "ML",
    aliases: [],
    dialCode: "+223",
    flag: { direction: "vertical", colors: ["#14b53a", "#fcd116", "#ce1126"] },
    placeholder: "00 00 00 00",
    minLength: 8,
    maxLength: 8,
    currency: { code: "XOF", name: "West African CFA Franc", symbol: "CFA" },
    locale: "fr-ML",
    cityPlaceholder: "Bamako",
    popularArea: "ACI 2000, Bamako",
    addressExample: "ACI 2000, Bamako",
    mapCenter: { lat: 12.6392, lng: -8.0029, label: "Bamako, Mali" },
    nearbyCountries: ["SN", "MR", "GN", "CI", "BF", "NE"],
    emergency: {
      police: ["17"],
      ambulance: ["15"],
      fire: ["18"],
      notes: "Confirm regional emergency response numbers when travelling outside major cities.",
    },
  },
  {
    name: "Burkina Faso",
    iso2: "BF",
    aliases: [],
    dialCode: "+226",
    flag: { direction: "horizontal", colors: ["#ef2b2d", "#009e49"] },
    placeholder: "00 00 00 00",
    minLength: 8,
    maxLength: 8,
    currency: { code: "XOF", name: "West African CFA Franc", symbol: "CFA" },
    locale: "fr-BF",
    cityPlaceholder: "Ouagadougou",
    popularArea: "Zone du Bois, Ouagadougou",
    addressExample: "Avenue Kwame Nkrumah",
    mapCenter: { lat: 12.3714, lng: -1.5197, label: "Ouagadougou, Burkina Faso" },
    nearbyCountries: ["ML", "NE", "BJ", "TG", "GH", "CI"],
    emergency: {
      police: ["17"],
      ambulance: ["112"],
      fire: ["18"],
      notes: "112 may connect emergency assistance where supported.",
    },
  },
  {
    name: "Benin",
    iso2: "BJ",
    aliases: [],
    dialCode: "+229",
    flag: { direction: "vertical", colors: ["#008751", "#fcd116", "#e8112d"] },
    placeholder: "01 00 00 00 00",
    minLength: 10,
    maxLength: 10,
    currency: { code: "XOF", name: "West African CFA Franc", symbol: "CFA" },
    locale: "fr-BJ",
    cityPlaceholder: "Cotonou",
    popularArea: "Cadjehoun, Cotonou",
    addressExample: "Avenue Steinmetz",
    mapCenter: { lat: 6.3703, lng: 2.3912, label: "Cotonou, Benin" },
    nearbyCountries: ["TG", "BF", "NE", "NG"],
    emergency: {
      police: ["117"],
      ambulance: ["118"],
      fire: ["118"],
      notes: "Use local contacts as a backup when moving outside main service areas.",
    },
  },
  {
    name: "Togo",
    iso2: "TG",
    aliases: [],
    dialCode: "+228",
    flag: { direction: "horizontal", colors: ["#006a4e", "#ffce00", "#006a4e", "#ffce00", "#006a4e"] },
    placeholder: "00 00 00 00",
    minLength: 8,
    maxLength: 8,
    currency: { code: "XOF", name: "West African CFA Franc", symbol: "CFA" },
    locale: "fr-TG",
    cityPlaceholder: "Lome",
    popularArea: "Tokoin, Lome",
    addressExample: "Boulevard du 13 Janvier",
    mapCenter: { lat: 6.1725, lng: 1.2314, label: "Lome, Togo" },
    nearbyCountries: ["GH", "BJ", "BF"],
    emergency: {
      police: ["117"],
      ambulance: ["8200"],
      fire: ["118"],
      notes: "Emergency availability can vary by network and region.",
    },
  },
  {
    name: "Niger",
    iso2: "NE",
    aliases: [],
    dialCode: "+227",
    flag: { direction: "horizontal", colors: ["#e05206", "#ffffff", "#0db02b"] },
    placeholder: "00 00 00 00",
    minLength: 8,
    maxLength: 8,
    currency: { code: "XOF", name: "West African CFA Franc", symbol: "CFA" },
    locale: "fr-NE",
    cityPlaceholder: "Niamey",
    popularArea: "Plateau, Niamey",
    addressExample: "Plateau, Niamey",
    mapCenter: { lat: 13.5116, lng: 2.1254, label: "Niamey, Niger" },
    nearbyCountries: ["NG", "BJ", "BF", "ML"],
    emergency: {
      police: ["17"],
      ambulance: ["15"],
      fire: ["18"],
      notes: "Use the nearest police, clinic, or fire station in addition to emergency calls where needed.",
    },
  },
  {
    name: "Guinea-Bissau",
    iso2: "GW",
    aliases: ["guinea bissau"],
    dialCode: "+245",
    flag: { direction: "vertical", colors: ["#ce1126", "#fcd116", "#009e49"] },
    placeholder: "000 000 000",
    minLength: 9,
    maxLength: 9,
    currency: { code: "XOF", name: "West African CFA Franc", symbol: "CFA" },
    locale: "pt-GW",
    cityPlaceholder: "Bissau",
    popularArea: "Bissau Velho, Bissau",
    addressExample: "Avenida Amilcar Cabral",
    mapCenter: { lat: 11.8636, lng: -15.5977, label: "Bissau, Guinea-Bissau" },
    nearbyCountries: ["SN", "GN"],
    emergency: {
      police: ["117"],
      ambulance: ["119"],
      fire: ["118"],
      notes: "Confirm emergency service availability with local authorities where possible.",
    },
  },
  {
    name: "Cape Verde",
    iso2: "CV",
    aliases: ["cabo verde"],
    dialCode: "+238",
    flag: { direction: "horizontal", colors: ["#003893", "#003893", "#ffffff", "#cf2027", "#ffffff", "#003893"] },
    placeholder: "000 00 00",
    minLength: 7,
    maxLength: 7,
    currency: { code: "CVE", name: "Cape Verdean Escudo", symbol: "$" },
    locale: "pt-CV",
    cityPlaceholder: "Praia",
    popularArea: "Plateau, Praia",
    addressExample: "Achada Santo Antonio",
    mapCenter: { lat: 14.933, lng: -23.5133, label: "Praia, Cape Verde" },
    nearbyCountries: ["SN", "GM", "GW"],
    emergency: {
      police: ["132"],
      ambulance: ["130"],
      fire: ["131"],
      notes: "Use the specific service number for police, medical, or fire assistance.",
    },
  },
  {
    name: "Mauritania",
    iso2: "MR",
    aliases: ["mauritanie"],
    dialCode: "+222",
    flag: { direction: "horizontal", colors: ["#d01c1f", "#00a95c", "#d01c1f"] },
    placeholder: "00 00 00 00",
    minLength: 8,
    maxLength: 8,
    currency: { code: "MRU", name: "Mauritanian Ouguiya", symbol: "UM" },
    locale: "fr-MR",
    cityPlaceholder: "Nouakchott",
    popularArea: "Tevragh Zeina, Nouakchott",
    addressExample: "Tevragh Zeina",
    mapCenter: { lat: 18.0735, lng: -15.9582, label: "Nouakchott, Mauritania" },
    nearbyCountries: ["SN", "ML"],
    emergency: {
      police: ["117"],
      ambulance: ["101"],
      fire: ["118"],
      notes: "Keep nearby local authority and hospital contacts as backup.",
    },
  },
  {
    name: "South Africa",
    iso2: "ZA",
    aliases: ["rsa"],
    dialCode: "+27",
    flag: { direction: "horizontal", colors: ["#007a4d", "#ffb612", "#000000", "#ffffff", "#de3831", "#002395"] },
    placeholder: "00 000 0000",
    minLength: 9,
    maxLength: 9,
    currency: { code: "ZAR", name: "South African Rand", symbol: "R" },
    locale: "en-ZA",
    cityPlaceholder: "Johannesburg",
    popularArea: "Sandton, Johannesburg",
    addressExample: "5th Street, Sandton",
    mapCenter: { lat: -26.2041, lng: 28.0473, label: "Johannesburg, South Africa" },
    nearbyCountries: ["BW", "NA", "ZW", "MZ"],
  },
  {
    name: "Kenya",
    iso2: "KE",
    aliases: [],
    dialCode: "+254",
    flag: { direction: "horizontal", colors: ["#000000", "#ffffff", "#bb0000", "#ffffff", "#006600"] },
    placeholder: "000 000000",
    minLength: 9,
    maxLength: 9,
    currency: { code: "KES", name: "Kenyan Shilling", symbol: "KSh" },
    locale: "en-KE",
    cityPlaceholder: "Nairobi",
    popularArea: "Westlands, Nairobi",
    addressExample: "Moi Avenue",
    mapCenter: { lat: -1.2921, lng: 36.8219, label: "Nairobi, Kenya" },
    nearbyCountries: ["UG", "TZ", "ET", "SO"],
  },
  {
    name: "United States",
    iso2: "US",
    aliases: ["usa", "america", "united states of america"],
    dialCode: "+1",
    flag: { direction: "horizontal", colors: ["#b22234", "#ffffff", "#b22234", "#ffffff", "#b22234", "#ffffff", "#b22234"] },
    placeholder: "000 000 0000",
    minLength: 10,
    maxLength: 10,
    currency: { code: "USD", name: "US Dollar", symbol: "$" },
    locale: "en-US",
    cityPlaceholder: "New York",
    popularArea: "Brooklyn, New York",
    addressExample: "350 5th Avenue",
    mapCenter: { lat: 40.7128, lng: -74.006, label: "New York, United States" },
    nearbyCountries: ["CA", "MX"],
  },
  {
    name: "Canada",
    iso2: "CA",
    aliases: [],
    dialCode: "+1",
    flag: { direction: "vertical", colors: ["#d52b1e", "#ffffff", "#d52b1e"] },
    placeholder: "000 000 0000",
    minLength: 10,
    maxLength: 10,
    currency: { code: "CAD", name: "Canadian Dollar", symbol: "C$" },
    locale: "en-CA",
    cityPlaceholder: "Toronto",
    popularArea: "Downtown Toronto",
    addressExample: "100 Queen Street West",
    mapCenter: { lat: 43.6532, lng: -79.3832, label: "Toronto, Canada" },
    nearbyCountries: ["US"],
  },
  {
    name: "United Kingdom",
    iso2: "GB",
    aliases: ["uk", "great britain", "britain"],
    dialCode: "+44",
    flag: { direction: "horizontal", colors: ["#012169", "#ffffff", "#c8102e", "#ffffff", "#012169"] },
    placeholder: "0000 000000",
    minLength: 10,
    maxLength: 10,
    currency: { code: "GBP", name: "Pound Sterling", symbol: "GBP" },
    locale: "en-GB",
    cityPlaceholder: "London",
    popularArea: "Central London",
    addressExample: "10 Downing Street",
    mapCenter: { lat: 51.5072, lng: -0.1276, label: "London, United Kingdom" },
    nearbyCountries: ["IE", "FR"],
  },
  {
    name: "France",
    iso2: "FR",
    aliases: [],
    dialCode: "+33",
    flag: { direction: "vertical", colors: ["#0055a4", "#ffffff", "#ef4135"] },
    placeholder: "0 00 00 00 00",
    minLength: 9,
    maxLength: 9,
    currency: { code: "EUR", name: "Euro", symbol: "EUR" },
    locale: "fr-FR",
    cityPlaceholder: "Paris",
    popularArea: "Paris Centre",
    addressExample: "Avenue des Champs-Elysees",
    mapCenter: { lat: 48.8566, lng: 2.3522, label: "Paris, France" },
    nearbyCountries: ["BE", "DE", "ES", "IT", "GB"],
  },
  {
    name: "Germany",
    iso2: "DE",
    aliases: ["deutschland"],
    dialCode: "+49",
    flag: { direction: "horizontal", colors: ["#000000", "#dd0000", "#ffce00"] },
    placeholder: "000 0000000",
    minLength: 10,
    maxLength: 11,
    currency: { code: "EUR", name: "Euro", symbol: "EUR" },
    locale: "de-DE",
    cityPlaceholder: "Berlin",
    popularArea: "Mitte, Berlin",
    addressExample: "Unter den Linden",
    mapCenter: { lat: 52.52, lng: 13.405, label: "Berlin, Germany" },
    nearbyCountries: ["FR", "NL", "PL", "CH", "AT"],
  },
  {
    name: "Brazil",
    iso2: "BR",
    aliases: ["brasil"],
    dialCode: "+55",
    flag: { direction: "horizontal", colors: ["#009c3b", "#ffdf00", "#002776"] },
    placeholder: "00 00000 0000",
    minLength: 10,
    maxLength: 11,
    currency: { code: "BRL", name: "Brazilian Real", symbol: "R$" },
    locale: "pt-BR",
    cityPlaceholder: "Sao Paulo",
    popularArea: "Centro, Sao Paulo",
    addressExample: "Avenida Paulista",
    mapCenter: { lat: -23.5558, lng: -46.6396, label: "Sao Paulo, Brazil" },
    nearbyCountries: ["AR", "UY", "PY", "BO", "PE", "CO"],
  },
  {
    name: "India",
    iso2: "IN",
    aliases: [],
    dialCode: "+91",
    flag: { direction: "horizontal", colors: ["#ff9933", "#ffffff", "#138808"] },
    placeholder: "00000 00000",
    minLength: 10,
    maxLength: 10,
    currency: { code: "INR", name: "Indian Rupee", symbol: "INR" },
    locale: "en-IN",
    cityPlaceholder: "Mumbai",
    popularArea: "Bandra, Mumbai",
    addressExample: "Bandra West",
    mapCenter: { lat: 19.076, lng: 72.8777, label: "Mumbai, India" },
    nearbyCountries: ["PK", "BD", "NP", "LK"],
  },
  {
    name: "United Arab Emirates",
    iso2: "AE",
    aliases: ["uae", "emirates"],
    dialCode: "+971",
    flag: { direction: "horizontal", colors: ["#00732f", "#ffffff", "#000000", "#ff0000"] },
    placeholder: "00 000 0000",
    minLength: 9,
    maxLength: 9,
    currency: { code: "AED", name: "UAE Dirham", symbol: "AED" },
    locale: "en-AE",
    cityPlaceholder: "Dubai",
    popularArea: "Deira, Dubai",
    addressExample: "Sheikh Zayed Road",
    mapCenter: { lat: 25.2048, lng: 55.2708, label: "Dubai, United Arab Emirates" },
    nearbyCountries: ["SA", "OM", "QA"],
  },
  {
    name: "Japan",
    iso2: "JP",
    aliases: ["nippon"],
    dialCode: "+81",
    flag: { direction: "horizontal", colors: ["#ffffff", "#bc002d", "#ffffff"] },
    placeholder: "00 0000 0000",
    minLength: 10,
    maxLength: 10,
    currency: { code: "JPY", name: "Japanese Yen", symbol: "JPY" },
    locale: "ja-JP",
    cityPlaceholder: "Tokyo",
    popularArea: "Shibuya, Tokyo",
    addressExample: "Shibuya Crossing",
    mapCenter: { lat: 35.6762, lng: 139.6503, label: "Tokyo, Japan" },
    nearbyCountries: ["KR", "CN"],
  },
  {
    name: "Australia",
    iso2: "AU",
    aliases: [],
    dialCode: "+61",
    flag: { direction: "horizontal", colors: ["#00008b", "#ffffff", "#ff0000", "#00008b"] },
    placeholder: "000 000 000",
    minLength: 9,
    maxLength: 9,
    currency: { code: "AUD", name: "Australian Dollar", symbol: "A$" },
    locale: "en-AU",
    cityPlaceholder: "Sydney",
    popularArea: "Sydney CBD",
    addressExample: "George Street",
    mapCenter: { lat: -33.8688, lng: 151.2093, label: "Sydney, Australia" },
    nearbyCountries: ["NZ"],
  },
  {
    name: "Thailand",
    iso2: "TH",
    aliases: ["thai"],
    dialCode: "+66",
    flag: { direction: "horizontal", colors: ["#a51931", "#ffffff", "#2d2a4a", "#ffffff", "#a51931"] },
    placeholder: "00 000 0000",
    minLength: 9,
    maxLength: 9,
    currency: { code: "THB", name: "Thai Baht", symbol: "THB" },
    locale: "th-TH",
    cityPlaceholder: "Bangkok",
    popularArea: "Sukhumvit, Bangkok",
    addressExample: "Sukhumvit Road",
    mapCenter: { lat: 13.7563, lng: 100.5018, label: "Bangkok, Thailand" },
    nearbyCountries: ["KH", "LA", "MM", "MY"],
  },
];

const CURATED_COUNTRY_ISOS = new Set(CURATED_GLOBAL_COUNTRY_PROFILES.map((profile) => profile.iso2));

function buildGenericPhonePlaceholder(maxLength) {
  if (maxLength < 7 || maxLength > 12) return "0".repeat(maxLength).replace(/(000)(?=0)/g, "$1 ");
  if (maxLength <= 7) return "000 0000";
  if (maxLength <= 8) return "00 000 000";
  if (maxLength <= 9) return "000 000 000";
  if (maxLength <= 10) return "000 000 0000";
  if (maxLength <= 11) return "000 0000 0000";
  return "000 000 000 000";
}

// Exact phone number rules for large countries that do not have a full
// curated profile above: the example shown in the box, and the shortest and
// longest national number (mobile and landline, without the country code or
// the local trunk prefix). `trunk` is the prefix dialled only inside the
// country ("0" almost everywhere, "8" in Russia); it is dropped after the
// country code. "" means national numbers are written in full.
const PHONE_PLANS = {
  AR: { placeholder: "00 0000 0000", minLength: 10, maxLength: 11, trunk: "0" },
  BD: { placeholder: "0000 000000", minLength: 8, maxLength: 10, trunk: "0" },
  CH: { placeholder: "00 000 00 00", minLength: 9, maxLength: 9, trunk: "0" },
  CN: { placeholder: "000 0000 0000", minLength: 10, maxLength: 11, trunk: "0" },
  EG: { placeholder: "00 0000 0000", minLength: 8, maxLength: 10, trunk: "0" },
  ES: { placeholder: "000 000 000", minLength: 9, maxLength: 9, trunk: "" },
  ID: { placeholder: "000 0000 0000", minLength: 8, maxLength: 12, trunk: "0" },
  // Italian numbers keep their leading zero abroad (+39 06 …).
  IT: { placeholder: "000 000 0000", minLength: 6, maxLength: 11, trunk: "" },
  KR: { placeholder: "00 0000 0000", minLength: 8, maxLength: 10, trunk: "0" },
  MX: { placeholder: "00 0000 0000", minLength: 10, maxLength: 10, trunk: "" },
  MY: { placeholder: "00 000 0000", minLength: 8, maxLength: 10, trunk: "0" },
  NL: { placeholder: "00 000 0000", minLength: 9, maxLength: 9, trunk: "0" },
  PH: { placeholder: "000 000 0000", minLength: 8, maxLength: 10, trunk: "0" },
  PK: { placeholder: "000 0000000", minLength: 9, maxLength: 10, trunk: "0" },
  PL: { placeholder: "000 000 000", minLength: 9, maxLength: 9, trunk: "" },
  RU: { placeholder: "000 000 00 00", minLength: 10, maxLength: 10, trunk: "8" },
  SA: { placeholder: "00 000 0000", minLength: 9, maxLength: 9, trunk: "0" },
  SG: { placeholder: "0000 0000", minLength: 8, maxLength: 8, trunk: "" },
  TR: { placeholder: "000 000 00 00", minLength: 10, maxLength: 10, trunk: "0" },
  VN: { placeholder: "00 000 0000", minLength: 9, maxLength: 10, trunk: "0" },
};

// Use the numbering plan's possible lengths, including non-contiguous ones.
// Do not reject newly allocated carrier prefixes or replace curated formats.
function internationalPhonePlan(country) {
  if (PHONE_PLANS[country.iso2] || !phoneMetadata.countries[country.iso2]) return null;
  const metadata = new Metadata(phoneMetadata);
  metadata.selectNumberingPlan(country.iso2);
  const plan = metadata.numberingPlan;
  if (`+${plan.callingCode()}` !== country.dialCode) return null;
  const lengths = plan.possibleLengths().filter(length => length + plan.callingCode().length <= 15);
  if (!lengths.length) return null;
  return {
    phoneLengths: lengths,
    minLength: lengths[0],
    maxLength: lengths[lengths.length - 1],
    phoneTrunk: country.iso2 === "GA" ? "" : plan.nationalPrefix() || "",
    genericPhoneRules: false,
  };
}

function buildGenericCountryProfile(country) {
  const plan = internationalPhonePlan(country);
  const dialDigits = String(country.dialCode || "").replace(/\D/g, "");
  const maxLength = country.dialCode === "+1"
    ? 10
    : Math.max(8, 15 - Math.max(1, dialDigits.length));

  return {
    name: country.name,
    iso2: country.iso2,
    aliases: [],
    dialCode: country.dialCode,
    placeholder: buildGenericPhonePlaceholder(plan?.maxLength || maxLength),
    minLength: Math.min(4, maxLength),
    maxLength,
    // No curated number plan: lengths are loose, so the trunk "0" cannot be
    // recognised by length (see stripNationalTrunkZero).
    genericPhoneRules: true,
    ...(plan && { ...plan, legacyMaxLength: maxLength }),
    ...(PHONE_PLANS[country.iso2]
      ? {
        placeholder: PHONE_PLANS[country.iso2].placeholder,
        minLength: PHONE_PLANS[country.iso2].minLength,
        maxLength: PHONE_PLANS[country.iso2].maxLength,
        genericPhoneRules: false,
        phoneTrunk: PHONE_PLANS[country.iso2].trunk,
      }
      : {}),
    currency: {
      code: country.currencyCode || "USD",
      name: country.currencyCode || "USD",
      symbol: country.currencyCode || "USD",
    },
    locale: `en-${country.iso2}`,
    cityPlaceholder: "",
    popularArea: "",
    addressExample: "",
    mapCenter: null,
    nearbyCountries: [],
  };
}

export const GLOBAL_COUNTRY_PROFILES = [
  ...CURATED_GLOBAL_COUNTRY_PROFILES,
  ...INTERNATIONAL_COUNTRY_DIALING_PROFILES
    .filter((country) => !CURATED_COUNTRY_ISOS.has(country.iso2))
    .sort((first, second) => first.name.localeCompare(second.name))
    .map(buildGenericCountryProfile),
];

const COUNTRY_BY_ISO = new Map(GLOBAL_COUNTRY_PROFILES.map((profile) => [profile.iso2, profile]));
const COUNTRY_BY_CURRENCY = new Map();

for (const profile of GLOBAL_COUNTRY_PROFILES) {
  if (!COUNTRY_BY_CURRENCY.has(profile.currency.code)) {
    COUNTRY_BY_CURRENCY.set(profile.currency.code, profile);
  }
}

// Hydrates the in-memory profiles with the database country configuration
// (kunthai_get_client_country_config). The database is the source of truth;
// the static data above is only the offline/first-paint fallback. Profiles are
// mutated in place so every module holding a reference sees the update.
export function applyCountryConfigOverrides(config) {
  const countries = Array.isArray(config?.countries) ? config.countries : [];
  let applied = 0;

  for (const entry of countries) {
    const iso2 = String(entry?.iso2 || "").toUpperCase();
    const profile = COUNTRY_BY_ISO.get(iso2);
    if (!profile) continue;

    if (entry.dialCode) profile.dialCode = entry.dialCode;
    if (entry.marketStatus) profile.marketStatus = entry.marketStatus;

    if (entry.currencyCode) {
      profile.currency = {
        code: entry.currencyCode,
        name: entry.currencyName || profile.currency?.name || entry.currencyCode,
        symbol: entry.currencySymbol || profile.currency?.symbol || entry.currencyCode,
      };
      if (!COUNTRY_BY_CURRENCY.has(entry.currencyCode)) {
        COUNTRY_BY_CURRENCY.set(entry.currencyCode, profile);
      }
    }

    if (entry.features && typeof entry.features === "object") {
      profile.features = { ...entry.features };
    }

    if (Array.isArray(entry.rideFleetTypes) || Array.isArray(entry.deliveryFleetTypes)) {
      profile.transport = {
        rideFleetTypes: entry.rideFleetTypes,
        deliveryFleetTypes: entry.deliveryFleetTypes,
      };
    }

    applied += 1;
  }

  return applied;
}

function normalizeText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9+]+/gi, " ")
    .trim()
    .toLowerCase();
}

const COUNTRY_ALIASES = new Map();
const COUNTRY_TEXT_ALIASES = new Map();

for (const profile of GLOBAL_COUNTRY_PROFILES) {
  const textKeys = [profile.name, ...(profile.aliases || [])];
  const keys = [profile.iso2, profile.dialCode, profile.currency.code, ...textKeys];

  keys.forEach((key) => {
    const normalized = normalizeText(key);
    if (normalized && !COUNTRY_ALIASES.has(normalized)) COUNTRY_ALIASES.set(normalized, profile.iso2);
  });

  textKeys.forEach((key) => {
    const normalized = normalizeText(key);
    if (normalized && !COUNTRY_TEXT_ALIASES.has(normalized)) COUNTRY_TEXT_ALIASES.set(normalized, profile.iso2);
  });
}

export function normalizeCountryIso(value) {
  if (!value) return "";

  if (typeof value === "object") {
    return normalizeCountryIso(value.iso2 || value.countryCode || value.country_code || value.country || value.name);
  }

  const raw = String(value || "").trim();
  const upper = raw.toUpperCase();
  if (COUNTRY_BY_ISO.has(upper)) return upper;
  if (COUNTRY_BY_CURRENCY.has(upper)) return COUNTRY_BY_CURRENCY.get(upper).iso2;

  const normalized = normalizeText(raw);
  const exact = COUNTRY_ALIASES.get(normalized);
  if (exact) return exact;

  // Free text such as an address. The country is written last, and one name
  // can sit inside another ("Guinea" in "Guinea-Bissau" and "Papua New
  // Guinea", "Georgia" / "Jersey" / "Mexico" in US addresses), so the name
  // that ends furthest right wins, and the longer one on a tie.
  const padded = ` ${normalized} `;
  let best = null;
  for (const [alias, iso2] of COUNTRY_TEXT_ALIASES.entries()) {
    if (alias.length <= 2) continue;
    const at = padded.lastIndexOf(` ${alias} `);
    if (at < 0) continue;
    const end = at + alias.length;
    if (!best || end > best.end || (end === best.end && alias.length > best.length)) {
      best = { iso2, end, length: alias.length };
    }
  }

  return best?.iso2 || "";
}

export function getCountryProfile(value = "") {
  return COUNTRY_BY_ISO.get(normalizeCountryIso(value)) || null;
}

function currentDeviceTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  } catch {
    return "";
  }
}

// The country of the device's time zone ("Africa/Lagos" → NG). Unlike the
// language region (en-US everywhere), a phone's time zone follows where it
// actually is, so it is a sound first guess before the person picks a country.
export function detectDeviceCountryIso(timeZone = currentDeviceTimeZone()) {
  const iso2 = TIMEZONE_COUNTRIES[String(timeZone || "")] || "";
  return COUNTRY_BY_ISO.has(iso2) ? iso2 : "";
}

export function getDefaultCountryProfile() {
  return COUNTRY_BY_ISO.get(detectDeviceCountryIso()) || COUNTRY_BY_ISO.get(DEFAULT_COUNTRY_ISO);
}

export function readStoredCountryIso() {
  if (typeof window === "undefined") return "";

  try {
    return normalizeCountryIso(window.localStorage.getItem(COUNTRY_STORAGE_KEY));
  } catch {
    return "";
  }
}

export function storeCountryContext(value) {
  const iso2 = normalizeCountryIso(value);
  if (!iso2 || typeof window === "undefined") return "";

  try {
    window.localStorage.setItem(COUNTRY_STORAGE_KEY, iso2);
  } catch {
    // Country storage is a convenience; services can still use the default.
  }

  return iso2;
}

// For background detection (GPS, reverse geocoding, loaded records): records
// where the person is, but never replaces a country they picked by hand in
// Settings. Returns the stored ISO, or "" when the hand-picked one was kept.
export function storeDetectedCountryContext(value) {
  const iso2 = normalizeCountryIso(value);
  if (!iso2) return "";
  rememberDetectedCountry(iso2);
  if (hasCountryChoice()) return "";
  return storeCountryContext(iso2);
}

// Called when the account is loaded. The account's saved country is the app's
// country, except while the phone is really in another country (see
// pickTravelCountry) and the person has not picked one by hand in Settings.
// Before this, every launch put a traveller back in their home market until
// they opened the UrRide map again.
export function restoreAccountCountryContext(value) {
  const accountIso = normalizeCountryIso(value);
  if (!accountIso) return "";
  if (!hasCountryChoice()) {
    const travelIso = pickTravelCountry({
      accountIso,
      detected: readDetectedCountry(),
      timeZoneIso: detectDeviceCountryIso(),
    });
    if (travelIso && COUNTRY_BY_ISO.has(travelIso)) return storeCountryContext(travelIso);
  }
  return storeCountryContext(accountIso);
}

// The browser's language region is deliberately NOT used as a country: most
// English devices and desktop apps report "en-US" wherever they are, and
// trusting it saved accounts in other countries as "United States". Order:
// an explicit country, the saved one (the account's country is restored into
// it on start), the device's time zone, then the international fallback.
export function getActiveCountryProfile(value = "") {
  return (
    getCountryProfile(value) ||
    getCountryProfile(readStoredCountryIso()) ||
    getDefaultCountryProfile()
  );
}

// The dial country of an already-entered international number ("+232 99 …"),
// or null. Several countries share a code (+1, +7, +44 …): the preferred
// country wins when its code matches, otherwise the longest code does.
export function getCountryFromInternationalPhone(phone = "", preferred = null) {
  const digits = String(phone || "").trim().startsWith("+") ? String(phone).replace(/\D/g, "") : "";
  if (!digits) return null;

  const preferredProfile = preferred ? getCountryProfile(preferred) : null;
  const preferredDial = preferredProfile?.dialCode.replace(/\D/g, "") || "";
  if (preferredDial && digits.startsWith(preferredDial)) return preferredProfile;

  let best = null;
  for (const profile of GLOBAL_COUNTRY_PROFILES) {
    const dial = profile.dialCode.replace(/\D/g, "");
    if (dial && digits.startsWith(dial) && (!best || dial.length > best.dial.length)) best = { profile, dial };
  }
  return best?.profile || null;
}

export function getNearbyCountryProfiles(value = "") {
  const profile = getActiveCountryProfile(value);
  return (profile.nearbyCountries || []).map((iso2) => COUNTRY_BY_ISO.get(iso2)).filter(Boolean);
}

export function getCountryCurrencyCode(value = "") {
  return getActiveCountryProfile(value).currency.code;
}

export function getCountryDialCode(value = "") {
  return getActiveCountryProfile(value).dialCode;
}

export function getCountryPhonePlaceholder(value = "", { includeDialCode = true } = {}) {
  const profile = getActiveCountryProfile(value);
  return `${includeDialCode ? `${profile.dialCode} ` : ""}${profile.placeholder}`;
}

export function getCountryPhoneDigitCount(value = "") {
  const profile = getActiveCountryProfile(value);
  return profile.maxLength;
}

// Placeholder for phone inputs: always the country code followed by the
// number pattern ("+232 00 000 000"), so an empty field already shows which
// country the number belongs to and looks like the value that will be typed
// (constrainCountryPhoneInput with { international: true }). A field that
// sits beside a country picker (PhoneCountryField) shows the code in the
// picker and drops it from its own placeholder.
export function getCountryPhoneHint(value = "") {
  return getCountryPhonePlaceholder(value, { includeDialCode: true });
}

export function getCountryAddressPlaceholder(value = "") {
  const profile = getActiveCountryProfile(value);
  return profile.popularArea || profile.addressExample || profile.cityPlaceholder;
}

// Countries whose national numbers really begin with 0 — the zero is dialled
// from abroad too (+39 06…, +242 06…), so it is never a trunk prefix.
const KEEPS_LEADING_ZERO_ISOS = new Set(["IT", "SM", "VA", "CG"]);

// Most of the world writes a local number with a leading "0" that is dropped
// after the country code (Vietnam 0912 345 678 -> +84 912 345 678). Keeping it
// produces a number no network can deliver a sign-in code to.
// Curated countries know their exact length, so one extra leading zero is the
// trunk prefix; countries on the generic plan have loose lengths, so a leading
// zero is always the trunk prefix there.
export function stripNationalTrunkZero(digits = "", country = "") {
  const value = String(digits || "");
  const iso2 = typeof country === "object" && country?.iso2 ? country.iso2 : normalizeCountryIso(country);
  const profile = COUNTRY_BY_ISO.get(iso2);
  if (!profile) return value;
  // Countries with an exact plan (PHONE_PLANS) name their trunk prefix.
  if (typeof profile.phoneTrunk === "string") {
    if (!profile.phoneTrunk || !value.startsWith(profile.phoneTrunk)) return value;
    // "0" never starts a national number in these countries, so it is always
    // the trunk prefix. Any other prefix (Russia's "8") can also be a real
    // first digit, so it is dropped only from a number one digit too long.
    const national = value.slice(profile.phoneTrunk.length);
    if (profile.phoneTrunk.startsWith("0") || (profile.phoneLengths
      ? !profile.phoneLengths.includes(value.length) && profile.phoneLengths.includes(national.length)
      : value.length === profile.maxLength + 1)) return national;
    return value;
  }
  if (!value.startsWith("0")) return value;
  if (KEEPS_LEADING_ZERO_ISOS.has(profile.iso2)) return value;
  if (profile.genericPhoneRules) return value.slice(1);
  // Benin's current ten-digit plan intentionally keeps its leading zero.
  if (profile.iso2 !== "BJ" && value.length === profile.maxLength + 1) return value.slice(1);
  return value;
}

// Sign-in and recovery must continue to accept identifiers created before
// a generic plan was replaced. Registration always uses the current plan.
export function normalizeCountryPhoneDigits(phone = "", country = "", { existingAccount = false } = {}) {
  const profile = getActiveCountryProfile(country);
  const dialDigits = profile.dialCode.replace(/\D/g, "");
  const limit = existingAccount && profile.legacyMaxLength || profile.maxLength;
  const raw = String(phone || "").trim();
  let digits = raw.replace(/\D/g, "");

  if (raw.startsWith("00") && digits.startsWith("00" + dialDigits)) {
    digits = digits.slice(dialDigits.length + 2);
  } else if (raw.startsWith("+") && digits.startsWith(dialDigits)) {
    digits = digits.slice(dialDigits.length);
  } else if (digits.startsWith(dialDigits) && digits.length > limit) {
    digits = digits.slice(dialDigits.length);
  }

  return stripNationalTrunkZero(digits, profile);
}

export function validateCountryPhone(phone = "", country = "", { required = true, existingAccount = false } = {}) {
  const profile = getActiveCountryProfile(country);
  const digits = normalizeCountryPhoneDigits(phone, profile, { existingAccount });
  const empty = digits.length === 0;
  const text = String(phone || "").trim();
  const matchingCode = !text.startsWith("+") || text.replace(/\D/g, "").startsWith(profile.dialCode.slice(1));
  const legacyLength = existingAccount && profile.legacyMaxLength && digits.length >= 4 && digits.length <= profile.legacyMaxLength;
  const possibleLength = profile.phoneLengths
    ? profile.phoneLengths.includes(digits.length)
    : digits.length >= profile.minLength && digits.length <= profile.maxLength;
  const valid = empty ? !required : matchingCode && (legacyLength || possibleLength);
  const expected = profile.minLength === profile.maxLength
    ? `${profile.maxLength}`
    : `${profile.minLength}-${profile.maxLength}`;

  return {
    valid,
    digits: digits.length,
    expected,
    profile,
    message: empty && required
      ? `Enter a ${profile.name} phone number.`
      : valid
        ? ""
        : `${profile.name} phone numbers must contain exactly ${expected} national digits.`,
  };
}

// For a field with a country code picker: the number is checked against the
// country of its own code ("+44 …" is checked as a UK number), and against
// `fallback` (the field's starting country) when it carries no code yet.
export function validateInternationalPhone(phone = "", fallback = "", options = {}) {
  const fallbackProfile = getActiveCountryProfile(fallback);
  const text = String(phone || "").trim();
  const profile = text.startsWith("+")
    ? getCountryFromInternationalPhone(text, fallbackProfile) || fallbackProfile
    : fallbackProfile;
  return validateCountryPhone(phone, profile, options);
}

// A typed or saved number in full international form, so it is shown and
// kept with its country code: "076 123 456" in Sierra Leone becomes
// "+232 76 123 456", and a number that already carries another country's
// code ("+44 7700 900123") keeps that country.
export function formatInternationalPhone(phone = "", fallback = "") {
  const text = String(phone || "").trim();
  if (!text) return "";
  const fallbackProfile = getActiveCountryProfile(fallback);
  const profile = text.startsWith("+")
    ? getCountryFromInternationalPhone(text, fallbackProfile) || fallbackProfile
    : fallbackProfile;
  // A number that doesn't fit is left as written, never cut to length, so it
  // is still checked (and asked again) as the person typed it.
  if (!validateCountryPhone(text, profile).valid) return text;
  return constrainCountryPhoneInput(text, profile, { international: true });
}

// Groups national digits the same way the country placeholder does, e.g.
// Sierra Leone "99727209" -> "99 727 209" to mirror "00 000 000".
export function formatCountryPhoneDigits(digits = "", country = "") {
  const profile = getActiveCountryProfile(country);
  const groups = String(profile.placeholder || "").split(" ").map((part) => part.length).filter(Boolean);
  const capped = String(digits).replace(/\D/g, "").slice(0, profile.maxLength);
  if (!groups.length) return capped;

  const parts = [];
  let index = 0;
  for (const size of groups) {
    if (index >= capped.length) break;
    parts.push(capped.slice(index, index + size));
    index += size;
  }
  if (index < capped.length) parts.push(capped.slice(index));
  return parts.join(" ");
}

// Format-as-you-type: strips the dial code if pasted, caps the input at the
// country's national digit count, and applies the country's digit grouping.
export function constrainCountryPhoneInput(phone = "", country = "", { international = false, existingAccount = false } = {}) {
  const profile = getActiveCountryProfile(country);
  const nationalDigits = normalizeCountryPhoneDigits(phone, profile, { existingAccount });
  const formattedNational = existingAccount && profile.legacyMaxLength && nationalDigits.length > profile.maxLength
    ? nationalDigits
    : formatCountryPhoneDigits(nationalDigits, profile);

  if (!international) {
    return formattedNational;
  }

  return formattedNational ? `${profile.dialCode} ${formattedNational}` : "";
}

export function formatCountryMoney(amount, countryOrCurrency = "", options = {}) {
  const numericAmount = Number(amount || 0);
  const directCurrency = typeof countryOrCurrency === "string" && COUNTRY_BY_CURRENCY.has(countryOrCurrency.toUpperCase())
    ? countryOrCurrency.toUpperCase()
    : "";
  const profile = directCurrency ? COUNTRY_BY_CURRENCY.get(directCurrency) : getActiveCountryProfile(countryOrCurrency);
  const currency = directCurrency || profile.currency.code;
  const locale = options.locale || (typeof document !== "undefined" && document.documentElement.lang) || profile.locale || undefined;

  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      maximumFractionDigits: options.maximumFractionDigits ?? 2,
      minimumFractionDigits: options.minimumFractionDigits,
    }).format(numericAmount);
  } catch {
    return `${currency} ${numericAmount.toLocaleString(undefined, { maximumFractionDigits: options.maximumFractionDigits ?? 2 })}`;
  }
}

function itemCountryValues(item, getter) {
  const value = typeof getter === "function" ? getter(item) : item?.country || item?.countryCode || item?.countryIso || item?.country_iso;
  if (Array.isArray(value)) return value.filter(Boolean);
  return [value].filter(Boolean);
}

function matchesProfile(values, profile) {
  return values.some((value) => normalizeCountryIso(value) === profile.iso2 || normalizeText(value) === normalizeText(profile.name));
}

export function filterCountryScopedItems(items, getter, country = "") {
  const sourceItems = Array.isArray(items) ? items : [];
  if (!sourceItems.length) {
    return { items: [], scope: "empty", country: getActiveCountryProfile(country), fallbackCountries: [] };
  }

  const activeCountry = getActiveCountryProfile(country);
  const countryAwareItems = sourceItems.filter((item) => itemCountryValues(item, getter).some((value) => normalizeCountryIso(value)));

  if (!countryAwareItems.length) {
    return { items: sourceItems, scope: "unscoped", country: activeCountry, fallbackCountries: [] };
  }

  const localItems = sourceItems.filter((item) => matchesProfile(itemCountryValues(item, getter), activeCountry));
  if (localItems.length) {
    return { items: localItems, scope: "local", country: activeCountry, fallbackCountries: [] };
  }

  const fallbackCountries = getNearbyCountryProfiles(activeCountry);
  const nearbyItems = sourceItems.filter((item) => {
    const values = itemCountryValues(item, getter);
    return fallbackCountries.some((profile) => matchesProfile(values, profile));
  });

  return {
    items: nearbyItems,
    scope: nearbyItems.length ? "nearby" : "no-country-data",
    country: activeCountry,
    fallbackCountries,
  };
}

export function getEmergencyContactsForCountry(value = "") {
  const profile = getActiveCountryProfile(value);
  return getEmergencyContacts(profile.iso2);
}

export const GLOBAL_COUNTRY_SELECT_OPTIONS = GLOBAL_COUNTRY_PROFILES.map((profile) => ({
  value: profile.iso2,
  label: profile.name,
  dialCode: profile.dialCode,
  currency: profile.currency.code,
}));
