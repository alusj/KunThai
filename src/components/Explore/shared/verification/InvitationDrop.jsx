import { useEffect } from "react";

import { useI18n } from "../../../../i18n";
import { haptics } from "../../../../Backend/services/feedbackService";
import { VerificationBadgeIcon } from "./VerificationBadge";

const LANDING_MS = 480;

/**
 * "You've been invited to get verified", played once in the corner it belongs
 * to: the badge drops in, opens into the words and folds back (index.css,
 * kt-invite-drop). The parent gives it a relative or fixed box 40px high;
 * the corner is the end side of that box.
 */
export default function InvitationDrop({ category = "standard", onDone, onOpen }) {
  const { t } = useI18n();

  useEffect(() => {
    const timer = window.setTimeout(() => haptics.light("explore"), LANDING_MS);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <>
      <span aria-hidden="true" className="kt-invite-drop-ring pointer-events-none absolute end-0 top-0 h-10 w-10 rounded-full border-2 border-[#2583EF]" />
      <button
        type="button"
        data-invitation-drop
        onClick={onOpen}
        onAnimationEnd={(event) => { if (event.target === event.currentTarget) onDone?.(); }}
        className="kt-invite-drop absolute inset-0 flex items-center gap-2 overflow-hidden rounded-full ps-4 text-white"
        style={{ background: "linear-gradient(100deg, #0B1B3A 0%, #14408F 55%, #2583EF 100%)" }}
      >
        <span aria-hidden="true" className="kt-invite-drop-shine" />
        <span role="status" className="kt-invite-drop-text min-w-0 flex-1 text-start text-[13px] font-black leading-4">
          <span className="line-clamp-2 py-0.5">{t("verificationApply.inviteAnnounce")}</span>
        </span>
        <span className="grid h-10 w-10 flex-none place-items-center">
          <span className="kt-invite-drop-badge grid h-7 w-7 place-items-center rounded-full bg-white">
            <VerificationBadgeIcon category={category} size={22} />
          </span>
        </span>
      </button>
    </>
  );
}
