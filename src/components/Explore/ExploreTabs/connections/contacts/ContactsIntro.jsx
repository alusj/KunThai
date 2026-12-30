import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { HiOutlineLockClosed, HiOutlineUserGroup } from "react-icons/hi2";

import { findMyContacts, refreshMyContacts } from "../../../../../Backend/hooks/useContactsOnKunThai";
import { contactsPlan, readContactsAnswer, saveContactsAnswer } from "../../../../../Backend/services/explore/contactsConsent";
import { contactsSource, readContactsAccess } from "../../../../../Backend/services/explore/contactsService";
import { isGuestMode } from "../../../../../Backend/services/guestModeService";
import { useI18n } from "../../../../../i18n";
import CenteredModal from "../../../../shared/CenteredModal";

// The tab has finished sliding in.
const SETTLED_MS = 500;

// The first visit to Connections in the app: why KunThai would like to check
// the phone's contacts, then the phone's own question. Later visits of people
// who said yes check them quietly (contactsConsent.js).
export default function ContactsIntro({ active, currentUserId }) {
  const { t } = useI18n();
  const [plan, setPlan] = useState("");

  useEffect(() => {
    if (!active || !currentUserId || contactsSource() !== "phone") return undefined;
    let here = true;
    const timer = window.setTimeout(async () => {
      const answer = readContactsAnswer(window.localStorage, currentUserId);
      if (answer === "no") return;
      const next = contactsPlan({ source: "phone", access: await readContactsAccess(), answer, guest: isGuestMode() });
      if (!here) return;
      if (next === "check") refreshMyContacts(currentUserId);
      else setPlan(next);
    }, SETTLED_MS);
    return () => {
      here = false;
      window.clearTimeout(timer);
    };
  }, [active, currentUserId]);

  function close(answer) {
    saveContactsAnswer(window.localStorage, currentUserId, answer);
    setPlan("");
    if (answer === "yes") findMyContacts(currentUserId);
  }

  // Apple: a card shown before the phone's own question only leads on to it.
  // The person says yes or no there.
  const onlyContinue = plan === "ask" && Capacitor.getPlatform() === "ios";

  return (
    <CenteredModal open={Boolean(plan)} onClose={() => close("no")} dismissOnBackdrop={false} maxWidth="max-w-sm" labelledBy="kt-contacts-intro">
      <div data-contacts-intro={plan}>
        <span className="grid h-12 w-12 place-items-center rounded-2xl bg-sky-50 text-2xl text-sky-700"><HiOutlineUserGroup /></span>
        <h2 id="kt-contacts-intro" className="mt-4 text-lg font-black leading-6 text-slate-950">{t("importContacts.introTitle")}</h2>
        <p className="mt-2 text-sm font-semibold leading-6 text-slate-600">
          {t("importContacts.introBody")}{plan === "ask" ? ` ${t("importContacts.introNext")}` : ""}
        </p>
        <p className="mt-3 flex items-start gap-2 text-xs font-semibold leading-5 text-slate-500">
          <HiOutlineLockClosed className="mt-0.5 flex-none text-sm" />
          <span>{t("importContacts.privacy")}</span>
        </p>
        <button type="button" onClick={() => close("yes")} className="mt-5 min-h-12 w-full rounded-2xl bg-slate-950 px-4 py-2 text-sm font-black text-white">
          {t("importContacts.introContinue")}
        </button>
        {onlyContinue ? null : (
          <button type="button" onClick={() => close("no")} className="mt-2 min-h-12 w-full rounded-2xl bg-slate-100 px-4 py-2 text-sm font-black text-slate-800">
            {t("importContacts.introLater")}
          </button>
        )}
      </div>
    </CenteredModal>
  );
}
