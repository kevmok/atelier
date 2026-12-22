import { describe, expect, it } from "vite-plus/test";

import { fixtureQueueCards } from "../queue/fixtures";
import { queueItem } from "./home.logic";
import { buildDay, emptyPlan, type Plan } from "./plan.logic";
import {
  freeMinutes,
  planChoices,
  planEntries,
  recommend,
  schedule,
  swapFor,
  type PlanChoice,
} from "./proposal.logic";
import { emptySweep, type BuildIdea, type Sweep } from "./sweep.logic";

const HOURS = { workdays: [1, 2, 3, 4, 5], workdayStart: 8, workdayEnd: 18 };
// Tuesday 9:12 AM in the profile's time zone.
const NOW = Date.parse("2026-12-22T15:12:00Z");
const at = (time: string) => `2026-12-22T${time}:00Z`;
const call = (start: string, end: string) => ({ title: "Call", start: at(start), end: at(end) });

const choice = (key: string, minutes: number, extra: Partial<PlanChoice> = {}): PlanChoice => ({
  key,
  title: key,
  minutes,
  why: null,
  reason: "other",
  item: null,
  idea: null,
  ...extra,
});
const idea = (id: string, extra: Partial<BuildIdea> = {}): BuildIdea => ({
  id,
  title: id,
  why: "It helps.",
  ...extra,
});
const build = (key: string, minutes: number) =>
  choice(key, minutes, { reason: null, idea: idea(key) });

const sample = fixtureQueueCards(NOW)[0]!;
const card = (id: string, extra: Partial<typeof sample> = {}) =>
  queueItem(
    { ...sample, id, title: id, urgency: "normal", asked_twice: false, deadline: null, ...extra },
    [],
  );
const dayOf = (
  items: Parameters<typeof buildDay>[0],
  sweep: Partial<Sweep> = {},
  plan: Partial<Plan> = {},
) =>
  buildDay(items, { ...emptyPlan, date: "2026-12-22", ...plan }, [], NOW, {
    ...emptySweep,
    at: at("15:00"),
    ...sweep,
  });

describe("what could go in the plan", () => {
  it("puts what can't wait first, then the real work, then the rest as advised", () => {
    const items = [card("plain"), card("advised"), card("late", { deadline: "2026-12-20" })];
    const guide = [{ id: "g", card: "advised", say: "Do this one.", minutes: 5 }];
    const choices = planChoices(items, dayOf(items, { guide }), NOW, [idea("map")]);
    expect(choices.map(({ key }) => key)).toEqual(["late", "build:map", "advised", "plain"]);
    expect(choices[2]).toMatchObject({ why: "Do this one.", minutes: 5 });
  });

  it("offers work once when it is both an idea and a card", () => {
    const items = [card("a")];
    const choices = planChoices(items, dayOf(items), NOW, [idea("map", { card: "a" })]);
    expect(choices.map(({ key }) => key)).toEqual(["build:map"]);
  });
});

describe("the recommendation", () => {
  it("fills the free time and always keeps a place for one piece of real work", () => {
    const late = Array.from({ length: 8 }, (_, i) => choice(`late${i}`, 15, { reason: "late" }));
    const all = [...late, build("map", 90), build("demo", 60), choice("later", 10)];
    expect(recommend(all, [], NOW, HOURS)).toEqual([
      "late0",
      "late1",
      "late2",
      "late3",
      "late4",
      "map",
    ]);
    const some = [build("map", 90), choice("long", 60), choice("short", 10)];
    expect(recommend(some, [call("17:20", "23:59")], NOW, HOURS)).toEqual(["map", "short"]);
  });

  it("starts no real work without time for it, and keeps what can't wait", () => {
    const all = [choice("late", 60, { reason: "late" }), build("map", 90), choice("short", 10)];
    expect(recommend(all, [call("15:20", "23:59")], NOW, HOURS)).toEqual(["late"]);
  });
});

describe("times", () => {
  const meetings = [call("16:00", "17:00"), call("19:00", "19:30")];
  const times = (picks: readonly PlanChoice[]) =>
    schedule(picks, meetings, NOW, HOURS).map((slot) => [
      slot.choice.key,
      slot.start === null ? null : new Date(slot.start).toISOString().slice(11, 16),
      slot.minutes,
    ]);

  it("puts each thing in the first gap between calls that holds it", () => {
    expect(times([choice("a", 15), build("map", 120), choice("b", 20)])).toEqual([
      ["a", "15:15", 15],
      ["b", "15:30", 20],
      ["map", "17:00", 120],
    ]);
  });

  it("gives work longer than every gap the longest one, and says when nothing is left", () => {
    expect(times([build("big", 480), choice("b", 100)])).toEqual([
      ["b", "17:00", 100],
      ["big", "19:30", 270],
    ]);
    const full = [call("15:00", "23:50")];
    expect(schedule([choice("a", 15)], full, NOW, HOURS)[0]?.start).toBeNull();
    expect(freeMinutes(full, NOW, HOURS)).toBe(10);
  });
});

it("swaps work for work of the same kind, and comes round again after the last one", () => {
  const all = [build("map", 90), choice("a", 5), choice("b", 5), choice("c", 5), build("demo", 60)];
  expect(swapFor(all[0]!, all, ["map", "a"], [])?.key).toBe("demo");
  expect(swapFor(all[1]!, all, ["map", "a"], ["b"])?.key).toBe("c");
  expect(swapFor(all[3]!, all, ["map", "c"], ["b", "a"])?.key).toBe("b");
  expect(swapFor(all[1]!, all, ["map", "demo", "a", "b", "c"], [])).toBeNull();
});

it("shows the saved plan in order, without work that is done or put on hold", () => {
  const items = [card("a"), card("held", { held_at: at("15:00") })];
  const ideas = [idea("map"), idea("gone", { card: "done" }), idea("wait", { card: "held" })];
  const pins = ["build:map", "build:gone", "build:wait", "a", "missing"];
  const day = dayOf(items, { build: ideas }, { pins, at: { "build:map": NOW } });
  expect(day.pins).toEqual(["build:map", "a"]);
  expect(planEntries(items, day, ideas).map(({ key, start }) => [key, start])).toEqual([
    ["build:map", NOW],
    ["a", null],
  ]);
});
