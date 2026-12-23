import { useState } from "react";

import { useI18n } from "../../../../i18n";
import { identityEmblem, localCountryName } from "../../../../Backend/services/explore/verifiedIdentityModel";
import { emblemUrl } from "../../../../Backend/services/explore/verificationEmblem";
import { OfficialFlag } from "../../../FlagIcon";

function Picture({ src, size, alt, className }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return null;
  return (
    <img
      src={src}
      alt={alt}
      decoding="async"
      draggable={false}
      className={`flex-none bg-white object-contain ${className}`}
      style={{ width: size, height: size, borderRadius: Math.round(size / 5), boxShadow: "0 0 0 1px rgba(15, 23, 42, 0.12)" }}
      onError={() => setFailed(true)}
    />
  );
}

/**
 * The small sign beside the two professional lines: the country's flag for
 * Government, the picture they added for the other sectors. Nothing when there
 * is none, or when it cannot load. identity: { category, countryIso, emblemPath }.
 * size is the height of a picture; a flag is a little lower and wider.
 */
export default function IdentityEmblem({ identity, size = 24, institution = "", className = "" }) {
  const { t, locale } = useI18n();
  const emblem = identityEmblem(identity || {});
  if (!emblem) return null;
  if (emblem.type === "flag") {
    const label = t("verificationSectors.flagOf", { country: localCountryName(emblem.countryIso, locale) });
    return <OfficialFlag key={emblem.countryIso} code={emblem.countryIso} height={Math.round(size * 0.62)} alt={label} className={className} />;
  }
  const label = institution ? t("verificationSectors.pictureOf", { institution }) : "";
  return <Picture key={emblem.path} src={emblemUrl(emblem.path)} size={size} alt={label} className={className} />;
}

// The two lines with their sign on the left.
export function LinesWithEmblem({ identity, size = 24, institution = "", children }) {
  if (!identityEmblem(identity || {})) return children;
  return (
    <span className="flex min-w-0 items-center gap-1.5" data-identity-emblem={identity.category}>
      <IdentityEmblem identity={identity} size={size} institution={institution} />
      <span className="block min-w-0">{children}</span>
    </span>
  );
}
