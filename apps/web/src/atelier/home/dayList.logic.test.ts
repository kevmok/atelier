import { expect, it } from "vite-plus/test";

import { fixtureQueueCards } from "../queue/fixtures";
import type { QueueCard } from "../queue/model";
import { cardMinutes, dateChoices, dayList, suggestedChoice } from "./dayList.logic";
import type { HomeCardItem } from "./HomeView";
import { buildDay, emptyPlan } from "./plan.logic";
import { emptySweep, readBrief, type Sweep } from "./sweep.logic";

// Monday 10:00 in Chicago.
const now = Date.parse("2026-12-14T16:00:00Z");
const sample = fixtureQueueCards(now)[0]!;

function card(id: string, extra: Partial<QueueCard> = {}): HomeCardItem {
  const queue: QueueCard = {
    ...sample,
    id,
    kind: "action",
    draft: null,
    deadline: null,
    urgency: "normal",
    from_person: null,
    asked_twice: false,
    score: 0.5,
    ...extra,
  };
  return {
    key: id,
    anchorId: id,
    title: id,
    kind: queue.kind,
    deadline: queue.deadline,
    queue,
    space: null,
    icon: null,
    card: null,
  };
}
const thread: HomeCardItem = {
  key: "thread",
  anchorId: "thread",
  title: "thread",
  kind: "thread",
  deadline: null,
  space: null,
  icon: null,
  card: null,
};
const sweep = (extra: Partial<Sweep>): Sweep => ({
  ...emptySweep,
  at: new Date(now).toISOString(),
  ...extra,
});
function shown(items: HomeCardItem[], brief = emptySweep, limit: 15 | 60 | null = null) {
  const day = buildDay(items, emptyPlan, [], now, brief);
  const { sections, hidden } = dayList(items, day, now, limit);
  return { sections: sections.map((s) => [s.id, s.items.map((i) => i.key)]), hidden };
}

it("shows the whole day by due date, then who is asking, with agents after today", () => {
  const items = [
    thread,
    card("someday"),
    card("friday", { deadline: "2026-12-18" }),
    card("tonight", { deadline: "2026-12-14", score: 0.9 }),
    card("tonight-asked", { deadline: "2026-12-14", from_person: "Robin", score: 0.1 }),
    card("three-pm", { deadline: "2026-12-14T15:00:00-06:00" }),
    card("late", { deadline: "2026-12-11" }),
    card("later-still", { deadline: "2026-12-10" }),
    card("next-month", { deadline: "2027-01-20" }),
    card("asked-twice", { asked_twice: true }),
    card("asked-twice-friday", { asked_twice: true, deadline: "2026-12-18", from_person: "Kai" }),
  ];
  expect(shown(items).sections).toEqual([
    ["today", ["later-still", "late", "three-pm", "tonight-asked", "tonight", "asked-twice"]],
    ["agents", ["thread"]],
    ["week", ["asked-twice-friday", "friday"]],
    ["later", ["next-month"]],
    ["none", ["someday"]],
  ]);
});

it("puts work marked late without a date first, and leaves out what waits on someone else", () => {
  const items = [
    card("dated", { deadline: "2026-12-11" }),
    card("marked"),
    card("blocked"),
    card("maybe", { score: 0.9 }),
    card("plain"),
  ];
  for (const { queue } of items) Object.assign(queue!, { updated_at: "2026-12-14T15:00:00Z" });
  const signals = [
    { card: "marked", state: "overdue" as const },
    { card: "blocked", state: "waiting" as const },
    { card: "maybe", state: "optional" as const },
  ];
  expect(shown(items, sweep({ signals })).sections).toEqual([
    ["today", ["marked", "dated"]],
    ["none", ["plain", "maybe"]],
  ]);
});

it("keeps to the time the user has, and never loses a card nobody has timed", () => {
  const items = [card("short"), card("long"), card("unknown"), card("draft", { draft: "Hi" })];
  const brief = sweep({ minutes: { short: 15, long: 120 } });
  expect(shown(items, brief, 15)).toEqual({
    sections: [["none", ["short", "unknown", "draft"]]],
    hidden: 1,
  });
  expect(shown(items, brief, 60).hidden).toBe(1);
  expect(shown(items, brief).hidden).toBe(0);
  const guided = sweep({ guide: [{ id: "g", card: "long", say: "Do it", minutes: 30 }] });
  expect(cardMinutes(items[1]!, guided)).toBe(30);
  expect(cardMinutes(items[3]!, guided)).toBe(5);
});

it("reads estimates one by one, so a bad one never costs the rest", () => {
  const at = new Date(now).toISOString();
  const read = (minutes: unknown) => readBrief({ ...emptySweep, at, minutes }).minutes;
  expect(read({ a: 15, b: 0, c: "10", d: 29.6, e: Number.NaN })).toEqual({ a: 15, d: 30 });
  expect(read([5])).toBe(undefined);
  expect(read("soon")).toBe(undefined);
});

it("offers the next chance to do it and the week's last workday", () => {
  const hours = { workdays: [1, 2, 3, 4, 5], workdayEnd: 18.25 };
  const at = (time: string) => {
    const { soon, week } = dateChoices(Date.parse(time), hours);
    return [soon.name, soon.date, week.name, week.date];
  };
  expect(at("2026-12-14T10:00:00-06:00")).toEqual([
    "today",
    "2026-12-14",
    "this-week",
    "2026-12-18",
  ]);
  // After the workday's quarter past six.
  expect(at("2026-12-14T18:10:00-06:00")[0]).toBe("today");
  expect(at("2026-12-14T18:20:00-06:00").slice(0, 2)).toEqual(["tomorrow", "2026-12-15"]);
  // Friday has no later workday this week, and its evening leads to Monday.
  expect(at("2026-12-18T10:00:00-06:00")).toEqual([
    "today",
    "2026-12-18",
    "next-week",
    "2026-12-25",
  ]);
  expect(at("2026-12-18T20:00:00-06:00")).toEqual([
    "next-workday",
    "2026-12-21",
    "next-week",
    "2026-12-25",
  ]);
  expect(at("2026-12-20T10:00:00-06:00")).toEqual([
    "tomorrow",
    "2026-12-21",
    "this-week",
    "2026-12-25",
  ]);
});

it("suggests today for short work, this week for the rest and Drop for optional cards", () => {
  const items = [card("short"), card("long"), card("maybe")];
  for (const { queue } of items) Object.assign(queue!, { updated_at: "2026-12-14T15:00:00Z" });
  const brief = sweep({
    minutes: { short: 10, long: 90 },
    signals: [{ card: "maybe", state: "optional" }],
  });
  const day = buildDay(items, emptyPlan, [], now, brief);
  expect(items.map((item) => suggestedChoice(item, day))).toEqual(["soon", "week", "drop"]);
});
