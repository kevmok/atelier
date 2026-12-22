// The next step card and the dialog need the real layout, as in Spaces.browser.test.tsx.
import "~/index.css";

import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ToastProvider } from "../../components/ui/toast";
import { FIXTURE_NOW_MS } from "../fixtures";
import { HomeProjects } from "../home/HomeProjects";
import { fixtureSpaces, fixtureSpaceThreads, SPACE_FIXTURE_IDS as ID } from "./fixtures";
import { projectRows, suggestedProjects } from "./projects.logic";
import { FixtureSpaceOverview } from "./SpaceOverviewPage";
import { FixtureSpacesIndex } from "./SpacesIndexPage";
import { createFixtureSpaces, type SpacesWorldCall } from "./world";

function setup() {
  const calls: SpacesWorldCall[] = [];
  const fixture = createFixtureSpaces(FIXTURE_NOW_MS, { onCall: (call) => calls.push(call) });
  const bodies = () => calls.flatMap((call) => (call.type === "patch" ? [call.body] : []));
  const overview = (spaceId: string = ID.atlas) => (
    <ToastProvider>
      <FixtureSpaceOverview
        fixture={fixture}
        spaceId={spaceId}
        tab="overview"
        onTabChange={() => {}}
      />
    </ToastProvider>
  );
  const index = (
    <ToastProvider>
      <FixtureSpacesIndex fixture={fixture} />
    </ToastProvider>
  );
  return { calls, bodies, overview, index };
}

it("shows the user's part, the next step and its date, and starts the work in the lead chat", async () => {
  const { calls, overview } = setup();
  await using screen = await render(overview());
  await expect.element(screen.getByText("You lead", { exact: true })).toBeVisible();
  const step = screen.getByRole("region", { name: "Next step" });
  await expect.element(step.getByText("Your next step")).toBeVisible();
  await expect
    .element(step.getByText("Choose the chart layout for the weekly report"))
    .toBeVisible();
  await expect.element(step.getByText("due Sun", { exact: true })).toBeVisible();
  await expect.element(step.getByText("Taylor presents it")).toBeVisible();

  // The message waits in the box below, for a new chat. The user reads it and sends it.
  await userEvent.click(step.getByRole("button", { name: "Work on this" }));
  const composer = screen.getByRole("region", { name: "Message this project" });
  await expect.element(composer.getByRole("textbox", { name: "Message" })).toHaveFocus();
  await expect.element(composer.getByRole("button", { name: "New chat" })).toBeVisible();
  expect(calls).toEqual([]);
  await userEvent.click(composer.getByRole("button", { name: "Send" }));
  await expect.element(composer.getByText("Sent.")).toBeVisible();
  expect(calls).toEqual([
    {
      type: "start-chat",
      spaceId: ID.atlas,
      text: expect.stringContaining("Next step on Atlas: Choose the chart layout"),
      attachments: [],
    },
  ]);
});

it("finishes the step, and Undo brings it back with its date", async () => {
  const { bodies, overview } = setup();
  await using screen = await render(overview());
  const step = screen.getByRole("region", { name: "Next step" });
  await userEvent.click(step.getByRole("button", { name: "Done" }));
  await expect.element(step.getByText(/No next step yet/)).toBeVisible();
  await expect.element(step.getByRole("button", { name: "Work on this" })).not.toBeInTheDocument();
  await userEvent.click(page.getByRole("button", { name: "Undo" }));
  await expect
    .element(step.getByText("Choose the chart layout for the weekly report"))
    .toBeVisible();
  expect(bodies()).toEqual([
    { finished: "user" },
    {
      next_step: "Choose the chart layout for the weekly report",
      next_who: null,
      due: "2026-12-13",
      due_what: "Taylor presents it",
    },
  ]);
});

it("opens a project's links and lists what changed", async () => {
  const { calls, overview } = setup();
  await using screen = await render(overview());
  await userEvent.click(screen.getByRole("button", { name: "Atlas plan" }));
  const changed = screen.getByRole("region", { name: "What changed" });
  await expect.element(changed.getByText("Done: Collect the web tickets")).toBeVisible();
  await expect.element(changed.getByText("Date: 2026-12-13, Taylor presents it")).toBeVisible();
  await userEvent.click(changed.getByRole("button", { name: /Created DEMO-12/ }));
  expect(calls).toEqual([
    { type: "open-link", url: "https://www.notion.so/example/Atlas-plan-1234" },
    { type: "open-link", url: "https://linear.app/example/issue/DEMO-12" },
  ]);
});

it("says who has the next step when it isn't the user", async () => {
  const { overview } = setup();
  await using screen = await render(overview(ID.beacon));
  await expect.element(screen.getByText("Helping Robin", { exact: true })).toBeVisible();
  await expect
    .element(screen.getByRole("region", { name: "Next step" }).getByText("Next step, with Robin"))
    .toBeVisible();
});

it("edits the project from the step, sending only what changed", async () => {
  const { bodies, overview } = setup();
  await using screen = await render(overview());
  await userEvent.click(screen.getByRole("button", { name: "Change" }));
  const step = page.getByRole("textbox", { name: "Next step" });
  await expect.element(step).toHaveFocus();
  await userEvent.fill(step, "Pick the colors");
  await userEvent.click(page.getByRole("radio", { name: "I'm helping" }));
  await userEvent.fill(page.getByRole("textbox", { name: "Who leads it" }), "Taylor");
  const links = page.getByRole("textbox", { name: "Links" });
  await userEvent.fill(links, "the board");
  await expect.element(page.getByText("This line has no https link: the board")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Save" })).toBeDisabled();
  await userEvent.fill(links, "Board https://a.example/board");
  await userEvent.click(page.getByRole("button", { name: "Save" }));

  await expect.element(screen.getByText("Helping Taylor", { exact: true })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Board" })).toBeVisible();
  expect(bodies()).toEqual([
    {
      name: "Atlas",
      folders: ["/demo/atlas/reports", "/demo/atlas/notes"],
      role: "helping",
      led_by: "Taylor",
      next_step: "Pick the colors",
      add_links: [{ url: "https://a.example/board", label: "Board" }],
      remove_links: expect.arrayContaining([
        { url: "https://example.slack.com/archives/C0ATLAS01", label: "#atlas" },
      ]),
    },
  ]);
});

it("asks about a project an agent found: yes adds it, no keeps it away, Undo asks again", async () => {
  const { bodies, index } = setup();
  await using screen = await render(index);
  const asks = screen.getByRole("region", { name: "Are these yours?" });
  await expect.element(asks.getByText("Helping Sky")).toBeVisible();
  await expect.element(asks.getByText(/asks you to pick the five customers/)).toBeVisible();
  await userEvent.click(asks.getByRole("button", { name: "No, Customer survey isn't mine" }));
  await expect.element(asks).not.toBeInTheDocument();
  await userEvent.click(page.getByRole("button", { name: "Undo" }));
  await userEvent.click(asks.getByRole("button", { name: "Yes, Customer survey is mine" }));
  await expect
    .element(
      screen.getByRole("region", { name: "Work" }).getByRole("button", { name: "Customer survey" }),
    )
    .toBeVisible();
  expect(bodies()).toEqual([{ status: "dropped" }, { status: "suggested" }, { status: "active" }]);
});

it("keeps finished projects folded away on the list", async () => {
  const { index } = setup();
  await using screen = await render(index);
  const done = screen.getByRole("button", { name: "Winter launch" });
  await expect.element(screen.getByRole("button", { name: "Not active (1)" })).toBeVisible();
  await expect.element(done).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Not active (1)" }));
  await expect.element(done).toBeVisible();
});

it("lists every project on Home with its step and date, the closest date first", async () => {
  const spaces = fixtureSpaces(FIXTURE_NOW_MS);
  const now = new Date(FIXTURE_NOW_MS).toISOString();
  const opened: string[] = [];
  await using screen = await render(
    <HomeProjects
      rows={projectRows(spaces, fixtureSpaceThreads(FIXTURE_NOW_MS), now)}
      now={FIXTURE_NOW_MS}
      suggested={suggestedProjects(spaces).length}
      onOpenSpace={(id) => opened.push(id)}
      onOpenAll={() => opened.push("all")}
    />,
  );
  const rows = screen.getByRole("region", { name: "Projects" }).getByRole("listitem");
  await expect.element(rows.nth(0).getByText("Atlas", { exact: true })).toBeVisible();
  await expect.element(rows.nth(0).getByText("due Sun", { exact: true })).toBeVisible();
  await expect.element(rows.nth(0).getByText(/^Choose the chart layout/)).toBeVisible();
  await expect.element(rows.nth(1).getByText("Robin: Send the export file")).toBeVisible();
  await userEvent.click(rows.nth(0).getByRole("button"));
  await userEvent.click(screen.getByRole("button", { name: "All projects, 1 to confirm" }));
  expect(opened).toEqual([ID.atlas, "all"]);
});
