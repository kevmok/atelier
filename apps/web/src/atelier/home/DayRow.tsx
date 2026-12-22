import { T, useGT } from "gt-react";
import { Fragment, type ReactNode } from "react";

import { Toggle } from "~/components/ui/toggle";
import { cn } from "~/lib/utils";
import { AgeLabel } from "../NeedsYouCard";
import { DeadlinePart } from "../queue/QueueCard";
import { TurnMark } from "../turns/TurnMark";
import { Glyph, PillButton } from "../ui";
import { CARD_ANCHOR_CLASS, cardCommand } from "./cardParts";
import {
  cardMinutes,
  dateChoices,
  suggestedChoice,
  TIME_LIMITS,
  type TimeLimit,
} from "./dayList.logic";
import { hasDraft } from "./cardMeta.logic";
import type { HomeCardItem } from "./HomeView";
import type { Day } from "./plan.logic";

/** The row that stands for a folded card, so closing the card can put focus back on it. */
export function rowAnchorId(item: HomeCardItem) {
  return item.anchorId + "-row";
}

/** "15 min", "1 hour", "1.5 hours", then "a day or more". */
export function useDuration() {
  const gt = useGT();
  return (minutes: number) => {
    if (minutes < 60) return gt`${{ minutes }} min`;
    if (minutes >= 480) return gt`a day or more`;
    const hours = Math.round(minutes / 30) / 2;
    return hours === 1 ? gt`1 hour` : gt`${{ hours }} hours`;
  };
}

/** Today, This week or Drop, for a card nobody has dated. The filled one is the suggestion. */
function DateChoiceButtons({ item, day, now }: { item: HomeCardItem; day: Day; now: number }) {
  const gt = useGT();
  const { triage } = item;
  if (!triage) return null;
  const { soon, week } = dateChoices(now);
  const pick = suggestedChoice(item, day);
  const soonLabel =
    soon.name === "today" ? gt`Today` : soon.name === "tomorrow" ? gt`Tomorrow` : gt`Next workday`;
  const weekLabel = week.name === "this-week" ? gt`This week` : gt`Next week`;
  const button = (id: typeof pick, label: string, run: () => void) => (
    <PillButton
      key={id}
      className="h-7 px-2.5"
      variant={pick === id ? "primary" : "default"}
      aria-label={gt`${{ label }}: ${{ title: item.title }}`}
      onClick={run}
    >
      {label}
    </PillButton>
  );
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
      {button("soon", soonLabel, () => triage.due(soon.date))}
      {button("week", weekLabel, () => triage.due(week.date))}
      {button("drop", gt`Drop`, triage.drop)}
    </div>
  );
}

/** A folded card: what it is, when it is due, who asked and how long it takes. */
export function DayRow({
  item,
  day,
  now,
  undated,
  onOpen,
}: {
  item: HomeCardItem;
  day: Day;
  now: number;
  /** In the list of cards with no date, where the row asks for one. */
  undated: boolean;
  onOpen: () => void;
}) {
  const duration = useDuration();
  const { queue, ask } = item;
  const minutes = cardMinutes(item, day.sweep);
  const parts: { key: string; node: ReactNode }[] = [];
  if (item.kind === "thread") {
    parts.push({
      key: "turn",
      node: <span className="text-attention">{item.state ?? <T>your turn</T>}</span>,
    });
    if (ask) parts.push({ key: "thread", node: <span className="truncate">{item.title}</span> });
    if (item.since) parts.push({ key: "age", node: <AgeLabel since={item.since} /> });
  }
  if (item.deadline) {
    parts.push({ key: "due", node: <DeadlinePart deadline={item.deadline} /> });
  } else if (day.overdue.has(item.key)) {
    parts.push({
      key: "late",
      node: (
        <span className="text-destructive-foreground">
          <T>overdue</T>
        </span>
      ),
    });
  }
  if (queue && queue.reopened_at !== null) {
    parts.push({
      key: "reopened",
      node: (
        <span>
          <T>you reopened it</T>
        </span>
      ),
    });
  }
  if (queue && queue.held_at !== null) {
    parts.push({
      key: "held",
      node: (
        <span>
          <T>on hold</T>
        </span>
      ),
    });
  }
  if (queue?.from_person) parts.push({ key: "from", node: queue.from_person });
  if (queue?.asked_twice) {
    parts.push({
      key: "twice",
      node: (
        <span className="text-warning-foreground">
          <T>asked twice</T>
        </span>
      ),
    });
  }
  if (minutes !== undefined) parts.push({ key: "time", node: duration(minutes) });
  if (queue && hasDraft(queue)) {
    parts.push({
      key: "draft",
      node: (
        <span className="text-foreground">
          {queue.user_draft === null ? <T>draft ready</T> : <T>your draft</T>}
        </span>
      ),
    });
  }
  return (
    <article
      data-atelier-card=""
      id={rowAnchorId(item)}
      tabIndex={-1}
      aria-label={item.title}
      className={cn(
        CARD_ANCHOR_CLASS,
        "flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2 px-2 py-2 transition-colors hover:bg-accent/50 @md:flex-nowrap",
      )}
    >
      <span className="flex h-6 w-6 shrink-0 items-center justify-center">
        {item.kind === "thread" ? (
          <TurnMark turn="yours" />
        ) : (
          <Glyph
            emoji={item.space?.emoji ?? null}
            icon={<span className="[&_svg]:size-4">{item.icon}</span>}
          />
        )}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <button
          type="button"
          aria-expanded={false}
          onClick={onOpen}
          className="line-clamp-2 rounded-sm text-start text-body text-pretty wrap-anywhere text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
          {...cardCommand("work")}
        >
          {ask ?? item.title}
        </button>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
          {parts.length ? (
            <div className="flex min-w-0 flex-wrap items-center gap-x-1.5">
              {parts.map((part, index) => (
                <Fragment key={part.key}>
                  {index > 0 ? <span aria-hidden>·</span> : null}
                  {part.node}
                </Fragment>
              ))}
            </div>
          ) : null}
          {item.links}
        </div>
      </div>
      {undated ? <DateChoiceButtons item={item} day={day} now={now} /> : null}
    </article>
  );
}

/** "I have 15 min · 1 hour · All day": shows only what fits. */
export function TimeFilter({
  limit,
  onLimit,
}: {
  limit: TimeLimit;
  onLimit: (limit: TimeLimit) => void;
}) {
  const gt = useGT();
  const duration = useDuration();
  return (
    <div
      role="group"
      aria-label={gt`How much time you have`}
      className="flex flex-wrap items-center gap-1"
    >
      <span className="pe-1 text-sm text-muted-foreground">
        <T>I have</T>
      </span>
      {TIME_LIMITS.map((value) => (
        <Toggle
          key={value ?? "all"}
          variant="pill"
          size="sm"
          pressed={limit === value}
          onPressedChange={() => onLimit(value)}
        >
          {value === null ? gt`All day` : duration(value)}
        </Toggle>
      ))}
    </div>
  );
}
