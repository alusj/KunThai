import { useEffect, useState } from "react";

import { useI18n } from "../../../../i18n";
import { applicationStatusKey, profileVerificationEntry } from "../../../../Backend/services/explore/exploreVerificationModel";
import { checkVerificationInvitation, fetchMyVerification } from "../../../../Backend/services/explore/exploreVerificationService";
import { MY_VERIFICATION_CHANGED_EVENT, readCachedMyVerification } from "../../../../Backend/services/explore/myVerificationCache";
import { VerificationBadgeIcon } from "../../shared/verification/VerificationBadge";

// Right side of one's own profile header: the invitation to get verified, how
// an application is doing, or the badge they hold. Verification is by
// invitation (5,000 followers, or from KunThai), so for everyone else the
// space stays empty.
export default function ProfileVerificationButton({ onOpen }) {
  const { t } = useI18n();
  const [overview, setOverview] = useState(() => readCachedMyVerification());

  useEffect(() => {
    let active = true;
    checkVerificationInvitation()
      .catch(() => false)
      .then(fetchMyVerification)
      .then((next) => { if (active && next) setOverview(next); }, () => {});
    // Answers given on the Verification screen show here at once.
    function onChanged(event) { if (event.detail) setOverview(event.detail); }
    window.addEventListener(MY_VERIFICATION_CHANGED_EVENT, onChanged);
    return () => {
      active = false;
      window.removeEventListener(MY_VERIFICATION_CHANGED_EVENT, onChanged);
    };
  }, []);

  const entry = profileVerificationEntry(overview);
  if (!entry) return null;

  if (entry.type === "badge") {
    return (
      <button
        type="button"
        onClick={onOpen}
        aria-label={t("verificationApply.yourBadges")}
        data-profile-verification="badge"
        className="kt-pressable flex h-10 w-10 flex-none items-center justify-center rounded-full"
      >
        <VerificationBadgeIcon category={entry.category} size={20} />
      </button>
    );
  }

  const invited = entry.type === "invitation";
  return (
    <button
      type="button"
      onClick={onOpen}
      data-profile-verification={entry.type}
      className={`kt-pressable flex h-10 min-w-0 max-w-[60%] flex-none items-center gap-1.5 rounded-full px-3.5 text-[13px] font-black ${
        invited ? "bg-slate-950 text-white shadow-sm" : "border border-slate-200 bg-white text-slate-700"
      }`}
    >
      <VerificationBadgeIcon category={entry.category} size={16} />
      <span className="truncate">{invited ? t("verificationApply.getVerified") : t(applicationStatusKey(entry.status))}</span>
    </button>
  );
}
