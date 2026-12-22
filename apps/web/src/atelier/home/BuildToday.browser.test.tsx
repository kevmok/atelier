// The top of Home: the day's piece of real work, the short things under it, and promises that wait
// for a yes.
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
import type { BuildStart } from "./BuildToday";
import { lastPlace, savePlace } from "./homePlace";
import { queueItem, SHOW_NEEDS } from "./home.logic";
import { HomeView } from "./HomeView";
import { emptySweep } from "./sweep.logic";

const MINUTE = "2026-12-22T15:12";
const NOW = Date.parse(`${MINUTE}:00Z`);

/** A Tuesday morning, on both the wall clock and the minute clock. */
function tuesday(): Disposable {
  vi.setSystemTime(NOW);
  const clock = vi.spyOn(minuteTick, "getSnapshot").mockReturnValue(MINUTE);
  localStorage.clear();
  savePlace(null);
  return {
    [Symbol.dispose]() {
      toastManager.close();
      clock.mockRestore();
      vi.useRealTimers();
      localStorage.clear();
      savePlace(null);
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

it("leads with something to build, says when there is time, and keeps the short things together", async () => {
  using _clock = tuesday();
  await page.viewport(1100, 900);
  await using screen = await render(sampleHome);
  const build = screen.getByRole("region", { name: "Build today" });
  await expect
    .element(build.getByRole("heading", { name: "Record the two-minute Beacon demo" }))
    .toBeVisible();
  await expect.element(build.getByText(/^Takes about 2 hours\. You're free/)).toBeVisible();
  const quick = screen.getByRole("region", { name: "Quick ones" });
  await expect.element(quick.getByText("about 30 min in all")).toBeVisible();
  await expect.element(quick.getByRole("button", { name: /^Reply to Maya first/ })).toBeVisible();
  await expect
    .element(screen.getByRole("region", { name: "Do this next" }))
    .not.toBeInTheDocument();
});

it("shows another, comes back with Undo, and Not today leaves the day to the short things", async () => {
  using _clock = tuesday();
  await page.viewport(1100, 900);
  await using screen = await render(sampleHome);
  const build = screen.getByRole("region", { name: "Build today" });
  await userEvent.click(build.getByRole("button", { name: "Show another" }));
  const second = build.getByRole("heading", { name: /^Design the opening exercise/ });
  await expect.element(second).toBeVisible();
  await expect.element(build.getByRole("button", { name: "Show another" })).not.toBeInTheDocument();
  await userEvent.click(page.getByRole("button", { name: "Undo" }));
  await expect
    .element(build.getByRole("heading", { name: /^Record the two-minute/ }))
    .toBeVisible();
  await userEvent.click(build.getByRole("button", { name: "Not today" }));
  await expect.element(build).not.toBeInTheDocument();
  await expect.element(screen.getByRole("region", { name: "Do this next" })).toBeVisible();
});

it("asks before a promise becomes work, and a no can be undone", async () => {
  using _clock = tuesday();
  await page.viewport(1100, 900);
  await using screen = await render(sampleHome);
  const asked = screen.getByRole("region", { name: "Did you agree to this?" });
  await expect.element(asked.getByText(/^In the roadmap sync, Priya asked/)).toBeVisible();
  const row = screen.getByRole("button", { name: "Send Priya the beta feedback template" });
  await expect.element(row).not.toBeInTheDocument();
  await userEvent.click(asked.getByRole("button", { name: "No", exact: true }));
  await expect.element(asked).not.toBeInTheDocument();
  await userEvent.click(page.getByRole("button", { name: "Undo" }));
  await userEvent.click(asked.getByRole("button", { name: "Yes, I'll do it" }));
  await expect.element(asked).not.toBeInTheDocument();
  await expect.element(row).toBeVisible();
});

it("puts a card on hold into Waiting, and brings it back", async () => {
  using _clock = tuesday();
  await page.viewport(1100, 900);
  await using screen = await render(sampleHome);
  const title = "Update the launch checklist in Linear";
  const row = screen.getByRole("button", { name: title, exact: true });
  await userEvent.click(row);
  const card = screen.getByRole("article", { name: title });
  await userEvent.click(card.getByRole("button", { name: "Put on hold" }));
  await expect.element(row).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: /^Waiting/ }));
  await expect.element(card.getByText("on hold", { exact: true })).toBeVisible();
  await userEvent.click(card.getByRole("button", { name: "Bring it back" }));
  await userEvent.click(screen.getByRole("button", { name: /^Your day/ }));
  await expect.element(card).toBeVisible();
});

const idea = {
  id: "map",
  title: "Draw the seed map",
  why: "Every bin question comes back to it.",
  minutes: 90,
  thread: "seeds",
  brief: "Help me draw the seed map.",
};

function Live({ start, open = true }: { start: BuildStart; open?: boolean }) {
  const [spaces] = useState(() => createFixtureSpaces(NOW));
  const world = useFixtureSpacesWorld(spaces);
  const [items] = useState(() => fixtureQueueCards(NOW).map((card) => queueItem(card, [])));
  if (!open) return null;
  return (
    <HomeView
      world={{ ...world, fixtures: false }}
      items={items.map((item) => ({
        ...item,
        card: <article id={item.anchorId} data-atelier-card="" tabIndex={-1} className="h-96" />,
      }))}
      loading={false}
      lastChecked="2026-12-22T15:10:00Z"
      connection="online"
      activeSpaces={[]}
      onOpenSpace={() => {}}
      onOpenAllSpaces={() => {}}
      askBox={null}
      buildStart={start}
      sweep={{
        unavailable: false,
        brief: {
          ...emptySweep,
          at: "2026-12-22T15:10:00Z",
          build: [idea],
          buildAt: "2026-12-22T14:00:00Z",
        },
        publish: () => {},
      }}
    />
  );
}

it("opens the work's thread with its first message once, then just the thread", async () => {
  using _clock = tuesday();
  await page.viewport(1100, 900);
  const calls: unknown[] = [];
  const start: BuildStart = {
    threadTitle: (id) => (id === "seeds" ? "Seed library" : null),
    openThread: (id, text) => calls.push([id, text]),
    newThread: (text) => calls.push([null, text]),
  };
  await using screen = await render(
    <ToastProvider>
      <Live start={start} />
    </ToastProvider>,
  );
  await expect.element(screen.getByText(/^Start opens “Seed library”/)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Start", exact: true }));
  await userEvent.click(screen.getByRole("button", { name: "Keep going" }));
  expect(calls).toEqual([
    ["seeds", idea.brief],
    ["seeds", null],
  ]);
});

it("starts a new thread when the work has none", async () => {
  using _clock = tuesday();
  const texts: string[] = [];
  await using screen = await render(
    <ToastProvider>
      <Live
        start={{
          threadTitle: () => null,
          openThread: () => {},
          newThread: (text) => texts.push(text),
        }}
      />
    </ToastProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Start", exact: true }));
  expect(texts).toEqual([idea.brief]);
});

it("comes back to the same view and place, and Home again starts over", async () => {
  using _clock = tuesday();
  await page.viewport(1100, 700);
  const start: BuildStart = { threadTitle: () => null, openThread: () => {}, newThread: () => {} };
  const home = (open: boolean) => (
    <ToastProvider>
      <div className="flex h-dvh">
        <Live start={start} open={open} />
      </div>
    </ToastProvider>
  );
  await using screen = await render(home(true));
  const box = () => document.querySelector<HTMLElement>("[data-home-scroll]")!;
  await userEvent.click(screen.getByRole("button", { name: /^All cards/ }));
  box().scrollTo({ top: 400 });
  await vi.waitFor(() => expect(lastPlace("2026-12-22")?.top).toBe(400));
  await screen.rerender(home(false));
  await screen.rerender(home(true));
  await expect
    .element(screen.getByRole("button", { name: /^All cards/ }))
    .toHaveAttribute("aria-pressed", "true");
  expect(box().scrollTop).toBe(400);
  window.dispatchEvent(new Event(SHOW_NEEDS));
  await expect
    .element(screen.getByRole("button", { name: /^Your day/ }))
    .toHaveAttribute("aria-pressed", "true");
  await vi.waitFor(() => expect(box().scrollTop).toBe(0));
});
