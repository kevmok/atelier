import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { useStore } from "zustand";

import { render, stubGlobal } from "../../../test/render";
import { ToastProvider, toastManager } from "../../components/ui/toast";
import { ATELIER_API } from "../config";
import { FIXTURE_NOW_MS } from "../fixtures";
import { queueApi } from "./api";
import {
  draftEditsScope,
  fixtureQueueCards,
  fixtureQueueEnv,
  QUEUE_FIXTURE_IDS,
  QUEUE_FIXTURE_THREAD_ID,
  type QueueFixtureCall,
} from "./fixtures";
import type { QueueCard } from "./model";
import { QueueCardList, useQueueCardActions } from "./QueueCardList";
import { createQueueStore, visibleCards, type QueueStore } from "./store";

interface QueueRequest {
  readonly method: string;
  readonly path: string;
  readonly contentType: string | null;
  readonly body: unknown;
}

const STATUS_AFTER = {
  resolve: "resolved",
  snooze: "snoozed",
  dismiss: "dismissed",
  reopen: "open",
} as const;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/**
 * Stands in for the queue server behind `fetch` (CORS keeps the real one out of tests). Disposing
 * it restores `fetch` and closes the toasts the test raised.
 */
function mockQueueServer(
  cards: ReadonlyArray<QueueCard>,
  options: { readonly fail?: string; readonly gate?: Promise<void> } = {},
) {
  const requests: QueueRequest[] = [];
  const byId = new Map(cards.map((card) => [card.id, card]));
  const passThrough = globalThis.fetch;
  const stub = stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      // The app's own startup requests (environment discovery) go where they always go.
      if (url.origin !== new URL(ATELIER_API).origin) return passThrough(input, init);
      requests.push({
        method: init?.method ?? "GET",
        path: url.pathname,
        contentType: new Headers(init?.headers).get("content-type"),
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      await options.gate;
      const match = /^\/cards\/([^/]+)\/([a-z-]+)$/.exec(url.pathname);
      if (!match) return json(404, { error: { code: "not_found", message: "no route" } });
      const [, id, action] = match as unknown as [string, string, string];
      if (options.fail === action) {
        return json(500, { error: { code: "internal", message: "internal error" } });
      }
      if (action === "reply-log") return json(201, { entry: { id: 1, card_id: id } });
      if (action === "draft") {
        const { text, base } = requests.at(-1)!.body as { text: string | null; base: string };
        const edited = { ...byId.get(id)!, user_draft: text, user_draft_base: base };
        byId.set(id, edited);
        return json(200, { changed: true, card: edited });
      }
      const next = { ...byId.get(id)!, status: STATUS_AFTER[action as keyof typeof STATUS_AFTER] };
      byId.set(id, next);
      return json(200, { changed: true, card: next });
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

function stubClipboardWrite() {
  const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  return { writeText, [Symbol.dispose]: () => writeText.mockRestore() };
}

const THREAD_TITLES = new Map([[QUEUE_FIXTURE_THREAD_ID, "Refresh the Beacon report"]]);

function Harness({
  store,
  onCall,
}: {
  store: QueueStore;
  onCall: (call: QueueFixtureCall) => void;
}) {
  const { env, sendToThread } = fixtureQueueEnv(THREAD_TITLES, onCall);
  const actions = useQueueCardActions(store, queueApi, sendToThread);
  const cards = visibleCards(
    useStore(store, (state) => state.cards),
    useStore(store, (state) => state.hidden),
  );
  return (
    <ToastProvider>
      <QueueCardList cards={cards} env={env} actions={actions} />
    </ToastProvider>
  );
}

function setup(ids: ReadonlyArray<string>) {
  // Only the test harness has a permalink so it can exercise the "Open in Slack" button.
  const cards = fixtureQueueCards(FIXTURE_NOW_MS)
    .filter((card) => ids.includes(card.id))
    .map((card) =>
      card.id === QUEUE_FIXTURE_IDS.draft
        ? {
            ...card,
            source_links: ["https://example.slack.com/archives/CDEMO0001/p1700000000123456"],
          }
        : card,
    );
  const store = createQueueStore(cards);
  const calls: QueueFixtureCall[] = [];
  return { cards, store, calls, ui: <Harness store={store} onCall={(call) => calls.push(call)} /> };
}

it("removes a card on Done before the server answers, resolves it, and Undo reopens it", async () => {
  const { cards, ui } = setup([QUEUE_FIXTURE_IDS.ask]);
  let release!: () => void;
  using server = mockQueueServer(cards, {
    gate: new Promise<void>((resolve) => {
      release = resolve;
    }),
  });
  const { requests } = server;
  await using screen = await render(ui);
  const title = "Sam: should we ask about pricing in the interview?";
  await expect.element(screen.getByRole("article", { name: title })).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "Done" }));
  // Gone before the server answers.
  await expect.element(screen.getByRole("article", { name: title })).not.toBeInTheDocument();
  release();

  await expect.element(page.getByText("Marked done")).toBeVisible();
  expect(requests).toEqual([
    {
      method: "POST",
      path: `/cards/${QUEUE_FIXTURE_IDS.ask}/resolve`,
      contentType: "application/json",
      body: {},
    },
  ]);

  await userEvent.click(page.getByRole("button", { name: "Undo" }));
  await expect.element(screen.getByRole("article", { name: title })).toBeVisible();
  expect(requests.at(-1)).toMatchObject({
    method: "POST",
    path: `/cards/${QUEUE_FIXTURE_IDS.ask}/reopen`,
    contentType: "application/json",
  });
});

it("says a draft is ready on any kind of card, and copies it", async () => {
  const [card] = fixtureQueueCards(FIXTURE_NOW_MS).filter((c) => c.id === QUEUE_FIXTURE_IDS.ask);
  const store = createQueueStore([{ ...card!, draft: "Hi Sam, yes. Ask about pricing last." }]);
  using clipboard = stubClipboardWrite();
  await using screen = await render(<Harness store={store} onCall={() => {}} />);
  await expect.element(screen.getByText("draft ready")).toBeVisible();
  await expect
    .element(screen.getByRole("textbox", { name: /^Draft for Sam: should we ask/ }))
    .toHaveValue("Hi Sam, yes. Ask about pricing last.");
  await userEvent.click(screen.getByRole("button", { name: "Copy draft" }));
  await vi.waitFor(() =>
    expect(clipboard.writeText).toHaveBeenCalledWith("Hi Sam, yes. Ask about pricing last."),
  );
  toastManager.close();
});

it("snoozes until the next morning at the configured start of work", async () => {
  const { cards, ui } = setup([QUEUE_FIXTURE_IDS.ask]);
  using server = mockQueueServer(cards);
  const { requests } = server;
  await using screen = await render(ui);

  await userEvent.click(screen.getByRole("button", { name: "Snooze" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Tomorrow 8am" }));

  await expect.element(page.getByText("Snoozed")).toBeVisible();
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({
    method: "POST",
    path: `/cards/${QUEUE_FIXTURE_IDS.ask}/snooze`,
  });
  const until = (requests[0]!.body as { until: string }).until;
  const centralHour = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    hour: "numeric",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(until));
  expect(centralHour).toBe("08:00");
  await expect
    .element(
      screen.getByRole("article", {
        name: "Sam: should we ask about pricing in the interview?",
      }),
    )
    .not.toBeInTheDocument();
});

it("dismisses with a reason and an optional note", async () => {
  const { cards, ui } = setup([QUEUE_FIXTURE_IDS.overdue]);
  using server = mockQueueServer(cards);
  const { requests } = server;
  await using screen = await render(ui);

  await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  await userEvent.fill(page.getByRole("textbox", { name: "Dismiss note" }), "Tracked in Linear");
  await userEvent.click(page.getByRole("button", { name: "Not relevant" }));

  await expect.element(page.getByText("Dismissed")).toBeVisible();
  expect(requests).toEqual([
    {
      method: "POST",
      path: `/cards/${QUEUE_FIXTURE_IDS.overdue}/dismiss`,
      contentType: "application/json",
      body: { reason: "not_relevant", note: "Tracked in Linear" },
    },
  ]);
});

it("puts the card back and says so when the queue refuses", async () => {
  const { cards, ui } = setup([QUEUE_FIXTURE_IDS.ask]);
  using _server = mockQueueServer(cards, { fail: "resolve" });
  await using screen = await render(ui);

  await userEvent.click(screen.getByRole("button", { name: "Done" }));

  await expect.element(page.getByText("Couldn't update the card")).toBeVisible();
  await expect.element(page.getByText("internal error")).toBeVisible();
  await expect
    .element(
      screen.getByRole("article", {
        name: "Sam: should we ask about pricing in the interview?",
      }),
    )
    .toBeVisible();
});

it("copies a draft and logs it as sent, then as edited after a change", async () => {
  const { cards, ui } = setup([QUEUE_FIXTURE_IDS.draft]);
  using server = mockQueueServer(cards);
  const { requests } = server;
  using clipboard = stubClipboardWrite();
  using _edits = draftEditsScope();
  await using screen = await render(ui);
  const draft = cards[0]!.draft!;

  await userEvent.click(screen.getByRole("button", { name: "Copy draft" }));
  await expect.element(screen.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(clipboard.writeText).toHaveBeenCalledWith(draft);
  expect(requests.at(-1)).toEqual({
    method: "POST",
    path: `/cards/${QUEUE_FIXTURE_IDS.draft}/reply-log`,
    contentType: "application/json",
    body: { action: "sent", text: draft, meta: { via: "copy" } },
  });

  const box = screen.getByRole("textbox", { name: /Draft reply for/ });
  await userEvent.fill(box, "Sam runs it. Agenda by Friday.");
  await userEvent.click(screen.getByRole("button", { name: /Copy/ }));
  const logged = () => requests.filter(({ path }) => path.endsWith("/reply-log"));
  await expect.poll(() => logged().length).toBe(2);
  expect(logged().at(-1)?.body).toEqual({
    action: "edited",
    text: "Sam runs it. Agenda by Friday.",
    meta: { via: "copy" },
  });
  expect(screen.getByRole("button", { name: "Open in Slack" })).toBeVisible();
});

it("shows the exact instruction, sends it to the thread on confirm, and logs it", async () => {
  const { cards, calls, ui } = setup([QUEUE_FIXTURE_IDS.agent]);
  using server = mockQueueServer(cards);
  const { requests } = server;
  await using screen = await render(ui);

  await userEvent.click(screen.getByRole("button", { name: "Send to thread" }));
  const box = screen.getByRole("textbox", { name: "Instruction for Refresh the Beacon report" });
  await expect
    .element(box)
    .toHaveValue(expect.stringContaining("Please prepare this: Prepare the Beacon adoption notes"));
  expect(calls).toEqual([]);

  await userEvent.click(screen.getByRole("button", { name: "Confirm and send" }));

  await expect.element(screen.getByText(/Sent to/)).toBeVisible();
  const sent = calls.find((call) => call.type === "send");
  expect(sent).toMatchObject({ type: "send", threadId: QUEUE_FIXTURE_THREAD_ID });
  const text = (sent as { text: string }).text;
  expect(text).toContain(
    "Draft messages here and wait for my approval before posting or sending them.",
  );
  expect(text).toContain("DEMO-816");
  expect(requests).toEqual([
    {
      method: "POST",
      path: `/cards/${QUEUE_FIXTURE_IDS.agent}/reply-log`,
      contentType: "application/json",
      body: { action: "instructed", text, meta: { thread_id: QUEUE_FIXTURE_THREAD_ID } },
    },
  ]);
  // The card stays: the agent or Alex closes it when the work is done.
  expect(screen.getByRole("button", { name: "Done" })).toBeVisible();
});

it("replies to the card's thread from the Reply field and logs it", async () => {
  const { cards, calls, ui } = setup([QUEUE_FIXTURE_IDS.agent]);
  using server = mockQueueServer(cards);
  const { requests } = server;
  await using screen = await render(ui);

  await userEvent.click(screen.getByRole("button", { name: "Reply" }));
  await userEvent.keyboard("Skip the EU numbers this week{Enter}");

  await expect.element(screen.getByText(/Sent to/)).toBeVisible();
  expect(calls).toEqual([
    { type: "send", threadId: QUEUE_FIXTURE_THREAD_ID, text: "Skip the EU numbers this week" },
  ]);
  expect(requests.at(-1)).toMatchObject({
    path: `/cards/${QUEUE_FIXTURE_IDS.agent}/reply-log`,
    body: { action: "instructed", text: "Skip the EU numbers this week" },
  });
});

it("offers no Send to thread for a card whose thread is not in the app", async () => {
  const { ui, store } = setup([QUEUE_FIXTURE_IDS.agent]);
  store.setState((state) => ({
    cards: state.cards.map((card) => ({ ...card, thread_id: "t3:somewhere-else" })),
  }));
  await using screen = await render(ui);
  await expect.element(screen.getByRole("button", { name: "Done" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Send to thread" }).query()).toBeNull();
  expect(screen.getByRole("button", { name: "Open chat" }).query()).toBeNull();
  expect(screen.getByRole("button", { name: "Reply" }).query()).toBeNull();
});

/** The element Home's shortcut for `name` clicks, inside the one card on screen. */
function cardCommand(name: string) {
  return document.querySelector<HTMLElement>(`[data-atelier-card] [data-card-command="${name}"]`);
}

/** A menu opened from a shortcut takes focus, so arrow keys and Escape work in it. */
const focusInMenu = () => document.activeElement?.closest('[role="menu"]') != null;

it("does each shortcut's job when its command element is clicked from script", async () => {
  const { cards, ui } = setup([QUEUE_FIXTURE_IDS.ask]);
  using server = mockQueueServer(cards);
  const { requests } = server;
  await using screen = await render(ui);
  const title = "Sam: should we ask about pricing in the interview?";
  await expect.element(screen.getByRole("article", { name: title })).toBeVisible();
  expect(cardCommand("copy")).toBeNull();

  cardCommand("snooze")!.click();
  await expect.element(page.getByRole("menuitem", { name: "1 hour" })).toBeVisible();
  await expect.poll(focusInMenu).toBe(true);
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("menuitem", { name: "1 hour" })).not.toBeInTheDocument();

  cardCommand("dismiss")!.click();
  await expect.element(page.getByText("Why dismiss it?")).toBeVisible();
  await expect.element(page.getByRole("textbox", { name: "Dismiss note" })).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByText("Why dismiss it?")).not.toBeInTheDocument();

  // No agent can take this card, so its main action is the Work on this menu.
  cardCommand("work")!.click();
  await expect.element(page.getByRole("menuitem", { name: "Start a new thread…" })).toBeVisible();
  await expect.poll(focusInMenu).toBe(true);
  await userEvent.keyboard("{Escape}");
  await expect
    .element(page.getByRole("menuitem", { name: "Start a new thread…" }))
    .not.toBeInTheDocument();
  expect(requests).toEqual([]);

  cardCommand("done")!.click();
  await expect.element(screen.getByRole("article", { name: title })).not.toBeInTheDocument();
  await expect.poll(() => requests.length).toBe(1);
  expect(requests[0]).toMatchObject({ path: `/cards/${QUEUE_FIXTURE_IDS.ask}/resolve` });
});

it("makes Send to thread the main action when an agent can take the card", async () => {
  const { cards, calls, ui } = setup([QUEUE_FIXTURE_IDS.agent]);
  using _server = mockQueueServer(cards);
  await using screen = await render(ui);
  await expect.element(screen.getByRole("button", { name: "Send to thread" })).toBeVisible();
  expect(document.querySelectorAll('[data-card-command="work"]')).toHaveLength(1);

  cardCommand("work")!.click();
  await expect
    .element(screen.getByRole("textbox", { name: "Instruction for Refresh the Beacon report" }))
    .toBeVisible();
  // It only opens the confirmation: nothing reaches the thread without Confirm and send.
  expect(calls).toEqual([]);
  // While it is open, the main action falls back to Work on this.
  expect(cardCommand("work")?.textContent).toContain("Work on this");
});

it("copies a draft from its copy command", async () => {
  const { cards, ui } = setup([QUEUE_FIXTURE_IDS.draft]);
  using _server = mockQueueServer(cards);
  using clipboard = stubClipboardWrite();
  await using screen = await render(ui);
  await expect.element(screen.getByRole("button", { name: "Copy draft" })).toBeVisible();

  cardCommand("copy")!.click();
  await expect.element(screen.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(clipboard.writeText).toHaveBeenCalledWith(cards[0]!.draft);
  // A draft's main action is still Work on this; Copy draft has its own key.
  expect(cardCommand("work")?.textContent).toContain("Work on this");
});
