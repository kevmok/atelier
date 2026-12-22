// The dialogs need the real layout: without it the modal backdrop covers the footer.
import "~/index.css";

import { ProjectId } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render, stubGlobal } from "../../../test/render";
import { ToastProvider, toastManager } from "../../components/ui/toast";
import { ATELIER_API } from "../config";
import { FIXTURE_NOW_MS } from "../fixtures";
import type { QueueCard } from "../queue/model";
import {
  fixtureSpaceCards,
  fixtureSpaces,
  fixtureSpaceThreads,
  SPACE_FIXTURE_THREADS,
} from "../spaces/fixtures";
import { workQueueApi } from "./api";
import { CaptureBox } from "./CaptureBox";
import { CaptureDialogHost, openCapture } from "./CaptureDialogHost";
import { CardWorkMenu } from "./CardWorkMenu";
import { FixtureModelField, WORK_FIXTURE_PROJECTS } from "./fixtures";
import { createFixtureWorkWorld, WorkWorldProvider, type WorkFixtureCall } from "./world";

const APPROVAL_INSTRUCTION =
  "Draft messages here and wait for my approval before posting or sending them.";
const CARDS = fixtureSpaceCards(FIXTURE_NOW_MS);
const card = (id: string) => CARDS.find((candidate) => candidate.id === id)!;

interface QueueRequest {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/**
 * Stands in for the queue server behind `fetch`; the live one is never called. `failLinks`
 * refuses that many PATCHes first.
 */
function mockQueueServer(options: { failLinks?: number } = {}) {
  const requests: QueueRequest[] = [];
  let failLinks = options.failLinks ?? 0;
  const passThrough = globalThis.fetch;
  const stub = stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.origin !== new URL(ATELIER_API).origin) return passThrough(input, init);
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      requests.push({ method: init?.method ?? "GET", path: url.pathname, body });
      const linked = /^\/cards\/([^/]+)$/.exec(url.pathname);
      if (init?.method === "PATCH" && linked) {
        if (failLinks > 0) {
          failLinks -= 1;
          return json(500, { error: { code: "internal", message: "database is locked" } });
        }
        const existing = card(decodeURIComponent(linked[1]!));
        return json(200, {
          result: "updated",
          changed: true,
          card: {
            ...existing,
            thread_id: body.thread_id,
            source_links: [...existing.source_links, ...body.add_source_links],
          },
        });
      }
      if (url.pathname.endsWith("/reply-log")) return json(201, { entry: { id: 1 } });
      if (url.pathname === "/cards" && init?.method === "POST") {
        const at = new Date(FIXTURE_NOW_MS).toISOString();
        return json(201, {
          result: "created",
          card: { id: "qc-new", status: "open", created_at: at, updated_at: at, ...body },
        });
      }
      return json(404, { error: { code: "not_found", message: "no route" } });
    }),
  );
  return {
    requests,
    [Symbol.dispose]() {
      toastManager.close();
      stub[Symbol.dispose]();
    },
  };
}

function setup(options: { threads?: ReturnType<typeof fixtureSpaceThreads> } = {}) {
  const calls: WorkFixtureCall[] = [];
  const changed: QueueCard[] = [];
  const world = createFixtureWorkWorld({
    projects: WORK_FIXTURE_PROJECTS,
    spaces: fixtureSpaces(FIXTURE_NOW_MS),
    threads: options.threads ?? fixtureSpaceThreads(FIXTURE_NOW_MS),
    ModelField: FixtureModelField,
    // The real queue client, so the requests below are the ones the app sends.
    queue: workQueueApi,
    onCall: (call) => calls.push(call),
    cardChanged: (next) => changed.push(next),
  });
  const wrap = (ui: ReactNode) => (
    <ToastProvider>
      <WorkWorldProvider value={world}>{ui}</WorkWorldProvider>
    </ToastProvider>
  );
  return { calls, changed, wrap };
}

const dialog = () => page.getByRole("dialog");

it("starts a new thread from a card in its Space's lead's project, then links the card", async () => {
  using server = mockQueueServer();
  // The Atlas lead lives in atlas-reports here, so the new thread defaults there.
  const threads = fixtureSpaceThreads(FIXTURE_NOW_MS).map((thread) =>
    thread.id === SPACE_FIXTURE_THREADS.atlasLead
      ? { ...thread, projectId: ProjectId.make("project-atlas") }
      : thread,
  );
  const { calls, changed, wrap } = setup({ threads });
  const ask = card("qc-ask");
  await using screen = await render(wrap(<CardWorkMenu card={ask} />));

  await userEvent.click(screen.getByRole("button", { name: "Work on this" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Start a new thread…" }));

  const message = dialog().getByRole("textbox", { name: "First message" });
  await expect
    .element(message)
    .toHaveValue(
      [
        `Help me with this item from my Atelier queue: ${ask.title}`,
        ask.body,
        ["Sources:", ...ask.source_links.map((link) => `- ${link}`)].join("\n"),
        APPROVAL_INSTRUCTION,
      ].join("\n\n"),
    );
  await expect
    .element(dialog().getByRole("combobox", { name: "Folder" }))
    .toHaveTextContent("atlas-reports");
  await expect
    .element(dialog().getByRole("combobox", { name: "Project" }))
    .toHaveTextContent("Atlas");

  const prefill = (await message.element()) as HTMLTextAreaElement;
  await userEvent.fill(message, `${prefill.value}\nKeep it short.`);
  await userEvent.keyboard("{Enter}");
  // Editing, even with Enter in the message, sends nothing.
  expect(calls).toEqual([]);
  expect(server.requests).toEqual([]);

  await userEvent.click(dialog().getByRole("button", { name: "Confirm and start thread" }));

  await expect.element(dialog().getByText("The card now points at this thread.")).toBeVisible();
  // The confirm button is gone, so focus moves to the next thing to do.
  await expect.element(dialog().getByRole("button", { name: "Open thread" })).toHaveFocus();
  const text = [
    `Help me with this item from my Atelier queue: ${ask.title}`,
    ask.body,
    ["Sources:", ...ask.source_links.map((link) => `- ${link}`)].join("\n"),
    `${APPROVAL_INSTRUCTION}\nKeep it short.`,
  ].join("\n\n");
  expect(calls).toEqual([
    {
      type: "launch",
      projectKey: "env-fixture:project-atlas",
      model: null,
      group: "grp-atlas",
      text,
      title: ask.title,
    },
  ]);
  expect(server.requests).toEqual([
    {
      method: "PATCH",
      path: "/cards/qc-ask",
      body: { thread_id: "fx-launched-1", add_source_links: ["t3:fx-launched-1"] },
    },
    {
      method: "POST",
      path: "/cards/qc-ask/reply-log",
      body: {
        action: "instructed",
        text,
        meta: { thread_id: "fx-launched-1", via: "new-thread" },
      },
    },
  ]);
  expect(changed.map((next) => next.thread_id)).toEqual(["fx-launched-1"]);

  await userEvent.click(dialog().getByRole("button", { name: "Open thread" }));
  expect(calls.at(-1)).toEqual({ type: "open-thread", threadId: "fx-launched-1" });
  await expect.element(dialog()).not.toBeInTheDocument();
});

it("picks another project and model, and Cancel sends nothing", async () => {
  using server = mockQueueServer();
  const { calls, wrap } = setup();
  await using screen = await render(wrap(<CardWorkMenu card={card("qc-overdue")} />));

  await userEvent.click(screen.getByRole("button", { name: "Work on this" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Start a new thread…" }));
  // No Space on this card, so workspace.
  const project = dialog().getByRole("combobox", { name: "Folder" });
  await expect.element(project).toHaveTextContent("workspace");
  await userEvent.click(project);
  await userEvent.click(page.getByRole("option", { name: "atelier" }));
  await userEvent.click(dialog().getByRole("combobox", { name: "Model" }));
  await userEvent.click(page.getByRole("option", { name: "GPT-5.5 Codex" }));
  await userEvent.click(dialog().getByRole("button", { name: "Cancel" }));

  await expect.element(dialog()).not.toBeInTheDocument();
  expect(calls).toEqual([]);
  expect(server.requests).toEqual([]);

  await userEvent.click(screen.getByRole("button", { name: "Work on this" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Start a new thread…" }));
  await userEvent.click(dialog().getByRole("combobox", { name: "Folder" }));
  await userEvent.click(page.getByRole("option", { name: "atelier" }));
  await userEvent.click(dialog().getByRole("combobox", { name: "Model" }));
  await userEvent.click(page.getByRole("option", { name: "GPT-5.5 Codex" }));
  await userEvent.click(dialog().getByRole("button", { name: "Confirm and start thread" }));
  await expect.element(dialog().getByText("Thread started")).toBeVisible();
  expect(calls[0]).toMatchObject({
    type: "launch",
    projectKey: "env-fixture:project-atelier",
    model: "gpt-5.5-codex",
    group: null,
  });
});

it("sends a card to an existing thread, starting from the card's own thread", async () => {
  using server = mockQueueServer();
  const { calls, wrap } = setup();
  const agent = card("qc-agent");
  await using screen = await render(wrap(<CardWorkMenu card={agent} />));

  await userEvent.click(screen.getByRole("button", { name: "Work on this" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Send to a thread…" }));

  await expect
    .element(dialog().getByRole("option", { name: /Refresh the Beacon report/ }))
    .toHaveAttribute("aria-selected", "true");
  await userEvent.click(dialog().getByRole("option", { name: /Customer interview outline/ }));
  await userEvent.click(dialog().getByRole("button", { name: "Confirm and send" }));

  await expect.element(dialog().getByText("Message sent")).toBeVisible();
  await expect.element(dialog().getByText("Queued in Customer interview outline.")).toBeVisible();
  expect(calls).toEqual([
    {
      type: "send",
      threadId: SPACE_FIXTURE_THREADS.loose,
      text: expect.stringContaining(`Help me with this item from my Atelier queue: ${agent.title}`),
    },
  ]);
  await expect.element(dialog().getByText("The card now points at this thread.")).toBeVisible();
  expect(server.requests.map((request) => [request.method, request.path, request.body])).toEqual([
    [
      "PATCH",
      "/cards/qc-agent",
      {
        thread_id: SPACE_FIXTURE_THREADS.loose,
        add_source_links: [`t3:${SPACE_FIXTURE_THREADS.loose}`],
      },
    ],
    [
      "POST",
      "/cards/qc-agent/reply-log",
      {
        action: "instructed",
        text: (calls[0] as { text: string }).text,
        meta: { thread_id: SPACE_FIXTURE_THREADS.loose, via: "existing-thread" },
      },
    ],
  ]);
});

it("says when the card couldn't be linked, and Retry links it without relaunching", async () => {
  using server = mockQueueServer({ failLinks: 1 });
  const { calls, wrap } = setup();
  await using screen = await render(wrap(<CardWorkMenu card={card("qc-overdue")} />));

  await userEvent.click(screen.getByRole("button", { name: "Work on this" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Start a new thread…" }));
  await userEvent.click(dialog().getByRole("button", { name: "Confirm and start thread" }));

  await expect
    .element(dialog().getByText("Couldn't link the card: database is locked"))
    .toBeVisible();
  await userEvent.click(dialog().getByRole("button", { name: "Retry link" }));
  await expect.element(dialog().getByText("The card now points at this thread.")).toBeVisible();
  expect(calls.filter((call) => call.type === "launch")).toHaveLength(1);
  expect(server.requests.map((request) => request.method)).toEqual(["PATCH", "PATCH", "POST"]);
});

it("captures a task into the queue from Home's box, with a capture link and a Space", async () => {
  using server = mockQueueServer();
  const { calls, changed, wrap } = setup();
  await using screen = await render(wrap(<CaptureBox />));

  const box = screen.getByRole("textbox", { name: "Task to capture" });
  await userEvent.fill(box, "Send Maya the design workshop outline");
  await userEvent.keyboard("{Enter}");

  const task = dialog().getByRole("textbox", { name: "Task" });
  await expect.element(task).toHaveValue("Send Maya the design workshop outline");
  await userEvent.click(dialog().getByRole("combobox", { name: "Project" }));
  await userEvent.click(page.getByRole("option", { name: "Atlas" }));
  await userEvent.click(dialog().getByRole("button", { name: "Add to my queue" }));

  await expect.element(page.getByText("Added to your queue")).toBeVisible();
  await expect.element(dialog()).not.toBeInTheDocument();
  await expect.element(box).toHaveValue("");
  expect(calls).toEqual([]);
  expect(server.requests).toHaveLength(1);
  const [request] = server.requests;
  expect(request).toMatchObject({
    method: "POST",
    path: "/cards",
    body: {
      kind: "action",
      action_kind: "prepare",
      title: "Send Maya the design workshop outline",
      confidence: 1,
      space_id: "atlas",
    },
  });
  expect((request!.body as { source_links: string[] }).source_links).toEqual([
    expect.stringMatching(/^capture:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
  ]);
  expect(changed.map((next) => next.id)).toEqual(["qc-new"]);
});

it("starts a thread on a captured task after Alex confirms the message", async () => {
  using server = mockQueueServer();
  const { calls, wrap } = setup();
  await using _screen = await render(wrap(<CaptureDialogHost />));

  openCapture({ text: "Draft the Q1 roadmap blurb" });
  await expect
    .element(dialog().getByRole("textbox", { name: "Task" }))
    .toHaveValue("Draft the Q1 roadmap blurb");
  await userEvent.click(dialog().getByRole("button", { name: "Start a thread…" }));
  const first = dialog().getByRole("textbox", { name: "First message" });
  await expect.element(first).toHaveValue(`Draft the Q1 roadmap blurb\n\n${APPROVAL_INSTRUCTION}`);
  await expect.element(first).toHaveFocus();
  await expect
    .element(dialog().getByRole("combobox", { name: "Folder" }))
    .toHaveTextContent("workspace");
  expect(calls).toEqual([]);

  await userEvent.click(dialog().getByRole("button", { name: "Confirm and start thread" }));
  await expect.element(dialog().getByText("The new thread is working on it.")).toBeVisible();
  expect(calls).toEqual([
    {
      type: "launch",
      projectKey: "env-fixture:project-workspace",
      model: null,
      group: null,
      text: `Draft the Q1 roadmap blurb\n\n${APPROVAL_INSTRUCTION}`,
      title: "Draft the Q1 roadmap blurb",
    },
  ]);
  expect(server.requests).toEqual([]);
  // The footer's Close, not the corner X.
  await userEvent.click(dialog().getByText("Close", { exact: true }));
  await expect.element(dialog()).not.toBeInTheDocument();
});

it("tracks a task in Linear through a thread whose exact prompt Alex sees first", async () => {
  using server = mockQueueServer();
  const { calls, wrap } = setup();
  await using _screen = await render(wrap(<CaptureDialogHost />));

  openCapture({ text: "Draft the Q1 roadmap blurb\nFor the planning meeting." });
  await userEvent.click(dialog().getByRole("button", { name: "Track in Linear…" }));

  const team = dialog().getByRole("textbox", { name: "Team" });
  await expect.element(team).toHaveValue("");
  const title = dialog().getByRole("textbox", { name: "Title" });
  await expect.element(title).toHaveValue("Draft the Q1 roadmap blurb");
  await expect.element(title).toHaveFocus();
  await expect
    .element(dialog().getByRole("textbox", { name: "Description" }))
    .toHaveValue("Draft the Q1 roadmap blurb\nFor the planning meeting.");
  await userEvent.fill(team, "DESIGN");
  // Enter in a field files nothing.
  await userEvent.keyboard("{Enter}");
  expect(calls).toEqual([]);

  const preview = dialog().getByLabelText("The thread's first message", { exact: true });
  await expect.element(preview).toMatchTextContent("Team: DESIGN");
  const prompt = (await preview.element()).textContent;
  expect(prompt).toBe(
    [
      "Create one Linear issue with the Linear MCP tools, using exactly these fields:",
      'Team: DESIGN\nTitle: Draft the Q1 roadmap blurb\nAssignee: me\nDescription, verbatim between the quotes:\n"""\nDraft the Q1 roadmap blurb\nFor the planning meeting.\n"""',
      "Use these values as written. Don't add a project, labels or any other field, and don't create more than one issue. Draft messages here and wait for my approval before posting or sending them.\nWhen it's created, reply with the issue ID and its URL.",
    ].join("\n\n"),
  );

  await userEvent.click(dialog().getByRole("button", { name: "Confirm and start thread" }));
  await expect.element(dialog().getByText("The thread is filing the issue.")).toBeVisible();
  expect(calls).toEqual([
    {
      type: "launch",
      projectKey: "env-fixture:project-workspace",
      model: null,
      group: null,
      text: prompt,
      title: "Linear: Draft the Q1 roadmap blurb",
    },
  ]);
  // Nothing went to Linear, or anywhere else, from the browser.
  expect(server.requests).toEqual([]);
});
