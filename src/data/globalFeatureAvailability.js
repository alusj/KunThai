import { getActiveCountryProfile } from "./globalCountryProfiles.js";

export const GLOBAL_FEATURE_KEYS = Object.freeze([
  "explore",
  "urfeed",
  "swip",
  "direct_messages",
  "voice_notes",
  "media_uploads",
  "your_say",
  "urmall",
  "seller_registration",
  "transport_booking",
  "driver_registration",
  "company_registration",
  "adverts",
  "phone_authentication",
  "emergency_assistance",
]);

// Offline/first-paint fallback only. The database rows in
// kunthai_country_feature_settings are the source of truth and are hydrated
// onto each profile's `features` by countryConfigService, which overrides
// these defaults per country.
const GLOBAL_FEATURE_DEFAULTS = Object.freeze({
  explore: true,
  urfeed: true,
  swip: true,
  direct_messages: true,
  voice_notes: true,
  media_uploads: true,
  your_say: true,
  urmall: true,
  seller_registration: true,
  transport_booking: true,
  driver_registration: true,
  company_registration: true,
  adverts: true,
  phone_authentication: true,
  emergency_assistance: true,
});

function profileForContext(context = {}) {
  return getActiveCountryProfile(
    context?.countryCode ||
      context?.country_code ||
      context?.countryIso ||
      context?.country_iso ||
      context?.country ||
      context,
  );
}

export function getCountryFeatureAvailability(context = {}) {
  const profile = profileForContext(context);

  return {
    country: profile,
    features: {
      ...GLOBAL_FEATURE_DEFAULTS,
      ...(profile.features || {}),
    },
  };
}

export function isFeatureAvailable(featureKey, context = {}) {
  const { features } = getCountryFeatureAvailability(context);
  const parent = FEATURE_PARENT[featureKey];
  return Boolean(features[featureKey] && (!parent || features[parent]));
}

// Apply country settings to new requests. Existing orders, trips, account
// recovery and emergency contacts must remain accessible.
const FEATURE_PARENT = {
  urfeed: "explore", swip: "explore", direct_messages: "explore",
  seller_registration: "urmall",
};

const unavailable = {
  en: "This action is unavailable in {country}.",
  fr: "Cette action est indisponible en {country}.",
  ar: "هذا الإجراء غير متاح في {country}.",
  es: "Esta acción no está disponible en {country}.",
  zh: "此操作在{country}不可用。",
  hi: "{country} में यह कार्रवाई उपलब्ध नहीं है।",
  bn: "{country}-এ এই কাজটি উপলব্ধ নেই।",
  pt: "Esta ação não está disponível em {country}.",
  id: "Tindakan ini tidak tersedia di {country}.",
  ur: "یہ کارروائی {country} میں دستیاب نہیں ہے۔",
  ru: "Это действие недоступно в стране {country}.",
  de: "Diese Aktion ist in {country} nicht verfügbar.",
  ja: "{country}ではこの操作を利用できません。",
  mr: "{country} मध्ये ही क्रिया उपलब्ध नाही.",
  vi: "Thao tác này không khả dụng tại {country}.",
};

export function getUnavailableFeatureMessage(featureKey, context = {}) {
  const locale = globalThis.document?.documentElement?.lang || "en";
  const country = profileForContext(context);
  return (unavailable[locale] || unavailable.en).replace("{country}", country.name);
}

export function requireCountryFeature(featureKey, context = {}) {
  if (isFeatureAvailable(featureKey, context)) return;
  throw Object.assign(new Error(getUnavailableFeatureMessage(featureKey, context)), {
    code: "COUNTRY_FEATURE_UNAVAILABLE",
    featureKey,
  });
}
