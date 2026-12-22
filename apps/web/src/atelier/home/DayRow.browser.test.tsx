// The whole day on Home: rows in due order, one card open at a time, the time limit, and a date or
// Drop for cards without one. Layout needs the app's CSS.
import "~/index.css";
import { minuteTick } from "@t3tools/client-runtime/clock";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { SidebarProvider } from "../../components/ui/sidebar";
import { ToastProvider, toastManager } from "../../components/ui/toast";
import { HomePage } from "../HomePage";
import { QUEUE_FIXTURE_IDS } from "../queue/fixtures";
import { cardAnchorId } from "./home.logic";

const MINUTE = "2026-12-22T15:12";

/** A Tuesday morning, on both the wall clock and the minute clock. */
function tuesday(): Disposable {
  vi.setSystemTime(Date.parse(`${MINUTE}:00Z`));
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

const recap = "Send the recap from the roadmap sync";
const checklist = "Update the launch checklist in Linear";
const workshop = "Reply to Maya: who runs the design workshop?";
const notes = "Prepare the Beacon adoption notes for Thursday";

const onScreen = (id: string) =>
  document.getElementById(cardAnchorId(id))!.getClientRects().length > 0;
const focusedLabel = () => document.activeElement?.getAttribute("aria-label");

it("shows the day in order with the first thing open, and opens another card in place", async () => {
  using _clock = tuesday();
  await page.viewport(1340, 1200);
  await using screen = await render(sampleHome);
  const list = screen.getByRole("region", { name: "Your day" });
  await expect.element(list.getByRole("heading", { name: /^Today/ })).toBeVisible();
  const names = list.getByRole("heading", { level: 2 }).elements();
  expect(names.map((h) => h.textContent?.replace(/\d.*/, ""))).toEqual([
    "Did you agree to this?",
    "Today",
    "Agents",
    "Next ",
    "No due date",
  ]);
  // The late one is first, so its card is open and the rest are rows.
  expect(onScreen(QUEUE_FIXTURE_IDS.overdue)).toBe(true);
  expect(onScreen(QUEUE_FIXTURE_IDS.draft)).toBe(false);

  await userEvent.click(list.getByRole("button", { name: workshop, exact: true }));
  const draft = list.getByRole("textbox", { name: /^Draft reply for Reply to Maya/ });
  await userEvent.fill(draft, "Sam runs it.");
  expect(onScreen(QUEUE_FIXTURE_IDS.overdue)).toBe(false);
  // Closing puts focus back on the row, and the edit is still there on the way back in.
  await userEvent.click(list.getByRole("button", { name: "Close" }));
  await vi.waitFor(() => expect(focusedLabel()).toBe(workshop));
  expect(onScreen(QUEUE_FIXTURE_IDS.draft)).toBe(false);
  await userEvent.keyboard("{Enter}");
  await expect.element(draft).toHaveValue("Sam runs it.");
});

it("keeps to the time there is, says what it left out, and shows it again", async () => {
  using _clock = tuesday();
  await page.viewport(1340, 1200);
  await using screen = await render(sampleHome);
  const list = screen.getByRole("region", { name: "Your day" });
  const long = list.getByRole("button", { name: notes, exact: true });
  await expect.element(long).toBeVisible();
  await userEvent.click(list.getByRole("button", { name: "15 min", exact: true }));
  await expect.element(long).not.toBeInTheDocument();
  await expect.element(list.getByText("1 more takes longer than you have.")).toBeVisible();
  await userEvent.click(list.getByRole("button", { name: "Show all" }));
  await expect.element(long).toBeVisible();
});

it("dates a card with no due date, undoes it, and drops one", async () => {
  using _clock = tuesday();
  await page.viewport(1340, 1200);
  await using screen = await render(sampleHome);
  const list = screen.getByRole("region", { name: "Your day" });
  const row = list.getByRole("article", { name: recap });
  await userEvent.click(row.getByRole("button", { name: `This week: ${recap}` }));
  await expect.element(row.getByText("due Fri")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Undo" }));
  const drop = row.getByRole("button", { name: `Drop: ${recap}` });
  await userEvent.click(drop);
  await expect.element(row).not.toBeInTheDocument();
});

it("marks a row done from the keyboard, and never scrolls sideways", async () => {
  using _clock = tuesday();
  await page.viewport(1340, 1200);
  await using screen = await render(sampleHome);
  const list = screen.getByRole("region", { name: "Your day" });
  await userEvent.click(list.getByRole("button", { name: "Close" }));
  await vi.waitFor(() => expect(focusedLabel()).toBe(checklist));
  await userEvent.keyboard("e");
  await expect.element(list.getByRole("article", { name: checklist })).not.toBeInTheDocument();
  for (const width of [420, 700, 1070]) {
    await page.viewport(width, 900);
    const box = document.querySelector<HTMLElement>("[data-home-scroll]")!;
    await vi.waitFor(() => expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth));
  }
});
