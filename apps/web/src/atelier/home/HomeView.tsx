// Home: intro, index and active Spaces on the left (sticky as the cards scroll), filter chips and
// the cards in due-date groups on the right, the Ask box floating over the cards column. The
// breakpoint is a container query on Home's own width, since the sidebar takes its share first;
// below 1024px it is one column (intro, chips, cards, Spaces) without the index.

import { profile } from "../profile";
import { T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { Button } from "~/components/ui/button";
import type { SpacesWorld } from "../spaces/world";
import type { QueueConnection } from "../queue/store";
import { addDays, centralDate, profileParts } from "../queue/time.logic";
import type { QueueCard } from "../queue/model";
import {
  buildDay,
  cardSections,
  isEvening,
  type CardSection,
  type Day,
  groupRelated,
  inView as matchesView,
  sweepOverdue,
  views,
  type View,
} from "./plan.logic";
import type { useSweep } from "./useSweep";
import { PlanContext, useDayPlan } from "./DayPlan";
import { useMeetingVisibility } from "./MeetingPrep";
import { leadMeeting, meetingKey } from "./meetingPrep.logic";
import { BuildToday, useBuildToday, type BuildStart } from "./BuildToday";
import { DoNext, QuickOnes, SHOWN_STEPS, useLater } from "./DoNext";
import { lastPlace, savePlace, saveScroll } from "./homePlace";
import { Promises } from "./Promises";
import type { QueueCardActions } from "../queue/QueueCard";
import { nextSteps, openSteps, type NextStep } from "./doNext.logic";
import { useHomeTips } from "./tips";
import { usePrompt, ViewHint, type HomeDialog } from "./Guidance";
import { Briefing, PlanRail, Related } from "./Briefing";
import { Skeleton } from "../../components/ui/skeleton";
import { Toggle } from "../../components/ui/toggle";
import { useNowMinute } from "../../hooks/useNowMinute";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { cn } from "~/lib/utils";
import { AgeLabel } from "../NeedsYouCard";
import type { Space } from "../spaces/model";
import { CardFoldContext, Glyph } from "../ui";
import { CaptureBox } from "../work/CaptureBox";
import { useCardsInView } from "./cardsInView";
import { dayList, type TimeLimit } from "./dayList.logic";
import { DayRow, rowAnchorId, TimeFilter } from "./DayRow";
import {
  homeFilterChips,
  matchesHomeFilter,
  resolveHomeFilter,
  type HomeCardKind,
  type HomeFilter,
  type HomeFilterChip,
  type HomeGroupId,
} from "./groups.logic";
import { dayPart, readySummaryText, SHOW_NEEDS, type ActiveSpaceRow } from "./home.logic";
import { hasDraft } from "./cardMeta.logic";
import { isInPopup } from "./homeKeys";
import { useHomeRequest, type HomeRequest } from "./homeRequest";
import { track } from "../usage";
import { ShortcutsDialog, ShortcutsHint, useHomeShortcuts } from "./HomeShortcuts";

/** One card on Home, with what the index, the groups and the filters need to know about it. */
export interface HomeCardItem {
  readonly queue?: QueueCard;
  readonly key: string;
  readonly anchorId: string;
  readonly title: string;
  readonly kind: HomeCardKind;
  /** A queue card's deadline; thread cards always group first. */
  readonly deadline: string | null;
  readonly space: Space | null;
  /** The kind or status icon the index shows when the card has no Space emoji. */
  readonly icon: ReactNode;
  readonly card: ReactNode;
  /** What the day's rows show besides: an agent's question, state and age, or a card's sources. */
  readonly ask?: string | undefined;
  readonly state?: ReactNode;
  readonly since?: string | undefined;
  readonly links?: ReactNode;
  /** Picks a date for a card with none, or drops it. */
  readonly triage?: {
    readonly due: (date: string) => void;
    readonly drop: () => void;
  };
}

/** The two-column grid, shared by the page and the Ask box's band so their columns line up. */
const HOME_GRID =
  "mx-auto grid w-full max-w-3xl grid-cols-1 @5xl:max-w-6xl @5xl:grid-cols-12 @5xl:gap-x-16";

const HIGHLIGHT_MS = 1600;

/** Index rows shown before "Show N more": enough to scan, short enough to leave Spaces in view. */
const INDEX_LIMIT = 8;
const highlightTimers = new WeakMap<HTMLElement, number>();

/** Scrolls to a card, moves focus to it and rings it briefly, so the eye lands on it. */
function revealCard(
  anchorId: string,
  { atDraft = false, quiet = false }: { atDraft?: boolean; quiet?: boolean } = {},
) {
  const card = document.getElementById(anchorId);
  if (card === null) return;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const behavior = reduce ? "auto" : "smooth";
  if (quiet) {
    // Opened where it was clicked, so the page moves only if the card does not fit.
    card.focus({ preventScroll: true });
    card.scrollIntoView({ behavior, block: "nearest" });
    return;
  }
  const draft = atDraft ? card.querySelector<HTMLElement>("[data-card-draft]") : null;
  if (draft) {
    // Focus opens the whole draft, so scroll once the card has its new height.
    draft.focus({ preventScroll: true });
    requestAnimationFrame(() => card.scrollIntoView({ behavior, block: "start" }));
  } else {
    card.scrollIntoView({ behavior, block: "center" });
    card.focus({ preventScroll: true });
  }
  card.dataset.highlight = "";
  // A second click restarts the ring instead of letting the first click's timer cut it short.
  window.clearTimeout(highlightTimers.get(card));
  highlightTimers.set(
    card,
    window.setTimeout(() => {
      delete card.dataset.highlight;
    }, HIGHLIGHT_MS),
  );
}

function Greeting() {
  const gt = useGT();
  const nowMinute = useNowMinute();
  const hour = profileParts(Date.parse(`${nowMinute}:00.000Z`)).hour;
  const part = dayPart(hour);
  return (
    <h1 className="atelier-display text-2xl tracking-tight text-foreground @5xl:text-display">
      <span className="inline @5xl:block">
        {part === "morning"
          ? gt`Good morning,`
          : part === "afternoon"
            ? gt`Good afternoon,`
            : gt`Good evening,`}
      </span>{" "}
      <span className="wrap-anywhere text-muted-foreground @5xl:block">{profile.displayName}</span>
    </h1>
  );
}

function EveningSummary({ day, jump }: { day: Day; jump: (item: HomeCardItem) => void }) {
  const gt = useGT();
  const count = day.needs.size;
  const remaining = day.meetings.filter(
    (m) => centralDate(Date.parse(m.start)) === day.today,
  ).length;
  const tomorrow = day.dueTomorrow.length;
  const first = day.firstTomorrow;
  return (
    <div className="min-w-0">
      <p role="status" className="font-medium text-foreground">
        {count
          ? count === 1
            ? gt`1 item still needs you.`
            : gt`${{ count }} items still need you.`
          : day.overdue.size
            ? gt`Waiting on overdue work.`
            : remaining
              ? gt`No decisions left today.`
              : gt`You’re caught up for today.`}
      </p>
      <p className="mt-0.5 flex flex-wrap gap-x-3 text-sm">
        {day.overdue.size ? (
          <span className="text-warning-foreground">{gt`${{ count: day.overdue.size }} overdue`}</span>
        ) : null}
        {remaining ? (
          <span>
            {remaining === 1 ? gt`1 meeting left` : gt`${{ count: remaining }} meetings left`}
          </span>
        ) : null}
        <span>{tomorrow ? gt`${{ count: tomorrow }} due tomorrow` : gt`Nothing due tomorrow`}</span>
      </p>
      {first ? (
        <button
          type="button"
          onClick={() => jump(first)}
          className="mt-1 line-clamp-2 min-h-7 max-w-full rounded-md text-start text-sm text-foreground wrap-anywhere underline decoration-border underline-offset-4 hover:decoration-foreground pointer-coarse:min-h-11"
        >
          {gt`Up first tomorrow · ${{ title: first.title }}`}
        </button>
      ) : null}
    </div>
  );
}

function Summary({
  next,
  evening,
  prompt,
  count,
  loading,
  lastChecked,
  note,
  incomplete,
}: {
  /** What to do next, in place of the summary and Home's own suggestion. */
  next: ReactNode;
  prompt: ReturnType<typeof usePrompt>;
  evening: ReactNode;
  incomplete: boolean;
  count: number;
  loading: boolean;
  lastChecked: string | null;
  note?: ReactNode;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const nowMinute = useNowMinute();
  const checked =
    lastChecked === null
      ? null
      : formatRelativeTimeLabel(lastChecked, Date.parse(`${nowMinute}:00.000Z`), resolve);
  return (
    <div className="flex flex-col gap-1 text-title text-muted-foreground">
      {next ?? evening ?? (
        <p className="text-pretty wrap-anywhere">
          {prompt
            ? prompt.text
            : incomplete
              ? gt`The queue may be incomplete.`
              : loading && count === 0
                ? gt`Looking for what needs you…`
                : readySummaryText(count, {
                    none: gt`Nothing needs you right now.`,
                    one: (word) => gt`${{ word }} thing is ready for you.`,
                    other: (word) => gt`${{ word }} things are ready for you.`,
                  })}
        </p>
      )}
      {prompt && !next ? (
        <div className="mt-1 mb-1">
          <Button size="sm" onClick={prompt.run}>
            {prompt.action}
          </Button>
        </div>
      ) : null}
      {checked !== null || note ? (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta">
          {checked !== null ? <span>{gt`Last checked ${{ when: checked }}`}</span> : null}
          {note}
        </p>
      ) : null}
    </div>
  );
}

function useGroupLabel() {
  const gt = useGT();
  return (id: HomeGroupId): string => {
    switch (id) {
      case "agents":
        return gt({ context: "Home card group" })`Agents`;
      case "overdue":
        return gt({ context: "Home card group" })`Overdue`;
      case "today":
        return gt({ context: "Home card group" })`Today`;
      case "week":
        return gt({ context: "Home card group" })`Next 7 days`;
      case "later":
        return gt({ context: "Home card group" })`Later`;
      case "none":
        return gt({ context: "Home card group" })`No due date`;
    }
  };
}

/** The rail's list of what the cards column shows, in its groups, marking the card at the top. */
function HomeIndex({
  groups,
  activeKey,
  expanded,
  onExpandedChange,
  onSelect,
}: {
  groups: readonly CardSection[];
  activeKey: string | null;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  onSelect: (item: HomeCardItem) => void;
}) {
  const gt = useGT();
  const groupLabel = useGroupLabel();
  const activeRef = useRef<HTMLButtonElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the rail (only the rail) to keep the marked row in view
  useEffect(() => {
    if (activeKey === null) return;
    const row = activeRef.current;
    const rail = row?.closest<HTMLElement>(".atelier-home-rail");
    if (!row || !rail || rail.scrollHeight <= rail.clientHeight) return;
    const rowBox = row.getBoundingClientRect();
    const railBox = rail.getBoundingClientRect();
    if (rowBox.top < railBox.top) rail.scrollTop -= railBox.top - rowBox.top;
    else if (rowBox.bottom > railBox.bottom) rail.scrollTop += rowBox.bottom - railBox.bottom;
  }, [activeKey]);
  const total = groups.reduce((sum, group) => sum + group.items.length, 0);
  if (total === 0) return null;
  const hidden = total - INDEX_LIMIT;
  const shown: CardSection[] = [];
  let room = expanded || hidden <= 0 ? total : INDEX_LIMIT;
  for (const group of groups) {
    if (room <= 0) break;
    const items = group.items.slice(0, room);
    room -= items.length;
    shown.push({ ...group, items });
  }
  return (
    <nav aria-label={gt`Ready for you`} className="flex flex-col gap-3">
      {shown.map((group) => (
        <div key={group.key} className="flex flex-col gap-1">
          <p
            id={`atelier-index-${group.key}`}
            className="text-xs wrap-anywhere text-muted-foreground"
          >
            {group.outcome?.label ?? groupLabel(group.id)}
          </p>
          <ul
            aria-labelledby={`atelier-index-${group.key}`}
            className="-mx-1.5 flex flex-col gap-1"
          >
            {group.items.map((item) => {
              const active = item.key === activeKey;
              return (
                <li key={item.key} className="list-none">
                  <button
                    ref={active ? activeRef : undefined}
                    type="button"
                    aria-current={active ? "true" : undefined}
                    onClick={() => onSelect(item)}
                    className={cn(
                      "group/index flex w-full items-center gap-3.5 rounded-xl px-1.5 py-1.5 text-start",
                      "transition-colors duration-150",
                      active ? "bg-accent" : "hover:bg-accent/50",
                      "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none",
                    )}
                  >
                    <Glyph
                      tile
                      emoji={item.space?.emoji ?? null}
                      icon={<span className="[&_svg]:size-4">{item.icon}</span>}
                    />
                    <span className="min-w-0 flex-1 truncate text-body text-foreground">
                      {item.title}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {hidden > 0 ? (
        // Lines up with the titles above, past the glyph tile.
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => onExpandedChange(!expanded)}
          className={cn(
            "-mt-2 -ms-1.5 h-9 self-start rounded-lg ps-13 pe-2 text-start text-sm text-muted-foreground",
            "transition-colors duration-150 hover:text-foreground",
            "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none",
          )}
        >
          {expanded ? gt`Show fewer` : gt`Show ${{ count: hidden }} more`}
        </button>
      ) : null}
    </nav>
  );
}

function useKindLabel() {
  const gt = useGT();
  return (kind: HomeCardKind): string => {
    switch (kind) {
      case "thread":
        return gt({ context: "Home card filter" })`Agents`;
      case "unsent_draft":
        return gt({ context: "Home card filter" })`Replies`;
      case "action":
        return gt({ context: "Home card filter" })`To do`;
      case "ask":
        return gt({ context: "Home card filter" })`Asks`;
      case "meeting_followup":
        return gt({ context: "Home card filter" })`Follow-ups`;
    }
  };
}

/** All, the card types, then the Spaces with cards. One at a time; the active one again is All. */
function FilterChips({
  chips,
  filter,
  onFilter,
  onShortcuts,
}: {
  chips: ReadonlyArray<HomeFilterChip<Space>>;
  filter: HomeFilter;
  onFilter: (filter: HomeFilter) => void;
  onShortcuts?: () => void;
}) {
  const gt = useGT();
  const kindLabel = useKindLabel();
  return (
    <div className="flex items-start gap-3">
      <div
        role="group"
        aria-label={gt`Filter cards`}
        className="flex min-w-0 flex-1 flex-wrap gap-1"
      >
        {chips.length > 1
          ? chips.map((chip) => {
              const pressed = chip.id === filter;
              return (
                <Toggle
                  key={chip.id}
                  className="min-w-0 max-w-full"
                  variant="pill"
                  size="sm"
                  pressed={pressed}
                  onPressedChange={() => onFilter(pressed ? "all" : chip.id)}
                >
                  {chip.type === "space" && chip.space.emoji ? (
                    <span aria-hidden>{chip.space.emoji}</span>
                  ) : null}
                  {chip.type === "all" ? (
                    gt({ context: "Home card filter" })`All`
                  ) : chip.type === "kind" ? (
                    kindLabel(chip.kind)
                  ) : (
                    <span className="min-w-0 truncate">{chip.space.name}</span>
                  )}
                  <span className="text-muted-foreground tabular-nums">{chip.count}</span>
                </Toggle>
              );
            })
          : null}
      </div>
      {onShortcuts ? <ShortcutsHint onOpen={onShortcuts} /> : null}
    </div>
  );
}

/** How the whole day shows its cards: as rows, one of them open. */
interface DayRows {
  readonly day: Day;
  readonly now: number;
  readonly openKey: string | null;
  readonly onOpen: (item: HomeCardItem) => void;
  readonly onClose: (item: HomeCardItem) => void;
  /** Agents at work or just finished, after the ones waiting on the user. */
  readonly agents: ReactNode;
}

function CardList({
  sections,
  items,
  toggle,
  slotRef,
  rows: dayRows,
}: {
  sections: readonly CardSection[];
  items: readonly HomeCardItem[];
  toggle: (key: string) => void;
  slotRef: (node: HTMLElement | null) => (() => void) | undefined;
  rows?: DayRows | undefined;
}) {
  const gt = useGT();
  const groupLabel = useGroupLabel();
  // Keep all cards as keyed siblings. Changing views, dates or groups must preserve draft edits.
  const visible = new Set<string>();
  const rows: ReactNode[] = [];
  // Agents come after today, with or without one that waits on the user.
  const agentsAfter = dayRows
    ? (sections.findLast(({ id }) => id === "today" || id === "agents")?.key ?? null)
    : undefined;
  const strip = <div key="agents">{dayRows?.agents}</div>;
  if (agentsAfter === null) rows.push(strip);
  for (const section of sections) {
    const outcome = section.outcome;
    rows.push(
      <h2
        key={"heading:" + section.key}
        className={cn("min-w-0 text-sm text-muted-foreground", dayRows && "not-first:mt-4")}
      >
        {outcome ? (
          <button
            type="button"
            aria-expanded={outcome.expanded}
            onClick={() => toggle(section.key)}
            className="flex min-h-8 w-full items-center gap-3 rounded-md text-start hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:min-h-11"
          >
            <span className="min-w-0 flex-1 font-medium text-foreground wrap-anywhere">
              {outcome.label}
            </span>
            <span className="shrink-0 tabular-nums">
              {outcome.expanded
                ? gt`Show next only`
                : gt`Show ${{ count: outcome.total - 1 }} more`}
            </span>
            <ChevronDownIcon
              aria-hidden
              className={cn("size-4 shrink-0", outcome.expanded && "rotate-180")}
            />
          </button>
        ) : (
          <span className="flex items-baseline gap-2">
            {groupLabel(section.id)}
            <span className="tabular-nums">{section.items.length}</span>
            {dayRows && section.id === "none" ? (
              <span className="ms-auto">
                <T>When do you want to do it?</T>
              </span>
            ) : null}
          </span>
        )}
      </h2>,
    );
    for (const item of section.items) {
      visible.add(item.key);
      rows.push(slot(item, false, section.id === "none"));
    }
    if (section.key === agentsAfter) rows.push(strip);
  }
  for (const item of items) if (!visible.has(item.key)) rows.push(slot(item, true));
  function slot(item: HomeCardItem, hidden: boolean, undated = false) {
    const folded = !!dayRows && dayRows.openKey !== item.key;
    return (
      <div key={"card:" + item.key} ref={slotRef} data-home-card={item.key} hidden={hidden}>
        {dayRows && folded && !hidden ? (
          <DayRow
            item={item}
            day={dayRows.day}
            now={dayRows.now}
            undated={undated}
            onOpen={() => dayRows.onOpen(item)}
          />
        ) : null}
        {/* Folded, not removed: a half-written reply or draft is still there when it opens again. */}
        <div hidden={folded}>
          <CardFoldContext value={dayRows && !folded ? () => dayRows.onClose(item) : null}>
            {item.card}
          </CardFoldContext>
        </div>
      </div>
    );
  }
  return <div className={cn("flex min-w-0 flex-col", dayRows ? "gap-1" : "gap-3")}>{rows}</div>;
}

function ActiveSpaces({
  rows,
  onOpenSpace,
  onOpenAll,
  className,
}: {
  rows: ReadonlyArray<ActiveSpaceRow>;
  onOpenSpace: (spaceId: string) => void;
  onOpenAll: () => void;
  className?: string;
}) {
  const gt = useGT();
  return (
    <section
      aria-label={gt`Active spaces`}
      className={cn("flex min-w-0 flex-col gap-2", className)}
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm text-muted-foreground">
          <T>Active spaces</T>
        </h2>
        <button
          type="button"
          onClick={onOpenAll}
          className="-mx-1 rounded-md px-1 text-sm text-foreground underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
        >
          <T>All spaces</T>
        </button>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <T>Nothing is running right now.</T>
        </p>
      ) : (
        <ul className="-mx-1.5 flex flex-col">
          {rows.map((row) => (
            <li key={row.space.id} className="list-none">
              <button
                type="button"
                onClick={() => onOpenSpace(row.space.id)}
                className={cn(
                  "flex h-10 w-full items-center gap-3 rounded-lg px-1.5 text-start transition-colors duration-150 hover:bg-accent/50",
                  "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none",
                )}
              >
                <Glyph emoji={row.space.emoji ?? "·"} size="sm" />
                <span className="min-w-0 flex-1 truncate text-body text-foreground">
                  {row.space.name}
                </span>
                <span className="flex shrink-0 items-center gap-1.5 text-sm text-muted-foreground tabular-nums">
                  {row.waiting > 0 ? (
                    <span className="text-attention">{gt`${{ count: row.waiting }} waiting`}</span>
                  ) : null}
                  {row.waiting > 0 && row.running > 0 ? <span aria-hidden>·</span> : null}
                  {row.running > 0 ? <span>{gt`${{ count: row.running }} running`}</span> : null}
                  {row.since ? (
                    <>
                      <span aria-hidden>·</span>
                      <AgeLabel since={row.since} />
                    </>
                  ) : null}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Card-shaped placeholders while threads load, so the first cards land where these sat. */
function CardsSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true">
      <span className="sr-only">
        <T>Loading threads…</T>
      </span>
      {[0, 1].map((row) => (
        <div key={row} className="overflow-hidden rounded-2xl border border-border bg-card">
          <div className="flex h-14 items-center gap-3 bg-accent/70 px-5">
            <Skeleton shape="pill" className="size-5" />
            <Skeleton className="h-4 w-1/2" />
          </div>
          <div className="flex flex-col gap-4 px-5 pt-4 pb-5">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton shape="card" className="h-20 w-full" />
            <div className="flex gap-2">
              <Skeleton shape="card" className="h-8 w-24" />
              <Skeleton shape="card" className="h-8 w-20" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function CalmEmpty() {
  return (
    <div className="flex flex-col items-start gap-1 rounded-2xl border border-dashed border-border px-6 py-10">
      <p className="text-body text-foreground">
        <T>You're clear.</T>
      </p>
      <p className="text-sm text-muted-foreground">
        <T>Approvals, questions and decisions land here when they arrive.</T>
      </p>
    </div>
  );
}

export function HomeView({
  items,
  world,
  sweep,
  connection,
  retry,
  target,
  loading,
  lastChecked,
  note,
  activeSpaces,
  onOpenSpace,
  onOpenAllSpaces,
  askBox,
  agents,
  closed,
  buildStart,
  onAnswerPromise,
}: {
  world?: SpacesWorld;
  sweep?: ReturnType<typeof useSweep>;
  target?: string | undefined;
  connection?: QueueConnection;
  retry?: () => void;
  /** Every card, in rank order: thread cards first, then the queue's. */
  items: ReadonlyArray<HomeCardItem>;
  loading: boolean;
  lastChecked: string | null;
  /** A quiet note under the summary: queue offline, or sample data. */
  note?: ReactNode;
  activeSpaces: ReadonlyArray<ActiveSpaceRow>;
  onOpenSpace: (spaceId: string) => void;
  onOpenAllSpaces: () => void;
  askBox: ReactNode;
  /** Agents at work or just finished, above the cards. */
  agents?: ReactNode;
  /** What agents closed lately, after the day's cards. */
  closed?: ReactNode;
  /** Where the day's build starts. Without it Home leads with what to do next. */
  buildStart?: BuildStart;
  onAnswerPromise?: QueueCardActions["answerPromise"];
}) {
  const gt = useGT();
  const scrollRef = useRef<HTMLDivElement>(null);
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00.000Z`);

  const seen = (...event: Parameters<typeof track>) => {
    if (world && !world.fixtures) track(...event);
  };

  const controls = useDayPlan(world?.fixtures ?? true);
  const [hiddenMeetings, setHiddenMeetings] = useMeetingVisibility(world?.fixtures ?? true);
  const day = buildDay(
    items,
    controls.plan,
    world?.threads ?? [],
    now,
    sweep?.brief,
    hiddenMeetings,
  );
  // Sample cards and a link to one card start fresh.
  const remembers = !!world && !world.fixtures;
  const [back] = useState(() => (remembers && !target ? lastPlace(day.today) : null));
  const [view, setView] = useState<View>(back?.view ?? (world && !target ? "needs" : "all"));
  const offline = connection === "offline";
  const stale = !world?.fixtures && connection === "online" && sweepOverdue(lastChecked, now);
  const missingBrief =
    world && !world.fixtures && (sweep?.unavailable || sweepOverdue(day.sweep.at, now));
  const gaps = [
    ...new Set([
      ...(day.sweep.unavailable ?? []),
      ...(day.sweep.calendarUnavailable ? [gt`Calendar`] : []),
    ]),
  ];
  const incomplete =
    offline || stale || connection === "connecting" || !!missingBrief || gaps.length > 0;
  const evening = world && !loading && !incomplete && isEvening(now);
  const later = useLater(world?.fixtures ?? true, day.today);
  const steps = world && !loading ? nextSteps(items, day, now, later.ids) : [];
  const build = useBuildToday({ items, day, now, sample: world?.fixtures ?? true });
  const building = world && !loading && buildStart ? build : null;
  const shownSteps = building ? steps : steps.slice(0, SHOWN_STEPS);
  // Home's own suggestion must not bring back a card put off until tomorrow.
  const putOff = new Set(
    openSteps(items, day).flatMap((step) =>
      later.ids.includes(step.id) && step.target.kind === "card" ? [step.target.item.key] : [],
    ),
  );
  const labels = {
    needs: gt`Your day`,
    focus: gt`Focus`,
    waiting: gt`Waiting`,
    all: gt`All cards`,
  };
  const candidates = items.filter((item) => matchesView(view, day, item.key));
  const chips = homeFilterChips(candidates);
  const [relatedKey, selectGroup] = useState<string | null>(null);
  const [chosenFilter, chooseFilter] = useState<HomeFilter>("all");
  function setFilter(value: HomeFilter) {
    selectGroup(null);
    chooseFilter(value);
  }
  const filter = resolveHomeFilter(chosenFilter, chips);
  const filtered = candidates.filter((i) => matchesHomeFilter(i, filter));
  const related = world && view === "all" ? groupRelated(filtered, day.sweep.outcomes) : [];
  const sources = related.filter((g) => !g.key.startsWith("outcome:"));
  const selected = sources.find((g) => g.key === relatedKey);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [reveal, setReveal] = useState(target);
  const destination = related.find((g) => g.items.some((item) => item.key === reveal));
  const [limit, setLimit] = useState<TimeLimit>(back?.limit ?? null);
  // Unset, or once the open card is done, the first thing due today is open. Null is closed by hand.
  const [openRow, setOpenRow] = useState<string | null | undefined>(back?.openRow);
  const wholeDay = world && view === "needs" ? dayList(filtered, day, now, limit) : null;
  const shownGroups =
    wholeDay?.sections ??
    cardSections(
      selected?.items ?? filtered,
      day,
      now,
      selected ? [] : related,
      destination ? new Set([...expanded, destination.key]) : expanded,
    );
  function toggleGroup(key: string) {
    const next = new Set(expanded);
    if (destination) next.add(destination.key);
    setReveal(undefined);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setExpanded(next);
  }
  function changeView(next: View) {
    seen("view.open", { detail: next });
    setView(next);
    setReveal(undefined);
    setFilter("all");
    scrollRef.current?.scrollTo({ top: 0 });
  }
  const showNeeds = useEffectEvent(() => {
    changeView("needs");
    setLimit(null);
    setOpenRow(undefined);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- navigating to /home again keeps the mounted view and its filters
  useEffect(() => {
    const open = () => showNeeds();
    window.addEventListener(SHOW_NEEDS, open);
    return () => window.removeEventListener(SHOW_NEEDS, open);
  }, []);
  function showRisk(id: string) {
    changeView("all");
    setFilter(`space:${id}`);
  }
  const jump = (item: HomeCardItem) => show(item, {});
  const [opening, setOpening] = useState<{
    anchorId: string;
    how: Parameters<typeof revealCard>[1];
  } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls and moves focus once the opened card is on screen
  useEffect(() => {
    if (!opening) return;
    const frame = requestAnimationFrame(() => revealCard(opening.anchorId, opening.how));
    return () => cancelAnimationFrame(frame);
  }, [opening]);
  function show(item: HomeCardItem, how: Parameters<typeof revealCard>[1]) {
    seen("card.open", { card: item.key });
    // A card already in the list opens where it is, so the view does not change underneath.
    if (!shownKeys.includes(item.key)) {
      setReveal(item.key);
      setView("all");
      setFilter("all");
    }
    setOpenRow(item.key);
    setOpening({ anchorId: item.anchorId, how });
  }
  function openCard(item: HomeCardItem) {
    show(item, { atDraft: !!item.queue && hasDraft(item.queue) });
  }
  const [lastTarget, setLastTarget] = useState(target);
  if (target !== lastTarget) {
    setLastTarget(target);
    setReveal(target);
    if (target) {
      setView("all");
      setFilter("all");
    }
  }
  const anchor = items.find((item) => item.key === target)?.anchorId;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scroll after a palette destination arrives
  useEffect(() => {
    if (!anchor) return;
    const frame = requestAnimationFrame(() => revealCard(anchor));
    return () => cancelAnimationFrame(frame);
  }, [anchor]);

  const shownKeys = shownGroups.flatMap((group) => group.items.map((item) => item.key));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the place outside React, so it is still there after Home unmounts
  useEffect(() => {
    // A link to one card shows all cards for that visit. It is not where the user was.
    if (!remembers || target) return;
    savePlace({
      date: day.today,
      view,
      limit,
      openRow,
      top: scrollRef.current?.scrollTop ?? 0,
    });
  }, [remembers, target, day.today, view, limit, openRow]);
  const returnTo = back?.top ?? 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls back once, before paint, when the cards are there to scroll to
  useLayoutEffect(() => {
    if (!loading && returnTo > 0) scrollRef.current?.scrollTo({ top: returnTo });
  }, [loading, returnTo]);
  const firstToday = wholeDay?.sections.find((section) => section.id === "today")?.items[0]?.key;
  const openKey =
    openRow === null
      ? null
      : openRow !== undefined && shownKeys.includes(openRow)
        ? openRow
        : // With a piece of work leading the page, a card opens when the user picks it.
          building
          ? null
          : (firstToday ?? null);

  // The index marks the selected card while it is on screen, else the card at the top of the view.
  const inView = useCardsInView();
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const activeKey =
    focusedKey !== null && inView.onScreen.has(focusedKey) && shownKeys.includes(focusedKey)
      ? focusedKey
      : (shownKeys.find((key) => inView.band.has(key)) ?? null);
  // Scrolling past the index's last row opens the rest, so the marked row never hides.
  const [indexExpanded, setIndexExpanded] = useState(false);
  const activeIndex = activeKey === null ? -1 : shownKeys.indexOf(activeKey);
  const [lastActiveIndex, setLastActiveIndex] = useState(activeIndex);
  if (activeIndex !== lastActiveIndex) {
    setLastActiveIndex(activeIndex);
    if (activeIndex >= INDEX_LIMIT && lastActiveIndex < INDEX_LIMIT) setIndexExpanded(true);
  }

  const { helpOpen, setHelpOpen } = useHomeShortcuts(scrollRef);
  const [mode, setDialog] = useState<HomeDialog>(null);
  const [prepFor, setPrepFor] = useState<string | null>(null);
  function setMode(next: HomeDialog) {
    setPrepFor(null);
    setDialog(next);
  }
  function openPrep(meeting: string) {
    setPrepFor(meeting);
    setDialog("prep");
  }
  function openStep({ target: next }: NextStep) {
    seen("step.open", { detail: next.kind });
    if (next.kind === "card") openCard(next.item);
    else if (next.kind === "meeting") openPrep(meetingKey(next.event));
  }
  const request = useHomeRequest((state) => (world?.fixtures ? null : state.request));
  const [lastRequest, setLastRequest] = useState<HomeRequest | null>(null);
  if (request !== lastRequest) {
    setLastRequest(request);
    const item = items.find((i) => i.key === request?.card);
    const event = day.meetings.find((m) => meetingKey(m) === request?.meeting);
    if (item) {
      setMode(null);
      openCard(item);
    } else if (event) openPrep(meetingKey(event));
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears a clicked reminder's request, so opening Home later does not repeat it
  useEffect(() => {
    if (!request) return;
    useHomeRequest.setState({ request: null });
    if (!request.card && !request.meeting) scrollRef.current?.scrollTo({ top: 0 });
  }, [request]);
  const [tips, setTips] = useHomeTips(world?.fixtures ?? true);
  const openGuide = () => {
    setHelpOpen(false);
    setMode("guide");
  };
  const prompt = usePrompt({
    items: items.filter((item) => !putOff.has(item.key)),
    day,
    now,
    incomplete: !world || !tips || loading || incomplete,
    changeView,
    jump,
    setMode,
  });
  const currentPrompt =
    shownSteps.length || (prompt?.kind === "focus" && view === "focus") ? null : prompt;
  const lead = leadMeeting(day.meetings, now);
  // Said once: not when the suggestion above is already about this call.
  const upNext =
    currentPrompt?.kind === "meeting" ||
    shownSteps.some(({ target: next }) => next.kind === "meeting" && next.event === lead)
      ? undefined
      : lead;
  const leads = !!building && !!buildStart && view === "needs";
  const ShownSteps = building ? QuickOnes : DoNext;
  const stepList = shownSteps.length ? (
    <ShownSteps
      steps={shownSteps}
      onOpen={openStep}
      later={{
        ...later,
        add: (id) => {
          seen("step.later");
          later.add(id);
        },
      }}
    />
  ) : null;
  const promises = items.filter((item) => day.asked.has(item.key));
  return (
    <div
      ref={scrollRef}
      className="@container relative flex min-h-0 flex-1 scroll-pt-8 scroll-pb-44 flex-col overflow-y-auto scrollbar-gutter-both"
      data-home-scroll
      onScroll={(event) => {
        if (remembers && !target && !loading) saveScroll(event.currentTarget.scrollTop);
      }}
      onFocus={(event) => {
        // A card's menu is portalled out of Home; focus moving into it keeps the card selected.
        if (!event.currentTarget.contains(event.target)) return;
        const slot = event.target.closest<HTMLElement>("[data-home-card]");
        const key = slot?.dataset.homeCard ?? null;
        setFocusedKey(key);
        // In use, so a new card arriving above it must not fold it.
        if (key !== null && key === openKey) setOpenRow(key);
      }}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Element && (event.currentTarget.contains(next) || isInPopup(next))) {
          return;
        }
        setFocusedKey(null);
      }}
    >
      {/* flex-1 keeps the Ask box at the bottom of the window when there is little to show. */}
      <div className="flex flex-1 flex-col px-4 py-4 @xl:px-8 @5xl:py-6">
        <div className={cn(HOME_GRID, "flex-1 content-start gap-y-3")}>
          {/* Stretches to the cards' height, so the rail inside has room to stick. */}
          <div className="flex min-w-0 flex-col gap-2 @5xl:col-span-5 @5xl:gap-7">
            <div className="flex min-w-0 flex-col gap-2 @5xl:gap-5">
              <Greeting />
              <Summary
                next={
                  stepList && leads ? <div className="hidden @5xl:block">{stepList}</div> : stepList
                }
                evening={
                  evening && !currentPrompt ? <EveningSummary day={day} jump={jump} /> : null
                }
                prompt={currentPrompt}
                count={world ? day.needs.size : items.length}
                incomplete={incomplete}
                loading={loading}
                lastChecked={lastChecked}
                note={note}
              />
              {incomplete && connection !== "connecting" ? (
                <div
                  role="status"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-warning/10 px-3 py-2 text-sm"
                >
                  <span>
                    {offline
                      ? gt`Queue offline. Retrying automatically.`
                      : !lastChecked
                        ? gt`Not checked yet.`
                        : stale
                          ? gt`The last check is late. Recent changes may be missing.`
                          : missingBrief
                            ? gt`Waiting for the latest update.`
                            : gt`Could not check ${{ sources: gaps.join(", ") }}.`}
                  </span>
                  {offline ? (
                    <Button size="sm" variant="outline" onClick={retry}>
                      <T>Retry now</T>
                    </Button>
                  ) : null}
                </div>
              ) : null}
              <div className="hidden @5xl:block">
                <CaptureBox />
              </div>
              {world ? (
                <Briefing
                  setHiddenMeetings={setHiddenMeetings}
                  mode={mode}
                  setMode={setMode}
                  changeView={changeView}
                  setTips={setTips}
                  incomplete={incomplete || loading}
                  promptKind={currentPrompt?.kind}
                  suggesting={shownSteps.length > 0}
                  upNext={upNext}
                  prepFor={prepFor}
                  saveFocus={(pins) => {
                    controls.save((p) => ({ ...p, date: day.today, pins }));
                    setMode(null);
                    changeView(pins.length ? "focus" : "needs");
                  }}
                  day={day}
                  setTomorrow={(pins) =>
                    controls.save({
                      ...controls.plan,
                      date: day.today,
                      pins: day.pins,
                      next: { date: addDays(day.today, 1), pins },
                    })
                  }
                  world={world}
                  items={items}
                  jump={jump}
                  now={now}
                  online={connection === "online"}
                />
              ) : null}
            </div>
            {world && (day.risks.size > 0 || day.people.length > 0 || day.pins.length > 0) ? (
              <details className="min-w-0 @5xl:hidden">
                <summary className="cursor-pointer text-sm text-muted-foreground">
                  <T>Today’s plan and follow-ups</T>
                </summary>
                <div className="mt-3">
                  <PlanRail day={day} items={items} jump={jump} onRisk={showRisk} />
                </div>
              </details>
            ) : null}
            <div className="atelier-home-rail sticky top-8 hidden flex-col gap-6 @5xl:flex">
              {world ? <PlanRail day={day} items={items} jump={jump} onRisk={showRisk} /> : null}
              <details open={!world} hidden={!shownGroups.length}>
                <summary className="mb-3 cursor-pointer text-sm text-muted-foreground">
                  <T>Card index</T>
                </summary>
                <HomeIndex
                  groups={shownGroups}
                  activeKey={activeKey}
                  expanded={indexExpanded}
                  onExpandedChange={setIndexExpanded}
                  onSelect={jump}
                />
              </details>
              <ActiveSpaces
                rows={activeSpaces}
                onOpenSpace={onOpenSpace}
                onOpenAll={onOpenAllSpaces}
              />
            </div>
          </div>
          <section
            aria-label={world ? labels[view] : gt`Needs you`}
            className="flex min-w-0 flex-col gap-2 @5xl:col-span-7 @5xl:gap-3"
          >
            {leads ? (
              <BuildToday
                build={building}
                day={day}
                now={now}
                start={buildStart}
                seen={(name, id) => seen(name, { detail: id })}
                onOpenCard={(id) => {
                  const item = items.find((entry) => entry.key === id);
                  if (item) openCard(item);
                }}
              />
            ) : null}
            {/* In a narrow window the columns stack, and the build still comes first. */}
            {leads && stepList ? <div className="@5xl:hidden">{stepList}</div> : null}
            {onAnswerPromise && view === "needs" ? (
              <Promises items={promises} onAnswer={onAnswerPromise} />
            ) : null}
            {world ? (
              <div className="flex min-w-0 flex-col gap-1">
                <nav
                  aria-label={gt`Work views`}
                  className="grid grid-cols-2 gap-1 border-b border-border pb-2 @md:flex @md:flex-wrap"
                >
                  {views.map((v) => (
                    <Toggle
                      key={v}
                      variant="pill"
                      size="sm"
                      pressed={view === v}
                      onPressedChange={() => changeView(v)}
                    >
                      {labels[v]}{" "}
                      <span className="tabular-nums">
                        {items.filter((item) => matchesView(v, day, item.key)).length}
                      </span>
                    </Toggle>
                  ))}
                </nav>
                {tips && candidates.length > 0 ? (
                  <ViewHint view={view} guide={openGuide} hide={() => setTips(false)} />
                ) : null}
              </div>
            ) : null}
            {wholeDay && items.length > 0 ? null : agents}
            {items.length > 0 ? (
              <>
                {world ? (
                  <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                    {chips.length > 1 || sources.length ? (
                      <details className="min-w-0 flex-1">
                        <summary className="w-fit cursor-pointer rounded-md py-1 text-sm text-muted-foreground hover:text-foreground pointer-coarse:min-h-11">
                          {filter === "all" && !selected
                            ? gt`Filters`
                            : gt`Filtered · ${{ count: selected?.items.length ?? filtered.length }} shown`}
                        </summary>
                        <div className="mt-2 flex flex-col gap-2">
                          <FilterChips chips={chips} filter={filter} onFilter={setFilter} />
                          <Related groups={sources} onSelect={selectGroup} />
                        </div>
                      </details>
                    ) : null}
                    {filter !== "all" || selected ? (
                      <Button size="sm" variant="ghost-muted" onClick={() => setFilter("all")}>
                        <T>Clear filters</T>
                      </Button>
                    ) : null}
                    {wholeDay ? (
                      <TimeFilter
                        limit={limit}
                        onLimit={(next) => {
                          seen("time.pick", { detail: String(next ?? "all") });
                          setLimit(next);
                        }}
                      />
                    ) : null}
                  </div>
                ) : (
                  <FilterChips
                    chips={chips}
                    filter={filter}
                    onFilter={setFilter}
                    onShortcuts={() => setHelpOpen(true)}
                  />
                )}
                {wholeDay?.hidden ? (
                  <p
                    role="status"
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground"
                  >
                    <span>
                      {wholeDay.hidden === 1
                        ? gt`1 more takes longer than you have.`
                        : gt`${{ count: wholeDay.hidden }} more take longer than you have.`}
                    </span>
                    <Button size="sm" variant="ghost-muted" onClick={() => setLimit(null)}>
                      <T>Show all</T>
                    </Button>
                  </p>
                ) : null}
                {candidates.length === 0 && !(view === "needs" && evening) ? (
                  <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
                    {view === "focus"
                      ? gt`Choose Focus on up to three cards today.`
                      : view === "waiting"
                        ? gt`Use Wait for someone to set a follow-up date.`
                        : incomplete
                          ? gt`No decisions loaded in this view.`
                          : gt`Nothing open. What you are waiting on is in Waiting.`}
                    {view === "focus" && isEvening(now) ? (
                      <Button size="sm" variant="outline" onClick={() => setMode("plan")}>
                        <T>Plan my day</T>
                      </Button>
                    ) : null}
                    <Button size="sm" variant="outline" onClick={() => changeView("all")}>
                      <T>View all cards</T>
                    </Button>
                  </div>
                ) : null}
                <PlanContext.Provider
                  value={world ? { ...controls, day, publish: sweep?.publish } : null}
                >
                  <CardList
                    items={items}
                    sections={shownGroups}
                    toggle={toggleGroup}
                    slotRef={inView.slotRef}
                    rows={
                      wholeDay
                        ? {
                            day,
                            now,
                            openKey,
                            agents,
                            onOpen: (item) => show(item, { quiet: true }),
                            onClose: (item) => {
                              seen("card.close", { card: item.key });
                              setOpenRow(null);
                              requestAnimationFrame(() =>
                                document
                                  .getElementById(rowAnchorId(item))
                                  ?.focus({ preventScroll: true }),
                              );
                            },
                          }
                        : undefined
                    }
                  />
                </PlanContext.Provider>
              </>
            ) : loading ? (
              <CardsSkeleton />
            ) : incomplete ? (
              <p className="text-sm text-muted-foreground">
                <T>Waiting for a current queue.</T>
              </p>
            ) : evening ? null : (
              <CalmEmpty />
            )}
            {wholeDay || view === "all" ? closed : null}
            {world ? (
              <div className="flex justify-end">
                <ShortcutsHint onOpen={() => setHelpOpen(true)} />
              </div>
            ) : null}
          </section>
          <div className="@5xl:hidden">
            <CaptureBox />
          </div>
          {/* One column: Spaces after the cards. Hidden (and out of the reading order) when the
              rail shows its own copy. */}
          <ActiveSpaces
            rows={activeSpaces}
            onOpenSpace={onOpenSpace}
            onOpenAll={onOpenAllSpaces}
            className="@5xl:hidden"
          />
        </div>
      </div>
      {/* On the cards column's grid track, so the box lines up with the cards and its fade
          leaves the rail alone. */}
      <div className="pointer-events-none sticky bottom-0 z-10 px-4 @xl:px-8">
        <div className={HOME_GRID}>
          <div className="-mx-3 bg-linear-to-t from-background via-background/90 to-transparent px-3 pt-10 pb-5 @5xl:col-span-7 @5xl:col-start-6">
            <div className="pointer-events-auto">{askBox}</div>
          </div>
        </div>
      </div>
      <ShortcutsDialog
        open={helpOpen}
        onOpenChange={setHelpOpen}
        guidance={
          world ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
              <Button size="sm" variant="outline" onClick={openGuide}>
                <T>How Atelier works</T>
              </Button>
              <Button size="sm" variant="ghost-muted" onClick={() => setTips(!tips)}>
                {tips ? gt`Hide tips` : gt`Show tips`}
              </Button>
            </div>
          ) : null
        }
      />
    </div>
  );
}
