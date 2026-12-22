// The top of Home: what to do next, putting it off, and where each item opens.
import "~/index.css";
import { minuteTick } from "@t3tools/client-runtime/clock";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { useState } from "react";

import { render } from "../../../test/render";
import { SidebarProvider } from "../../components/ui/sidebar";
import { ToastProvider, toastManager } from "../../components/ui/toast";
import { HomePage } from "../HomePage";
import { fixtureQueueCards } from "../queue/fixtures";
import { createFixtureSpaces, useFixtureSpacesWorld } from "../spaces/world";
import { queueItem } from "./home.logic";
import { useHomeRequest } from "./homeRequest";
import { HomeView } from "./HomeView";
import { meetingKey } from "./meetingPrep.logic";
import { emptySweep } from "./sweep.logic";

const MINUTE = "2026-12-22T15:12";
const NOW = Date.parse(`${MINUTE}:00Z`);

/** A Tuesday morning, on both the wall clock and the minute clock. */
function tuesday(): Disposable {
  vi.setSystemTime(NOW);
  const clock = vi.spyOn(minuteTick, "getSnapshot").mockReturnValue(MINUTE);
  localStorage.clear();
  // No piece of work to build today, so the day itself leads.
  localStorage.setItem(
    "atelier:build-today:sample",
    JSON.stringify({
      date: "2026-12-22",
      skipped: ["beacon-demo", "workshop-exercise"],
      started: null,
    }),
  );
  return {
    [Symbol.dispose]() {
      toastManager.close();
      clock.mockRestore();
      vi.useRealTimers();
      localStorage.clear();
    },
  };
}

const sampleHome = (
  <ToastProvider>
    <SidebarProvider>
      <HomePage fixtures />
    </SidebarProvider>
  </ToastProvider>
);

it("leads with one thing to do, and Not today hides it until the next day", async () => {
  using _clock = tuesday();
  await page.viewport(1100, 900);
  await using screen = await render(sampleHome);
  const next = screen.getByRole("region", { name: "Do this next" });
  await expect.element(next.getByRole("heading", { name: /^Reply to Maya first/ })).toBeVisible();
  await expect.element(next.getByText("About 5 minutes.")).toBeVisible();
  await expect.element(next.getByRole("button", { name: /^Update the launch/ })).toBeVisible();

  await userEvent.click(next.getByRole("button", { name: "Not today" }));
  await expect
    .element(next.getByRole("heading", { name: /^Get ready for the workshop/ }))
    .toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Undo" }));
  await expect.element(next.getByRole("heading", { name: /^Reply to Maya first/ })).toBeVisible();

  // With all of them put off, Home goes back to its own suggestion.
  for (let left = 3; left > 0; left--)
    await userEvent.click(next.getByRole("button", { name: "Not today" }));
  await expect.element(next).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Meeting prep" })).toBeVisible();
});

it("opens a card at its draft", async () => {
  using _clock = tuesday();
  await page.viewport(1100, 900);
  await using screen = await render(sampleHome);
  await userEvent.click(screen.getByRole("button", { name: "Open draft" }));
  const draft = screen.getByRole("textbox", { name: /^Draft reply for Reply to Maya/ });
  await expect.element(draft).toHaveFocus();
  await expect.element(draft).toBeInViewport();
});

it("opens meeting prep on its call, with the choice and the background", async () => {
  using _clock = tuesday();
  await page.viewport(1100, 900);
  await using screen = await render(sampleHome);
  await userEvent.click(screen.getByRole("button", { name: /^Get ready for the workshop/ }));
  const prep = page.getByRole("dialog", { name: "Meeting prep" });
  await expect
    .element(prep.getByRole("heading", { name: "Design workshop planning" }))
    .toBeVisible();
  await expect.element(prep.getByText(/^You own the agenda/)).toBeVisible();
  await expect
    .element(prep.getByRole("link", { name: /^Last time you promised Maya/ }))
    .toHaveAttribute("href", "https://example.com/notes/workshop");
  const row = (name: RegExp) => prep.getByRole("button", { name });
  await expect.element(row(/Design workshop planning.*Go to this one/)).toBeVisible();
  await userEvent.click(row(/Roadmap office hours.*Skip this one/));
  await expect.element(prep.getByText(/^Nothing on the list is yours/)).toBeVisible();
});

const FIRST_CALL = {
  title: "Seed swap",
  start: "2026-12-22T16:00:00Z",
  end: "2026-12-22T16:30:00Z",
};
const LATER_CALL = {
  title: "Garden planning",
  start: "2026-12-22T17:00:00Z",
  end: "2026-12-22T17:30:00Z",
};

function LiveHome({ at }: { at: string }) {
  const [spaces] = useState(() => createFixtureSpaces(NOW));
  const world = useFixtureSpacesWorld(spaces);
  const [items] = useState(() =>
    fixtureQueueCards(NOW)
      .slice(0, 2)
      .map((card) => queueItem(card, [])),
  );
  return (
    <ToastProvider>
      <HomeView
        world={{ ...world, fixtures: false }}
        items={items.map((item) => ({
          ...item,
          card: (
            <article id={item.anchorId} data-atelier-card="" tabIndex={-1} aria-label={item.title}>
              <textarea aria-label={`Draft ${item.key}`} data-card-draft="" />
            </article>
          ),
        }))}
        loading={false}
        lastChecked={at}
        connection="online"
        activeSpaces={[]}
        onOpenSpace={() => {}}
        onOpenAllSpaces={() => {}}
        askBox={null}
        sweep={{
          unavailable: false,
          brief: {
            ...emptySweep,
            at,
            meetings: [FIRST_CALL, LATER_CALL],
            guide: [{ id: "first", card: items[0]!.key, say: "Send the first reply." }],
          },
          publish: () => {},
        }}
      />
    </ToastProvider>
  );
}

it("falls back to Home's own suggestion once the advice is old", async () => {
  using _clock = tuesday();
  await page.viewport(1100, 900);
  await using screen = await render(<LiveHome at="2026-12-22T14:00:00Z" />);
  const next = screen.getByRole("region", { name: "Do this next" });
  await expect.element(next).toBeVisible();
  await screen.rerender(<LiveHome at="2026-12-22T11:00:00Z" />);
  await expect.element(next).not.toBeInTheDocument();
});

it("opens the card or the call a clicked reminder asks for, once", async () => {
  using _clock = tuesday();
  await page.viewport(1100, 900);
  const ui = <LiveHome at="2026-12-22T14:00:00Z" />;
  await using screen = await render(ui);
  const card = fixtureQueueCards(NOW)[1]!;
  useHomeRequest.setState({ request: { card: card.id } });
  await expect.element(screen.getByRole("article", { name: card.title })).toHaveFocus();
  expect(useHomeRequest.getState().request).toBeNull();

  useHomeRequest.setState({ request: { meeting: meetingKey(LATER_CALL) } });
  const prep = page.getByRole("dialog", { name: "Meeting prep" });
  await expect.element(prep.getByRole("heading", { name: LATER_CALL.title })).toBeVisible();
  await screen.unmount();
  await using _again = await render(ui);
  await expect.element(page.getByRole("region", { name: "Do this next" })).toBeVisible();
  await expect.element(prep).not.toBeInTheDocument();
});
