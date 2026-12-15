import { describe, expect, it } from "vite-plus/test";

import {
  groupSpacesBySection,
  isNavItemSelected,
  spaceForThread,
  spaceInitial,
} from "./sidebar.logic";

describe("isNavItemSelected", () => {
  it("selects Home and Pulse on their pages, with or without a trailing slash", () => {
    expect(isNavItemSelected("home", "/home")).toBe(true);
    expect(isNavItemSelected("home", "/home/")).toBe(true);
    expect(isNavItemSelected("pulse", "/pulse")).toBe(true);
    expect(isNavItemSelected("home", "/pulse")).toBe(false);
  });

  it("selects Spaces on the index only, not on a Space's overview", () => {
    expect(isNavItemSelected("spaces", "/spaces")).toBe(true);
    expect(isNavItemSelected("spaces", "/spaces/")).toBe(true);
    expect(isNavItemSelected("spaces", "/spaces/atlas")).toBe(false);
  });

  it("selects nothing on a thread or the root", () => {
    for (const item of ["home", "spaces", "pulse"] as const) {
      expect(isNavItemSelected(item, "/")).toBe(false);
      expect(isNavItemSelected(item, "/local/thread-1")).toBe(false);
    }
  });
});

describe("groupSpacesBySection", () => {
  it("puts Work first and Personal second, keeping each group's order", () => {
    const groups = groupSpacesBySection([
      { id: "atelier", section: "personal" as const },
      { id: "atlas", section: "work" as const },
      { id: "roadmap", section: "work" as const },
    ]);
    expect(groups.map((group) => group.section)).toEqual(["work", "personal"]);
    expect(groups[0]!.spaces.map((space) => space.id)).toEqual(["atlas", "roadmap"]);
    expect(groups[1]!.spaces.map((space) => space.id)).toEqual(["atelier"]);
  });

  it("counts a Space without a section as work", () => {
    const groups = groupSpacesBySection([{ id: "new", section: null }]);
    expect(groups).toEqual([{ section: "work", spaces: [{ id: "new", section: null }] }]);
  });

  it("leaves out an empty group", () => {
    const groups = groupSpacesBySection([{ id: "atelier", section: "personal" as const }]);
    expect(groups.map((group) => group.section)).toEqual(["personal"]);
    expect(groupSpacesBySection([])).toEqual([]);
  });
});

describe("spaceInitial", () => {
  it("takes the first letter or digit, upper-cased", () => {
    expect(spaceInitial("atlas")).toBe("A");
    expect(spaceInitial("  launch kit")).toBe("L");
    expect(spaceInitial("3D prints")).toBe("3");
    expect(spaceInitial("éclair")).toBe("É");
  });

  it("falls back to a dot when the name has no letter", () => {
    expect(spaceInitial("--")).toBe("·");
  });
});

describe("spaceForThread", () => {
  const spaces = [
    { id: "atlas", group_id: "g-atlas", lead_thread_id: "lead-atlas" },
    { id: "roadmap", group_id: "g-roadmap", lead_thread_id: null },
  ];

  it("finds the Space whose lead the thread is, even outside the group", () => {
    expect(spaceForThread(spaces, { id: "lead-atlas", group: null })?.id).toBe("atlas");
  });

  it("finds the Space that owns the thread's group", () => {
    expect(spaceForThread(spaces, { id: "t1", group: { id: "g-roadmap" } })?.id).toBe("roadmap");
  });

  it("returns null for a thread in no Space", () => {
    expect(spaceForThread(spaces, { id: "t2", group: { id: "g-other" } })).toBeNull();
    expect(spaceForThread(spaces, { id: "t3" })).toBeNull();
  });
});
