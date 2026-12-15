// Home's single-key shortcuts. Focus is the selection: a card is selected when it (or something in
// it) has focus, and a command key clicks that card's `[data-card-command]` element, so a key does
// exactly what the mouse does. Kept out of T3's keybinding table so rebases stay clean.

import type { CardCommand } from "./cardParts";

export type HomeKeyAction =
  | { readonly type: "move"; readonly step: 1 | -1 }
  | { readonly type: "command"; readonly command: CardCommand }
  | { readonly type: "help" }
  | { readonly type: "release" };

const COMMAND_KEYS: Readonly<Record<string, CardCommand>> = {
  e: "done",
  s: "snooze",
  d: "dismiss",
  c: "copy",
};

type KeyLike = Pick<
  KeyboardEvent,
  "key" | "metaKey" | "ctrlKey" | "altKey" | "repeat" | "isComposing" | "keyCode"
>;

/**
 * What a key does on Home, or null to leave it alone. `onCard` is true when the card article itself
 * has focus: only then is Enter the card's primary action (on a button inside, Enter is the
 * button's). Held keys repeat j and k, never a command.
 */
export function homeKeyAction(event: KeyLike, onCard: boolean): HomeKeyAction | null {
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  // An IME confirming a word sends keydowns too (keyCode 229 in Chromium).
  if (event.isComposing || event.keyCode === 229) return null;
  if (event.key === "j") return { type: "move", step: 1 };
  if (event.key === "k") return { type: "move", step: -1 };
  if (event.repeat) return null;
  const command = COMMAND_KEYS[event.key];
  if (command) return { type: "command", command };
  if (event.key === "Enter") return onCard ? { type: "command", command: "work" } : null;
  if (event.key === "?") return { type: "help" };
  if (event.key === "Escape") return { type: "release" };
  return null;
}

const EDITABLE = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";
const POPUP = "[role='menu'], [role='dialog'], [role='alertdialog'], [role='listbox']";

export function isInPopup(target: Element): boolean {
  return target.closest(POPUP) !== null;
}

/** Typing goes to fields, and menus and dialogs keep their own keys. */
export function isEditableTarget(target: Element | null): boolean {
  if (target === null) return false;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return target.closest(EDITABLE) !== null || isInPopup(target);
}

/** Home's cards in DOM order, leaving out any a filter hides. */
export function shownCards(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>("[data-atelier-card]")].filter(isShown);
}

export function isShown(element: Element): boolean {
  return element.isConnected && element.getClientRects().length > 0;
}

/** How far below the scroll box's top a card must reach to count as in view, not scrolled past. */
export const TOP_INSET_PX = 48;

/** The card at the top of the view: the first whose bottom is still below the top inset. */
export function firstCardInView(all: ReadonlyArray<HTMLElement>, box: HTMLElement) {
  // A card folding away after done is still on screen for a moment; never start from it.
  const cards = all.filter((card) => card.closest("[data-leaving]") === null);
  const top = box.getBoundingClientRect().top + TOP_INSET_PX;
  return cards.find((card) => card.getBoundingClientRect().bottom > top) ?? cards.at(-1) ?? null;
}

/**
 * Selects a card: focus without the browser's own scroll, then bring it into view at once, since
 * keyboard moves don't animate. A card taller than the view lines up its top, where its actions are.
 */
export function selectCard(card: HTMLElement, box: HTMLElement) {
  card.focus({ preventScroll: true });
  const style = getComputedStyle(box);
  const room =
    box.clientHeight -
    (Number.parseFloat(style.scrollPaddingTop) || 0) -
    (Number.parseFloat(style.scrollPaddingBottom) || 0);
  card.scrollIntoView({
    block: card.getBoundingClientRect().height > room ? "start" : "nearest",
    behavior: "instant",
  });
}
