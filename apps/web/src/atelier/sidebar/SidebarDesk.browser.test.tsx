import { ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { SidebarProvider } from "../../components/ui/sidebar";
import { useDesk, type DeskState } from "../desk/desk";
import { SidebarDeskButton } from "./SidebarDesk";
import { SidebarNav } from "./SidebarNav";

vi.mock("../desk/desk", { spy: true });

const DESK_REF: ScopedThreadRef = {
  environmentId: EnvironmentId.make("local"),
  threadId: ThreadId.make("desk-thread"),
};

function desk(state: Partial<DeskState>): DeskState {
  return { status: "missing", ref: null, shell: null, start: vi.fn(async () => null), ...state };
}

async function renderDesk(state: DeskState) {
  vi.mocked(useDesk).mockReturnValue(state);
  return render(
    <SidebarProvider>
      <SidebarDeskButton />
    </SidebarProvider>,
    { router: "/home" },
  );
}

describe("SidebarDeskButton", () => {
  it("opens the Desk thread when it is ready", async () => {
    const start = vi.fn(async () => null);
    await using screen = await renderDesk(desk({ status: "ready", ref: DESK_REF, start }));
    await userEvent.click(screen.getByRole("button", { name: "Desk" }));
    expect(screen.router!.state.location.pathname).toBe("/local/desk-thread");
    expect(start).not.toHaveBeenCalled();
  });

  it("starts Desk when it is missing, then opens the thread it returns", async () => {
    const start = vi.fn(async () => DESK_REF);
    await using screen = await renderDesk(desk({ status: "missing", start }));
    await userEvent.click(screen.getByRole("button", { name: "Desk" }));
    expect(start).toHaveBeenCalledOnce();
    await expect.poll(() => screen.router!.state.location.pathname).toBe("/local/desk-thread");
  });

  it("stays put and keeps focus when starting fails", async () => {
    const start = vi.fn(async () => null);
    await using screen = await renderDesk(desk({ status: "missing", start }));
    const button = screen.getByRole("button", { name: "Desk" });
    await userEvent.click(button);
    expect(start).toHaveBeenCalledOnce();
    expect(screen.router!.state.location.pathname).toBe("/home");
    await expect.element(button).not.toHaveAttribute("aria-disabled");
    await expect.element(button).toHaveFocus();
  });

  it.each([
    ["loading", "Desk is loading…"],
    ["offline", "Desk keeps its thread in the queue server, which isn't reachable."],
  ] as const)("does nothing while %s and says why", async (status, reason) => {
    const start = vi.fn(async () => DESK_REF);
    await using screen = await renderDesk(desk({ status, start }));
    const button = screen.getByRole("button", { name: "Desk" });
    await expect.element(button).toHaveAttribute("aria-disabled", "true");
    await userEvent.hover(button);
    await expect.element(page.getByText(reason)).toBeVisible();
    // It stays focusable for its tooltip, so Playwright treats it as disabled; press it anyway.
    await userEvent.click(button, { force: true });
    expect(start).not.toHaveBeenCalled();
    expect(screen.router!.state.location.pathname).toBe("/home");
  });
});

describe("SidebarNav", () => {
  it("fills the current page and navigates to the others", async () => {
    await using screen = await render(
      <SidebarProvider>
        <SidebarNav />
      </SidebarProvider>,
      { router: "/home" },
    );
    await expect
      .element(screen.getByRole("button", { name: "Home" }))
      .toHaveAttribute("aria-current", "page");
    await expect
      .element(screen.getByRole("button", { name: "Projects" }))
      .not.toHaveAttribute("aria-current");
    await userEvent.click(screen.getByRole("button", { name: "Projects" }));
    expect(screen.router!.state.location.pathname).toBe("/spaces");
    await expect
      .element(screen.getByRole("button", { name: "Projects" }))
      .toHaveAttribute("aria-current", "page");
  });
});
