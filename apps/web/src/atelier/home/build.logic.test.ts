import { describe, expect, it } from "vite-plus/test";

import { fixturePromise, fixtureQueueCards } from "../queue/fixtures";
import { buildIdeas, freeTime } from "./build.logic";
import { queueItem } from "./home.logic";
import { openSteps } from "./doNext.logic";
import { buildDay, emptyPlan, focusChoices, inView } from "./plan.logic";
import { emptySweep, readBrief } from "./sweep.logic";

const HOURS = { workdays: [1, 2, 3, 4, 5], workdayStart: 8, workdayEnd: 18 };
// Tuesday 9:12 AM in the profile's time zone.
const NOW = Date.parse("2026-12-22T15:12:00Z");
const at = (time: string) => `2026-12-22T${time}:00Z`;
const call = (start: string, end?: string, go?: boolean) => ({
  title: "Call",
  start: at(start),
  ...(end ? { end: at(end) } : {}),
  ...(go === undefined ? {} : { choice: { go } }),
});

describe("free time", () => {
  it("is the first gap that fits the work", () => {
    const meetings = [call("16:00", "17:00"), call("18:00", "19:00")];
    expect(freeTime(meetings, NOW, 60, HOURS)).toEqual({
      start: Date.parse(at("17:00")),
      minutes: 60,
      now: false,
      rest: false,
    });
    expect(freeTime(meetings, NOW, 90, HOURS)).toMatchObject({
      start: Date.parse(at("19:00")),
      rest: true,
    });
    expect(freeTime(meetings, NOW, 45, HOURS)).toEqual({
      start: NOW,
      minutes: 48,
      now: true,
      rest: false,
    });
  });

  it("is the longest gap when nothing fits, and skips calls the user can miss", () => {
    const meetings = [call("16:00", "17:00", false), call("18:00", "23:00")];
    expect(freeTime(meetings, NOW, 400, HOURS)).toEqual({
      start: NOW,
      minutes: 168,
      now: true,
      rest: false,
    });
  });

  it("is nothing on a day off, after work or between back-to-back calls", () => {
    expect(freeTime([], Date.parse("2026-12-26T16:00:00Z"), 60, HOURS)).toBeNull();
    expect(freeTime([], Date.parse("2026-12-23T01:00:00Z"), 60, HOURS)).toBeNull();
    expect(freeTime([call("15:00", "20:00"), call("19:30")], NOW, 60, HOURS)?.start).toBe(
      Date.parse(at("20:30")),
    );
    expect(freeTime([call("15:00", "23:30")], NOW, 60, HOURS)).toBeNull();
  });
});

describe("build ideas", () => {
  const cards = fixtureQueueCards(NOW);
  const items = cards.map((card) => queueItem(card, []));
  const idea = (id: string, extra = {}) => ({
    id,
    title: "Draw the map",
    why: "It helps.",
    ...extra,
  });
  const dayWith = (build: unknown, buildAt = at("14:00"), list = items) =>
    buildDay(
      list,
      emptyPlan,
      [],
      NOW,
      readBrief({ ...emptySweep, at: at("15:00"), build, buildAt }),
    );

  it("reads each idea on its own, so a bad one costs only itself", () => {
    const { build } = dayWith([
      idea("a", { minutes: 90, url: "https://example.com/map" }),
      { id: "b", title: "No reason" },
      idea("a"),
      idea("c", { minutes: -5, url: "javascript:alert(1)" }),
    ]).sweep;
    expect(build).toEqual([idea("a", { minutes: 90, url: "https://example.com/map" }), idea("c")]);
    expect(dayWith("build something").sweep.build).toBeUndefined();
  });

  it("lasts over a weekend, but not a week", () => {
    expect(buildIdeas(items, dayWith([idea("a")], "2026-12-19T14:00:00Z"), NOW, null)).toHaveLength(
      1,
    );
    expect(buildIdeas(items, dayWith([idea("a")], "2026-12-15T14:00:00Z"), NOW, null)).toHaveLength(
      0,
    );
  });

  it("drops one whose card is done or on hold, and leads with the one under way", () => {
    const [first, second] = cards;
    const build = [idea("a", { card: first!.id }), idea("b"), idea("c", { card: second!.id })];
    const ids = (list: typeof items, started: string | null = null) =>
      buildIdeas(list, dayWith(build, undefined, list), NOW, started).map(({ id }) => id);
    expect(ids(items)).toEqual(["a", "b", "c"]);
    expect(ids(items, "c")).toEqual(["c", "a", "b"]);
    expect(ids(items.slice(1))).toEqual(["b", "c"]);
    const onHold = [{ ...first!, held_at: at("15:00") }, ...cards.slice(1)];
    expect(ids(onHold.map((card) => queueItem(card, [])))).toEqual(["b", "c"]);
  });
});

describe("on hold, and not agreed to yet", () => {
  const cards = [...fixtureQueueCards(NOW), fixturePromise(NOW)];
  const held = cards.map((card, index) =>
    index === 0 ? { ...card, held_at: at("15:00"), deadline: "2026-12-01" } : card,
  );
  const items = held.map((card) => queueItem(card, []));
  const guide = [
    { id: "held", card: held[0]!.id, say: "Send it." },
    { id: "promise", card: "qc-promise", say: "Send the template." },
  ];
  const day = buildDay(items, emptyPlan, [], NOW, { ...emptySweep, at: at("15:00"), guide });

  it("keeps a card on hold in Waiting, whatever its date", () => {
    const id = held[0]!.id;
    expect(day.held.has(id)).toBe(true);
    expect(day.overdue.has(id)).toBe(false);
    expect(inView("needs", day, id)).toBe(false);
    expect(inView("waiting", day, id)).toBe(true);
  });

  it("keeps a promise nobody confirmed out of the day and the advice", () => {
    expect([...day.asked]).toEqual(["qc-promise"]);
    expect(inView("needs", day, "qc-promise")).toBe(false);
    expect(inView("waiting", day, "qc-promise")).toBe(false);
    expect(openSteps(items, day)).toEqual([]);
    expect(focusChoices(items, day, NOW).rows.map((row) => row.item.key)).not.toContain(
      "qc-promise",
    );
  });
});
