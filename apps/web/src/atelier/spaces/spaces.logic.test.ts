import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ThreadGroup } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { FIXTURE_NOW_MS, fixtureThreadShells } from "../fixtures";
import { fixtureQueueCards } from "../queue/fixtures";
import {
  FIXTURE_FORMER_LEADS,
  fixtureSpaces,
  fixtureSpaceThreads,
  SPACE_FIXTURE_IDS,
  SPACE_FIXTURE_THREADS as T,
} from "./fixtures";
import { applySpace, parseSpace, readSpaceList, type Space } from "./model";
import {
  chatPreview,
  firstEmoji,
  importanceLevel,
  nextFormerLeads,
  openCardCount,
  parseFolders,
  pickableThreads,
  sameThreadGroup,
  spaceActivity,
  spaceChats,
  spaceCounts,
  spaceGroupName,
  spaceLeads,
  spaceMembers,
  spacePullRequests,
  spaceSections,
  pullRequestTotal,
  threadActivity,
} from "./spaces.logic";
import { currentProjects } from "./projects.logic";

const now = new Date(FIXTURE_NOW_MS).toISOString();
const threads = fixtureSpaceThreads(FIXTURE_NOW_MS);
const spaces = fixtureSpaces(FIXTURE_NOW_MS);
const space = (id: string) => spaces.find((candidate) => candidate.id === id)!;
const thread = (id: string) => threads.find((candidate) => candidate.id === id)!;
const home = fixtureThreadShells(FIXTURE_NOW_MS, { includeQuiet: true });
const homeThread = (id: string) => home.find((candidate) => candidate.id === id)!;

const PROBE: ThreadGroup = { id: "grp-probe", name: "Probe" };
function inGroup(shell: EnvironmentThreadShell, group: ThreadGroup = PROBE) {
  return { ...shell, group, source: { ...shell.source, group } };
}
const probeSpace = (lead: string | null = null): Space => ({
  ...space(SPACE_FIXTURE_IDS.personal),
  group_id: PROBE.id,
  lead_thread_id: lead,
});

describe("spaceMembers", () => {
  it("takes the threads in the Space's group and finds the lead among them", () => {
    const members = spaceMembers(space(SPACE_FIXTURE_IDS.atlas), threads);
    expect(members.members.map((member) => member.id)).toEqual([
      T.atlasLead,
      T.atlasQuestion,
      T.atlasCharts,
      T.atlasFeedback,
      T.atlasOldLead,
    ]);
    expect(members.lead?.id).toBe(T.atlasLead);
    expect(members.leadOutsideGroup).toBe(false);
  });

  it("leaves out archived and deleted threads and other groups' threads", () => {
    const archived = { ...inGroup(thread(T.loose)), archivedAt: now };
    const deleted = { ...inGroup(thread(T.looseOther)), deletedAt: now };
    const elsewhere = inGroup(thread(T.mcpLead), { id: "grp-other", name: "Other" });
    const members = spaceMembers(probeSpace(), [archived, deleted, elsewhere]);
    expect(members.members).toEqual([]);
  });

  it("keeps a lead that sits outside the group, and says so", () => {
    const member = inGroup(thread(T.loose));
    const members = spaceMembers(probeSpace(T.looseOther), [member, thread(T.looseOther)]);
    expect(members.members.map((entry) => entry.id)).toEqual([T.looseOther, T.loose]);
    expect(members.leadOutsideGroup).toBe(true);
  });

  it("has only the lead when the Space has no group yet", () => {
    const members = spaceMembers({ group_id: null, lead_thread_id: T.loose }, threads);
    expect(members.members.map((entry) => entry.id)).toEqual([T.loose]);
  });
});

describe("Space activity", () => {
  it("reads each thread as attention, running or idle", () => {
    expect(threadActivity(homeThread("fx-question"), now)).toBe("attention");
    expect(threadActivity(homeThread("fx-failed"), now)).toBe("attention");
    expect(threadActivity(thread(T.atlasLead), now)).toBe("running");
    expect(threadActivity(thread(T.loose), now)).toBe("idle");
  });

  it("lets snoozed and settled asks wait quietly, like Home", () => {
    expect(threadActivity(homeThread("fx-snoozed"), now)).toBe("idle");
    expect(threadActivity(homeThread("fx-settled"), now)).toBe("idle");
  });

  it("is attention if any member needs Alex, else running, else idle", () => {
    expect(
      spaceActivity([thread(T.loose), thread(T.atlasLead), homeThread("fx-question")], now),
    ).toBe("attention");
    expect(spaceActivity([thread(T.loose), thread(T.atlasLead)], now)).toBe("running");
    expect(spaceActivity([thread(T.loose)], now)).toBe("idle");
    expect(spaceActivity([], now)).toBe("idle");
  });

  it("gives each fixture Space the dot its threads call for", () => {
    const dot = (id: string) => spaceActivity(spaceMembers(space(id), threads).members, now);
    expect(dot(SPACE_FIXTURE_IDS.atlas)).toBe("attention");
    expect(dot(SPACE_FIXTURE_IDS.beacon)).toBe("attention");
    expect(dot(SPACE_FIXTURE_IDS.mcp)).toBe("running");
    expect(dot(SPACE_FIXTURE_IDS.roadmap)).toBe("idle");
    expect(dot(SPACE_FIXTURE_IDS.personal)).toBe("idle");
  });
});

describe("spaceChats", () => {
  const atlas = space(SPACE_FIXTURE_IDS.atlas);
  const chatsFor = (shells: ReadonlyArray<EnvironmentThreadShell>, formerLeadIds: string[]) =>
    spaceChats({ members: spaceMembers(atlas, shells), threads: shells, formerLeadIds, now });

  it("puts the lead first, then who needs Alex, then running, then the rest by recency", () => {
    const chats = chatsFor(threads, [...FIXTURE_FORMER_LEADS[SPACE_FIXTURE_IDS.atlas]!]);
    expect(chats.map((chat) => [chat.thread.id, chat.role, chat.activity])).toEqual([
      [T.atlasLead, "lead", "running"],
      [T.atlasQuestion, "member", "attention"],
      [T.atlasCharts, "member", "idle"],
      [T.atlasFeedback, "member", "idle"],
    ]);
  });

  it("hides an idle former lead but shows one that is working or asking", () => {
    const working = threads.map((shell) =>
      shell.id === T.atlasOldLead
        ? {
            ...shell,
            runtime: thread(T.atlasLead).runtime,
            latestRun: thread(T.atlasLead).latestRun,
          }
        : shell,
    );
    const asking = threads.map((shell) =>
      shell.id === T.atlasOldLead ? { ...shell, hasPendingUserInput: true } : shell,
    );
    const ids = (shells: ReadonlyArray<EnvironmentThreadShell>) =>
      chatsFor(shells, [T.atlasOldLead]).map((chat) => [chat.thread.id, chat.role]);
    expect(ids(threads)).not.toContainEqual([T.atlasOldLead, "former-lead"]);
    expect(ids(working)).toContainEqual([T.atlasOldLead, "former-lead"]);
    expect(ids(asking)).toContainEqual([T.atlasOldLead, "former-lead"]);
  });

  it("shows lineage: where a thread forked from and its running children", () => {
    const chats = chatsFor(threads, []);
    const lead = chats.find((chat) => chat.thread.id === T.atlasLead)!;
    const fork = chats.find((chat) => chat.thread.id === T.atlasFeedback)!;
    expect(lead.lineage).toBeNull();
    // The fork and the mobile subagent, which runs outside the group.
    expect([lead.children, lead.runningChildren]).toEqual([2, 1]);
    expect(fork.lineage).toEqual({
      kind: "fork",
      parentTitle: "Atlas traffic report for this week",
      parentInSpace: true,
    });
  });
});

describe("lead changes", () => {
  it("adds the old lead to the former leads and takes the new one out", () => {
    expect(nextFormerLeads([], "a", "b")).toEqual(["a"]);
    expect(nextFormerLeads(["a"], "b", "a")).toEqual(["b"]);
    expect(nextFormerLeads(["a", "b"], null, "c")).toEqual(["a", "b"]);
    expect(nextFormerLeads(["a"], "a", "a")).toEqual([]);
  });
});

describe("helpers", () => {
  it("makes a valid T3 group name from a Project name", () => {
    expect(spaceGroupName("  Atlas\u0007 run ")).toBe("Atlas  run");
    expect(Array.from(spaceGroupName("x".repeat(120)))).toHaveLength(80);
  });

  it("offers top-level live threads, newest first, minus the excluded ones", () => {
    const offered = pickableThreads(threads, { exclude: new Set([T.loose]) }).map(
      (shell) => shell.id,
    );
    expect(offered).not.toContain(T.loose);
    expect(offered).not.toContain(T.atlasSubagent);
    expect(offered[0]).toBe(T.atlasLead);
    expect(pickableThreads(threads, { query: "pricing" }).map((shell) => shell.id)).toEqual([
      T.looseOther,
    ]);
  });

  it("lists only open pull requests, by thread", () => {
    const groups = spacePullRequests(spaceMembers(space(SPACE_FIXTURE_IDS.atlas), threads).members);
    expect(
      groups.map((group) => [group.thread.id, group.pullRequests.map((pr) => pr.number)]),
    ).toEqual([[T.atlasCharts, [128]]]);
  });

  it("counts open cards from the live list once it loads, else from the Space row", () => {
    const cards = fixtureQueueCards(FIXTURE_NOW_MS).map((card, index) => ({
      ...card,
      space_id: index < 2 ? SPACE_FIXTURE_IDS.atlas : null,
    }));
    const atlas = space(SPACE_FIXTURE_IDS.atlas);
    expect(openCardCount({ ...atlas, open_cards: 7 }, null)).toBe(7);
    expect(openCardCount({ ...atlas, open_cards: null }, null)).toBe(0);
    expect(openCardCount({ ...atlas, open_cards: 7 }, cards)).toBe(2);
  });

  it("names the Space each thread leads, leaving out the one being edited", () => {
    expect([...spaceLeads(spaces)]).toEqual([
      [T.atlasLead, "Atlas"],
      [T.beaconLead, "Beacon"],
      [T.mcpLead, "Launch Kit"],
    ]);
    expect(spaceLeads(spaces, SPACE_FIXTURE_IDS.atlas).has(T.atlasLead)).toBe(false);
  });

  it("compares groups by id and name, as the server does", () => {
    expect(sameThreadGroup(PROBE, { ...PROBE })).toBe(true);
    expect(sameThreadGroup(PROBE, { ...PROBE, name: "Renamed" })).toBe(false);
    expect(sameThreadGroup(null, undefined)).toBe(true);
    expect(sameThreadGroup(PROBE, null)).toBe(false);
  });

  it("reads folders one per line and importance as the nearest level", () => {
    expect(parseFolders(" /a \n\n/b\r\n/a\n")).toEqual(["/a", "/b"]);
    expect(importanceLevel(0.9)).toBe(1);
    expect(importanceLevel(0.6)).toBe(0.5);
    expect(importanceLevel(0)).toBe(0.25);
  });
});

describe("Space model", () => {
  it("reads Spaces from the wire, skipping unreadable ones, open_cards optional", () => {
    const list = readSpaceList({
      spaces: [
        { id: "atlas", name: "Atlas", importance: 0.9, folders: ["/a", 3], open_cards: 2 },
        { id: "", name: "No id" },
        { id: "x", name: "Old server", importance: 7 },
      ],
    });
    expect(
      list?.map((entry) => [entry.id, entry.folders, entry.importance, entry.open_cards]),
    ).toEqual([
      ["atlas", ["/a"], 0.9, 2],
      ["x", [], 1, null],
    ]);
    expect(readSpaceList({})).toBeNull();
    expect(parseSpace(null)).toBeNull();
  });

  it("keeps the list's open-card count when a write answers without one", () => {
    const atlas = space(SPACE_FIXTURE_IDS.atlas);
    const next = applySpace(spaces, { ...atlas, name: "Atlas 2", open_cards: null });
    expect(next.find((entry) => entry.id === atlas.id)).toMatchObject({
      name: "Atlas 2",
      open_cards: 2,
    });
  });
});

describe("spaceCounts", () => {
  const threads = fixtureSpaceThreads(FIXTURE_NOW_MS);
  const now = new Date(FIXTURE_NOW_MS).toISOString();
  const spaceById = (id: string) => fixtureSpaces(FIXTURE_NOW_MS).find((space) => space.id === id)!;

  it("adds the threads asking for Alex to the open decisions, and counts what runs", () => {
    const atlas = spaceMembers(spaceById(SPACE_FIXTURE_IDS.atlas), threads);
    expect(spaceCounts(atlas.members, 2, now)).toEqual({ needYou: 3, running: 1 });
  });

  it("is zero for a Space with no threads", () => {
    expect(spaceCounts([], 0, now)).toEqual({ needYou: 0, running: 0 });
  });
});

describe("spaceSections", () => {
  it("puts Work first, files a Space with no section under Work, and keeps the order", () => {
    const spaces = currentProjects(fixtureSpaces(FIXTURE_NOW_MS)).map((space) =>
      space.id === SPACE_FIXTURE_IDS.mcp ? { ...space, section: null } : space,
    );
    expect(
      spaceSections(spaces).map((group) => [group.section, group.spaces.map((space) => space.id)]),
    ).toEqual([
      [
        "work",
        [
          SPACE_FIXTURE_IDS.atlas,
          SPACE_FIXTURE_IDS.beacon,
          SPACE_FIXTURE_IDS.mcp,
          SPACE_FIXTURE_IDS.roadmap,
        ],
      ],
      ["personal", [SPACE_FIXTURE_IDS.personal]],
    ]);
  });

  it("leaves out an empty section", () => {
    const work = fixtureSpaces(FIXTURE_NOW_MS).filter((space) => space.section === "work");
    expect(spaceSections(work).map((group) => group.section)).toEqual(["work"]);
    expect(spaceSections([])).toEqual([]);
  });
});

describe("firstEmoji", () => {
  it("keeps one emoji, including flags, keycaps, skin tones and ZWJ sequences", () => {
    expect(firstEmoji("💾")).toBe("💾");
    expect(firstEmoji("  ⚔️ ")).toBe("⚔️");
    expect(firstEmoji("🇺🇸")).toBe("🇺🇸");
    expect(firstEmoji("👍🏽")).toBe("👍🏽");
    expect(firstEmoji("🧑‍💻🎨")).toBe("🧑‍💻");
    expect(firstEmoji("🛠️ tools")).toBe("🛠️");
  });

  it("is null for empty text or text that does not start with an emoji", () => {
    expect(firstEmoji("")).toBeNull();
    expect(firstEmoji("   ")).toBeNull();
    expect(firstEmoji("Atlas")).toBeNull();
    expect(firstEmoji("a💾")).toBeNull();
  });
});

describe("chatPreview", () => {
  const threads = fixtureSpaceThreads(FIXTURE_NOW_MS);
  const byId = (id: string) => threads.find((thread) => thread.id === id)!;

  it("is the latest visible message on one line", () => {
    expect(chatPreview(byId(T.atlasLead))).toBe(
      "I’ve classified 60% of web tickets. Next up are the mobile tickets.",
    );
    const multiline = {
      ...byId(T.atlasLead),
      source: {
        ...byId(T.atlasLead).source,
        latestVisibleMessage: {
          ...byId(T.atlasLead).source.latestVisibleMessage!,
          text: "  First line.\n\n  Second   line. ",
        },
      },
    };
    expect(chatPreview(multiline)).toBe("First line. Second line.");
  });

  it("is null without a message, and cuts a long one", () => {
    expect(chatPreview(byId(T.roadmapNotes))).toBeNull();
    const long = {
      ...byId(T.atlasLead),
      source: {
        ...byId(T.atlasLead).source,
        latestVisibleMessage: {
          ...byId(T.atlasLead).source.latestVisibleMessage!,
          text: "word ".repeat(100),
        },
      },
    };
    const preview = chatPreview(long)!;
    expect(preview.length).toBeLessThanOrEqual(241);
    expect(preview.endsWith("…")).toBe(true);
  });
});

describe("pullRequestTotal", () => {
  it("counts open pull requests across the Space's chats", () => {
    const threads = fixtureSpaceThreads(FIXTURE_NOW_MS);
    expect(pullRequestTotal(spacePullRequests(threads))).toBe(1);
    expect(pullRequestTotal([])).toBe(0);
  });
});
