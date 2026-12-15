import { describe, expect, it } from "vite-plus/test";

import { deadlineSortMs, describeDeadline, snoozeTargets } from "./time.logic";

// Thursday 2026-12-10, 12:00 Central (CST, UTC-6).
const NOW = Date.parse("2026-12-10T18:00:00.000Z");

const chip = (value: string, now = NOW) => {
  const info = describeDeadline(value, now);
  return info && [info.day, info.dayName, info.time, info.overdue, info.soon];
};

describe("describeDeadline", () => {
  it("names today and tomorrow by the Central calendar, not UTC", () => {
    expect(chip("2026-12-10T21:00:00Z")).toEqual(["today", "", "3pm", false, true]);
    // 05:00 UTC on the 11th is still 11pm on the 10th in Chicago.
    expect(chip("2026-12-11T05:00:00Z")).toEqual(["today", "", "11pm", false, true]);
    expect(chip("2026-12-11T06:30:00Z")).toEqual(["tomorrow", "", "12:30am", false, false]);
    expect(chip("2026-12-10")).toEqual(["today", "", null, false, true]);
    expect(chip("2026-12-11")).toEqual(["tomorrow", "", null, false, false]);
  });

  it("reads a datetime without an offset as Central wall time", () => {
    expect(chip("2026-12-11T09:30")).toEqual(["tomorrow", "", "9:30am", false, false]);
  });

  it("uses the weekday within a week and the date after that", () => {
    expect(chip("2026-12-15")).toEqual(["weekday", "Tue", null, false, false]);
    expect(chip("2026-12-16T20:00:00Z")).toEqual(["weekday", "Wed", "2pm", false, false]);
    expect(chip("2026-12-18")).toEqual(["date", "Dec 18", null, false, false]);
  });

  it("marks passed deadlines overdue, and a date-only deadline only after its day ends", () => {
    expect(chip("2026-12-10T15:00:00Z")).toEqual(["today", "", "9am", true, false]);
    expect(chip("2026-12-09")).toEqual(["yesterday", "", null, true, false]);
    expect(chip("2026-12-07")).toEqual(["weekday", "Mon", null, true, false]);
    expect(describeDeadline("2026-12-10", Date.parse("2026-12-11T05:59:00Z"))?.overdue).toBe(false);
    expect(describeDeadline("2026-12-10", Date.parse("2026-12-11T06:00:00Z"))?.overdue).toBe(true);
  });

  it("returns null for a missing or unreadable deadline", () => {
    expect(describeDeadline(null, NOW)).toBeNull();
    expect(describeDeadline("next week", NOW)).toBeNull();
  });
});

describe("deadlineSortMs", () => {
  it("counts a date-only deadline as the end of that Central day", () => {
    expect(new Date(deadlineSortMs("2026-12-10")).toISOString()).toBe("2026-12-11T05:59:59.000Z");
    expect(deadlineSortMs(null)).toBe(Number.POSITIVE_INFINITY);
  });
});

describe("snoozeTargets", () => {
  it("offers an hour, 8am Central tomorrow and 8am Central next Monday", () => {
    expect(snoozeTargets(NOW)).toEqual({
      inAnHour: "2026-12-10T19:00:00.000Z",
      tomorrowMorning: "2026-12-11T14:00:00.000Z",
      nextMonday: "2026-12-14T14:00:00.000Z",
    });
  });

  it("goes a full week out on a Monday and to tomorrow on a Sunday night", () => {
    // Monday 10am Central.
    expect(snoozeTargets(Date.parse("2026-12-14T16:00:00Z")).nextMonday).toBe(
      "2026-12-21T14:00:00.000Z",
    );
    // Sunday 11pm Central is already Monday in UTC.
    const sundayNight = snoozeTargets(Date.parse("2026-12-14T05:00:00Z"));
    expect(sundayNight.tomorrowMorning).toBe("2026-12-14T14:00:00.000Z");
    expect(sundayNight.nextMonday).toBe("2026-12-14T14:00:00.000Z");
  });

  it("lands on 8am local across daylight saving changes", () => {
    // Saturday before spring forward (2027-03-14): Sunday 8am is CDT, UTC-5.
    expect(snoozeTargets(Date.parse("2027-03-13T18:00:00Z"))).toMatchObject({
      tomorrowMorning: "2027-03-14T13:00:00.000Z",
      nextMonday: "2027-03-15T13:00:00.000Z",
    });
    // Saturday before fall back (2026-11-01): Sunday 8am is CST, UTC-6.
    expect(snoozeTargets(Date.parse("2026-10-31T17:00:00Z")).tomorrowMorning).toBe(
      "2026-11-01T14:00:00.000Z",
    );
  });
});
