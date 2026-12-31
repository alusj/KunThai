import useVerifiedIdentity from "../../../../Backend/hooks/useVerifiedIdentity";
import { badgeCategory, hasVerification, headerLines } from "../../../../Backend/services/explore/verifiedIdentityModel";
import { LinesWithEmblem } from "./IdentityEmblem";
import VerificationBadge from "./VerificationBadge";

// The badge alone, for layouts that keep their own name line (profile
// header, connection cards, search rows). Empty when the account is not
// verified. fallbackVerified shows the standard badge until the live
// identity loads.
// interactive={false} where a tap must keep its own meaning (picking a
// mention suggestion).
export default function UserVerificationBadge({ userId = "", fallbackVerified = false, size = 14, interactive = true, className = "" }) {
  const identity = useVerifiedIdentity(userId);
  const category = badgeCategory(identity, fallbackVerified);
  if (!category) return null;
  return <VerificationBadge category={category} userId={hasVerification(identity) ? userId : ""} size={size} interactive={interactive && hasVerification(identity)} className={className} />;
}

// Position and institution on two lines, for the profile header and search
// rows. Empty unless the person shows approved professional credentials.
export function ProfessionalCredentialLines({ userId = "", variant = "profile", className = "" }) {
  const identity = useVerifiedIdentity(userId);
  const lines = headerLines(identity, variant);
  if (!lines.professional) return null;
  const large = variant === "profile";
  return (
    <span className={`block min-w-0 ${className}`} data-professional-credentials={variant}>
      <LinesWithEmblem identity={identity} size={large ? 32 : 24} institution={lines.institution}>
        <span className={`block max-w-full truncate ${large ? "text-[13px] leading-[17px]" : "text-[11px] leading-[14px]"} font-medium text-slate-700`}>
          {lines.position}
        </span>
        <span className={`block max-w-full truncate ${large ? "text-[12px] leading-[16px]" : "text-[10px] leading-[13px]"} font-normal text-slate-500`} style={{ marginTop: 1 }}>
          {lines.institution}
        </span>
      </LinesWithEmblem>
    </span>
  );
}
