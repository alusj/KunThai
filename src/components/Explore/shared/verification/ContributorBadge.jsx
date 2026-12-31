import { useState } from "react";
import { HiOutlineEyeSlash } from "react-icons/hi2";

import useVerifiedIdentity from "../../../../Backend/hooks/useVerifiedIdentity";
import { setContributorVisible } from "../../../../Backend/services/explore/verifiedIdentityService";
import { savedSessionUserId } from "../../../../Backend/services/notificationListCache";
import { showToast } from "../../../../Backend/services/toastService";
import { useI18n } from "../../../../i18n";
import CenteredModal from "../../../shared/CenteredModal";

// KunThai's thank-you to a person whose report or idea in Your Voice helped.
// Made to look nothing like a verified badge (a round seal with a tick): a
// speech bubble, for Your Voice, with a star inside, in coral, which no
// verified badge uses. Never put a tick in it, nor a light bulb: beside a name
// that is so small it reads as a warning "!". Colours are inline so the dark
// theme leaves them alone.
export const CONTRIBUTOR_COLOR = "#E8563A";

export function ContributorBadgeIcon({ size = 14, title = "", className = "" }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      role="img"
      aria-label={title || undefined}
      aria-hidden={title ? undefined : true}
      className={`flex-none ${className}`}
      style={{ display: "inline-block", verticalAlign: "middle" }}
    >
      <path d="M6 1.5h12A4.5 4.5 0 0 1 22.5 6v8.2a4.5 4.5 0 0 1-4.5 4.5h-5.6L7 23.1c-.6.5-1.4.1-1.4-.7v-3.7A4.5 4.5 0 0 1 1.5 14.2V6A4.5 4.5 0 0 1 6 1.5Z" fill={CONTRIBUTOR_COLOR} />
      <path d="M12.0 5.2L13.44 8.52L17.04 8.86L14.33 11.26L15.12 14.79L12.0 12.95L8.88 14.79L9.67 11.26L6.96 8.86L10.56 8.52Z" fill="#FFFFFF" stroke="#FFFFFF" strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  );
}

/** Beside a name, after the verified badge. A tap keeps opening the profile. */
export function ContributorMark({ identity, size = 14 }) {
  const { t } = useI18n();
  if (!identity?.contributor) return null;
  return <ContributorBadgeIcon size={size} title={t("contributorBadge.name")} />;
}

// Shown or hidden by the person themself. The whole row is the switch.
function VisibleSwitch({ on, onChange }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className="kt-pressable mt-4 flex w-full items-center gap-3 rounded-2xl bg-slate-100 px-4 py-3 text-start"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-black text-slate-950">{t("contributorBadge.visible")}</span>
        <span className="mt-0.5 block min-h-10 text-xs font-semibold leading-5 text-slate-600">
          {on ? t("contributorBadge.visibleOn") : t("contributorBadge.visibleOff")}
        </span>
      </span>
      <span className={`flex h-7 w-12 flex-none items-center rounded-full p-1 transition-colors duration-200 ${on ? "justify-end bg-emerald-600" : "justify-start bg-slate-400"}`}>
        <span className="h-5 w-5 rounded-full bg-[#fff] shadow" />
      </span>
    </button>
  );
}

/**
 * On the profile, with its name written out; a tap says what it means. On the
 * person's own profile it always stays, also when they hide it from people:
 * its card is where they show it again.
 */
export function ContributorPill({ userId = "" }) {
  const { t } = useI18n();
  const identity = useVerifiedIdentity(userId);
  const [open, setOpen] = useState(false);
  const own = Boolean(userId) && userId === savedSessionUserId();
  const shown = identity?.contributor === true;
  if (!shown && !(own && identity?.contributorHidden)) return null;

  function changeVisible(on) {
    setContributorVisible(userId, on).catch(() => showToast(t("contributorBadge.notSaved"), "danger"));
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-contributor-badge=""
        className="kt-pressable inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-black"
        style={{ color: CONTRIBUTOR_COLOR, boxShadow: `inset 0 0 0 1.5px ${CONTRIBUTOR_COLOR}` }}
      >
        <ContributorBadgeIcon size={15} />
        {t("contributorBadge.name")}
        {shown ? null : <HiOutlineEyeSlash className="text-sm" role="img" aria-label={t("contributorBadge.visibleOff")} />}
      </button>
      <CenteredModal open={open} onClose={() => setOpen(false)} labelledBy="contributor-badge-title" maxWidth="max-w-sm">
        <div className="text-center">
          <ContributorBadgeIcon size={56} className="mx-auto" />
          <h3 id="contributor-badge-title" className="mt-3 text-lg font-black text-slate-950">{t("contributorBadge.name")}</h3>
          <p className="mt-2 text-sm font-semibold leading-6 text-slate-600">{t("contributorBadge.about")}</p>
          <p className="mt-2 text-sm font-semibold leading-6 text-slate-600">{t("contributorBadge.notVerified")}</p>
          {own ? <VisibleSwitch on={shown} onChange={changeVisible} /> : null}
          <button type="button" onClick={() => setOpen(false)} className="mt-5 h-11 w-full rounded-full bg-slate-950 text-sm font-black text-white">
            {t("contributorBadge.close")}
          </button>
        </div>
      </CenteredModal>
    </>
  );
}
