import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { LoaderCircle } from "lucide-react";

import { useI18n } from "../../../../i18n";
import { profileVerificationEntry } from "../../../../Backend/services/explore/exploreVerificationModel";
import { checkVerificationInvitation, fetchMyVerification, respondToVerificationInvitation } from "../../../../Backend/services/explore/exploreVerificationService";
import { awayInvitationIds, invitationMemory, rememberInvitation } from "../../../../Backend/services/explore/invitationSeen";
import { MY_VERIFICATION_CHANGED_EVENT, readCachedMyVerification } from "../../../../Backend/services/explore/myVerificationCache";
import { CELEBRATION_EVENT, verificationMomentKind } from "../../../../Backend/services/explore/verificationCelebration";
import { shortErrorToast } from "../../../../Backend/services/friendlyErrorService";
import { showToast } from "../../../../Backend/services/toastService";
import InvitationDrop from "../../shared/verification/InvitationDrop";
import { VerificationBadgeIcon } from "../../shared/verification/VerificationBadge";

// The profile's own slide-in finishes first, so the drop is seen whole.
const DROP_DELAY_MS = 650;

// On the cover of one's own profile, for someone invited to get verified (5,000
// followers, or by KunThai): the announcement drops in once, then "Apply for
// verification" and Cancel stay in its place. Everyone else sees nothing here:
// an application on its way is in the profile's "..." menu, and the badge they
// hold is beside their name.
export default function ProfileVerificationButton({ onApply }) {
  const { t } = useI18n();
  const [overview, setOverview] = useState(() => readCachedMyVerification());
  const [away, setAway] = useState(awayInvitationIds);
  const [ready, setReady] = useState(false);
  const [playedId, setPlayedId] = useState("");
  const [applying, setApplying] = useState(false);

  useEffect(() => {
    let active = true;
    const refresh = () => fetchMyVerification().then((next) => { if (active && next) setOverview(next); }, () => {});
    checkVerificationInvitation().catch(() => false).then(refresh);
    const timer = window.setTimeout(() => setReady(true), DROP_DELAY_MS);
    // Answers given on the Verification screen show here at once.
    function onChanged(event) { if (event.detail) setOverview(event.detail); }
    // Invited while looking at the profile: the drop plays right here.
    function onInvited(event) { if (verificationMomentKind(event.detail) === "invitation") refresh(); }
    window.addEventListener(MY_VERIFICATION_CHANGED_EVENT, onChanged);
    window.addEventListener(CELEBRATION_EVENT, onInvited);
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.removeEventListener(MY_VERIFICATION_CHANGED_EVENT, onChanged);
      window.removeEventListener(CELEBRATION_EVENT, onInvited);
    };
  }, []);

  const entry = profileVerificationEntry(overview, Date.now(), away);
  if (entry?.type !== "invitation") return null;

  if (!entry.away) {
    const id = entry.invitationId;
    if (playedId !== id && !invitationMemory(id).played) {
      if (!ready) return null;
      const finish = () => {
        rememberInvitation(id, { played: true });
        setPlayedId(id);
      };
      return (
        <div key={id} className="absolute end-0 start-0 top-0 h-10 sm:start-auto sm:w-[320px]">
          <InvitationDrop category={entry.category} onDone={finish} onOpen={finish} />
        </div>
      );
    }

    async function apply() {
      if (applying) return;
      setApplying(true);
      try {
        const result = await respondToVerificationInvitation(id, "accept");
        fetchMyVerification().catch(() => null);
        onApply?.(result?.application || null);
      } catch (problem) {
        showToast(shortErrorToast(problem, t("exploreMessagesFix.actionFailedToast")), "danger");
        fetchMyVerification().then(setOverview, () => {});
      } finally {
        setApplying(false);
      }
    }

    function putAway() {
      rememberInvitation(id, { away: true });
      setAway(awayInvitationIds());
      respondToVerificationInvitation(id, "later").catch(() => null);
    }

    return (
      <motion.div
        key={`${id}-actions`}
        data-profile-verification="invitation"
        className="flex min-w-0 items-center gap-1.5"
        initial={playedId === id ? { opacity: 0, x: 18, scale: 0.92 } : false}
        animate={{ opacity: 1, x: 0, scale: 1 }}
        transition={{ type: "spring", stiffness: 320, damping: 24 }}
      >
        <button
          type="button"
          onClick={apply}
          disabled={applying}
          className="kt-pressable flex h-10 min-w-0 items-center gap-1.5 rounded-full bg-[#2583EF] pe-3.5 ps-1.5 text-start text-[13px] font-black text-white disabled:opacity-60 max-[380px]:ps-3.5 shadow-[0_6px_16px_rgba(37,131,239,0.35)]"
        >
          <span className="grid h-7 w-7 flex-none place-items-center rounded-full bg-white max-[380px]:hidden">
            {applying ? <LoaderCircle size={18} className="animate-spin text-[#2583EF]" aria-hidden="true" /> : <VerificationBadgeIcon category={entry.category} size={22} />}
          </span>
          <span className="line-clamp-2 py-0.5 leading-4">{t("verificationApply.applyForVerification")}</span>
        </button>
        <button
          type="button"
          onClick={putAway}
          disabled={applying}
          className="kt-pressable h-10 flex-none rounded-full border border-slate-200 bg-white px-3 text-[13px] font-bold text-slate-600"
        >
          {t("common.cancel")}
        </button>
      </motion.div>
    );
  }

  // An invitation they put away, one tap from back.
  return (
    <button
      type="button"
      onClick={() => {
        rememberInvitation(entry.invitationId, { played: true, away: false });
        setPlayedId(entry.invitationId);
        setAway(awayInvitationIds());
      }}
      aria-label={t("verificationApply.applyForVerification")}
      data-profile-verification="away"
      className="kt-pressable relative flex h-10 w-10 flex-none items-center justify-center rounded-full bg-white shadow-md"
    >
      <VerificationBadgeIcon category={entry.category} size={20} />
      <span aria-hidden="true" className="absolute end-0 top-0 h-2.5 w-2.5 rounded-full bg-rose-600 ring-2 ring-white" />
    </button>
  );
}
