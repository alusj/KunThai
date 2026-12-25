// Automatic online hours: a week of days, Monday first, each with its own
// start and end. Pure, so it runs under `node --test`. The same rules run in
// the database (20261228093700_urride_operator_online_hours.sql): an end at or
// before the start means the next day, and the same time twice is a whole day.

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY_MINUTES = 24 * 60;

export function defaultOnlineDays() {
  return Array.from({ length: 7 }, () => ({ on: true, from: "08:00", to: "18:00" }));
}

export function isClockTime(value) {
  return TIME.test(String(value || ""));
}

export function normalizeOnlineDays(days) {
  const fallback = defaultOnlineDays();
  if (!Array.isArray(days) || days.length !== 7) return fallback;
  return days.map((day, index) => ({
    on: Boolean(day?.on),
    from: isClockTime(day?.from) ? day.from : fallback[index].from,
    to: isClockTime(day?.to) ? day.to : fallback[index].to,
  }));
}

export function sameOnlineDays(a, b) {
  return a.every((day, index) => day.on === b[index].on && day.from === b[index].from && day.to === b[index].to);
}

function minutesOf(time) {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

// How long the day's hours last, in minutes.
function lengthOf(day) {
  const length = minutesOf(day.to) - minutesOf(day.from);
  return length > 0 ? length : length + DAY_MINUTES;
}

export function isWholeDay(day) {
  return day.from === day.to;
}

export function endsNextDay(day) {
  return !isWholeDay(day) && minutesOf(day.to) < minutesOf(day.from);
}

// The hours drawn on a line from midnight to midnight, in percent. Night
// hours come back in at the start of the line.
export function onlineTrack(day) {
  if (!day.on) return [];
  const start = minutesOf(day.from);
  const end = start + lengthOf(day);
  const percent = (minutes) => Math.round((minutes / DAY_MINUTES) * 1000) / 10;
  const parts = [{ left: percent(start), width: percent(Math.min(end, DAY_MINUTES) - start) }];
  if (end > DAY_MINUTES) parts.unshift({ left: 0, width: percent(end - DAY_MINUTES) });
  return parts;
}

// One day's times on every day that is on (days that are off keep theirs off).
export function copyOnlineDay(days, index) {
  const { from, to } = days[index];
  return days.map((day) => ({ ...day, from, to }));
}

// The day whose times "Use … every day" copies: the first one that is on.
export function firstOnlineDay(days) {
  return days.findIndex((day) => day.on);
}

// Monday first, from a Date (getDay() starts on Sunday).
export function weekdayIndex(date) {
  return (date.getDay() + 6) % 7;
}

function spansAround(days, now) {
  const spans = [];
  for (let step = -1; step <= 7; step += 1) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + step);
    const day = days[weekdayIndex(date)];
    if (!day.on) continue;
    const from = minutesOf(day.from);
    const to = minutesOf(day.to);
    const at = (extraDays, minutes) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + extraDays, 0, minutes);
    spans.push({ start: at(0, from), end: at(to <= from ? 1 : 0, to) });
  }
  return spans;
}

// What happens next on this phone's clock: { kind: "start" | "end", at } or
// null (no day is on, or the hours never stop). Days that follow on from each
// other count as one.
export function nextOnlineChange(days, now = new Date()) {
  const spans = spansAround(days, now);
  let until = null;
  for (const span of spans) {
    if (span.start <= now && span.end > now && (!until || span.end > until)) until = span.end;
  }
  if (!until) {
    const next = spans.find((span) => span.start > now);
    return next ? { kind: "start", at: next.start } : null;
  }
  for (const span of spans) {
    if (span.start <= until && span.end > until) until = span.end;
  }
  const lastEnd = spans[spans.length - 1].end;
  return until >= lastEnd && days.every((day) => day.on) ? null : { kind: "end", at: until };
}

// The saved hours of the vehicle on this dashboard, or null.
export function hoursForVehicle(list, { fleetId = "", companyFleetId = "" } = {}) {
  return (list || []).find((item) => (fleetId && item.fleetId === fleetId)
    || (companyFleetId && item.companyFleetId === companyFleetId)) || null;
}

// Whether any vehicle's next start or end has passed, so the app should ask
// the server to act now instead of waiting for its timer.
export function onlineHoursDue(list, now = Date.now()) {
  return (list || []).some((item) => item.enabled && item.nextChangeAt && Date.parse(item.nextChangeAt) <= now);
}
