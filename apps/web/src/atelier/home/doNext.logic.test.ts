import { expect, it } from "vite-plus/test";
import { fixtureThreadShells } from "../fixtures";
import { fixtureQueueCards } from "../queue/fixtures";
import { isFresh, nextSteps, openSteps } from "./doNext.logic";
import { queueItem } from "./home.logic";
import { meetingKey } from "./meetingPrep.logic";
import { buildDay, emptyPlan, type Plan } from "./plan.logic";
import { emptySweep, type GuideItem, type Sweep } from "./sweep.logic";

// A Monday, 10:00 in the profile's zone.
const now = Date.parse("2026-12-14T16:00:00Z");
const hours = (count: number) => new Date(now - count * 3_600_000).toISOString();
const sample = fixtureQueueCards(now)[0]!;
const reply = queueItem({ ...sample, id: "reply", draft: "Hi" }, []);
const report = queueItem({ ...sample, id: "report", kind: "action", draft: null }, []);
const call = {
  title: "Garden planning",
  start: "2026-12-14T17:00:00Z",
  end: "2026-12-14T17:30:00Z",
  url: "https://calendar.google.com/calendar/event?eid=garden",
};
const guide: GuideItem[] = [
  { id: "a", card: "reply", say: "Reply to Robin." },
  { id: "b", card: "report", say: "Finish the report." },
  { id: "c", meeting: call.url, say: "Get ready for the call." },
  { id: "d", say: "Stretch." },
];
const day = (sweep: Partial<Sweep> = {}, plan: Partial<Plan> = {}, at = now) =>
  buildDay(
    [reply, report],
    { ...emptyPlan, ...plan },
    fixtureThreadShells(now, { includeQuiet: true }),
    at,
    { ...emptySweep, at: hours(1), guide, meetings: [call], ...sweep },
  );
const ids = (steps: readonly { id: string }[]) => steps.map((step) => step.id);

it("trusts advice from today, and for three hours at most during work hours", () => {
  const schedule = { workdays: [1, 2, 3, 4, 5], workdayStart: 8, workdayEnd: 18 };
  expect(isFresh(hours(3), now, schedule)).toBe(true);
  expect(isFresh(hours(3.1), now, schedule)).toBe(false);
  expect(isFresh(hours(3.1), now, { ...schedule, workdays: [2] })).toBe(true);
  expect(isFresh(hours(3.1), now, { ...schedule, workdayStart: 17 })).toBe(true);
  expect(isFresh(hours(17), now, { ...schedule, workdays: [] })).toBe(false);
  expect(isFresh("", now, schedule)).toBe(false);
  expect(isFresh(undefined, now, schedule)).toBe(false);
});

it("opens each item at its card, its draft or its call", () => {
  expect(openSteps([reply, report], day()).map((step) => step.target)).toEqual([
    { kind: "card", item: reply, draft: true },
    { kind: "card", item: report, draft: false },
    { kind: "meeting", event: call },
    { kind: "none" },
  ]);
});

it("drops an item once its card closes, its call ends or is hidden, or someone else has it", () => {
  expect(ids(openSteps([report], day()))).toEqual(["b", "c", "d"]);
  expect(ids(openSteps([reply, report], day({}, {}, Date.parse(call.end))))).toEqual([
    "a",
    "b",
    "d",
  ]);
  const hidden = buildDay(
    [reply, report],
    emptyPlan,
    [],
    now,
    { ...emptySweep, at: hours(1), guide, meetings: [call] },
    [meetingKey(call)],
  );
  expect(ids(openSteps([reply, report], hidden))).toEqual(["a", "b", "d"]);
  const waiting = day(
    {},
    {
      followUps: {
        reply: [{ person: "Robin", date: "2026-12-16", version: sample.updated_at }],
      },
      handoffs: { report: { thread: "fx-working", at: now } },
    },
  );
  expect(ids(openSteps([reply, report], waiting))).toEqual(["c", "d"]);
});

it("shows nothing when the advice is old, and leaves out what was put off", () => {
  const items = [reply, report];
  expect(ids(nextSteps(items, day(), now, ["a"]))).toEqual(["b", "c", "d"]);
  expect(nextSteps(items, day({ at: hours(4) }), now, [])).toEqual([]);
  // Newer meetings do not make older advice current again.
  expect(nextSteps(items, day({ guideAt: hours(4) }), now, [])).toEqual([]);
  expect(nextSteps(items, day({ guide: [] }), now, [])).toEqual([]);
});
