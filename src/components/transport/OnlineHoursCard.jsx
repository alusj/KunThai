import { useEffect, useId, useMemo, useState } from "react";
import { FiClock, FiCopy } from "react-icons/fi";

import { t, useI18n } from "../../i18n";
import { shortErrorToast } from "../../Backend/services/friendlyErrorService";
import { turnOnPhoneAlerts } from "../../Backend/services/phoneAlertsService";
import { getPushStatus } from "../../Backend/services/pushService";
import { showToast } from "../../Backend/services/toastService";
import {
  keptOnlineHours,
  loadOnlineHours,
  phoneTimeZone,
  saveOnlineHours,
} from "../services/operatorOnlineHoursService";
import {
  copyOnlineDay,
  defaultOnlineDays,
  firstOnlineDay,
  hoursForVehicle,
  isClockTime,
  nextOnlineChange,
  normalizeOnlineDays,
  onlineTrack,
  sameOnlineDays,
} from "./onlineHoursModel";
import useOnlineHours from "./useOnlineHours";
import "./onlineHours.css";

function dayNames(locale, width) {
  const format = new Intl.DateTimeFormat(locale, { weekday: width });
  // 5 January 2026 is a Monday.
  return Array.from({ length: 7 }, (_, index) => format.format(new Date(2026, 0, 5 + index)));
}

function whenText(locale, date) {
  const today = new Date().toDateString() === date.toDateString();
  return new Intl.DateTimeFormat(locale, {
    ...(today ? {} : { weekday: "short" }),
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function Switch({ checked, label, onChange, small = false }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className="grid shrink-0 touch-manipulation place-items-center py-2"
    >
      <span
        className={`relative block rounded-full transition-colors duration-200 ${small ? "h-6 w-10" : "h-7 w-12"} ${
          checked ? "bg-green-600" : "bg-gray-300"
        }`}
      >
        <span
          className={`absolute left-0.5 top-0.5 rounded-full bg-[#fff] shadow transition-transform duration-200 ${
            small ? "h-5 w-5" : "h-6 w-6"
          } ${checked ? (small ? "translate-x-4" : "translate-x-5") : ""}`}
        />
      </span>
    </button>
  );
}

function TimeField({ value, label, disabled, onChange }) {
  return (
    <input
      type="time"
      value={value}
      aria-label={label}
      disabled={disabled}
      onChange={(event) => {
        // Cleared in the phone's picker: keep the time that was there.
        if (isClockTime(event.target.value)) onChange(event.target.value);
      }}
      className="kt-online-hours-time h-9 min-w-0 flex-1 rounded-xl bg-gray-100 px-1 text-center text-[13px] font-black text-gray-950 outline-none focus-visible:ring-2 focus-visible:ring-green-500"
    />
  );
}

/**
 * The card under the Online / Offline bar: when this vehicle goes online and
 * offline by itself, for each day of the week.
 *
 * vehicle: { fleetId, companyFleetId }
 * online: whether it is online now
 * onBeforeStart(): asked once automatic hours are being switched on (the
 *   location explanation), before saving.
 * onSaved(saved): the vehicle's saved hours, { active, enabled, … }.
 */
export default function OnlineHoursCard({ id, vehicle, online = false, onBeforeStart, onSaved }) {
  const { locale } = useI18n();
  const titleId = useId();
  const saved = useOnlineHours(vehicle);
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoadFailed(false);
    loadOnlineHours().catch(() => {
      // The phone's copy stays; without one, say so instead of guessing.
      if (alive && !keptOnlineHours()) setLoadFailed(true);
    });
    return () => {
      alive = false;
    };
  }, [attempt]);

  // Not before the saved hours are known, or new ones could be set over them.
  const known = keptOnlineHours() !== null;
  const savedDays = useMemo(() => normalizeOnlineDays(saved?.days), [saved?.days]);
  const savedEnabled = Boolean(saved?.enabled);
  const days = draft?.days || (saved ? savedDays : defaultOnlineDays());
  const enabled = draft?.enabled ?? savedEnabled;
  const changed = Boolean(draft) && (enabled !== savedEnabled || (enabled && !(saved && sameOnlineDays(days, savedDays))));
  const short = dayNames(locale, "short");
  const long = dayNames(locale, "long");
  // Some languages have no short day names (Arabic, Bengali, Urdu).
  const dayWidth = short.some((name) => name.length > 4) ? "w-[3.75rem]" : "w-9";
  const copyFrom = firstOnlineDay(days);
  const mixedTimes = copyFrom >= 0 && days.some((day) => day.on && (day.from !== days[copyFrom].from || day.to !== days[copyFrom].to));
  let next = enabled ? nextOnlineChange(days) : null;
  // Went offline themselves during these hours: what comes next is a start.
  if (next?.kind === "end" && !online && !draft) next = nextOnlineChange(days, next.at);
  const noDay = enabled && copyFrom < 0;
  const otherZone = savedEnabled && !draft && saved.timezone && saved.timezone !== phoneTimeZone() ? saved.timezone : "";

  function change(patch) {
    setDraft({ days, enabled, ...patch });
  }

  function changeDay(index, patch) {
    change({ days: days.map((day, position) => (position === index ? { ...day, ...patch } : day)) });
  }

  async function save(nextDraft) {
    if (saving) return;
    setSaving(true);
    try {
      if (nextDraft.enabled && !savedEnabled) await onBeforeStart?.();
      const list = await saveOnlineHours({ ...vehicle, ...nextDraft });
      setDraft(null);
      showToast(nextDraft.enabled ? t("onlineHours.saved") : t("onlineHours.switchedOff"), "success");
      onSaved?.(hoursForVehicle(list, vehicle));
      // The notice of each change needs notifications: ask while it is clear why.
      if (nextDraft.enabled && (await getPushStatus().catch(() => "")) === "disabled") {
        turnOnPhoneAlerts().catch(() => {});
      }
    } catch (error) {
      // Switching off did not save, so the switch goes back; changed times stay.
      if (!nextDraft.enabled) setDraft(null);
      showToast(shortErrorToast(error, t("onlineHours.saveError")), "danger");
    } finally {
      setSaving(false);
    }
  }

  function switchAll(on) {
    // Off is a decision of its own; on waits for the days to be looked at.
    if (!on && savedEnabled) {
      setDraft({ days, enabled: false });
      save({ days, enabled: false });
      return;
    }
    change({ enabled: on });
  }

  let status = "";
  if (noDay) status = t("onlineHours.pickDay");
  else if (otherZone) status = t("onlineHours.zone", { zone: otherZone.split("/").pop().replaceAll("_", " ") });
  else if (enabled && next) status = t(next.kind === "start" ? "onlineHours.nextStart" : "onlineHours.nextEnd", { when: whenText(locale, next.at) });
  else if (enabled) status = t("onlineHours.always");

  return (
    <section
      id={id}
      aria-labelledby={titleId}
      className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm"
      data-testid="online-hours-card"
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 id={titleId} className="text-base font-black leading-snug text-gray-950">{t("onlineHours.title")}</h3>
          <p className="mt-0.5 text-xs font-semibold leading-5 text-gray-500">{t("onlineHours.intro")}</p>
        </div>
        {loadFailed ? null : known ? (
          <Switch checked={enabled} label={t("onlineHours.title")} onChange={switchAll} />
        ) : (
          <span aria-hidden="true" className="my-2 block h-7 w-12 shrink-0 animate-pulse rounded-full bg-gray-200" />
        )}
      </div>

      {loadFailed ? (
        <div className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-amber-50 px-3 py-2.5">
          <p className="text-xs font-bold leading-5 text-amber-800">{t("onlineHours.loadError")}</p>
          <button type="button" onClick={() => setAttempt((value) => value + 1)} className="shrink-0 text-xs font-black text-amber-900 underline">
            {t("onlineHours.retry")}
          </button>
        </div>
      ) : (
        <div className="kt-online-hours-week" data-open={enabled || undefined} inert={enabled && !saving ? undefined : ""}>
          <div className="min-h-0 overflow-hidden">
            <ul className="mt-2">
              {days.map((day, index) => (
                <li key={long[index]} className="flex items-center gap-2 py-1" data-day={index} data-on={day.on || undefined}>
                  <span className={`${dayWidth} shrink-0 text-[13px] font-black ${day.on ? "text-gray-950" : "text-gray-400"}`}>{short[index]}</span>
                  <span className="min-w-0 flex-1">
                    {day.on ? (
                      <span className="flex items-center gap-1.5">
                        <TimeField value={day.from} label={t("onlineHours.from", { day: long[index] })} disabled={!enabled} onChange={(from) => changeDay(index, { from })} />
                        <span aria-hidden="true" className="text-xs font-black text-gray-400">–</span>
                        <TimeField value={day.to} label={t("onlineHours.to", { day: long[index] })} disabled={!enabled} onChange={(to) => changeDay(index, { to })} />
                      </span>
                    ) : (
                      <span className="flex h-9 items-center text-[13px] font-bold text-gray-400">{t("onlineHours.dayOff")}</span>
                    )}
                    <span aria-hidden="true" dir="ltr" className="relative mt-1 block h-1 overflow-hidden rounded-full bg-gray-100">
                      {onlineTrack(day).map((part) => (
                        <span
                          key={part.left === 0 ? "morning" : "day"}
                          className="absolute inset-y-0 rounded-full bg-green-500 transition-all duration-300"
                          style={{ left: `${part.left}%`, width: `${part.width}%` }}
                        />
                      ))}
                    </span>
                  </span>
                  <Switch small checked={day.on} label={long[index]} onChange={(on) => changeDay(index, { on })} />
                </li>
              ))}
            </ul>

            {mixedTimes ? (
              <button
                type="button"
                onClick={() => change({ days: copyOnlineDay(days, copyFrom) })}
                className="mt-1 inline-flex min-h-9 touch-manipulation items-center gap-1.5 text-xs font-black text-green-700"
              >
                <FiCopy size={14} aria-hidden="true" />
                {t("onlineHours.copy", { day: long[copyFrom] })}
              </button>
            ) : null}
          </div>
        </div>
      )}

      {status && !loadFailed ? (
        <p className={`mt-2 flex items-center gap-1.5 text-xs font-black ${noDay ? "text-amber-700" : "text-gray-950"}`} data-testid="online-hours-next">
          <FiClock size={14} aria-hidden="true" className="shrink-0" />
          {status}
        </p>
      ) : null}
      {enabled && !loadFailed ? <p className="mt-1 text-xs font-semibold leading-5 text-gray-500">{t("onlineHours.note")}</p> : null}

      {changed && enabled && !loadFailed ? (
        <button
          type="button"
          onClick={() => save({ days, enabled })}
          disabled={saving || noDay}
          aria-busy={saving || undefined}
          className="kt-touchable mt-3 h-11 w-full touch-manipulation rounded-xl bg-green-700 text-sm font-black text-[#fff] transition disabled:opacity-60"
        >
          {saving ? t("onlineHours.saving") : t("onlineHours.save")}
        </button>
      ) : null}
    </section>
  );
}
