import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { expect, it } from "vite-plus/test";
import { emptySweep, readBrief } from "./sweep.logic";
import { chatsToFile, chatsToSettle } from "./tidy";

const before = "2030-01-07T18:00:00Z";
const at = "2030-01-08T08:00:00Z";
const after = "2030-01-08T09:00:00Z";

const thread = (id: string, more: object = {}) =>
  ({
    id,
    archivedAt: null,
    deletedAt: null,
    settledOverride: null,
    runtime: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingBackgroundTasks: [],
    latestUserMessageAt: before,
    latestRun: { status: "completed", requestedAt: before, completedAt: before },
    lastVisitedAt: before,
    ...more,
  }) as unknown as EnvironmentThreadShell;
const project = (id: string, more: object = {}) => ({
  id,
  name: `Project ${id}`,
  group_id: `group-${id}`,
  status: "active" as const,
  ...more,
});
const move = (thread_id: string, project_id = "a") => ({ thread_id, project_id });
const none = new Set<string>();
const filed = (...args: Parameters<typeof chatsToFile>) =>
  chatsToFile(...args).map((chat) => [chat.thread.id, chat.group.id, chat.group.name]);
const settled = (more: object = {}) =>
  chatsToSettle([{ thread_id: "one", at }], [thread("one", more)]).length === 1;

it("reads only whole entries, one for each chat", () => {
  const brief = {
    ...emptySweep,
    at,
    chats: [move("one"), move("one", "b"), { thread_id: "two" }, "three", null],
    settle: [
      { thread_id: "one", at, why: "Done." },
      { thread_id: "two" },
      { thread_id: "three", at: "soon" },
    ],
  };
  expect(readBrief(brief)).toEqual({
    ...emptySweep,
    at,
    chats: [move("one")],
    settle: [{ thread_id: "one", at, why: "Done." }],
  });
  expect(readBrief({ ...emptySweep, at, chats: {}, settle: "all" })).toEqual({ ...emptySweep, at });
  const many = Array.from({ length: 40 }, (_, index) => move(String(index)));
  expect(readBrief({ ...emptySweep, at, chats: many }).chats).toHaveLength(20);
});

it("leaves chats alone when the user did not choose triage", () => {
  const sections = { meetings: true, outcomes: true, replies: true, triage: false };
  const brief = { ...emptySweep, at, chats: [move("one")], settle: [{ thread_id: "one", at }] };
  expect(readBrief(brief, sections)).toEqual({ ...emptySweep, at });
});

it("files a loose chat under a project on the list", () => {
  const spaces = [project("a"), project("b")];
  expect(filed([move("one", "b")], [thread("one")], spaces, none)).toEqual([
    ["one", "group-b", "Project b"],
  ]);
});

it("never files a chat that has a group, is gone, or was filed before", () => {
  const spaces = [project("a")];
  const file = (more: object, before = none) =>
    filed([move("one")], [thread("one", more)], spaces, before);
  expect(file({ group: { id: "other", name: "Other" } })).toEqual([]);
  expect(file({ archivedAt: before })).toEqual([]);
  expect(file({ deletedAt: before })).toEqual([]);
  expect(file({}, new Set(["one"]))).toEqual([]);
  expect(filed([move("gone")], [thread("one")], spaces, none)).toEqual([]);
});

it("files nothing under a project that is unknown, unconfirmed, dropped or has no group", () => {
  const spaces = [
    project("asked", { status: "suggested" }),
    project("no", { status: "dropped" }),
    project("bare", { group_id: null }),
  ];
  for (const id of ["asked", "no", "bare", "unknown"])
    expect(filed([move("one", id)], [thread("one")], spaces, none)).toEqual([]);
});

it("settles a finished chat that nobody touched since the agent read it", () => {
  expect(settled()).toBe(true);
  expect(settled({ latestUserMessageAt: after })).toBe(false);
  expect(settled({ latestRun: { requestedAt: after, completedAt: null } })).toBe(false);
  expect(settled({ latestRun: { requestedAt: before, completedAt: after } })).toBe(false);
  expect(settled({ lastVisitedAt: after })).toBe(false);
});

it("never settles a chat the user keeps, or one that still runs or waits", () => {
  for (const kept of [
    { settledOverride: "active" },
    { settledOverride: "settled" },
    { autoSettleDisabledAt: before },
    { pinnedAt: before },
    { snoozedUntil: after },
    { archivedAt: before },
    { deletedAt: before },
    { runtime: { status: "running" } },
    { hasPendingApprovals: true },
    { hasPendingUserInput: true },
    { pendingBackgroundTasks: [{ id: "watch" }] },
    { pendingGuestMessageCount: 1 },
  ])
    expect(settled(kept), JSON.stringify(kept)).toBe(false);
  expect(chatsToSettle([{ thread_id: "gone", at }], [thread("one")])).toEqual([]);
});
