import { describe, expect, it } from "vite-plus/test";

import {
  deadlineGroup,
  groupHomeCards,
  homeFilterChips,
  matchesHomeFilter,
  resolveHomeFilter,
  type HomeCardKind,
} from "./groups.logic";

// Friday 2026-12-11, 10:00 Central (CST, UTC-6).
const NOW = Date.parse("2026-12-11T16:00:00.000Z");

describe("deadlineGroup", () => {
  it("groups by Alex's Central day", () => {
    expect(deadlineGroup("2026-12-10", NOW)).toBe("overdue");
    expect(deadlineGroup("2026-12-08", NOW)).toBe("overdue");
    expect(deadlineGroup("2026-12-11", NOW)).toBe("today");
    expect(deadlineGroup("2026-12-12", NOW)).toBe("week");
    expect(deadlineGroup("2026-12-17", NOW)).toBe("week");
    // A week out the card shows "Dec 18", not a weekday, so it reads as later.
    expect(deadlineGroup("2026-12-18", NOW)).toBe("later");
    expect(deadlineGroup(null, NOW)).toBe("none");
    expect(deadlineGroup("someday", NOW)).toBe("none");
  });

  it("reads a date-only deadline as a local day, not midnight UTC", () => {
    // 23:59 Central on Thursday: Thursday's date is still today, Friday's is tomorrow.
    const lateThursday = Date.parse("2026-12-11T05:59:00.000Z");
    expect(deadlineGroup("2026-12-10", lateThursday)).toBe("today");
    expect(deadlineGroup("2026-12-11", lateThursday)).toBe("week");
    // One minute later it is Friday in Chicago.
    const fridayMidnight = Date.parse("2026-12-11T06:00:00.000Z");
    expect(deadlineGroup("2026-12-10", fridayMidnight)).toBe("overdue");
    expect(deadlineGroup("2026-12-11", fridayMidnight)).toBe("today");
  });

  it("puts a time that passed earlier today in overdue, not today", () => {
    expect(deadlineGroup("2026-12-11T15:00:00Z", NOW)).toBe("overdue");
    expect(deadlineGroup("2026-12-11T21:00:00Z", NOW)).toBe("today");
    // 05:00 UTC on the 12th is still 11pm on the 11th in Chicago.
    expect(deadlineGroup("2026-12-12T05:00:00Z", NOW)).toBe("today");
  });
});

const card = (key: string, kind: HomeCardKind, deadline: string | null = null) => ({
  key,
  kind,
  deadline,
});

describe("groupHomeCards", () => {
  it("puts agents first, then the due groups in order, keeping rank order inside each", () => {
    const groups = groupHomeCards(
      [
        card("t1", "thread"),
        card("q-none", "ask"),
        card("q-today-1", "action", "2026-12-11"),
        card("q-over", "meeting_followup", "2026-12-10"),
        card("t2", "thread"),
        card("q-week", "action", "2026-12-16"),
        card("q-today-2", "unsent_draft", "2026-12-11"),
        card("q-later", "ask", "2027-01-04"),
      ],
      NOW,
    );
    expect(groups.map((group) => [group.id, group.items.map((item) => item.key)])).toEqual([
      ["agents", ["t1", "t2"]],
      ["overdue", ["q-over"]],
      ["today", ["q-today-1", "q-today-2"]],
      ["week", ["q-week"]],
      ["later", ["q-later"]],
      ["none", ["q-none"]],
    ]);
  });

  it("skips empty groups", () => {
    const groups = groupHomeCards([card("a", "action"), card("b", "ask")], NOW);
    expect(groups.map((group) => group.id)).toEqual(["none"]);
    expect(groupHomeCards([], NOW)).toEqual([]);
  });
});

describe("filters", () => {
  const atlas = { id: "atlas", name: "Atlas" };
  const roadmap = { id: "roadmap", name: "Roadmap" };
  const items = [
    { kind: "thread" as const, space: atlas },
    { kind: "action" as const, space: null },
    { kind: "action" as const, space: roadmap },
    { kind: "unsent_draft" as const, space: atlas },
    { kind: "ask" as const, space: null },
  ];

  it("offers All, the types present in a fixed order, then Spaces with cards", () => {
    expect(homeFilterChips(items).map((chip) => [chip.id, chip.count])).toEqual([
      ["all", 5],
      ["kind:thread", 1],
      ["kind:unsent_draft", 1],
      ["kind:action", 2],
      ["kind:ask", 1],
      ["space:atlas", 2],
      ["space:roadmap", 1],
    ]);
  });

  it("leaves out a chip that would show every card", () => {
    const allActions = [
      { kind: "action" as const, space: atlas },
      { kind: "action" as const, space: atlas },
    ];
    expect(homeFilterChips(allActions).map((chip) => chip.id)).toEqual(["all"]);
    expect(homeFilterChips([]).map((chip) => [chip.id, chip.count])).toEqual([["all", 0]]);
  });

  it("matches by type or Space", () => {
    const shown = (filter: Parameters<typeof matchesHomeFilter>[1]) =>
      items.filter((item) => matchesHomeFilter(item, filter)).length;
    expect(shown("all")).toBe(5);
    expect(shown("kind:action")).toBe(2);
    expect(shown("kind:meeting_followup")).toBe(0);
    expect(shown("space:atlas")).toBe(2);
    expect(shown("space:nowhere")).toBe(0);
  });

  it("falls back to All when the active chip goes away", () => {
    const chips = homeFilterChips(items);
    expect(resolveHomeFilter("kind:action", chips)).toBe("kind:action");
    expect(resolveHomeFilter("kind:meeting_followup", chips)).toBe("all");
    expect(resolveHomeFilter("space:gone", chips)).toBe("all");
  });
});
