// How Home sorts its cards into groups (agents first, then queue cards by when they're due) and
// which filter chips it offers. Deadlines go through describeDeadline, so a group always agrees
// with the "due Wed" or "overdue" its cards show.

import type { QueueCardKind } from "../queue/model";
import { describeDeadline } from "../queue/time.logic";

/** "thread" for an agent's thread card, else the queue card's kind. */
export type HomeCardKind = "thread" | QueueCardKind;

export type HomeGroupId = "agents" | "overdue" | "today" | "week" | "later" | "none";

const GROUP_ORDER: ReadonlyArray<HomeGroupId> = [
  "agents",
  "overdue",
  "today",
  "week",
  "later",
  "none",
];

/** Chip order for card types, in display order: agents, replies, to-dos, asks, follow-ups. */
const KIND_ORDER: ReadonlyArray<HomeCardKind> = [
  "thread",
  "unsent_draft",
  "action",
  "ask",
  "meeting_followup",
];

/**
 * A queue card's group, by the profile's calendar day. "week" is tomorrow through six days out,
 * the days a card names by weekday; from a week out it shows a date and counts as later.
 */
export function deadlineGroup(
  deadline: string | null,
  nowMs: number,
): Exclude<HomeGroupId, "agents"> {
  const info = describeDeadline(deadline, nowMs);
  if (info === null) return "none";
  if (info.overdue) return "overdue";
  switch (info.day) {
    case "today":
      return "today";
    case "tomorrow":
    case "weekday":
      return "week";
    case "date":
      return "later";
    case "yesterday":
      return "overdue";
  }
}

export interface HomeGroup<T> {
  readonly id: HomeGroupId;
  readonly items: ReadonlyArray<T>;
}

/** Cards in their groups, in group order, each group keeping the order the cards came in. */
export function groupHomeCards<
  T extends {
    readonly kind: HomeCardKind;
    readonly deadline: string | null;
    readonly key?: string;
  },
>(
  items: ReadonlyArray<T>,
  nowMs: number,
  overdue?: ReadonlySet<string>,
): ReadonlyArray<HomeGroup<T>> {
  const byGroup = new Map<HomeGroupId, T[]>();
  for (const item of items) {
    const id =
      item.kind === "thread"
        ? "agents"
        : item.key && overdue?.has(item.key)
          ? "overdue"
          : deadlineGroup(item.deadline, nowMs);
    const list = byGroup.get(id);
    if (list) list.push(item);
    else byGroup.set(id, [item]);
  }
  return GROUP_ORDER.flatMap((id) => {
    const list = byGroup.get(id);
    return list ? [{ id, items: list }] : [];
  });
}

export type HomeFilter = "all" | `kind:${HomeCardKind}` | `space:${string}`;

export type HomeFilterChip<S> =
  | { readonly id: "all"; readonly type: "all"; readonly count: number }
  | {
      readonly id: HomeFilter;
      readonly type: "kind";
      readonly kind: HomeCardKind;
      readonly count: number;
    }
  | { readonly id: HomeFilter; readonly type: "space"; readonly space: S; readonly count: number };

/**
 * All, then one chip per card type present, then one per Space that has cards (most cards first).
 * A chip that would show every card filters nothing, so it is left out.
 */
export function homeFilterChips<S extends { readonly id: string; readonly name: string }>(
  items: ReadonlyArray<{ readonly kind: HomeCardKind; readonly space: S | null }>,
): ReadonlyArray<HomeFilterChip<S>> {
  const kinds = new Map<HomeCardKind, number>();
  const spaces = new Map<string, { space: S; count: number }>();
  for (const item of items) {
    kinds.set(item.kind, (kinds.get(item.kind) ?? 0) + 1);
    if (item.space !== null) {
      const entry = spaces.get(item.space.id);
      if (entry) entry.count += 1;
      else spaces.set(item.space.id, { space: item.space, count: 1 });
    }
  }
  const total = items.length;
  const kindChips = KIND_ORDER.flatMap((kind): HomeFilterChip<S>[] => {
    const count = kinds.get(kind) ?? 0;
    return count > 0 && count < total ? [{ id: `kind:${kind}`, type: "kind", kind, count }] : [];
  });
  const spaceChips = [...spaces.values()]
    .filter((entry) => entry.count < total)
    .toSorted(
      (left, right) => right.count - left.count || left.space.name.localeCompare(right.space.name),
    )
    .map(({ space, count }): HomeFilterChip<S> => ({
      id: `space:${space.id}`,
      type: "space",
      space,
      count,
    }));
  return [{ id: "all", type: "all", count: total }, ...kindChips, ...spaceChips];
}

/** The filter in force: a chip that went away (its last card was done) falls back to All. */
export function resolveHomeFilter(
  filter: HomeFilter,
  chips: ReadonlyArray<{ readonly id: HomeFilter }>,
): HomeFilter {
  return chips.some((chip) => chip.id === filter) ? filter : "all";
}

export function matchesHomeFilter(
  item: { readonly kind: HomeCardKind; readonly space: { readonly id: string } | null },
  filter: HomeFilter,
): boolean {
  if (filter === "all") return true;
  if (filter.startsWith("kind:")) return `kind:${item.kind}` === filter;
  return item.space !== null && `space:${item.space.id}` === filter;
}
