// Plan my day: a suggested plan around the calls, changed by the user, then shown on Home.
import "~/index.css";
import { minuteTick } from "@t3tools/client-runtime/clock";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { SidebarProvider } from "../../components/ui/sidebar";
import { ToastProvider, toastManager } from "../../components/ui/toast";
import { HomePage } from "../HomePage";
import { savePlace } from "./homePlace";

const MINUTE = "2026-12-22T15:12";

/** A Tuesday morning, on both the wall clock and the minute clock. */
function tuesday(): Disposable {
  vi.setSystemTime(Date.parse(`${MINUTE}:00Z`));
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
const DEMO = "Record the two-minute Beacon demo";
const openPlanner = () =>
  userEvent.click(page.getByRole("button", { name: /^(Plan my day|Edit plan)$/ }));
const rail = () => page.getByRole("region", { name: "Today's plan" });

it("suggests a plan around the calls, and using it puts it on Home with its times", async () => {
  using _clock = tuesday();
  await page.viewport(1200, 1000);
  await using _screen = await render(sampleHome);
  await openPlanner();
  const dialog = page.getByRole("dialog", { name: "Plan my day" });
  const plan = dialog.getByRole("list", { name: "Your plan" });
  await expect.element(plan.getByText(DEMO)).toBeVisible();
  await expect.element(plan.getByText(/^Beacon launch review/)).toBeVisible();
  await expect.element(plan.getByText("Get ready for the workshop call.")).toBeVisible();
  await expect.element(dialog.getByText(/hours planned · .* hours free/)).toBeVisible();
  await userEvent.click(dialog.getByRole("button", { name: "Use this plan" }));
  await expect.element(dialog).not.toBeInTheDocument();
  await expect
    .element(page.getByRole("button", { name: /^Plan \d/ }))
    .toHaveAttribute("aria-pressed", "true");
  await expect
    .element(rail().getByRole("button", { name: /^\d+:\d\d [AP]M ?Record/ }))
    .toBeVisible();
  const build = page.getByRole("region", { name: "Build today" });
  await expect.element(build.getByText(/Planned for \d+:\d\d [AP]M\./)).toBeVisible();
  await userEvent.click(build.getByRole("button", { name: "Not today" }));
  await expect.element(rail().getByText(DEMO)).not.toBeInTheDocument();
});

it("swaps, removes and adds, and suggests again", async () => {
  using _clock = tuesday();
  await page.viewport(1200, 1000);
  await using _screen = await render(sampleHome);
  await openPlanner();
  const dialog = page.getByRole("dialog", { name: "Plan my day" });
  const plan = dialog.getByRole("list", { name: "Your plan" });
  const exercise = "Design the opening exercise for the workshop";
  await userEvent.click(dialog.getByRole("button", { name: `Swap: ${DEMO}` }));
  await expect.element(plan.getByText(exercise)).toBeVisible();
  await expect.element(plan.getByText(DEMO)).not.toBeInTheDocument();
  await userEvent.click(dialog.getByRole("button", { name: `Remove: ${exercise}` }));
  await expect.element(plan.getByText(exercise)).not.toBeInTheDocument();
  await userEvent.click(dialog.getByRole("button", { name: `Add: ${exercise}` }));
  await expect.element(plan.getByText(exercise)).toBeVisible();
  await userEvent.click(dialog.getByRole("button", { name: "Suggest again" }));
  await expect.element(plan.getByText(DEMO)).toBeVisible();
});

it("adds a card to the plan from the card, with no limit", async () => {
  using _clock = tuesday();
  await page.viewport(1200, 1000);
  await using _screen = await render(sampleHome);
  await userEvent.click(page.getByRole("button", { name: /^All cards/ }));
  for (let count = 1; count <= 4; count++) {
    await userEvent.click(page.getByRole("button", { name: "Add to plan" }).first());
    await expect
      .element(page.getByRole("button", { name: `Plan ${count}`, exact: true }))
      .toBeVisible();
  }
  await userEvent.click(page.getByRole("button", { name: "In today’s plan" }).first());
  await expect.element(page.getByRole("button", { name: "Plan 3", exact: true })).toBeVisible();
});
