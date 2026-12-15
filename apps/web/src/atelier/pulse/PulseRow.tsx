import { T, useGT } from "gt-react";
import { ChevronRightIcon, PlayIcon } from "lucide-react";
import type { PointerEvent, ReactNode } from "react";

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../../components/ui/collapsible";
import { useNowMinute } from "../../hooks/useNowMinute";
import type { MessageResolver } from "../../i18n/messages";
import { cn } from "../../lib/utils";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { PillButton, Section, StatusPill, type StatusTone } from "../ui";
import type { PulseTone, PulseUnknownReason } from "./pulse.logic";

// Pulse's building blocks on top of the shared Atelier primitives: a calm card per section, rows
// with a name, a mono detail line, a status pill and pill actions, and folds for the rest.

const STATUS_TONE: Record<PulseTone, StatusTone> = {
  ok: "ok",
  down: "error",
  warn: "attention",
  running: "running",
  idle: "idle",
  unknown: "idle",
};

/** The shared status palette for a Pulse tone: red is failed, orange needs a look, blue runs. */
export function statusTone(tone: PulseTone): StatusTone {
  return STATUS_TONE[tone];
}

/** "● Up", "● Failed", "● Next 12:00 PM". */
export function PulseStatus({ tone, children }: { tone: PulseTone; children: ReactNode }) {
  return <StatusPill tone={statusTone(tone)}>{children}</StatusPill>;
}

/**
 * A titled section: the title and its meta above one calm card. The region carries the title as
 * its name, so the section is a landmark and tests can find it.
 */
export function PulseSection({
  title,
  meta,
  actions,
  children,
}: {
  title: string;
  meta?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div role="region" aria-label={title}>
      <Section
        title={title}
        action={
          meta || actions ? (
            <div className="flex min-w-0 items-center gap-3">
              {meta ? (
                <span className="min-w-0 truncate text-body text-muted-foreground tabular-nums">
                  {meta}
                </span>
              ) : null}
              {actions}
            </div>
          ) : null
        }
      >
        <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs/5">
          {children}
        </div>
      </Section>
    </div>
  );
}

/** Rows inside a card, inset from its edges and parted by hairlines. */
export function PulseRows({ children }: { children: ReactNode }) {
  return <div className="flex flex-col divide-y divide-border/70 px-5">{children}</div>;
}

/**
 * On hover, puts the full text of a cut-off line in its native tooltip, and clears it when the line
 * fits. Same approach as T3's model list rows.
 */
export function showFullTextWhenCut(event: PointerEvent<HTMLElement>) {
  const element = event.currentTarget;
  element.title = element.scrollWidth > element.clientWidth ? (element.textContent ?? "") : "";
}

function RowText({
  name,
  detail,
  detailTone,
  chevron,
}: {
  name: ReactNode;
  detail?: ReactNode;
  detailTone?: "muted" | "error";
  chevron: boolean;
}) {
  return (
    <span className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="min-w-0 truncate text-body font-medium text-foreground">{name}</span>
        {chevron ? (
          <ChevronRightIcon
            aria-hidden
            className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 ease-out group-data-panel-open/pulse-row:rotate-90 motion-reduce:transition-none"
          />
        ) : null}
      </span>
      {detail ? (
        // Kept apart from the name when both are read as one button label.
        <span className="sr-only">, </span>
      ) : null}
      {detail ? (
        <span
          onPointerEnter={showFullTextWhenCut}
          className={cn(
            "min-w-0 truncate font-mono text-meta tabular-nums",
            detailTone === "error" ? "text-destructive-foreground" : "text-muted-foreground",
          )}
        >
          {detail}
        </span>
      ) : null}
    </span>
  );
}

/**
 * One line of status: a name over a mono detail line, then a status pill and pill actions on the
 * right. With `more`, the name opens to show it underneath; the actions stay outside the toggle so
 * they never open it by accident.
 */
export function PulseRow({
  name,
  detail,
  detailTone = "muted",
  status,
  actions,
  more,
  label,
}: {
  name: ReactNode;
  detail?: ReactNode;
  /** "error" sets the detail line in red, for a failure's message. */
  detailTone?: "muted" | "error";
  status?: ReactNode;
  actions?: ReactNode;
  more?: ReactNode;
  /** Accessible name for the row, when the name alone is ambiguous. */
  label?: string;
}) {
  const expandable = more !== undefined && more !== null && more !== false;
  const end =
    status || actions ? (
      <div className="flex shrink-0 items-center gap-2">
        {status}
        {actions}
      </div>
    ) : null;

  if (!expandable) {
    return (
      <div
        role={label ? "group" : undefined}
        aria-label={label}
        className="flex min-h-16 min-w-0 flex-wrap items-center gap-x-4 gap-y-2 py-3"
      >
        <RowText name={name} detail={detail} detailTone={detailTone} chevron={false} />
        {end}
      </div>
    );
  }
  return (
    <Collapsible role={label ? "group" : undefined} aria-label={label}>
      <div className="flex min-h-16 min-w-0 flex-wrap items-center gap-x-4 gap-y-2 py-3">
        <CollapsibleTrigger
          className={cn(
            "group/pulse-row -mx-2 flex min-w-0 flex-1 basis-56 items-center rounded-lg px-2 py-1 text-start",
            "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
            "transition-colors duration-150 hover:bg-accent/60 motion-reduce:transition-none",
          )}
        >
          <RowText name={name} detail={detail} detailTone={detailTone} chevron />
        </CollapsibleTrigger>
        {end}
      </div>
      <CollapsiblePanel>
        <div className="flex flex-col gap-1.5 pb-4 text-meta">{more}</div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

/**
 * A fold along the bottom of a card ("› 5 recent", "› By provider"): secondary detail stays out of
 * the way until it's asked for.
 */
export function PulseFold({
  title,
  summary,
  label,
  children,
}: {
  title: ReactNode;
  summary?: ReactNode;
  label?: string;
  children: ReactNode;
}) {
  return (
    <div className="border-t border-border/70">
      <Collapsible role={label ? "group" : undefined} aria-label={label}>
        <CollapsibleTrigger
          className={cn(
            "group/pulse-fold flex h-12 w-full min-w-0 items-center gap-2 px-5 text-start",
            "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
            "transition-colors duration-150 hover:bg-accent/50 motion-reduce:transition-none",
          )}
        >
          <ChevronRightIcon
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 ease-out group-data-panel-open/pulse-fold:rotate-90 motion-reduce:transition-none"
          />
          <span className="shrink-0 text-body text-foreground">{title}</span>
          {summary ? (
            <span
              onPointerEnter={showFullTextWhenCut}
              className="min-w-0 truncate text-body text-muted-foreground tabular-nums"
            >
              {summary}
            </span>
          ) : null}
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="flex flex-col gap-2 px-5 pt-1 pb-4 text-meta">{children}</div>
        </CollapsiblePanel>
      </Collapsible>
    </div>
  );
}

/**
 * A calm, specific line where a card has nothing to list yet: what's going on and, below it, why
 * or what happens next. Sized like a row, so the card keeps its height when rows arrive.
 */
export function PulseState({ title, detail }: { title: ReactNode; detail?: ReactNode }) {
  return (
    <div className="flex min-h-16 flex-col justify-center gap-0.5 px-5 py-3">
      <p className={cn("text-body", detail ? "text-foreground" : "text-muted-foreground")}>
        {title}
      </p>
      {detail ? <p className="text-meta text-pretty text-muted-foreground">{detail}</p> : null}
    </div>
  );
}

/** A label and value inside a row's detail. */
export function DetailLine({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 gap-4">
      <span className="w-24 shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 flex-1 break-words text-foreground/85 tabular-nums">{children}</span>
    </div>
  );
}

export function useNowMs(): number {
  return Date.parse(`${useNowMinute()}:00.000Z`);
}

/** Why the queue gave no status, in one sentence. */
export function UnknownReason({ reason }: { reason: PulseUnknownReason }) {
  const gt = useGT();
  switch (reason) {
    case "missing":
      return gt`The queue server doesn't report status yet.`;
    case "unreachable":
      return gt`The queue server isn't answering.`;
    case "error":
      return gt`The queue server answered with an error.`;
    case "unreadable":
      return gt`The queue server sent a status it couldn't read.`;
    case "not_desktop":
      return gt`Status is read only in the desktop app.`;
  }
}

/**
 * Why a section fed by the queue is empty. Services already gives the reason in full, so when the
 * queue server is down or answers badly, the other sections say when they'll be back instead.
 */
export function QueueGap({ reason }: { reason: PulseUnknownReason }) {
  const gt = useGT();
  return reason === "missing" || reason === "not_desktop" ? (
    <UnknownReason reason={reason} />
  ) : (
    gt`Back once the queue server answers. Pulse checks every 30 seconds.`
  );
}

export function ago(iso: string | null, nowMs: number, resolve: MessageResolver): string | null {
  if (iso === null) return null;
  const label = formatRelativeTimeLabel(iso, nowMs, resolve);
  return label === "" ? null : label;
}

/** A figure: a quiet label over a large number. */
export function Figure({
  label,
  value,
  role,
}: {
  label: ReactNode;
  value: ReactNode;
  role?: "listitem";
}) {
  return (
    <div role={role} className="flex min-w-0 flex-col gap-1 px-5 py-4">
      <span className="truncate text-meta text-muted-foreground">{label}</span>
      <span className="text-2xl font-medium tracking-tight text-foreground tabular-nums">
        {value}
      </span>
    </div>
  );
}

/**
 * Figures side by side, wrapping to two columns when the pane is narrow. Columns follow the pane's
 * width, not the window's, and carry no dividers, so a wrapped row never shows a stray rule.
 */
export function FigureRow({
  children,
  columns,
  label,
}: {
  children: ReactNode;
  columns: 3 | 4;
  /** Names the figures as a list ("Open cards by kind"); the figures are then its items. */
  label?: string;
}) {
  return (
    <div className="@container/pulse-figures">
      <div
        role={label ? "list" : undefined}
        aria-label={label}
        className={cn(
          "grid grid-cols-2",
          columns === 3 ? "@sm/pulse-figures:grid-cols-3" : "@lg/pulse-figures:grid-cols-4",
        )}
      >
        {children}
      </div>
    </div>
  );
}

export function RunNowButton({
  label,
  disabled,
  busy,
  onClick,
}: {
  label: string;
  disabled: boolean;
  busy: boolean;
  onClick: () => void;
}) {
  return (
    <PillButton
      aria-label={label}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      onClick={onClick}
      icon={<PlayIcon aria-hidden />}
    >
      <T>Run now</T>
    </PillButton>
  );
}
