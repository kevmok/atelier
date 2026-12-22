// Home's keyboard: j and k move between cards, e s d c and Enter click the selected card's
// commands, ? lists them. Also moves focus to the next card when the selected one leaves.

import { T, useGT } from "gt-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Kbd, KbdGroup } from "../../components/ui/kbd";
import {
  firstCardInView,
  homeKeyAction,
  isEditableTarget,
  isShown,
  selectCard,
  shownCards,
} from "./homeKeys";

interface SelectedCard {
  readonly card: HTMLElement;
  /** The cards as they stood around it, to find the one that takes its place. */
  order: ReadonlyArray<HTMLElement>;
}

/**
 * Listens on the document, since with nothing focused keys go to the body, but acts only on keys
 * from the body or from inside Home's scroll box: the sidebar, menus and dialogs keep theirs.
 */
export function useHomeShortcuts(scrollRef: RefObject<HTMLElement | null>) {
  const [helpOpen, setHelpOpen] = useState(false);
  const selected = useRef<SelectedCard | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- document key and focus listeners while Home is mounted
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const box = scrollRef.current;
      if (box === null || event.defaultPrevented) return;
      const target = event.target instanceof Element ? event.target : null;
      const fromHome =
        target === null ||
        target === document.body ||
        target === document.documentElement ||
        box.contains(target);
      if (!fromHome || isEditableTarget(target)) return;
      const card = target?.closest<HTMLElement>("[data-atelier-card]") ?? null;
      const action = homeKeyAction(event, card !== null && card === target);
      if (action === null) return;
      switch (action.type) {
        case "move": {
          const cards = shownCards(box);
          const index = card === null ? -1 : cards.indexOf(card);
          const next =
            index === -1
              ? firstCardInView(cards, box)
              : (cards[index + action.step] ?? cards[index] ?? null);
          if (next === null) return;
          event.preventDefault();
          selectCard(next, box);
          return;
        }
        case "command": {
          const selector = `[data-card-command="${action.command}"]`;
          // A row's own card is folded beside it. Done needs no look at the card first.
          const control =
            card?.querySelector<HTMLElement>(selector) ??
            (action.command === "done"
              ? card?.closest("[data-home-card]")?.querySelector<HTMLElement>(selector)
              : null);
          if (!control) return;
          event.preventDefault();
          control.click();
          return;
        }
        case "help":
          event.preventDefault();
          setHelpOpen(true);
          return;
        case "release":
          if (card === null || !(document.activeElement instanceof HTMLElement)) return;
          event.preventDefault();
          document.activeElement.blur();
          return;
      }
    };
    const onFocusIn = (event: FocusEvent) => {
      const box = scrollRef.current;
      const target = event.target instanceof Element ? event.target : null;
      if (box === null || target === null) return;
      const card = target.closest<HTMLElement>("[data-atelier-card]");
      if (card !== null && box.contains(card)) selected.current = { card, order: shownCards(box) };
      // Focus elsewhere on Home ends the selection; a menu or dialog the card opened keeps it.
      else if (box.contains(target)) selected.current = null;
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, [scrollRef]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves DOM focus off a card this render removed
  useLayoutEffect(() => {
    const box = scrollRef.current;
    const current = selected.current;
    if (box === null || current === null) return;
    const active = document.activeElement;
    if (isShown(current.card)) {
      if (active !== null && current.card.contains(active)) current.order = shownCards(box);
      return;
    }
    // Only when its leaving dropped focus to the page; focus the user put elsewhere stays there.
    if (active !== null && active !== document.body) return;
    const at = current.order.indexOf(current.card);
    const after = current.order.slice(at + 1);
    const before = current.order.slice(0, Math.max(at, 0)).toReversed();
    const next = [...after, ...before].find(isShown);
    if (next) next.focus({ preventScroll: true });
    else selected.current = null;
  });

  return { helpOpen, setHelpOpen };
}

/** The quiet way in for the mouse, and the reminder that ? exists. */
export function ShortcutsHint({ onOpen }: { onOpen: () => void }) {
  return (
    <Button variant="ghost-muted" size="xs" onClick={onOpen}>
      <T>Shortcuts</T>
      <Kbd>?</Kbd>
    </Button>
  );
}

function ShortcutRow({ keys, children }: { keys: ReadonlyArray<string>; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 py-1.5">
      <dt className="text-sm text-foreground">{children}</dt>
      <dd>
        <KbdGroup>
          {keys.map((key) => (
            <Kbd key={key}>{key}</Kbd>
          ))}
        </KbdGroup>
      </dd>
    </div>
  );
}

export function ShortcutsDialog({
  guidance,
  open,
  onOpenChange,
}: {
  guidance?: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const gt = useGT();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>
            <T>Keyboard shortcuts</T>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <dl className="flex flex-col">
            <ShortcutRow keys={["j", "k"]}>
              <T>Next or previous card</T>
            </ShortcutRow>
            <ShortcutRow keys={["e"]}>
              <T>Done</T>
            </ShortcutRow>
            <ShortcutRow keys={["s"]}>
              <T>Snooze</T>
            </ShortcutRow>
            <ShortcutRow keys={["d"]}>
              <T>Dismiss</T>
            </ShortcutRow>
            <ShortcutRow keys={["c"]}>
              <T>Copy the draft</T>
            </ShortcutRow>
            <ShortcutRow keys={[gt({ context: "keyboard key" })`Enter`]}>
              <T>The card's main action</T>
            </ShortcutRow>
            <ShortcutRow keys={[gt({ context: "keyboard key" })`Esc`]}>
              <T>Leave the card</T>
            </ShortcutRow>
            <ShortcutRow keys={["?"]}>
              <T>Show shortcuts</T>
            </ShortcutRow>
          </dl>
          {guidance}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
