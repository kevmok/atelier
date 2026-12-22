import { describe, expect, it } from "vite-plus/test";

import { FIXTURE_NOW_MS } from "../fixtures";
import { fixtureSpaces, fixtureSpaceThreads, SPACE_FIXTURE_IDS as ID } from "./fixtures";
import { parseSpace, readProjectLog, type Space } from "./model";
import {
  currentProjects,
  dueSoon,
  formChanges,
  linkChanges,
  linksText,
  loggedDate,
  newChatMessage,
  parseLinks,
  projectForm,
  projectRows,
  restingProjects,
  suggestedProjects,
  workMessage,
} from "./projects.logic";

const now = new Date(FIXTURE_NOW_MS).toISOString();
const spaces = fixtureSpaces(FIXTURE_NOW_MS);
const space = (id: string, changes: Partial<Space> = {}): Space => ({
  ...spaces.find((candidate) => candidate.id === id)!,
  ...changes,
});
const ids = (list: ReadonlyArray<Space>) => list.map(({ id }) => id);

describe("which projects show where", () => {
  it("keeps active and ongoing ones current, and suggestions and the rest apart", () => {
    expect(ids(currentProjects(spaces))).toEqual([
      ID.atlas,
      ID.beacon,
      ID.mcp,
      ID.roadmap,
      ID.personal,
    ]);
    expect(ids(suggestedProjects(spaces))).toEqual([ID.suggested]);
    expect(
      ids(
        restingProjects([
          space(ID.atlas, { status: "dropped" }),
          space(ID.beacon, { status: "done" }),
          space(ID.mcp, { status: "paused" }),
        ]),
      ),
    ).toEqual([ID.mcp, ID.beacon, ID.atlas]);
  });

  it("puts a close date first, then a waiting chat, then the user's own order", () => {
    const threads = fixtureSpaceThreads(FIXTURE_NOW_MS);
    const list = [
      space(ID.mcp, { due: null }),
      space(ID.beacon, { due: null }),
      space(ID.roadmap, { due: "2026-12-12" }),
      space(ID.atlas, { due: "2026-12-11" }),
      // Months away, so it waits its turn.
      space(ID.personal, { due: "2027-03-01" }),
    ];
    expect(projectRows(list, threads, now).map((row) => row.space.id)).toEqual([
      ID.atlas,
      ID.roadmap,
      ID.beacon,
      ID.mcp,
      ID.personal,
    ]);
  });

  it("counts a missed date as close", () => {
    expect(dueSoon({ due: "2026-12-01" }, FIXTURE_NOW_MS)).toBe(true);
    expect(dueSoon({ due: "2026-12-24" }, FIXTURE_NOW_MS)).toBe(true);
    expect(dueSoon({ due: "2026-12-25" }, FIXTURE_NOW_MS)).toBe(false);
    expect(dueSoon({ due: null }, FIXTURE_NOW_MS)).toBe(false);
  });
});

describe("the links field", () => {
  it("reads a name before or after the link, and says which line has none", () => {
    expect(
      parseLinks(
        "Q1 plan https://a.example/plan\n\nhttps://b.example/x\nhttps://c.example the board",
      ),
    ).toEqual({
      links: [
        { url: "https://a.example/plan", label: "Q1 plan" },
        { url: "https://b.example/x", label: null },
        { url: "https://c.example", label: "the board" },
      ],
      unread: null,
    });
    expect(parseLinks("ask Robin\nhttps://b.example/x").unread).toBe("ask Robin");
  });

  it("round-trips, and sends only what was added, renamed or removed", () => {
    const before = space(ID.atlas).links;
    expect(parseLinks(linksText(before)).links).toEqual(before);
    expect(linkChanges(before, before)).toEqual({});
    const [first, plan, channel] = before;
    const added = { url: "https://b.example/x", label: null };
    expect(linkChanges(before, [first!, { ...plan!, label: "Plan" }, added])).toEqual({
      add_links: [{ ...plan!, label: "Plan" }, added],
      remove_links: [channel],
    });
  });
});

describe("formChanges", () => {
  it("sends nothing for an untouched form, so agents keep the fields", () => {
    for (const each of spaces) expect(formChanges(each, projectForm(each))).toEqual({});
  });

  it("sends what changed, and null for a field that was emptied", () => {
    const atlas = space(ID.atlas);
    expect(
      formChanges(atlas, {
        ...projectForm(atlas),
        role: "helping",
        led_by: " Taylor ",
        next_step: "",
        status: "paused",
      }),
    ).toEqual({ role: "helping", led_by: "Taylor", next_step: null, status: "paused" });
  });
});

it("writes a start message with the step, the date, the links and the limits", () => {
  const text = workMessage(space(ID.atlas));
  expect(text).toContain("Next step on Atlas: Choose the chart layout for the weekly report");
  expect(text).toContain("Due 2026-12-13: Taylor presents it");
  expect(text).toContain("Atlas plan https://www.notion.so/example/Atlas-plan-1234");
  expect(text).toMatch(/Don't send or post anything\.$/);
});

it("splits a logged date from what is due", () => {
  expect(loggedDate("2027-01-08: Robin needs the pick")).toEqual({
    date: "2027-01-08",
    what: "Robin needs the pick",
  });
  expect(loggedDate("2027-01-08")).toEqual({ date: "2027-01-08", what: "" });
  expect(loggedDate("soon")).toBeNull();
});

describe("reading a project from the queue", () => {
  it("treats a project from an older queue as active with nothing filled in", () => {
    expect(parseSpace({ id: "atlas", name: "Atlas" })).toMatchObject({
      status: "active",
      role: null,
      next_step: null,
      links: [],
    });
  });

  it("drops a link that is not https and a date it can't read", () => {
    expect(
      parseSpace({
        id: "atlas",
        name: "Atlas",
        due: "Friday",
        links: [{ url: "javascript:alert(1)", label: "x" }, null, { url: "https://a.example" }],
      }),
    ).toMatchObject({ due: null, links: [{ url: "https://a.example", label: null }] });
  });

  it("keeps the log lines it knows and never opens a link that is not https", () => {
    const line = {
      id: 1,
      at: now,
      by: "agent",
      what: "note",
      text: "Created DEMO-1",
      url: "file:///x",
    };
    expect(readProjectLog({ space: { log: [line, { ...line, what: "later" }, null] } })).toEqual([
      { ...line, url: null },
    ]);
    expect(readProjectLog({ space: {} })).toEqual([]);
  });
});

it("tells a new chat which project to read, after what the user typed", () => {
  const space = { id: "atlas", name: "Atlas" };
  const about = "This is about my project Atlas. Read it first with list_projects (id: atlas).";
  expect(newChatMessage(space, " What's left? ")).toBe(`What's left?\n\n${about}`);
  expect(newChatMessage(space, "")).toBe(about);
});
