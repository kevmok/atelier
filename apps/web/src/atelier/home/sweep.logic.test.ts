import { expect, it } from "vite-plus/test";
import { briefSections, emptySweep, readBrief, waitingEntries } from "./sweep.logic";

const at = "2026-09-08T12:00:00Z";
const meeting = { title: "Planning", start: "2026-09-08T13:00:00Z" };
const outcome = { title: "Prepare the release", cards: ["a"] };
const reply = { card: "a", person: "Lee", url: "https://example.invalid/reply" };
const wait = { card: "a", person: "Lee", since: at, date: "2026-09-09" };
const snapshot = {
  at,
  meetings: [meeting],
  calendarUnavailable: false,
  outcomes: [outcome],
  replies: [reply],
  waiting: [wait],
};

it("skips briefing requests in demo, in a browser, or without a relevant workflow", () => {
  const enabled = { demo: false, workflows: ["meetings", "briefing", "follow-ups"] };
  expect(briefSections({ ...enabled, demo: true }, true, true)).toBeNull();
  expect(briefSections(enabled, false, true)).toBeNull();
  expect(briefSections({ demo: false, workflows: [] }, true, false)).toBeNull();
  expect(briefSections({ demo: false, workflows: ["review"] }, true, true)).toBeNull();
  expect(briefSections({ demo: false, workflows: ["follow-ups"] }, true, false)).toBeNull();
});

it("allows local agendas and outcomes without apps and discards every unselected section", () => {
  const enabled = (workflows: string[], slack = false) =>
    briefSections({ demo: false, workflows }, true, slack)!;
  expect(readBrief(snapshot, enabled(["meetings"]))).toEqual({
    ...emptySweep,
    at,
    meetings: [meeting],
    calendarUnavailable: false,
  });
  expect(readBrief(snapshot, enabled(["briefing", "follow-ups"]))).toEqual({
    ...emptySweep,
    at,
    outcomes: [outcome],
  });
  expect(readBrief(snapshot, enabled(["follow-ups"], true))).toEqual({
    ...emptySweep,
    at,
    replies: [reply],
  });
  expect(readBrief({ ...snapshot, at: "" })).toBe(emptySweep);
});

it("syncs only explicit Slack waits and allows clearing the last one", () => {
  const local = { person: "Pat", version: at, date: wait.date };
  expect(waitingEntries({ a: [local, { ...local, person: wait.person, since: at }] })).toEqual([
    wait,
  ]);
  expect(waitingEntries({ a: [local] })).toEqual([]);
  expect(waitingEntries({})).toEqual([]);
});

it("keeps triage evidence separate from newer meeting updates", () => {
  const signals = [{ card: "a", state: "waiting" }];
  const signalsAt = "2026-09-07T12:00:00Z";
  const data = { ...snapshot, signals, signalsAt, unavailable: ["Inbox"] };
  const section = (flow: string) => briefSections({ demo: false, workflows: [flow] }, true, false)!;
  expect(readBrief(data, section("triage"))).toEqual({
    ...emptySweep,
    at,
    signals,
    signalsAt,
    unavailable: ["Inbox"],
  });
  expect(readBrief(data, section("meetings")).signals).toBeUndefined();
});
