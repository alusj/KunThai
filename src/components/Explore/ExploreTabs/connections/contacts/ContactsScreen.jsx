import { useEffect, useState } from "react";
import { HiCheck, HiOutlineArrowPath, HiOutlineCog6Tooth, HiOutlineDevicePhoneMobile, HiOutlineLockClosed, HiOutlineUserGroup } from "react-icons/hi2";

import { checkContactsAgain, findMyContacts, findPastedNumbers, useContactsOnKunThai } from "../../../../../Backend/hooks/useContactsOnKunThai";
import { useExploreFollows } from "../../../../../Backend/hooks/useExploreFollows";
import { parsePastedNumbers } from "../../../../../Backend/services/explore/contactMatching";
import { chooseMoreContacts, openContactsSettings } from "../../../../../Backend/services/explore/contactsService";
import { isIdentityFollowed } from "../../../../../Backend/services/explore/followState";
import { guardGuestAction } from "../../../../../Backend/services/guestModeService";
import { showToast } from "../../../../../Backend/services/toastService";
import { getActiveCountryProfile } from "../../../../../data/globalCountryProfiles";
import { useI18n } from "../../../../../i18n";
import { CountryPickerButton } from "../../../../shared/PhoneCountryField";
import Avatar from "../../../shared/Avatar";
import EmptyState from "../../../shared/EmptyState";
import ErrorState from "../../../shared/ErrorState";
import UserVerificationBadge from "../../../shared/verification/UserVerificationBadge";

// "Your contacts on KunThai": everybody in the phone's address book who has an
// account, each shown the way they are saved in the phone beside the account
// itself. Opened from the card in Connections (ImportContactsCard).
export default function ContactsScreen({ currentUserId, onViewProfile }) {
  const { t } = useI18n();
  const { access, failed, people, refreshing, status, total } = useContactsOnKunThai(currentUserId);
  const { followedUsers, toggleFollow } = useExploreFollows(currentUserId);
  const [connecting, setConnecting] = useState(() => new Set());

  // Contacts switched on in the phone's Settings: carry on without another tap.
  useEffect(() => {
    checkContactsAgain(currentUserId);
    const onVisible = () => {
      if (document.visibilityState === "visible") checkContactsAgain(currentUserId);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [currentUserId]);

  function start() {
    if (guardGuestAction("follow", "profile")) return;
    findMyContacts(currentUserId);
  }

  async function addMore() {
    await chooseMoreContacts().catch(() => {});
    findMyContacts(currentUserId);
  }

  async function connect(person) {
    if (connecting.has(person.userId)) return;
    setConnecting((current) => new Set(current).add(person.userId));
    try {
      if (await toggleFollow({ identityType: "profile", identityId: person.userId })) showToast("You're now connected", "success");
    } finally {
      setConnecting((current) => {
        const next = new Set(current);
        next.delete(person.userId);
        return next;
      });
    }
  }

  // Grouped by how things stood when the contacts were checked, so a row does
  // not jump away from under the finger that taps Connect.
  const groups = [
    { key: "toConnect", people: people.filter((person) => !person.connected) },
    { key: "alreadyConnected", people: people.filter((person) => person.connected) },
  ].filter((group) => group.people.length);
  const pasting = status === "unsupported" || access === "pasted";

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4 px-4 pb-10 pt-4 sm:px-6">
      {pasting ? <PasteNumbers busy={refreshing} userId={currentUserId} /> : null}

      {status === "idle" ? (
        <Notice icon={HiOutlineUserGroup} title={t("importContacts.title")} body={t("importContacts.subtitle")} action={t("importContacts.button")} onAction={start} />
      ) : null}

      {status === "reading" ? <CheckingContacts label={t("importContacts.searching")} /> : null}

      {status === "denied" ? (
        <Notice
          icon={HiOutlineCog6Tooth}
          title={t("importContacts.deniedTitle")}
          body={t("importContacts.deniedBody")}
          action={t("importContacts.openSettings")}
          onAction={() => openContactsSettings().catch(() => {})}
          // Android calls a question closed with Back "denied" too, and can still ask again.
          secondAction={t("importContacts.again")}
          onSecondAction={start}
        />
      ) : null}

      {failed ? <ErrorState message={t("importContacts.failed")} onRetry={pasting ? undefined : start} /> : null}

      {status === "ready" ? (
        <>
          {access === "limited" ? (
            <div className="flex flex-wrap items-center gap-3 rounded-[24px] border border-amber-200 bg-amber-50 p-4">
              <p className="min-w-[11rem] flex-1 text-sm font-bold leading-6 text-amber-900">{t("importContacts.limited")}</p>
              <button type="button" onClick={addMore} className="kt-pressable h-10 flex-none rounded-full bg-slate-950 px-4 text-xs font-black text-white">
                {t("importContacts.addMore")}
              </button>
            </div>
          ) : null}

          {groups.map((group) => (
            <section key={group.key} aria-label={t(`importContacts.${group.key}`)}>
              <h3 className="px-1 text-sm font-black text-slate-700">
                {t(`importContacts.${group.key}`)} <span className="text-slate-500">{group.people.length}</span>
              </h3>
              <ul className="mt-2 divide-y divide-slate-100 rounded-[24px] border border-slate-200 bg-white shadow-sm">
                {group.people.map((person) => (
                  <ContactRow
                    key={person.userId}
                    busy={connecting.has(person.userId)}
                    connected={isIdentityFollowed(followedUsers, { identityType: "profile", identityId: person.userId })}
                    onConnect={() => connect(person)}
                    onOpen={() => onViewProfile?.({ userId: person.userId, displayName: person.displayName, username: person.username, avatarUrl: person.avatarUrl })}
                    person={person}
                  />
                ))}
              </ul>
            </section>
          ))}

          {/* Nobody picked yet: the box above already says so. */}
          {!people.length && (total || access !== "limited") ? (
            <EmptyState
              icon={HiOutlineUserGroup}
              title={t(total ? "importContacts.noneTitle" : "importContacts.emptyTitle")}
              message={total ? t("importContacts.noneBody", { total }) : t("importContacts.emptyBody")}
            />
          ) : null}

          {!pasting ? (
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <p className="text-xs font-bold text-slate-500">{total && people.length ? t("importContacts.checked", { total }) : ""}</p>
              <button type="button" onClick={start} disabled={refreshing} className="inline-flex h-10 items-center gap-1.5 text-sm font-black text-sky-700 disabled:opacity-60">
                <HiOutlineArrowPath className={`text-base ${refreshing ? "animate-spin" : ""}`} />
                {t("importContacts.again")}
              </button>
            </div>
          ) : null}
        </>
      ) : null}

      <p className="flex items-start gap-2 px-1 text-xs font-semibold leading-5 text-slate-500">
        <HiOutlineLockClosed className="mt-0.5 flex-none text-sm" />
        <span>{t("importContacts.privacy")}</span>
      </p>
    </div>
  );
}

function ContactRow({ busy, connected, onConnect, onOpen, person }) {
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

function Notice({ action, body, icon: Icon, onAction, onSecondAction, secondAction, title }) {
  return (
    <div className="rounded-[24px] border border-slate-200 bg-white p-6 text-center shadow-sm">
      <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-sky-50 text-2xl text-sky-700"><Icon /></span>
      <h3 className="mt-4 text-base font-black text-slate-950">{title}</h3>
      <p className="mx-auto mt-2 max-w-sm text-sm font-semibold leading-6 text-slate-600">{body}</p>
      <button type="button" onClick={onAction} className="kt-pressable mt-4 h-11 rounded-full bg-slate-950 px-6 text-sm font-black text-white">
        {action}
      </button>
      {secondAction ? (
        <button type="button" onClick={onSecondAction} className="mx-auto mt-2 block h-11 px-4 text-sm font-black text-sky-700">
          {secondAction}
        </button>
      ) : null}
    </div>
  );
}

function CheckingContacts({ label }) {
  return (
    <div role="status" aria-label={label}>
      <p className="px-1 text-sm font-black text-slate-700">{label}</p>
      <div className="mt-2 divide-y divide-slate-100 rounded-[24px] border border-slate-200 bg-white shadow-sm">
        {[0, 1, 2, 3, 4].map((row) => (
          <div key={row} className="flex items-center gap-3 p-3 sm:p-4">
            <div className="h-14 w-14 flex-none animate-pulse rounded-full bg-slate-200" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="h-4 w-32 animate-pulse rounded-full bg-slate-200" />
              <div className="h-3 w-44 max-w-full animate-pulse rounded-full bg-slate-100" />
            </div>
            <div className="h-10 w-20 flex-none animate-pulse rounded-full bg-slate-100" />
          </div>
        ))}
      </div>
    </div>
  );
}

// A web browser cannot read contacts: say where they are, and still let
// numbers be checked here.
function PasteNumbers({ busy, userId }) {
  const { t } = useI18n();
  const [country, setCountry] = useState(() => getActiveCountryProfile());
  const [text, setText] = useState("");
  const numbers = parsePastedNumbers(text);

  return (
    <section className="rounded-[24px] border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-start gap-3">
        <span className="grid h-11 w-11 flex-none place-items-center rounded-2xl bg-sky-50 text-2xl text-sky-700"><HiOutlineDevicePhoneMobile /></span>
        <div className="min-w-0">
          <h3 className="text-base font-black text-slate-950">{t("importContacts.webTitle")}</h3>
          <p className="mt-1 text-sm font-semibold leading-6 text-slate-600">{t("importContacts.webBody")}</p>
        </div>
      </div>
      <div className="mt-4 flex items-start gap-2">
        <div className="h-12 w-32 flex-none">
          <CountryPickerButton country={country} onCountryChange={(selected) => setCountry(getActiveCountryProfile(selected.iso2))} />
        </div>
        <textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          rows={4}
          inputMode="tel"
          placeholder={`${country?.placeholder || ""}\n${country?.placeholder || ""}`}
          aria-label={t("importContacts.pasteLabel")}
          className="min-w-0 flex-1 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-base font-semibold outline-none focus:border-sky-400"
        />
      </div>
      <button
        type="button"
        onClick={() => {
          if (!guardGuestAction("follow", "profile")) findPastedNumbers(userId, numbers, country?.iso2);
        }}
        disabled={busy || !numbers.length}
        className="kt-pressable mt-3 h-11 w-full rounded-2xl bg-slate-950 px-4 text-sm font-black text-white disabled:opacity-60"
      >
        {t(busy ? "importContacts.searching" : "importContacts.search")}
      </button>
    </section>
  );
}
