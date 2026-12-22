// The user's edit of a draft: saved while they type, kept when an agent writes a newer one, and
// undone on request.
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { useStore } from "zustand";

import { render } from "../../../test/render";
import { ToastProvider, toastManager } from "../../components/ui/toast";
import { FIXTURE_NOW_MS } from "../fixtures";
import type { QueueTransport } from "./api";
import { flushDraftEdits } from "./draftEdits";
import {
  createMemoryTransport,
  draftEditsScope,
  fixtureQueueCards,
  fixtureQueueEnv,
  QUEUE_FIXTURE_IDS,
  type QueueFixtureCall,
} from "./fixtures";
import { QueueCardList, useQueueCardActions } from "./QueueCardList";
import { applyCard, createQueueStore, type QueueStore } from "./store";

const card = fixtureQueueCards(FIXTURE_NOW_MS).find(({ id }) => id === QUEUE_FIXTURE_IDS.draft)!;
const mine = "Sam runs it. Agenda by Friday.";

function Cards({ store, transport }: { store: QueueStore; transport: QueueTransport }) {
  const { env, sendToThread } = fixtureQueueEnv(new Map());
  const actions = useQueueCardActions(store, transport, sendToThread);
  const cards = useStore(store, (state) => state.cards);
  return (
    <ToastProvider>
      <QueueCardList cards={cards} env={env} actions={actions} />
    </ToastProvider>
  );
}

function setup(change: (transport: QueueTransport) => Partial<QueueTransport> = () => ({})) {
  const calls: QueueFixtureCall[] = [];
  const memory = createMemoryTransport([card], (call) => calls.push(call));
  const transport = { ...memory, ...change(memory) };
  const store = createQueueStore([card]);
  const saves = () => calls.flatMap((call) => (call.type === "draft" ? [call.text] : []));
  return {
    store,
    saves,
    ui: <Cards store={store} transport={transport} />,
    [Symbol.dispose]() {
      toastManager.close();
      draftEditsScope()[Symbol.dispose]();
    },
  };
}

const box = { name: /^Draft reply for/ };

it("saves once typing stops, and is still there after leaving Home", async () => {
  using parts = setup();
  const { saves, store, ui } = parts;
  {
    await using screen = await render(ui);
    await userEvent.fill(screen.getByRole("textbox", box), "Sam runs");
    await userEvent.fill(screen.getByRole("textbox", box), mine);
    await expect.element(screen.getByText("· edited and saved")).toBeVisible();
    expect(saves()).toEqual([mine]);
    expect(store.getState().cards[0]?.user_draft_base).toBe(card.draft);
  }
  await using screen = await render(ui);
  await expect.element(screen.getByRole("textbox", box)).toHaveValue(mine);

  await userEvent.click(screen.getByRole("button", { name: "Undo my changes" }));
  await expect.element(screen.getByRole("textbox", box)).toHaveValue(card.draft!);
  await expect.poll(saves).toEqual([mine, null]);
  await userEvent.click(screen.getByRole("button", { name: "Undo", exact: true }));
  await expect.element(screen.getByRole("textbox", box)).toHaveValue(mine);
  await expect.poll(saves).toEqual([mine, null, mine]);
});

it("keeps the user's words when an agent writes a newer draft, and lets them choose", async () => {
  using parts = setup();
  const { store, saves, ui } = parts;
  await using screen = await render(ui);
  await userEvent.fill(screen.getByRole("textbox", box), mine);
  await expect.element(screen.getByText("· edited and saved")).toBeVisible();

  const newer = "Hi Maya, Priya runs the workshop now.";
  applyCard(store, { ...store.getState().cards[0]!, draft: newer });
  await expect.element(screen.getByText("There is a newer draft.")).toBeVisible();
  await expect.element(screen.getByRole("textbox", box)).toHaveValue(mine);
  await userEvent.click(screen.getByRole("button", { name: "Keep mine" }));
  await expect.element(screen.getByText("There is a newer draft.")).not.toBeInTheDocument();
  await expect.poll(saves).toEqual([mine, mine]);

  applyCard(store, { ...store.getState().cards[0]!, draft: newer, user_draft_base: card.draft });
  await userEvent.click(screen.getByRole("button", { name: "Use the new one" }));
  await expect.element(screen.getByRole("textbox", box)).toHaveValue(newer);
});

it("does not bring the agent's draft back while the box is empty", async () => {
  using parts = setup();
  const { saves, ui } = parts;
  await using screen = await render(ui);
  await userEvent.fill(screen.getByRole("textbox", box), "");
  flushDraftEdits();
  await expect.element(screen.getByRole("textbox", box)).toHaveValue("");
  expect(saves()).toEqual([]);
});

it("says when an edit is not saved, and tries again", async () => {
  const saveDraft = vi.fn<QueueTransport["saveDraft"]>();
  using parts = setup((memory) => {
    saveDraft.mockRejectedValueOnce(new Error("offline")).mockImplementation(memory.saveDraft);
    return { saveDraft };
  });
  const { ui } = parts;
  await using screen = await render(ui);
  await userEvent.fill(screen.getByRole("textbox", box), mine);
  await expect.element(screen.getByText("· edited, not saved")).toBeVisible();
  await expect.element(screen.getByRole("textbox", box)).toHaveValue(mine);
  // The retry waits five seconds; a closing window does not.
  flushDraftEdits();
  await expect.element(screen.getByText("· edited and saved")).toBeVisible();
  expect(saveDraft).toHaveBeenCalledTimes(2);
});
