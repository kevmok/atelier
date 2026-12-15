import { describe, expect, it } from "vite-plus/test";

import { fixtureSpaces, fixtureSpaceThreads } from "../spaces/fixtures";
import {
  activeSpaceRows,
  cardAnchorId,
  countWord,
  dayPart,
  lastSweepCheck,
  readySummaryText,
} from "./home.logic";

describe("dayPart", () => {
  it("greets by the local hour", () => {
    expect(dayPart(5)).toBe("morning");
    expect(dayPart(11)).toBe("morning");
    expect(dayPart(12)).toBe("afternoon");
    expect(dayPart(16)).toBe("afternoon");
    expect(dayPart(17)).toBe("evening");
    expect(dayPart(23)).toBe("evening");
    // Past midnight still reads as the evening, not a too-early "morning".
    expect(dayPart(0)).toBe("evening");
    expect(dayPart(4)).toBe("evening");
  });
});

describe("readySummaryText", () => {
  const copy = {
    none: "Nothing needs you right now.",
    one: (word: string) => `${word} thing is ready for you.`,
    other: (word: string) => `${word} things are ready for you.`,
  };

  it("spells small counts and uses digits from ten", () => {
    expect(readySummaryText(0, copy)).toBe("Nothing needs you right now.");
    expect(readySummaryText(1, copy)).toBe("One thing is ready for you.");
    expect(readySummaryText(6, copy)).toBe("Six things are ready for you.");
    expect(readySummaryText(9, copy)).toBe("Nine things are ready for you.");
    expect(readySummaryText(12, copy)).toBe("12 things are ready for you.");
  });

  it("opens a sentence with a capital", () => {
    expect(countWord(7)).toBe("Seven");
    expect(countWord(10)).toBe("10");
  });
});

describe("lastSweepCheck", () => {
  it("takes the newest ok run's finish time", () => {
    expect(
      lastSweepCheck({
        runs: [
          {
            status: "error",
            started_at: "2026-12-10T17:00:00Z",
            finished_at: "2026-12-10T17:00:30Z",
          },
          { status: "ok", started_at: "2026-12-10T16:00:00Z", finished_at: "2026-12-10T16:00:50Z" },
          { status: "ok", started_at: "2026-12-10T15:00:00Z", finished_at: "2026-12-10T15:00:40Z" },
        ],
      }),
    ).toBe("2026-12-10T16:00:50Z");
  });

  it("claims nothing when no sweep checked, or the body is unreadable", () => {
    expect(
      lastSweepCheck({ runs: [{ status: "skipped", finished_at: "2026-12-10T16:00Z" }] }),
    ).toBe(null);
    expect(lastSweepCheck({ runs: [] })).toBe(null);
    expect(lastSweepCheck(null)).toBe(null);
    expect(lastSweepCheck({ runs: [{ status: "ok", finished_at: "not a time" }] })).toBe(null);
  });
});

describe("activeSpaceRows", () => {
  const nowMs = Date.parse("2026-12-10T18:00:00.000Z");
  const now = new Date(nowMs).toISOString();

  it("lists Spaces with a running or waiting thread, waiting first", () => {
    const rows = activeSpaceRows(fixtureSpaces(nowMs), fixtureSpaceThreads(nowMs), now);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.running + row.waiting).toBeGreaterThan(0);
    const firstIdle = rows.findIndex((row) => row.waiting === 0);
    if (firstIdle >= 0) {
      expect(rows.slice(firstIdle).every((row) => row.waiting === 0)).toBe(true);
    }
  });

  it("leaves out Spaces where nothing runs or waits", () => {
    expect(activeSpaceRows(fixtureSpaces(nowMs), [], now)).toEqual([]);
  });
});

describe("cardAnchorId", () => {
  it("makes a thread key safe for an element id", () => {
    expect(cardAnchorId("env-1:thread-2")).toBe("atelier-card-env-1_thread-2");
    expect(cardAnchorId("qc-draft")).toBe("atelier-card-qc-draft");
  });
});
