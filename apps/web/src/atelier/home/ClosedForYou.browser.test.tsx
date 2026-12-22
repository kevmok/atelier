import "~/index.css";
import { minuteTick } from "@t3tools/client-runtime/clock";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { SidebarProvider } from "../../components/ui/sidebar";
import { ToastProvider, toastManager } from "../../components/ui/toast";
import { HomePage } from "../HomePage";

const MINUTE = "2026-12-22T15:12";

it("shows what an agent closed and why, and puts a card back on the list", async () => {
  vi.setSystemTime(Date.parse(`${MINUTE}:00Z`));
  using _minute = vi.spyOn(minuteTick, "getSnapshot").mockReturnValue(MINUTE);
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
  await page.viewport(1340, 1400);
  await using screen = await render(
    <ToastProvider>
      <SidebarProvider>
        <HomePage fixtures />
      </SidebarProvider>
    </ToastProvider>,
  );
  await userEvent.click(screen.getByText("Closed for you · 2"));
  const closed = screen.getByRole("list", { name: "Closed for you" });
  await expect.element(closed.getByText(/You replied to Priya in the thread/)).toBeVisible();

  await userEvent.click(
    closed.getByRole("button", { name: "Reopen: Reply to Priya about the beta list" }),
  );
  await expect.element(page.getByRole("heading", { name: "Back on your list" })).toBeVisible();
  await expect.element(screen.getByText("Closed for you · 1")).toBeVisible();
  const row = screen
    .getByRole("region", { name: "Your day" })
    .getByRole("article", { name: "Reply to Priya about the beta list" });
  await expect.element(row.first()).toBeVisible();
  await expect.element(row.first().getByText("you reopened it")).toBeVisible();
  toastManager.close();
  vi.useRealTimers();
  localStorage.clear();
});
