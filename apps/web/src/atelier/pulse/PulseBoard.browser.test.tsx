import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render, stubGlobal } from "../../../test/render";
import { ToastProvider, toastManager } from "../../components/ui/toast";
import { ATELIER_API } from "../config";
import { FIXTURE_NOW_MS } from "../fixtures";
import { fetchPulse } from "./api";
import {
  fixturePulseBody,
  fixturePulseTasks,
  fixturePulseUsage,
  PULSE_FIXTURE_FAILED_TASK_ID,
  PULSE_FIXTURE_SWEEP_TASK_ID,
} from "./fixtures";
import type { QueueConnection } from "../queue/store";
import { PulseBoard, type PulseBoardProps } from "./PulseBoard";
import type { PulseTasks, RunTaskNow } from "./types";

/**
 * Stands in for the queue server's `GET /pulse` behind `fetch` (CORS keeps the real one out of
 * tests). Disposing it restores `fetch` and closes the toasts the test raised.
 */
function mockPulseServer(answer: { readonly status: number; readonly body: unknown } | "down") {
  const paths: string[] = [];
  const passThrough = globalThis.fetch;
  const stub = stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.origin !== new URL(ATELIER_API).origin) return passThrough(input, init);
      paths.push(`${init?.method ?? "GET"} ${url.pathname}`);
      if (answer === "down") throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify(answer.body), {
        status: answer.status,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return {
    paths,
    [Symbol.dispose]() {
      toastManager.close();
      stub[Symbol.dispose]();
    },
  };
}

function board({
  tasks = { kind: "ready", canRun: true, tasks: fixturePulseTasks(FIXTURE_NOW_MS) },
  onRunTask = vi.fn<RunTaskNow>(async () => ({ ok: true })),
  queueConnection = "online",
  ...rest
}: {
  tasks?: PulseTasks;
  onRunTask?: RunTaskNow;
  queueConnection?: QueueConnection;
} & Pick<PulseBoardProps, "filter" | "onFilterChange" | "onRefresh"> = {}) {
  return (
    <ToastProvider>
      <PulseBoard
        loadPulse={fetchPulse}
        queueMarker={null}
        queueConnection={queueConnection}
        tasks={tasks}
        onRunTask={onRunTask}
        usage={fixturePulseUsage}
        {...rest}
      />
    </ToastProvider>
  );
}

it("shows services, the last sweep and queue counts, and Run now starts the sweep task", async () => {
  using server = mockPulseServer({ status: 200, body: fixturePulseBody(FIXTURE_NOW_MS) });
  const onRunTask = vi.fn<RunTaskNow>(async () => ({ ok: true }));
  await using screen = await render(board({ onRunTask }));

  const services = screen.getByRole("region", { name: "Services" });
  await expect.element(services.getByText(/20 open cards/)).toBeVisible();
  await expect.element(services.getByText(/^1 down · checked/)).toBeVisible();
  // A failed check says Down and shows no latency: its time is how long it took to fail.
  const reportSite = services.getByRole("group", { name: "report-site" });
  await expect.element(reportSite.getByText("Down", { exact: true })).toBeVisible();
  await expect.element(reportSite.getByText(/ms/)).not.toBeInTheDocument();
  await expect.element(services.getByText("Queue events are streaming.")).toBeVisible();

  const sweep = screen.getByRole("region", { name: "Sweep" });
  await expect
    .element(
      sweep
        .getByRole("group", { name: "Last sweep" })
        .getByText(/3 created · 2 updated · 2 resolved · 4 suppressed · 1 rejected$/),
    )
    .toBeVisible();

  const queue = screen.getByRole("region", { name: "Queue" });
  await expect.element(queue.getByText(/^20 open · 4 resolved, 2 dismissed today$/)).toBeVisible();
  await expect
    .element(queue.getByRole("listitem").filter({ hasText: "Draft replies" }).getByText("7"))
    .toBeVisible();

  // A failed task shows its error in the row, before it is opened.
  await expect
    .element(
      screen
        .getByRole("group", { name: "Beacon report refresh" })
        .getByText("Analytics session expired. Sign in again and rerun."),
    )
    .toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "Run the queue sweep now" }));
  await expect.element(page.getByText("Run started")).toBeVisible();
  expect(onRunTask).toHaveBeenCalledExactlyOnceWith(PULSE_FIXTURE_SWEEP_TASK_ID);
  expect(server.paths).toContain("GET /pulse");
});

it("says Services unknown, not an error, when the queue has no /pulse yet", async () => {
  using _server = mockPulseServer({ status: 404, body: { error: { code: "not_found" } } });
  const withoutSweep = fixturePulseTasks(FIXTURE_NOW_MS).filter(
    (task) => task.id !== PULSE_FIXTURE_SWEEP_TASK_ID,
  );
  await using screen = await render(
    board({
      tasks: { kind: "ready", canRun: true, tasks: withoutSweep },
      queueConnection: "offline",
    }),
  );

  const services = screen.getByRole("region", { name: "Services" });
  await expect.element(services.getByText("Services unknown")).toBeVisible();
  await expect
    .element(services.getByText("The queue server doesn't report status yet."))
    .toBeVisible();
  await expect.element(services.getByText("Queue offline. Retrying.")).toBeVisible();

  const sweep = screen.getByRole("region", { name: "Sweep" });
  await expect.element(sweep.getByText("Sweep history unknown")).toBeVisible();
  await expect.element(sweep.getByText("Not scheduled yet")).toBeVisible();
  await expect
    .element(sweep.getByRole("button", { name: "Run the queue sweep now" }))
    .not.toBeInTheDocument();

  await expect
    .element(screen.getByRole("region", { name: "Queue" }).getByText("Queue unknown"))
    .toBeVisible();
  // Scheduled tasks and usage come from T3, so they still show.
  await expect.element(screen.getByRole("group", { name: "Beacon report refresh" })).toBeVisible();
});

it("keeps the page up when the queue is down and reports a Run now that fails", async () => {
  using _server = mockPulseServer("down");
  const onRunTask = vi.fn<RunTaskNow>(async () => ({
    ok: false,
    error: "The task is already running.",
  }));
  await using screen = await render(board({ onRunTask }));

  const services = screen.getByRole("region", { name: "Services" });
  await expect.element(services.getByText("Services unknown")).toBeVisible();
  await expect.element(services.getByText("The queue server isn't answering.")).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "Run Beacon report refresh now" }));
  await expect.element(page.getByText("Couldn't run Beacon report refresh")).toBeVisible();
  await expect.element(page.getByText("The task is already running.")).toBeVisible();
  expect(onRunTask).toHaveBeenCalledExactlyOnceWith(PULSE_FIXTURE_FAILED_TASK_ID);
});

const SECTIONS = ["Services", "Sweep", "Scheduled tasks", "Usage", "Queue"];

it("shows every section under All and one per tab, and Refresh refetches everything", async () => {
  using server = mockPulseServer({ status: 200, body: fixturePulseBody(FIXTURE_NOW_MS) });
  const onRefresh = vi.fn();
  await using screen = await render(board({ onRefresh }));

  const tabs = screen.getByRole("tablist", { name: "Pulse sections" });
  await expect
    .element(tabs.getByRole("tab", { name: "All" }))
    .toHaveAttribute("aria-selected", "true");
  for (const name of SECTIONS) {
    await expect.element(screen.getByRole("region", { name })).toBeVisible();
  }
  // Counts where they mean something (services listed, task rows, open cards), and a dot, said in
  // words, on each tab with a problem: the report site is down, a task failed, Claude's weekly
  // limit is at 18%.
  await expect
    .element(tabs.getByRole("tab", { name: "Services, needs a look 3", exact: true }))
    .toBeVisible();
  await expect
    .element(tabs.getByRole("tab", { name: "Tasks, needs a look 6", exact: true }))
    .toBeVisible();
  await expect
    .element(tabs.getByRole("tab", { name: "Usage, needs a look", exact: true }))
    .toBeVisible();
  await expect.element(tabs.getByRole("tab", { name: "Sweep", exact: true })).toBeVisible();
  await expect.element(tabs.getByRole("tab", { name: "Queue 20", exact: true })).toBeVisible();

  await userEvent.click(tabs.getByRole("tab", { name: /^Tasks/ }));
  await expect
    .element(tabs.getByRole("tab", { name: /^Tasks/ }))
    .toHaveAttribute("aria-selected", "true");
  await expect.element(screen.getByRole("region", { name: "Scheduled tasks" })).toBeVisible();
  for (const name of SECTIONS.filter((section) => section !== "Scheduled tasks")) {
    await expect.element(screen.getByRole("region", { name })).not.toBeInTheDocument();
  }

  await expect.poll(() => server.paths.length).toBe(1);
  await userEvent.click(screen.getByRole("button", { name: "Refresh everything" }));
  expect(onRefresh).toHaveBeenCalledOnce();
  await expect.poll(() => server.paths).toEqual(["GET /pulse", "GET /pulse"]);
});

it("follows the filter it's given and asks for a new one, as the route's ?view= does", async () => {
  using _server = mockPulseServer({ status: 200, body: fixturePulseBody(FIXTURE_NOW_MS) });
  const onFilterChange = vi.fn();
  await using screen = await render(board({ filter: "usage", onFilterChange }));

  await expect.element(screen.getByRole("region", { name: "Usage" })).toBeVisible();
  await expect.element(screen.getByRole("region", { name: "Services" })).not.toBeInTheDocument();

  await userEvent.click(screen.getByRole("tab", { name: "All", exact: true }));
  expect(onFilterChange).toHaveBeenCalledExactlyOnceWith("all");
  // The route owns the choice: nothing changes until it hands the new filter back.
  await expect.element(screen.getByRole("region", { name: "Services" })).not.toBeInTheDocument();

  await screen.rerender(board({ filter: "all", onFilterChange }));
  await expect.element(screen.getByRole("region", { name: "Services" })).toBeVisible();
});
