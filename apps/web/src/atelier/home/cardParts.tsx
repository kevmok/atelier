// Pieces every decision card shares, live or queued: the Space glyph, the header's snooze and done
// icons, the Reply pill and the reply field it opens. Built on atelier/ui/primitives.

import { T, useGT } from "gt-react";
import { ArrowUpIcon, BellIcon, CheckIcon, CornerUpLeftIcon } from "lucide-react";
import {
  createContext,
  use,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { flushSync } from "react-dom";

import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { Spinner } from "../../components/ui/spinner";
import { cn } from "~/lib/utils";
import type { Space } from "../spaces/model";
import { snoozeTargets, workdayStartLabel } from "../queue/time.logic";
import { Glyph, IconAction, PillButton } from "../ui";

/**
 * Classes for a card's outer element: Home's index scrolls to it, focuses it (tabIndex -1) and
 * rings it for a moment so the eye lands on it. Selected from the keyboard (focus-visible), it
 * keeps a ring drawn inside its edge, where no scrolling parent can clip it.
 */
export const CARD_ANCHOR_CLASS =
  "scroll-mt-6 rounded-2xl outline-none transition-shadow duration-500 ease-out data-highlight:ring-2 data-highlight:ring-ring/60 data-highlight:duration-150 focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring";

/**
 * What Home's shortcuts can ask of a card. The element that does it carries
 * `data-card-command`, and clicking it does exactly what a mouse click does.
 */
export type CardCommand = "done" | "snooze" | "dismiss" | "work" | "copy";

export function cardCommand(command: CardCommand) {
  return { "data-card-command": command };
}

const CardSpacesContext = createContext<ReadonlyArray<Space> | null>(null);

/**
 * The Spaces cards look themselves up in, for their emoji and the crumb's Project name. A page
 * that has its Spaces wraps its cards in this; without it a card shows its kind icon instead.
 */
export function CardSpacesProvider({
  spaces,
  children,
}: {
  spaces: ReadonlyArray<Space>;
  children: ReactNode;
}) {
  return <CardSpacesContext value={spaces}>{children}</CardSpacesContext>;
}

const NO_SPACES: ReadonlyArray<Space> = [];

export function useCardSpaces(): ReadonlyArray<Space> {
  return use(CardSpacesContext) ?? NO_SPACES;
}

/** The card's identity: its Space's emoji, else the kind icon it passes. */
export function CardGlyph({ space, icon }: { space: Space | null; icon: ReactNode }) {
  return space?.emoji ? (
    <Glyph emoji={space.emoji} />
  ) : (
    <Glyph icon={<span className="[&_svg]:size-4">{icon}</span>} />
  );
}

/** Bell: the three snooze choices queue cards have always had. */
export function SnoozeAction({ onSnooze }: { onSnooze: (until: string) => void }) {
  const gt = useGT();
  return (
    <Menu>
      {/* The icon goes in as children too: the trigger's own (empty) children would replace it. */}
      <MenuTrigger
        render={
          <IconAction
            label={gt`Snooze`}
            icon={<BellIcon className="size-4" />}
            {...cardCommand("snooze")}
          />
        }
      >
        <BellIcon className="size-4" />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuItem onClick={() => onSnooze(snoozeTargets(Date.now()).inAnHour)}>
          <T>1 hour</T>
        </MenuItem>
        <MenuItem onClick={() => onSnooze(snoozeTargets(Date.now()).tomorrowMorning)}>
          {gt`Tomorrow ${{ time: workdayStartLabel }}`}
        </MenuItem>
        <MenuItem onClick={() => onSnooze(snoozeTargets(Date.now()).nextMonday)}>
          {gt`Next Monday ${{ time: workdayStartLabel }}`}
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

export function DoneAction({ onDone }: { onDone: () => void }) {
  const gt = useGT();
  return (
    <IconAction
      label={gt`Done`}
      icon={<CheckIcon className="size-4" />}
      onClick={onDone}
      {...cardCommand("done")}
    />
  );
}

/** "↩ Reply" (or "↩ Other…" on a question): opens the reply field inside the card. */
export function ReplyPill({
  label,
  expanded,
  disabled,
  pressed,
  onOpen,
}: {
  label?: ReactNode;
  expanded: boolean;
  disabled?: boolean;
  /** For "Other…" holding a typed answer. */
  pressed?: boolean;
  onOpen: () => void;
}) {
  return (
    <PillButton
      icon={<CornerUpLeftIcon aria-hidden className="size-3.5 text-muted-foreground" />}
      aria-expanded={expanded}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onOpen}
    >
      {label ?? <T>Reply</T>}
    </PillButton>
  );
}

/**
 * Open and close state for a card's reply field. Opening moves focus into the field; closing
 * (Escape, or a send) puts focus back on the pill that opened it, so the keyboard isn't dropped
 * on the page.
 */
export function useReplyDisclosure() {
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const openReply = () => {
    const active = document.activeElement;
    openerRef.current = active instanceof HTMLElement ? active : null;
    // Opened by a click, so focus follows it into the field at once.
    flushSync(() => setOpen(true));
    inputRef.current?.focus();
  };
  const closeReply = () => {
    const active = document.activeElement;
    const form = inputRef.current?.form ?? null;
    // Inside the field, or dropped to the page when the send button disabled itself.
    const restore = active === null || active === document.body || form?.contains(active) === true;
    setOpen(false);
    if (restore && openerRef.current?.isConnected) openerRef.current.focus();
  };
  return { open, inputRef, openReply, closeReply };
}

/**
 * The reply field a card opens: one line, Enter sends, Escape closes. It keeps what was typed
 * when it closes, so reopening picks up where the user left off.
 */
export function ReplyField({
  inputRef,
  value,
  label,
  placeholder,
  disabled,
  busy,
  onChange,
  onSubmit,
  onClose,
}: {
  inputRef: Ref<HTMLInputElement>;
  value: string;
  label: string;
  placeholder: string;
  disabled: boolean;
  busy: boolean;
  onChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  };
  return (
    <form
      onSubmit={onSubmit}
      className={cn(
        "flex items-center gap-2 rounded-xl border border-border bg-background/60 py-1.5 ps-4 pe-1.5",
        "transition-colors focus-within:border-ring motion-safe:animate-step-in",
      )}
    >
      <input
        ref={inputRef}
        value={value}
        disabled={disabled}
        aria-label={label}
        placeholder={placeholder}
        autoComplete="off"
        onKeyDown={onKeyDown}
        onChange={(event) => onChange(event.currentTarget.value)}
        className="min-w-0 flex-1 bg-transparent text-body text-foreground outline-none placeholder:text-muted-foreground disabled:opacity-64"
      />
      <button
        type="submit"
        aria-label={gt`Send reply`}
        disabled={disabled || busy || value.trim().length === 0}
        className={cn(
          "inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-foreground text-background",
          "transition-[opacity,transform] duration-150 ease-out motion-safe:active:scale-95",
          "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none",
          "disabled:pointer-events-none disabled:opacity-30",
        )}
      >
        {busy ? <Spinner size="xs" aria-hidden /> : <ArrowUpIcon aria-hidden className="size-4" />}
      </button>
    </form>
  );
}
