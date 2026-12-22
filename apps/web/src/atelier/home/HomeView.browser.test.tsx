// Home's layout (Ask box on the cards column, one-row Desk stand-in, no sideways scroll), the
// index marking the card at the top, and the keyboard. Layout needs the app's CSS.
import "~/index.css";
import { minuteTick } from "@t3tools/client-runtime/clock";
import { createFixtureSpaces, useFixtureSpacesWorld } from "../spaces/world";
import { emptySweep } from "./sweep.logic";

import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { useState, type ReactNode } from "react";
import { useStore } from "zustand";

import { render } from "../../../test/render";
import { ToastProvider } from "../../components/ui/toast";
import type { DeskState } from "../desk/desk";
import { FIXTURE_NOW_MS } from "../fixtures";
import { createMemoryTransport, fixtureQueueCards, fixtureQueueEnv } from "../queue/fixtures";
import { QueueCardView, QueueKindIcon } from "../queue/QueueCard";
import { useQueueCardActions } from "../queue/QueueCardList";
import { createQueueStore, visibleCards } from "../queue/store";
import { fixtureSpaces } from "../spaces/fixtures";
import type { Space } from "../spaces/model";
import { DeskAskBox } from "./AskBox";
import { CardSpacesProvider } from "./cardParts";
import type { HomeCardKind } from "./groups.logic";
import { cardAnchorId } from "./home.logic";
import { HomeView, type HomeCardItem } from "./HomeView";

const missingDesk: DeskState = {
  status: "missing",
  shell: null,
  ref: null,
  start: async () => null,
};
const askBox = (
  <DeskAskBox desk={missingDesk} canSend={() => true} onSend={async () => ({ ok: true })} />
);

/** A card that keeps the cards' contract: the marker, focusable, and a Done command. */
function TestCard({ id, draft, onDone }: { id: string; draft?: boolean; onDone?: () => void }) {
  return (
    <article
      data-atelier-card=""
      id={cardAnchorId(id)}
      tabIndex={-1}
      aria-label={`Card ${id}`}
      className="flex h-48 flex-col gap-2 rounded-2xl border border-border p-4"
    >
      <h3>{`Card ${id}`}</h3>
      <button type="button" data-card-command="done" onClick={onDone}>
        Done
      </button>
      {draft ? <textarea aria-label={`Draft ${id}`} defaultValue="" /> : null}
    </article>
  );
}

function testItem(
  id: string,
  card: ReactNode,
  extra: { kind?: HomeCardKind; space?: Space | null } = {},
): HomeCardItem {
  return {
    key: id,
    anchorId: cardAnchorId(id),
    title: `Card ${id}`,
    kind: extra.kind ?? "action",
    deadline: null,
    space: extra.space ?? null,
    icon: null,
    card,
  };
}

/** Home beside a sidebar-sized gap, the way Alex's window lays it out. */
function Frame({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <div className="flex h-dvh">
        <div aria-hidden className="w-62.5 shrink-0" />
        <div className="flex min-w-0 flex-1 flex-col">{children}</div>
      </div>
    </ToastProvider>
  );
}

function Home({ items, ask = askBox }: { items: ReadonlyArray<HomeCardItem>; ask?: ReactNode }) {
  return (
    <Frame>
      <HomeView
        items={items}
        loading={false}
        lastChecked={null}
        activeSpaces={[]}
        onOpenSpace={() => {}}
        onOpenAllSpaces={() => {}}
        askBox={ask}
      />
    </Frame>
  );
}

const cardIds = (count: number) => Array.from({ length: count }, (_, index) => `c${index + 1}`);
const scrollBox = () => document.querySelector<HTMLElement>("[data-home-scroll]")!;
const rectOf = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();

it("lines the Ask box up with the cards column and keeps the Desk stand-in to one row", async () => {
  for (const width of [1340, 900]) {
    await page.viewport(width, 900);
    await using screen = await render(
      <Home items={cardIds(3).map((id) => testItem(id, <TestCard id={id} />))} />,
    );
    await expect.element(screen.getByRole("button", { name: "Start Desk" })).toBeVisible();
    const cards = rectOf("section[aria-label='Needs you']");
    const box = rectOf("section[aria-label='Ask Desk']");
    expect(Math.abs(box.left - cards.left), `left at ${width}`).toBeLessThanOrEqual(1);
    expect(Math.abs(box.right - cards.right), `right at ${width}`).toBeLessThanOrEqual(1);
    // One row: the line and the pill share a center line, and the box is a single row tall.
    const line = rectOf("section[aria-label='Ask Desk'] p");
    const pill = screen
      .getByRole("button", { name: "Start Desk" })
      .element()
      .getBoundingClientRect();
    expect(Math.abs(line.top + line.height / 2 - (pill.top + pill.height / 2))).toBeLessThan(2);
    expect(box.height).toBeLessThanOrEqual(56);
  }
});

it("never scrolls sideways, with every filter chip showing", async () => {
  const spaces = fixtureSpaces(FIXTURE_NOW_MS);
  const kinds: ReadonlyArray<HomeCardKind> = [
    "thread",
    "unsent_draft",
    "action",
    "ask",
    "meeting_followup",
  ];
  const items = cardIds(16).map((id, index) =>
    testItem(id, <TestCard id={id} />, {
      kind: kinds[index % kinds.length]!,
      space: spaces[index % (spaces.length + 1)] ?? null,
    }),
  );
  for (const width of [900, 1340]) {
    await page.viewport(width, 900);
    await using screen = await render(<Home items={items} />);
    const chips = screen.getByRole("group", { name: "Filter cards" });
    await expect.element(chips.getByRole("button", { name: /Follow-ups/ })).toBeVisible();
    const box = scrollBox();
    expect(box.scrollWidth, `Home at ${width}`).toBeLessThanOrEqual(box.clientWidth);
    const row = chips.element();
    expect(row.scrollWidth, `chips at ${width}`).toBeLessThanOrEqual(row.clientWidth);
    for (const chip of row.querySelectorAll("button")) {
      expect(chip.getBoundingClientRect().right).toBeLessThanOrEqual(
        row.getBoundingClientRect().right + 0.5,
      );
    }
  }
});

it("marks the card at the top of the view in the index as the cards scroll", async () => {
  await page.viewport(1340, 900);
  await using screen = await render(
    <Home items={cardIds(12).map((id) => testItem(id, <TestCard id={id} />))} />,
  );
  const index = screen.getByRole("navigation", { name: "Ready for you" });
  const row = (id: string) => index.getByRole("button", { name: `Card ${id}` });
  await expect.element(row("c1")).toHaveAttribute("aria-current", "true");

  // The card's top just under the view's top: the one before has scrolled out of the band.
  const scrollTo = (id: string) => {
    const box = scrollBox();
    const card = document.getElementById(cardAnchorId(id))!;
    box.scrollTop += card.getBoundingClientRect().top - box.getBoundingClientRect().top - 24;
  };
  scrollTo("c5");
  await expect.element(row("c5")).toHaveAttribute("aria-current", "true");
  expect(row("c1").element().getAttribute("aria-current")).toBe(null);
  // Past the index's eight rows, the rest open so the marked row stays in the list.
  scrollTo("c9");
  await expect.element(row("c9")).toHaveAttribute("aria-current", "true");
  scrollTo("c2");
  await expect.element(row("c2")).toHaveAttribute("aria-current", "true");
});

function KeyboardHome({ onDone }: { onDone: (id: string) => void }) {
  const [ids, setIds] = useState(cardIds(4));
  const items = ids.map((id) =>
    testItem(
      id,
      <TestCard
        id={id}
        draft={id === "c3"}
        onDone={() => {
          onDone(id);
          setIds((current) => current.filter((other) => other !== id));
        }}
      />,
    ),
  );
  return <Home items={items} ask={<textarea aria-label="Ask Desk anything" />} />;
}

const focusedId = () => document.activeElement?.id ?? null;

function EveningHome({ partial = false, target }: { partial?: boolean; target?: string }) {
  const at = "2026-12-16T00:00:00Z";
  const [spaces] = useState(() => createFixtureSpaces(Date.parse(at)));
  const world = useFixtureSpacesWorld(spaces);
  const sample = fixtureQueueCards(Date.parse(at))[0]!;
  const items = ["first", "second", "later"].map((id) => {
    const deadline = id === "later" ? null : "2026-12-16";
    return {
      ...testItem(id, <TestCard id={id} draft />),
      deadline,
      queue: {
        ...sample,
        id,
        deadline,
        asked_twice: false,
        urgency: "normal" as const,
        kind: "action" as const,
      },
    };
  });
  return (
    <Frame>
      <HomeView
        world={world}
        items={items}
        loading={false}
        lastChecked={at}
        target={target}
        connection="online"
        activeSpaces={[]}
        onOpenSpace={() => {}}
        onOpenAllSpaces={() => {}}
        askBox={askBox}
        sweep={{
          unavailable: false,
          brief: {
            ...emptySweep,
            at,
            unavailable: partial ? ["Slack"] : [],
            outcomes: [{ title: "Finish the report", cards: ["first", "second", "later"] }],
          },
          publish: () => {},
        }}
      />
    </Frame>
  );
}

it("says today is done with work due tomorrow, and preserves drafts across folds and direct links", async () => {
  using _clock = vi.spyOn(minuteTick, "getSnapshot").mockReturnValue("2026-12-16T00:05");
  await page.viewport(1070, 900);
  await using screen = await render(<EveningHome />);
  await expect.element(screen.getByText("You’re caught up for today.")).toBeVisible();
  await expect.element(screen.getByText("2 due tomorrow")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: /^All cards/ }));
  const more = screen.getByRole("button", { name: /Finish the report/ });
  await expect.element(more).toHaveAttribute("aria-expanded", "false");
  const first = screen.getByRole("article", { name: "Card first" });
  expect(first.element().getBoundingClientRect().top).toBeLessThan(425);
  await userEvent.click(more);
  const draft = screen.getByRole("textbox", { name: "Draft second" });
  await userEvent.fill(draft, "keep me");
  await userEvent.click(more);
  await screen.rerender(<EveningHome target="second" />);
  await expect.element(draft).toHaveValue("keep me");
  await expect.element(more).toHaveAttribute("aria-expanded", "true");
  await page.viewport(640, 900);
  await vi.waitFor(() =>
    expect(scrollBox().scrollWidth).toBeLessThanOrEqual(scrollBox().clientWidth),
  );
  await screen.rerender(<EveningHome partial />);
  await expect.element(screen.getByText("Could not check Slack.")).toBeVisible();
  await expect.element(screen.getByText("You’re caught up for today.")).not.toBeInTheDocument();
});

it("moves between cards with j and k, and e marks the selected card done", async () => {
  await page.viewport(1340, 900);
  const onDone = vi.fn();
  await using screen = await render(<KeyboardHome onDone={onDone} />);
  await expect.element(screen.getByRole("article", { name: "Card c1" })).toBeVisible();

  await userEvent.keyboard("j");
  expect(focusedId()).toBe(cardAnchorId("c1"));
  await userEvent.keyboard("j");
  expect(focusedId()).toBe(cardAnchorId("c2"));
  await userEvent.keyboard("k");
  expect(focusedId()).toBe(cardAnchorId("c1"));
  await userEvent.keyboard("jj");
  expect(focusedId()).toBe(cardAnchorId("c3"));
  await userEvent.keyboard("k");

  // Done on c2: the card leaves and the next key acts on the card that took its place.
  await userEvent.keyboard("e");
  expect(onDone).toHaveBeenCalledWith("c2");
  await vi.waitFor(() => expect(focusedId()).toBe(cardAnchorId("c3")));
  await userEvent.keyboard("j");
  expect(focusedId()).toBe(cardAnchorId("c4"));

  // Typing in a draft or the Ask box stays typing.
  const draft = screen.getByRole("textbox", { name: "Draft c3" });
  await userEvent.click(draft);
  await userEvent.keyboard("jke");
  await expect.element(draft).toHaveValue("jke");
  const ask = screen.getByRole("textbox", { name: "Ask Desk anything" });
  await userEvent.click(ask);
  await userEvent.keyboard("je");
  await expect.element(ask).toHaveValue("je");
  expect(onDone).toHaveBeenCalledTimes(1);

  // Escape lets go of the card; ? lists the shortcuts.
  await userEvent.click(screen.getByRole("article", { name: "Card c1" }));
  await userEvent.keyboard("{Escape}");
  expect(document.activeElement).toBe(document.body);
  await userEvent.keyboard("?");
  await expect.element(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
});

function RealCardsHome() {
  const [queue] = useState(() => {
    const cards = fixtureQueueCards(FIXTURE_NOW_MS);
    return { store: createQueueStore(cards), transport: createMemoryTransport(cards) };
  });
  const cards = visibleCards(
    useStore(queue.store, (state) => state.cards),
    useStore(queue.store, (state) => state.hidden),
  );
  const { env, sendToThread } = fixtureQueueEnv(new Map());
  const actions = useQueueCardActions(queue.store, queue.transport, sendToThread);
  return (
    <CardSpacesProvider spaces={[]}>
      <Home
        items={cards.map((card) => ({
          key: card.id,
          anchorId: cardAnchorId(card.id),
          title: card.title,
          kind: card.kind,
          deadline: card.deadline,
          space: null,
          icon: <QueueKindIcon kind={card.kind} />,
          card: (
            <QueueCardView
              card={card}
              env={env}
              actions={actions}
              anchorId={cardAnchorId(card.id)}
            />
          ),
        }))}
      />
    </CardSpacesProvider>
  );
}

it("works the real queue cards from the keyboard", async () => {
  await page.viewport(1340, 900);
  await using _screen = await render(<RealCardsHome />);
  await vi.waitFor(() => expect(document.querySelectorAll("[data-atelier-card]").length).toBe(5));
  await userEvent.keyboard("j");
  const cards = [...document.querySelectorAll<HTMLElement>("[data-atelier-card]")];
  expect(document.activeElement).toBe(cards[0]);

  await userEvent.keyboard("e");
  await vi.waitFor(() => expect(cards[0]!.isConnected).toBe(false));
  await vi.waitFor(() => expect(document.activeElement).toBe(cards[1]));

  // A snooze picked from the menu s opens also moves the selection on.
  await userEvent.keyboard("s");
  await userEvent.click(page.getByRole("menuitem", { name: "1 hour" }));
  await vi.waitFor(() => expect(cards[1]!.isConnected).toBe(false));
  await vi.waitFor(() => expect(document.activeElement).toBe(cards[2]));

  // Enter on the card is its primary action: here, the Work on this menu.
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("menu")).toBeVisible();
});
