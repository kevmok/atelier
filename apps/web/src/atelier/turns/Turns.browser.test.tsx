import "~/index.css";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { createFixtureActions, FIXTURE_NOW_MS, fixtureThreadShells } from "../fixtures";
import { selectNeedsYou } from "../needsYou.logic";
import { NeedsYouCard } from "../NeedsYouCard";
import { SidebarTurnsView } from "../SidebarNeedsMe";
import { AgentStripView } from "./AgentStrip";
import { selectTurnRows, threadRef, type TurnRecords } from "./turns.logic";

const nowMs = FIXTURE_NOW_MS;
const scope = { now: new Date(nowMs).toISOString(), delegatedUnderParent: new Set<string>() };

function world() {
  const shells = fixtureThreadShells(nowMs, { includeQuiet: true });
  const idle = shells.find((thread) => thread.id === "fx-done")!;
  const done = { ...idle, runtime: { ...idle.runtime!, status: "completed" as const } };
  const asked = {
    ...done,
    id: "fx-asked" as typeof done.id,
    title: "Plan the Beacon demo",
  };
  const turns: TurnRecords = {
    [threadKey(threadRef(asked))]: {
      runId: asked.latestRun!.runId,
      at: asked.latestRun!.completedAt!,
      ask: { text: "Should the demo open with the report or the chat?", count: 3 },
      routine: false,
    },
    [threadKey(threadRef(done))]: {
      runId: done.latestRun!.runId,
      at: done.latestRun!.completedAt!,
      ask: null,
      routine: false,
    },
  };
  const threads = [...shells.filter((thread) => thread !== idle), done, asked];
  return {
    entries: selectNeedsYou(threads, { ...scope, turns }),
    ...selectTurnRows(threads, turns, scope),
  };
}

it("shows the closing question on the Home card and takes a reply there", async () => {
  const entry = world().entries.find((candidate) => candidate.status === "asked")!;
  const calls: object[] = [];
  await using screen = await render(
    <div className="w-160 bg-background p-4 text-foreground">
      <NeedsYouCard
        entry={entry}
        projectName="workspace"
        live={false}
        requests={null}
        actions={createFixtureActions((call) => calls.push(call), {})}
      />
    </div>,
  );
  await expect
    .element(screen.getByText("Should the demo open with the report or the chat?"))
    .toBeVisible();
  await expect.element(screen.getByText("2 more questions in the chat.")).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "Reply" }));
  await userEvent.keyboard("Open with the report{Enter}");
  expect(calls).toHaveLength(1);
});

it("lists working and finished agents on Home, and clears a finished one", async () => {
  const { working, finished } = world();
  const seen: string[] = [];
  await using screen = await render(
    <div className="w-160 bg-background p-4 text-foreground">
      <AgentStripView
        working={working}
        finished={finished}
        onOpen={() => {}}
        onSeen={(row) => seen.push(row.thread.id)}
      />
    </div>,
  );
  await userEvent.click(screen.getByRole("button", { name: /^Got it/ }).first());
  expect(seen).toEqual([finished[0]!.thread.id]);
});

it("groups the sidebar by whose turn it is", async () => {
  const { entries, working, finished } = world();
  const opened: string[] = [];
  await using screen = await render(
    <div className="w-64 bg-sidebar p-2 text-sidebar-foreground">
      <SidebarTurnsView
        entries={entries}
        working={working}
        finished={finished}
        spaces={[]}
        onOpenThread={(ref) => opened.push(ref.threadId)}
        onOpenHome={() => {}}
      />
    </div>,
  );
  const yours = screen.getByRole("region", { name: "Your turn" });
  await expect
    .element(yours.getByText("Should the demo open with the report or the chat?"))
    .toBeVisible();
  await expect.element(screen.getByRole("region", { name: "Working" })).toBeVisible();
  await expect.element(screen.getByRole("region", { name: "Finished" })).toBeVisible();
  await userEvent.click(yours.getByRole("button", { name: /Plan the Beacon demo/ }));
  expect(opened).toEqual(["fx-asked"]);
});
