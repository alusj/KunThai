import { useEffect, useState } from "react";
import { ChevronRight, LoaderCircle, Search, ShieldCheck } from "lucide-react";

import { canAccess, formatDateTime, titleCase } from "../adminConfig";
import { getVerifiedAccounts } from "../exploreVerificationAdminService";
import { VERIFIED_FILTERS, categoryLabel, daysUntil } from "../exploreVerificationRules";
import VerifiedActionCard from "../components/VerifiedActionCard";
import { PageHeading } from "./AdminViews";
import { Avatar } from "./ExploreDirectVerificationPanel";
import { UserWorkspaceDrawer } from "./UsersView";
import useVerifiedIdentity from "../../Backend/hooks/useVerifiedIdentity";
import IdentityEmblem from "../../components/Explore/shared/verification/IdentityEmblem";
import { VerificationBadgeIcon } from "../../components/Explore/shared/verification/VerificationBadge";
import { inlineErrorMessage } from "../../Backend/services/friendlyErrorService";
import { uiText as translateUi, useI18n as useUiLocale } from "../../i18n/index.js";

// The protected area: every account with a badge, apart from ordinary users.

const PAGE_SIZE = 50;

function badgeNote(badge) {
  if (badge.status === "suspended") return translateUi("Paused");
  const days = daysUntil(badge.expiresAt);
  if (days === null || days > 30) return "";
  return days <= 0 ? translateUi("Expires today") : `${translateUi("Expires in")} ${days} ${translateUi(days === 1 ? "day" : "days")}`;
}

// The flag or small picture everyone sees beside this person's title.
function PublicEmblem({ userId }) {
  const identity = useVerifiedIdentity(userId);
  return <IdentityEmblem identity={identity} size={20} institution={identity?.displayInstitution} />;
}

function AccountRow({ row, canOpen, onOpen, onOpenNames, onAnswered }) {
  useUiLocale();
  const limited = row.accountStatus && row.accountStatus !== "active";
  const Main = canOpen ? "button" : "div";
  return (
    <li className="px-4 py-3" data-verified-account={row.userId}>
      <Main {...(canOpen ? { type: "button", onClick: () => onOpen(row, "overview") } : {})} className="flex w-full items-center gap-3 text-start">
        <Avatar account={row} size={40} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-black text-zinc-950">{row.displayName || row.username}</span>
          <span className="block truncate text-xs font-semibold text-zinc-500">{row.username ? `@${row.username} · ` : ""}{row.publicUserId}</span>
          <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
            {row.badges.map((badge) => {
              const note = badgeNote(badge);
              return (
                <span key={badge.id} className="inline-flex items-center gap-1 text-xs font-bold text-zinc-700">
                  <VerificationBadgeIcon category={badge.kind === "professional" ? badge.sector : "standard"} size={13} />
                  {translateUi(categoryLabel(badge.kind, badge.sector))}
                  {note ? <span className="font-black text-amber-800">· {note}</span> : null}
                </span>
              );
            })}
            {row.badges.some((badge) => badge.kind === "professional") ? <PublicEmblem userId={row.userId} /> : null}
            {limited ? <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-black text-red-800">{translateUi(titleCase(row.accountStatus))}</span> : null}
            {row.deactivated ? <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-black text-zinc-700">{translateUi("Deactivated by the person")}</span> : null}
          </span>
        </span>
        <span className="hidden text-xs font-semibold text-zinc-400 sm:block">{translateUi("Since")} {formatDateTime(row.since)}</span>
        {canOpen ? <ChevronRight size={18} className="flex-none text-zinc-400 rtl:rotate-180" /> : null}
      </Main>
      {row.pendingName ? (
        <p className="mt-2 flex flex-wrap items-center gap-x-2 rounded-md bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900 sm:ms-[52px]">
          {translateUi("New name waiting")}: {row.pendingName}
          <button type="button" onClick={onOpenNames} className="min-h-8 font-black underline">{translateUi("Check it")}</button>
        </p>
      ) : null}
      {row.pendingAction ? <div className="mt-2 sm:ms-[52px]"><VerifiedActionCard action={row.pendingAction} onAnswered={onAnswered} /></div> : null}
    </li>
  );
}

export default function VerifiedAccountsView({ access, onOpenNames }) {
  useUiLocale();
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [data, setData] = useState({ counts: {}, total: 0, rows: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [opened, setOpened] = useState(null);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      getVerifiedAccounts({ search: search.trim(), filter, limit: PAGE_SIZE, offset: page * PAGE_SIZE })
        .then((result) => { if (active) { setData(result); setError(""); } })
        .catch((problem) => { if (active) setError(inlineErrorMessage(problem, "Unable to load verified accounts.")); })
        .finally(() => { if (active) setLoading(false); });
    }, search ? 200 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [filter, page, reloadKey, search]);

  const reload = () => setReloadKey((value) => value + 1);

  return (
    <>
      <PageHeading eyebrow="Explore" title="Verified accounts" description="Accounts with a badge, kept apart from ordinary users. Restricting one needs two admins, and opening one is recorded." />
      <section className="rounded-lg border border-zinc-200 bg-white">
        <div className="space-y-3 border-b border-zinc-100 p-4">
          <label className="relative block max-w-md">
            <Search size={16} className="absolute start-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} type="search" aria-label={translateUi("Search verified accounts")}
              placeholder={translateUi("Name, @username or KunThai ID")}
              className="h-11 w-full rounded-md border border-zinc-200 bg-white pe-3 ps-9 text-sm font-semibold text-zinc-900 outline-none focus:border-emerald-600" />
          </label>
          <div className="flex flex-wrap gap-1" role="group" aria-label={translateUi("Show")}>
            {VERIFIED_FILTERS.map(([value, label]) => (
              <button key={value} type="button" aria-pressed={filter === value} onClick={() => { setFilter(value); setPage(0); }}
                className={`h-8 rounded-md px-2.5 text-xs font-black ${filter === value ? "bg-zinc-950 text-white" : "text-zinc-600 hover:bg-zinc-100"}`}>
                {translateUi(label)}{data.counts?.[value] !== undefined ? <span className="ms-1 opacity-60">{data.counts[value]}</span> : null}
              </button>
            ))}
          </div>
        </div>
        {error ? <p role="alert" className="p-4 text-sm font-bold text-red-700">{translateUi(error)}</p> : null}
        {loading && !data.rows.length ? <p className="flex items-center gap-2 p-4 text-sm font-bold text-zinc-500"><LoaderCircle size={16} className="animate-spin" /> {translateUi("Loading…")}</p> : null}
        {!loading && !data.rows.length && !error ? (
          <p className="flex flex-col items-center gap-2 p-8 text-center text-sm font-bold text-zinc-400"><ShieldCheck size={26} /> {translateUi("No verified accounts match.")}</p>
        ) : null}
        <ul className={`divide-y divide-zinc-100 ${loading ? "opacity-60" : ""}`}>
          {data.rows.map((row) => (
            <AccountRow key={row.userId} row={row} canOpen={canAccess(access, "users.view")} onOpen={(account, tab) => setOpened({ account, tab })} onOpenNames={onOpenNames} onAnswered={reload} />
          ))}
        </ul>
        {data.total > PAGE_SIZE ? (
          <div className="flex items-center justify-between gap-3 border-t border-zinc-100 px-4 py-3 text-xs font-bold text-zinc-600">
            <button type="button" disabled={!page} onClick={() => setPage((value) => value - 1)} className="h-9 rounded-md border border-zinc-200 px-3 font-black disabled:opacity-40">{translateUi("Previous")}</button>
            <span>{page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, data.total)} / {data.total}</span>
            <button type="button" disabled={(page + 1) * PAGE_SIZE >= data.total} onClick={() => setPage((value) => value + 1)} className="h-9 rounded-md border border-zinc-200 px-3 font-black disabled:opacity-40">{translateUi("Next")}</button>
          </div>
        ) : null}
      </section>
      {opened ? (
        <UserWorkspaceDrawer
          user={{
            user_id: opened.account.userId, public_id: opened.account.publicUserId, display_name: opened.account.displayName,
            username: opened.account.username, avatar_url: opened.account.avatarUrl, account_status: opened.account.accountStatus,
          }}
          initialTab={opened.tab}
          access={access}
          onClose={() => { setOpened(null); reload(); }}
          onUserUpdated={() => {}}
        />
      ) : null}
    </>
  );
}
