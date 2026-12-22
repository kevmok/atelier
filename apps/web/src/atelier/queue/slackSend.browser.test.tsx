// Send on a draft: says where it goes, waits for Undo, and closes the card only once it is sent.
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { useStore } from "zustand";

import { fakeTimers, render } from "../../../test/render";
import { ToastProvider, toastManager } from "../../components/ui/toast";
import { FIXTURE_NOW_MS } from "../fixtures";
import {
  createMemoryTransport,
  draftEditsScope,
  fixtureQueueCards,
  fixtureQueueEnv,
  QUEUE_FIXTURE_IDS,
  type QueueFixtureCall,
} from "./fixtures";
import type { QueueCard } from "./model";
import { QueueCardList, SEND_DELAY_MS, useQueueCardActions } from "./QueueCardList";
import { defaultSpot, draftTarget, type SlackApp, type SlackPlace, type SlackSent } from "./slack";
import { createQueueStore, visibleCards, type QueueStore } from "./store";

const CHANNEL = "https://example.slack.com/archives/C0TEST0001/p1700000000123456";
const DM = "https://example.slack.com/archives/D0TEST0001/p1700000000123456";

function Cards({
  store,
  slack,
  onCall,
  cards: all,
}: {
  store: QueueStore;
  slack: SlackApp;
  onCall: (call: QueueFixtureCall) => void;
  cards: ReadonlyArray<QueueCard>;
}) {
  const { env, sendToThread } = fixtureQueueEnv(new Map());
  const actions = useQueueCardActions(
    store,
    createMemoryTransport(all, onCall),
    sendToThread,
    slack,
  );
  const cards = visibleCards(
    useStore(store, (state) => state.cards),
    useStore(store, (state) => state.hidden),
  );
  return (
    <ToastProvider>
      <QueueCardList cards={cards} env={{ ...env, slack }} actions={actions} />
    </ToastProvider>
  );
}

function setup(
  url: string,
  place: SlackPlace,
  { result, change = {} }: { result?: SlackSent; change?: Partial<QueueCard> } = {},
) {
  const cards = fixtureQueueCards(FIXTURE_NOW_MS)
    .filter(({ id }) => id === QUEUE_FIXTURE_IDS.draft)
    .map((card) => ({ ...card, source_links: [url], ...change }));
  const permalink = `${url}9`;
  const send = vi.fn<SlackApp["send"]>(async () => result ?? { ok: true, permalink });
  const slack: SlackApp = { open: async () => true, where: async () => place, send };
  const calls: QueueFixtureCall[] = [];
  const store = createQueueStore(cards);
  return {
    send,
    calls,
    store,
    draft: cards[0]!.draft!,
    permalink,
    ui: <Cards store={store} slack={slack} cards={cards} onCall={(call) => calls.push(call)} />,
    [Symbol.dispose]() {
      toastManager.close();
      draftEditsScope()[Symbol.dispose]();
    },
  };
}

const launch: SlackPlace = { type: "channel", name: "#launch" };

it("replies in the thread once the time to undo is over, then closes the card and logs it", async () => {
  using parts = setup(CHANNEL, launch);
  const { send, calls, store, draft, permalink, ui } = parts;
  await using screen = await render(ui);
  const button = screen.getByRole("button", { name: "Reply in #launch" });
  await expect.element(button).toBeVisible();
  using _timers = fakeTimers();
  await userEvent.click(button);
  await expect.element(screen.getByText("Sending to #launch")).toBeVisible();
  await expect.element(button).not.toBeInTheDocument();
  // Half, not the last millisecond: each retry above also moves the fake clock.
  vi.advanceTimersByTime(SEND_DELAY_MS / 2);
  expect(send).not.toHaveBeenCalled();
  expect(store.getState().cards).toHaveLength(1);

  vi.advanceTimersByTime(SEND_DELAY_MS);
  await expect.element(screen.getByText("Sent to #launch")).toBeVisible();
  expect(send).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ url: CHANNEL, text: draft, spot: "thread" }),
  );
  await expect.poll(() => store.getState().cards.length).toBe(0);
  expect(calls).toEqual([
    {
      type: "log",
      id: QUEUE_FIXTURE_IDS.draft,
      entry: { action: "sent", text: draft, meta: { via: "slack", spot: "thread", permalink } },
    },
    { type: "resolve", id: QUEUE_FIXTURE_IDS.draft },
  ]);
});

it("sends nothing after Undo, and the edited draft is still there", async () => {
  using parts = setup(DM, { type: "dm", name: "Maya Lee" });
  const { send, ui } = parts;
  await using screen = await render(ui);
  const button = screen.getByRole("button", { name: "Send to Maya Lee" });
  await expect.element(button).toBeVisible();
  await userEvent.fill(screen.getByRole("textbox", { name: /^Draft reply for/ }), "Sam runs it.");
  using _timers = fakeTimers();
  await userEvent.click(button);
  await userEvent.click(screen.getByRole("button", { name: "Undo", exact: true }));
  vi.advanceTimersByTime(SEND_DELAY_MS * 2);
  expect(send).not.toHaveBeenCalled();
  await expect
    .element(screen.getByRole("textbox", { name: /^Draft reply for/ }))
    .toHaveValue("Sam runs it.");
});

it("keeps the card when Slack refuses, and warns when it may have gone out", async () => {
  for (const [unsure, title] of [
    [false, "Not sent"],
    [true, "Check Slack before you send it again"],
  ] as const) {
    using parts = setup(CHANNEL, launch, { result: { ok: false, error: "no", unsure } });
    const { store, calls, ui } = parts;
    await using screen = await render(ui);
    const button = screen.getByRole("button", { name: "Reply in #launch" });
    await expect.element(button).toBeVisible();
    using _timers = fakeTimers();
    await userEvent.click(button);
    vi.advanceTimersByTime(SEND_DELAY_MS);
    await expect.element(screen.getByText(title)).toBeVisible();
    await expect.element(button).toBeVisible();
    expect(store.getState().cards).toHaveLength(1);
    expect(calls).toEqual([]);
  }
});

it("can start a new message instead, and the button says so", async () => {
  using parts = setup(CHANNEL, launch);
  await using screen = await render(parts.ui);
  await userEvent.click(screen.getByRole("button", { name: "Where to send it" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Send as a new message" }));
  await expect.element(screen.getByRole("button", { name: "Send to #launch" })).toBeVisible();
});

it("offers no Send for a draft that only cites Slack", async () => {
  using parts = setup(CHANNEL, launch, { change: { kind: "action", action_kind: "update" } });
  await using screen = await render(parts.ui);
  await expect.element(screen.getByRole("button", { name: "Copy draft" })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Reply in #launch" }))
    .not.toBeInTheDocument();
});

it("sends where the card says, even when its sources are elsewhere", async () => {
  const conversation = "https://example.slack.com/archives/D0TEST0002";
  using parts = setup(
    CHANNEL,
    { type: "dm", name: "Sam Ortiz" },
    {
      change: {
        kind: "meeting_followup",
        action_kind: "follow_up",
        send_to: conversation,
        source_links: ["https://notes.example.com/launch-review"],
      },
    },
  );
  const { send, ui } = parts;
  await using screen = await render(ui);
  const button = screen.getByRole("button", { name: "Send to Sam Ortiz" });
  await expect.element(button).toBeVisible();
  // There is no message to answer, so there is nothing to choose.
  await expect
    .element(screen.getByRole("button", { name: "Where to send it" }))
    .not.toBeInTheDocument();
  using _timers = fakeTimers();
  await userEvent.click(button);
  vi.advanceTimersByTime(SEND_DELAY_MS);
  await expect.element(screen.getByText("Sent to Sam Ortiz")).toBeVisible();
  expect(send).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ url: conversation, spot: "message" }),
  );
});

it("never picks between two Slack sources", () => {
  const card = { kind: "unsent_draft", action_kind: "reply", send_to: null } as const;
  expect(draftTarget({ ...card, source_links: [CHANNEL, "DEMO-42"] })).toBe(CHANNEL);
  expect(draftTarget({ ...card, source_links: [CHANNEL, DM] })).toBeNull();
  expect(draftTarget({ ...card, send_to: DM, source_links: [CHANNEL, DM] })).toBe(DM);
});

it("answers a channel in its thread and a person with a new message", () => {
  expect(defaultSpot(launch, CHANNEL)).toBe("thread");
  expect(defaultSpot({ type: "dm", name: null }, DM)).toBe("message");
  expect(defaultSpot({ type: "group", name: null }, CHANNEL)).toBe("message");
  expect(defaultSpot({ type: "dm", name: null }, `${DM}?thread_ts=1700000000.000001`)).toBe(
    "thread",
  );
});
