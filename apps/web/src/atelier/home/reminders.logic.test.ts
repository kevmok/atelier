import { expect, it } from "vite-plus/test";
import { fixtureQueueCards } from "../queue/fixtures";
import { queueItem } from "./home.logic";
import { meetingKey } from "./meetingPrep.logic";
import { buildDay, emptyPlan } from "./plan.logic";
import { dueReminders } from "./reminders.logic";
import { emptySweep, type GuideItem, type Meeting } from "./sweep.logic";

const start = Date.parse("2026-12-14T17:00:00Z");
const minutes = (count: number) => start + count * 60_000;
const iso = (at: number) => new Date(at).toISOString();
const item = queueItem({ ...fixtureQueueCards(start)[0]!, id: "reply" }, []);
const call: Meeting = {
  title: "Garden planning",
  start: iso(start),
  end: iso(minutes(30)),
  prep: "Agree on the beds.",
  url: "https://calendar.google.com/calendar/event?eid=garden",
};
const step: GuideItem = {
  id: "robin",
  card: "reply",
  say: "Reply to Robin.",
  how: "Send the draft.",
  remindAt: iso(minutes(-60)),
};
const due = (
  at: number,
  { guide = [], meetings = [] }: { guide?: GuideItem[]; meetings?: Meeting[] },
  later: string[] = [],
) =>
  dueReminders(
    [item],
    buildDay([item], emptyPlan, [], at, { ...emptySweep, at: iso(at), guide, meetings }),
    at,
    later,
  );

it("reminds at the time asked, and skips one that is more than 15 minutes late", () => {
  const at = minutes(-60);
  expect(due(at - 60_000, { guide: [step] })).toEqual([]);
  expect(due(at, { guide: [step] })).toEqual([
    {
      key: JSON.stringify(["step", "robin", at]),
      at,
      title: "Reply to Robin.",
      body: "Send the draft.",
      opens: { card: "reply" },
    },
  ]);
  expect(due(at + 15 * 60_000, { guide: [step] })).toHaveLength(1);
  expect(due(at + 16 * 60_000, { guide: [step] })).toEqual([]);
  expect(due(at, { guide: [step] }, ["robin"])).toEqual([]);
  expect(due(at, { guide: [{ ...step, card: "closed" }] })).toEqual([]);
});

it("gives a new time its own reminder", () => {
  const moved = { ...step, remindAt: iso(minutes(-50)) };
  const key = (guide: GuideItem) => due(minutes(-50), { guide: [guide] })[0]?.key;
  expect(key(step)).toBe(key({ ...step, say: "Reply to Robin today." }));
  expect(key(moved)).not.toBe(key(step));
});

it("reminds ten minutes before a call unless it is one to skip", () => {
  expect(due(minutes(-11), { meetings: [call] })).toEqual([]);
  expect(due(minutes(-10), { meetings: [call] })).toEqual([
    {
      key: JSON.stringify(["call", meetingKey(call), minutes(-10)]),
      at: minutes(-10),
      title: "Garden planning",
      body: "Agree on the beds.",
      start: call.start,
      opens: { meeting: meetingKey(call) },
    },
  ]);
  expect(due(minutes(6), { meetings: [call] })).toEqual([]);
  const skipped = { ...call, choice: { go: false, why: "Read the notes." } };
  expect(due(minutes(-10), { meetings: [skipped] })).toEqual([]);
});

it("sends one reminder for a call that already has a written one close by", () => {
  const prep = (at: number): GuideItem => ({
    id: "prep",
    meeting: call.url!,
    say: "Get ready.",
    remindAt: iso(at),
  });
  const titles = (at: number) =>
    due(minutes(-10), { guide: [prep(at)], meetings: [call] }).map((r) => r.title);
  expect(titles(minutes(-15))).toEqual(["Get ready."]);
  expect(titles(minutes(-60))).toEqual(["Garden planning"]);
});
