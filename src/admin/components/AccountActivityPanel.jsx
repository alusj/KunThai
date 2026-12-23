import { useEffect, useState } from "react";
import { ChevronDown, LoaderCircle, LockKeyhole } from "lucide-react";

import { formatDateTime, formatRelativeTime, titleCase } from "../adminConfig";
import { getAccountActivity, getAccountActivityRows } from "../teamworkService";
import { ACTIVITY_LABELS, formatMoney, groupActivity, teamName } from "../teamworkRules";
import { inlineErrorMessage } from "../../Backend/services/friendlyErrorService";
import { uiText as translateUi, useI18n as useUiLocale } from "../../i18n/index.js";

// Everything one account does on Explore, UrMall and UrRide, in one place.
// Another team's area shows how many and when; its details stay with that team.

const PAGE = 20;

function AreaRows({ userId, area }) {
  useUiLocale();
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rows = data?.rows || [];

  async function load(offset = 0) {
    setBusy(true);
    setError("");
    try {
      const next = await getAccountActivityRows(userId, area.area, { limit: PAGE, offset });
      setData((current) => ({ ...next, rows: offset ? [...(current?.rows || []), ...next.rows] : next.rows }));
    } catch (problem) {
      setError(inlineErrorMessage(problem, "Unable to load this account's activity."));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { load(); }, [userId, area.area]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="border-t border-zinc-100 bg-zinc-50/70 px-3 py-2" data-activity-rows={area.area}>
      {data && !data.details ? (
        <p className="flex items-start gap-2 py-1 text-xs font-bold leading-5 text-zinc-600">
          <LockKeyhole size={14} className="mt-0.5 flex-none" /> {translateUi("The details belong to the")} {teamName(area.team)} {translateUi("team. Ask them if you need more.")}
        </p>
      ) : null}
      <ul className="divide-y divide-zinc-200/70">
        {rows.map((row, index) => (
          <li key={row.id || index} className="flex items-start justify-between gap-3 py-2">
            <span className="min-w-0">
              {row.title ? <span className="block break-words text-sm font-bold text-zinc-900">{row.title}</span> : null}
              <span className="block break-words text-xs font-semibold text-zinc-500">{[row.person, row.place, formatDateTime(row.at)].filter(Boolean).join(" · ")}</span>
            </span>
            <span className="flex-none text-end">
              {formatMoney(row.amount, row.currency) ? <span className="block text-sm font-black text-zinc-900">{formatMoney(row.amount, row.currency)}</span> : null}
              <span className="block text-xs font-bold text-zinc-600">{translateUi(titleCase(row.status || ""))}</span>
            </span>
          </li>
        ))}
      </ul>
      {error ? <p role="alert" className="py-2 text-sm font-bold text-red-700">{translateUi(error)}</p> : null}
      {busy ? <p className="flex items-center gap-2 py-2 text-xs font-bold text-zinc-500"><LoaderCircle size={14} className="animate-spin" /> {translateUi("Loading…")}</p> : null}
      {!busy && data && rows.length < area.count ? (
        <button type="button" onClick={() => load(rows.length)} className="my-1 h-9 rounded-md border border-zinc-300 bg-white px-3 text-xs font-black text-zinc-800">{translateUi("Show more")}</button>
      ) : null}
    </div>
  );
}

export default function AccountActivityPanel({ userId }) {
  useUiLocale();
  const [areas, setAreas] = useState(null);
  const [open, setOpen] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setAreas(null);
    setOpen("");
    setError("");
    getAccountActivity(userId)
      .then((value) => { if (active) setAreas(value); })
      .catch((problem) => { if (active) setError(inlineErrorMessage(problem, "Unable to load this account's activity.")); });
    return () => { active = false; };
  }, [userId]);

  if (error) return <p role="alert" className="text-sm font-bold text-red-700">{translateUi(error)}</p>;
  if (!areas) return <p className="flex items-center gap-2 py-8 text-sm font-bold text-zinc-500"><LoaderCircle size={16} className="animate-spin" /> {translateUi("Loading…")}</p>;

  return (
    <div className="space-y-5" data-account-activity>
      <p className="text-sm font-medium leading-6 text-zinc-600">{translateUi("Everything this account does on KunThai. Private messages and phone numbers are never shown here.")}</p>
      {groupActivity(areas).map((group) => (
        <section key={group.team}>
          <h3 className="mb-2 text-sm font-black text-zinc-950">{teamName(group.team)}</h3>
          <ul className="divide-y divide-zinc-100 overflow-hidden rounded-lg border border-zinc-200 bg-white">
            {group.areas.map((area) => (
              <li key={area.area} data-activity-area={area.area}>
                <button type="button" disabled={!area.count} aria-expanded={open === area.area} onClick={() => setOpen((value) => (value === area.area ? "" : area.area))}
                  className="flex min-h-12 w-full items-center gap-3 px-3 py-2 text-start enabled:hover:bg-zinc-50">
                  <span className={`min-w-0 flex-1 text-sm font-bold ${area.count ? "text-zinc-900" : "text-zinc-400"}`}>{translateUi(ACTIVITY_LABELS[area.area])}</span>
                  {area.lastAt ? <span className="hidden text-xs font-semibold text-zinc-500 sm:block">{translateUi("Last")} {formatRelativeTime(area.lastAt)}</span> : null}
                  <span className={`min-w-8 text-end text-sm font-black ${area.count ? "text-zinc-950" : "text-zinc-400"}`}>{Number(area.count).toLocaleString("en")}</span>
                  <ChevronDown size={16} className={`flex-none text-zinc-400 transition-transform ${open === area.area ? "rotate-180" : ""} ${area.count ? "" : "invisible"}`} />
                </button>
                {open === area.area ? <AreaRows userId={userId} area={area} /> : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
