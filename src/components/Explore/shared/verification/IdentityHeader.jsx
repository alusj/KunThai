import { useI18n } from "../../../../i18n";
import useVerifiedIdentity from "../../../../Backend/hooks/useVerifiedIdentity";
import { badgeCategory, hasVerification, headerLines } from "../../../../Backend/services/explore/verifiedIdentityModel";
import { LinesWithEmblem } from "./IdentityEmblem";
import { ContributorMark } from "./ContributorBadge";
import VerificationBadge from "./VerificationBadge";

// The one name header for Explore (text only; the avatar stays with each
// surface). Professional accounts that show their credentials get the
// 14–11–10 header: name and sector badge, then position, then institution,
// each on its own line with ellipsis, beside their flag or small picture. Everyone else gets name (and badge)
// over @username.
//
// variant: post | swip | comment | profile | search | list
// meta: trailing text such as the post time, added to the last line.
// fallbackVerified: the surface's own `verified` flag, used until the live
// identity loads. userId: leave empty for Spaces (they keep their own badge).

const NAME = {
  post: "text-[14px] font-semibold leading-[18px] text-slate-950",
  comment: "text-[14px] font-semibold leading-[18px] text-slate-950",
  search: "text-[14px] font-semibold leading-[18px] text-slate-950",
  list: "text-[14px] font-semibold leading-[18px] text-slate-950",
  swip: "text-[14px] font-semibold leading-[18px] text-white",
  profile: "text-xl font-black leading-7 text-slate-950",
};
const USERNAME = {
  dark: "text-[11px] font-medium leading-[14px] text-white/75",
  light: "text-[11px] font-medium leading-[14px] text-slate-500",
  profile: "text-sm font-semibold text-slate-500",
};
const POSITION = {
  dark: "text-[11px] font-medium leading-[14px] text-white/85",
  light: "text-[11px] font-medium leading-[14px] text-slate-600",
  profile: "text-[13px] font-medium leading-[17px] text-slate-700",
};
const INSTITUTION = {
  dark: "text-[10px] font-normal leading-[13px] text-white/70",
  light: "text-[10px] font-normal leading-[13px] text-slate-500",
  profile: "text-[12px] font-normal leading-[16px] text-slate-500",
};

function joinMeta(text, meta) {
  return meta ? `${text} · ${meta}` : text;
}

export default function IdentityHeader({
  userId = "",
  name = "",
  username = "",
  meta = "",
  fallbackVerified = false,
  variant = "post",
  nameSuffix = null,
  className = "",
}) {
  const { t } = useI18n();
  const identity = useVerifiedIdentity(userId);
  const category = badgeCategory(identity, fallbackVerified);
  const lines = headerLines(identity, variant);
  const tone = variant === "swip" ? "dark" : variant === "profile" ? "profile" : "light";
  const badgeSize = variant === "profile" ? 20 : 14;
  const displayName = name || t("feed.profileFallback");
  const handle = username ? `@${username}` : "";

  const rows = [];
  if (lines.professional) {
    if (lines.showUsername && handle) rows.push({ key: "username", text: handle, cls: USERNAME[tone] });
    const lastIsInstitution = Boolean(lines.institution);
    rows.push({
      key: "position",
      text: lastIsInstitution ? lines.position : joinMeta(lines.position, meta),
      cls: POSITION[tone],
    });
    if (lastIsInstitution) {
      rows.push({ key: "institution", text: joinMeta(lines.institution, meta), cls: INSTITUTION[tone] });
    }
  } else if (handle || meta) {
    rows.push({ key: "username", text: handle ? joinMeta(handle, meta) : meta, cls: USERNAME[tone] });
  }

  const renderRow = (row, index) => (
    <span key={row.key} className={`block max-w-full truncate ${row.cls}`} style={{ marginTop: index === 0 && variant === "profile" ? 2 : 1 }}>
      {row.text}
    </span>
  );

  return (
    <span className={`block min-w-0 ${className}`} data-identity-header={variant}>
      <span className="flex min-w-0 items-center gap-1">
        <span className={`min-w-0 truncate ${NAME[variant] || NAME.post}`}>{displayName}</span>
        {category ? <VerificationBadge category={category} userId={hasVerification(identity) ? userId : ""} size={badgeSize} interactive={hasVerification(identity)} /> : null}
        <ContributorMark identity={identity} size={badgeSize} />
        {nameSuffix}
      </span>
      {rows.filter((row) => row.key === "username").map(renderRow)}
      {lines.professional ? (
        // A comment has one line, so no sign there.
        <LinesWithEmblem identity={lines.institution ? identity : null} size={variant === "profile" ? 32 : 24} institution={lines.institution}>
          {rows.filter((row) => row.key !== "username").map(renderRow)}
        </LinesWithEmblem>
      ) : null}
    </span>
  );
}
