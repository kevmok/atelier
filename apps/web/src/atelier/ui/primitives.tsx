// Atelier's shared look, so Home, Spaces and Pulse read as one product. Exports and props are a
// fixed contract: the frame owner restyles internals, page owners compose. Tokens are in the Atelier
// block of src/index.css: atelier-display, status colors (attention, running, ok, idle; failed is
// T3's error) and type steps text-meta 13px, text-body 15px, text-title 17px, text-display 44px.

import { T, useGT } from "gt-react";
import { ChevronUpIcon } from "lucide-react";
import {
  createContext,
  use,
  useState,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";

/** Focus ring drawn inside the control, so a scrolling or clipped parent never cuts it off. */
const FOCUS_RING =
  "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

/** A quick, small press: the control gives under the pointer. Off for reduced motion. */
const PRESS =
  "transition duration-150 ease-out active:scale-97 motion-reduce:transition-none motion-reduce:active:scale-100";

/** Large display title for a page: optional emoji, serif title, muted subtitle, right-side actions. */
export function PageTitle({
  emoji,
  title,
  subtitle,
  actions,
  className,
}: {
  emoji?: string | null;
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("flex items-start gap-4", className)}>
      <div className="min-w-0 flex-1">
        <h1 className="flex items-center gap-3 text-display text-foreground atelier-display">
          {emoji ? (
            <span aria-hidden className="shrink-0 text-4xl leading-none">
              {emoji}
            </span>
          ) : null}
          <span className="min-w-0 text-balance">{title}</span>
        </h1>
        {subtitle ? (
          <p className="mt-3 max-w-prose text-body text-pretty text-muted-foreground">{subtitle}</p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2 pt-2">{actions}</div> : null}
    </header>
  );
}

/** A page section: title with an optional count, an optional right-side action, then content. */
export function Section({
  title,
  count,
  action,
  children,
  className,
}: {
  title: ReactNode;
  count?: number | null;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("flex flex-col gap-3", className)}>
      <div className="flex min-h-8 items-center gap-2">
        <h2 className="text-title font-medium text-foreground">{title}</h2>
        {count != null ? (
          <span className="text-body text-muted-foreground tabular-nums">{count}</span>
        ) : null}
        <span className="flex-1" />
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * An emoji (or icon) used as a Space's or card's identity. Bare by default; `tile` sets it in a
 * small rounded tile, as on Home's index rows.
 */
export function Glyph({
  emoji,
  icon,
  size = "md",
  tile = false,
  className,
}: {
  emoji?: string | null;
  icon?: ReactNode;
  size?: "sm" | "md";
  /** Set the glyph in a rounded tile with a hairline border. */
  tile?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex shrink-0 items-center justify-center leading-none",
        size === "sm" ? "text-sm" : "text-base",
        tile
          ? cn(
              "rounded-lg border border-border bg-card shadow-xs/5",
              size === "sm" ? "size-7" : "size-8",
            )
          : size === "sm"
            ? "size-5"
            : "size-6",
        className,
      )}
    >
      {emoji ?? icon ?? null}
    </span>
  );
}

/** "Atlas › needs your ok": where a card comes from and what state it is in. */
export function Crumb({ space, state }: { space?: ReactNode; state: ReactNode }) {
  return (
    <p className="flex min-w-0 items-center gap-2 text-body">
      {space ? (
        <>
          <span className="truncate text-foreground">{space}</span>
          <span aria-hidden className="text-muted-foreground/70">
            ›
          </span>
        </>
      ) : null}
      <span className="truncate text-muted-foreground">{state}</span>
    </p>
  );
}

/** The ask itself, set in a darker inset panel with an optional label ("Run command", "Decision"). */
export function InsetPanel({
  label,
  icon,
  children,
  className,
}: {
  label?: ReactNode;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("rounded-xl border border-border/70 bg-inset px-4 py-3.5", className)}>
      {label ? (
        <p className="mb-2 flex items-center gap-1.5 text-meta font-medium text-muted-foreground [&_svg]:size-3.5">
          {icon}
          {label}
        </p>
      ) : null}
      <div className="flex flex-col gap-2 text-body text-foreground">{children}</div>
    </div>
  );
}

/** Monospace block for a command inside an InsetPanel. */
export function CodeBlock({ children }: { children: ReactNode }) {
  return (
    <pre className="overflow-x-auto rounded-lg border border-border/60 bg-accent px-3.5 py-2.5 font-mono text-meta text-foreground">
      {children}
    </pre>
  );
}

/**
 * Pill-shaped action button. `primary` is the filled one (the recommended choice; one per card at
 * most): white in dark mode, near-black in light mode. `default` is outlined.
 */
export function PillButton({
  variant = "default",
  icon,
  children,
  className,
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "default";
  icon?: ReactNode;
}) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3.5 text-sm whitespace-nowrap select-none [&_svg]:size-3.5 [&_svg]:shrink-0",
        FOCUS_RING,
        PRESS,
        "disabled:pointer-events-none disabled:opacity-50",
        variant === "primary"
          ? "bg-foreground text-background shadow-xs/5 hover:bg-foreground/88"
          : "border border-input bg-transparent text-foreground hover:bg-accent",
        className,
      )}
      {...props}
    >
      {icon}
      {children}
    </button>
  );
}

/** Square icon-only button for card headers (snooze, dismiss, done). `label` names it and is its tooltip. */
export function IconAction({
  label,
  icon,
  className,
  type = "button",
  // A Base UI trigger that renders this button merges its own (empty) children in; the icon wins.
  children: _children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; icon: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type={type}
            aria-label={label}
            className={cn(
              "inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground [&_svg]:size-4",
              FOCUS_RING,
              PRESS,
              "hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50",
              className,
            )}
            {...props}
          />
        }
      >
        {icon}
      </TooltipTrigger>
      <TooltipPopup>{label}</TooltipPopup>
    </Tooltip>
  );
}

/**
 * A card's header icons, shown while the card is hovered, holds focus (itself or anything in it)
 * or has one of their menus open. Opacity only, so nothing moves and the icons stay in the tab
 * order. Hover waits 100ms so a pointer crossing the list doesn't flash every card's icons; focus
 * shows them at once. Touch has no hover, so they always show there.
 */
const CARD_ACTIONS_CLASS = cn(
  "-my-1 flex shrink-0 items-center gap-0.5",
  "opacity-0 transition-opacity duration-150 ease-out motion-reduce:transition-none",
  "group-hover/card:opacity-100 group-hover/card:delay-100",
  "group-focus-within/card:opacity-100 group-focus-within/card:delay-0 group-focus-within/card:duration-0",
  "has-data-popup-open:opacity-100 pointer-coarse:opacity-100",
);

/** Set by a list that shows its cards as rows until opened: closes the card back to its row. */
export const CardFoldContext = createContext<(() => void) | null>(null);

function FoldAction() {
  const gt = useGT();
  const fold = use(CardFoldContext);
  if (fold === null) return null;
  return (
    <IconAction
      label={gt`Close`}
      icon={<ChevronUpIcon className="size-4" />}
      className="-my-1"
      onClick={fold}
    />
  );
}

/**
 * Card shell: a header band (glyph, title up to two lines, icon actions) over a body. Every
 * decision card, live or queued, on Home and on a Space, uses it. The article carries
 * `data-atelier-card`, which Home's keyboard shortcuts move between.
 */
export function CardShell({
  glyph,
  title,
  actions,
  children,
  className,
  muted = false,
  compact = false,
  ...rest
}: Omit<HTMLAttributes<HTMLElement>, "title"> & {
  glyph?: ReactNode;
  title: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
  /** Sent or resolved: the card stays for a moment, quieter. */
  muted?: boolean;
  compact?: boolean;
}) {
  return (
    <article
      {...rest}
      data-atelier-card=""
      className={cn(
        "group/card overflow-hidden rounded-2xl border border-border bg-card shadow-xs/5 transition-opacity duration-200",
        muted && "opacity-60",
        className,
      )}
    >
      {/* Top-aligned, so with a two-line title the glyph and icons sit on its first line. The
          padding makes a one-line header 48px; the icons' negative margin centers them on it. */}
      <header
        className={cn(
          "flex items-start gap-3 pe-3",
          compact ? "min-h-10 pb-1 pt-3 ps-4" : "min-h-12 bg-accent/70 py-3 ps-5",
        )}
      >
        {glyph}
        <h3 className="line-clamp-2 min-w-0 flex-1 text-title break-words text-pretty text-foreground">
          {title}
        </h3>
        {actions ? <div className={CARD_ACTIONS_CLASS}>{actions}</div> : null}
        <FoldAction />
      </header>
      {children ? (
        <div
          className={cn(
            "flex min-w-0 flex-col",
            compact ? "gap-1.5 px-4 pb-3" : "gap-3 px-5 pt-3.5 pb-4",
          )}
        >
          {children}
        </div>
      ) : null}
    </article>
  );
}

/** The More and Less links of a clamp: ClampedText's, and a draft's field on queue cards. */
export const MORE_CLASS = cn(
  "cursor-pointer rounded-sm text-muted-foreground transition-colors duration-150 hover:text-foreground",
  FOCUS_RING,
);

/**
 * Card text cut to two lines. When something is hidden, "More" sits over the end of the last line
 * on the card's color; open, "Less" follows the text. Measured on resize, so the link shows only
 * when text is actually cut.
 */
export function ClampedText({ children, className }: { children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  const measure = (node: HTMLParagraphElement | null) => {
    if (node === null) return;
    const update = () => setCut(node.scrollHeight > node.clientHeight + 1);
    update();
    return observeResize(node, update);
  };
  return (
    <p
      ref={measure}
      className={cn("relative break-words whitespace-pre-line", !open && "line-clamp-2", className)}
    >
      {children}
      {open ? (
        <>
          {" "}
          <button type="button" aria-expanded className={MORE_CLASS} onClick={() => setOpen(false)}>
            <T>Less</T>
          </button>
        </>
      ) : cut ? (
        <button
          type="button"
          aria-expanded={false}
          className={cn(
            "absolute end-0 bottom-0 bg-linear-to-r from-transparent via-card via-35% to-card ps-10",
            MORE_CLASS,
          )}
          onClick={() => setOpen(true)}
        >
          <T>More</T>
        </button>
      ) : null}
    </p>
  );
}

/** The tab an arrow, Home or End key moves to, wrapping at the ends; null for other keys. */
function tabIndexForKey(key: string, index: number, count: number): number | null {
  if (key === "ArrowRight") return (index + 1) % count;
  if (key === "ArrowLeft") return (index - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

/**
 * Row of pill tabs with optional counts and attention dots. Controlled. One tab stop: arrow keys,
 * Home and End move between tabs and select them.
 */
export function PillTabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
}: {
  tabs: ReadonlyArray<{ id: T; label: ReactNode; count?: number | null; dot?: boolean }>;
  value: T;
  onChange: (id: T) => void;
  /** Accessible name for the tab list. */
  label: string;
}) {
  const selectedIndex = Math.max(
    0,
    tabs.findIndex((tab) => tab.id === value),
  );
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = tabIndexForKey(event.key, index, tabs.length);
    const target = next === null ? undefined : tabs[next];
    if (next === null || target === undefined) return;
    event.preventDefault();
    // Handled here; a page's own arrow-key wrapper would select a second time.
    event.stopPropagation();
    onChange(target.id);
    const buttons =
      event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    buttons?.[next]?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className="flex flex-wrap items-center gap-1">
      {tabs.map((tab, index) => {
        const selected = tab.id === value;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={index === selectedIndex ? 0 : -1}
            onClick={() => onChange(tab.id)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={cn(
              "inline-flex h-9 items-center gap-2 rounded-lg px-3.5 text-body select-none",
              FOCUS_RING,
              "transition-colors duration-150 motion-reduce:transition-none",
              selected
                ? "bg-accent text-foreground"
                : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
            )}
          >
            {tab.dot ? <StatusDot tone="attention" className="size-1.5" /> : null}
            {tab.label}
            {tab.count != null ? (
              <span className="text-muted-foreground tabular-nums">{tab.count}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export type StatusTone = "attention" | "running" | "ok" | "idle" | "error";

const TONE_DOT: Record<StatusTone, string> = {
  attention: "bg-attention",
  running: "bg-running",
  ok: "bg-ok",
  idle: "bg-idle",
  error: "bg-error",
};

/** Small status dot. Pair it with text; color alone carries no meaning. */
export function StatusDot({ tone, className }: { tone: StatusTone; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("inline-block size-2 shrink-0 rounded-full", TONE_DOT[tone], className)}
    />
  );
}

/** Outlined pill with a status dot and a word: "● Active", "● Queued", "● Free". */
export function StatusPill({ tone, children }: { tone: StatusTone; children: ReactNode }) {
  return (
    <span className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border border-border px-2.5 text-meta whitespace-nowrap text-foreground">
      <StatusDot tone={tone} className="size-1.5" />
      {children}
    </span>
  );
}

/** Plain outlined tag: "Work", "1 PR". */
export function TagPill({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return (
    <span className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border border-border px-2.5 text-meta whitespace-nowrap text-muted-foreground [&_svg]:size-3.5">
      {icon}
      {children}
    </span>
  );
}
