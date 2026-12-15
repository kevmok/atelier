import { describe, expect, it } from "vite-plus/test";

import type { WorkProject } from "../work/work.logic";
import { findDeskShell, pickDeskProject, resolveDeskStatus } from "./desk.logic";

const shell = (id: string, archived = false) => ({
  id,
  archivedAt: archived ? "2026-12-10T10:00:00.000Z" : null,
  deletedAt: null,
});

const loaded = (deskThreadId: string | null) => ({ kind: "loaded" as const, deskThreadId });

describe("resolveDeskStatus", () => {
  it("waits for the settings, and says offline when the queue can't answer", () => {
    expect(
      resolveDeskStatus({ settings: { kind: "loading" }, shells: [], shellsLoaded: true }),
    ).toBe("loading");
    expect(
      resolveDeskStatus({ settings: { kind: "offline" }, shells: [], shellsLoaded: true }),
    ).toBe("offline");
  });

  it("is missing with no id stored", () => {
    expect(resolveDeskStatus({ settings: loaded(null), shells: [], shellsLoaded: true })).toBe(
      "missing",
    );
  });

  it("is ready when the stored thread exists and isn't archived", () => {
    expect(
      resolveDeskStatus({ settings: loaded("desk"), shells: [shell("desk")], shellsLoaded: true }),
    ).toBe("ready");
  });

  it("is missing when the thread is archived or gone", () => {
    expect(
      resolveDeskStatus({
        settings: loaded("desk"),
        shells: [shell("desk", true)],
        shellsLoaded: true,
      }),
    ).toBe("missing");
    expect(
      resolveDeskStatus({ settings: loaded("desk"), shells: [shell("other")], shellsLoaded: true }),
    ).toBe("missing");
  });

  it("keeps loading until the shells arrive, and for a Desk this window just started", () => {
    expect(resolveDeskStatus({ settings: loaded("desk"), shells: [], shellsLoaded: false })).toBe(
      "loading",
    );
    expect(
      resolveDeskStatus({
        settings: loaded("desk"),
        shells: [],
        shellsLoaded: true,
        startedThreadId: "desk",
      }),
    ).toBe("loading");
  });
});

describe("findDeskShell", () => {
  it("skips archived and deleted threads", () => {
    expect(findDeskShell([shell("desk")], "desk")?.id).toBe("desk");
    expect(findDeskShell([shell("desk", true)], "desk")).toBe(null);
    expect(findDeskShell([shell("desk")], null)).toBe(null);
  });
});

describe("pickDeskProject", () => {
  const project = (title: string, workspaceRoot: string): WorkProject => ({
    key: `env:${title}`,
    environmentId: "env",
    id: title,
    title,
    workspaceRoot,
  });

  it("starts Desk only in an unambiguous workspace folder", () => {
    const atelier = project("workspace", "/example/code/atelier");
    const configured = project("Demo", "/example/code/workspace/");
    const other = project("Other", "C:\\Example\\Workspace");
    expect(pickDeskProject([atelier, configured])).toBe(configured);
    expect(pickDeskProject([atelier])).toBeNull();
    expect(pickDeskProject([configured, other])).toBeNull();
    expect(pickDeskProject([configured, other], "c:/example/workspace/")).toBe(other);
    expect(pickDeskProject([])).toBeNull();
  });
});
