import { HiOutlineUserGroup } from "react-icons/hi2";

import { findMyContacts, useContactsOnKunThai } from "../../../../../Backend/hooks/useContactsOnKunThai";
import { saveContactsAnswer } from "../../../../../Backend/services/explore/contactsConsent";
import { guardGuestAction } from "../../../../../Backend/services/guestModeService";
import { useI18n } from "../../../../../i18n";
import Avatar from "../../../shared/Avatar";
import ContactRow from "./ContactRow";
import { useConnectContact } from "./useConnectContact";

const FACES = 4;
const ROWS = 3;

// The way into "Your contacts on KunThai" (ContactsScreen). Once the contacts
// have been checked it shows who was found instead of asking again, the first
// few ready to connect.
export default function ImportContactsCard({ currentUserId, onOpenContacts, onViewProfile }) {
  const { t } = useI18n();
  const { people, status, total } = useContactsOnKunThai(currentUserId);
  const { connect, isConnected, isConnecting } = useConnectContact(currentUserId);
  const found = status === "ready" ? people.length : 0;
  // As things stood when the contacts were checked: a row stays where it is
  // after Connect.
  const rows = found ? people.filter((person) => !person.connected).slice(0, ROWS) : [];
  const reading = status === "reading";

  function open() {
    if (guardGuestAction("follow", "profile")) return;
    if (!found) {
      saveContactsAnswer(window.localStorage, currentUserId, "yes");
      // Started by this very tap: a browser only opens its contact list then.
      findMyContacts(currentUserId);
    }
    onOpenContacts?.();
  }

  let title = t("importContacts.title");
  if (found) title = t(found === 1 ? "importContacts.foundOne" : "importContacts.found", { count: found });
  else if (reading) title = t("importContacts.searching");
  else if (status === "ready") title = t(total ? "importContacts.noneTitle" : "importContacts.emptyTitle");

  return (
    <section className="mb-4 rounded-[24px] border border-sky-200 bg-gradient-to-br from-sky-50 to-white shadow-sm">
      <div className="flex flex-wrap items-center gap-3 p-4">
        {found && !rows.length ? (
          <span className="flex flex-none -space-x-3" aria-hidden="true">
            {people.slice(0, FACES).map((person) => (
              <Avatar key={person.userId} name={person.displayName || person.contactName} src={person.avatarUrl} size="md" />
            ))}
          </span>
        ) : (
          <span className="grid h-11 w-11 flex-none place-items-center rounded-2xl bg-white text-sky-700 shadow-sm">
            <HiOutlineUserGroup className={`text-2xl ${reading ? "animate-pulse" : ""}`} />
          </span>
        )}
        {/* Wide enough to read: on a narrow phone the button drops to its own
            line instead of squeezing this into a thin column. */}
        <div className={`${found ? "min-w-[8rem]" : "min-w-[11rem]"} flex-1`} role="status">
          <p className="text-sm font-black text-slate-950">{title}</p>
          {found || reading || status === "ready" ? null : <p className="mt-0.5 text-xs font-semibold leading-5 text-slate-600">{t("importContacts.subtitle")}</p>}
        </div>
        {reading ? null : (
          <button
            type="button"
            onClick={open}
            className="kt-pressable inline-flex h-10 flex-none items-center rounded-full bg-slate-950 px-4 text-xs font-black text-white"
          >
            {t(found ? "importContacts.seeAll" : status === "ready" ? "importContacts.again" : "importContacts.button")}
          </button>
        )}
      </div>
      {rows.length ? (
        <ul className="divide-y divide-slate-100 border-t border-sky-100">
          {rows.map((person) => (
            <ContactRow
              key={person.userId}
              busy={isConnecting(person)}
              connected={isConnected(person)}
              onConnect={() => connect(person)}
              onOpen={() => onViewProfile?.({ userId: person.userId, displayName: person.displayName, username: person.username, avatarUrl: person.avatarUrl })}
              person={person}
            />
          ))}
        </ul>
      ) : null}
    </section>
  );
}
