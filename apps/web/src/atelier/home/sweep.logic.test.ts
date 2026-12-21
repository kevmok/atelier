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

const everything = briefSections(
  { demo: false, workflows: ["meetings", "briefing"] },
  true,
  false,
)!;

it("keeps the good items of a guide and drops the rest", () => {
  const good = {
    id: "reply",
    card: "a",
    say: "Reply to Lee.",
    how: "Send the draft.",
    minutes: 5,
    remindAt: "2026-09-08T14:00:00Z",
  };
  const guide = [
    good,
    { ...good, say: "Same id again." },
    { id: "no-words", say: " " },
    { id: "bad-time", say: "Reply.", remindAt: "soon" },
    { id: "bad-minutes", say: "Reply.", minutes: 0 },
    { id: 7, say: "Reply." },
    null,
    "reply",
    ...["b", "c", "d", "e", "f"].map((id) => ({ id, say: id })),
  ];
  const brief = readBrief({ ...snapshot, guide }, everything);
  expect(brief.guide?.map((item) => item.id)).toEqual(["reply", "b", "c", "d", "e"]);
  expect(brief.guide?.[0]).toEqual(good);
  expect(brief.guideAt).toBe(at);
  expect(brief.outcomes).toEqual([outcome]);
  const guideAt = "2026-09-08T09:00:00Z";
  expect(readBrief({ ...snapshot, guide, guideAt }, everything).guideAt).toBe(guideAt);
});

it("reads files without a guide, with a broken one, or with that workflow off", () => {
  for (const guide of [undefined, null, {}, "reply", []]) {
    const brief = readBrief({ ...snapshot, guide }, everything);
    expect(brief).not.toHaveProperty("guide");
    expect(brief.meetings).toEqual([meeting]);
  }
  const meetingsOnly = briefSections({ demo: false, workflows: ["meetings"] }, true, false)!;
  const guide = [{ id: "a", say: "Reply." }];
  expect(readBrief({ ...snapshot, guide }, meetingsOnly)).not.toHaveProperty("guide");
});

it("keeps a call when its advice is malformed, and only safe background links", () => {
  const read = (extra: object) =>
    readBrief({ ...snapshot, meetings: [{ ...meeting, ...extra }] }, everything).meetings;
  const choice = { go: false, why: "Read the notes." };
  const url = "https://example.invalid/notes";
  expect(
    read({
      choice,
      background: [
        { text: "Lee sent the totals.", url },
        { text: "No link." },
        { text: "Unsafe.", url: "javascript:alert(1)" },
        { text: "Has a password.", url: "https://lee:pw@example.invalid" },
        { text: "Not secure.", url: "http://example.invalid" },
        { text: " ", url },
        { url },
        "loose text",
      ],
    }),
  ).toEqual([
    {
      ...meeting,
      choice,
      background: [
        { text: "Lee sent the totals.", url },
        { text: "No link." },
        { text: "Unsafe." },
        { text: "Has a password." },
        { text: "Not secure." },
      ],
    },
  ]);
  expect(read({ choice: "go", background: "Lee" })).toEqual([meeting]);
});
