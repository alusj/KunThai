import assert from "node:assert/strict";
import test from "node:test";

import {
  copyOnlineDay,
  defaultOnlineDays,
  endsNextDay,
  firstOnlineDay,
  hoursForVehicle,
  nextOnlineChange,
  normalizeOnlineDays,
  onlineHoursDue,
  onlineTrack,
} from "./onlineHoursModel.js";

const off = { on: false, from: "08:00", to: "18:00" };
const on = (from, to) => ({ on: true, from, to });
// Monday 28 December 2026.
const monday = (hours, minutes = 0) => new Date(2026, 11, 28, hours, minutes);

test("each day keeps its own hours", () => {
  const days = [on("10:00", "12:00"), on("14:00", "20:00"), off, off, off, off, off];
  assert.deepEqual(nextOnlineChange(days, monday(9)), { kind: "start", at: monday(10) });
  assert.deepEqual(nextOnlineChange(days, monday(10)), { kind: "end", at: monday(12) });
  assert.deepEqual(nextOnlineChange(days, monday(12)), { kind: "start", at: new Date(2026, 11, 29, 14) });
  assert.deepEqual(nextOnlineChange(days, new Date(2026, 11, 30, 9)), { kind: "start", at: new Date(2027, 0, 4, 10) });
});

test("night hours end the next morning", () => {
  const days = [on("20:00", "02:00"), off, off, off, off, off, off];
  assert.equal(endsNextDay(days[0]), true);
  assert.deepEqual(nextOnlineChange(days, new Date(2026, 11, 29, 1)), { kind: "end", at: new Date(2026, 11, 29, 2) });
  assert.deepEqual(onlineTrack(days[0]), [{ left: 0, width: 8.3 }, { left: 83.3, width: 16.7 }]);
});

test("whole days that follow on from each other never stop", () => {
  assert.equal(nextOnlineChange(Array.from({ length: 7 }, () => on("00:00", "00:00")), monday(9)), null);
  assert.deepEqual(onlineTrack(on("00:00", "00:00")), [{ left: 0, width: 100 }]);
  const weekdays = [...Array.from({ length: 5 }, () => on("00:00", "00:00")), off, off];
  assert.deepEqual(nextOnlineChange(weekdays, monday(9)), { kind: "end", at: new Date(2027, 0, 2) });
});

test("no day on means nothing happens", () => {
  const days = Array.from({ length: 7 }, () => off);
  assert.equal(nextOnlineChange(days, monday(9)), null);
  assert.equal(firstOnlineDay(days), -1);
  assert.deepEqual(onlineTrack(off), []);
});

test("copying a day changes the times, not which days are on", () => {
  const days = [on("10:00", "12:00"), off, on("09:00", "17:00"), off, off, off, off];
  const copied = copyOnlineDay(days, 0);
  assert.deepEqual(copied.map((day) => day.on), days.map((day) => day.on));
  assert.ok(copied.every((day) => day.from === "10:00" && day.to === "12:00"));
});

test("unreadable saved hours fall back to the usual ones", () => {
  assert.deepEqual(normalizeOnlineDays(null), defaultOnlineDays());
  const broken = [{ on: true, from: "25:00", to: "18:00" }, off, off, off, off, off, off];
  assert.equal(normalizeOnlineDays(broken)[0].from, "08:00");
});

test("finds this dashboard's vehicle and notices when something is due", () => {
  const list = [
    { fleetId: "a", companyFleetId: null, enabled: true, nextChangeAt: "2026-12-28T10:00:00+00:00" },
    { fleetId: "b", companyFleetId: "c", enabled: false, nextChangeAt: null },
  ];
  assert.equal(hoursForVehicle(list, { fleetId: "a" }).fleetId, "a");
  assert.equal(hoursForVehicle(list, { companyFleetId: "c" }).fleetId, "b");
  assert.equal(hoursForVehicle(list, { fleetId: "z" }), null);
  assert.equal(onlineHoursDue(list, Date.parse("2026-12-28T09:59:00Z")), false);
  assert.equal(onlineHoursDue(list, Date.parse("2026-12-28T10:00:00Z")), true);
  assert.equal(onlineHoursDue([{ ...list[0], enabled: false }], Date.parse("2026-12-28T10:00:00Z")), false);
});
