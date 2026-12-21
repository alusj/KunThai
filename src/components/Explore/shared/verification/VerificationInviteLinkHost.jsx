import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertCircle } from "lucide-react";

import supabase from "../../../../Backend/lib/supabaseClient";
import { requestExploreScreen } from "../../../../Backend/services/notificationBannerService";
import {
  VERIFY_INVITE_EVENT,
  claimProblemKey,
  clearPendingVerificationInvite,
  markVerificationInviteWrongAccount,
  readPendingVerificationInvite,
} from "../../../../Backend/services/explore/verificationInviteLink";
import { useI18n } from "../../../../i18n";
import { VerificationBadgeIcon } from "./VerificationBadge";

// Claims an email invitation (?verify_invite=…) once the person is signed in,
// then opens Account Verification, where the invitation is answered as usual.
// "Confirm your email" keeps the link for after confirmation; "sent to another
// email" keeps it for the right account; any other problem forgets it.

export default function VerificationInviteLinkHost({ userId }) {
  const { t } = useI18n();
  const [notice, setNotice] = useState(null);
  const busyRef = useRef(false);

  const claim = useCallback(async () => {
    const token = readPendingVerificationInvite(userId);
    if (!userId || !token || busyRef.current) return;
    busyRef.current = true;
    try {
      const { data, error } = await supabase.rpc("explore_verification_claim_invitation", { p_token: token });
      if (error) {
        const message = String(error.message || "");
        const known = claimProblemKey(message);
        if (known?.[0] === "exploreVerification.linkWrongEmail") markVerificationInviteWrongAccount(userId);
        else if (known?.[0] !== "exploreVerification.linkConfirmEmail") clearPendingVerificationInvite();
        setNotice({ ok: false, message: known ? t(...known) : message.length < 300 ? message : "" });
        return;
      }
      clearPendingVerificationInvite();
      if (data?.status === "expired") {
        setNotice({ ok: false, message: t("exploreVerification.linkExpired") });
        return;
      }
      setNotice({ ok: true });
      requestExploreScreen("AccountVerification");
    } catch {
      // Offline: keep the link and try again next time.
    } finally {
      busyRef.current = false;
    }
  }, [t, userId]);

  useEffect(() => {
    claim();
    window.addEventListener(VERIFY_INVITE_EVENT, claim);
    return () => window.removeEventListener(VERIFY_INVITE_EVENT, claim);
  }, [claim]);

  if (!notice || typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-x-0 top-0 z-[1450] flex justify-center px-4 pt-[calc(env(safe-area-inset-top)+0.75rem)]">
      <section role={notice.ok ? "status" : "alert"} className="w-full max-w-[420px] rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_18px_50px_rgba(15,23,42,0.18)] dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex-none">
            {notice.ok ? <VerificationBadgeIcon category="standard" size={22} /> : <AlertCircle size={22} className="text-amber-600" aria-hidden="true" />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-black text-slate-950 dark:text-white">
              {t(notice.ok ? "exploreVerification.linkReadyTitle" : "exploreVerification.linkErrorTitle")}
            </p>
            <p className="mt-0.5 text-[13px] font-medium leading-5 text-slate-600 dark:text-slate-300">
              {notice.ok ? t("exploreVerification.linkReadyBody") : notice.message}
            </p>
          </div>
        </div>
        <div className="mt-3 flex justify-end">
          <button type="button" onClick={() => setNotice(null)} className="kt-pressable h-9 rounded-xl bg-slate-950 px-4 text-sm font-black text-white dark:bg-white dark:text-slate-950">
            {t("exploreVerification.linkOk")}
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
