// The dialogs and the overview need the real layout: without it the modal backdrop covers the footer.
import "~/index.css";

import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { SidebarProvider } from "../../components/ui/sidebar";
import { ToastProvider, toastManager } from "../../components/ui/toast";
import { FIXTURE_NOW_MS } from "../fixtures";
import type { CardActionResult } from "../NeedsYouCard";
import { useSentReceipts } from "../receipts";
import { FixtureSidebarSpaces } from "../SidebarSpaces";
import { fixtureSpaceThreads, SPACE_FIXTURE_IDS, SPACE_FIXTURE_THREADS as T } from "./fixtures";
import type { LeadAttachment } from "./leadMessage";
import { SpaceComposer } from "./SpaceComposer";
import { QueueRequestError } from "../queue/api";
import { FixtureSpaceOverview, type SpaceTab } from "./SpaceOverviewPage";
import { FixtureSpacesIndex } from "./SpacesIndexPage";
import { createFixtureSpaces, type FixtureSpaces, type SpacesWorldCall } from "./world";

function setup() {
  useSentReceipts.setState({}, true);
  localStorage.removeItem("atelier:sidebar-spaces-expanded:sample");
  const calls: SpacesWorldCall[] = [];
  const fixture = createFixtureSpaces(FIXTURE_NOW_MS, { onCall: (call) => calls.push(call) });
  return { calls, fixture };
}

function sidebar(fixture: ReturnType<typeof setup>["fixture"]) {
  return (
    <ToastProvider>
      <SidebarProvider>
        <FixtureSidebarSpaces fixture={fixture} />
      </SidebarProvider>
    </ToastProvider>
  );
}

function overview(
  fixture: ReturnType<typeof setup>["fixture"],
  spaceId: string = SPACE_FIXTURE_IDS.atlas,
  tab: SpaceTab = "overview",
  onTabChange: (tab: SpaceTab) => void = () => {},
) {
  return (
    <ToastProvider>
      <FixtureSpaceOverview
        fixture={fixture}
        spaceId={spaceId}
        tab={tab}
        onTabChange={onTabChange}
      />
    </ToastProvider>
  );
}

function spacesIndex(fixture: ReturnType<typeof setup>["fixture"]) {
  return (
    <ToastProvider>
      <FixtureSpacesIndex fixture={fixture} />
    </ToastProvider>
  );
}

const groupCalls = (calls: ReadonlyArray<SpacesWorldCall>) =>
  calls.flatMap((call) => (call.type === "group" ? [[call.threadId, call.group?.id ?? null]] : []));

it("lists Spaces by importance with their dot and open decisions", async () => {
  const { fixture } = setup();
  await using screen = await render(sidebar(fixture));
  const rows = screen.container.querySelectorAll("li[data-space]");
  await expect.element(screen.getByRole("button", { name: "Atlas", exact: true })).toBeVisible();
  expect([...rows].map((row) => row.getAttribute("data-space"))).toEqual([
    SPACE_FIXTURE_IDS.atlas,
    SPACE_FIXTURE_IDS.beacon,
    SPACE_FIXTURE_IDS.mcp,
    SPACE_FIXTURE_IDS.roadmap,
    SPACE_FIXTURE_IDS.personal,
  ]);
  expect(
    [...rows].map((row) => row.querySelector("[data-activity]")?.getAttribute("data-activity")),
  ).toEqual(["attention", "attention", "running", "idle", "idle"]);
  await expect.element(screen.getByText("2 open decisions")).toBeInTheDocument();
  await expect.element(screen.getByText("1 open decision")).toBeInTheDocument();
});

it("opens the overview from the name and the lead from the chat button", async () => {
  const { calls, fixture } = setup();
  await using screen = await render(sidebar(fixture));

  await userEvent.click(screen.getByRole("button", { name: "Atlas", exact: true }));
  await userEvent.click(screen.getByRole("button", { name: "Open the Atlas lead chat" }));
  // Roadmap update has no lead, so its row opens the overview.
  await userEvent.click(screen.getByRole("button", { name: "Roadmap update", exact: true }));

  expect(calls).toEqual([
    { type: "open-space", spaceId: SPACE_FIXTURE_IDS.atlas },
    { type: "open-thread", threadId: T.atlasLead },
    { type: "open-space", spaceId: SPACE_FIXTURE_IDS.roadmap },
  ]);
});

it("remembers the sample sidebar state separately from the live sidebar", async () => {
  const { fixture } = setup();
  const live = localStorage.getItem("atelier:sidebar-spaces-expanded");
  await using screen = await render(sidebar(fixture));
  await userEvent.click(screen.getByRole("button", { name: /^Projects/ }));
  await expect
    .element(screen.getByRole("button", { name: "Atlas", exact: true }))
    .not.toBeInTheDocument();
  expect(localStorage.getItem("atelier:sidebar-spaces-expanded:sample")).toBe("false");
  expect(localStorage.getItem("atelier:sidebar-spaces-expanded")).toBe(live);
});

it("creates a Space with a fresh group and puts the lead in it", async () => {
  const { calls, fixture } = setup();
  await using screen = await render(sidebar(fixture));

  await userEvent.click(screen.getByRole("button", { name: "New project" }));
  await userEvent.fill(page.getByRole("textbox", { name: "Project name" }), "Research");
  await userEvent.fill(page.getByRole("textbox", { name: "Folders" }), "/tmp/a\n/tmp/b");
  await userEvent.click(page.getByRole("option", { name: /Customer interview outline/ }));
  await userEvent.click(page.getByRole("button", { name: "Create project" }));

  await expect.element(screen.getByRole("button", { name: "Research", exact: true })).toBeVisible();
  const create = calls.find((call) => call.type === "create");
  expect(create).toMatchObject({
    body: {
      name: "Research",
      lead_thread_id: T.loose,
      folders: ["/tmp/a", "/tmp/b"],
      importance: 0.5,
    },
  });
  const groupId = (create as { body: { group_id: string } }).body.group_id;
  expect(groupId).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
  expect(calls.filter((call) => call.type !== "create")).toEqual([
    { type: "group", threadId: T.loose, group: { id: groupId, name: "Research" } },
    { type: "open-space", spaceId: "research" },
  ]);
});

it("picks threads with the keyboard: one tab stop, arrows, Space", async () => {
  const { fixture } = setup();
  await using screen = await render(sidebar(fixture));

  await userEvent.click(screen.getByRole("button", { name: "New project" }));
  // The label is wired to the search field, so clicking it focuses the field.
  await userEvent.click(page.getByText("Lead thread", { exact: true }));
  await expect.element(page.getByRole("textbox", { name: "Search threads" })).toHaveFocus();
  await userEvent.keyboard("{ArrowDown}{ArrowDown}");
  const options = page.getByRole("option");
  await expect.element(options.nth(1)).toHaveFocus();
  expect(
    [...document.querySelectorAll('[role="option"]')].filter(
      (option) => option.getAttribute("tabindex") === "0",
    ),
  ).toHaveLength(1);
  await userEvent.keyboard(" ");
  await expect.element(options.nth(1)).toHaveAttribute("aria-selected", "true");
  await userEvent.keyboard("{ArrowUp}");
  await expect.element(options.nth(0)).toHaveFocus();
});

it("shows the overview: title, catch-up, what waits on you, chats and open PRs", async () => {
  const { calls, fixture } = setup();
  await using screen = await render(overview(fixture));

  await expect.element(screen.getByRole("heading", { name: "Atlas", level: 1 })).toBeVisible();
  for (const tag of ["Work", "1 PR", "1 running"]) {
    await expect.element(screen.getByText(tag, { exact: true })).toBeVisible();
  }
  const catchUp = screen.getByRole("region", { name: "Catch-up" });
  await expect.element(catchUp.getByText("Catch-up from Atlas")).toBeVisible();
  await expect.element(catchUp.getByText("40m ago")).toBeVisible();
  await expect.element(catchUp.getByText("Needs you")).toBeVisible();
  await expect.element(screen.getByText(/The weekly report needs a decision/)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Open lead chat" }));
  expect(calls).toEqual([{ type: "open-thread", threadId: T.atlasLead }]);

  const decisions = screen.getByRole("region", { name: "Waiting on you" });
  await expect.element(decisions.getByText("Atlas dashboard layout")).toBeVisible();
  await expect
    .element(decisions.getByText("Sam: should we ask about pricing in the interview?"))
    .toBeVisible();
  await expect.element(decisions.getByText("Send the recap from the roadmap sync")).toBeVisible();
  // Beacon's card stays in Beacon.
  await expect
    .element(decisions.getByText("Prepare the Beacon adoption notes for Thursday"))
    .not.toBeInTheDocument();

  const chats = screen.getByRole("region", { name: "Chats" });
  const titles = [...chats.element().querySelectorAll("li > button:first-child")].map((button) =>
    button.getAttribute("aria-label"),
  );
  expect(titles).toEqual([
    "Atlas traffic report for this week",
    "Atlas dashboard layout",
    "Atlas chart review",
    "Dashboard feedback call prep",
  ]);
  await expect.element(chats.getByText("1 quiet former lead hidden")).toBeVisible();
  await expect
    .element(chats.getByText("Forked from Atlas traffic report for this week"))
    .toBeVisible();
  // The second line is the latest message when the thread has one, else its status.
  await expect
    .element(
      chats.getByText(
        "The chart is ready for review. Taylor asked for weekly totals split by channel.",
      ),
    )
    .toBeVisible();
  const question = chats.getByRole("button", { name: "Atlas dashboard layout" });
  await expect.element(question).toHaveAccessibleDescription(/Question/);
  await expect.element(chats.getByText("Lead", { exact: true })).toBeVisible();

  const prs = screen.getByRole("region", { name: "Open pull requests" });
  await expect.element(prs.getByText("#128")).toBeVisible();
  await expect.element(prs.getByText("example/atlas-dashboard")).toBeVisible();
  await expect.element(prs.getByText("+412")).toBeVisible();
  await expect.element(prs.getByRole("img", { name: "Checks passing" })).toBeVisible();
  await expect.element(prs.getByText("#121")).not.toBeInTheDocument();
  await userEvent.click(prs.getByRole("button", { name: "Traffic chart with weekly totals" }));
  expect(calls.at(-1)).toEqual({
    type: "open-pull-request",
    url: "https://git.example.invalid/example/atlas-dashboard/pull/128",
  });
});

it("sets a new lead, keeping the old one in the Space as a former lead", async () => {
  const { calls, fixture } = setup();
  await using screen = await render(overview(fixture));

  await userEvent.click(screen.getByRole("button", { name: "Actions for Atlas chart review" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Set as lead" }));

  const chats = screen.getByRole("region", { name: "Chats" });
  await expect.element(chats.getByText("Former lead")).toBeVisible();
  expect(calls).toEqual([
    { type: "patch", id: SPACE_FIXTURE_IDS.atlas, body: { lead_thread_id: T.atlasCharts } },
  ]);
  expect(fixture.threads.getState().formerLeads[SPACE_FIXTURE_IDS.atlas]).toEqual([
    T.atlasOldLead,
    T.atlasLead,
  ]);
  const first = chats
    .element()
    .querySelector("li > button:first-child")
    ?.getAttribute("aria-label");
  expect(first).toBe("Atlas chart review");
});

it("removes a thread from the Space and adds threads from the picker", async () => {
  const { calls, fixture } = setup();
  await using screen = await render(overview(fixture));
  const chats = screen.getByRole("region", { name: "Chats" });

  await userEvent.click(
    screen.getByRole("button", { name: "Actions for Dashboard feedback call prep" }),
  );
  await userEvent.click(page.getByRole("menuitem", { name: "Remove from project" }));
  await expect
    .element(chats.getByRole("button", { name: "Dashboard feedback call prep" }))
    .not.toBeInTheDocument();

  await userEvent.click(screen.getByRole("button", { name: "Add threads" }));
  await userEvent.click(page.getByRole("option", { name: /Customer interview outline/ }));
  await userEvent.click(page.getByRole("option", { name: /Pricing survey notes/ }));
  await userEvent.click(page.getByRole("button", { name: "Add 2 threads" }));

  await expect
    .element(chats.getByRole("button", { name: "Customer interview outline" }))
    .toBeVisible();
  expect(groupCalls(calls)).toEqual([
    [T.atlasFeedback, null],
    [T.loose, "grp-atlas"],
    [T.looseOther, "grp-atlas"],
  ]);
});

it("renames the Space and its T3 group on every member", async () => {
  const { calls, fixture } = setup();
  await using screen = await render(overview(fixture));

  await userEvent.click(screen.getByRole("button", { name: "Edit project" }));
  await userEvent.fill(page.getByRole("textbox", { name: "Project name" }), "Atlas account");
  await userEvent.click(page.getByRole("button", { name: "Save" }));

  await expect
    .element(screen.getByRole("heading", { name: "Atlas account", level: 1 }))
    .toBeVisible();
  expect(calls[0]).toEqual({
    type: "patch",
    id: SPACE_FIXTURE_IDS.atlas,
    body: {
      name: "Atlas account",
      folders: ["/demo/atlas/reports", "/demo/atlas/notes"],
    },
  });
  const renamed = calls.flatMap((call) =>
    call.type === "group" ? [[call.threadId, call.group?.name]] : [],
  );
  expect(renamed).toHaveLength(5);
  expect(renamed.every(([, name]) => name === "Atlas account")).toBe(true);
});

it("sends text and an attached file to the lead", async () => {
  const { calls, fixture } = setup();
  await using screen = await render(overview(fixture));
  const composer = screen.getByRole("region", { name: "Message the lead" });

  await userEvent.fill(composer.getByRole("textbox", { name: "Message to the lead" }), "Ship it");
  const input = composer.element().querySelector<HTMLInputElement>('input[type="file"]')!;
  await userEvent.upload(input, new File(["a,b\n1,2"], "traffic.csv", { type: "text/csv" }));
  await expect.element(composer.getByText("traffic.csv")).toBeVisible();
  await userEvent.click(composer.getByRole("button", { name: "Send to the lead" }));

  await expect.element(composer.getByText("Queued for the lead.")).toBeVisible();
  expect(calls).toEqual([
    { type: "send", threadId: T.atlasLead, text: "Ship it", attachments: ["traffic.csv"] },
  ]);
  await expect.element(composer.getByText("traffic.csv")).not.toBeInTheDocument();
  toastManager.close();
});

it("Enter in the picker's search picks the match instead of creating the Space", async () => {
  const { calls, fixture } = setup();
  await using screen = await render(sidebar(fixture));

  await userEvent.click(screen.getByRole("button", { name: "New project" }));
  await userEvent.fill(page.getByRole("textbox", { name: "Project name" }), "Research");
  await userEvent.fill(page.getByRole("textbox", { name: "Search threads" }), "interview");
  await userEvent.keyboard("{Enter}");

  await expect
    .element(page.getByRole("option", { name: /Customer interview outline/ }))
    .toHaveAttribute("aria-selected", "true");
  expect(calls.some((call) => call.type === "create")).toBe(false);
  await userEvent.click(page.getByRole("button", { name: "Create project" }));
  await expect.element(screen.getByRole("button", { name: "Research", exact: true })).toBeVisible();
  expect(calls.find((call) => call.type === "create")).toMatchObject({
    body: { name: "Research", lead_thread_id: T.loose },
  });
});

it("starts a fresh draft when the route moves to another Space", async () => {
  const { calls, fixture } = setup();
  await using screen = await render(overview(fixture));
  const composer = screen.getByRole("region", { name: "Message the lead" });
  const textbox = composer.getByRole("textbox", { name: "Message to the lead" });

  await userEvent.fill(textbox, "For Atlas only");
  const input = composer.element().querySelector<HTMLInputElement>('input[type="file"]')!;
  await userEvent.upload(input, new File(["a,b\n1,2"], "atlas.csv", { type: "text/csv" }));
  await expect.element(composer.getByText("atlas.csv")).toBeVisible();

  await screen.rerender(overview(fixture, SPACE_FIXTURE_IDS.beacon));
  await expect.element(screen.getByRole("heading", { name: "Beacon", level: 1 })).toBeVisible();
  await expect.element(textbox).toHaveValue("");
  await expect.element(textbox).toHaveAttribute("placeholder", "Ask anything in Beacon…");
  await expect.element(composer.getByText("atlas.csv")).not.toBeInTheDocument();
  await userEvent.click(textbox);
  await userEvent.keyboard("{Enter}");
  expect(calls.some((call) => call.type === "send")).toBe(false);
});

it("keeps a file dropped during a send for the next message", async () => {
  const lead = fixtureSpaceThreads(FIXTURE_NOW_MS).find((thread) => thread.id === T.atlasLead)!;
  const sent: Array<{ text: string; attachments: ReadonlyArray<string> }> = [];
  let finish: (result: CardActionResult) => void = () => {};
  const onSend = (_lead: unknown, text: string, attachments: ReadonlyArray<LeadAttachment>) => {
    sent.push({ text, attachments: attachments.map((attachment) => attachment.name) });
    return new Promise<CardActionResult>((resolve) => {
      finish = resolve;
    });
  };
  await using screen = await render(<SpaceComposer lead={lead} canSend onSend={onSend} />);
  const composer = screen.getByRole("region", { name: "Message the lead" });

  await userEvent.fill(composer.getByRole("textbox", { name: "Message to the lead" }), "Ship it");
  const input = composer.element().querySelector<HTMLInputElement>('input[type="file"]')!;
  await userEvent.upload(input, new File(["a"], "first.csv", { type: "text/csv" }));
  await userEvent.click(composer.getByRole("button", { name: "Send to the lead" }));
  await expect.element(composer.getByText("Sending…")).toBeVisible();

  const transfer = new DataTransfer();
  transfer.items.add(new File(["b"], "second.csv", { type: "text/csv" }));
  composer
    .element()
    .firstElementChild!.dispatchEvent(
      new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }),
    );
  await expect.element(composer.getByText("second.csv")).toBeVisible();
  // The drop doesn't end the send early, so the send button stays off.
  await expect.element(composer.getByText("Sending…")).toBeVisible();
  await expect.element(composer.getByRole("button", { name: "Send to the lead" })).toBeDisabled();

  finish({ ok: true });
  await expect.element(composer.getByText("Queued for the lead.")).toBeVisible();
  expect(sent).toEqual([{ text: "Ship it", attachments: ["first.csv"] }]);
  await expect.element(composer.getByText("first.csv")).not.toBeInTheDocument();
  await expect.element(composer.getByText("second.csv")).toBeVisible();
});

it("retries Add threads after a partial failure without resending the ones that moved", async () => {
  const { calls, fixture } = setup();
  await using screen = await render(overview(fixture));
  const chats = screen.getByRole("region", { name: "Chats" });
  fixture.refuseGroupChanges.add(T.looseOther);

  await userEvent.click(screen.getByRole("button", { name: "Add threads" }));
  await userEvent.click(page.getByRole("option", { name: /Customer interview outline/ }));
  await userEvent.click(page.getByRole("option", { name: /Pricing survey notes/ }));
  await userEvent.click(page.getByRole("button", { name: "Add 2 threads" }));

  await expect.element(page.getByText("Some threads could not be updated")).toBeVisible();
  // The dialog stays open; the thread that moved is in the group already.
  const groupOf = (id: string) =>
    fixture.threads.getState().threads.find((thread) => thread.id === id)?.group?.id ?? null;
  expect([groupOf(T.loose), groupOf(T.looseOther)]).toEqual(["grp-atlas", null]);
  toastManager.close();
  fixture.refuseGroupChanges.clear();
  const before = calls.length;
  await userEvent.click(page.getByRole("button", { name: "Add 2 threads" }));

  await expect.element(page.getByRole("button", { name: "Add 2 threads" })).not.toBeInTheDocument();
  // Six chats now; the overview lists the first five, the Chats tab has them all.
  await expect.element(screen.getByRole("tab", { name: /^Chats\s*6$/ })).toBeVisible();
  expect(groupOf(T.looseOther)).toBe("grp-atlas");
  await expect
    .element(chats.getByRole("button", { name: "Customer interview outline" }))
    .toBeVisible();
  expect(groupCalls(calls.slice(before))).toEqual([[T.looseOther, "grp-atlas"]]);
});

it("renames the members a partial failure skipped when Save is pressed again", async () => {
  const { calls, fixture } = setup();
  await using screen = await render(overview(fixture));
  fixture.refuseGroupChanges.add(T.atlasFeedback);

  await userEvent.click(screen.getByRole("button", { name: "Edit project" }));
  await userEvent.fill(page.getByRole("textbox", { name: "Project name" }), "Atlas account");
  await userEvent.click(page.getByRole("button", { name: "Save" }));
  await expect.element(page.getByText("Some threads could not be updated")).toBeVisible();
  toastManager.close();

  fixture.refuseGroupChanges.clear();
  const before = calls.length;
  await userEvent.click(page.getByRole("button", { name: "Save" }));
  await expect.element(page.getByRole("button", { name: "Save" })).not.toBeInTheDocument();
  const renamed = calls
    .slice(before)
    .flatMap((call) => (call.type === "group" ? [[call.threadId, call.group?.name]] : []));
  expect(renamed).toEqual([[T.atlasFeedback, "Atlas account"]]);
  const feedback = fixture.threads
    .getState()
    .threads.find((thread) => thread.id === T.atlasFeedback);
  expect(feedback?.group?.name).toBe("Atlas account");
});

it("clears another Space's lead when that thread moves here", async () => {
  const { calls, fixture } = setup();
  await using screen = await render(overview(fixture));

  await userEvent.click(screen.getByRole("button", { name: "Add threads" }));
  const option = page.getByRole("option", { name: /Refresh the Beacon report/ });
  await expect.element(option.getByText("Lead of Beacon")).toBeVisible();
  await userEvent.click(option);
  await userEvent.click(page.getByRole("button", { name: "Add thread", exact: true }));

  await expect
    .element(page.getByRole("button", { name: "Add thread", exact: true }))
    .not.toBeInTheDocument();
  expect(groupCalls(calls)).toEqual([[T.beaconLead, "grp-atlas"]]);
  expect(calls).toContainEqual({
    type: "patch",
    id: SPACE_FIXTURE_IDS.beacon,
    body: { lead_thread_id: null },
  });
  const beacon = fixture.store
    .getState()
    .spaces.find((space) => space.id === SPACE_FIXTURE_IDS.beacon);
  expect(beacon?.lead_thread_id).toBeNull();
});

it("clears another Space's lead when a new Space takes it as its lead", async () => {
  const { calls, fixture } = setup();
  await using screen = await render(sidebar(fixture));

  await userEvent.click(screen.getByRole("button", { name: "New project" }));
  await userEvent.fill(page.getByRole("textbox", { name: "Project name" }), "Research");
  await userEvent.click(page.getByRole("option", { name: /Refresh the Beacon report/ }));
  await userEvent.click(page.getByRole("button", { name: "Create project" }));

  await expect.element(screen.getByRole("button", { name: "Research", exact: true })).toBeVisible();
  expect(calls).toContainEqual({
    type: "patch",
    id: SPACE_FIXTURE_IDS.beacon,
    body: { lead_thread_id: null },
  });
});

it("moves between tabs with clicks, arrow keys and View all", async () => {
  const { fixture } = setup();
  const tabs: SpaceTab[] = [];
  await using screen = await render(
    overview(fixture, SPACE_FIXTURE_IDS.atlas, "overview", (tab) => tabs.push(tab)),
  );
  const list = screen.getByRole("tablist", { name: "Project sections" });
  await expect
    .element(list.getByRole("tab", { name: /^Overview/ }))
    .toHaveAttribute("aria-selected", "true");
  await expect.element(list.getByRole("tab", { name: /^Chats\s*4$/ })).toBeVisible();
  await expect.element(list.getByRole("tab", { name: /^PRs\s*1$/ })).toBeVisible();

  await userEvent.click(list.getByRole("tab", { name: /^Files/ }));
  await userEvent.click(list.getByRole("tab", { name: /^Overview/ }));
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(list.getByRole("tab", { name: /^Chats/ })).toHaveFocus();
  await userEvent.keyboard("{End}");
  await userEvent.click(screen.getByRole("button", { name: "View all chats" }));
  await userEvent.click(screen.getByRole("button", { name: "View all PRs" }));
  expect(tabs).toEqual(["files", "overview", "chats", "meetings", "chats", "prs"]);
});

it("lists every chat on the Chats tab and keeps the row menu", async () => {
  const { calls, fixture } = setup();
  await using screen = await render(overview(fixture, SPACE_FIXTURE_IDS.atlas, "chats"));
  const panel = screen.getByRole("tabpanel", { name: "Chats" });
  const chats = panel.getByRole("region", { name: "Chats" });
  const titles = [...chats.element().querySelectorAll("li > button:first-child")].map((button) =>
    button.getAttribute("aria-label"),
  );
  expect(titles).toEqual([
    "Atlas traffic report for this week",
    "Atlas dashboard layout",
    "Atlas chart review",
    "Dashboard feedback call prep",
  ]);
  await expect.element(chats.getByText("1 quiet former lead hidden")).toBeVisible();
  // The overview's cards and catch-up stay on the Overview tab.
  await expect.element(screen.getByRole("region", { name: "Catch-up" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "View all chats" }).elements()).toHaveLength(0);

  await userEvent.click(chats.getByRole("button", { name: "Atlas chart review" }));
  expect(calls).toEqual([{ type: "open-thread", threadId: T.atlasCharts }]);
});

it("groups open PRs under the chat that opened them on the PRs tab", async () => {
  const { calls, fixture } = setup();
  await using screen = await render(overview(fixture, SPACE_FIXTURE_IDS.atlas, "prs"));
  const prs = screen.getByRole("region", { name: "Open pull requests" });
  await expect.element(prs.getByText("Traffic chart with weekly totals")).toBeVisible();
  await expect.element(prs.getByText("Fix the web ticket filter")).not.toBeInTheDocument();

  await userEvent.click(prs.getByRole("button", { name: "Atlas chart review" }));
  await userEvent.click(prs.getByRole("button", { name: "Traffic chart with weekly totals" }));
  expect(calls).toEqual([
    { type: "open-thread", threadId: T.atlasCharts },
    {
      type: "open-pull-request",
      url: "https://git.example.invalid/example/atlas-dashboard/pull/128",
    },
  ]);
});

it("uses the placeholder it is given, else names the lead", async () => {
  const lead = fixtureSpaceThreads(FIXTURE_NOW_MS).find((thread) => thread.id === T.atlasLead)!;
  const onSend = async () => ({ ok: true }) as const;
  await using screen = await render(
    <SpaceComposer lead={lead} canSend onSend={onSend} placeholder="Ask Desk anything…" />,
  );
  const textbox = screen.getByRole("textbox", { name: "Message to the lead" });
  await expect.element(textbox).toHaveAttribute("placeholder", "Ask Desk anything…");
  await screen.rerender(<SpaceComposer lead={lead} canSend onSend={onSend} />);
  await expect.element(textbox).toHaveAttribute("placeholder", `Message ${lead.title}`);
  await screen.rerender(
    <SpaceComposer lead={null} canSend onSend={onSend} placeholder="Ask Desk anything…" />,
  );
  await expect
    .element(textbox)
    .toHaveAttribute("placeholder", "Set a lead to message this project.");
});

it("lists Spaces under Work and Personal with their catch-up and counts", async () => {
  const { calls, fixture } = setup();
  await using screen = await render(spacesIndex(fixture));

  await expect.element(screen.getByRole("heading", { name: "Projects", level: 1 })).toBeVisible();
  const work = screen.getByRole("region", { name: "Work" });
  const personal = screen.getByRole("region", { name: "Personal" });
  expect(
    [...work.element().querySelectorAll("li[data-space]")].map((row) =>
      row.getAttribute("data-space"),
    ),
  ).toEqual([
    SPACE_FIXTURE_IDS.atlas,
    SPACE_FIXTURE_IDS.beacon,
    SPACE_FIXTURE_IDS.mcp,
    SPACE_FIXTURE_IDS.roadmap,
  ]);
  await expect.element(personal.getByRole("button", { name: "Workspace" })).toBeVisible();

  const atlas = work.getByRole("button", { name: "Atlas", exact: true });
  // One thread asks a question and two decisions are open; the lead is running.
  await expect.element(atlas).toHaveAccessibleDescription(/3 need you · 1 running/);
  await expect.element(atlas).toHaveAccessibleDescription(/Choose the chart layout/);
  await expect
    .element(work.getByRole("button", { name: "Roadmap update" }))
    .toHaveAccessibleDescription(/No catch-up yet\. Quiet/);

  await userEvent.click(atlas);
  expect(calls).toEqual([{ type: "open-space", spaceId: SPACE_FIXTURE_IDS.atlas }]);
});

it("creates a Space from the index with an emoji and a section", async () => {
  const { calls, fixture } = setup();
  await using screen = await render(spacesIndex(fixture));

  await userEvent.click(screen.getByRole("button", { name: "New project" }));
  await userEvent.fill(page.getByRole("textbox", { name: "Project name" }), "Research");
  await userEvent.click(page.getByRole("button", { name: "Use ⚔️" }));
  await expect.element(page.getByRole("textbox", { name: "Project emoji" })).toHaveValue("⚔️");
  await userEvent.click(page.getByRole("radio", { name: "Personal" }));
  await userEvent.click(page.getByRole("button", { name: "Create project" }));

  await expect
    .element(
      screen.getByRole("region", { name: "Personal" }).getByRole("button", {
        name: "Research",
      }),
    )
    .toBeVisible();
  expect(calls.find((call) => call.type === "create")).toMatchObject({
    body: { name: "Research", emoji: "⚔️", section: "personal", lead_thread_id: null },
  });
});

it("edits the emoji and section, sending only what changed", async () => {
  const { calls, fixture } = setup();
  await using screen = await render(overview(fixture));

  await userEvent.click(screen.getByRole("button", { name: "Edit project" }));
  const emoji = page.getByRole("textbox", { name: "Project emoji" });
  await expect.element(emoji).toHaveValue("💾");
  await userEvent.fill(emoji, "not an emoji");
  await expect.element(page.getByText("Use one emoji, or leave it empty.")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Save" })).toBeDisabled();

  // A pasted flag or ZWJ sequence counts as one emoji; only the first one is kept.
  await userEvent.fill(emoji, "🧑‍💻 extra");
  await userEvent.click(page.getByRole("radio", { name: "Personal" }));
  await userEvent.click(page.getByRole("button", { name: "Save" }));

  await expect.element(page.getByRole("button", { name: "Save" })).not.toBeInTheDocument();
  expect(calls[0]).toEqual({
    type: "patch",
    id: SPACE_FIXTURE_IDS.atlas,
    body: {
      name: "Atlas",
      folders: ["/demo/atlas/reports", "/demo/atlas/notes"],
      emoji: "🧑‍💻",
      section: "personal",
    },
  });
  await expect.element(screen.getByText("Personal", { exact: true })).toBeVisible();
});

it("shows an older queue's refusal of the new fields instead of failing", async () => {
  const { fixture: base } = setup();
  const refused = new QueueRequestError({
    reachable: true,
    status: 400,
    detail: "Unknown field: emoji",
  });
  const fixture: FixtureSpaces = {
    ...base,
    transport: { ...base.transport, create: () => Promise.reject(refused) },
  };
  await using screen = await render(spacesIndex(fixture));

  await userEvent.click(screen.getByRole("button", { name: "New project" }));
  await userEvent.fill(page.getByRole("textbox", { name: "Project name" }), "Research");
  await userEvent.click(page.getByRole("button", { name: "Use ⚔️" }));
  await userEvent.click(page.getByRole("button", { name: "Create project" }));

  await expect.element(page.getByText("Couldn't create the project")).toBeVisible();
  await expect.element(page.getByText("Unknown field: emoji")).toBeVisible();
  // The dialog stays open with what was typed, so it can be sent again.
  await expect.element(page.getByRole("textbox", { name: "Project name" })).toHaveValue("Research");
  toastManager.close();
});
