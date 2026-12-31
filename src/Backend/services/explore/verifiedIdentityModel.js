// Explore verification: badge categories and how a name header is built.
// Pure functions (no React, no network) so every surface makes the same
// choice: unverified and standard accounts show @username; a professional
// account that chose to show its credentials shows position and institution
// instead (or beside the username on the profile and in search).

export const BADGE_COLORS = Object.freeze({
  standard: "#2583EF",
  government: "#9298A3",
  private: "#8952D5",
  business: "#D6A119",
  ngo: "#219653",
});

export const PROFESSIONAL_SECTORS = Object.freeze(["government", "private", "business", "ngo"]);

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isVerifiableUserId(value) {
  return UUID_PATTERN.test(String(value || ""));
}

export function normalizeIdentityRow(row = {}) {
  const category = BADGE_COLORS[row.badge_category] ? row.badge_category : null;
  return {
    userId: row.user_id || "",
    category,
    standardActive: Boolean(row.standard_active),
    professionalActive: Boolean(row.professional_active),
    showProfessional: Boolean(row.show_professional),
    displayPosition: String(row.display_position || "").trim(),
    displayInstitution: String(row.display_institution || "").trim(),
    assuranceLevel: row.assurance_level || "",
    publicUserId: row.public_user_id || "",
    countryIso: String(row.country_iso || "").toUpperCase(),
    emblemPath: String(row.emblem_path || ""),
    // A thank-you for Your Voice, apart from being verified (ContributorBadge).
    contributor: row.contributor === true,
    // Only ever true for the person themself: they have it but do not show it.
    contributorHidden: row.contributor_hidden === true,
  };
}

// Anything worth keeping about a person: a verified badge or a contributor's.
export function hasAnyBadge(identity) {
  return Boolean(identity && (identity.category || identity.contributor || identity.contributorHidden));
}

// True when the live identity is about being verified, not only a contributor's.
export function hasVerification(identity) {
  return Boolean(identity && (identity.standardActive || identity.professionalActive || !(identity.contributor || identity.contributorHidden)));
}

// The badge to draw: the live identity wins; before it loads, an existing
// `verified` flag from the surface's own data shows the standard badge.
// A contributor who was never verified has an identity too, which says nothing
// about being verified: the flag still counts for them.
export function badgeCategory(identity, fallbackVerified = false) {
  if (hasVerification(identity)) return identity.category || null;
  return fallbackVerified ? "standard" : null;
}

// variant: post | swip | comment | profile | search | list
export function headerLines(identity, variant = "post") {
  const professional = Boolean(
    identity
      && identity.showProfessional
      && PROFESSIONAL_SECTORS.includes(identity.category)
      && identity.displayPosition
      && identity.displayInstitution,
  );
  if (!professional) {
    return { professional: false, showUsername: true, position: "", institution: "" };
  }
  switch (variant) {
    case "post":
    case "swip":
      return { professional: true, showUsername: false, position: identity.displayPosition, institution: identity.displayInstitution };
    case "comment":
      return { professional: true, showUsername: false, position: identity.displayPosition, institution: "" };
    case "profile":
    case "search":
      return { professional: true, showUsername: true, position: identity.displayPosition, institution: identity.displayInstitution };
    default:
      return { professional: false, showUsername: true, position: "", institution: "" };
  }
}

// The small sign beside the two lines: the country's flag for Government, the
// picture they added for the other sectors, or nothing.
export function identityEmblem({ category, countryIso, emblemPath } = {}) {
  if (category === "government") return /^[A-Z]{2}$/.test(countryIso || "") ? { type: "flag", countryIso } : null;
  return PROFESSIONAL_SECTORS.includes(category) && emblemPath ? { type: "picture", path: emblemPath } : null;
}

export function localCountryName(iso, locale) {
  if (!iso) return "";
  try {
    return new Intl.DisplayNames([locale || "en"], { type: "region" }).of(iso) || iso;
  } catch {
    return iso;
  }
}

export function badgeLabelKey(category) {
  return BADGE_COLORS[category] ? `exploreVerification.${category}` : "";
}

export function assuranceKey(level) {
  return ["A1", "A2", "A3"].includes(level) ? `exploreVerification.assurance${level}` : "";
}
