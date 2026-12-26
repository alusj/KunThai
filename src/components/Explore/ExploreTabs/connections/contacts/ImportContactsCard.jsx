import { HiOutlineUserGroup } from "react-icons/hi2";

import { findMyContacts, useContactsOnKunThai } from "../../../../../Backend/hooks/useContactsOnKunThai";
import { guardGuestAction } from "../../../../../Backend/services/guestModeService";
import { useI18n } from "../../../../../i18n";
import Avatar from "../../../shared/Avatar";

const FACES = 4;

// The way into "Your contacts on KunThai" (ContactsScreen). Once the contacts
// have been checked it shows who was found instead of asking again.
export default function ImportContactsCard({ currentUserId, onOpenContacts }) {
  const { t } = useI18n();
  const { people, status } = useContactsOnKunThai(currentUserId);
  const found = status === "ready" ? people.length : 0;

  function open() {
    if (guardGuestAction("follow", "profile")) return;
    // Started by this very tap: a browser only opens its contact list then.
    if (!found) findMyContacts(currentUserId);
    onOpenContacts?.();
  }

  return (
    <section className="mb-4 flex flex-wrap items-center gap-3 rounded-[24px] border border-sky-200 bg-gradient-to-br from-sky-50 to-white p-4 shadow-sm">
      {found ? (
        <span className="flex flex-none -space-x-3" aria-hidden="true">
          {people.slice(0, FACES).map((person) => (
            <Avatar key={person.userId} name={person.displayName || person.contactName} src={person.avatarUrl} size="md" />
          ))}
        </span>
      ) : (
        <span className="grid h-11 w-11 flex-none place-items-center rounded-2xl bg-white text-sky-700 shadow-sm">
          <HiOutlineUserGroup className="text-2xl" />
        </span>
      )}
      {/* Wide enough to read: on a narrow phone the button drops to its own
          line instead of squeezing this into a thin column. */}
      <div className="min-w-[11rem] flex-1">
        <p className="text-sm font-black text-slate-950">
          {found ? t(found === 1 ? "importContacts.foundOne" : "importContacts.found", { count: found }) : t("importContacts.title")}
        </p>
        {found ? null : <p className="mt-0.5 text-xs font-semibold leading-5 text-slate-600">{t("importContacts.subtitle")}</p>}
      </div>
      <button
        type="button"
        onClick={open}
        className="kt-pressable inline-flex h-10 flex-none items-center rounded-full bg-slate-950 px-4 text-xs font-black text-white"
      >
        {t(found ? "importContacts.seeAll" : "importContacts.button")}
      </button>
    </section>
  );
}
