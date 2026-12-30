import { HiCheck } from "react-icons/hi2";

import { useI18n } from "../../../../../i18n";
import Avatar from "../../../shared/Avatar";
import UserVerificationBadge from "../../../shared/verification/UserVerificationBadge";

// One person from the phone's contacts: the way they are saved in the phone
// beside the account itself, and Connect.
export default function ContactRow({ busy, connected, onConnect, onOpen, person }) {
  const { t } = useI18n();
  const account = person.displayName || person.username || person.publicUserId;
  const savedAs = person.contactName || account;
  const sameName = savedAs.trim().toLowerCase() === account.trim().toLowerCase();
  const handle = person.username ? `@${person.username}` : person.publicUserId;

  return (
    <li className="flex items-center gap-3 pr-3 sm:pr-4">
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-3 text-left sm:py-4 sm:pl-4">
        <Avatar name={account} src={person.avatarUrl} size="lg" />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-1">
            <span dir="auto" className="line-clamp-2 min-w-0 break-words text-base font-black leading-5 text-slate-950">{savedAs}</span>
            {sameName ? <UserVerificationBadge userId={person.userId} fallbackVerified={person.verified} interactive={false} /> : null}
          </span>
          {sameName ? null : (
            <span className="mt-0.5 flex min-w-0 items-center gap-1">
              <span dir="auto" className="line-clamp-2 min-w-0 break-words text-sm font-bold leading-5 text-sky-700">{account}</span>
              <UserVerificationBadge userId={person.userId} fallbackVerified={person.verified} interactive={false} />
            </span>
          )}
          {handle && handle !== account ? <span className="block truncate text-xs font-semibold leading-5 text-slate-500">{handle}</span> : null}
          <span dir="ltr" className="block truncate text-xs font-semibold leading-5 text-slate-500 rtl:text-right">{person.contactValue}</span>
        </span>
      </button>
      {/* Both take the same place, so nothing in the list moves after a tap. */}
      <span className="grid flex-none items-center justify-items-center">
        <span className={`col-start-1 row-start-1 inline-flex items-center gap-1 text-xs font-black text-slate-600 ${connected ? "" : "invisible"}`}>
          <HiCheck className="text-sm" />
          {t("connections.connected")}
        </span>
        <button
          type="button"
          onClick={onConnect}
          disabled={busy}
          className={`kt-pressable col-start-1 row-start-1 h-10 w-full rounded-full bg-slate-950 px-4 text-xs font-black text-white disabled:opacity-60 ${connected ? "invisible" : ""}`}
        >
          {t("ui.literals.kb65463cb6a42")}
        </button>
      </span>
    </li>
  );
}
