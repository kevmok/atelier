// Layout checks need the app's CSS, which the behavior tests in QueueCard.browser.test.tsx skip.
import "~/index.css";

import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { useStore } from "zustand";

import { fakeTimers, render } from "../../../test/render";
import { ToastProvider } from "../../components/ui/toast";
import { FIXTURE_NOW_MS } from "../fixtures";
import { queueApi } from "./api";
import { draftEditsScope, fixtureQueueCards, fixtureQueueEnv, QUEUE_FIXTURE_IDS } from "./fixtures";
import { QueueCardList, useQueueCardActions } from "./QueueCardList";
import { createQueueStore, visibleCards, type QueueStore } from "./store";

function Harness({ store }: { store: QueueStore }) {
  const { env, sendToThread } = fixtureQueueEnv(new Map());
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

it("keeps a card inside its column when the title is longer than the column", async () => {
  const cards = fixtureQueueCards(FIXTURE_NOW_MS)
    .filter((card) => card.id === QUEUE_FIXTURE_IDS.ask)
    .map((card) => ({
      ...card,
      title:
        "Share the dashboard findings with design and add the open questions to the launch checklist",
    }));
  await using screen = await render(
    <div style={{ width: 420 }}>
      <Harness store={createQueueStore(cards)} />
    </div>,
  );
  await expect.element(screen.getByRole("button", { name: "Done" })).toBeVisible();
  const card = document.querySelector("article")!;
  expect(card.getBoundingClientRect().width).toBeLessThanOrEqual(420);
});

const LONG_DRAFT = [
  "Hi Maya, Sam runs the workshop on the 17th and I'll be in the room for questions.",
  "I'll send the agenda by Friday, with the three exercises and who leads each one.",
  "If the partners want a recorded walkthrough first, Jules can do one on Tuesday.",
  "Let me know if the room booking moved; the calendar still shows the old one.",
].join(" ");

function renderDraft(draft: string) {
  const cards = fixtureQueueCards(FIXTURE_NOW_MS)
    .filter((card) => card.id === QUEUE_FIXTURE_IDS.draft)
    .map((card) => ({ ...card, draft }));
  return render(
    <div style={{ width: 420 }}>
      <Harness store={createQueueStore(cards)} />
    </div>,
  );
}

it("shows three lines of a long draft with More, and the whole draft on More or a click in it", async () => {
  using _edits = draftEditsScope();
  await using screen = await renderDraft(LONG_DRAFT);
  const box = screen.getByRole("textbox", { name: /Draft reply for/ });
  const more = screen.getByRole("button", { name: "More" });
  await expect.element(more).toBeVisible();
  const field = box.element() as HTMLTextAreaElement;
  const lineHeight = Number.parseFloat(getComputedStyle(field).lineHeight);
  const threeLines = Math.ceil(lineHeight * 3);
  expect(field.clientHeight).toBeLessThanOrEqual(threeLines);
  expect(field.scrollHeight).toBeGreaterThan(threeLines);

  await userEvent.click(more);
  await expect.element(screen.getByRole("button", { name: "Less" })).toBeVisible();
  expect(field.clientHeight).toBeGreaterThanOrEqual(field.scrollHeight);
  expect(field.clientHeight).toBeGreaterThan(threeLines);

  await userEvent.click(screen.getByRole("button", { name: "Less" }));
  await expect.element(screen.getByRole("button", { name: "More" })).toHaveFocus();
  expect(field.clientHeight).toBeLessThanOrEqual(threeLines);

  // Editing opens it, so typing never happens inside three lines.
  await userEvent.click(box);
  await expect.element(screen.getByRole("button", { name: "Less" })).toBeVisible();
  expect(field.clientHeight).toBeGreaterThan(threeLines);
  await userEvent.keyboard(" Thanks!");
  await expect.element(screen.getByText("· edited")).toBeVisible();
});

it("shows a short draft whole, with no More", async () => {
  await using screen = await renderDraft("Sam runs it. Agenda by Friday.");
  await expect.element(screen.getByRole("textbox", { name: /Draft reply for/ })).toBeVisible();
  expect(screen.getByRole("button", { name: "More" }).query()).toBeNull();
});

it("keeps the header icons while their menu is open and the pointer is on the menu", async () => {
  const cards = fixtureQueueCards(FIXTURE_NOW_MS).filter(
    (card) => card.id === QUEUE_FIXTURE_IDS.ask,
  );
  await using screen = await render(
    <div style={{ width: 420 }}>
      <Harness store={createQueueStore(cards)} />
    </div>,
  );
  const snooze = screen.getByRole("button", { name: "Snooze" });
  await expect.element(snooze).toBeInTheDocument();
  const actions = (snooze.element() as HTMLElement).parentElement!;
  const opacity = () => getComputedStyle(actions).opacity;
  expect(opacity()).toBe("0");

  const card = document.querySelector("[data-atelier-card]")!;
  await userEvent.click(snooze);
  const item = page.getByRole("menuitem", { name: "1 hour" });
  await userEvent.hover(item);
  expect(card.matches(":hover, :focus-within")).toBe(false);
  await expect.poll(opacity).toBe("1");
  await userEvent.keyboard("{Escape}");
  await expect.element(item).not.toBeInTheDocument();

  // The same for Dismiss's popover.
  await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  await userEvent.hover(page.getByText("Why dismiss it?"));
  expect(card.matches(":hover, :focus-within")).toBe(false);
  await expect.poll(opacity).toBe("1");
});

it("ends a queue card's crumb with its age", async () => {
  using _timers = fakeTimers({ now: FIXTURE_NOW_MS });
  const cards = fixtureQueueCards(FIXTURE_NOW_MS).filter(
    (card) => card.id === QUEUE_FIXTURE_IDS.ask,
  );
  await using screen = await render(
    <div style={{ width: 420 }}>
      <Harness store={createQueueStore(cards)} />
    </div>,
  );
  await expect.element(screen.getByText("Decision")).toBeVisible();
  const crumb = screen.getByText("Decision").element().closest("p")!;
  expect(crumb.textContent).toMatch(/^Decision·Sam·.*·5h$/);
  expect(document.querySelector("[data-atelier-card] header")!.textContent).not.toContain("5h");
});
