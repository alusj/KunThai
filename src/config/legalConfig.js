// These values must be reviewed and completed by a qualified lawyer before public launch.
//
// KunThai is one brand of KAFT Limited, the registered company (Sierra Leone,
// company no. SL-2026-127026). KAFT Limited is the party to the Terms and is
// responsible for personal data; "KunThai" stays the product name everywhere.
//
// The registered address comes from the Certificate of Registration and can
// be overridden with VITE_LEGAL_REGISTERED_ADDRESS. Governing law and dispute
// jurisdiction are NOT guessed here: the owner sets them through build-time
// environment values (VITE_LEGAL_GOVERNING_LAW, VITE_LEGAL_DISPUTE_JURISDICTION).
// While a value is empty, every screen hides the line that would show it.
//
// Exactly `import.meta.env.VITE_...`, so the build fills in that one value:
// reading `import.meta.env` any other way copies every VITE_ setting into the
// public files. The try only covers Node, where import.meta.env is undefined.
function configured(read) {
  try {
    return String(read() || "").trim();
  } catch {
    return "";
  }
}

export const legalConfig = {
  platformName: "KunThai",
  legalBusinessName: "KAFT Limited",
  companyNumber: "SL-2026-127026",
  supportEmail: "support@kunthai.app",
  privacyEmail: "privacy@kunthai.app",
  copyrightEmail: "copyright@kunthai.app",
  lawEnforcementEmail: "legal@kunthai.app",
  registeredAddress: configured(() => import.meta.env.VITE_LEGAL_REGISTERED_ADDRESS) || "KAFT Limited, 26A Grassfield, Lumley, Freetown, Sierra Leone",
  governingLaw: configured(() => import.meta.env.VITE_LEGAL_GOVERNING_LAW),
  disputeJurisdiction: configured(() => import.meta.env.VITE_LEGAL_DISPUTE_JURISDICTION),
  websiteUrl: "https://kunthai.app",
  deletionRequestUrl: "https://kunthai.app/policy-center/account-deletion",
  minimumAge: 13,
  policyVersion: "2.2",
  effectiveDate: "August 7, 2026",
  lastUpdated: "January 1, 2027",
  deletionProcessingTimeframe: "within 30 days after identity verification, unless a longer period is required or permitted by applicable law",
};

export function isResolvedLegalValue(value) {
  return Boolean(value && !String(value).startsWith("["));
}
